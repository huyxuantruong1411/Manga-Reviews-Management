"""QA escalation helpers: minimal T1A local rerank & strict T1B external gate routing (`07D §6.1`, AF-05)."""

from __future__ import annotations

import io
import time
from typing import Any, Callable

from PIL import Image, ImageFilter, ImageOps

from backend.services.semantic.bundle.links import _assign_panel_speakers
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.qa.gate import QaGateDecision, evaluate_qa_gate
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult


def preprocess_disputed_ocr_crop(image_bytes: bytes, bbox_norm: list[float]) -> bytes:
    """Apply deterministic contrast stretch, sharpen, and binarization on a disputed normalized bbox crop."""
    with Image.open(io.BytesIO(image_bytes)) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        x1 = max(0, min(w - 1, int(float(bbox_norm[0]) * w)))
        y1 = max(0, min(h - 1, int(float(bbox_norm[1]) * h)))
        x2 = max(x1 + 1, min(w, int(float(bbox_norm[2]) * w)))
        y2 = max(y1 + 1, min(h, int(float(bbox_norm[3]) * h)))
        crop = rgb.crop((x1, y1, x2, y2))
        gray = ImageOps.grayscale(crop)
        stretched = ImageOps.autocontrast(gray, cutoff=2)
        sharpened = stretched.filter(ImageFilter.SHARPEN)
        binary = sharpened.point(lambda p: 255 if p >= 140 else 0, mode="L")
        buf = io.BytesIO()
        binary.save(buf, format="PNG")
        return buf.getvalue()


def _rerank_ocr_unit(
    *,
    result: UnitResult,
    unit: ExecutionUnit,
    ocr_rerank_fn: Callable[[bytes, dict[str, Any]], list[dict[str, Any]]] | None = None,
) -> tuple[UnitResult, dict[str, Any]]:
    texts = [dict(t) for t in (result.payload.get("texts") or []) if isinstance(t, dict)]
    if not texts:
        return result, {"tier": "T1A", "stage_key": "txt.ocr", "outcome": "no_text_candidates", "improved": False}

    improved_count = 0
    for idx, t in enumerate(texts):
        q = dict(t.get("q") or {})
        conf = float(q.get("calibrated_conf") or q.get("raw_conf") or 0.0)
        if conf >= 0.85:
            continue
        cands = [dict(c) for c in (t.get("n_best") or []) if isinstance(c, dict)]
        if ocr_rerank_fn is not None and unit.image_bytes is not None and isinstance(t.get("bbox"), list):
            proc_bytes = preprocess_disputed_ocr_crop(unit.image_bytes, t["bbox"])
            alt = ocr_rerank_fn(proc_bytes, t)
            for item in alt or []:
                if isinstance(item, dict) and item.get("text"):
                    cands.append({"text": str(item["text"]), "score": float(item.get("score", 0.0))})
        if cands:
            cands.sort(key=lambda c: float(c.get("score", 0.0)), reverse=True)
            best = cands[0]
            best_score = float(best.get("score", conf))
            if best_score > conf:
                t["ocr_raw"] = str(best.get("text") or t.get("ocr_raw") or "")
                t["n_best"] = cands[:5]
                q["raw_conf"] = best_score
                if q.get("conf_status") == "calibrated":
                    q["calibrated_conf"] = best_score
                t["q"] = q
                improved_count += 1
        texts[idx] = t

    new_payload = dict(result.payload)
    new_payload["texts"] = texts
    new_quality = dict(result.quality or {})
    if texts:
        confs = [
            float((t.get("q") or {}).get("calibrated_conf") or (t.get("q") or {}).get("raw_conf") or 0.0) for t in texts
        ]
        new_conf = min(confs) if confs else float(new_quality.get("raw_conf", 0.0))
        if improved_count > 0:
            new_quality["raw_conf"] = round(max(float(new_quality.get("raw_conf", 0.0)), new_conf), 4)
            if new_quality.get("conf_status") == "calibrated":
                new_quality["calibrated_conf"] = new_quality["raw_conf"]
    new_res = result.model_copy(update={"payload": new_payload, "quality": new_quality})
    return new_res, {
        "tier": "T1A",
        "stage_key": "txt.ocr",
        "outcome": "reranked_improved" if improved_count > 0 else "reranked_no_gain",
        "improved_regions": improved_count,
    }


