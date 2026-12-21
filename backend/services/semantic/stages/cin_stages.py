"""Cinematic CPU stages: `cin.action_lines`, `cin.pacing`, and `cin.shot_angle` (`07B §4`, SF-209)."""

from __future__ import annotations

import asyncio
import io
import math
import time
from collections.abc import AsyncIterator
from typing import Any

import cv2
import numpy as np
from PIL import Image

from backend.services.semantic.bundle.v3_adapter import get_cpu_semaphore
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.vis_tone_motion import _compute_action_line_geometry

PPS_FORMULA_VERSION = "pps-proposed-1.0.0"
DEFAULT_PPS_SNAPSHOT: dict[str, Any] = {
    "version": "default-v1",
    "p95_panels": 8.0,
    "p95_speech": 10.0,
    "p95_sfx": 4.0,
}
VALID_SHOT_SCALES = {"ECU", "CU", "MCU", "MS", "MLS", "LS", "ELS"}
VALID_CAMERA_ANGLES = {"eye_level", "high", "low", "birds_eye", "worms_eye"}


def _crop_panel_canonical_256(gray_page: np.ndarray, bbox: list[float]) -> np.ndarray:
    h, w = gray_page.shape[:2]
    bx1, by1, bx2, by2 = [float(c) for c in bbox]
    x1, y1 = max(0, int(round(bx1 * w))), max(0, int(round(by1 * h)))
    x2, y2 = min(w, max(x1 + 1, int(round(bx2 * w)))), min(h, max(y1 + 1, int(round(by2 * h))))
    crop = gray_page[y1:y2, x1:x2]
    max_side = max(crop.shape[:2])
    if max_side != 256 and max_side >= 16:
        scale = 256.0 / float(max_side)
        nw = max(16, int(round(crop.shape[1] * scale)))
        nh = max(16, int(round(crop.shape[0] * scale)))
        interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LINEAR
        return cv2.resize(crop, (nw, nh), interpolation=interp)
    return crop


# ---------------------------------------------------------------------------
# Stage 1: `cin.action_lines`
# ---------------------------------------------------------------------------


def _analyze_panel_action_lines(
    gray_page: np.ndarray | None,
    panel: dict[str, Any],
    tm_named: dict[str, Any] | None = None,
) -> dict[str, Any]:
    pid = str(panel.get("panel_id") or "p0")
    bbox = [float(c) for c in (panel.get("bbox") or [0.0, 0.0, 1.0, 1.0])]

    if gray_page is not None:
        crop = _crop_panel_canonical_256(gray_page, bbox)
        rci, parallelism, dom_rad, focus_center = _compute_action_line_geometry(crop)
        ph, pw = crop.shape[:2]
        inner = crop[4 : max(5, ph - 4), 4 : max(5, pw - 4)]
        edges = cv2.Canny(inner, 60, 160)
        lines = cv2.HoughLinesP(edges, 1.0, math.pi / 180.0, threshold=24, minLineLength=18, maxLineGap=6)
        diag = max(1.0, math.hypot(inner.shape[1], inner.shape[0]))
        total_len = 0.0
        seg_count = 0
        if lines is not None:
            for seg in lines.reshape(-1, 4):
                total_len += math.hypot(float(seg[2] - seg[0]), float(seg[3] - seg[1]))
                seg_count += 1
        kinetic = max(0.0, min(1.0, total_len / (12.0 * diag)))
        dom_deg = round(math.degrees(dom_rad), 3)
    elif tm_named is not None:
        rci = float(tm_named.get("RCI", 0.0))
        parallelism = float(tm_named.get("parallelism", 0.0))
        dom_deg = float(tm_named.get("dominant_angle_deg", 0.0))
        focus_center = list(tm_named.get("focus_center") or [0.5, 0.5])
        kinetic = max(0.0, min(1.0, float(tm_named.get("edge_density", 0.0)) * 3.5))
        seg_count = 0
    else:
        rci, parallelism, dom_deg, focus_center, kinetic, seg_count = 0.0, 0.0, 0.0, [0.5, 0.5], 0.0, 0

    speedline_score = round(max(0.0, min(1.0, parallelism * min(1.0, kinetic * 2.5))), 4)
    focus_score = round(max(0.0, min(1.0, rci * min(1.0, kinetic * 2.5))), 4)

    if kinetic < 0.04:
        line_class = "none"
    elif focus_score >= 0.52 and focus_score >= speedline_score:
        line_class = "focus_lines"
    elif speedline_score >= 0.52:
        line_class = "speed_lines"
    else:
        line_class = "ambient"

    return {
        "panel_id": pid,
        "line_class": line_class,
        "speedline_score": speedline_score,
        "focus_score": focus_score,
        "direction_deg": dom_deg,
        "focus_center": focus_center,
        "kinetic_energy": round(kinetic, 4),
        "segment_count": seg_count,
        "q": build_quality_block(raw_conf=max(0.6, speedline_score, focus_score), conf_status="heuristic"),
    }


