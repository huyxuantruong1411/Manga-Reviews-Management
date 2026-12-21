"""Stage `cur.t2_layout`: structural panel & balloon density via model-first YOLO ONNX / V3 fallback (`RD-01`/`RD-12`)."""

from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator
from typing import Any

import cv2
import numpy as np

from backend.services.semantic.bundle.layout import filter_and_refine_balloons
from backend.services.semantic.bundle.v3_adapter import detect_layout_v3, get_cpu_semaphore
from backend.services.semantic.bundle.yolo_onnx import (
    detect_manga109_yolo_onnx_sync,
    resolve_local_manga109_onnx,
)
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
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
    faces = layout_res.get("faces") or []
    bodies = layout_res.get("bodies") or []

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

    # RD-01 #4: Avoid degenerate `1.0` when panel_count <= 1 (single full-page frame)
    bubbles_in_panel_ratio: float | None
    if panel_count <= 1:
        bubbles_in_panel_ratio = None
    elif bubble_count > 0:
        bubbles_in_panel_ratio = round(bubbles_inside / bubble_count, 6)
    else:
        bubbles_in_panel_ratio = 0.0

    max_panel_share = round(max(frame_areas) / total_panel_area, 6) if total_panel_area > 0.0 else 0.0
    char_count: int | None = (
        len(faces) + len(bodies) if (faces or bodies or layout_res.get("layout_mode") == "model") else None
    )

    return {
        "panel_count": panel_count,
        "panel_area_ratio": round(min(1.0, total_panel_area), 6),
        "max_panel_share": max_panel_share,
        "bubble_count": bubble_count,
        "bubbles_in_panel_ratio": bubbles_in_panel_ratio,
        "character_count": char_count,
        "layout_mode": layout_res.get("layout_mode", "heuristic"),
        "layout_backend": layout_res.get("layout_backend", "semantic"),
        "regions": {
            "frames": frames,
            "balloons": balloons,
            "texts": texts,
            "faces": faces,
            "bodies": bodies,
        },
    }


def _decode_gray_bytes(image_bytes: bytes) -> np.ndarray | None:
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    return gray if gray is not None and gray.size > 0 else None


async def compute_tier2_layout(
    image_bytes: bytes,
    *,
    page_number: int = 2,
    reading_direction: str = "rtl",
    db: Any | None = None,
    content_sha256: str | None = None,
    sem_settings: SemanticSettings | None = None,
) -> dict[str, Any]:
    """Run model-first `manga109_yolo` ONNX when installed, falling back to V3 OpenCV (`RD-12`)."""
    _ = page_number
    sem = sem_settings or get_semantic_settings()

    cpu_sem = get_cpu_semaphore()
    async with cpu_sem:
        yolo_res = await asyncio.to_thread(
            detect_manga109_yolo_onnx_sync,
            image_bytes,
            sem_settings=sem,
        )

    if yolo_res is not None:
        yolo_frames = yolo_res.get("frames") or []
        yolo_texts = yolo_res.get("texts") or []
        yolo_faces = yolo_res.get("faces") or []
        yolo_bodies = yolo_res.get("bodies") or []
        gray = await asyncio.to_thread(_decode_gray_bytes, image_bytes)
        text_regs = [
            {"text_id": f"t{i}", "bbox": t["bbox"], "polygon": t.get("polygon")} for i, t in enumerate(yolo_texts)
        ]
        verified_balloons = filter_and_refine_balloons(
            [],
            text_regs,
            gray,
            texts_detected_by_model=True,
        )
        regions_balloons = [
            {
                "id": b["balloon_id"],
                "kind": "balloon",
                "bbox": b["bbox"],
                "polygon": b["polygon"],
                "confidence": float((b.get("q") or {}).get("raw_conf", 0.82)),
            }
            for b in verified_balloons
        ]
        layout_res = {
            "frames": yolo_frames,
            "balloons": regions_balloons,
            "texts": yolo_texts,
            "faces": yolo_faces,
            "bodies": yolo_bodies,
            "layout_mode": "model",
            "layout_backend": "manga109_yolo",
        }
        return summarize_layout_regions(layout_res)

    layout_res = await detect_layout_v3(
        image_bytes,
        reading_direction=reading_direction,
        db=db,
        content_sha256=content_sha256,
    )
    return summarize_layout_regions(layout_res)


@register_stage("cur.t2_layout")
class Tier2LayoutStage:
    """StageRunner implementation for `cur.t2_layout` (`RD-12`)."""

    stage_key = "cur.t2_layout"

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        if resolve_local_manga109_onnx(sem) is not None:
            return Readiness(status="ready", mode="model")
        return Readiness(status="degraded", mode="heuristic", reasons=["MODEL_NOT_INSTALLED:manga109_yolo"])

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        db = ctx_dict.get("db") if isinstance(ctx, dict) else getattr(ctx, "db", None)
        sem = ctx_dict.get("sem_settings") if isinstance(ctx, dict) else None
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
                sem_settings=sem,
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            mode = str(payload.get("layout_mode", "heuristic"))
            warnings = ["HEURISTIC_LAYOUT_FALLBACK"] if mode == "heuristic" else []
            yield UnitResult(
                unit_id=unit.unit_id,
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
            raw_val = p.get(rkey)
            if rkey == "bubbles_in_panel_ratio" and raw_val is None:
                continue
            val = float(raw_val if raw_val is not None else -1.0)
            if not (0.0 <= val <= 1.0):
                issues.append(
                    ValidationIssue(code="RATIO_OUT_OF_RANGE", message=f"{rkey}={val} out of [0,1]", path=rkey)
                )
        return issues
