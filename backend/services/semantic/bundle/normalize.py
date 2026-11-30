"""Stage `bun.normalize`: non-destructive letterbox affine, histogram calibration & stroke width (`06 §2.1`)."""

from __future__ import annotations

import io
import time
from collections.abc import AsyncIterator
from typing import Any

import cv2
import numpy as np
from PIL import Image

from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    register_stage,
)


def compute_bundle_normalize(
    image_bytes: bytes | None,
    *,
    t1_stats: dict[str, Any] | None = None,
    reading_direction: str = "rtl",
    canonical_target: tuple[int, int] = (1024, 1024),
) -> dict[str, Any]:
    """Compute non-destructive geometry, grayscale histogram calibration & median stroke width."""
    t1 = t1_stats or {}
    flags = set(t1.get("flags") or [])

    if image_bytes is not None:
        with Image.open(io.BytesIO(image_bytes)) as im:
            orig_w, orig_h = im.size
            gray = np.asarray(im.convert("L"), dtype=np.uint8)
    else:
        img_meta = t1.get("image") or {}
        orig_w = int(img_meta.get("width", 1024) or 1024)
        orig_h = int(img_meta.get("height", 1440) or 1440)
        gray = None

    target_w, target_h = canonical_target
    scale = min(target_w / max(1, orig_w), target_h / max(1, orig_h))
    pad_x = (target_w - orig_w * scale) / 2.0
    pad_y = (target_h - orig_h * scale) / 2.0

    if gray is not None and gray.size > 0:
        flat = gray.reshape(-1)
        if flat.size > 65536:
            step = max(1, flat.size // 65536)
            sample = flat[::step]
        else:
            sample = flat
        p_low = float(np.percentile(sample, 0.5))
        p_high = float(np.percentile(sample, 99.5))
        std_val = float(np.std(sample))
        applied = bool((p_high - p_low) < 160.0 or std_val < 28.0 or p_low > 35.0)

        # Estimate median stroke width on dark foreground via distance transform ridge
        fg = (gray < 180).astype(np.uint8)
        if int(np.count_nonzero(fg)) >= 16:
            dist = cv2.distanceTransform(fg, cv2.DIST_L2, 3)
            dil = cv2.dilate(dist, np.ones((3, 3), dtype=np.uint8))
            ridge = dist[(dist > 0.4) & (dist >= dil - 1e-4)]
            if ridge.size > 0:
                stroke_px = float(np.clip(2.0 * np.median(ridge), 1.0, 24.0))
            else:
                stroke_px = 2.0
        else:
            stroke_px = 2.0
    else:
        p_low = 0.0
        p_high = 255.0
        applied = False
        stroke_px = 2.0

    aspect = orig_w / max(1, orig_h)
    is_spread = ("NATIVE_SPREAD" in flags) or (aspect >= 1.15)
    eff_dir = "rtl" if is_spread else ("ltr" if reading_direction == "ltr" else "rtl")

    return {
        "reading_direction": eff_dir,
        "is_double_spread": bool(is_spread),
        "geometry": {
            "orig_w": int(orig_w),
            "orig_h": int(orig_h),
            "canonical_target": [int(target_w), int(target_h)],
            "affine_letterbox": {
                "scale": round(float(scale), 6),
                "pad_x": round(float(pad_x), 4),
                "pad_y": round(float(pad_y), 4),
                "pad_gray": 255,
            },
            "histogram_calibration": {
                "p_low": round(p_low, 4),
                "p_high": round(p_high, 4),
                "applied": applied,
            },
            "median_stroke_width_px": round(stroke_px, 4),
        },
    }


@register_stage("bun.normalize")
class BunNormalizeStage:
    stage_key = "bun.normalize"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                t1 = u.inputs.get("cur.t1_stats")
                rdir = str(u.context.get("reading_direction", "rtl"))
                payload = compute_bundle_normalize(u.image_bytes, t1_stats=t1, reading_direction=rdir)
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode="exact",
                    quality={"raw_conf": 1.0, "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="NORMALIZE_ERROR", message=str(exc), retryable=False)
