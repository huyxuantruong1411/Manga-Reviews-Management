"""Unit & contract tests for V3 adapter and `cur.t2_layout` (SF-103)."""

from __future__ import annotations

import hashlib
import unittest

from backend.services.semantic.stages.base import ExecutionUnit, UnitResult, validate_unit_result
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB
from backend.tests.fixtures.semantic.synthetic_pages import make_page


class Tier2LayoutTests(unittest.IsolatedAsyncioTestCase):
    async def test_find_existing_v3_rejects_legacy_non_sha_page_hash(self) -> None:
        from backend.services.semantic.bundle.v3_adapter import find_existing_v3

        db = InMemoryAsyncDB()
        sha = "a" * 64
        await db.vision_page_analyses.insert_many(
            [
                # Legacy bug from panel_scanner_service: stored object_key in page_hash
                {
                    "_id": "legacy-1",
                    "page_hash": "pages/m1/c1/001.png",
                    "analysis_version": 3,
                    "frames": [],
                },
                # Non-V3 version
                {
                    "_id": "v2-doc",
                    "page_hash": sha,
                    "analysis_version": 2,
                    "frames": [],
                },
                # Valid V3 with verified SHA-256
                {
                    "_id": "valid-v3",
                    "page_hash": sha,
                    "analysis_version": 3,
                    "frames": [{"id": "f0", "bbox": [0.1, 0.1, 0.9, 0.9]}],
                },
            ]
        )

        self.assertIsNone(await find_existing_v3(db, "pages/m1/c1/001.png"))
        hit = await find_existing_v3(db, sha)
        self.assertIsNotNone(hit)
        self.assertEqual(hit["_id"], "valid-v3")

    async def test_story_5panel_page_1_and_splash_and_tl_note_and_credit_page(self) -> None:
        from backend.services.semantic.curation.tier2_layout import compute_tier2_layout

        # story_5panel EVEN when page_number == 1 (must NOT trigger cover 1-frame shortcut!)
        _, story_bytes, _ = make_page("story_5panel", seed=42)
        res_story = await compute_tier2_layout(story_bytes, page_number=1, reading_direction="rtl")
        self.assertEqual(res_story["panel_count"], 5)
        self.assertGreaterEqual(res_story["bubble_count"], 4)
        self.assertGreaterEqual(res_story["bubbles_in_panel_ratio"], 0.8)
        self.assertEqual(res_story["layout_mode"], "heuristic")
        self.assertIn("regions", res_story)
        self.assertEqual(len(res_story["regions"]["frames"]), 5)
        for frame in res_story["regions"]["frames"]:
            x1, y1, x2, y2 = frame["bbox"]
            self.assertTrue(0.0 <= x1 < x2 <= 1.0)
            self.assertTrue(0.0 <= y1 < y2 <= 1.0)

        # story_splash has 1 large framed panel -> bubbles_in_panel_ratio must be None (RD-01 #4)
        _, splash_bytes, _ = make_page("story_splash", seed=42)
        res_splash = await compute_tier2_layout(splash_bytes, page_number=8)
        self.assertEqual(res_splash["panel_count"], 1)
        self.assertGreaterEqual(res_splash["panel_area_ratio"], 0.8)
        self.assertIsNone(res_splash["bubbles_in_panel_ratio"])

        # credit_page & tl_note_page have NO comic panels (panel_count == 0) and NO speech bubbles
        _, credit_bytes, _ = make_page("credit_page", seed=42)
        res_credit = await compute_tier2_layout(credit_bytes, page_number=20)
        self.assertEqual(res_credit["panel_count"], 0)
        self.assertEqual(res_credit["bubble_count"], 0)

        _, note_bytes, _ = make_page("tl_note_page", seed=42)
        res_note = await compute_tier2_layout(note_bytes, page_number=2)
        self.assertEqual(res_note["panel_count"], 0)
        self.assertEqual(res_note["bubble_count"], 0)

        # fanart_like (isolated centered oval, unframed) -> panel_count == 0; spread -> panel_count == 4
        _, fanart_bytes, _ = make_page("fanart_like", seed=42)
        res_fanart = await compute_tier2_layout(fanart_bytes, page_number=19)
        self.assertEqual(res_fanart["panel_count"], 0)

        _, spread_bytes, _ = make_page("spread", seed=42)
        res_spread = await compute_tier2_layout(spread_bytes, page_number=6)
        self.assertEqual(res_spread["panel_count"], 4)

    async def test_stage_runner_and_capabilities_honest_degraded_mode(self) -> None:
        from backend.config import Settings
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.registry.capabilities import evaluate_stage_readiness
        from backend.services.semantic.stages.base import get_stage_runner

        runner = get_stage_runner("cur.t2_layout")
        self.assertIsNotNone(runner)
        _, raw, _ = make_page("story_5panel", seed=7)
        sha = hashlib.sha256(raw).hexdigest()
        unit = ExecutionUnit(
            unit_id="u-layout-1",
            page_uid="p-1",
            content_sha256=sha,
            image_bytes=raw,
            inputs={"page_number": 3},
            context={"reading_direction": "rtl"},
        )
        outs = [item async for item in runner.run([unit], {})]
        self.assertEqual(len(outs), 1)
        res = outs[0]
        self.assertIsInstance(res, UnitResult)
        self.assertEqual(res.mode, "heuristic")
        self.assertEqual(validate_unit_result(res), [])
        self.assertEqual(runner.validate(res), [])

        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="cpu")
        )
        r_missing = evaluate_stage_readiness("cur.t2_layout", sem, model_records={})
        self.assertEqual(r_missing.status, "degraded")
        self.assertEqual(r_missing.mode, "heuristic")

    async def test_cur_t2_layout_prefers_yolo_onnx_when_available(self) -> None:
        from unittest.mock import patch

        from backend.services.semantic.curation.tier2_layout import compute_tier2_layout

        _, story_bytes, _ = make_page("story_5panel", seed=11)
        fake_yolo = {
            "frames": [
                {"id": "f0", "kind": "frame", "bbox": [0.05, 0.05, 0.48, 0.48], "polygon": None, "confidence": 0.94},
                {"id": "f1", "kind": "frame", "bbox": [0.52, 0.05, 0.95, 0.48], "polygon": None, "confidence": 0.93},
                {"id": "f2", "kind": "frame", "bbox": [0.05, 0.52, 0.95, 0.95], "polygon": None, "confidence": 0.92},
            ],
            "texts": [
                {"id": "t0", "kind": "text", "bbox": [0.12, 0.12, 0.35, 0.28], "polygon": None, "confidence": 0.90},
            ],
            "faces": [{"entity_id": "face_0", "kind": "face", "bbox": [0.6, 0.1, 0.8, 0.3], "conf": 0.88}],
            "bodies": [],
        }
        with patch(
            "backend.services.semantic.curation.tier2_layout.detect_manga109_yolo_onnx_sync",
            return_value=fake_yolo,
        ):
            res = await compute_tier2_layout(story_bytes, page_number=2)
        self.assertEqual(res["layout_mode"], "model")
        self.assertEqual(res["layout_backend"], "manga109_yolo")
        self.assertEqual(res["panel_count"], 3)
        self.assertEqual(res["character_count"], 1)
        self.assertLessEqual(res["bubble_count"], 3)
