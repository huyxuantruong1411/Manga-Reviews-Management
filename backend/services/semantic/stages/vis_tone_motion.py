"""Stage `vis.tone_motion`: deterministic 64-d CPU texture & cinematic motion vector (`07B §1`, SF-207).

Fixed 64-d Vector Layout (unnormalized, each group bounded in [0, 1]):
- [0..3]   (4d)  Ink & screentone ratios: [tone_coverage, tone_mean_density, solid_ink_ratio, white_space_ratio]
- [4..13]  (10d) 2D Hann FFT summary: [H_ang / ln(36), top16_ratio, radial_energy_0 .. radial_energy_7]
- [14..49] (36d) Angular power spectrum shares across 36 x 5-degree sectors on [0, 180) deg
- [50..53] (4d)  Action-line geometry: [RCI, parallelism, 0.5*(sin(2*dom_ang)+1), 0.5*(cos(2*dom_ang)+1)]
- [54..63] (10d) Luminance & contrast: [lum_hist_0 .. lum_hist_7, edge_density, local_contrast_p95]
"""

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
    VectorOut,
    register_stage,
)

LN_36 = math.log(36.0)
_GRID_1D = np.linspace(-0.1, 1.1, 25, dtype=np.float32)
_FOCAL_GX, _FOCAL_GY = np.meshgrid(_GRID_1D, _GRID_1D, indexing="xy")
_FOCAL_GX_FLAT = _FOCAL_GX.reshape(-1)
_FOCAL_GY_FLAT = _FOCAL_GY.reshape(-1)


def _compute_fft_features(gray_crop: np.ndarray) -> tuple[float, float, list[float], list[float]]:
    """Compute 2D Hann-windowed FFT `H_ang` in [0, ln 36], `top16_ratio`, 8 radial bands & 36 angular sectors."""
    ph, pw = gray_crop.shape[:2]
    if ph < 8 or pw < 8:
        return 0.0, 0.0, [0.0] * 8, [1.0 / 36.0] * 36

    inv = 255.0 - gray_crop.astype(np.float32)
    inv = inv - float(np.mean(inv))
    wy = np.hanning(ph).astype(np.float32)
    wx = np.hanning(pw).astype(np.float32)
    windowed = inv * np.outer(wy, wx)

    max_side = max(ph, pw)
    n_fft = min(512, max(64, 1 << (max_side - 1).bit_length()))
    padded = np.zeros((n_fft, n_fft), dtype=np.float32)
    rh, rw = min(ph, n_fft), min(pw, n_fft)
    padded[:rh, :rw] = windowed[:rh, :rw]

    power = np.abs(np.fft.fftshift(np.fft.fft2(padded))) ** 2
    cy, cx = n_fft // 2, n_fft // 2
    yy, xx = np.mgrid[:n_fft, :n_fft]
    dy = yy - cy
    dx = xx - cx
    r = np.hypot(dx.astype(np.float32), dy.astype(np.float32))

    # Conjugate-symmetric upper half-plane excluding DC (`r > 2.0`)
    half_ac = (r > 2.0) & ((dy < 0) | ((dy == 0) & (dx > 0)))
    ac_vals = power[half_ac]
    total_ac = float(np.sum(ac_vals))
    if total_ac <= 1e-9 or ac_vals.size == 0:
        return 0.0, 0.0, [0.0] * 8, [1.0 / 36.0] * 36

    k_top = min(16, ac_vals.size)
    top16_sum = float(np.sum(np.partition(ac_vals, -k_top)[-k_top:]))
    top16_ratio = max(0.0, min(1.0, top16_sum / total_ac))

    # 36 angular sectors of 5 deg on [0, pi)
    angles = np.mod(np.arctan2(-dy[half_ac].astype(np.float32), dx[half_ac].astype(np.float32)), np.pi)
    sec_idx = np.clip((angles * (36.0 / np.pi)).astype(np.int32), 0, 35)
    sec_energy = np.bincount(sec_idx, weights=ac_vals, minlength=36).astype(np.float64)
    sec_probs = sec_energy / max(1e-12, float(np.sum(sec_energy)))
    nz = sec_probs[sec_probs > 1e-12]
    h_ang = float(-np.sum(nz * np.log(nz)))
    h_ang = max(0.0, min(LN_36, h_ang))

    # 8 radial bands up to Nyquist (`n_fft / 2`)
    r_norm = np.clip(r[half_ac] / max(1.0, float(n_fft) * 0.5), 0.0, 0.999999)
    rad_idx = np.clip((r_norm * 8.0).astype(np.int32), 0, 7)
    rad_energy = np.bincount(rad_idx, weights=ac_vals, minlength=8).astype(np.float64)
    rad_probs = (rad_energy / max(1e-12, float(np.sum(rad_energy)))).tolist()

    return h_ang, top16_ratio, [round(float(x), 6) for x in rad_probs], [round(float(x), 6) for x in sec_probs.tolist()]


