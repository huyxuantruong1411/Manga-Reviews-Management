"""Adapter over existing Vision Pipeline V3 (`backend.services.vision`) for reuse & layout curation (SF-103)."""

from __future__ import annotations

import asyncio
import re
from functools import lru_cache
from typing import Any

import cv2
import numpy as np

from backend.services.semantic.config import get_semantic_settings
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.vision.layout.model_registry import layout_registry
from backend.services.vision.types import LayoutRegion, PageAnalysisContext

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


@lru_cache(maxsize=1)
def get_cpu_semaphore() -> asyncio.Semaphore:
    return asyncio.Semaphore(get_semantic_settings().effective_cpu_concurrency)


async def find_existing_v3(db: Any | None, content_sha256: str) -> dict[str, Any] | None:
    """Lookup an existing V3 `vision_page_analyses` doc ONLY if `page_hash` is a verified 64-hex SHA-256."""
    if db is None or not content_sha256 or not _SHA256_RE.fullmatch(content_sha256.lower()):
        return None
    col = get_collection(db, "vision_page_analyses")
    if col is None:
        return None
    doc = await col.find_one({"page_hash": content_sha256.lower(), "analysis_version": 3})
    if not doc:
        return None
    if not _SHA256_RE.fullmatch(str(doc.get("page_hash", "")).lower()):
        return None
    return doc


def _contour_has_dark_outline(
    gray: np.ndarray,
    cnt: np.ndarray,
    offset_x: int = 0,
    offset_y: int = 0,
    *,
    min_contrast: float = 25.0,
) -> bool:
    """Measure brightness contrast along a candidate balloon contour's actual perimeter."""
    x, y, bw, bh = cv2.boundingRect(cnt)
    if bw < 12 or bh < 12:
        return False
    h, w = gray.shape[:2]
    gx1 = offset_x + x
    gy1 = offset_y + y
    gx2 = gx1 + bw
    gy2 = gy1 + bh

    pad = 8
    px1 = max(0, gx1 - pad)
    py1 = max(0, gy1 - pad)
    px2 = min(w, gx2 + pad)
    py2 = min(h, gy2 + pad)
    patch = gray[py1:py2, px1:px2]
    if patch.size == 0:
        return False

    shifted = cnt.copy()
    shifted[:, 0, 0] = shifted[:, 0, 0] + offset_x - px1
    shifted[:, 0, 1] = shifted[:, 0, 1] + offset_y - py1

    fill_mask = np.zeros(patch.shape, dtype=np.uint8)
    cv2.drawContours(fill_mask, [shifted], -1, 255, thickness=-1)
    inner_mask = cv2.erode(fill_mask, np.ones((3, 3), dtype=np.uint8), iterations=1)
    inner_pixels = patch[inner_mask > 0]
    if inner_pixels.size == 0:
        inner_pixels = patch[fill_mask > 0]
    if inner_pixels.size == 0:
        return False
    inner_mean = float(inner_pixels.mean())
    if inner_mean < 185.0:
        return False

    # Sample an annular ring just outside/on the contour boundary
    dilated = cv2.dilate(fill_mask, np.ones((9, 9), dtype=np.uint8), iterations=1)
    ring_mask = cv2.subtract(dilated, fill_mask)
    perim_pixels = patch[ring_mask > 0]
    if perim_pixels.size == 0:
        return False
    dark_edge = float(np.percentile(perim_pixels, 35))
    return (inner_mean - dark_edge) >= min_contrast


