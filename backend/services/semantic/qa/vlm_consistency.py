"""`qa.vlm_consistency` stage runner (`07D §4`, `SF-402`, `AF-07`): full claim-type cross-sensor verifier."""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator

from bson import ObjectId

from backend.services.semantic.evaluation.metrics import compute_cer
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.qa.hitl_service import HitlService
from backend.services.semantic.qa.policy import QaPolicyConfig, load_effective_qa_policy
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.store.artifact_store import get_collection

_SEED_PATH = Path(__file__).resolve().parent / "data" / "tag_implications_seed.json"
_LEGACY_VERDICT_MAP: dict[str, str] = {
    "verified": "supported",
    "unchecked_consistent": "unverifiable",
    "supported": "supported",
    "contradicted": "contradicted",
    "unverifiable": "unverifiable",
}
_WEAPON_TOKENS = frozenset({"holding", "weapon", "sword", "katana", "knife", "spear", "gun", "rifle", "dagger", "axe"})
_EMOTION_OPPOSITES = {
    "happy": {"sad", "crying", "angry", "scared"},
    "sad": {"happy", "laughing"},
    "crying": {"happy", "laughing"},
    "angry": {"happy", "calm"},
    "scared": {"calm", "happy"},
}


def normalize_legacy_verdict(verdict: str) -> str:
    """Map legacy `verified` / `unchecked_consistent` labels to `supported | contradicted | unverifiable`."""
    return _LEGACY_VERDICT_MAP.get(str(verdict or "").strip().lower(), "unverifiable")


def load_tag_implications(seed_path: Path | None = None) -> tuple[dict[str, list[str]], list[tuple[str, str]]]:
    """Load tag implication rules and contradiction pairs."""
    path = seed_path or _SEED_PATH
    if not path.is_file():
        return {}, []
    data = json.loads(path.read_text(encoding="utf-8"))
    raw_imp = {
        str(k).strip().lower(): [str(x).strip().lower() for x in v] for k, v in (data.get("implications") or {}).items()
    }
    pairs = [
        (str(p[0]).strip().lower(), str(p[1]).strip().lower())
        for p in (data.get("contradiction_pairs") or [])
        if isinstance(p, (list, tuple)) and len(p) >= 2
    ]
    return raw_imp, pairs


def expand_tag_closure(tags: set[str], implications: dict[str, list[str]]) -> set[str]:
    """Compute transitive implication closure over observed tags."""
    expanded = {t.strip().lower() for t in tags if t and t.strip()}
    frontier = list(expanded)
    while frontier:
        cur = frontier.pop()
        for nxt in implications.get(cur, ()):
            if nxt not in expanded:
                expanded.add(nxt)
                frontier.append(nxt)
    return expanded


def _expand_tag_scores(tag_scores: dict[str, float], implications: dict[str, list[str]]) -> dict[str, float]:
    out = dict(tag_scores)
    frontier = list(tag_scores.items())
    while frontier:
        cur, sc = frontier.pop()
        for nxt in implications.get(cur, ()):
            if sc > out.get(nxt, -1.0):
                out[nxt] = sc
                frontier.append((nxt, sc))
    return out


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, x))))


def _expand_bbox(box: list[float], factor: float) -> list[float]:
    x1, y1, x2, y2 = [float(c) for c in box[:4]]
    cx = (x1 + x2) * 0.5
    cy = (y1 + y2) * 0.5
    hw = max(1e-5, (x2 - x1) * 0.5 * factor)
    hh = max(1e-5, (y2 - y1) * 0.5 * factor)
    return [max(0.0, cx - hw), max(0.0, cy - hh), min(1.0, cx + hw), min(1.0, cy + hh)]


def _boxes_overlap(a: list[float], b: list[float]) -> bool:
    return not (a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1])


