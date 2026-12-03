"""RED->GREEN unit tests for SF-600 `cin.depth` (Depth Anything V2 Small Apache-2.0 & NC policy gate)."""

from __future__ import annotations

import tempfile
import unittest

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit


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