@register_stage("cin.action_lines")
class CinActionLinesStage:
    stage_key = "cin.action_lines"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                asm = u.inputs.get("bun.assemble") or {}
                bundle = asm.get("bundle") or asm
                panels = bundle.get("panels") or [{"panel_id": "p0", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]}]
                tm_doc = u.inputs.get("vis.tone_motion") or {}
                tm_by_pid = {str(p.get("panel_id")): p.get("named") for p in (tm_doc.get("panels") or [])}

                gray: np.ndarray | None = None
                if u.image_bytes is not None:
                    with Image.open(io.BytesIO(u.image_bytes)) as im:
                        gray = np.asarray(im.convert("L"), dtype=np.uint8)

                sem = get_cpu_semaphore()
                async with sem:
                    out_panels = await asyncio.to_thread(
                        lambda g=gray, ps=panels, tmap=tm_by_pid: [
                            _analyze_panel_action_lines(g, p, tmap.get(str(p.get("panel_id")))) for p in ps
                        ]
                    )

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={"panels": out_panels},
                    mode="exact",
                    quality={"raw_conf": 0.9, "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="ACTION_LINES_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for idx, p in enumerate(result.payload.get("panels") or []):
            if p.get("line_class") not in {"speed_lines", "focus_lines", "ambient", "none"}:
                issues.append(
                    ValidationIssue(
                        code="INVALID_LINE_CLASS",
                        message=str(p.get("line_class")),
                        path=f"panels[{idx}].line_class",
                    )
                )
        return issues


# ---------------------------------------------------------------------------
# Stage 2: `cin.pacing` (Page Pacing Score + Viewing Time Proxy)
# ---------------------------------------------------------------------------


def compute_page_pacing(
    *,
    panel_count: int,
    speech_count: int,
    speech_area_ratio: float,
    word_count: int,
    sfx_count: int,
    action_density: float,
    white_space_ratio: float,
    snapshot: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Deterministic, monotonically non-decreasing Page Pacing Score (`07B §4`)."""
    snap = dict(DEFAULT_PPS_SNAPSHOT)
    if snapshot:
        snap.update(snapshot)

    p95_panels = max(1.0, float(snap.get("p95_panels", 8.0)))
    p95_speech = max(1.0, float(snap.get("p95_speech", 10.0)))
    p95_sfx = max(1.0, float(snap.get("p95_sfx", 4.0)))

    z_panels = max(0.0, min(1.0, float(panel_count) / p95_panels))
    z_action = max(0.0, min(1.0, float(action_density)))
    z_speech = max(
        0.0, min(1.0, 0.7 * (float(speech_count) / p95_speech) + 0.3 * max(0.0, min(1.0, speech_area_ratio * 2.5)))
    )
    z_sfx = max(0.0, min(1.0, float(sfx_count) / p95_sfx))
    z_detail = max(0.0, min(1.0, 1.0 - max(0.0, min(1.0, float(white_space_ratio)))))

    pps = max(
        0.0,
        min(
            1.0,
            0.25 * z_panels + 0.25 * z_action + 0.20 * z_speech + 0.15 * z_sfx + 0.15 * z_detail,
        ),
    )

    view_sec = 1.2 + 0.22 * max(0, int(word_count)) + 0.55 * max(0, int(panel_count)) + 1.8 * z_detail
    base_sec = 1.2 + 0.55 * max(1, int(panel_count))
    dilation = view_sec / max(0.5, base_sec)

    return {
        "pps": round(pps, 6),
        "predicted_view_seconds": round(view_sec, 3),
        "time_dilation_proxy": round(dilation, 4),
        "components": {
            "z_panels": round(z_panels, 4),
            "z_action": round(z_action, 4),
            "z_speech": round(z_speech, 4),
            "z_sfx": round(z_sfx, 4),
            "z_detail": round(z_detail, 4),
        },
        "formula_version": PPS_FORMULA_VERSION,
        "normalization_snapshot": snap,
    }


@register_stage("cin.pacing")
class CinPacingStage:
    stage_key = "cin.pacing"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="proposed_formula")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        cfg = ctx_dict.get("config") or {}
        snap = cfg.get("normalization_snapshot")

        for u in units:
            t0 = time.perf_counter()
            try:
                asm = u.inputs.get("bun.assemble") or {}
                bundle = asm.get("bundle") or asm
                ocr_doc = u.inputs.get("txt.ocr") or {}
                act_doc = u.inputs.get("cin.action_lines") or {}
                tm_doc = u.inputs.get("vis.tone_motion") or {}

                panels = bundle.get("panels") or []
                panel_count = len(panels)

                texts = ocr_doc.get("texts") or bundle.get("text_elements") or []
                speech_count = 0
                sfx_count = 0
                word_count = 0
                speech_area = 0.0
                for t in texts:
                    role = str(t.get("role") or t.get("layer_type") or "")
                    bbox = t.get("bbox") or [0.0, 0.0, 0.0, 0.0]
                    area = max(0.0, (float(bbox[2]) - float(bbox[0])) * (float(bbox[3]) - float(bbox[1])))
                    if role == "sfx":
                        sfx_count += 1
                    else:
                        speech_count += 1
                        speech_area += area
                        norm_txt = str(t.get("normalized") or t.get("ocr_raw") or "").strip()
                        if norm_txt:
                            word_count += max(1, len(norm_txt.split()))

                if act_doc.get("panels"):
                    action_density = sum(float(p.get("kinetic_energy", 0.0)) for p in act_doc["panels"]) / max(
                        1, len(act_doc["panels"])
                    )
                elif tm_doc.get("panels"):
                    action_density = sum(
                        float((p.get("named") or {}).get("edge_density", 0.0)) * 3.0 for p in tm_doc["panels"]
                    ) / max(1, len(tm_doc["panels"]))
                else:
                    action_density = 0.0

                if panels:
                    white_space = sum(
                        float((p.get("artistic_signals") or {}).get("white_space_ratio", 0.85)) for p in panels
                    ) / len(panels)
                else:
                    white_space = 1.0

                payload = compute_page_pacing(
                    panel_count=panel_count,
                    speech_count=speech_count,
                    speech_area_ratio=min(1.0, speech_area),
                    word_count=word_count,
                    sfx_count=sfx_count,
                    action_density=action_density,
                    white_space_ratio=white_space,
                    snapshot=snap if isinstance(snap, dict) else None,
                )
                payload["q"] = build_quality_block(raw_conf=0.85, conf_status="heuristic")

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode="proposed_formula",
                    quality={"raw_conf": 0.85, "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="CIN_PACING_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        pps = float(result.payload.get("pps", -1.0))
        if not (0.0 <= pps <= 1.0):
            issues.append(ValidationIssue(code="INVALID_PPS", message=f"pps={pps} out of [0,1]", path="pps"))
        if not result.payload.get("formula_version"):
            issues.append(
                ValidationIssue(
                    code="MISSING_FORMULA_VERSION", message="formula_version missing", path="formula_version"
                )
            )
        return issues


# ---------------------------------------------------------------------------
# Stage 3: `cin.shot_angle` (Shot Scale + Camera Angle + Dutch Tilt)
# ---------------------------------------------------------------------------


def _estimate_horizon_tilt_deg(gray_page: np.ndarray | None, bbox: list[float]) -> float:
    """Measure dominant structural line tilt relative to nearest cardinal axis in `[-45, 45]` deg."""
    if gray_page is None:
        return 0.0
    crop = _crop_panel_canonical_256(gray_page, bbox)
    ph, pw = crop.shape[:2]
    inner = crop[6 : max(7, ph - 6), 6 : max(7, pw - 6)]
    if inner.size < 64:
        return 0.0

    edges = cv2.Canny(inner, 60, 160)
    lines = cv2.HoughLinesP(edges, 1.0, math.pi / 180.0, threshold=22, minLineLength=24, maxLineGap=6)
    if lines is None or len(lines) == 0:
        return 0.0

    tilts: list[float] = []
    lengths: list[float] = []
    for x1, y1, x2, y2 in lines.reshape(-1, 4):
        dx = float(x2 - x1)
        dy = float(y2 - y1)
        seg_len = math.hypot(dx, dy)
        if seg_len < 16.0:
            continue
        ang_deg = math.degrees(math.atan2(dy, dx))  # [-180, 180]
        # Fold to [-45, 45] deviation from nearest horizontal/vertical axis
        folded = ((ang_deg + 45.0) % 90.0) - 45.0
        tilts.append(folded)
        lengths.append(seg_len)

    if not tilts:
        return 0.0

    # Length-weighted median tilt
    order = np.argsort(tilts)
    sorted_t = np.asarray(tilts)[order]
    sorted_w = np.asarray(lengths)[order]
    cum_w = np.cumsum(sorted_w)
    mid_idx = int(np.searchsorted(cum_w, 0.5 * cum_w[-1]))
    return round(float(sorted_t[min(mid_idx, len(sorted_t) - 1)]), 3)


def _bbox_area(b: list[float]) -> float:
    return max(0.0, float(b[2]) - float(b[0])) * max(0.0, float(b[3]) - float(b[1]))


@register_stage("cin.shot_angle")
class CinShotAngleStage:
    stage_key = "cin.shot_angle"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(
            status="degraded",
            mode="heuristic",
            reasons=["MODEL_NOT_INSTALLED:dinov2_vitl14_reg"],
            missing_models=["dinov2_vitl14_reg"],
        )

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        dutch_tau = float((ctx_dict.get("config") or {}).get("dutch_tilt_tau_deg", 10.0))

        for u in units:
            t0 = time.perf_counter()
            try:
                asm = u.inputs.get("bun.assemble") or {}
                bundle = asm.get("bundle") or asm
                panels = bundle.get("panels") or []
                entities = bundle.get("entities") or []
                tags_doc = u.inputs.get("ctx.tags") or {}
                tags_by_pid = {
                    str(p.get("panel_id")): {
                        str(tg.get("tag", "")).lower().replace("_", " "): float(tg.get("p", 0.0))
                        for tg in (p.get("general") or [])
                    }
                    for p in (tags_doc.get("panels") or [])
                }
                depth_doc = u.inputs.get("cin.depth") or {}
                depth_by_pid = {
                    str(p.get("panel_id")): p
                    for p in (depth_doc.get("panels") or [])
                    if isinstance(p, dict) and p.get("panel_id")
                }

                gray: np.ndarray | None = None
                if u.image_bytes is not None:
                    with Image.open(io.BytesIO(u.image_bytes)) as im:
                        gray = np.asarray(im.convert("L"), dtype=np.uint8)

                ents_by_pid: dict[str, list[dict[str, Any]]] = {}
                for ent in entities:
                    pid = ent.get("panel_id")
                    if pid is not None:
                        ents_by_pid.setdefault(str(pid), []).append(ent)

                out_panels: list[dict[str, Any]] = []
                any_available = False
                for idx, p in enumerate(panels):
                    pid = str(p.get("panel_id") or f"p{idx}")
                    pbbox = [float(c) for c in (p.get("bbox") or [0.0, 0.0, 1.0, 1.0])]
                    p_area = max(1e-6, _bbox_area(pbbox))
                    p_h = max(1e-5, pbbox[3] - pbbox[1])
                    tilt_deg = _estimate_horizon_tilt_deg(gray, pbbox)
                    p_ents = ents_by_pid.get(pid, [])
                    p_tags = tags_by_pid.get(pid, {})
                    p_depth = depth_by_pid.get(pid, {})

                    is_dutch = bool(abs(tilt_deg) > dutch_tau or p_tags.get("dutch angle", 0.0) >= 0.30)

                    # RD-08: Infer camera_angle from WD tags + geometry; return None + reason if insufficient evidence
                    above_p = max(
                        p_tags.get("from above", 0.0),
                        p_tags.get("high angle", 0.0),
                        p_tags.get("bird's eye", 0.0),
                        p_tags.get("aerial", 0.0),
                        p_tags.get("looking down", 0.0) * 0.85,
                    )
                    below_p = max(
                        p_tags.get("from below", 0.0),
                        p_tags.get("low angle", 0.0),
                        p_tags.get("worm's eye", 0.0),
                        p_tags.get("looking up", 0.0) * 0.85,
                    )
                    eye_tag_p = max(
                        p_tags.get("straight-on", 0.0),
                        p_tags.get("facing viewer", 0.0),
                        p_tags.get("looking at viewer", 0.0),
                        p_tags.get("portrait", 0.0),
                        p_tags.get("profile", 0.0),
                    )
                    cam_angle: str | None = None
                    cam_reason: str | None = None
                    if above_p >= 0.30 and above_p >= below_p:
                        cam_angle = (
                            "birds_eye" if (above_p >= 0.72 or p_tags.get("bird's eye", 0.0) >= 0.35) else "high"
                        )
                        cam_reason = "wd_tag_above"
                    elif below_p >= 0.30 and below_p > above_p:
                        cam_angle = "worms_eye" if (below_p >= 0.72 or p_tags.get("worm's eye", 0.0) >= 0.35) else "low"
                        cam_reason = "wd_tag_below"
                    elif eye_tag_p >= 0.35:
                        cam_angle = "eye_level"
                        cam_reason = "wd_tag_eye_level"
                    else:
                        # Geometry signal: vertical placement of detected face inside panel or depth vertical gradient
                        face_ents = [e for e in p_ents if e.get("kind") == "face"]
                        vgrad = p_depth.get("vertical_gradient")
                        if face_ents:
                            main_face = max(face_ents, key=lambda e: _bbox_area(e["bbox"]))
                            fc_y = ((float(main_face["bbox"][1]) + float(main_face["bbox"][3])) * 0.5 - pbbox[1]) / p_h
                            if fc_y <= 0.22:
                                cam_angle = "low"
                                cam_reason = "face_vertical_geometry"
                            elif fc_y >= 0.74:
                                cam_angle = "high"
                                cam_reason = "face_vertical_geometry"
                            else:
                                cam_angle = "eye_level"
                                cam_reason = "face_vertical_geometry"
                        elif isinstance(vgrad, (int, float)) and abs(float(vgrad)) >= 0.25:
                            cam_angle = "high" if float(vgrad) > 0 else "low"
                            cam_reason = "depth_vertical_gradient"
                        else:
                            cam_angle = None
                            cam_reason = "INSUFFICIENT_EVIDENCE"

                    if p_ents:
                        any_available = True
                        face_ratio = max(
                            (_bbox_area(e["bbox"]) / p_area for e in p_ents if e.get("kind") == "face"),
                            default=0.0,
                        )
                        body_ratio = max(
                            (_bbox_area(e["bbox"]) / p_area for e in p_ents if e.get("kind") == "body"),
                            default=0.0,
                        )
                        if face_ratio >= 0.45:
                            scale = "ECU"
                        elif face_ratio >= 0.18:
                            scale = "CU"
                        elif face_ratio >= 0.08 or body_ratio >= 0.65:
                            scale = "MCU"
                        elif body_ratio >= 0.35:
                            scale = "MS"
                        elif body_ratio >= 0.18:
                            scale = "MLS"
                        elif max(face_ratio, body_ratio) >= 0.025:
                            scale = "LS"
                        else:
                            scale = "ELS"

                        out_panels.append(
                            {
                                "panel_id": pid,
                                "status": "ok",
                                "source_mode": "heuristic",
                                "shot_scale": scale,
                                "camera_angle": cam_angle,
                                "camera_angle_reason": cam_reason,
                                "horizon_tilt_deg": tilt_deg,
                                "is_dutch": is_dutch,
                                "face_to_panel_ratio": round(face_ratio, 4),
                                "body_to_panel_ratio": round(body_ratio, 4),
                                "q": build_quality_block(raw_conf=0.80, conf_status="heuristic"),
                            }
                        )
                    elif p_tags:
                        any_available = True
                        if p_tags.get("close-up", 0.0) >= 0.30 or p_tags.get("face", 0.0) >= 0.55:
                            scale = "CU"
                        elif (
                            p_tags.get("upper body", 0.0) >= 0.30
                            or p_tags.get("cowboy shot", 0.0) >= 0.30
                            or p_tags.get("portrait", 0.0) >= 0.35
                        ):
                            scale = "MS"
                        elif p_tags.get("full body", 0.0) >= 0.30:
                            scale = "MLS"
                        elif (
                            p_tags.get("wide shot", 0.0) >= 0.30
                            or p_tags.get("scenery", 0.0) >= 0.40
                            or p_tags.get("landscape", 0.0) >= 0.35
                            or p_tags.get("outdoors", 0.0) >= 0.50
                        ):
                            scale = "LS"
                        else:
                            scale = "MS"
                        out_panels.append(
                            {
                                "panel_id": pid,
                                "status": "ok",
                                "source_mode": "tag_mapped",
                                "shot_scale": scale,
                                "camera_angle": cam_angle,
                                "camera_angle_reason": cam_reason,
                                "horizon_tilt_deg": tilt_deg,
                                "is_dutch": is_dutch,
                                "q": build_quality_block(raw_conf=0.72, conf_status="heuristic"),
                            }
                        )
                    else:
                        # Honest `unavailable` when both entities and ctx.tags are absent (`07B §4`)
                        out_panels.append(
                            {
                                "panel_id": pid,
                                "status": "unavailable",
                                "source_mode": "unavailable",
                                "shot_scale": None,
                                "camera_angle": None,
                                "camera_angle_reason": "MISSING_ENTITIES_AND_TAGS",
                                "horizon_tilt_deg": tilt_deg,
                                "is_dutch": is_dutch,
                                "reasons": ["MISSING_ENTITIES_AND_TAGS"],
                            }
                        )

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                q_block: dict[str, Any] = {"raw_conf": 0.78 if any_available else 0.5, "conf_status": "heuristic"}
                if not any_available:
                    q_block["warnings"] = ["ALL_PANELS_SHOT_SCALE_UNAVAILABLE"]

                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={"panels": out_panels},
                    mode="heuristic",
                    quality=q_block,
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="SHOT_ANGLE_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for idx, p in enumerate(result.payload.get("panels") or []):
            st_val = p.get("status")
            sc_val = p.get("shot_scale")
            if st_val == "unavailable" and sc_val is not None:
                issues.append(
                    ValidationIssue(
                        code="UNAVAILABLE_SHOT_SCALE_NOT_NULL",
                        message="shot_scale must be None when status=='unavailable'",
                        path=f"panels[{idx}].shot_scale",
                    )
                )
            if sc_val is not None and sc_val not in VALID_SHOT_SCALES:
                issues.append(
                    ValidationIssue(
                        code="INVALID_SHOT_SCALE",
                        message=str(sc_val),
                        path=f"panels[{idx}].shot_scale",
                    )
                )
        return issues