def _compute_action_line_geometry(gray_crop: np.ndarray) -> tuple[float, float, float, list[float]]:
    """Compute `(RCI, parallelism, dominant_angle_rad, focus_center)` via local Structure Tensor + Hough voting (`07B §1`)."""
    ph, pw = gray_crop.shape[:2]
    if ph < 16 or pw < 16:
        return 0.0, 0.0, 0.0, [0.5, 0.5]

    gf = cv2.GaussianBlur(gray_crop.astype(np.float32), (3, 3), 0.8)
    gx = cv2.Sobel(gf, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gf, cv2.CV_32F, 0, 1, ksize=3)

    # Local Structure Tensor integrated over 9x9 Gaussian window (`sigma=2.2`) to defeat Bresenham staircase quantization
    jxx = cv2.GaussianBlur(gx * gx, (9, 9), 2.2)
    jyy = cv2.GaussianBlur(gy * gy, (9, 9), 2.2)
    jxy = cv2.GaussianBlur(gx * gy, (9, 9), 2.2)

    trace = jxx + jyy
    aniso = np.hypot(jxx - jyy, 2.0 * jxy)
    coherence = aniso / np.maximum(1e-6, trace)

    # Ignore 4px outer border so panel frame doesn't dominate interior action lines
    tr_inner = trace[4 : ph - 4, 4 : pw - 4]
    coh_inner = coherence[4 : ph - 4, 4 : pw - 4]
    if tr_inner.size < 16:
        return 0.0, 0.0, 0.0, [0.5, 0.5]

    tr_thresh = max(50.0, float(np.percentile(tr_inner, 82.0)))
    ys_in, xs_in = np.nonzero((tr_inner >= tr_thresh) & (coh_inner >= 0.55))
    if ys_in.size < 20:
        return 0.0, 0.0, 0.0, [0.5, 0.5]

    ys = ys_in + 4
    xs = xs_in + 4
    weights = np.sqrt(trace[ys, xs]) * coherence[ys, xs]

    if ys.size > 1024:
        top_idx = np.argsort(weights, kind="mergesort")[-1024:]
        ys = ys[top_idx]
        xs = xs[top_idx]
        weights = weights[top_idx]

    # Principal eigenvector of Structure Tensor gives sub-degree normal orientation `theta_norm`
    theta_norm = 0.5 * np.arctan2(2.0 * jxy[ys, xs], jxx[ys, xs] - jyy[ys, xs])
    nx_img = np.cos(theta_norm)
    ny_img = np.sin(theta_norm)

    # Normalized panel coordinates [0, 1]^2 and corresponding unit line normals
    px = (xs.astype(np.float32) + 0.5) / float(pw)
    py = (ys.astype(np.float32) + 0.5) / float(ph)
    nx_raw = nx_img * float(pw)
    ny_raw = ny_img * float(ph)
    n_len = np.maximum(1e-6, np.hypot(nx_raw, ny_raw))
    unx = nx_raw / n_len
    uny = ny_raw / n_len

    # Line tangent angle `theta` in [0, pi); doubled-angle resultant measures `parallelism`
    theta_tan = np.arctan2(-uny, unx)
    w_sum = float(np.sum(weights))
    c2 = float(np.sum(weights * np.cos(2.0 * theta_tan))) / max(1e-6, w_sum)
    s2 = float(np.sum(weights * np.sin(2.0 * theta_tan))) / max(1e-6, w_sum)
    parallelism = max(0.0, min(1.0, math.hypot(c2, s2)))
    dom_angle = (0.5 * math.atan2(s2, c2)) % math.pi

    # Vectorized perpendicular distance from candidate focal points to each tangent line: |(F - P) . n|
    d_perp = np.abs(
        (_FOCAL_GX_FLAT[:, None] - px[None, :]) * unx[None, :] + (_FOCAL_GY_FLAT[:, None] - py[None, :]) * uny[None, :]
    )
    hit_matrix = np.exp(-((d_perp / 0.05) ** 2))
    focal_scores = (hit_matrix @ weights) / max(1e-6, w_sum)
    best_idx = int(np.argmax(focal_scores))
    best_hit = float(focal_scores[best_idx])
    focus_xy = [round(float(_FOCAL_GX_FLAT[best_idx]), 4), round(float(_FOCAL_GY_FLAT[best_idx]), 4)]

    # Converging radial lines have high `best_hit` AND low `parallelism`
    rci = max(0.0, min(1.0, best_hit * (1.0 - 0.80 * (parallelism**2))))
    return rci, parallelism, dom_angle, focus_xy


