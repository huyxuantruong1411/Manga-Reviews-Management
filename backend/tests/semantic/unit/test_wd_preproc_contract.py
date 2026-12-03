"""Unit & contract tests for WD-Tagger v3 preprocessing contract & `ctx.tags` (`07B §3`, SF-304)."""

from __future__ import annotations

import sys
import tempfile
import unittest

import numpy as np
from PIL import Image

from backend.config import Settings
from backend.services.semantic.config import REPO_ROOT, SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult

_RT_DIR = str(REPO_ROOT / "services" / "semantic-runtime")
if _RT_DIR not in sys.path:
    sys.path.insert(0, _RT_DIR)


class WdPreprocContractTests(unittest.IsolatedAsyncioTestCase):
    def test_wd_preproc_contract_alpha_square_bicubic_bgr_nhwc_float32(self) -> None:
        from semantic_rt.stages.wd_tagger import preprocess_wd14, selftest_wd14_preproc

        # Self-test must pass on import / demand
        selftest_wd14_preproc()

        # Rectangular 100x200 RGBA image: pure red top half, transparent bottom half
        rgba = np.zeros((200, 100, 4), dtype=np.uint8)
        rgba[:100, :, :] = [255, 0, 0, 255]  # opaque pure red
        rgba[100:, :, :] = [0, 0, 0, 0]  # fully transparent -> must composite to white (255,255,255)
        tensor = preprocess_wd14(Image.fromarray(rgba, mode="RGBA"))

        self.assertEqual(tensor.shape, (1, 448, 448, 3))
        self.assertEqual(tensor.dtype, np.float32)

        # Left/right padded margin must be pure white [255, 255, 255]
        self.assertTrue(np.allclose(tensor[0, 10, 10], [255.0, 255.0, 255.0], atol=1.0))
        # Center of top red region in BGR order MUST be [0, 0, 255], NOT RGB [255, 0, 0]
        self.assertTrue(np.allclose(tensor[0, 112, 224], [0.0, 0.0, 255.0], atol=2.0))
        # Center of bottom transparent region MUST be pure white [255, 255, 255]
        self.assertTrue(np.allclose(tensor[0, 336, 224], [255.0, 255.0, 255.0], atol=1.0))

    async def test_ctx_tags_scene_mapping_validation_and_cin_shot_angle_tag_fallback(self) -> None:
        from backend.services.semantic.stages.cin_stages import CinShotAngleStage
        from backend.services.semantic.stages.ctx_tags import CtxTagsStage, derive_scene_from_tags

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_models_dir=tmp)
            )
            self.assertEqual(CtxTagsStage().readiness_sync(sem).status, "unavailable")

        scene = derive_scene_from_tags(
            [{"tag": "outdoors", "p": 0.9}, {"tag": "night", "p": 0.8}, {"tag": "rain", "p": 0.7}]
        )
        self.assertEqual(scene, {"indoor_outdoor": "outdoors", "time_of_day": "night", "weather": "rain"})

        stage = CtxTagsStage()
        ok_res = UnitResult(
            payload={
                "panels": [
                    {
                        "panel_id": "p0",
                        "general": [{"tag": "monochrome", "p": 0.92}, {"tag": "indoors", "p": 0.7}],
                        "scene": {"indoor_outdoor": "indoors", "time_of_day": "unknown", "weather": "unknown"},
                        "rating": "general",
                    }
                ],
                "characters": [],
                "tag_vocab_version": "abc123def456",
            },
            mode="model",
            quality={"raw_conf": 0.9, "conf_status": "uncalibrated"},
        )
        self.assertEqual(stage.validate(ok_res), [])

        bad_res = UnitResult(
            payload={
                "panels": [{"panel_id": "p0", "general": [{"tag": "bad", "p": 1.4}], "rating": "general"}],
                "characters": [],
            },
            mode="model",
            quality={"raw_conf": 0.9, "conf_status": "uncalibrated"},
        )
        self.assertTrue(len(stage.validate(bad_res)) > 0)

        # CinShotAngleStage leverages ctx.tags in mode="tag_mapped" when entities are absent
        cin_stage = CinShotAngleStage()
        u_cin = ExecutionUnit(
            unit_id="u-cin-tag",
            page_uid="u-cin-tag",
            inputs={
                "bun.assemble": {
                    "bundle": {"panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}], "entities": []}
                },
                "ctx.tags": {
                    "panels": [
                        {
                            "panel_id": "p0",
                            "general": [
                                {"tag": "close-up", "p": 0.82},
                                {"tag": "from_below", "p": 0.65},
                                {"tag": "dutch_angle", "p": 0.55},
                            ],
                        }
                    ]
                },
            },
        )
        cin_res = [r async for r in cin_stage.run([u_cin], {})][0]
        assert isinstance(cin_res, UnitResult)
        p0 = cin_res.payload["panels"][0]
        self.assertEqual(p0["shot_scale"], "CU")
        self.assertEqual(p0["camera_angle"], "low")
        self.assertTrue(p0["is_dutch"])
        self.assertEqual(p0["source_mode"], "tag_mapped")
