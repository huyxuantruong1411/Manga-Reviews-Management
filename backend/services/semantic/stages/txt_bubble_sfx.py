"""Stages `txt.bubble_type` (6-class morphology + cognitive constraints) & `txt.sfx` Tier 1-2 (`07B §2`, SF-208)."""

from __future__ import annotations

import io
import json
import math
import re
import time
import unicodedata
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner

BUBBLE_CLASSES = ("NORMAL", "SHOUT", "THOUGHT", "WHISPER", "NARRATION_BOX", "ELECTRONIC")
TAXONOMY_ALIASES = {
    "NORMAL": "normal_speech",
    "SHOUT": "shout_burst",
    "THOUGHT": "thought_cloud",
    "WHISPER": "whisper_overlay",
    "NARRATION_BOX": "narration_box",
    "ELECTRONIC": "broadcast_jagged",
}


def cognitive_constraints_for_class(bubble_class: str) -> dict[str, Any]:
    """Return epistemic & acoustic constraints for MNKG (`07B §2`, Phần 3 §2.2)."""
    if bubble_class == "THOUGHT":
        return {
            "audible": False,
            "volume": "silent",
            "visible_to_other_characters": False,
            "channel": "thought",
            "remote_speaker": False,
            "speaker_override": "__keep__",
        }
    if bubble_class == "WHISPER":
        return {
            "audible": True,
            "volume": "low",
            "visible_to_other_characters": True,
            "channel": "acoustic",
            "remote_speaker": False,
            "speaker_override": "__keep__",
        }
    if bubble_class == "SHOUT":
        return {
            "audible": True,
            "volume": "high",
            "visible_to_other_characters": True,
            "channel": "acoustic",
            "remote_speaker": False,
            "speaker_override": "__keep__",
        }
    if bubble_class == "NARRATION_BOX":
        return {
            "audible": False,
            "volume": "narrator",
            "visible_to_other_characters": False,
            "channel": "narration",
            "remote_speaker": False,
            "speaker_override": None,
        }
    if bubble_class == "ELECTRONIC":
        return {
            "audible": True,
            "volume": "normal",
            "visible_to_other_characters": True,
            "channel": "electronic",
            "remote_speaker": True,
            "speaker_override": "__keep__",
        }
    return {
        "audible": True,
        "volume": "normal",
        "visible_to_other_characters": True,
        "channel": "acoustic",
        "remote_speaker": False,
        "speaker_override": "__keep__",
    }


def _sample_contour_dashes(gray: np.ndarray | None, pts_px: np.ndarray) -> tuple[float, int]:
    """Walk closed contour in 1px steps and return `(dash_gap_ratio, transition_count)`."""
    if gray is None or pts_px.shape[0] < 3:
        return 0.0, 0
    h, w = gray.shape[:2]
    samples: list[int] = []
    n = pts_px.shape[0]
    for i in range(n):
        x1, y1 = float(pts_px[i, 0]), float(pts_px[i, 1])
        x2, y2 = float(pts_px[(i + 1) % n, 0]), float(pts_px[(i + 1) % n, 1])
        seg_len = max(1, int(round(math.hypot(x2 - x1, y2 - y1))))
        for s in range(seg_len):
            t = s / float(seg_len)
            sx = int(round(x1 + (x2 - x1) * t))
            sy = int(round(y1 + (y2 - y1) * t))
            y0, y_end = max(0, sy - 2), min(h, sy + 3)
            x0, x_end = max(0, sx - 2), min(w, sx + 3)
            patch = gray[y0:y_end, x0:x_end]
            has_ink = 1 if (patch.size > 0 and int(np.min(patch)) < 175) else 0
            samples.append(has_ink)

    if len(samples) < 24:
        return 0.0, 0
    transitions = sum(1 for i in range(len(samples)) if samples[i] != samples[(i + 1) % len(samples)])
    ink_ratio = sum(samples) / float(len(samples))
    if ink_ratio <= 0.05:
        # Unrendered/synthetic contour with no border drawn at all -> not a dashed border
        return 0.0, 0
    gap_ratio = 1.0 - ink_ratio
    return round(gap_ratio, 4), transitions


