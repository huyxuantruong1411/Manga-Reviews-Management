"""Unit, contract & @model tests for `txt.embed` (BGE-M3) and `txt.affect` (CPU rules) (`07B §2`, SF-303)."""

from __future__ import annotations

import math
import tempfile
import unittest

import pytest

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult, VectorOut


class TxtEmbedAffectTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("txt.affect")
    async def test_txt_affect_rules_valence_arousal_and_speech_acts(self) -> None:
        from backend.services.semantic.stages.txt_embed_affect import TxtAffectStage

        stage = TxtAffectStage()
        rd = await stage.readiness({})
        self.assertEqual(rd.status, "ready")
        self.assertEqual(rd.mode, "rules")

        u = ExecutionUnit(
            unit_id="u-aff-1",
            page_uid="p-aff-1",
            inputs={
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "balloon_id": "b0",
                            "normalized": "Where did he go?",
                            "role": "speech",
                            "text_validity": "valid",
                        },
                        {
                            "text_id": "t1",
                            "balloon_id": "b1",
                            "normalized": "STOP RIGHT THERE!!!",
                            "role": "speech",
                            "text_validity": "valid",
                        },
                        {
                            "text_id": "t2",
                            "balloon_id": "b2",
                            "normalized": "I wonder if she remembers...",
                            "role": "speech",
                            "text_validity": "valid",
                        },
                        {
                            "text_id": "t3",
                            "balloon_id": "b3",
                            "normalized": "Cảm ơn rất nhiều, tuyệt vời!",
                            "role": "speech",
                            "text_validity": "valid",
                        },
                    ]
                },
                "txt.bubble_type": {
                    "balloons": [
                        {"balloon_id": "b0", "bubble_class": "NORMAL", "audible": True, "volume": "normal"},
                        {"balloon_id": "b1", "bubble_class": "SHOUT", "audible": True, "volume": "high"},
                        {"balloon_id": "b2", "bubble_class": "THOUGHT", "audible": False, "volume": "silent"},
                        {"balloon_id": "b3", "bubble_class": "NORMAL", "audible": True, "volume": "normal"},
                    ]
                },
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        self.assertIsInstance(res, UnitResult)
        assert isinstance(res, UnitResult)
        self.assertEqual(res.mode, "rules")
        self.assertEqual(stage.validate(res), [])

        by_tid = {it["text_id"]: it for it in res.payload["utterances"]}
        self.assertEqual(by_tid["t0"]["speech_act"], "question")
        self.assertEqual(by_tid["t1"]["speech_act"], "exclamation")
        self.assertGreater(by_tid["t1"]["arousal"], 0.75)
        self.assertEqual(by_tid["t2"]["speech_act"], "monologue")
        self.assertGreater(by_tid["t3"]["valence"], 0.25)

    @pytest.mark.stage("txt.embed")
    async def test_txt_embed_skips_empty_strings_and_checks_readiness(self) -> None:
        from backend.services.semantic.stages.txt_embed_affect import (
            TxtEmbedStage,
            filter_non_empty_utterances,
        )

        # Empty/whitespace strings MUST be skipped so 0-vectors are never emitted
        filtered = filter_non_empty_utterances(
            [
                {"text_id": "t0", "normalized": "   \n\t "},
                {"text_id": "t1", "normalized": ""},
                {"text_id": "t2", "normalized": "Hello manga world!", "text_validity": "valid"},
                {"text_id": "t3", "normalized": "HAA... HAA...", "text_validity": "valid_sfx"},
                {"text_id": "t4", "normalized": "XZQJKW PQLM", "text_validity": "low_plausibility"},
            ]
        )
        self.assertEqual([x["text_id"] for x in filtered], ["t2", "t3"])

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_models_dir=tmp)
            )
            stage = TxtEmbedStage()
            self.assertEqual(stage.readiness_sync(sem).status, "unavailable")

        # Validate contract checks L2 norm & top-64 sparse limit
        stage = TxtEmbedStage()
        vec = [1.0 / math.sqrt(1024)] * 1024
        ok_res = UnitResult(
            payload={"utterances": [{"text_id": "t2", "slot": "utterance:0", "sparse_top64": {"hello": 0.5}}]},
            mode="fake",
            quality={"raw_conf": 1.0, "conf_status": "uncalibrated"},
            vectors=[VectorOut(slot="utterance:0", data=vec, dim=1024, normalized=True)],
        )
        self.assertEqual(stage.validate(ok_res), [])

        bad_sparse = UnitResult(
            payload={
                "utterances": [
                    {"text_id": "t2", "slot": "utterance:0", "sparse_top64": {f"k{i}": 0.1 for i in range(70)}}
                ]
            },
            mode="fake",
            quality={"raw_conf": 1.0, "conf_status": "uncalibrated"},
            vectors=[VectorOut(slot="utterance:0", data=vec, dim=1024, normalized=True)],
        )
        self.assertTrue(len(stage.validate(bad_sparse)) > 0)

    @pytest.mark.model
    @pytest.mark.stage("txt.embed")
    async def test_txt_embed_real_bge_m3(self) -> None:
        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
        from backend.services.semantic.stages.txt_embed_affect import TxtEmbedStage

        if "bge_m3" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: bge_m3")

        stage = TxtEmbedStage()
        unit = ExecutionUnit(
            unit_id="u-embed-real",
            page_uid="p-embed-real",
            inputs={
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t0", "normalized": "剣を抜いて戦う"},
                        {"text_id": "t1", "normalized": "Stand your ground!"},
                    ]
                }
            },
        )
        res = [r async for r in stage.run([unit], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(res.mode, "model")
        self.assertEqual(stage.validate(res), [])
        self.assertGreaterEqual(len(res.vectors), 1)
        vec0 = res.vectors[0]
        self.assertEqual(vec0.dim, 1024)
        self.assertTrue(all(math.isfinite(x) for x in vec0.data))
        self.assertAlmostEqual(math.sqrt(sum(x * x for x in vec0.data)), 1.0, delta=0.02)