def compute_panel_tone_motion(
    gray_page: np.ndarray,
    panel: dict[str, Any],
    *,
    is_color_page: bool = False,
) -> tuple[list[float], dict[str, Any]]:
    h, w = gray_page.shape[:2]
    bx1, by1, bx2, by2 = [float(c) for c in (panel.get("bbox") or [0.0, 0.0, 1.0, 1.0])]
    x1, y1 = max(0, int(round(bx1 * w))), max(0, int(round(by1 * h)))
    x2, y2 = min(w, max(x1 + 1, int(round(bx2 * w)))), min(h, max(y1 + 1, int(round(by2 * h))))
    crop = gray_page[y1:y2, x1:x2]

    if max(crop.shape[:2]) > 256:
        scale = 256.0 / float(max(crop.shape[:2]))
        nw = max(16, int(round(crop.shape[1] * scale)))
        nh = max(16, int(round(crop.shape[0] * scale)))
        crop_proc = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_AREA)
    else:
        crop_proc = crop

    art = panel.get("artistic_signals") or {}
    solid_ink = float(art.get("dark_ink_ratio", 0.0) or 0.0)
    white_ratio = float(art.get("white_space_ratio", float(np.mean(crop_proc > 220))))
    if is_color_page:
        tone_cov_named: float | None = None
        tone_dens_named: float | None = None
        tone_cov_vec = 0.0
        tone_dens_vec = 0.0
    else:
        raw_tc = art.get("screentone_coverage_ratio")
        raw_td = art.get("screentone_mean_density")
        tone_cov_vec = float(raw_tc or 0.0)
        tone_dens_vec = float(raw_td or 0.0)
        tone_cov_named = round(tone_cov_vec, 6)
        tone_dens_named = round(tone_dens_vec, 6)

    h_ang, top16_ratio, radial_8, ang_36 = _compute_fft_features(crop_proc)
    rci, parallelism, dom_ang, focus_center = _compute_action_line_geometry(crop_proc)

    # 8-bin luminance histogram + Canny edge density + 95th percentile local 3x3 contrast
    hist_counts, _ = np.histogram(crop_proc, bins=8, range=(0, 256))
    lum_hist = (hist_counts.astype(np.float64) / max(1, crop_proc.size)).tolist()

    edges = cv2.Canny(crop_proc, 60, 160)
    edge_density = float(np.mean(edges > 0))

    k3 = np.ones((3, 3), dtype=np.uint8)
    local_span = cv2.dilate(crop_proc, k3).astype(np.float32) - cv2.erode(crop_proc, k3).astype(np.float32)
    local_contrast_p95 = float(np.percentile(local_span, 95.0)) / 255.0

    feat64_raw: list[float] = [
        tone_cov_vec,
        tone_dens_vec,
        solid_ink,
        white_ratio,
        h_ang / LN_36,
        top16_ratio,
        *radial_8,
        *ang_36,
        rci,
        parallelism,
        0.5 * (math.sin(2.0 * dom_ang) + 1.0),
        0.5 * (math.cos(2.0 * dom_ang) + 1.0),
        *lum_hist,
        edge_density,
        local_contrast_p95,
    ]
    assert len(feat64_raw) == 64
    feat64 = [round(max(0.0, min(1.0, v)), 6) for v in feat64_raw]

    named = {
        "H_ang": round(h_ang, 6),
        "RCI": round(rci, 6),
        "parallelism": round(parallelism, 6),
        "dominant_angle_deg": round(math.degrees(dom_ang), 3),
        "focus_center": focus_center,
        "top16_ratio": round(top16_ratio, 6),
        "solid_ink_ratio": round(solid_ink, 6),
        "tone_coverage": tone_cov_named,
        "tone_mean_density": tone_dens_named,
        "edge_density": round(edge_density, 6),
        "local_contrast_p95": round(local_contrast_p95, 6),
    }
    return feat64, named