def classify_single_balloon(
    balloon: dict[str, Any],
    *,
    gray: np.ndarray | None,
    page_w: int = 1000,
    page_h: int = 1000,
) -> dict[str, Any]:
    bid = str(balloon.get("balloon_id") or "b0")
    bbox = [float(c) for c in (balloon.get("bbox") or [0.1, 0.1, 0.3, 0.2])]
    poly = balloon.get("polygon")
    if not isinstance(poly, list) or len(poly) < 3:
        x1, y1, x2, y2 = bbox
        poly = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]

    pts_f = np.array([[float(p[0]) * page_w, float(p[1]) * page_h] for p in poly], dtype=np.float32)
    pts_i = np.round(pts_f).astype(np.int32)

    area = max(1.0, float(cv2.contourArea(pts_f)))
    perim = max(1.0, float(cv2.arcLength(pts_f, True)))
    spikiness = (perim * perim) / (4.0 * math.pi * area)

    hull = cv2.convexHull(pts_f)
    hull_area = max(area, float(cv2.contourArea(hull)))
    convexity = area / max(1.0, hull_area)

    # Count distinct inward concavity clefts via convexityDefects
    cleft_count = 0
    sharp_outward_count = 0
    try:
        pts_cv = pts_i.reshape(-1, 1, 2)
        hull_idx = cv2.convexHull(pts_cv, returnPoints=False)
        if hull_idx is not None and len(hull_idx) >= 3 and len(pts_i) >= 5:
            defects = cv2.convexityDefects(pts_cv, hull_idx)
            if defects is not None:
                diag = math.hypot(
                    (bbox[2] - bbox[0]) * page_w,
                    (bbox[3] - bbox[1]) * page_h,
                )
                min_depth_px = max(2.5, 0.025 * diag)
                for d in defects.reshape(-1, 4):
                    depth_px = float(d[3]) / 256.0
                    if depth_px >= min_depth_px:
                        cleft_count += 1
    except cv2.error:
        cleft_count = 0

    # Measure acute outward vertex spikes
    n_pts = len(pts_f)
    if n_pts >= 5:
        cx_p = float(np.mean(pts_f[:, 0]))
        cy_p = float(np.mean(pts_f[:, 1]))
        for i in range(n_pts):
            p_prev = pts_f[(i - 1) % n_pts]
            p_curr = pts_f[i]
            p_next = pts_f[(i + 1) % n_pts]
            v1 = p_prev - p_curr
            v2 = p_next - p_curr
            l1 = float(np.hypot(v1[0], v1[1]))
            l2 = float(np.hypot(v2[0], v2[1]))
            if l1 > 1e-4 and l2 > 1e-4:
                cos_a = max(-1.0, min(1.0, float((v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2))))
                ang_deg = math.degrees(math.acos(cos_a))
                mid = 0.5 * (p_prev + p_next)
                if ang_deg < 72.0 and math.hypot(p_curr[0] - cx_p, p_curr[1] - cy_p) > math.hypot(
                    mid[0] - cx_p, mid[1] - cy_p
                ):
                    sharp_outward_count += 1

    approx = cv2.approxPolyDP(pts_f, 0.02 * perim, True)
    bw_px = max(1.0, (bbox[2] - bbox[0]) * page_w)
    bh_px = max(1.0, (bbox[3] - bbox[1]) * page_h)
    rect_fill = area / (bw_px * bh_px)

    dash_ratio, dash_transitions = _sample_contour_dashes(gray, pts_i)

    inverted_dark_fill = False
    if gray is not None:
        ix1 = max(0, int(round((bbox[0] + 0.15 * (bbox[2] - bbox[0])) * page_w)))
        iy1 = max(0, int(round((bbox[1] + 0.15 * (bbox[3] - bbox[1])) * page_h)))
        ix2 = min(page_w, int(round((bbox[2] - 0.15 * (bbox[2] - bbox[0])) * page_w)))
        iy2 = min(page_h, int(round((bbox[3] - 0.15 * (bbox[3] - bbox[1])) * page_h)))
        if ix2 > ix1 and iy2 > iy1:
            med_val = float(np.median(gray[iy1:iy2, ix1:ix2]))
            if med_val < 85.0:
                inverted_dark_fill = True

    scores = {c: 0.04 for c in BUBBLE_CLASSES}
    evidence: list[str] = []

    if inverted_dark_fill:
        scores["ELECTRONIC"] += 0.85
        evidence.append("inverted_dark_fill")
    elif dash_transitions >= 8 and 0.18 <= dash_ratio <= 0.82:
        scores["WHISPER"] += 0.82
        evidence.append(f"dashed_border:{dash_ratio:.2f}")
    elif spikiness >= 2.15 or (sharp_outward_count >= 5 and convexity < 0.86):
        scores["SHOUT"] += 0.84
        evidence.append(f"spikiness:{spikiness:.2f}")
        if sharp_outward_count >= 5:
            evidence.append(f"acute_spikes:{sharp_outward_count}")
    elif len(approx) == 4 and rect_fill >= 0.90 and balloon.get("tail_tip") is None:
        scores["NARRATION_BOX"] += 0.82
        evidence.append(f"rect_4_vertices:fill={rect_fill:.2f}")
    elif cleft_count >= 5 or (1.22 <= spikiness < 2.15 and convexity < 0.965 and sharp_outward_count <= 2):
        scores["THOUGHT"] += 0.80
        evidence.append(f"cloud_scallops:{cleft_count}")
    else:
        scores["NORMAL"] += 0.80
        evidence.append("smooth_oval")

    tot = sum(scores.values())
    probs = {k: round(v / tot, 4) for k, v in scores.items()}
    winner = max(probs.items(), key=lambda kv: kv[1])[0]
    top_vals = sorted(probs.values(), reverse=True)
    margin = round(top_vals[0] - top_vals[1], 4)

    cog = cognitive_constraints_for_class(winner)
    out_doc: dict[str, Any] = {
        "balloon_id": bid,
        "bubble_class": winner,
        "taxonomy_alias": TAXONOMY_ALIASES[winner],
        "probs": probs,
        "spikiness": round(spikiness, 4),
        "convexity": round(convexity, 4),
        "dash_ratio": dash_ratio,
        "audible": cog["audible"],
        "volume": cog["volume"],
        "visible_to_other_characters": cog["visible_to_other_characters"],
        "channel": cog["channel"],
        "remote_speaker": cog["remote_speaker"],
        "evidence": evidence,
        "top1_top2_margin": margin,
        "q": build_quality_block(raw_conf=top_vals[0], conf_status="heuristic", u_epistemic=round(1.0 - margin, 6)),
    }
    if cog["speaker_override"] != "__keep__":
        out_doc["speaker_override"] = cog["speaker_override"]
    return out_doc


