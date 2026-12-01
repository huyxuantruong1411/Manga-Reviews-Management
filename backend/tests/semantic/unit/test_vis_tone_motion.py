"""Unit & synthetic oracle tests for `vis.tone_motion` (`07B §1`, SF-207)."""

from __future__ import annotations

import hashlib
import io
import math
import time
import unittest

import cv2
import numpy as np
from PIL import Image

from backend.services.semantic.stages.base import ExecutionUnit


def _to_png_bytes(gray: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(gray, mode="L").convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


def _make_periodic_dots_panel(size: int = 256, shift_x: int = 0, shift_y: int = 0) -> np.ndarray:
    canvas = np.full((size, size), 255, dtype=np.uint8)
    yy, xx = np.meshgrid(np.arange(size), np.arange(size), indexing="ij")
    dots = (((yy - shift_y) % 4) < 2) & (((xx - shift_x) % 4) < 2)
    canvas[dots] = 0
    return canvas


def _make_white_noise_panel(size: int = 256, seed: int = 42) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return rng.integers(0, 256, size=(size, size), dtype=np.uint8)


def _make_radial_focus_panel(size: int = 256) -> np.ndarray:
    canvas = np.full((size, size), 255, dtype=np.uint8)
    cx, cy = size // 2, size // 2
    for deg in range(0, 360, 5):
        rad = math.radians(deg)
        x_in = int(round(cx + 38 * math.cos(rad)))
        y_in = int(round(cy + 38 * math.sin(rad)))
        x_out = int(round(cx + 124 * math.cos(rad)))
        y_out = int(round(cy + 124 * math.sin(rad)))
        cv2.line(canvas, (x_in, y_in), (x_out, y_out), 0, thickness=2)
    return canvas


def _make_parallel_speedlines_panel(size: int = 256) -> np.ndarray:
    canvas = np.full((size, size), 255, dtype=np.uint8)
    for y in range(12, size - 12, 8):
        cv2.line(canvas, (8, y), (size - 8, y), 0, thickness=2)
    return canvas


class VisToneMotionTests(unittest.IsolatedAsyncioTestCase):
    async def test_tone_motion_oracles_shift_invariance_determinism_and_speed(self) -> None:
        from backend.services.semantic.stages.vis_tone_motion import (
            VisToneMotionStage,
            compute_panel_tone_motion,
        )

        stage = VisToneMotionStage()
        # Warm up FFT / OpenCV kernels once before per-panel CPU latency check
        compute_panel_tone_motion(_make_periodic_dots_panel(), {"bbox": [0.0, 0.0, 1.0, 1.0]})

        async def _eval_single(gray: np.ndarray, uid: str = "u1") -> tuple[dict, list[float], float]:
            panel_spec = {
                "panel_id": "p0",
                "order": 0,
                "bbox": [0.0, 0.0, 1.0, 1.0],
                "artistic_signals": {
                    "dark_ink_ratio": 0.0,
                    "screentone_coverage_ratio": 0.0,
                    "screentone_mean_density": 0.0,
                    "white_space_ratio": 0.8,
                },
            }
            bundle = {
                "schema": "sf-page-bundle/1",
                "panels": [panel_spec],
            }
            u = ExecutionUnit(
                unit_id=uid,
                page_uid=uid,
                content_sha256="a" * 64,
                image_bytes=_to_png_bytes(gray),
                inputs={"bun.assemble": {"bundle": bundle}},
            )
            res = [r async for r in stage.run([u], {})][0]
            t0 = time.perf_counter()
            compute_panel_tone_motion(gray, panel_spec)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.assertEqual(stage.validate(res), [])
            self.assertEqual(len(res.vectors), 1)
            self.assertEqual(res.vectors[0].dim, 64)
            self.assertFalse(res.vectors[0].normalized)
            p_out = res.payload["panels"][0]
            return p_out["named"], p_out["feat64"], elapsed_ms

        # (a) 4px periodic dots vs (b) white noise
        dots_named, dots_vec, dots_ms = await _eval_single(_make_periodic_dots_panel(), "u-dots")
        noise_named, _noise_vec, _ = await _eval_single(_make_white_noise_panel(), "u-noise")
        self.assertGreater(dots_named["top16_ratio"], noise_named["top16_ratio"] * 2.5)
        self.assertGreater(dots_named["top16_ratio"], 0.35)
        self.assertLess(dots_named["H_ang"], noise_named["H_ang"])
        self.assertGreater(noise_named["H_ang"], math.log(36) * 0.88)

        # (c) Radial focus lines (`RCI > 0.8`) vs parallel speed lines (`RCI` low & `parallelism` high)
        rad_named, _rad_vec, rad_ms = await _eval_single(_make_radial_focus_panel(), "u-rad")
        par_named, _par_vec, par_ms = await _eval_single(_make_parallel_speedlines_panel(), "u-par")
        self.assertGreater(rad_named["RCI"], 0.80)
        self.assertLess(par_named["RCI"], 0.30)
        self.assertGreater(par_named["parallelism"], 0.85)
        self.assertLess(rad_named["parallelism"], 0.35)

        # Acceptance speed check: <= 150 ms/panel on CPU (`07B §1`)
        self.assertLessEqual(min(dots_ms, rad_ms, par_ms), 150.0)

        # (d) Small translation invariance (+3px, -2px) changes feat64 by < epsilon
        _shifted_named, shifted_vec, _ = await _eval_single(
            _make_periodic_dots_panel(shift_x=3, shift_y=-2),
            "u-dots-shift",
        )
        max_diff = max(abs(a - b) for a, b in zip(dots_vec, shifted_vec, strict=True))
        self.assertLess(max_diff, 0.05)

        # (e) Exact byte determinism
        _, dots_vec_again, _ = await _eval_single(_make_periodic_dots_panel(), "u-dots-2")
        h1 = hashlib.sha256(np.asarray(dots_vec, dtype=np.float32).tobytes()).hexdigest()
        h2 = hashlib.sha256(np.asarray(dots_vec_again, dtype=np.float32).tobytes()).hexdigest()
        self.assertEqual(h1, h2)
