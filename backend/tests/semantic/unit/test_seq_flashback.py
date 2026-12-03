"""RED->GREEN unit tests for SF-505 `seq.flashback` (analepsis / dream scene detection)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit


class TestSeqFlashback(unittest.IsolatedAsyncioTestCase):
    async def test_detects_flashback_segment_from_dark_gutter_shift_and_cue(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.flashback")
        self.assertIsNotNone(runner)

        unit = ExecutionUnit(
            unit_id="chap-fb-1",
            chapter_id="chap-fb-1",
            inputs={
                "seq.scene": {
                    "scenes": [
                        {"scene_id": "sc-1", "page_uids": ["p1", "p2"], "character_clusters": ["char_1"]},
                        {"scene_id": "sc-2", "page_uids": ["p3", "p4"], "character_clusters": ["char_1"]},
                    ]
                },
                "seq.reid": {"clusters": [{"cluster_id": "char_1", "page_uids": ["p1", "p2", "p3", "p4"]}]},
                "vis.tone_motion": {
                    "p1": {"gutter_darkness": 0.05, "dark_ink_ratio": 0.12},
                    "p2": {"gutter_darkness": 0.06, "dark_ink_ratio": 0.14},
                    "p3": {"gutter_darkness": 0.88, "dark_ink_ratio": 0.42},
                    "p4": {"gutter_darkness": 0.85, "dark_ink_ratio": 0.40},
                },
                "txt.ocr": {
                    "p1": {"lines": [{"text": "Let's go forward."}]},
                    "p2": {"lines": [{"text": "Right behind you."}]},
                    "p3": {"lines": [{"text": "Ten years ago, back when it rained..."}]},
                    "p4": {"lines": [{"text": "I remember that day."}]},
                },
            },
            context={"sequence_pages": [{"page_uid": f"p{i}"} for i in range(1, 5)]},
        )

        res = None
        async for item in runner.run([unit], {}):
            res = item
        self.assertIsNotNone(res)
        self.assertEqual(res.mode, "heuristic")
        fbs = res.payload["flashback_scenes"]
        self.assertEqual(len(fbs), 1)
        self.assertEqual(fbs[0]["scene_id"], "sc-2")
        self.assertIn("p3", fbs[0]["page_uids"])
