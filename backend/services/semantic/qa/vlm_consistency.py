"""`qa.vlm_consistency` stage runner (`07D §4`, `SF-402`): cross-sensor verification & HITL escalation."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncIterator

from bson import ObjectId

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.qa.hitl_service import HitlService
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


def verify_vlm_consistency(
    *,
    vlm_payload: dict[str, Any],
    ctx_tags_payload: dict[str, Any],
    chr_pose_payload: dict[str, Any] | None = None,
    chr_emotion_payload: dict[str, Any] | None = None,
    bundle_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run 5-step multi-sensor consistency check on held VLM claims (`07D §4`)."""
    implications, contradiction_pairs = load_tag_implications()

    raw_tag_items = ctx_tags_payload.get("top_tags") or ctx_tags_payload.get("tags") or []
    observed_tags: set[str] = set()
    for item in raw_tag_items:
        if isinstance(item, dict):
            name = str(item.get("tag") or item.get("name") or "").strip().lower()
            score = float(item.get("score", 1.0))
            if name and score >= 0.30:
                observed_tags.add(name)
        elif isinstance(item, str) and item.strip():
            observed_tags.add(item.strip().lower())

    expanded_tags = expand_tag_closure(observed_tags, implications)

    # Check chibi signal across ctx.tags and chr.emotion_manpu
    emo_entities = (chr_emotion_payload or {}).get("entities") or []
    chibi_observed = ("chibi" in expanded_tags) or any(
        bool(ent.get("is_chibi")) or float(ent.get("head_to_body_ratio", 0.0) or 0.0) >= 0.35
        for ent in emo_entities
        if isinstance(ent, dict)
    )
    if chibi_observed:
        expanded_tags.add("chibi")

    # Pose empty-hand indicator if available
    pose_entities = (chr_pose_payload or {}).get("entities") or []
    pose_empty_hands = any(ent.get("hands_free") is True for ent in pose_entities if isinstance(ent, dict))
    if pose_empty_hands and "weapon" not in expanded_tags:
        expanded_tags.add("empty_hands")

    contradictions: list[dict[str, Any]] = []
    warnings: list[str] = []
    verified_claims: list[dict[str, Any]] = []

    claims = vlm_payload.get("claims") or []
    for cl in claims:
        if not isinstance(cl, dict):
            continue
        cid = str(cl.get("claim_id") or "")
        pred = str(cl.get("predicate") or "").strip().lower()
        obj = str(cl.get("object") or "").strip().lower()
        claim_tokens = expand_tag_closure({pred, obj} - {""}, implications)

        claim_contradicted = False
        reason_code = ""
        # Step 2: Weapon/holding vs empty_hands
        if ("holding" in claim_tokens or "weapon" in claim_tokens or "sword" in claim_tokens) and (
            ("empty_hands" in expanded_tags or "unarmed" in expanded_tags)
            and not (claim_tokens & (expanded_tags - {"holding"}))
        ):
            claim_contradicted = True
            reason_code = "EMPTY_HANDS_WEAPON_CONTRADICTION"

        # Step 3: Chibi vs realistic adult proportion
        if chibi_observed and obj in {"realistic_adult_proportions", "realistic_adult", "tall_adult"}:
            claim_contradicted = True
            reason_code = "CHIBI_PROPORTION_CONTRADICTION"

        # Step 4: Generic implication contradiction pairs
        if not claim_contradicted:
            for a, b in contradiction_pairs:
                if (a in claim_tokens and b in expanded_tags) or (b in claim_tokens and a in expanded_tags):
                    claim_contradicted = True
                    reason_code = f"TAG_CONTRADICTION:{a}_VS_{b}"
                    break

        if claim_contradicted:
            contradictions.append(
                {
                    "claim_id": cid,
                    "code": reason_code,
                    "predicate": pred,
                    "object": obj,
                    "observed_evidence": sorted(expanded_tags)[:20],
                }
            )
            verified_claims.append({**cl, "status": "contradicted", "contradiction_code": reason_code})
        else:
            supported = bool(claim_tokens & expanded_tags)
            verified_claims.append({**cl, "status": "verified" if supported else "unchecked_consistent"})

    # Step 5: Speaker / bubble sanity
    src_bundle = (
        bundle_payload["bundle"]
        if isinstance(bundle_payload, dict) and isinstance(bundle_payload.get("bundle"), dict)
        else (bundle_payload or {})
    )
    known_bubbles = {
        str(b.get("balloon_id") or b.get("bubble_id") or b.get("id"))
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
        "expanded_tags": sorted(expanded_tags),
        "verified_claims": verified_claims,
    }


@register_stage("qa.vlm_consistency")
class QaVlmConsistencyStage:
    """Multi-sensor cross-verifier gating `vlm.page` promotion vs HITL hold (`SF-402`)."""

    stage_key = "qa.vlm_consistency"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="rules")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        db = ctx.get("db")
        feature_store = ctx.get("feature_store")
        hitl_col = get_collection(db, "sf_hitl_items")

        for unit in units:
            vlm_payload = dict(unit.inputs.get("vlm.page") or {})
            ctx_tags = dict(unit.inputs.get("ctx.tags") or {})
            chr_pose = dict(unit.inputs.get("chr.pose") or {}) or None
            chr_emo = dict(unit.inputs.get("chr.emotion_manpu") or {}) or None
            bundle = dict(unit.inputs.get("bun.assemble") or {}) or None

            check = verify_vlm_consistency(
                vlm_payload=vlm_payload,
                ctx_tags_payload=ctx_tags,
                chr_pose_payload=chr_pose,
                chr_emotion_payload=chr_emo,
                bundle_payload=bundle,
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