def _rerank_links_unit(*, result: UnitResult, unit: ExecutionUnit) -> tuple[UnitResult, dict[str, Any]]:
    lay = unit.inputs.get("bun.layout") or {}
    ord_doc = unit.inputs.get("bun.order") or {}
    ocr_doc = unit.inputs.get("txt.ocr") or {}

    entities: list[dict[str, Any]] = [dict(e) for e in (lay.get("entities") or []) if isinstance(e, dict)]
    if not entities:
        for kind_key, kind_label in (("faces", "face"), ("bodies", "body")):
            for idx, ent in enumerate(lay.get(kind_key) or []):
                if isinstance(ent, dict):
                    ec = dict(ent)
                    ec.setdefault("entity_id", f"{kind_label}_{idx}")
                    ec.setdefault("kind", kind_label)
                    entities.append(ec)
    balloons = {
        str(b["balloon_id"]): b
        for b in (ord_doc.get("balloons") or lay.get("balloons") or [])
        if isinstance(b, dict) and b.get("balloon_id")
    }
    panels = [p for p in (ord_doc.get("panels") or lay.get("panels") or []) if isinstance(p, dict)]
    texts = [
        t
        for t in (ocr_doc.get("texts") or result.payload.get("_panel_texts") or [])
        if isinstance(t, dict) and t.get("bbox")
    ]

    if not panels or not texts or not entities:
        return result, {
            "tier": "T1A",
            "stage_key": "bun.links",
            "outcome": "insufficient_entities_for_constrained_resolve",
            "reassigned": 0,
        }

    reading_dir = str(unit.context.get("reading_direction", "rtl"))
    new_links_map: dict[str, dict[str, Any]] = {}
    for p in panels:
        pid = str(p["panel_id"])
        p_texts = [t for t in texts if t.get("panel_id") == pid]
        pb = p.get("bbox") or [0.0, 0.0, 1.0, 1.0]
        p_ents = [
            e
            for e in entities
            if e.get("panel_id") == pid
            or (
                isinstance(e.get("bbox"), list)
                and float(pb[0]) <= ((e["bbox"][0] + e["bbox"][2]) * 0.5) <= float(pb[2])
                and float(pb[1]) <= ((e["bbox"][1] + e["bbox"][3]) * 0.5) <= float(pb[3])
            )
        ]
        # Strict 1-to-1 per-entity assignment inside the panel
        solved = _assign_panel_speakers(
            p_texts,
            p_ents,
            balloons,
            reading_direction=reading_dir,
            max_speeches_per_entity=1,
            score_tau=0.35,
        )
        new_links_map.update(solved)

    ge_map = result.payload.get("graph_edges") if isinstance(result.payload.get("graph_edges"), dict) else None
    if ge_map is not None and "text_to_speaker" in ge_map:
        old_links = [dict(lk) for lk in (ge_map.get("text_to_speaker") or []) if isinstance(lk, dict)]
        links_key = "text_to_speaker"
        write_into_graph_edges = True
    else:
        links_key = "text_to_speaker" if "text_to_speaker" in result.payload else "speaker_links"
        old_links = [dict(lk) for lk in (result.payload.get(links_key) or []) if isinstance(lk, dict)]
        write_into_graph_edges = False
    reassigned = 0
    merged_links: list[dict[str, Any]] = []
    seen_tids: set[str] = set()
    for lk in old_links:
        tid = str(lk.get("text_id") or "")
        seen_tids.add(tid)
        if tid in new_links_map:
            old_spk = lk.get("speaker_id") if "speaker_id" in lk else lk.get("speaker")
            new_spk = new_links_map[tid].get("speaker_id")
            if new_spk != old_spk:
                reassigned += 1
            merged_links.append({"text_id": tid, "panel_id": lk.get("panel_id"), **new_links_map[tid]})
        else:
            merged_links.append(lk)
    for tid, val in new_links_map.items():
        if tid not in seen_tids:
            merged_links.append({"text_id": tid, **val})

    new_payload = dict(result.payload)
    if write_into_graph_edges:
        new_ge = dict(new_payload.get("graph_edges") or {})
        new_ge["text_to_speaker"] = merged_links
        new_payload["graph_edges"] = new_ge
    else:
        new_payload[links_key] = merged_links
    new_quality = dict(result.quality or {})
    margins: list[float] = []
    for lk in merged_links:
        topk = lk.get("speaker_candidates") or lk.get("top_k") or []
        if len(topk) >= 2:
            margins.append(float(topk[0].get("score", 0.0)) - float(topk[1].get("score", 0.0)))
    if margins and reassigned > 0:
        min_margin = round(min(margins), 4)
        new_quality["top1_top2_margin"] = max(float(new_quality.get("top1_top2_margin") or 0.0), min_margin)

    new_res = result.model_copy(update={"payload": new_payload, "quality": new_quality})
    return new_res, {
        "tier": "T1A",
        "stage_key": "bun.links",
        "outcome": "constrained_1to1_resolved" if reassigned > 0 else "constrained_1to1_unchanged",
        "reassigned": reassigned,
    }