@register_stage("txt.bubble_type")
class TxtBubbleTypeStage:
    stage_key = "txt.bubble_type"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="heuristic")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                asm = u.inputs.get("bun.assemble") or {}
                bundle = asm.get("bundle") or asm
                balloons = bundle.get("balloons") or []

                gray: np.ndarray | None = None
                page_w, page_h = 1000, 1000
                geom = bundle.get("geometry") or {}
                if geom.get("orig_w") and geom.get("orig_h"):
                    page_w = int(geom["orig_w"])
                    page_h = int(geom["orig_h"])

                if u.image_bytes is not None:
                    with Image.open(io.BytesIO(u.image_bytes)) as im:
                        gray = np.asarray(im.convert("L"), dtype=np.uint8)
                        page_h, page_w = gray.shape[:2]

                classified = [classify_single_balloon(b, gray=gray, page_w=page_w, page_h=page_h) for b in balloons]
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={"balloons": classified},
                    mode="heuristic",
                    quality={"raw_conf": 0.86, "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUBBLE_TYPE_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for idx, b in enumerate(result.payload.get("balloons") or []):
            cls = b.get("bubble_class")
            if cls not in BUBBLE_CLASSES:
                issues.append(
                    ValidationIssue(code="INVALID_BUBBLE_CLASS", message=str(cls), path=f"balloons[{idx}].bubble_class")
                )
            if cls == "THOUGHT" and b.get("audible") is not False:
                issues.append(
                    ValidationIssue(
                        code="COGNITIVE_CONSTRAINT_VIOLATION",
                        message="THOUGHT bubble must have audible=False",
                        path=f"balloons[{idx}].audible",
                    )
                )
            if cls == "SHOUT" and b.get("volume") != "high":
                issues.append(
                    ValidationIssue(
                        code="COGNITIVE_CONSTRAINT_VIOLATION",
                        message="SHOUT bubble must have volume='high'",
                        path=f"balloons[{idx}].volume",
                    )
                )
            if cls == "WHISPER" and b.get("volume") != "low":
                issues.append(
                    ValidationIssue(
                        code="COGNITIVE_CONSTRAINT_VIOLATION",
                        message="WHISPER bubble must have volume='low'",
                        path=f"balloons[{idx}].volume",
                    )
                )
        return issues


# ---------------------------------------------------------------------------
# Stage `txt.sfx` (Tier 1-2 CPU normalization, intensity & user dictionary)
# ---------------------------------------------------------------------------

_PUNCT_STRIP_RE = re.compile(r"[!！?？~〜ー・\s]+")


def normalize_sfx_root(text: str) -> tuple[str, str, int]:
    """Return `(nfkc_clean, canonical_root, repetition_factor)` for SFX lookup & intensity (`07B §2`)."""
    norm = unicodedata.normalize("NFKC", text or "").strip()
    core = _PUNCT_STRIP_RE.sub("", norm)
    if not core:
        return norm, "", 1

    # Detect repeated 1-char or 2-char unit (e.g. "ドドドド" -> ("ド", 4), "ドキドキ" -> ("ドキ", 2))
    for unit_len in (1, 2, 3):
        if len(core) >= unit_len * 2 and len(core) % unit_len == 0:
            unit = core[:unit_len]
            reps = len(core) // unit_len
            if unit * reps == core:
                return norm, unit, reps

    # Fallback: count max consecutive character run (e.g. "BOOOOOM" -> reps=5)
    max_run = 1
    cur_run = 1
    for i in range(1, len(core)):
        if core[i] == core[i - 1]:
            cur_run += 1
            max_run = max(max_run, cur_run)
        else:
            cur_run = 1
    collapsed = re.sub(r"(.)\1{2,}", r"\1\1", core)
    return norm, collapsed, max_run


def _load_user_sfx_dictionary(dict_path: str | None) -> dict[str, dict[str, Any]]:
    if not dict_path:
        return {}
    p = Path(dict_path)
    if not p.is_file():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            out: dict[str, dict[str, Any]] = {}
            for k, v in raw.items():
                nk = unicodedata.normalize("NFKC", str(k)).strip()
                if isinstance(v, str):
                    out[nk] = {"gloss": v, "sfx_type": "unknown"}
                elif isinstance(v, dict):
                    out[nk] = v
            return out
    except Exception:
        return {}
    return {}


@register_stage("txt.sfx")
class TxtSfxStage:
    stage_key = "txt.sfx"

    def __init__(self, *, ja_runner: Any | None = None) -> None:
        self._custom_ja_runner = ja_runner is not None
        self._ja_runner = ja_runner or SubprocessStageRunner(
            stage_key="txt.ocr",
            stage_version="1.0.0",
            mode="model",
            model_keys=["manga_ocr_base"],
        )

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        rd = (
            self._ja_runner.readiness_sync(sem)
            if hasattr(self._ja_runner, "readiness_sync")
            else Readiness(status="degraded", mode="tier1_2", reasons=["MODEL_NOT_INSTALLED:manga_ocr_base"])
        )
        if rd.status == "ready":
            return Readiness(status="ready", mode="tier1_2")
        return Readiness(
            status="degraded",
            mode="tier1_2",
            reasons=["MODEL_NOT_INSTALLED:manga_ocr_base"],
            missing_models=["manga_ocr_base"],
        )

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        cfg = ctx_dict.get("config") or {}
        sem_cfg: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        ctx_dict.setdefault("sem_settings", sem_cfg)
        model_records = ctx_dict.get("model_records") or {}
        ja_ready = (
            self._custom_ja_runner
            or (model_records.get("manga_ocr_base") or {}).get("status") == "verified"
            or (
                hasattr(self._ja_runner, "readiness_sync") and self._ja_runner.readiness_sync(sem_cfg).status == "ready"
            )
        )
        sfx_dict = _load_user_sfx_dictionary(cfg.get("sfx_dictionary_path"))

        for u in units:
            t0 = time.perf_counter()
            try:
                asm = u.inputs.get("bun.assemble") or {}
                bundle = asm.get("bundle") or asm
                ocr_doc = dict(u.inputs.get("txt.ocr") or {})
                ocr_texts = list(ocr_doc.get("texts") or [])
                if not ocr_texts and ja_ready and u.image_bytes is not None:
                    lay_regions = (u.inputs.get("bun.layout") or {}).get("text_regions") or []
                    if lay_regions:
                        try:
                            ja_unit = ExecutionUnit(
                                unit_id=u.unit_id,
                                page_uid=u.page_uid,
                                image_bytes=u.image_bytes,
                                image_path=u.image_path,
                                inputs={"regions": lay_regions},
                            )
                            async for ja_item in self._ja_runner.run([ja_unit], ctx_dict):
                                if isinstance(ja_item, UnitResult):
                                    for idx, reg in enumerate(ja_item.payload.get("regions") or []):
                                        txt = str(reg.get("text") or "").strip()
                                        if txt:
                                            ocr_texts.append(
                                                {
                                                    "text_id": str(reg.get("text_id") or f"sfx_{idx}"),
                                                    "role": "sfx",
                                                    "bbox": reg.get("bbox") or [0.0, 0.0, 0.2, 0.2],
                                                    "ocr_raw": txt,
                                                    "normalized": txt,
                                                    "q": {"raw_conf": float(reg.get("conf", 0.85))},
                                                }
                                            )
                                break
                        except (MissingRuntimeModelError, Exception):
                            pass

                sfx_tids = {
                    str(te["text_id"]) for te in (bundle.get("text_elements") or []) if te.get("layer_type") == "sfx"
                }

                gray: np.ndarray | None = None
                if u.image_bytes is not None:
                    with Image.open(io.BytesIO(u.image_bytes)) as im:
                        gray = np.asarray(im.convert("L"), dtype=np.uint8)

                sfx_items: list[dict[str, Any]] = []
                for idx, t in enumerate(ocr_texts):
                    tid = str(t.get("text_id") or f"t{idx}")
                    if t.get("role") != "sfx" and tid not in sfx_tids:
                        continue

                    raw_text = str(t.get("ocr_raw") or t.get("normalized") or "").strip()
                    if not raw_text:
                        continue
                    norm_str, root_str, reps = normalize_sfx_root(raw_text)
                    bbox = [float(c) for c in (t.get("bbox") or [0.0, 0.0, 0.1, 0.1])]
                    area = max(0.0, (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]))

                    # Monotonic intensity in [0, 1] from repetition, relative size, exclamation & stroke boldness
                    rep_term = min(1.0, (reps - 1) / 4.0)
                    size_term = min(1.0, math.sqrt(area) * 2.5)
                    excl_cnt = raw_text.count("!") + raw_text.count("！")
                    excl_term = min(1.0, excl_cnt / 2.0)

                    bold_term = 0.35
                    if gray is not None:
                        gh, gw = gray.shape[:2]
                        x1, y1 = max(0, int(round(bbox[0] * gw))), max(0, int(round(bbox[1] * gh)))
                        x2, y2 = min(gw, int(round(bbox[2] * gw))), min(gh, int(round(bbox[3] * gh)))
                        if x2 > x1 and y2 > y1:
                            bold_term = min(1.0, float(np.mean(gray[y1:y2, x1:x2] < 120)) * 2.0)

                    intensity = round(
                        max(0.05, min(1.0, 0.40 * rep_term + 0.30 * size_term + 0.15 * excl_term + 0.15 * bold_term)),
                        4,
                    )

                    entry = sfx_dict.get(norm_str) or sfx_dict.get(root_str)
                    gloss = str(entry["gloss"]) if (entry and entry.get("gloss")) else None
                    sfx_type = str(entry.get("sfx_type", "unknown")) if entry else None
                    conf = round(float((t.get("q") or {}).get("raw_conf", 0.85)), 4)

                    sfx_items.append(
                        {
                            "text_id": tid,
                            "bbox": [round(c, 6) for c in bbox],
                            "text": raw_text,
                            "normalized": norm_str,
                            "root": root_str,
                            "intensity": intensity,
                            "sfx_type": sfx_type,
                            "gloss": gloss,
                            "confidence": conf,
                            "q": build_quality_block(raw_conf=conf, conf_status="heuristic"),
                        }
                    )

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={"sfx": sfx_items, "dictionary_loaded": bool(sfx_dict)},
                    mode="tier1_2",
                    quality={"raw_conf": 0.85, "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="TXT_SFX_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        dict_loaded = bool(result.payload.get("dictionary_loaded", False))
        for idx, s in enumerate(result.payload.get("sfx") or []):
            inten = float(s.get("intensity", -1.0))
            if not (0.0 <= inten <= 1.0):
                issues.append(
                    ValidationIssue(code="INVALID_SFX_INTENSITY", message=f"intensity={inten}", path=f"sfx[{idx}]")
                )
            if not dict_loaded and s.get("gloss") is not None:
                issues.append(
                    ValidationIssue(
                        code="FABRICATED_SFX_GLOSS",
                        message="SFX gloss must be None when user dictionary and VLM are absent",
                        path=f"sfx[{idx}].gloss",
                    )
                )
        return issues
