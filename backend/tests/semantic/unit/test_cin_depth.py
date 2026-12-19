"""RED->GREEN unit tests for SF-600 `cin.depth` (Depth Anything V2 Small Apache-2.0 & NC policy gate)."""

from __future__ import annotations

import io
import tempfile
import unittest

import pytest
from PIL import Image, ImageDraw

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult


class TestCinDepth(unittest.IsolatedAsyncioTestCase):
    async def test_cin_depth_honest_unavailable_without_weights_and_gates_nc_variants(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner
        from backend.services.semantic.stages.cin_depth import compute_panel_depth_tiers

        ensure_builtin_stages_registered()
        runner = get_stage_runner("cin.depth")
        self.assertIsNotNone(runner)

        with tempfile.TemporaryDirectory() as tmp:
            sem_no_weights = SemanticSettings.from_app_settings(
                Settings(
                    semantic_enabled=True,
                    semantic_models_dir=tmp,
                    semantic_allow_noncommercial_models=False,
                )
            )
            rd = await runner.readiness({"sem_settings": sem_no_weights, "db": None})
            self.assertEqual(rd.status, "unavailable")

            # Blocking NC variants when allow_nc_models=False
            unit_nc = ExecutionUnit(
                unit_id="p-d1", page_uid="p-d1", inputs={"bun.assemble": {"bundle": {"panels": []}}}
            )
            res_nc = None
            async for item in runner.run(
                [unit_nc],
                {"sem_settings": sem_no_weights, "config": {"model_variant": "depth_anything_v2_base"}},
            ):
                res_nc = item
            self.assertEqual(res_nc.code, "NC_MODEL_POLICY_BLOCKED")

        # Pure geometry / layer stratification check on synthetic depth array
        tiers = compute_panel_depth_tiers(
            depth_grid=[[0.9, 0.85], [0.5, 0.52], [0.1, 0.12]],
            panel_id="pan-1",
        )
        self.assertGreater(tiers["foreground_ratio"], 0.0)
        self.assertGreater(tiers["midground_ratio"], 0.0)
        self.assertGreater(tiers["background_ratio"], 0.0)
        self.assertAlmostEqual(
            tiers["foreground_ratio"] + tiers["midground_ratio"] + tiers["background_ratio"],
            1.0,
            places=3,
        )

    @pytest.mark.model
    @pytest.mark.stage("cin.depth")
    async def test_cin_depth_real_depth_anything_v2_small(self) -> None:
        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
        from backend.services.semantic.stages.cin_depth import CinDepthStage

        if "depth_anything_v2_small" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: depth_anything_v2_small")

        im = Image.new("RGB", (320, 420), (235, 235, 235))
        draw = ImageDraw.Draw(im)
        draw.rectangle((20, 20, 300, 400), outline=(15, 15, 15), width=4)
        draw.rectangle((90, 120, 230, 360), fill=(70, 70, 70), outline=(0, 0, 0), width=3)
        buf = io.BytesIO()
        im.save(buf, format="PNG")

        stage = CinDepthStage()
        u = ExecutionUnit(
            unit_id="u-depth-real",
            page_uid="p-depth-real",
            image_bytes=buf.getvalue(),
            inputs={"bun.assemble": {"bundle": {"panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}]}}},
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(res.mode, "model")
        self.assertEqual(stage.validate(res), [])
        self.assertEqual(len(res.payload["panels"]), 1)
        p0 = res.payload["panels"][0]
        total = p0["foreground_ratio"] + p0["midground_ratio"] + p0["background_ratio"]
        self.assertAlmostEqual(total, 1.0, delta=0.02)

    def test_compute_panel_depth_tiers_sanitizes_non_finite_values(self) -> None:
        import math

        import numpy as np

        from backend.services.semantic.stages.cin_depth import compute_panel_depth_tiers

        mixed = np.array([[np.nan, 0.9], [np.inf, 0.1], [-np.inf, 0.5]], dtype=np.float32)
        t_mixed = compute_panel_depth_tiers(depth_grid=mixed, panel_id="p-nan-mix")
        for key in (
            "foreground_ratio",
            "midground_ratio",
            "background_ratio",
            "mean_depth",
            "depth_range",
            "layer_separation_score",
        ):
            self.assertTrue(math.isfinite(float(t_mixed[key])), f"{key} must be finite")
        self.assertAlmostEqual(
            t_mixed["foreground_ratio"] + t_mixed["midground_ratio"] + t_mixed["background_ratio"],
            1.0,
            places=3,
        )

        all_nan = np.full((3, 3), np.nan, dtype=np.float32)
        t_all = compute_panel_depth_tiers(depth_grid=all_nan, panel_id="p-nan-all")
        for key in (
            "foreground_ratio",
            "midground_ratio",
            "background_ratio",
            "mean_depth",
            "depth_range",
            "layer_separation_score",
        ):
            self.assertTrue(math.isfinite(float(t_all[key])), f"{key} must be finite on all-NaN grid")
        self.assertAlmostEqual(
            t_all["foreground_ratio"] + t_all["midground_ratio"] + t_all["background_ratio"],
            1.0,
            places=3,
        )