def _has_bordered_enclosure(
    gray: np.ndarray, bbox: tuple[float, float, float, float], *, min_contrast: float = 25.0
) -> bool:
    """Verify a candidate speech balloon bbox contains a contour with a darker enclosing perimeter."""
    h, w = gray.shape[:2]
    x1 = max(0, int(round(bbox[0] * w)))
    y1 = max(0, int(round(bbox[1] * h)))
    x2 = min(w, int(round(bbox[2] * w)))
    y2 = min(h, int(round(bbox[3] * h)))
    if x2 - x1 < 12 or y2 - y1 < 12:
        return False
    crop = gray[y1:y2, x1:x2]
    _, mask = cv2.threshold(crop, 215, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return False
    largest = max(contours, key=cv2.contourArea)
    return _contour_has_dark_outline(gray, largest, offset_x=x1, offset_y=y1, min_contrast=min_contrast)


def _bbox_iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ix1 = max(a[0], b[0])
    iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2])
    iy2 = min(a[3], b[3])
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = (ix2 - ix1) * (iy2 - iy1)
    area_a = max(1e-9, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1e-9, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / max(1e-9, area_a + area_b - inter)


def _detect_enclosed_balloons_in_frame(
    gray: np.ndarray, frame_bbox: tuple[float, float, float, float]
) -> list[LayoutRegion]:
    """Find bright bordered speech balloons inside a panel frame via high-threshold + dark-outline hole fallback."""
    h, w = gray.shape[:2]
    fx1, fy1, fx2, fy2 = frame_bbox
    margin = max(6, int(min((fx2 - fx1) * w, (fy2 - fy1) * h) * 0.02))
    px1 = min(w - 1, max(0, int(round(fx1 * w)) + margin))
    py1 = min(h - 1, max(0, int(round(fy1 * h)) + margin))
    px2 = max(px1 + 1, min(w, int(round(fx2 * w)) - margin))
    py2 = max(py1 + 1, min(h, int(round(fy2 * h)) - margin))
    if px2 - px1 < 24 or py2 - py1 < 24:
        return []

    crop = gray[py1:py2, px1:px2]
    crop_area = float((px2 - px1) * (py2 - py1))

    # Threshold at high brightness (248) so light-toned panel fills (~240) don't swallow white bubbles (255)
    _, bright_mask = cv2.threshold(crop, 248, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(bright_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    found: list[LayoutRegion] = []
    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        area = bw * bh
        if area < 0.008 * crop_area or area > 0.55 * crop_area:
            continue
        aspect = bw / max(1, bh)
        if aspect < 0.25 or aspect > 4.5:
            continue
        bbox = (
            max(0.0, (px1 + x) / w),
            max(0.0, (py1 + y) / h),
            min(1.0, (px1 + x + bw) / w),
            min(1.0, (py1 + y + bh) / h),
        )
        if _contour_has_dark_outline(gray, cnt, offset_x=px1, offset_y=py1):
            found.append(
                LayoutRegion(
                    id=f"b-{len(found)}",
                    kind="balloon",
                    bbox=bbox,
                    confidence=0.82,
                    model_name="opencv-balloon-fallback",
                    model_version="1.0",
                )
            )
    return found


def _has_rectangular_frame_edges(gray: np.ndarray, bbox: tuple[float, float, float, float]) -> bool:
    """Distinguish true rectangular panel frames from non-rectangular isolated blobs (e.g. centered ovals)."""
    h, w = gray.shape[:2]
    x1 = max(0, int(round(bbox[0] * w)))
    y1 = max(0, int(round(bbox[1] * h)))
    x2 = min(w, int(round(bbox[2] * w)))
    y2 = min(h, int(round(bbox[3] * h)))
    if x2 - x1 < 24 or y2 - y1 < 24:
        return False

    band = 6
    top_strip = gray[max(0, y1 - band) : min(h, y1 + band), x1:x2]
    bot_strip = gray[max(0, y2 - band) : min(h, y2 + band), x1:x2]
    left_strip = gray[y1:y2, max(0, x1 - band) : min(w, x1 + band)]
    right_strip = gray[y1:y2, max(0, x2 - band) : min(w, x2 + band)]

    coverages = []
    for strip, axis in ((top_strip, 0), (bot_strip, 0), (left_strip, 1), (right_strip, 1)):
        if strip.size == 0:
            coverages.append(0.0)
            continue
        col_min = strip.min(axis=axis)
        col_ptp = strip.max(axis=axis).astype(np.int16) - col_min.astype(np.int16)
        cov = float(((col_min < 140) | (col_ptp > 25)).mean())
        coverages.append(cov)
    return (sum(coverages) / 4.0) >= 0.45


def _filter_real_frames(gray: np.ndarray, frames: list[LayoutRegion]) -> list[LayoutRegion]:
    """Strip empty-fallback full-page rectangle and non-rectangular oval blobs."""
    if not frames:
        return []
    kept: list[LayoutRegion] = []
    for fr in frames:
        x1, y1, x2, y2 = fr.bbox
        if x1 == 0.0 and y1 == 0.0 and x2 == 1.0 and y2 == 1.0:
            h, w = gray.shape[:2]
            border_band = max(4, min(h, w) // 80)
            edge_ink = float((gray[:border_band, :] < 80).mean() + (gray[-border_band:, :] < 80).mean()) / 2.0
            if edge_ink < 0.05:
                continue
        if _has_rectangular_frame_edges(gray, fr.bbox):
            kept.append(fr)
    return kept


def _detect_layout_sync(
    image_bytes: bytes,
    *,
    reading_direction: str = "rtl",
    backend: str = "semantic",
) -> dict[str, Any]:
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        return {
            "frames": [],
            "balloons": [],
            "texts": [],
            "layout_mode": "heuristic",
            "layout_backend": "opencv",
            "width": 0,
            "height": 0,
        }

    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    analyzer = layout_registry.get_analyzer(backend)
    has_onnx = getattr(analyzer, "_onnx_session", None) is not None

    # Use page_number=2 so SemanticLayoutAnalyzer runs true interior frame detection even for page 1
    ctx = PageAnalysisContext(
        manga_id="",
        chapter_id="",
        page_number=2,
        page_hash="",
        image_width=w,
        image_height=h,
        reading_direction="ltr" if reading_direction == "ltr" else "rtl",
    )

    used_model = False
    frames: list[LayoutRegion] = []
    balloons: list[LayoutRegion] = []

    if has_onnx:
        regions = analyzer.analyze_layout(img, ctx)
        if regions:
            used_model = True
            frames = [r for r in regions if r.kind == "frame"]
            balloons = [r for r in regions if r.kind == "balloon"]

    if not used_model:
        cv_analyzer = layout_registry.get_analyzer("opencv")
        sem_analyzer = layout_registry.get_analyzer("semantic")
        cv_regions = cv_analyzer.analyze_layout(img, ctx)
        frames = _filter_real_frames(gray, [r for r in cv_regions if r.kind == "frame"])
        raw_balloons: list[LayoutRegion] = []
        if hasattr(sem_analyzer, "_detect_balloons"):
            for fr in frames:
                raw_balloons.extend(sem_analyzer._detect_balloons(img, fr.bbox))
        else:
            raw_balloons = [r for r in sem_analyzer.analyze_layout(img, ctx) if r.kind == "balloon"]
        balloons = [b for b in raw_balloons if _has_bordered_enclosure(gray, b.bbox)]
        # Augment per-frame with enclosed white-hole detector for bright-background manga panels
        for fr in frames:
            for cand in _detect_enclosed_balloons_in_frame(gray, fr.bbox):
                if not any(_bbox_iou(cand.bbox, existing.bbox) >= 0.45 for existing in balloons):
                    balloons.append(cand)

    layout_mode = "model" if used_model else "heuristic"
    layout_backend = "semantic" if used_model else "opencv"

    def _serialize_region(r: LayoutRegion) -> dict[str, Any]:
        return {
            "id": str(r.id),
            "kind": r.kind,
            "bbox": [round(float(c), 6) for c in r.bbox],
            "polygon": [[round(float(px), 6), round(float(py), 6)] for px, py in r.polygon] if r.polygon else None,
            "confidence": round(float(r.confidence), 4),
        }

    return {
        "frames": [_serialize_region(f) for f in frames],
        "balloons": [_serialize_region(b) for b in balloons],
        "texts": [],
        "layout_mode": layout_mode,
        "layout_backend": layout_backend,
        "width": int(w),
        "height": int(h),
    }


async def detect_layout_v3(
    image_bytes: bytes,
    *,
    reading_direction: str = "rtl",
    backend: str = "semantic",
    db: Any | None = None,
    content_sha256: str | None = None,
) -> dict[str, Any]:
    """Reuse verified V3 layout when present, otherwise run V3 analyzer under the CPU semaphore."""
    if db is not None and content_sha256:
        existing = await find_existing_v3(db, content_sha256)
        if existing is not None:
            models = existing.get("models") or {}
            layout_backend = str(models.get("layout", "semantic"))
            frames = existing.get("frames") or []
            balloons = existing.get("balloons") or []
            return {
                "frames": [
                    {
                        "id": str(f.get("id", f"f-{i}")),
                        "kind": "frame",
                        "bbox": list(f["bbox"]),
                        "polygon": f.get("polygon"),
                        "confidence": float(f.get("confidence", 0.9)),
                    }
                    for i, f in enumerate(frames)
                ],
                "balloons": [
                    {
                        "id": str(b.get("id", f"b-{i}")),
                        "kind": "balloon",
                        "bbox": list(b["bbox"]),
                        "polygon": b.get("polygon"),
                        "confidence": float(b.get("confidence", 0.85)),
                    }
                    for i, b in enumerate(balloons)
                ],
                "texts": [],
                "layout_mode": "model" if layout_backend == "onnx" else "heuristic",
                "layout_backend": layout_backend,
                "width": int(existing.get("width", 0)),
                "height": int(existing.get("height", 0)),
                "reused_v3": True,
            }

    sem = get_cpu_semaphore()
    async with sem:
        return await asyncio.to_thread(
            _detect_layout_sync,
            image_bytes,
            reading_direction=reading_direction,
            backend=backend,
        )
