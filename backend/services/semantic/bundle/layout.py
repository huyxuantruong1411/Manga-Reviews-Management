"""Stage `bun.layout`: reuses V3 / `cur.t2_layout` regions and tracks honest `component_modes` (`06 §2.2, §5`)."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.bundle.v3_adapter import detect_layout_v3
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    register_stage,
)


def _rect_polygon(bbox: list[float]) -> list[list[float]]:
    x1, y1, x2, y2 = [round(float(v), 6) for v in bbox]
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def _bbox_iou(a: list[float], b: list[float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = (ix2 - ix1) * (iy2 - iy1)
    area_a = max(1e-9, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1e-9, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (area_a + area_b - inter)


def _normalize_bbox(raw: list[float]) -> list[float]:
    x1 = max(0.0, min(1.0, float(raw[0])))
    y1 = max(0.0, min(1.0, float(raw[1])))
    x2 = max(0.0, min(1.0, float(raw[2])))
    y2 = max(0.0, min(1.0, float(raw[3])))
    if x2 <= x1:
        x2 = min(1.0, x1 + 1e-4)
    if y2 <= y1:
        y2 = min(1.0, y1 + 1e-4)
    return [round(x1, 6), round(y1, 6), round(x2, 6), round(y2, 6)]


@register_stage("bun.layout")
class BunLayoutStage:
    """Builds normalized `panels`, `balloons`, `text_regions` & honest `entities` (`06 §2.2`)."""

    stage_key = "bun.layout"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(
            status="degraded",
            mode="heuristic",
            reasons=["MODEL_NOT_INSTALLED:manga109_yolo"],
            missing_models=["manga109_yolo"],
        )

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        db = ctx_dict.get("db")
        for u in units:
            t0 = time.perf_counter()
            try:
                t2 = u.inputs.get("cur.t2_layout") or {}
                regions = t2.get("regions") if isinstance(t2, dict) else None
                reused_t2 = isinstance(regions, dict)

                if reused_t2:
                    raw_frames = regions.get("frames") or []
                    raw_balloons = regions.get("balloons") or []
                    raw_texts = regions.get("texts") or []
                    layout_mode = str(t2.get("layout_mode", "heuristic"))
                elif u.image_bytes is not None:
                    rdir = str(u.context.get("reading_direction", "rtl"))
                    det = await detect_layout_v3(
                        u.image_bytes,
                        reading_direction=rdir,
                        db=db,
                        content_sha256=u.content_sha256,
                    )
                    raw_frames = det.get("frames") or []
                    raw_balloons = det.get("balloons") or []
                    raw_texts = det.get("texts") or []
                    layout_mode = str(det.get("layout_mode", "heuristic"))
                else:
                    yield UnitFailure(
                        unit_id=u.unit_id,
                        code="MISSING_LAYOUT_INPUT",
                        message="Neither cur.t2_layout.regions nor image_bytes provided",
                        retryable=False,
                    )
                    continue

                panels: list[dict[str, Any]] = []
                for idx, fr in enumerate(raw_frames):
                    bbox = _normalize_bbox(fr["bbox"])
                    poly = fr.get("polygon") or _rect_polygon(bbox)
                    bleed = bbox[0] <= 0.012 or bbox[1] <= 0.012 or bbox[2] >= 0.988 or bbox[3] >= 0.988
                    conf = float(fr.get("confidence", 0.9))
                    panels.append(
                        {
                            "panel_id": f"p{idx}",
                            "bbox": bbox,
                            "polygon": poly,
                            "flags": {
                                "bleed": bool(bleed),
                                "borderless": bool(conf < 0.65),
                                "frame_broken": False,
                            },
                            "q": build_quality_block(raw_conf=conf, conf_status="heuristic"),
                        }
                    )

                # Mark overlapping panels as frame_broken (`06 §2.3`)
                for i in range(len(panels)):
                    for j in range(i + 1, len(panels)):
                        if _bbox_iou(panels[i]["bbox"], panels[j]["bbox"]) > 0.08:
                            panels[i]["flags"]["frame_broken"] = True
                            panels[j]["flags"]["frame_broken"] = True

                warnings: list[str] = []
                if len(panels) > 20:
                    warnings.append("OVER_SEGMENTED")
                    layout_mode = "heuristic"

                balloons: list[dict[str, Any]] = []
                for idx, bl in enumerate(raw_balloons):
                    bbox = _normalize_bbox(bl["bbox"])
                    poly = bl.get("polygon") or _rect_polygon(bbox)
                    conf = float(bl.get("confidence", 0.85))
                    balloons.append(
                        {
                            "balloon_id": f"b{idx}",
                            "bbox": bbox,
                            "polygon": poly,
                            "q": build_quality_block(raw_conf=conf, conf_status="heuristic"),
                        }
                    )

                text_regions: list[dict[str, Any]] = []
                for idx, tr in enumerate(raw_texts):
                    bbox = _normalize_bbox(tr["bbox"])
                    text_regions.append(
                        {
                            "text_id": f"t{idx}",
                            "bbox": bbox,
                            "polygon": tr.get("polygon") or _rect_polygon(bbox),
                        }
                    )

                # Honest missing face/body components when `manga109_yolo` is not installed (`06 §1, §5`)
                payload = {
                    "panels": panels,
                    "balloons": balloons,
                    "text_regions": text_regions,
                    "entities": [],
                    "reused_t2_layout": reused_t2,
                    "missing_components": ["faces", "bodies"],
                    "component_modes": {
                        "layout": layout_mode,
                        "faces": "unavailable",
                        "bodies": "unavailable",
                    },
                }
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode=layout_mode,
                    quality={"raw_conf": 0.9, "conf_status": "heuristic", "warnings": warnings},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUN_LAYOUT_ERROR", message=str(exc), retryable=False)