def verify_vlm_consistency(
    *,
    vlm_payload: dict[str, Any],
    ctx_tags_payload: dict[str, Any],
    chr_pose_payload: dict[str, Any] | None = None,
    chr_emotion_payload: dict[str, Any] | None = None,
    bundle_payload: dict[str, Any] | None = None,
    txt_ocr_payload: dict[str, Any] | None = None,
    policy: QaPolicyConfig | None = None,
) -> dict[str, Any]:
    """Run complete 07D §4 cross-sensor consistency verification across all claim types."""
    cfg = (policy or load_effective_qa_policy()[0]).consistency
    implications, contradiction_pairs = load_tag_implications()

    # 1. Observed WD tag scores + implication closure
    base_tag_scores: dict[str, float] = {}
    for item in ctx_tags_payload.get("top_tags") or ctx_tags_payload.get("tags") or []:
        if isinstance(item, dict):
            name = str(item.get("tag") or item.get("name") or "").strip().lower()
            score = float(item.get("score", 1.0))
            if name:
                base_tag_scores[name] = max(base_tag_scores.get(name, 0.0), score)
        elif isinstance(item, str) and item.strip():
            name = item.strip().lower()
            base_tag_scores[name] = max(base_tag_scores.get(name, 0.0), 1.0)
    expanded_scores = _expand_tag_scores(base_tag_scores, implications)
    observed_tags = {t for t, s in expanded_scores.items() if s >= cfg.tau_tag_low}

    # 2. Emotion & Chibi cues
    emo_entities = (chr_emotion_payload or {}).get("entities") or (chr_emotion_payload or {}).get("characters") or []
    observed_emotions: set[str] = set()
    chibi_observed = expanded_scores.get("chibi", 0.0) >= cfg.tau_tag_ok
    max_p_chibi = 1.0 if expanded_scores.get("chibi", 0.0) >= cfg.tau_tag_ok else 0.0
    for ent in emo_entities:
        if not isinstance(ent, dict):
            continue
        if bool(ent.get("is_chibi")) or float(ent.get("head_to_body_ratio", 0.0) or 0.0) >= 0.35:
            chibi_observed = True
            max_p_chibi = max(max_p_chibi, 0.85)
        emo = str(ent.get("emotion") or ent.get("dominant_emotion") or "").strip().lower()
        if emo:
            observed_emotions.add(emo)

    # 3. Pose producer alignment: read canonical `characters[]` (1-version fallback to legacy `entities`)
    pose_chars_raw = None
    if chr_pose_payload is not None:
        pose_chars_raw = chr_pose_payload.get("characters")
        if pose_chars_raw is None:
            pose_chars_raw = chr_pose_payload.get("entities")
    pose_chars = [c for c in (pose_chars_raw or []) if isinstance(c, dict)]
    pose_by_id: dict[str, dict[str, Any]] = {}
    for ch in pose_chars:
        eid = str(ch.get("entity_id") or "")
        if eid:
            pose_by_id[eid] = ch
        max_p_chibi = max(max_p_chibi, float(ch.get("p_chibi") or 0.0))

    if max_p_chibi >= 0.5:
        chibi_observed = True

    # 4. Bundle / object / entity / OCR index for box overlap, count & text_quote checks
    src_bundle = (
        bundle_payload["bundle"]
        if isinstance(bundle_payload, dict) and isinstance(bundle_payload.get("bundle"), dict)
        else (bundle_payload or {})
    )
    bundle_entities = [
        e
        for e in (src_bundle.get("entities") or src_bundle.get("faces") or src_bundle.get("bodies") or [])
        if isinstance(e, dict)
    ]
    bundle_ent_by_id = {str(e.get("entity_id") or ""): e for e in bundle_entities if e.get("entity_id")}
    object_boxes = [
        b.get("bbox") or b.get("bbox_norm")
        for b in (src_bundle.get("object_boxes") or src_bundle.get("objects") or src_bundle.get("props") or [])
        if isinstance(b, dict) and (b.get("bbox") or b.get("bbox_norm"))
    ]
    ocr_texts = [t for t in ((txt_ocr_payload or {}).get("texts") or []) if isinstance(t, dict)]

    contradictions: list[dict[str, Any]] = []
    warnings: list[str] = []
    flags: list[str] = []
    if max_p_chibi >= 0.5:
        flags.append("POSE_UNRELIABLE_CHIBI")

    contradicted_ids: set[str] = set()
    verified_claims: list[dict[str, Any]] = []

    raw_claims = [dict(c) for c in (vlm_payload.get("claims") or []) if isinstance(c, dict)]
    for cl in raw_claims:
        cid = str(cl.get("id") or cl.get("claim_id") or "")
        parent_id = str(cl.get("parent_id") or "")
        if parent_id and parent_id in contradicted_ids:
            if cid:
                contradicted_ids.add(cid)
            verified_claims.append(
                {
                    **cl,
                    "id": cid,
                    "verdict": "unverifiable",
                    "status": "unverifiable",
                    "flags": ["PARENT_CONTRADICTED"],
                }
            )
            continue

        ctype = str(cl.get("type") or "entity").strip().lower()
        subj_id = str(cl.get("subject_id") or cl.get("subject_ref") or cl.get("subject_mark") or "")
        panel_id = str(cl.get("panel_id") or cl.get("grounding_panel_mark") or "PAGE")
        box_refs = [str(b) for b in (cl.get("box_refs") or []) if b is not None]
        pred = str(cl.get("predicate") or "").strip().lower()
        obj_raw = cl.get("object")
        obj = str(obj_raw or "").strip().lower()

        pose_rec = pose_by_id.get(subj_id)
        if pose_rec is None and pose_chars:
            matching_panel = [c for c in pose_chars if not c.get("panel_id") or c.get("panel_id") == panel_id]
            pose_rec = matching_panel[0] if matching_panel else pose_chars[0]

        c_hand = float(pose_rec.get("c_hand_mean", 0.0)) if pose_rec is not None else 0.0
        p_chibi = max(max_p_chibi, float(pose_rec.get("p_chibi", 0.0)) if pose_rec is not None else 0.0)
        raw_hf = (
            pose_rec.get("hands_free")
            if pose_rec is not None and "hands_free" in pose_rec
            else ((pose_rec.get("pose_summary") or {}).get("hands_free") if pose_rec is not None else None)
        )
        overlap_evaluated = bool(
            pose_rec.get(
                "hand_object_overlap_evaluated",
                (pose_rec.get("pose_summary") or {}).get("hand_object_overlap_evaluated", False),
            )
            if pose_rec is not None
            else False
        )
        hands_free_confident = (
            raw_hf is True
            and overlap_evaluated
            and (c_hand >= cfg.tau_hand if pose_rec is not None and "c_hand_mean" in pose_rec else True)
        )

        w_pose = (
            cfg.pose_weight.w0 * _sigmoid(cfg.pose_weight.k * (c_hand - cfg.pose_weight.c0)) * max(0.0, 1.0 - p_chibi)
        )
        claim_flags: list[str] = []
        if p_chibi >= 0.5:
            claim_flags.append("POSE_UNRELIABLE_CHIBI")

        verdict = "unverifiable"
        reason_code = ""
        fused_score: float | None = None

        if ctype == "text_quote":
            claimed_quote = str(obj_raw if obj_raw is not None else cl.get("evidence_quote") or "").strip()
            matched_ocr: list[str] = []
            ref_set = set(box_refs) | ({subj_id} if subj_id else set())
            for t in ocr_texts:
                tid = str(t.get("text_id") or t.get("balloon_id") or "")
                if (tid and tid in ref_set) or (panel_id not in {"", "PAGE"} and t.get("panel_id") == panel_id):
                    txt_val = str(t.get("normalized") or t.get("ocr_raw") or "").strip()
                    if txt_val:
                        matched_ocr.append(txt_val)
            if not matched_ocr and ocr_texts:
                matched_ocr = [
                    str(t.get("normalized") or t.get("ocr_raw") or "").strip() for t in ocr_texts if t.get("ocr_raw")
                ]
            if matched_ocr and claimed_quote:
                best_cer = min(compute_cer(ocr_str, claimed_quote, normalize=True) for ocr_str in matched_ocr)
                fused_score = round(max(0.0, 1.0 - best_cer), 4)
                if best_cer > cfg.quote_cer_contradiction:
                    verdict = "contradicted"
                    reason_code = "QUOTE_MISMATCH"
                else:
                    verdict = "supported"

        elif ctype == "count":
            try:
                claimed_count = int(obj_raw)
            except (TypeError, ValueError):
                claimed_count = None
            det_source = bundle_entities if bundle_entities else pose_chars
            if claimed_count is not None and (det_source or "entities" in src_bundle):
                eligible_det = [
                    e
                    for e in det_source
                    if (panel_id in {"", "PAGE"} or e.get("panel_id") in {panel_id, None})
                    and float(e.get("conf", (e.get("q") or {}).get("raw_conf", 1.0))) >= cfg.count_mismatch_min_det_conf
                ]
                actual_count = len(eligible_det)
                if actual_count != claimed_count:
                    verdict = "contradicted"
                    reason_code = "COUNT_MISMATCH"
                else:
                    verdict = "supported"

        elif ctype == "expression":
            claim_tokens = expand_tag_closure({pred, obj} - {""}, implications)
            if any(
                tok in observed_tags and expanded_scores.get(tok, 0.0) >= cfg.tau_tag_ok for tok in claim_tokens
            ) or (claim_tokens & observed_emotions):
                verdict = "supported"
            else:
                conflict_found = False
                for tok in claim_tokens:
                    for opp in _EMOTION_OPPOSITES.get(tok, ()):
                        if expanded_scores.get(opp, 0.0) >= cfg.tau_tag_ok or opp in observed_emotions:
                            conflict_found = True
                            break
                if conflict_found:
                    verdict = "contradicted"
                    reason_code = "EXPRESSION_CONTRADICTION"

        else:
            # `entity`, `attribute`, `relation`, `action`
            claim_tokens = expand_tag_closure({pred, obj} - {""}, implications)
            non_holding_tokens = claim_tokens - {"holding"}
            s_tag = max((expanded_scores.get(tok, 0.0) for tok in non_holding_tokens), default=0.0)

            # Crop box expanded by cfg.crop_expand (`1.25`) overlap with detected object boxes
            ent_box = (bundle_ent_by_id.get(subj_id) or {}).get("bbox") or (pose_rec or {}).get("bbox")
            has_box_overlap = False
            if isinstance(ent_box, (list, tuple)) and len(ent_box) >= 4 and object_boxes:
                exp_box = _expand_bbox(list(ent_box), cfg.crop_expand)
                has_box_overlap = any(_boxes_overlap(exp_box, list(ob)) for ob in object_boxes)

            # Check explicit proportion contradiction (chibi tags/emotion vs tall adult claim)
            if chibi_observed and obj in {"realistic_adult_proportions", "realistic_adult", "tall_adult"}:
                verdict = "contradicted"
                reason_code = "CHIBI_PROPORTION_CONTRADICTION"
            elif bool(claim_tokens & _WEAPON_TOKENS):
                if pose_rec is not None and p_chibi < 0.5 and not overlap_evaluated:
                    claim_flags.append("POSE_EVIDENCE_MISSING")
                    flags.append("POSE_EVIDENCE_MISSING")
                # Weighted combination S = sum(w_i * s_i) / sum(w_i)
                s_pose = 0.0 if hands_free_confident else 0.7
                if pose_rec is not None and overlap_evaluated and w_pose > 0.0:
                    fused_score = round((1.0 * s_tag + w_pose * s_pose) / (1.0 + w_pose), 4)
                else:
                    fused_score = round(s_tag, 4)

                tag_empty = (
                    expanded_scores.get("empty_hands", 0.0) >= cfg.tau_tag_ok
                    or expanded_scores.get("unarmed", 0.0) >= cfg.tau_tag_ok
                )
                # Strict 3-part hard contradiction rule on pose + tag contradiction backup (NEVER hard-veto on chibi pose!)
                pose_hard_veto = (
                    pose_rec is not None
                    and p_chibi < 0.5
                    and s_tag < cfg.tau_tag_low
                    and not has_box_overlap
                    and hands_free_confident
                )
                tag_hard_veto = (pose_rec is None) and s_tag < cfg.tau_tag_low and not has_box_overlap and tag_empty
                if pose_hard_veto or tag_hard_veto:
                    verdict = "contradicted"
                    reason_code = "EMPTY_HANDS_WEAPON_CONTRADICTION"
                elif p_chibi >= 0.5 and s_tag < cfg.tau_tag_ok:
                    verdict = "unverifiable"
                elif fused_score >= cfg.tau_tag_ok or s_tag >= cfg.tau_tag_ok:
                    verdict = "supported"
                else:
                    verdict = "unverifiable"
            else:
                # General entity/attribute/relation/action + tag contradiction pairs
                pair_hit = False
                for ta, tb in contradiction_pairs:
                    if (ta in claim_tokens and expanded_scores.get(tb, 0.0) >= cfg.tau_tag_ok) or (
                        tb in claim_tokens and expanded_scores.get(ta, 0.0) >= cfg.tau_tag_ok
                    ):
                        pair_hit = True
                        reason_code = f"TAG_CONTRADICTION:{ta}_vs_{tb}"
                        break
                if pair_hit and p_chibi < 0.5:
                    verdict = "contradicted"
                elif s_tag >= cfg.tau_tag_ok:
                    verdict = "supported"
                elif p_chibi >= 0.5 and pose_rec is not None:
                    verdict = "unverifiable"

        if verdict == "contradicted":
            if cid:
                contradicted_ids.add(cid)
            contradictions.append({"claim_id": cid, "id": cid, "code": reason_code, "predicate": pred, "object": obj})

        verified_claims.append(
            {
                **cl,
                "id": cid,
                "verdict": verdict,
                "status": verdict,
                "contradiction_code": reason_code or None,
                "fused_score": fused_score,
                "flags": claim_flags,
            }
        )

    known_bubbles = {
        str(b.get("balloon_id") or b.get("bubble_id") or "")
        for b in (src_bundle.get("balloons") or src_bundle.get("bubbles") or [])
        if isinstance(b, dict)
    }
    for link in vlm_payload.get("speaker_links") or []:
        if not isinstance(link, dict):
            continue
        bid = str(link.get("bubble_id") or "")
        if known_bubbles and bid and bid not in known_bubbles:
            warnings.append(f"SPEAKER_LINK_UNKNOWN_BUBBLE:{bid}")

    return {
        "hard_contradiction": len(contradictions) > 0,
        "contradictions": contradictions,
        "warnings": warnings,
        "flags": sorted(set(flags)),
        "expanded_tags": sorted(observed_tags),
        "verified_claims": verified_claims,
    }


