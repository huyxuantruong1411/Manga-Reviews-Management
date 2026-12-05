"""`rag.page_doc` stage runner (`07B`, `SF-405`): deterministic canonical page document for RAG."""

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


def compose_rag_page_document(inputs: dict[str, Any]) -> dict[str, Any]:
    """Deterministically compose normalized page document strictly excluding held/contradicted VLM output."""
    txt_embed = dict(inputs.get("txt.embed") or {})
    ctx_tags = dict(inputs.get("ctx.tags") or {})
    txt_sfx = dict(inputs.get("txt.sfx") or {})
    vlm_page = dict(inputs.get("vlm.page") or {})

    dialogue = str(txt_embed.get("page_text") or "").strip()

    tags_list: list[str] = []
    for item in ctx_tags.get("top_tags") or ctx_tags.get("tags") or []:
        if isinstance(item, dict) and item.get("tag"):
            tags_list.append(str(item["tag"]).strip())
        elif isinstance(item, str) and item.strip():
            tags_list.append(item.strip())
    tags_unique = sorted(set(tags_list))

    sfx_parts: list[str] = []
    for sfx in txt_sfx.get("items") or []:
        if isinstance(sfx, dict):
            raw = str(sfx.get("raw") or "").strip()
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
    """Composes canonical page text/claims document safe for retrieval/RAG (`SF-405`)."""

    stage_key = "rag.page_doc"
    version = "1.0.0"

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