def _run_page_tone_motion_sync(
    image_bytes: bytes,
    bundle: dict[str, Any],
    *,
    force_color_flag: bool = False,
) -> tuple[list[dict[str, Any]], list[VectorOut], bool, float, float]:
    with Image.open(io.BytesIO(image_bytes)) as im:
        rgb = np.asarray(im.convert("RGB"), dtype=np.uint8)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    is_color = force_color_flag or (float(np.mean(hsv[:, :, 1])) > 38.0)

    gh, gw = gray.shape[:2]
    b_thick = max(2, int(round(min(gh, gw) * 0.03)))
    top = gray[:b_thick, :]
    bot = gray[gh - b_thick :, :]
    left = gray[b_thick : gh - b_thick, :b_thick]
    right = gray[b_thick : gh - b_thick, gw - b_thick :]
    border_pixels = np.concatenate([top.reshape(-1), bot.reshape(-1), left.reshape(-1), right.reshape(-1)])
    gutter_darkness = round(max(0.0, min(1.0, 1.0 - float(np.mean(border_pixels)) / 255.0)), 4)

    panels = bundle.get("panels") or [{"panel_id": "p0", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]}]
    out_panels: list[dict[str, Any]] = []
    vectors: list[VectorOut] = []

    for idx, p in enumerate(panels):
        pid = str(p.get("panel_id") or f"p{idx}")
        feat64, named = compute_panel_tone_motion(gray, p, is_color_page=is_color)
        slot = f"panel:{idx}"
        out_panels.append(
            {
                "panel_id": pid,
                "slot": slot,
                "feat64": feat64,
                "named": named,
                "q": build_quality_block(raw_conf=1.0, conf_status="heuristic"),
            }
        )
        vectors.append(VectorOut(slot=slot, data=feat64, dim=64, normalized=False))

    dark_ink_ratio = (
        round(sum(float((p.get("named") or {}).get("solid_ink_ratio", 0.0)) for p in out_panels) / len(out_panels), 4)
        if out_panels
        else 0.0
    )
    return out_panels, vectors, is_color, gutter_darkness, dark_ink_ratio


@register_stage("vis.tone_motion")
class VisToneMotionStage:
    stage_key = "vis.tone_motion"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                if u.image_bytes is None:
                    yield UnitFailure(
                        unit_id=u.unit_id,
                        code="MISSING_IMAGE_BYTES",
                        message="vis.tone_motion requires image_bytes",
                        retryable=False,
                    )
                    continue

                asm = u.inputs.get("bun.assemble") or {}
                bundle = asm.get("bundle") or asm
                t1_flags = set((u.inputs.get("cur.t1_stats") or {}).get("flags") or [])

                sem = get_cpu_semaphore()
                async with sem:
                    out_panels, vectors, is_color, gutter_darkness, dark_ink_ratio = await asyncio.to_thread(
                        _run_page_tone_motion_sync,
                        u.image_bytes,
                        bundle,
                        force_color_flag=("COLOR_PAGE" in t1_flags),
                    )

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                q_block: dict[str, Any] = {"raw_conf": 1.0, "conf_status": "heuristic"}
                if is_color:
                    q_block["warnings"] = ["COLOR_PAGE"]

                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={
                        "panels": out_panels,
                        "dim": 64,
                        "normalized": False,
                        "gutter_darkness": gutter_darkness,
                        "dark_ink_ratio": dark_ink_ratio,
                    },
                    mode="exact",
                    quality=q_block,
                    vectors=vectors,
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="TONE_MOTION_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for idx, p in enumerate(result.payload.get("panels") or []):
            f64 = p.get("feat64") or []
            if len(f64) != 64 or any(not math.isfinite(float(x)) for x in f64):
                issues.append(
                    ValidationIssue(
                        code="INVALID_FEAT64",
                        message="feat64 must have 64 finite numbers",
                        path=f"panels[{idx}].feat64",
                    )
                )
            named = p.get("named") or {}
            rci = float(named.get("RCI", -1.0))
            h_ang = float(named.get("H_ang", -1.0))
            if not (0.0 <= rci <= 1.0):
                issues.append(
                    ValidationIssue(code="INVALID_RCI", message=f"RCI={rci}", path=f"panels[{idx}].named.RCI")
                )
            if not (0.0 <= h_ang <= LN_36 + 1e-4):
                issues.append(
                    ValidationIssue(code="INVALID_H_ANG", message=f"H_ang={h_ang}", path=f"panels[{idx}].named.H_ang")
                )
        return issues
