"""Unit tests for `scripts/semantic/check_consistency.py` (`UP-10`)."""

from __future__ import annotations

import unittest

from backend.services.semantic.registry.stage_registry import StageRegistry, get_stage_registry
from backend.services.semantic.stages.base import StageSpec
from backend.services.semantic.vlm.base import VlmBackend, VlmRequest, VlmResponse
from scripts.semantic.check_consistency import main, run_consistency_checks


class ConsistencyScriptTests(unittest.TestCase):
    def test_consistency_script_passes_on_live_repo(self) -> None:
        errors, stats = run_consistency_checks()
        self.assertEqual(errors, [])
        self.assertEqual(stats["stages"], 41)
        self.assertEqual(stats["runners"], 41)
        self.assertGreaterEqual(stats["models"], 8)
        self.assertGreaterEqual(stats["routes"], 19)
        self.assertEqual(stats["collections"], 20)
        self.assertEqual(main([]), 0)

    def test_consistency_checks_detect_cycle_mismatch_dup_index_and_public_vlm(self) -> None:
        live_reg = get_stage_registry()
        cycle_specs = [
            StageSpec(
                key="a.one",
                version="1.0.0",
                title="A",
                scope="page",
                phase=1,
                runtime="inline",
                min_profile="cpu",
                requires=["a.two"],
            ),
            StageSpec(
                key="a.two",
                version="1.0.0",
                title="B",
                scope="page",
                phase=1,
                runtime="inline",
                min_profile="cpu",
                requires=["a.one"],
            ),
        ]
        cycle_reg = StageRegistry(cycle_specs)

        class _LeakyVlmBackend(VlmBackend):
            backend_name = "leaky"

            async def _generate_structured(self, req: VlmRequest) -> VlmResponse:
                raise NotImplementedError

            async def generate_structured(self, req: VlmRequest) -> VlmResponse:
                return await self._generate_structured(req)

        errors, _ = run_consistency_checks(
            stage_registry=cycle_reg,
            runner_keys={"a.one", "extra.runner"},
            seed_model_keys={"known_model"},
            stage_model_keys={"a.one": ["missing_model"]},
            index_tuples=[
                ("sf_x", [("a", 1)], "dup_idx", {}),
                ("sf_y", [("b", 1)], "dup_idx", {}),
            ],
            vlm_classes=[_LeakyVlmBackend],
            route_paths={"/capabilities"},
            indexed_collections={"sf_features"},
            expected_stage_count=len(live_reg.list_stages()),
        )
        joined = "\n".join(errors)
        self.assertIn("Stage DAG cycle", joined)
        self.assertIn("missing registered runners", joined.lower())
        self.assertIn("Registered runners missing", joined)
        self.assertIn("missing_model", joined)
        self.assertIn("Duplicate semantic index", joined)
        self.assertIn("_LeakyVlmBackend", joined)
        self.assertIn("missing canonical endpoints", joined)
        self.assertIn("missing index definitions", joined)
