"""McCloud 6-class panel transition classifier: `cin.transition` (`07B`, SF-601)."""

from __future__ import annotations

import math
import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.vis_encoders import _load_vectors_by_slot

MCCLOUD_CLASSES: tuple[str, ...] = (
    "moment_to_moment",
    "action_to_action",
    "subject_to_subject",
    "scene_to_scene",
    "aspect_to_aspect",
    "non_sequitur",
)
VALID_MCCLOUD_SET = frozenset(MCCLOUD_CLASSES)


def _cosine_sim(a: list[float] | None, b: list[float] | None) -> float | None:
    if not a or not b or len(a) != len(b):
        return None
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(x * x for x in b))
    if na <= 1e-8 or nb <= 1e-8:
        return None
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    return max(-1.0, min(1.0, dot / (na * nb)))


def classify_panel_transition(
    *,
    prev_panel: dict[str, Any],
    curr_panel: dict[str, Any],
) -> dict[str, Any]:
    """Classify transition between two consecutive panels into McCloud's 6 classes."""
    prev_ents = {str(e) for e in (prev_panel.get("entity_ids") or []) if e}
    curr_ents = {str(e) for e in (curr_panel.get("entity_ids") or []) if e}
    shared_ents = prev_ents & curr_ents

    sim = prev_panel.get("siglip_sim_next")
    if sim is None:
        sim = _cosine_sim(prev_panel.get("embedding"), curr_panel.get("embedding"))
    cos_sim = 0.55 if sim is None else float(sim)

    prev_scene = prev_panel.get("scene_id")
    curr_scene = curr_panel.get("scene_id")
    scene_changed = bool(prev_scene and curr_scene and str(prev_scene) != str(curr_scene))

    raw_pose_delta = prev_panel.get("pose_delta")
    if raw_pose_delta is None:
        raw_pose_delta = curr_panel.get("pose_delta")
    pose_delta = float(raw_pose_delta) if raw_pose_delta is not None else 0.0
    action_score = max(
        float(prev_panel.get("action_score", 0.0)),
        float(curr_panel.get("action_score", 0.0)),
    )
    non_seq_cue = bool(prev_panel.get("non_sequitur_cue") or curr_panel.get("non_sequitur_cue"))
    dark_gutter = bool(prev_panel.get("dark_gutter_after") or curr_panel.get("dark_gutter_before"))
    total_text = int(prev_panel.get("text_count", 0)) + int(curr_panel.get("text_count", 0))

    if non_seq_cue or (cos_sim < 0.15 and not scene_changed and not dark_gutter):
        t_type = "non_sequitur"
        conf = 0.72
        reason = "disjoint_semantics_and_extreme_low_similarity"
    elif scene_changed or (dark_gutter and not shared_ents and cos_sim < 0.40):
        t_type = "scene_to_scene"
        conf = 0.80 if scene_changed else 0.74
        reason = "scene_boundary_or_dark_gutter"
    elif not prev_ents and not curr_ents and total_text == 0:
        t_type = "aspect_to_aspect"
        conf = 0.74
        reason = "no_subjects_atmosphere_establishment"
    elif shared_ents:
        if cos_sim >= 0.90 and pose_delta < 0.20 and action_score < 0.35:
            t_type = "moment_to_moment"
            conf = 0.82
            reason = "high_visual_continuity_same_subject"
        else:
            t_type = "action_to_action"
            conf = 0.78
            reason = "same_subject_pose_or_state_change"
    elif prev_ents or curr_ents:
        if cos_sim < 0.25 and total_text == 0:
            t_type = "scene_to_scene"
            conf = 0.68
            reason = "low_similarity_disjoint_subjects_no_dialogue"
        else:
            t_type = "subject_to_subject"
            conf = 0.76
            reason = "subject_shift_within_scene"
    else:
        t_type = "scene_to_scene" if cos_sim < 0.30 else "aspect_to_aspect"
        conf = 0.66
        reason = "fallback_visual_similarity"

    return {
        "from_panel_id": str(prev_panel.get("panel_id") or "p0"),
        "to_panel_id": str(curr_panel.get("panel_id") or "p1"),
        "transition_type": t_type,
        "confidence": round(conf, 4),
        "siglip_similarity": round(cos_sim, 4),
        "shared_entities": sorted(shared_ents),
        "reason": reason,
    }


def _pose_centroid(char_entry: dict[str, Any]) -> tuple[float, float] | None:
    kpts = char_entry.get("keypoints") or []
    pts = [(float(k[0]), float(k[1])) for k in kpts if isinstance(k, (list, tuple)) and len(k) >= 2]
    if not pts:
        return None
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


