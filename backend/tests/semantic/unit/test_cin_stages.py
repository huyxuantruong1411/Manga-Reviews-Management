"""Unit & Hypothesis property tests for `cin.action_lines`, `cin.pacing`, and `cin.shot_angle` (`07B §4`, SF-209)."""

from __future__ import annotations

import io
import math
import unittest

import cv2
import numpy as np
import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st
from PIL import Image

from backend.services.semantic.stages.base import ExecutionUnit


def _png_from_gray(gray: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(gray, mode="L").convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


def _draw_parallel_lines(size: int) -> np.ndarray:
    canvas = np.full((size, size), 255, dtype=np.uint8)
    step = max(4, size // 24)
    thick = max(1, size // 128)
    margin = max(4, size // 32)
    for y in range(margin, size - margin, step):
        cv2.line(canvas, (margin, y), (size - margin, y), 0, thickness=thick)
    return canvas


def _draw_radial_lines(size: int) -> np.ndarray:
    canvas = np.full((size, size), 255, dtype=np.uint8)
    cx, cy = size // 2, size // 2
    for deg in range(0, 360, 6):
        rad = math.radians(deg)
        x1 = int(round(cx + 0.15 * size * math.cos(rad)))
        y1 = int(round(cy + 0.15 * size * math.sin(rad)))
        x2 = int(round(cx + 0.48 * size * math.cos(rad)))
        y2 = int(round(cy + 0.48 * size * math.sin(rad)))
        cv2.line(canvas, (x1, y1), (x2, y2), 0, thickness=2)
    return canvas


def _draw_tilted_horizon(size: int = 256, tilt_deg: float = 20.0) -> np.ndarray:
    canvas = np.full((size, size), 255, dtype=np.uint8)
    rad = math.radians(tilt_deg)
    cx, cy = size * 0.5, size * 0.5
    for offset in (-50, 0, 50):
        ox = -offset * math.sin(rad)
        oy = offset * math.cos(rad)
        x1 = int(round(cx + ox - 95 * math.cos(rad)))
        y1 = int(round(cy + oy - 95 * math.sin(rad)))
        x2 = int(round(cx + ox + 95 * math.cos(rad)))
        y2 = int(round(cy + oy + 95 * math.sin(rad)))
        cv2.line(canvas, (x1, y1), (x2, y2), 0, thickness=3)
    return canvas


class CinStagesTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("cin.action_lines")
    async def test_action_lines_classifies_focus_speed_blank_and_scale_invariance(self) -> None:
        from backend.services.semantic.stages.cin_stages import CinActionLinesStage

        stage = CinActionLinesStage()
        bundle_1p = {
            "schema": "sf-page-bundle/1",
            "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]}],
        }

        res_rad = [
            r
            async for r in stage.run(
                [
                    ExecutionUnit(
                        unit_id="u1",
                        image_bytes=_png_from_gray(_draw_radial_lines(256)),
                        inputs={"bun.assemble": {"bundle": bundle_1p}},
                    )
                ],
                {},
            )
        ][0]
        res_par256 = [
            r
            async for r in stage.run(
                [
                    ExecutionUnit(
                        unit_id="u2",
                        image_bytes=_png_from_gray(_draw_parallel_lines(256)),
                        inputs={"bun.assemble": {"bundle": bundle_1p}},
                    )
                ],
                {},
            )
        ][0]
        res_par512 = [
            r
            async for r in stage.run(
                [
                    ExecutionUnit(
                        unit_id="u3",
                        image_bytes=_png_from_gray(_draw_parallel_lines(512)),
                        inputs={"bun.assemble": {"bundle": bundle_1p}},
                    )
                ],
                {},
            )
        ][0]
        res_blank = [
            r
            async for r in stage.run(
                [
                    ExecutionUnit(
                        unit_id="u4",
                        image_bytes=_png_from_gray(np.full((256, 256), 255, dtype=np.uint8)),
                        inputs={"bun.assemble": {"bundle": bundle_1p}},
                    )
                ],
                {},
            )
        ][0]

        self.assertEqual(res_rad.payload["panels"][0]["line_class"], "focus_lines")
        self.assertEqual(res_par256.payload["panels"][0]["line_class"], "speed_lines")
        self.assertEqual(res_par512.payload["panels"][0]["line_class"], "speed_lines")
        self.assertEqual(res_blank.payload["panels"][0]["line_class"], "none")
        self.assertAlmostEqual(
            res_par256.payload["panels"][0]["kinetic_energy"],
            res_par512.payload["panels"][0]["kinetic_energy"],
            delta=0.10,
        )

    @pytest.mark.stage("cin.shot_angle")
    async def test_shot_angle_entity_ratios_dutch_tilt_and_unavailable_when_missing_both(self) -> None:
        from backend.services.semantic.stages.cin_stages import CinShotAngleStage

        stage = CinShotAngleStage()
        tilted_png = _png_from_gray(_draw_tilted_horizon(256, tilt_deg=20.0))

        # Panel p0: face occupies ~70% area -> ECU/CU; Panel p1: face occupies ~5% -> LS; Panel p2: NO entities & NO tags -> unavailable!
        bundle = {
            "schema": "sf-page-bundle/1",
            "panels": [
                {"panel_id": "p_cu", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]},
                {"panel_id": "p_ls", "order": 1, "bbox": [0.0, 0.0, 1.0, 1.0]},
                {"panel_id": "p_empty", "order": 2, "bbox": [0.0, 0.0, 1.0, 1.0]},
            ],
            "entities": [
                {"entity_id": "f1", "kind": "face", "panel_id": "p_cu", "bbox": [0.08, 0.08, 0.92, 0.92]},
                {"entity_id": "f2", "kind": "face", "panel_id": "p_ls", "bbox": [0.40, 0.40, 0.62, 0.62]},
            ],
        }
        unit = ExecutionUnit(
            unit_id="u-shot",
            page_uid="u-shot",
            image_bytes=tilted_png,
            inputs={"bun.assemble": {"bundle": bundle}},
        )
        res = [r async for r in stage.run([unit], {})][0]
        self.assertEqual(stage.validate(res), [])

        by_pid = {p["panel_id"]: p for p in res.payload["panels"]}
        self.assertIn(by_pid["p_cu"]["shot_scale"], {"ECU", "CU"})
        self.assertEqual(by_pid["p_ls"]["shot_scale"], "LS")
        self.assertTrue(by_pid["p_cu"]["is_dutch"])
        self.assertAlmostEqual(abs(by_pid["p_cu"]["horizon_tilt_deg"]), 20.0, delta=3.5)

        # Strict honesty: p_empty has neither entities nor ctx.tags -> unavailable, never guessed!
        self.assertEqual(by_pid["p_empty"]["status"], "unavailable")
        self.assertIsNone(by_pid["p_empty"]["shot_scale"])
        self.assertIsNone(by_pid["p_empty"]["camera_angle"])

    @pytest.mark.stage("cin.shot_angle")
    async def test_shot_angle_uses_tags_and_returns_none_instead_of_default_eye_level(self) -> None:
        from backend.services.semantic.stages.cin_stages import CinShotAngleStage

        stage = CinShotAngleStage()
        bundle = {
            "schema": "sf-page-bundle/1",
            "panels": [
                {"panel_id": "p_hi", "order": 0, "bbox": [0.0, 0.0, 0.5, 0.5]},
                {"panel_id": "p_lo", "order": 1, "bbox": [0.5, 0.0, 1.0, 0.5]},
                {"panel_id": "p_unk", "order": 2, "bbox": [0.0, 0.5, 1.0, 1.0]},
            ],
            "entities": [],
        }
        tags_doc = {
            "panels": [
                {"panel_id": "p_hi", "general": [{"tag": "from_above", "p": 0.45}, {"tag": "full_body", "p": 0.6}]},
                {"panel_id": "p_lo", "general": [{"tag": "from_below", "p": 0.80}, {"tag": "upper_body", "p": 0.6}]},
                {"panel_id": "p_unk", "general": [{"tag": "scenery", "p": 0.70}]},
            ]
        }
        unit = ExecutionUnit(
            unit_id="u-shot-tags",
            page_uid="u-shot-tags",
            inputs={"bun.assemble": {"bundle": bundle}, "ctx.tags": tags_doc},
        )
        res = [r async for r in stage.run([unit], {})][0]
        by_pid = {p["panel_id"]: p for p in res.payload["panels"]}
        self.assertEqual(by_pid["p_hi"]["camera_angle"], "high")
        self.assertEqual(by_pid["p_lo"]["camera_angle"], "worms_eye")
        self.assertIsNone(by_pid["p_unk"]["camera_angle"])
        self.assertEqual(by_pid["p_unk"]["camera_angle_reason"], "INSUFFICIENT_EVIDENCE")
        self.assertEqual(by_pid["p_unk"]["shot_scale"], "LS")

    @pytest.mark.stage("cin.pacing")
    @settings(suppress_health_check=[HealthCheck.too_slow], max_examples=50, deadline=None)
    @given(
        base_panels=st.integers(min_value=0, max_value=8),
        extra_panels=st.integers(min_value=0, max_value=4),
        base_speech=st.integers(min_value=0, max_value=8),
        extra_speech=st.integers(min_value=0, max_value=4),
        base_sfx=st.integers(min_value=0, max_value=6),
        extra_sfx=st.integers(min_value=0, max_value=4),
    )
    def test_pacing_pps_monotonicity_property(
        self,
        base_panels: int,
        extra_panels: int,
        base_speech: int,
        extra_speech: int,
        base_sfx: int,
        extra_sfx: int,
    ) -> None:
        from backend.services.semantic.stages.cin_stages import compute_page_pacing

        p0 = compute_page_pacing(
            panel_count=0,
            speech_count=0,
            speech_area_ratio=0.0,
            word_count=0,
            sfx_count=0,
            action_density=0.0,
            white_space_ratio=1.0,
        )
        self.assertLessEqual(p0["pps"], 0.05)

        low = compute_page_pacing(
            panel_count=base_panels,
            speech_count=base_speech,
            speech_area_ratio=min(0.8, base_speech * 0.03),
            word_count=base_speech * 5,
            sfx_count=base_sfx,
            action_density=0.2,
            white_space_ratio=0.7,
        )
        high = compute_page_pacing(
            panel_count=base_panels + extra_panels,
            speech_count=base_speech + extra_speech,
            speech_area_ratio=min(0.8, (base_speech + extra_speech) * 0.03),
            word_count=(base_speech + extra_speech) * 5,
            sfx_count=base_sfx + extra_sfx,
            action_density=0.2,
            white_space_ratio=0.7,
        )
        self.assertGreaterEqual(high["pps"] + 1e-9, low["pps"])
        self.assertEqual(low["formula_version"], "pps-proposed-1.0.0")
        self.assertIn("normalization_snapshot", low)
