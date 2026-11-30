"""Stage `bun.layers`: content-addressed layer separation & per-panel ink/screentone signals (`06 §2.4`, SF-205)."""

from __future__ import annotations

import asyncio
import io
import time
from collections.abc import AsyncIterator
from typing import Any

import cv2
import numpy as np
from PIL import Image

from backend.services.semantic.bundle.v3_adapter import get_cpu_semaphore
from backend.services.semantic.stages.base import (
    ArtifactOut,
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.store.artifact_store import ArtifactStore
from backend.services.semantic.store.idempotency import compute_config_hash, compute_sha256_bytes


def _encode_png_1bit(mask_u8: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray((mask_u8 > 0).astype(np.uint8) * 255, mode="L").convert("1").save(buf, format="PNG")
    return buf.getvalue()


def _encode_png_8bit(arr_u8: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(arr_u8, mode="L").save(buf, format="PNG")
    return buf.getvalue()


def _encode_webp_lossless(arr: np.ndarray) -> bytes:
    buf = io.BytesIO()
    mode = "L" if arr.ndim == 2 else "RGB"
    Image.fromarray(arr, mode=mode).save(buf, format="WEBP", lossless=True)
    return buf.getvalue()


def _skeleton_pixel_count(binary_fg: np.ndarray, max_iters: int = 24) -> int:
    """Fast bounded morphological skeletonization (`06 §2.4` line_complexity_density)."""
    if binary_fg.size == 0 or not np.any(binary_fg):
        return 0
    work = (binary_fg > 0).astype(np.uint8)
    skel = np.zeros_like(work)
    cross = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3))
    for _ in range(max_iters):
        eroded = cv2.erode(work, cross)
        opened = cv2.dilate(eroded, cross)
        skel = np.bitwise_or(skel, cv2.subtract(work, opened))
        work = eroded
        if not np.any(work):
            break
    skel = np.bitwise_or(skel, work)
    return int(np.count_nonzero(skel))


def _rasterize_regions_mask(
    h: int,
    w: int,
    *,
    gray: np.ndarray,
    text_items: list[dict[str, Any]],
    balloons: list[dict[str, Any]],
    median_stroke_px: float,
) -> np.ndarray:
    """Build dilated `text_mask` (`0` or `255`) from OCR/layout text boxes/polygons + balloon interior glyphs."""
    raw_box_mask = np.zeros((h, w), dtype=np.uint8)
    for item in text_items:
        poly = item.get("polygon")
        if isinstance(poly, list) and len(poly) >= 3:
            pts = np.array(
                [[int(round(float(p[0]) * w)), int(round(float(p[1]) * h))] for p in poly],
                dtype=np.int32,
            )
            cv2.fillPoly(raw_box_mask, [pts], 255)
        elif isinstance(item.get("bbox"), (list, tuple)) and len(item["bbox"]) == 4:
            bx1, by1, bx2, by2 = [float(c) for c in item["bbox"]]
            x1, y1 = max(0, int(round(bx1 * w))), max(0, int(round(by1 * h)))
            x2, y2 = min(w, int(round(bx2 * w))), min(h, int(round(by2 * h)))
            if x2 > x1 and y2 > y1:
                raw_box_mask[y1:y2, x1:x2] = 255

    # Extract dark glyphs inside text regions, falling back to full box if faint
    glyphs_in_boxes = ((raw_box_mask > 0) & (gray < 210)).astype(np.uint8) * 255
    if int(np.count_nonzero(glyphs_in_boxes)) == 0 and int(np.count_nonzero(raw_box_mask)) > 0:
        glyphs_in_boxes = raw_box_mask.copy()

    # Union with dark interior glyphs inside speech balloons (shrunk away from balloon border)
    balloon_mask = np.zeros((h, w), dtype=np.uint8)
    for b in balloons:
        if isinstance(b.get("bbox"), (list, tuple)) and len(b["bbox"]) == 4:
            bx1, by1, bx2, by2 = [float(c) for c in b["bbox"]]
            x1, y1 = max(0, int(round(bx1 * w)) + 6), max(0, int(round(by1 * h)) + 6)
            x2, y2 = min(w, int(round(bx2 * w)) - 6), min(h, int(round(by2 * h)) - 6)
            if x2 > x1 and y2 > y1:
                balloon_mask[y1:y2, x1:x2] = 255
    balloon_glyphs = ((balloon_mask > 0) & (gray < 190)).astype(np.uint8) * 255

    combined = np.bitwise_or(glyphs_in_boxes, balloon_glyphs)
    if not np.any(combined):
        return combined

    k_raw = int(round(max(3.0, min(5.0, median_stroke_px * 1.5))))
    k = k_raw if (k_raw % 2 == 1) else min(5, k_raw + 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    return cv2.dilate(combined, kernel, iterations=1)


def _detect_periodic_screentone(
    gray: np.ndarray,
    *,
    solid_ink_mask: np.ndarray,
    text_mask: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Sliding 32x32 2D FFT periodic peak detector + dot connected-component filter (`06 §2.4`).

    Returns `(screentone_quant_u8, tone_closed_mask_u8, local_density_f32, long_strokes_u8)`.
    """
    h, w = gray.shape[:2]
    cand_dark = ((gray < 190) & (solid_ink_mask == 0) & (text_mask == 0)).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand_dark, connectivity=8)

    dot_lut = np.zeros(num_labels, dtype=np.uint8)
    stroke_lut = np.zeros(num_labels, dtype=np.uint8)
    for lbl in range(1, num_labels):
        cw = int(stats[lbl, cv2.CC_STAT_WIDTH])
        ch = int(stats[lbl, cv2.CC_STAT_HEIGHT])
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        if max(cw, ch) >= 9 or area > 36:
            stroke_lut[lbl] = 1
        elif 1 <= area <= 36 and max(cw, ch) <= 8:
            dot_lut[lbl] = 1

    dot_candidates = dot_lut[labels]
    long_strokes = stroke_lut[labels]

    if int(np.count_nonzero(dot_candidates)) < 16 or h < 32 or w < 32:
        zeros_u8 = np.zeros((h, w), dtype=np.uint8)
        return zeros_u8, zeros_u8, np.zeros((h, w), dtype=np.float32), long_strokes

    # Clean image for FFT: remove solid fills, text, and long continuous strokes
    clean = gray.astype(np.float32)
    clean[(solid_ink_mask > 0) | (text_mask > 0) | (long_strokes > 0)] = 255.0

    win_size = 32
    step = 8
    hann1d = np.hanning(win_size).astype(np.float32)
    hann2d = np.outer(hann1d, hann1d)
    yy, xx = np.ogrid[:win_size, :win_size]
    cy, cx = win_size // 2, win_size // 2
    r2 = (yy - cy) ** 2 + (xx - cx) ** 2
    ac_mask = r2 > 4  # exclude DC & lowest drift

    fft_periodic = np.zeros((h, w), dtype=np.uint8)
    ys = list(range(0, max(1, h - win_size + 1), step))
    if ys[-1] != h - win_size:
        ys.append(h - win_size)
    xs = list(range(0, max(1, w - win_size + 1), step))
    if xs[-1] != w - win_size:
        xs.append(w - win_size)

    for y0 in ys:
        for x0 in xs:
            dot_patch = dot_candidates[y0 : y0 + win_size, x0 : x0 + win_size]
            if int(np.count_nonzero(dot_patch)) < 12:
                continue
            win = (255.0 - clean[y0 : y0 + win_size, x0 : x0 + win_size]) * hann2d
            mag = np.abs(np.fft.fftshift(np.fft.fft2(win)))
            ac = mag[ac_mask]
            mean_ac = float(np.mean(ac))
            if mean_ac <= 1e-5:
                continue
            peak_ratio = float(np.max(ac)) / mean_ac
            top8 = float(np.sum(np.partition(ac, -8)[-8:])) / (float(np.sum(ac)) + 1e-6)
            if peak_ratio >= 4.2 or top8 >= 0.20:
                fft_periodic[y0 : y0 + win_size, x0 : x0 + win_size] = 1

    active_dots = ((dot_candidates > 0) & (fft_periodic > 0)).astype(np.uint8)
    # 5x5 closing bridges periodic inter-dot lattice without spilling outside dot boundaries (`06 §2.4`)
    tone_closed = cv2.morphologyEx(active_dots, cv2.MORPH_CLOSE, np.ones((5, 5), dtype=np.uint8))

    local_density = cv2.boxFilter(active_dots.astype(np.float32), ddepth=-1, ksize=(8, 8), normalize=True)
    quant_levels = np.zeros((h, w), dtype=np.uint8)
    inside = tone_closed > 0
    if np.any(inside):
        lv = np.clip(np.ceil(local_density[inside] * 15.0), 1, 15).astype(np.uint8)
        quant_levels[inside] = lv * 17

    return quant_levels, tone_closed, local_density, long_strokes


def _compute_clean_art_delta_patch(
    rgb: np.ndarray,
    gray: np.ndarray,
    text_mask: np.ndarray,
) -> tuple[np.ndarray, list[int]]:
    """Inpaint `text_mask` using flat-white fill when local bg is uniform white, else Telea (`06 §2.4` Delta-Patch)."""
    h, w = gray.shape[:2]
    ys, xs = np.nonzero(text_mask > 0)
    if ys.size == 0:
        px2, py2 = min(w, 16), min(h, 16)
        return rgb[0:py2, 0:px2].copy(), [0, 0, int(px2), int(py2)]

    margin = 8
    x1 = max(0, int(xs.min()) - margin)
    y1 = max(0, int(ys.min()) - margin)
    x2 = min(w, int(xs.max()) + 1 + margin)
    y2 = min(h, int(ys.max()) + 1 + margin)

    patch_rgb = rgb[y1:y2, x1:x2].copy()
    patch_gray = gray[y1:y2, x1:x2]
    patch_mask = (text_mask[y1:y2, x1:x2] > 0).astype(np.uint8) * 255

    ext_pixels = patch_gray[patch_mask == 0]
    if ext_pixels.size >= 16 and float(np.std(ext_pixels)) < 12.0 and float(np.mean(ext_pixels)) > 240.0:
        patch_rgb[patch_mask > 0] = 255
    else:
        patch_rgb = cv2.inpaint(patch_rgb, patch_mask, inpaintRadius=3, flags=cv2.INPAINT_TELEA)

    return patch_rgb, [x1, y1, x2, y2]


def compute_bundle_layers_sync(
    image_bytes: bytes,
    *,
    content_sha256: str,
    cfg8: str,
    normalize_doc: dict[str, Any],
    layout_doc: dict[str, Any],
    ocr_doc: dict[str, Any] | None = None,
    t1_stats: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[ArtifactOut], list[str]]:
    with Image.open(io.BytesIO(image_bytes)) as im:
        rgb = np.asarray(im.convert("RGB"), dtype=np.uint8)

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    h, w = gray.shape[:2]

    t1_flags = set((t1_stats or {}).get("flags") or [])
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    mean_sat = float(np.mean(hsv[:, :, 1]))
    is_color_page = ("COLOR_PAGE" in t1_flags) or (mean_sat > 38.0)

    geom = normalize_doc.get("geometry") or {}
    median_stroke_px = float(geom.get("median_stroke_width_px", 2.0) or 2.0)

    panels = layout_doc.get("panels") or []
    balloons = layout_doc.get("balloons") or []
    text_items = list((ocr_doc or {}).get("texts") or []) + list(layout_doc.get("text_regions") or [])

    # 1. Text mask (`1-bit PNG`)
    text_mask = _rasterize_regions_mask(
        h,
        w,
        gray=gray,
        text_items=text_items,
        balloons=balloons,
        median_stroke_px=median_stroke_px,
    )

    # 2. Solid ink mask (`(I < 40) - lineart` via 11x11 morphological opening, excluding text glyphs)
    raw_dark = ((gray < 40) & (text_mask == 0)).astype(np.uint8)
    solid_ink_mask = cv2.morphologyEx(raw_dark, cv2.MORPH_OPEN, np.ones((11, 11), dtype=np.uint8))

    # 3. Screentone map (`8-bit 16-level quantized PNG`, `fft_local`)
    warnings: list[str] = []
    if is_color_page:
        warnings.append("COLOR_PAGE_SCREENTONE_SKIPPED")
        screentone_quant = np.zeros((h, w), dtype=np.uint8)
        tone_closed = np.zeros((h, w), dtype=np.uint8)
        tone_density = np.zeros((h, w), dtype=np.float32)
        long_strokes = np.zeros((h, w), dtype=np.uint8)
    else:
        screentone_quant, tone_closed, tone_density, long_strokes = _detect_periodic_screentone(
            gray,
            solid_ink_mask=solid_ink_mask,
            text_mask=text_mask,
        )

    # 4. Lineart (`lossless WebP`, `morph`: large median-blur subtraction minus solid ink, screentone & text)
    bg_blur = cv2.medianBlur(gray, 15)
    local_contrast = np.clip(bg_blur.astype(np.int16) - gray.astype(np.int16), 0, 255).astype(np.uint8)
    lineart_fg = (
        ((local_contrast > 25) | ((long_strokes > 0) & (gray < 165)))
        & (solid_ink_mask == 0)
        & (tone_closed == 0)
        & (text_mask == 0)
    ).astype(np.uint8)
    lineart_fg = cv2.morphologyEx(lineart_fg, cv2.MORPH_CLOSE, np.ones((2, 2), dtype=np.uint8))
    lineart_canvas = ((1 - lineart_fg) * 255).astype(np.uint8)

    # 5. Clean art lite (`lossless WebP` delta patch)
    clean_patch_rgb, patch_bbox_px = _compute_clean_art_delta_patch(rgb, gray, text_mask)

    # Encode all 4 content-addressed artifacts
    raw_layers: list[tuple[str, bytes, str, str]] = [
        ("text_mask", _encode_png_1bit(text_mask), "image/png", "png"),
        ("clean_art_lite", _encode_webp_lossless(clean_patch_rgb), "image/webp", "webp"),
        ("lineart", _encode_webp_lossless(lineart_canvas), "image/webp", "webp"),
        ("screentone_map", _encode_png_8bit(screentone_quant), "image/png", "png"),
    ]

    assets: dict[str, dict[str, Any]] = {}
    artifacts_out: list[ArtifactOut] = []
    for kind, data_bytes, ctype, ext in raw_layers:
        key = ArtifactStore.build_layer_key(content_sha256, kind, cfg8, ext)
        sha_hex = compute_sha256_bytes(data_bytes)
        assets[kind] = {"key": key, "sha256": sha_hex}
        artifacts_out.append(ArtifactOut(kind=kind, data=data_bytes, content_type=ctype, ext=ext, key=key))

    # 6. Per-panel `artistic_signals` (`06 §2.4`)
    panel_signals: dict[str, dict[str, Any]] = {}
    eval_panels = panels if panels else [{"panel_id": "__page__", "bbox": [0.0, 0.0, 1.0, 1.0]}]
    for idx, p in enumerate(eval_panels):
        pid = str(p.get("panel_id") or f"p{idx}")
        bx1, by1, bx2, by2 = [float(c) for c in (p.get("bbox") or [0.0, 0.0, 1.0, 1.0])]
        x1, y1 = max(0, int(round(bx1 * w))), max(0, int(round(by1 * h)))
        x2, y2 = min(w, int(round(bx2 * w))), min(h, int(round(by2 * h)))
        area = max(1, (x2 - x1) * (y2 - y1))

        p_solid = solid_ink_mask[y1:y2, x1:x2]
        p_tone = tone_closed[y1:y2, x1:x2]
        p_tdens = tone_density[y1:y2, x1:x2]
        p_line = lineart_fg[y1:y2, x1:x2]
        p_tmask = text_mask[y1:y2, x1:x2]
        p_gray = gray[y1:y2, x1:x2]

        dark_ink_ratio = round(float(np.count_nonzero(p_solid)) / area, 6)
        skel_len = _skeleton_pixel_count(p_line)
        line_complexity = round(float(skel_len) / area, 6)
        white_pixels = (p_gray > 220) & (p_solid == 0) & (p_tone == 0) & (p_line == 0) & (p_tmask == 0)
        white_ratio = round(float(np.count_nonzero(white_pixels)) / area, 6)

        if is_color_page:
            sc_cov: float | None = None
            sc_dens: float | None = None
        else:
            tone_cnt = int(np.count_nonzero(p_tone))
            sc_cov = round(float(tone_cnt) / area, 6)
            sc_dens = round(float(np.mean(p_tdens[p_tone > 0])), 6) if tone_cnt > 0 else 0.0

        panel_signals[pid] = {
            "dark_ink_ratio": dark_ink_ratio,
            "screentone_coverage_ratio": sc_cov,
            "screentone_mean_density": sc_dens,
            "line_complexity_density": line_complexity,
            "white_space_ratio": white_ratio,
        }

    payload = {
        "reading_direction": str(normalize_doc.get("reading_direction", "rtl")),
        "is_double_spread": bool(normalize_doc.get("is_double_spread", False)),
        "geometry": dict(geom),
        "assets": assets,
        "panel_artistic_signals": panel_signals,
        "clean_art_patch_bbox_px": patch_bbox_px,
        "is_color_page": is_color_page,
        "layer_modes": {
            "text_mask": "exact",
            "clean_art_lite": "lite",
            "lineart": "morph",
            "screentone_map": "unavailable" if is_color_page else "fft_local",
        },
    }
    return payload, artifacts_out, warnings


@register_stage("bun.layers")
class BunLayersStage:
    stage_key = "bun.layers"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="lite")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        stage_cfg = ctx_dict.get("config") or {}
        cfg8 = compute_config_hash(stage_cfg, {})[:8]

        for u in units:
            t0 = time.perf_counter()
            try:
                if u.image_bytes is None:
                    yield UnitFailure(
                        unit_id=u.unit_id,
                        code="MISSING_IMAGE_BYTES",
                        message="bun.layers requires image_bytes",
                        retryable=False,
                    )
                    continue

                sha = str(u.content_sha256 or compute_sha256_bytes(u.image_bytes))
                norm_doc = u.inputs.get("bun.normalize") or {}
                lay_doc = u.inputs.get("bun.layout") or {}
                ocr_doc = u.inputs.get("txt.ocr")
                t1_doc = u.inputs.get("cur.t1_stats")

                sem = get_cpu_semaphore()
                async with sem:
                    payload, artifacts_out, warnings = await asyncio.to_thread(
                        compute_bundle_layers_sync,
                        u.image_bytes,
                        content_sha256=sha,
                        cfg8=cfg8,
                        normalize_doc=norm_doc,
                        layout_doc=lay_doc,
                        ocr_doc=ocr_doc,
                        t1_stats=t1_doc,
                    )

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                q_block: dict[str, Any] = {"raw_conf": 0.9, "conf_status": "heuristic"}
                if warnings:
                    q_block["warnings"] = warnings
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode="lite",
                    quality=q_block,
                    artifacts=artifacts_out,
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUN_LAYERS_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        assets = result.payload.get("assets") or {}
        for kind in ("text_mask", "clean_art_lite", "lineart", "screentone_map"):
            entry = assets.get(kind)
            if not isinstance(entry, dict) or not entry.get("key") or len(str(entry.get("sha256", ""))) != 64:
                issues.append(
                    ValidationIssue(
                        code="MISSING_LAYER_ASSET",
                        message=f"Layer asset {kind} missing valid key/sha256",
                        path=f"assets.{kind}",
                    )
                )
        for pid, sig in (result.payload.get("panel_artistic_signals") or {}).items():
            for ratio_key in ("dark_ink_ratio", "white_space_ratio"):
                val = sig.get(ratio_key)
                if not isinstance(val, (int, float)) or not (0.0 <= float(val) <= 1.0):
                    issues.append(
                        ValidationIssue(
                            code="INVALID_RATIO",
                            message=f"{ratio_key}={val} out of [0,1]",
                            path=f"panel_artistic_signals.{pid}.{ratio_key}",
                        )
                    )
        return issues
