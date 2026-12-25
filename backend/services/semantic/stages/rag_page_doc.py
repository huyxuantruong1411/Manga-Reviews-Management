"""`rag.page_doc` stage runner (`07B`, `SF-405`, `RD-02`): deterministic canonical page document for RAG."""

from __future__ import annotations

import hashlib
import json
from typing import Any, AsyncIterator

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)

EXCLUDED_OCR_VALIDITIES = frozenset({"rejected_noise", "low_plausibility"})


def compose_rag_page_document(inputs: dict[str, Any]) -> dict[str, Any]:
    """Deterministically compose normalized page document strictly excluding held/contradicted VLM output."""
    txt_embed = dict(inputs.get("txt.embed") or {})
    txt_ocr = dict(inputs.get("txt.ocr") or {})
    bun_order = dict(inputs.get("bun.order") or {})
    bun_links = dict(inputs.get("bun.links") or {})
    ctx_tags = dict(inputs.get("ctx.tags") or {})
    txt_sfx = dict(inputs.get("txt.sfx") or {})
    vlm_page = dict(inputs.get("vlm.page") or {})

    # Reading-order rank and speaker resolution from `bun.links` / `bun.order`
    order_rank_by_tid: dict[str, int] = {}
    for te in bun_links.get("text_elements") or []:
        if isinstance(te, dict) and te.get("text_id") is not None:
            order_rank_by_tid[str(te["text_id"])] = int(te.get("global_reading_order", 9999))

    panel_order_map = {
        str(p.get("panel_id")): int(p.get("order", idx))
        for idx, p in enumerate(bun_order.get("panels") or [])
        if isinstance(p, dict) and p.get("panel_id")
    }
    balloon_order_map = {
        str(b.get("balloon_id")): int(b.get("intra_order", idx))
        for idx, b in enumerate(bun_order.get("balloons") or [])
        if isinstance(b, dict) and b.get("balloon_id")
    }

    speaker_by_tid: dict[str, str] = {}
    graph_edges = bun_links.get("graph_edges") if isinstance(bun_links.get("graph_edges"), dict) else {}
    for sp in graph_edges.get("text_to_speaker") or []:
        if not isinstance(sp, dict):
            continue
        tid = str(sp.get("text_id") or "")
        sid = sp.get("speaker_id")
        if tid and sid and not sp.get("ambiguous"):
            speaker_by_tid[tid] = str(sid)

    # Primary dialogue source: valid `txt.ocr.texts[]` sorted in canonical reading order
    ocr_entries: list[tuple[tuple[int, int, int, int], str, str]] = []
    ocr_sfx_parts: list[str] = []
    for idx, t in enumerate(txt_ocr.get("texts") or []):
        if not isinstance(t, dict):
            continue
        t_validity = str(t.get("text_validity") or "valid")
        if t_validity in EXCLUDED_OCR_VALIDITIES:
            continue
        line = str(t.get("normalized") or t.get("ocr_raw") or "").strip()
        if not line:
            continue
        if str(t.get("role") or "") == "sfx" or t_validity == "valid_sfx":
            ocr_sfx_parts.append(line)
            continue
        tid = str(t.get("text_id") or f"t{idx}")
        if tid in order_rank_by_tid:
            sort_key = (0, order_rank_by_tid[tid], 0, idx)
        else:
            p_ord = panel_order_map.get(str(t.get("panel_id") or ""), 9999)
            b_ord = balloon_order_map.get(str(t.get("balloon_id") or ""), 9999)
            sort_key = (1, p_ord, b_ord, idx)
        ocr_entries.append((sort_key, tid, line))

    if ocr_entries:
        ocr_entries.sort(key=lambda item: item[0])
        formatted_lines: list[str] = []
        for _sk, tid, line in ocr_entries:
            spk = speaker_by_tid.get(tid)
            formatted_lines.append(f"[{spk}] {line}" if spk else line)
        dialogue = "\n".join(formatted_lines).strip()
    elif not (txt_ocr.get("texts") or []):
        dialogue = str(txt_embed.get("page_text") or "").strip()
    else:
        dialogue = ""

    # Context tags + scene descriptors from `ctx.tags`
    tags_list: list[str] = []
    scene_tags: list[str] = []
    for item in ctx_tags.get("top_tags") or []:
        if isinstance(item, dict) and item.get("tag"):
            prob = item.get("p")
            if prob is not None and float(prob) < 0.35:
                continue
            tags_list.append(str(item["tag"]).strip())
        elif isinstance(item, str) and item.strip():
            tags_list.append(item.strip())
    for pan in ctx_tags.get("panels") or []:
        if not isinstance(pan, dict):
            continue
        for item in pan.get("general") or []:
            if isinstance(item, dict) and item.get("tag"):
                prob = item.get("p")
                if prob is not None and float(prob) < 0.35:
                    continue
                tags_list.append(str(item["tag"]).strip())
        scene = pan.get("scene")
        if isinstance(scene, dict):
            for skey in ("indoor_outdoor", "time_of_day"):
                sval = str(scene.get(skey) or "").strip().lower()
                if sval and sval not in {"unknown", "none", "n/a"}:
                    scene_tags.append(sval)
    for ch in ctx_tags.get("characters") or []:
        if not isinstance(ch, dict):
            continue
        for item in ch.get("tags") or []:
            if isinstance(item, dict) and item.get("tag"):
                prob = item.get("p")
                if prob is not None and float(prob) < 0.35:
                    continue
                tags_list.append(str(item["tag"]).strip())
    tags_unique = sorted({t for t in (*tags_list, *scene_tags) if t})

    sfx_parts: list[str] = list(ocr_sfx_parts)
    raw_sfx_list = list(txt_sfx.get("sfx") or []) + list(txt_sfx.get("items") or [])
    for sfx in raw_sfx_list:
        if isinstance(sfx, dict):
            raw = str(sfx.get("normalized") or sfx.get("text") or sfx.get("raw") or "").strip()
            gloss = str(sfx.get("gloss") or "").strip()
            if raw and gloss:
                sfx_parts.append(f"{raw} ({gloss})")
            elif raw:
                sfx_parts.append(raw)
    sfx_unique = sorted(set(sfx_parts))

    vlm_state = str(vlm_page.get("_publish_state") or "published").lower()
    vlm_allowed = bool(vlm_page) and vlm_state == "published"

    included_claims: list[dict[str, Any]] = []
    excluded_claim_count = 0
    vlm_summary = ""
    if vlm_allowed:
        vlm_summary = str(vlm_page.get("summary") or "").strip()
        for cl in vlm_page.get("claims") or []:
            if not isinstance(cl, dict):
                continue
            status = str(cl.get("verdict") or cl.get("status") or "supported").lower()
            if status in {"contradicted", "rejected", "held"}:
                excluded_claim_count += 1
                continue
            included_claims.append(
                {
                    "claim_id": str(cl.get("id") or cl.get("claim_id") or ""),
                    "subject": str(cl.get("subject_id") or cl.get("subject_ref") or cl.get("subject_mark") or "PAGE"),
                    "predicate": str(cl.get("predicate") or ""),
                    "object": str(cl.get("object") or ""),
                }
            )
        included_claims.sort(key=lambda c: (c["claim_id"], c["subject"], c["predicate"], c["object"]))
    elif vlm_page:
        excluded_claim_count = len([c for c in (vlm_page.get("claims") or []) if isinstance(c, dict)])

    sections: list[str] = []
    if dialogue:
        sections.append(f"[DIALOGUE]\n{dialogue}")
    if sfx_unique:
        sections.append("[SFX]\n" + ", ".join(sfx_unique))
    if tags_unique:
        sections.append("[TAGS]\n" + ", ".join(tags_unique))
    if vlm_summary:
        sections.append(f"[SUMMARY]\n{vlm_summary}")
    if included_claims:
        claim_lines = [f"- {c['subject']} {c['predicate']} {c['object']}".strip() for c in included_claims]
        sections.append("[CLAIMS]\n" + "\n".join(claim_lines))

    doc_text = "\n\n".join(sections)
    canonical = json.dumps(
        {
            "dialogue": dialogue,
            "sfx": sfx_unique,
            "tags": tags_unique,
            "vlm_summary": vlm_summary,
            "included_claims": included_claims,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    doc_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return {
        "doc_text": doc_text,
        "doc_hash": doc_hash,
        "sections": {
            "dialogue": dialogue,
            "sfx": sfx_unique,
            "tags": tags_unique,
            "vlm_summary": vlm_summary,
        },
        "included_claims": included_claims,
        "excluded_claim_count": excluded_claim_count,
        "vlm_included": vlm_allowed,
    }


@register_stage("rag.page_doc")
class RagPageDocStage:
    """Composes canonical page text/claims document safe for retrieval/RAG (`SF-405`, `RD-02`)."""

    stage_key = "rag.page_doc"
    version = "1.2.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="compose")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        _ = ctx
        for unit in units:
            payload = compose_rag_page_document(unit.inputs)
            yield UnitResult(
                unit_id=unit.unit_id,
                mode="compose",
                payload=payload,
                quality=build_quality_block(raw_conf=1.0, conf_status="heuristic", qa_gate_tier="T0_UNCALIBRATED"),
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if not isinstance(result.payload.get("doc_text"), str) or not result.payload.get("doc_hash"):
            return [ValidationIssue(code="RAG_DOC_INVALID", message="Missing doc_text or doc_hash", path="payload")]
        return []
