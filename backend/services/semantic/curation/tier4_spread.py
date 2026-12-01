"""Stage `cur.t4_spread`: flag-only double-page spread detection (`04 §6`, `07A §1`, SF-214).

Never stitches or mutates images in v1 (D16): only emits `spread_status` + signals.
"""

from __future__ import annotations

import io
import time
from collections.abc import AsyncIterator
from typing import Any

import numpy as np
from PIL import Image

from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)

SPREAD_STATUSES = ("NATIVE_SPREAD", "SPLIT_PAIR_CANDIDATE", "NONE")
NATIVE_ASPECT_MIN = 1.15
EDGE_BLEED_MIN = 0.60


def _edge_bleed_ratios(gray: np.ndarray) -> tuple[float, float]:
    """Fraction of rows whose outer left/right strip is dark ink (full-bleed art touching the binding edge)."""
    h, w = gray.shape[:2]
    if h < 8 or w < 8:
        return 0.0, 0.0
    strip = max(4, int(round(0.03 * w)))
    left = gray[:, :strip].astype(np.float32).mean(axis=1)
    right = gray[:, w - strip :].astype(np.float32).mean(axis=1)
    return float(np.mean(left < 110.0)), float(np.mean(right < 110.0))


def compute_spread_flag(
    *,
    width: int,
    height: int,
    t1_flags: set[str],
    gray: np.ndarray | None,
    adjacent_inner_bleed_match: bool = False,
) -> dict[str, Any]:
    aspect = float(width) / float(max(1, height))
    left_bleed, right_bleed = _edge_bleed_ratios(gray) if gray is not None else (0.0, 0.0)
    max_bleed = max(left_bleed, right_bleed)
    inner_side = None
    if max_bleed >= EDGE_BLEED_MIN:
        inner_side = "left" if left_bleed >= right_bleed else "right"

    if "NATIVE_SPREAD" in t1_flags or aspect >= NATIVE_ASPECT_MIN:
        status = "NATIVE_SPREAD"
        confidence = min(1.0, 0.70 + 0.25 * min(1.0, (aspect - 1.0) / 0.4))
    elif inner_side is not None:
        status = "SPLIT_PAIR_CANDIDATE"
        confidence = min(1.0, 0.45 + 0.25 * max_bleed + (0.25 if adjacent_inner_bleed_match else 0.0))
    else:
        status = "NONE"
        confidence = min(1.0, 0.80 + 0.15 * (1.0 - max_bleed))

    return {
        "spread_status": status,
        "confidence": round(confidence, 4),
        "signals": {
            "aspect": round(aspect, 4),
            "left_edge_bleed": round(left_bleed, 4),
            "right_edge_bleed": round(right_bleed, 4),
            "inner_side": inner_side,
            "seam_continuity": 1.0 if adjacent_inner_bleed_match else None,
        },
        "flag_only": True,
    }


@register_stage("cur.t4_spread")
class CurTier4SpreadStage:
    stage_key = "cur.t4_spread"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="heuristic")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                t1 = u.inputs.get("cur.t1_stats") or {}
                flags = set(t1.get("flags") or [])
                img_meta = t1.get("image") or {}
                gray: np.ndarray | None = None
                width = int(img_meta.get("width") or 0)
                height = int(img_meta.get("height") or 0)
                if u.image_bytes is not None:
                    with Image.open(io.BytesIO(u.image_bytes)) as im:
                        gray = np.asarray(im.convert("L"), dtype=np.uint8)
                    if not width or not height:
                        height, width = gray.shape[:2]
                if not width or not height:
                    yield UnitFailure(
                        unit_id=u.unit_id,
                        code="MISSING_DIMENSIONS",
                        message="cur.t4_spread requires image bytes or cur.t1_stats.image dimensions",
                        retryable=False,
                    )
                    continue

                payload = compute_spread_flag(
                    width=width,
                    height=height,
                    t1_flags=flags,
                    gray=gray,
                    adjacent_inner_bleed_match=bool(u.context.get("adjacent_inner_bleed_match", False)),
                )
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode="heuristic",
                    quality={"raw_conf": payload["confidence"], "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="T4_SPREAD_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        if result.payload.get("spread_status") not in SPREAD_STATUSES:
            issues.append(
                ValidationIssue(
                    code="INVALID_SPREAD_STATUS",
                    message=str(result.payload.get("spread_status")),
                    path="spread_status",
                )
            )
        if result.artifacts:
            issues.append(
                ValidationIssue(
                    code="SPREAD_MUST_BE_FLAG_ONLY",
                    message="cur.t4_spread must not emit image artifacts in v1",
                    path="artifacts",
                )
            )
        conf = float(result.payload.get("confidence", -1.0))
        if not (0.0 <= conf <= 1.0):
            issues.append(ValidationIssue(code="INVALID_CONFIDENCE", message=str(conf), path="confidence"))
        return issues
