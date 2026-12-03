"""RED->GREEN unit tests for SF-502 `seq.scene` (DP segmentation with L_min=2)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit


class TestSeqScene(unittest.IsolatedAsyncioTestCase):
    async def test_dp_scene_segmentation_lmin_2_detects_shift_and_partitions_cleanly(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.scene")
        self.assertIsNotNone(runner)

        seq_pages = [{"page_uid": f"p{i}"} for i in range(1, 7)]
        ctx_tags = {
            "p1": {"top_tags": [{"tag": "indoors", "score": 0.9}, {"tag": "corridor", "score": 0.9}]},
            "p2": {"top_tags": [{"tag": "indoors", "score": 0.9}, {"tag": "corridor", "score": 0.88}]},
            "p3": {"top_tags": [{"tag": "indoors", "score": 0.92}, {"tag": "lantern", "score": 0.85}]},
            "p4": {"top_tags": [{"tag": "outdoors", "score": 0.95}, {"tag": "forest", "score": 0.91}]},
            "p5": {"top_tags": [{"tag": "outdoors", "score": 0.94}, {"tag": "forest", "score": 0.90}]},
            "p6": {"top_tags": [{"tag": "outdoors", "score": 0.92}, {"tag": "tree", "score": 0.89}]},
        }
        reid_payload = {
            "clusters": [
                {"cluster_id": "char_1", "page_uids": ["p1", "p2", "p3"]},
                {"cluster_id": "char_2", "page_uids": ["p4", "p5", "p6"]},
            ]
        }
        ocr_map = {f"p{i}": {"lines": [{"text": f"Scene text {i}"}]} for i in range(1, 7)}

        unit = ExecutionUnit(
            unit_id="chap-scene-1",
            chapter_id="chap-scene-1",
            inputs={"ctx.tags": ctx_tags, "seq.reid": reid_payload, "txt.ocr": ocr_map},
            context={"sequence_pages": seq_pages},
        )
        res = None
        async for item in runner.run([unit], {"config": {"split_penalty": 0.45, "min_scene_len": 2}}):
            res = item
        self.assertIsNotNone(res)
        self.assertEqual(res.mode, "dp_heuristic")
        scenes = res.payload["scenes"]
        self.assertEqual(len(scenes), 2)
        self.assertEqual(scenes[0]["page_uids"], ["p1", "p2", "p3"])
        self.assertEqual(scenes[1]["page_uids"], ["p4", "p5", "p6"])
        for sc in scenes:
            self.assertGreaterEqual(len(sc["page_uids"]), 2)