async def run_qa_escalation(
    *,
    stage_key: str,
    result: UnitResult,
    decision: QaGateDecision,
    unit: ExecutionUnit,
    sem_settings: SemanticSettings,
    job_options: dict[str, Any] | None = None,
    ocr_rerank_fn: Callable[[bytes, dict[str, Any]], list[dict[str, Any]]] | None = None,
) -> tuple[UnitResult, QaGateDecision, list[dict[str, Any]]]:
    """Execute T1A local rerank or enforce strict T1B external gating before HITL enqueueing (`AF-05`)."""
    history: list[dict[str, Any]] = list((result.quality or {}).get("escalation_history") or [])
    cur_res = result
    cur_decision = decision
    ts_ms = int(time.time() * 1000)

    if cur_decision.tier == "T1A":
        if stage_key == "txt.ocr":
            cur_res, entry = _rerank_ocr_unit(result=cur_res, unit=unit, ocr_rerank_fn=ocr_rerank_fn)
        elif stage_key == "bun.links":
            cur_res, entry = _rerank_links_unit(result=cur_res, unit=unit)
        else:
            entry = {
                "tier": "T1A",
                "stage_key": stage_key,
                "outcome": "no_local_rerank_for_stage",
            }
        entry["at_ms"] = ts_ms
        history.append(entry)

        q = dict(cur_res.quality or {})
        ext_confirmed = bool((job_options or {}).get("external_upload_confirmed", False))
        ext_allowed = bool(sem_settings.vlm_allow_external_upload and ext_confirmed)
        re_dec = evaluate_qa_gate(
            stage_key=stage_key,
            raw_conf=float(q.get("raw_conf", 1.0)),
            conf_status=q.get("conf_status", "uncalibrated"),
            calibrated_conf=q.get("calibrated_conf"),
            top1_top2_margin=q.get("top1_top2_margin"),
            u_epistemic=q.get("u_epistemic"),
            hard_contradiction=bool(q.get("hard_contradiction", False)),
            is_vlm_output=stage_key.startswith("vlm."),
            consistency_checked=bool(q.get("consistency_checked", False)),
            external_vlm_allowed=ext_allowed,
            human_verified=bool(q.get("human_verified", False)),
        )
        if re_dec.target_publish_state == "published":
            cur_decision = re_dec
        elif re_dec.tier == "T1B":
            cur_decision = re_dec
        else:
            # T1A exhausted without reaching c_auto -> route explicitly to T2_HITL
            cur_decision = QaGateDecision(
                tier="T2_HITL",
                target_publish_state="held",
                reasons=list(dict.fromkeys([*cur_decision.reasons, *re_dec.reasons, "T1A_ESCALATED_TO_T2"])),
            )

    if cur_decision.tier == "T1B":
        ext_confirmed = bool((job_options or {}).get("external_upload_confirmed", False))
        if not (sem_settings.vlm_allow_external_upload and ext_confirmed and sem_settings.vlm_backend != "off"):
            history.append(
                {
                    "tier": "T1B",
                    "stage_key": stage_key,
                    "outcome": "skipped_to_t2_external_disabled",
                    "network_calls": 0,
                    "routed_to": "T2_HITL",
                    "at_ms": ts_ms,
                }
            )
            cur_decision = QaGateDecision(
                tier="T2_HITL",
                target_publish_state="held",
                reasons=list(dict.fromkeys([*cur_decision.reasons, "EXTERNAL_VLM_DISABLED"])),
            )
        else:
            history.append(
                {
                    "tier": "T1B",
                    "stage_key": stage_key,
                    "outcome": "external_t1b_routed_to_t2_review",
                    "routed_to": "T2_HITL",
                    "at_ms": ts_ms,
                }
            )
            cur_decision = QaGateDecision(
                tier="T2_HITL",
                target_publish_state="held",
                reasons=list(dict.fromkeys([*cur_decision.reasons, "T1B_ESCALATED_TO_T2"])),
            )

    if history:
        q_updated = dict(cur_res.quality or {})
        q_updated["escalation_history"] = history
        q_updated["qa_gate_tier"] = cur_decision.tier
        cur_res = cur_res.model_copy(update={"quality": q_updated})

    return cur_res, cur_decision, history
