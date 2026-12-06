"""Real ONNX model test for `ctx.tags` (`wd_swinv2_v3`) running inside `services/semantic-runtime` (SF-304)."""

from __future__ import annotations

import unittest

import pytest

from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult
from backend.tests.fixtures.semantic.synthetic_pages import make_page


@pytest.mark.model
@pytest.mark.stage("ctx.tags")
class CtxTagsRealModelTests(unittest.IsolatedAsyncioTestCase):
    async def test_ctx_tags_real_wd_swinv2_v3_onnx_end_to_end(self) -> None:
        from backend.services.semantic.stages.ctx_tags import CtxTagsStage

        verified = inspect_local_verified_manifests()
        if "wd_swinv2_v3" not in verified:
            pytest.skip("MODEL_NOT_INSTALLED: wd_swinv2_v3")

        stage = CtxTagsStage()
        rd = await stage.readiness({})
        self.assertEqual(rd.status, "ready")

        _, png_bytes, gt = make_page("story_5panel", seed=304)
        panel_entries = [
            {"panel_id": f"p{i}", "bbox": p["bbox"], "order": p["order"]} for i, p in enumerate(gt.panels[:2])
        ]
        # Include 1 synthetic entity box to exercise 1.25x character crop expansion path
        entity_entries = [
            {
                "entity_id": "e0",
                "panel_id": "p0",
                "bbox": [0.15, 0.15, 0.35, 0.35],
                "body_bbox": [0.15, 0.15, 0.35, 0.35],
            }
        ]
        u = ExecutionUnit(
            unit_id="u-real-wd-1",
            page_uid="p-real-wd-1",
            image_bytes=png_bytes,
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "schema": "sf-page-bundle/1",
                        "panels": panel_entries,
                        "entities": entity_entries,
                    }
                }
            },
        )
        results = [r async for r in stage.run([u], {})]
        self.assertEqual(len(results), 1)
        res = results[0]
        self.assertIsInstance(res, UnitResult)
        assert isinstance(res, UnitResult)
        self.assertEqual(res.mode, "model")
        self.assertEqual(stage.validate(res), [])

        panels_out = res.payload["panels"]
        self.assertEqual(len(panels_out), 2)
        for p in panels_out:
            self.assertIn(p["rating"], {"general", "sensitive", "questionable", "explicit"})
            self.assertLessEqual(len(p["general"]), 64)
            self.assertIn("scene", p)
            for tag_entry in p["general"]:
                self.assertTrue(0.0 <= float(tag_entry["p"]) <= 1.0)
        self.assertEqual(len(res.payload["characters"]), 1)
        self.assertTrue(bool(res.payload.get("tag_vocab_version")))
