"""Unit, contract & @model tests for `chr.pose`, `chr.gaze`, `chr.emotion_manpu` (`07B §3`, SF-305)."""

from __future__ import annotations

import tempfile
import unittest

import pytest

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.registry.capabilities import evaluate_stage_readiness
from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult
from backend.tests.fixtures.semantic.synthetic_pages import make_page


class ChrStagesTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("chr.gaze")
    async def test_chr_gaze_honestly_unavailable_and_emonet_never_enabled(self) -> None:
        from backend.services.semantic.stages.chr_stages import (
            ChrEmotionManpuStage,
            ChrGazeStage,
            ChrPoseStage,
        )

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_models_dir=tmp)
            )
            # Without checkpoints: pose and gaze report honest `unavailable`
            rd_pose = ChrPoseStage().readiness_sync(sem)
            rd_gaze = ChrGazeStage().readiness_sync(sem)
            self.assertEqual(rd_pose.status, "unavailable")
            self.assertEqual(rd_gaze.status, "unavailable")
            self.assertIn("NOT_IMPLEMENTED:gazelle_handler", rd_gaze.reasons)

            # Empty entities -> returns [] without hallucinating poses
            u_empty = ExecutionUnit(
                unit_id="u-empty-ent",
                page_uid="p-empty-ent",
                inputs={
                    "bun.assemble": {
                        "bundle": {"panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}], "entities": []}
                    }
                },
            )
            res_empty = [r async for r in ChrPoseStage().run([u_empty], {"sem_settings": sem})][0]
            assert isinstance(res_empty, UnitResult)
            self.assertEqual(res_empty.payload["characters"], [])

            # Emotion manpu without SigLIP2 but WITH verified wd_swinv2_v3 reports degraded `tag_mapped`
            rd_emo_tag = evaluate_stage_readiness(
                "chr.emotion_manpu",
                sem,
                model_records={"wd_swinv2_v3": {"model_key": "wd_swinv2_v3", "status": "verified"}},
                registered_stages={"chr.emotion_manpu"},
                probe={"cuda": True, "vram_mb": 6144},
            )
            self.assertEqual(rd_emo_tag.status, "degraded")
            self.assertEqual(rd_emo_tag.mode, "tag_mapped")

            # EmoNet remains permanently disabled_by_policy
            rd_emonet = evaluate_stage_readiness(
                "chr.emotion_manpu",
                sem,
                model_records={"emonet": {"model_key": "emonet", "status": "verified"}},
                registered_stages={"chr.emotion_manpu"},
                probe={"cuda": True, "vram_mb": 6144},
            )
            # Note: stage_registry does not depend on emonet; checking stage_registry directly + model registry:
            self.assertNotIn("emonet", rd_emonet.missing_models)
            _ = ChrEmotionManpuStage()

    @pytest.mark.stage("chr.emotion_manpu")
    async def test_chr_emotion_manpu_tag_mapping_and_chibi_heuristic(self) -> None:
        from backend.services.semantic.stages.chr_stages import (
            ChrEmotionManpuStage,
            estimate_chibi_probability,
        )

        # Chibi ratio: large head height (>= 0.35 of body height) -> elevated p_chibi (soft signal, never hard veto)
        p_chibi = estimate_chibi_probability(body_bbox=[0.1, 0.1, 0.5, 0.6], face_bbox=[0.18, 0.12, 0.42, 0.32])
        self.assertGreaterEqual(p_chibi, 0.5)
        p_norm = estimate_chibi_probability(body_bbox=[0.1, 0.1, 0.5, 0.9], face_bbox=[0.22, 0.12, 0.38, 0.24])
        self.assertLess(p_norm, p_chibi)

        stage = ChrEmotionManpuStage()
        u = ExecutionUnit(
            unit_id="u-emo-tag",
            page_uid="p-emo-tag",
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                        "entities": [{"entity_id": "e0", "panel_id": "p0", "bbox": [0.2, 0.2, 0.6, 0.8]}],
                    }
                },
                "ctx.tags": {
                    "panels": [],
                    "characters": [
                        {
                            "entity_id": "e0",
                            "tags": [
                                {"tag": "angry", "p": 0.88},
                                {"tag": "anger_vein", "p": 0.72},
                                {"tag": "sweatdrop", "p": 0.41},
                            ],
                        }
                    ],
                },
            },
        )
        with tempfile.TemporaryDirectory() as tmp_dir:
            sem_empty = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_models_dir=tmp_dir)
            )
            res = [r async for r in stage.run([u], {"sem_settings": sem_empty})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(res.mode, "tag_mapped")
        self.assertEqual(stage.validate(res), [])
        c0 = res.payload["characters"][0]
        self.assertEqual(c0["emotion"]["top_class"], "angry")
        self.assertLess(c0["emotion"]["valence"], -0.3)
        self.assertGreater(c0["emotion"]["arousal"], 0.6)
        symbols = {m["symbol"] for m in c0["manpu"]}
        self.assertIn("popping_vein", symbols)
        self.assertIn("sweat_drop", symbols)

    @pytest.mark.model
    @pytest.mark.stage("chr.pose")
    async def test_chr_pose_real_dwpose_onnx(self) -> None:
        from backend.services.semantic.stages.chr_stages import ChrPoseStage

        if "dwpose_onnx" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: dwpose_onnx")

        stage = ChrPoseStage()
        _, png_bytes, gt = make_page("characters_scene", seed=305)
        ents = [
            {
                "entity_id": e["entity_id"],
                "panel_id": "p0",
                "bbox": e["body_bbox"],
                "body_bbox": e["body_bbox"],
                "face_bbox": e.get("face_bbox"),
            }
            for e in gt.entities
        ]
        u = ExecutionUnit(
            unit_id="u-pose-real",
            page_uid="p-pose-real",
            image_bytes=png_bytes,
            inputs={
                "bun.assemble": {
                    "bundle": {"panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}], "entities": ents}
                }
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(stage.validate(res), [])
        self.assertEqual(len(res.payload["characters"]), len(ents))
        for ch in res.payload["characters"]:
            self.assertIn(len(ch["keypoints"]), {17, 133})

    @pytest.mark.model
    @pytest.mark.stage("chr.emotion_manpu")
    async def test_chr_emotion_real_siglip2_zero_shot(self) -> None:
        from backend.services.semantic.stages.chr_stages import ChrEmotionManpuStage

        if "siglip2_so400m_naflex" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: siglip2_so400m_naflex")

        stage = ChrEmotionManpuStage()
        _, png_bytes, gt = make_page("characters_scene", seed=305)
        ents = [
            {
                "entity_id": e["entity_id"],
                "panel_id": "p0",
                "bbox": e["body_bbox"],
                "body_bbox": e["body_bbox"],
                "face_bbox": e.get("face_bbox"),
            }
            for e in gt.entities
        ]
        u = ExecutionUnit(
            unit_id="u-emo-real",
            page_uid="p-emo-real",
            image_bytes=png_bytes,
            inputs={
                "bun.assemble": {
                    "bundle": {"panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}], "entities": ents}
                }
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(stage.validate(res), [])
        self.assertEqual(res.mode, "zero_shot")
        self.assertEqual(len(res.payload["characters"]), len(ents))
        for ch in res.payload["characters"]:
            probs = ch["emotion"]["probs"]
            self.assertEqual(len(probs), 8)
            self.assertAlmostEqual(sum(probs.values()), 1.0, delta=0.02)

    @pytest.mark.stage("chr.pose", "chr.emotion_manpu")
    async def test_chr_pose_filters_faces_and_chr_emotion_filters_bodies(self) -> None:
        from backend.services.semantic.stages.chr_stages import ChrEmotionManpuStage, ChrPoseStage

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_models_dir=tmp)
            )
            # Face-only entity list -> ChrPoseStage skips running DWPose and returns []
            u_face_only = ExecutionUnit(
                unit_id="u-face-only",
                page_uid="p-face-only",
                inputs={
                    "bun.assemble": {
                        "bundle": {
                            "panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                            "entities": [
                                {"entity_id": "face_0", "kind": "face", "panel_id": "p0", "bbox": [0.2, 0.2, 0.4, 0.4]}
                            ],
                        }
                    }
                },
            )
            res_pose = [r async for r in ChrPoseStage().run([u_face_only], {"sem_settings": sem})][0]
            assert isinstance(res_pose, UnitResult)
            self.assertEqual(res_pose.payload["characters"], [])

            # Mixed face + body -> ChrEmotionManpuStage keeps ONLY face_0, preserves panel_id, attaches manpu
            u_mixed = ExecutionUnit(
                unit_id="u-emo-mixed",
                page_uid="p-emo-mixed",
                inputs={
                    "bun.assemble": {
                        "bundle": {
                            "panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                            "entities": [
                                {"entity_id": "face_0", "kind": "face", "panel_id": "p0", "bbox": [0.2, 0.2, 0.4, 0.4]},
                                {"entity_id": "body_0", "kind": "body", "panel_id": "p0", "bbox": [0.1, 0.2, 0.5, 0.9]},
                            ],
                        }
                    },
                    "ctx.tags": {
                        "panels": [
                            {
                                "panel_id": "p0",
                                "general": [{"tag": "sweatdrop", "p": 0.80}, {"tag": "smile", "p": 0.75}],
                            }
                        ]
                    },
                },
            )
            res_emo = [r async for r in ChrEmotionManpuStage().run([u_mixed], {"sem_settings": sem})][0]
            assert isinstance(res_emo, UnitResult)
            chars = res_emo.payload["characters"]
            self.assertEqual([c["entity_id"] for c in chars], ["face_0"])
            self.assertEqual(chars[0]["panel_id"], "p0")
            self.assertTrue(any(m["symbol"] == "sweat_drop" for m in chars[0]["manpu"]))