@register_stage("qa.vlm_consistency")
class QaVlmConsistencyStage:
    """Multi-sensor cross-verifier gating `vlm.page` promotion vs HITL hold (`SF-402`, `AF-07`)."""

    stage_key = "qa.vlm_consistency"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="rules")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        db = ctx.get("db")
        feature_store = ctx.get("feature_store")
        hitl_col = get_collection(db, "sf_hitl_items")
        pol, _ = load_effective_qa_policy()

        for unit in units:
            vlm_payload = dict(unit.inputs.get("vlm.page") or {})
            ctx_tags = dict(unit.inputs.get("ctx.tags") or {})
            chr_pose = dict(unit.inputs.get("chr.pose") or {}) or None
            chr_emo = dict(unit.inputs.get("chr.emotion_manpu") or {}) or None
            bundle = dict(unit.inputs.get("bun.assemble") or {}) or None
            txt_ocr = dict(unit.inputs.get("txt.ocr") or {}) or None

            check = verify_vlm_consistency(
                vlm_payload=vlm_payload,
                ctx_tags_payload=ctx_tags,
                chr_pose_payload=chr_pose,
                chr_emotion_payload=chr_emo,
                bundle_payload=bundle,
                txt_ocr_payload=txt_ocr,
                policy=pol,
            )

            hard_contradiction = bool(check["hard_contradiction"])
            vlm_fid = vlm_payload.get("_feature_id")
            promoted = False
            hitl_id: str | None = None
            hitl_svc = (
                HitlService(db=db, feature_store=feature_store)
                if db is not None and feature_store is not None
                else None
            )

            if not hard_contradiction:
                if feature_store is not None and vlm_fid:
                    await feature_store.promote_held_feature(
                        vlm_fid,
                        quality_updates={
                            "consistency_checked": True,
                            "hard_contradiction": False,
                            "qa_gate_tier": "T0_UNCALIBRATED",
                        },
                        by="qa.vlm_consistency",
                        reason="consistency_verified",
                    )
                    if hitl_svc is not None:
                        await hitl_svc.resolve_for_promoted_feature(str(vlm_fid), by="qa.vlm_consistency")
                    promoted = True
            else:
                if feature_store is not None and vlm_fid and ObjectId.is_valid(str(vlm_fid)):
                    await feature_store.update_quality_with_history(
                        ObjectId(str(vlm_fid)),
                        updates={"consistency_checked": True, "hard_contradiction": True},
                        by="qa.vlm_consistency",
                        reason="vlm_hard_contradiction",
                    )
                page_uid = unit.page_uid or unit.unit_id
                if hitl_svc is not None and vlm_fid:
                    res_hitl = await hitl_svc.ensure_held_item(
                        hold_feature_id=str(vlm_fid),
                        stage_key="vlm.page",
                        page_uid=page_uid,
                        manga_id=unit.manga_id or "",
                        chapter_id=unit.chapter_id or "",
                        reasons=["vlm_hard_contradiction"],
                        priority=1,
                        escalation_tier="T2_HITL",
                        claims=check["verified_claims"],
                        speaker_links=list(vlm_payload.get("speaker_links") or []),
                        contradictions=check["contradictions"],
                    )
                    hitl_id = res_hitl.get("item_id")
                elif hitl_col is not None:
                    now = datetime.now(timezone.utc)
                    existing = await hitl_col.find_one(
                        {"page_uid": page_uid, "reason": "vlm_hard_contradiction", "status": "open"}
                    )
                    if existing is None:
                        oid = ObjectId()
                        await hitl_col.insert_one(
                            {
                                "_id": oid,
                                "hold_feature_id": str(vlm_fid or ""),
                                "page_uid": page_uid,
                                "manga_id": unit.manga_id or "",
                                "chapter_id": unit.chapter_id or "",
                                "stage_key": "vlm.page",
                                "vlm_feature_id": str(vlm_fid or ""),
                                "status": "open",
                                "priority": 1,
                                "reason": "vlm_hard_contradiction",
                                "qa_gate_tier": "T2_HITL",
                                "contradictions": check["contradictions"],
                                "claims": check["verified_claims"],
                                "speaker_links": list(vlm_payload.get("speaker_links") or []),
                                "created_at": now,
                                "updated_at": now,
                            }
                        )
                        hitl_id = str(oid)
                    else:
                        hitl_id = str(existing["_id"])

            quality = build_quality_block(
                raw_conf=0.0 if hard_contradiction else 1.0,
                conf_status="uncalibrated",
                qa_gate_tier="T2_HITL" if hard_contradiction else "T0_UNCALIBRATED",
            )
            quality["flags"] = list(check.get("flags") or [])
            quality["consistency_checked"] = True
            quality["hard_contradiction"] = hard_contradiction

            yield UnitResult(
                unit_id=unit.unit_id,
                mode="rules",
                payload={
                    **check,
                    "promoted_vlm_page": promoted,
                    "hitl_item_id": hitl_id,
                },
                quality=quality,
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if not isinstance(result.payload.get("hard_contradiction"), bool):
            return [
                ValidationIssue(
                    code="QA_INVALID_CONTRADICTION_FLAG",
                    message="hard_contradiction must be boolean",
                    path="payload.hard_contradiction",
                )
            ]
        return []
