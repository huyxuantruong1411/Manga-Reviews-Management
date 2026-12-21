"""Stage `bun.layout`: model-first YOLO layout with text-verified balloons & sanity guards (`06 §2.2`, `RD-01`)."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

import cv2
import numpy as np

from backend.services.semantic.bundle.v3_adapter import detect_layout_v3
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner


def _rect_polygon(bbox: list[float]) -> list[list[float]]:
    x1, y1, x2, y2 = [round(v, 6) for v in bbox]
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


def _bbox_area(b: list[float]) -> float:
    return max(0.0, (b[2] - b[0]) * (b[3] - b[1]))


def _text_overlap_ratio(balloon_bbox: list[float], text_bbox: list[float]) -> float:
    ix1, iy1 = max(balloon_bbox[0], text_bbox[0]), max(balloon_bbox[1], text_bbox[1])
    ix2, iy2 = min(balloon_bbox[2], text_bbox[2]), min(balloon_bbox[3], text_bbox[3])
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = (ix2 - ix1) * (iy2 - iy1)
    return inter / max(1e-9, _bbox_area(text_bbox))


def _is_balloon_overlapping_any_text(b_bbox: list[float], text_bboxes: list[list[float]]) -> bool:
    for t_bbox in text_bboxes:
        tcx = (t_bbox[0] + t_bbox[2]) * 0.5
        tcy = (t_bbox[1] + t_bbox[3]) * 0.5
        if b_bbox[0] <= tcx <= b_bbox[2] and b_bbox[1] <= tcy <= b_bbox[3]:
            return True
        if _bbox_iou(b_bbox, t_bbox) > 0.04 or _text_overlap_ratio(b_bbox, t_bbox) >= 0.35:
            return True
    return False


def _decode_gray(image_bytes: bytes | None) -> np.ndarray | None:
    if not image_bytes:
        return None
    try:
        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
        return gray if gray is not None and gray.size > 0 else None
    except Exception:
        return None


def _extract_balloon_contour_poly(
    gray: np.ndarray,
    bbox: list[float],
    *,
    pad_frac: float = 0.03,
    min_vertices: int = 5,
    max_vertices: int = 48,
) -> list[list[float]] | None:
    h, w = gray.shape[:2]
    bw = max(1e-4, bbox[2] - bbox[0])
    bh = max(1e-4, bbox[3] - bbox[1])
    x1 = max(0, int(round((bbox[0] - bw * pad_frac) * w)))
    y1 = max(0, int(round((bbox[1] - bh * pad_frac) * h)))
    x2 = min(w, int(round((bbox[2] + bw * pad_frac) * w)))
    y2 = min(h, int(round((bbox[3] + bh * pad_frac) * h)))
    if x2 - x1 < 16 or y2 - y1 < 16:
        return None

    crop = gray[y1:y2, x1:x2]
    crop_area = float((x2 - x1) * (y2 - y1))
    best_approx: np.ndarray | None = None
    for thresh_val in (240, 215):
        _, mask = cv2.threshold(crop, thresh_val, 255, cv2.THRESH_BINARY)
        # Close tiny internal text strokes so outer speech-bubble boundary stays smooth
        closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), dtype=np.uint8))
        contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        best_cnt = max(contours, key=cv2.contourArea)
        c_area = cv2.contourArea(best_cnt)
        fill = c_area / max(1.0, crop_area)
        if fill < 0.35 or fill > 0.98:
            continue
        perim = cv2.arcLength(best_cnt, True)
        if perim < 12.0:
            continue
        eps = 0.008 * perim
        approx = cv2.approxPolyDP(best_cnt, eps, True)
        while len(approx) > max_vertices and eps < 0.08 * perim:
            eps *= 1.4
            approx = cv2.approxPolyDP(best_cnt, eps, True)
        if len(approx) >= min_vertices:
            best_approx = approx
            break
    if best_approx is None:
        return None

    pts: list[list[float]] = []
    for p in best_approx.reshape(-1, 2):
        px = max(0.0, min(1.0, (x1 + float(p[0])) / float(w)))
        py = max(0.0, min(1.0, (y1 + float(p[1])) / float(h)))
        pts.append([round(px, 6), round(py, 6)])
    return pts


def _expand_text_to_enclosed_balloon(
    gray: np.ndarray,
    t_bbox: list[float],
) -> tuple[list[float], list[list[float]] | None, float] | None:
    """Expand a verified text bbox to its nearest enclosing bright bubble contour (`RD-01`)."""
    h, w = gray.shape[:2]
    tbw = max(1e-4, t_bbox[2] - t_bbox[0])
    tbh = max(1e-4, t_bbox[3] - t_bbox[1])
    px1 = max(0, int(round((t_bbox[0] - tbw * 0.45) * w)))
    py1 = max(0, int(round((t_bbox[1] - tbh * 0.45) * h)))
    px2 = min(w, int(round((t_bbox[2] + tbw * 0.45) * w)))
    py2 = min(h, int(round((t_bbox[3] + tbh * 0.45) * h)))
    if px2 - px1 < 20 or py2 - py1 < 20:
        return None

    crop = gray[py1:py2, px1:px2]
    # Close thin text ink inside the white speech bubble so the interior forms one connected bright region
    _, b_mask = cv2.threshold(crop, 200, 255, cv2.THRESH_BINARY)
    closed = cv2.morphologyEx(b_mask, cv2.MORPH_CLOSE, np.ones((7, 7), dtype=np.uint8))
    cnts, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return None

    tx_rel = int(round(((t_bbox[0] + t_bbox[2]) * 0.5) * w)) - px1
    ty_rel = int(round(((t_bbox[1] + t_bbox[3]) * 0.5) * h)) - py1
    enclosing = [c for c in cnts if cv2.pointPolygonTest(c, (float(tx_rel), float(ty_rel)), False) >= 0]
    best = max(enclosing, key=cv2.contourArea) if enclosing else max(cnts, key=cv2.contourArea)

    bx, by, bbw, bbh = cv2.boundingRect(best)
    c_area = cv2.contourArea(best)
    crop_area = float((px2 - px1) * (py2 - py1))
    if c_area < 0.22 * crop_area:
        return None
    cand_bbox = _normalize_bbox([(px1 + bx) / w, (py1 + by) / h, (px1 + bx + bbw) / w, (py1 + by + bbh) / h])
    if _bbox_area(cand_bbox) < 0.0015 or _bbox_area(cand_bbox) > 0.45:
        return None
    if _text_overlap_ratio(cand_bbox, t_bbox) < 0.45:
        return None
    poly_ext = _extract_balloon_contour_poly(gray, cand_bbox, pad_frac=0.04)
    return cand_bbox, poly_ext, 0.82


def filter_and_refine_balloons(
    raw_balloons: list[dict[str, Any]],
    text_regions: list[dict[str, Any]],
    gray: np.ndarray | None,
    *,
    texts_detected_by_model: bool = False,
) -> list[dict[str, Any]]:
    """Keep ONLY text-verified balloons (RD-01); never emit raw unfiltered OpenCV noise blobs."""
    if not text_regions:
        # When YOLO model ran and found zero text regions, there are no speech balloons.
        if texts_detected_by_model:
            return []
        # Heuristic-only fallback without text detector: strict area + dedup + cap <= 15
        kept_fallback: list[tuple[list[float], list[list[float]] | None, float]] = []
        for bl in raw_balloons:
            bbox = _normalize_bbox(bl["bbox"])
            area = _bbox_area(bbox)
            if area < 0.002 or area > 0.35:
                continue
            conf = float(bl.get("confidence", 0.85))
            if any(_bbox_iou(bbox, ex[0]) > 0.55 for ex in kept_fallback):
                continue
            kept_fallback.append((bbox, bl.get("polygon"), conf))
            if len(kept_fallback) >= 15:
                break
        return [
            {
                "balloon_id": f"b{idx}",
                "bbox": bbox,
                "polygon": poly if isinstance(poly, list) and len(poly) >= 3 else _rect_polygon(bbox),
                "q": build_quality_block(raw_conf=conf, conf_status="heuristic"),
            }
            for idx, (bbox, poly, conf) in enumerate(kept_fallback)
        ]

    text_bboxes = [tr["bbox"] for tr in text_regions]
    kept: list[tuple[list[float], list[list[float]] | None, float]] = []
    for bl in raw_balloons:
        bbox = _normalize_bbox(bl["bbox"])
        area = _bbox_area(bbox)
        if area < 0.0015 or area > 0.45:
            continue
        if not _is_balloon_overlapping_any_text(bbox, text_bboxes):
            continue
        conf = float(bl.get("confidence", 0.85))
        kept.append((bbox, bl.get("polygon"), conf))

    # Deduplicate overlapping balloons (keep highest confidence)
    kept.sort(key=lambda item: item[2], reverse=True)
    deduped: list[tuple[list[float], list[list[float]] | None, float]] = []
    for bbox, poly, conf in kept:
        if any(_bbox_iou(bbox, ex[0]) > 0.55 for ex in deduped):
            continue
        deduped.append((bbox, poly, conf))

    # Expand uncovered YOLO text_regions to nearest enclosing bright bubble contour
    if gray is not None:
        for t_bbox in text_bboxes:
            if any(_is_balloon_overlapping_any_text(ex[0], [t_bbox]) for ex in deduped):
                continue
            expanded = _expand_text_to_enclosed_balloon(gray, t_bbox)
            if expanded is None:
                continue
            cand_bbox, poly_ext, conf = expanded
            if any(_bbox_iou(cand_bbox, ex[0]) > 0.55 for ex in deduped):
                continue
            deduped.append((cand_bbox, poly_ext, conf))

    # Sanity cap relative to text_regions (never allow balloon explosion > max(3*texts, 15))
    max_allowed = max(3 * len(text_bboxes), 15)
    if len(deduped) > max_allowed:
        deduped = deduped[:max_allowed]

    balloons_out: list[dict[str, Any]] = []
    for idx, (bbox, raw_poly, conf) in enumerate(deduped):
        poly = raw_poly
        if gray is not None and (not isinstance(poly, list) or len(poly) <= 4):
            ext = _extract_balloon_contour_poly(gray, bbox)
            if ext is not None:
                poly = ext
        if not isinstance(poly, list) or len(poly) < 3:
            poly = _rect_polygon(bbox)
        balloons_out.append(
            {
                "balloon_id": f"b{idx}",
                "bbox": bbox,
                "polygon": poly,
                "q": build_quality_block(raw_conf=conf, conf_status="heuristic"),
            }
        )
    return balloons_out


@register_stage("bun.layout")
class BunLayoutStage:
    """Builds normalized `panels`, `balloons`, `text_regions` & `faces`/`bodies` (`06 §2.2`, `AF-08`, `RD-01`)."""

    stage_key = "bun.layout"

    def __init__(self, *, layout_runner: Any | None = None) -> None:
        self._layout_runner = layout_runner or SubprocessStageRunner(
            stage_key="bun.layout",
            stage_version="1.1.0",
            mode="model",
            model_keys=["manga109_yolo"],
        )

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        rd = self._layout_runner.readiness_sync(sem)
        if rd.status == "ready":
            return rd
        return Readiness(
            status="degraded",
            mode="heuristic",
            reasons=["MODEL_NOT_INSTALLED:manga109_yolo"],
            missing_models=["manga109_yolo"],
        )

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        db = ctx_dict.get("db")
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        ctx_dict.setdefault("sem_settings", sem)
        model_records = ctx_dict.get("model_records") or {}
        yolo_ready = bool((model_records.get("manga109_yolo") or {}).get("status") == "verified") or (
            self._layout_runner.readiness_sync(sem).status == "ready"
        )
        for u in units:
            t0 = time.perf_counter()
            try:
                t2 = u.inputs.get("cur.t2_layout") or {}
                regions = t2.get("regions") if isinstance(t2, dict) else None
                reused_t2 = isinstance(regions, dict)
                t2_is_yolo = reused_t2 and str(t2.get("layout_backend") or "") == "manga109_yolo"

                yolo_payload: dict[str, Any] = {}
                if yolo_ready and u.image_bytes is not None:
                    try:
                        async for y_item in self._layout_runner.run([u], ctx_dict):
                            if isinstance(y_item, UnitResult):
                                yolo_payload = dict(y_item.payload or {})
                            break
                    except (MissingRuntimeModelError, Exception):
                        yolo_payload = {}

                # Reuse YOLO entities/frames/texts from cur.t2_layout when subprocess payload wasn't returned
                if not yolo_payload and t2_is_yolo and isinstance(regions, dict):
                    yolo_payload = {
                        "frames": regions.get("frames") or [],
                        "texts": regions.get("texts") or [],
                        "faces": regions.get("faces") or [],
                        "bodies": regions.get("bodies") or [],
                    }

                yolo_ran = bool(yolo_payload)
                yolo_frames = yolo_payload.get("frames") or []
                yolo_texts = yolo_payload.get("texts") or []

                panels_from_model = bool(yolo_frames)
                texts_from_model = bool(yolo_texts)

                if reused_t2 and isinstance(regions, dict):
                    raw_frames = yolo_frames if yolo_frames else (regions.get("frames") or [])
                    raw_balloons = regions.get("balloons") or []
                    raw_texts = yolo_texts if yolo_texts else (regions.get("texts") or [])
                    layout_mode = "model" if panels_from_model else str(t2.get("layout_mode", "heuristic"))
                elif u.image_bytes is not None:
                    rdir = str(u.context.get("reading_direction", "rtl"))
                    det = await detect_layout_v3(
                        u.image_bytes,
                        reading_direction=rdir,
                        db=db,
                        content_sha256=u.content_sha256,
                    )
                    raw_frames = yolo_frames if yolo_frames else (det.get("frames") or [])
                    raw_balloons = det.get("balloons") or []
                    raw_texts = yolo_texts if yolo_texts else (det.get("texts") or [])
                    layout_mode = "model" if panels_from_model else str(det.get("layout_mode", "heuristic"))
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
                                "bleed": bleed,
                                "borderless": conf < 0.65,
                                "frame_broken": False,
                            },
                            "q": build_quality_block(
                                raw_conf=conf,
                                conf_status="uncalibrated" if panels_from_model else "heuristic",
                            ),
                        }
                    )

                # Mark overlapping panels as frame_broken (`06 §2.3`)
                for i in range(len(panels)):
                    for j in range(i + 1, len(panels)):
                        if _bbox_iou(panels[i]["bbox"], panels[j]["bbox"]) > 0.08:
                            panels[i]["flags"]["frame_broken"] = True
                            panels[j]["flags"]["frame_broken"] = True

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

                gray_img = _decode_gray(u.image_bytes) if (text_regions or raw_balloons) else None
                balloons = filter_and_refine_balloons(
                    raw_balloons,
                    text_regions,
                    gray_img,
                    texts_detected_by_model=yolo_ran,
                )

                # Sanity guards (`RD-01` #3)
                warnings: list[str] = []
                raw_over_balloons = len(raw_balloons) > max(3 * len(text_regions), 15) and not yolo_ran
                if len(panels) > 20 or len(balloons) > max(3 * len(text_regions), 15) or raw_over_balloons:
                    warnings.append("OVER_SEGMENTED")
                    layout_mode = "heuristic"
                curation_flags = set((u.context or {}).get("curation_flags") or [])
                if len(panels) < 2 and "SPLASH_PAGE" not in curation_flags:
                    warnings.append("UNDER_SEGMENTED")

                faces: list[dict[str, Any]] = []
                bodies: list[dict[str, Any]] = []
                for idx, f_item in enumerate(yolo_payload.get("faces") or []):
                    if isinstance(f_item, dict) and isinstance(f_item.get("bbox"), list):
                        faces.append(
                            {
                                "entity_id": str(f_item.get("entity_id") or f"face_{idx}"),
                                "kind": "face",
                                "bbox": _normalize_bbox(f_item["bbox"]),
                                "conf": round(float(f_item.get("conf", 0.85)), 4),
                            }
                        )
                for idx, b_item in enumerate(yolo_payload.get("bodies") or []):
                    if isinstance(b_item, dict) and isinstance(b_item.get("bbox"), list):
                        bodies.append(
                            {
                                "entity_id": str(b_item.get("entity_id") or f"body_{idx}"),
                                "kind": "body",
                                "bbox": _normalize_bbox(b_item["bbox"]),
                                "conf": round(float(b_item.get("conf", 0.85)), 4),
                            }
                        )

                has_yolo_entities = yolo_ran and (yolo_ready or t2_is_yolo or bool(faces) or bool(bodies))
                entities = [*faces, *bodies]
                missing_comp: list[str] = []
                if not has_yolo_entities:
                    missing_comp = ["faces", "bodies"]

                payload = {
                    "panels": panels,
                    "balloons": balloons,
                    "text_regions": text_regions,
                    "faces": faces,
                    "bodies": bodies,
                    "entities": entities,
                    "reused_t2_layout": reused_t2,
                    "missing_components": missing_comp,
                    "component_modes": {
                        "layout": layout_mode,
                        "faces": "model" if has_yolo_entities else "unavailable",
                        "bodies": "model" if has_yolo_entities else "unavailable",
                    },
                    "layout_source": {
                        "panels": "manga109_yolo" if panels_from_model else "opencv_heuristic",
                        "balloons": "text_verified_contour" if balloons else "none",
                        "text_regions": "manga109_yolo"
                        if texts_from_model
                        else ("opencv_heuristic" if text_regions else "none"),
                        "faces": "manga109_yolo" if has_yolo_entities else "unavailable",
                        "bodies": "manga109_yolo" if has_yolo_entities else "unavailable",
                    },
                }
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode=layout_mode,
                    quality={
                        "raw_conf": 0.9,
                        "conf_status": "uncalibrated" if layout_mode == "model" else "heuristic",
                        "warnings": warnings,
                    },
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUN_LAYOUT_ERROR", message=str(exc), retryable=False)
