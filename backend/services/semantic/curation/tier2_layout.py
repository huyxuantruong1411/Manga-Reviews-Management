"""Stage `cur.t2_layout`: structural panel & balloon density via V3 adapter (04 §5.1, 07A §1)."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.bundle.v3_adapter import detect_layout_v3
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)


def summarize_layout_regions(layout_res: dict[str, Any]) -> dict[str, Any]:
    """Compute canonical `cur.t2_layout` payload including reusable normalized `regions`."""
    frames = layout_res.get("frames") or []
    balloons = layout_res.get("balloons") or []
    texts = layout_res.get("texts") or []

    frame_areas = [
        max(0.0, (float(f["bbox"][2]) - float(f["bbox"][0])) * (float(f["bbox"][3]) - float(f["bbox"][1])))
        for f in frames
    ]
    total_panel_area = sum(frame_areas)
    panel_count = len(frames)
    bubble_count = len(balloons)

    bubbles_inside = 0
    if frames and balloons:
        for b in balloons:
            bx1, by1, bx2, by2 = b["bbox"]
            cx = (float(bx1) + float(bx2)) / 2.0
            cy = (float(by1) + float(by2)) / 2.0
            for f in frames:
                fx1, fy1, fx2, fy2 = f["bbox"]
                if fx1 <= cx <= fx2 and fy1 <= cy <= fy2:
                    bubbles_inside += 1
                    break

    bubbles_in_panel_ratio = round(bubbles_inside / bubble_count, 6) if (bubble_count > 0 and panel_count > 0) else 0.0
    max_panel_share = round(max(frame_areas) / total_panel_area, 6) if total_panel_area > 0.0 else 0.0

    return {
        "panel_count": panel_count,
        "panel_area_ratio": round(min(1.0, total_panel_area), 6),
        "max_panel_share": max_panel_share,
        "bubble_count": bubble_count,
        "bubbles_in_panel_ratio": bubbles_in_panel_ratio,
        "character_count": None,
        "layout_mode": layout_res.get("layout_mode", "heuristic"),
        "layout_backend": layout_res.get("layout_backend", "semantic"),
        "regions": {
            "frames": frames,
            "balloons": balloons,
            "texts": texts,
        },
    }


async def compute_tier2_layout(
    image_bytes: bytes,
    *,
    page_number: int = 2,
    reading_direction: str = "rtl",
    db: Any | None = None,
    content_sha256: str | None = None,
) -> dict[str, Any]:
    """Run V3 layout detection cleanly and return `cur.t2_layout` metrics + `regions`."""
    _ = page_number  # Handled intentionally inside v3_adapter in interior mode
    layout_res = await detect_layout_v3(
        image_bytes,
        reading_direction=reading_direction,
        db=db,
        content_sha256=content_sha256,
    )
    return summarize_layout_regions(layout_res)


@register_stage("cur.t2_layout")
class Tier2LayoutStage:
    """StageRunner implementation for `cur.t2_layout`."""

    stage_key = "cur.t2_layout"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="degraded", mode="heuristic", reasons=["MODEL_NOT_INSTALLED:manga109_yolo"])

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        db = ctx.get("db") if isinstance(ctx, dict) else getattr(ctx, "db", None)
        for unit in units:
            if unit.image_bytes is None:
                yield UnitFailure(
                    unit_id=unit.unit_id,
                    code="MISSING_IMAGE_BYTES",
                    message="ExecutionUnit missing image_bytes for cur.t2_layout",
                    retryable=True,
                )
                continue
            t0 = time.perf_counter()
            payload = await compute_tier2_layout(
                unit.image_bytes,
                page_number=int(unit.inputs.get("page_number", 2)),
                reading_direction=str(unit.context.get("reading_direction", "rtl")),
                db=db,
                content_sha256=unit.content_sha256,
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            mode = str(payload.get("layout_mode", "heuristic"))
            warnings = ["HEURISTIC_LAYOUT_FALLBACK"] if mode == "heuristic" else []
            yield UnitResult(
                payload=payload,
                mode=mode,
                quality={"confidence": 0.9 if mode == "model" else 0.7, "warnings": warnings, "flags": []},
                timings={"total_ms": elapsed_ms},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        p = result.payload
        if int(p.get("panel_count", -1)) < 0:
            issues.append(
                ValidationIssue(code="NEGATIVE_PANEL_COUNT", message="panel_count must be >= 0", path="panel_count")
            )
        for rkey in ("panel_area_ratio", "max_panel_share", "bubbles_in_panel_ratio"):
            val = float(p.get(rkey, -1.0))
            if not (0.0 <= val <= 1.0):
                issues.append(
                    ValidationIssue(code="RATIO_OUT_OF_RANGE", message=f"{rkey}={val} out of [0,1]", path=rkey)
                )
        return issues