@register_stage("cin.transition")
class CinTransitionStage:
    """CPU/heuristic McCloud 6-class consecutive panel transition stage (`07B`, SF-601)."""

    stage_key = "cin.transition"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="heuristic", reason="Heuristic McCloud classifier ready")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        vector_store = ctx_dict.get("vector_store")
        for u in units:
            t0 = time.perf_counter()
            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            panels_raw = sorted(
                list(bundle.get("panels") or []),
                key=lambda p: (int(p.get("reading_order", 0)), str(p.get("panel_id") or "")),
            )
            entities = bundle.get("entities") or []
            text_regions = bundle.get("text_elements") or []

            siglip_doc = u.inputs.get("vis.siglip2") or {}
            siglip_slots = (
                await _load_vectors_by_slot(siglip_doc, vector_store)
                if isinstance(siglip_doc, dict) and vector_store is not None
                else {}
            )
            siglip_panels: dict[str, Any] = {}
            for s_idx, sp in enumerate(siglip_doc.get("panels") or []):
                if not isinstance(sp, dict) or not sp.get("panel_id"):
                    continue
                slot = str(sp.get("slot") or f"panel:{s_idx}")
                siglip_panels[str(sp["panel_id"])] = sp.get("embedding") or siglip_slots.get(slot)

            action_by_panel: dict[str, float] = {}
            for ap in (u.inputs.get("cin.action_lines") or {}).get("panels") or []:
                if isinstance(ap, dict) and ap.get("panel_id"):
                    action_by_panel[str(ap["panel_id"])] = float(
                        ap.get("kinetic_energy")
                        if ap.get("kinetic_energy") is not None
                        else ap.get("speedline_score", 0.0)
                    )
            pose_chars = (u.inputs.get("chr.pose") or {}).get("characters") or []
            pose_by_panel_ent: dict[tuple[str, str], tuple[float, float]] = {}
            for ch in pose_chars:
                pid = str(ch.get("panel_id") or "")
                eid = str(ch.get("entity_id") or "")
                cen = _pose_centroid(ch)
                if pid and eid and cen is not None:
                    pose_by_panel_ent[(pid, eid)] = cen

            ents_by_panel: dict[str, list[str]] = {}
            for e in entities:
                pid = str(e.get("panel_id") or "")
                eid = str(e.get("entity_id") or "")
                if pid and eid:
                    ents_by_panel.setdefault(pid, []).append(eid)

            text_count_by_panel: dict[str, int] = {}
            for tr in text_regions:
                pid = str(tr.get("panel_id") or "")
                if pid:
                    text_count_by_panel[pid] = text_count_by_panel.get(pid, 0) + 1

            enriched: list[dict[str, Any]] = []
            for p in panels_raw:
                pid = str(p.get("panel_id") or "")
                enriched.append(
                    {
                        "panel_id": pid,
                        "entity_ids": ents_by_panel.get(pid, []),
                        "embedding": siglip_panels.get(pid),
                        "text_count": text_count_by_panel.get(pid, 0),
                        "scene_id": p.get("scene_id"),
                        "action_score": action_by_panel.get(pid, 0.0),
                    }
                )

            transitions: list[dict[str, Any]] = []
            for idx in range(len(enriched) - 1):
                prev_p = dict(enriched[idx])
                curr_p = dict(enriched[idx + 1])
                shared = set(prev_p["entity_ids"]) & set(curr_p["entity_ids"])
                deltas: list[float] = []
                for eid in shared:
                    c1 = pose_by_panel_ent.get((prev_p["panel_id"], eid))
                    c2 = pose_by_panel_ent.get((curr_p["panel_id"], eid))
                    if c1 and c2:
                        deltas.append(math.hypot(c2[0] - c1[0], c2[1] - c1[1]))
                if deltas:
                    prev_p["pose_delta"] = max(deltas)
                transitions.append(classify_panel_transition(prev_panel=prev_p, curr_panel=curr_p))

            confs = [float(t["confidence"]) for t in transitions]
            mean_conf = sum(confs) / len(confs) if confs else 1.0
            quality = build_quality_block(raw_conf=mean_conf, conf_status="heuristic")
            yield UnitResult(
                unit_id=u.unit_id,
                payload={"transitions": transitions, "panel_count": len(enriched)},
                mode="heuristic",
                quality=quality,
                timings={"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        transitions = result.payload.get("transitions")
        if not isinstance(transitions, list):
            issues.append(
                ValidationIssue(code="MISSING_TRANSITIONS", message="transitions list required", path="transitions")
            )
            return issues
        for idx, tr in enumerate(transitions):
            if tr.get("transition_type") not in VALID_MCCLOUD_SET:
                issues.append(
                    ValidationIssue(
                        code="INVALID_MCCLOUD_CLASS",
                        message=f"Unknown McCloud class '{tr.get('transition_type')}'",
                        path=f"transitions[{idx}].transition_type",
                    )
                )
        return issues
