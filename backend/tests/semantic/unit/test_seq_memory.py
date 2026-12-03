"""RED->GREEN unit tests for SF-603 `seq.memory` (4-tier panel->scene->chapter->arc memory)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit


class TestSeqMemory(unittest.IsolatedAsyncioTestCase):
    async def test_hierarchical_four_tier_memory_and_flashback_tag(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner
        from backend.services.semantic.stages.seq_memory import MEMORY_TIERS, build_hierarchical_memory

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.memory")
        self.assertIsNotNone(runner)
        self.assertEqual(MEMORY_TIERS, ("panel", "scene", "chapter", "arc"))

        unit = ExecutionUnit(
            unit_id="seq-ch1",
            page_uid="pg1",
            chapter_id="ch-10",
            inputs={
                "seq.scene": {
                    "scenes": [
                        {"scene_id": "sc-1", "page_uids": ["pg1", "pg2"], "setting_tags": ["alley", "night"]},
                        {"scene_id": "sc-2", "page_uids": ["pg3", "pg4"], "setting_tags": ["shrine", "dawn"]},
                    ]
                },
                "seq.coref": {
                    "resolutions": [
                        {"page_uid": "pg1", "panel_id": "p1", "resolved_speaker": "char_kuro", "text": "Wait here."},
                        {"page_uid": "pg2", "panel_id": "p2", "resolved_speaker": "char_ren", "text": "Stay sharp."},
                        {
                            "page_uid": "pg3",
                            "panel_id": "p3",
                            "resolved_speaker": "char_kuro",
                            "text": "Ten years ago...",
                        },
                    ]
                },
                "seq.flashback": {
                    "segments": [
                        {"page_uid": "pg3", "is_flashback": True, "kind": "analepsis"},
                    ]
                },
            },
            context={
                "sequence_pages": ["pg1", "pg2", "pg3", "pg4"],
                "arc_id": "arc-kyoto",
            },
        )
        results = []
        async for res in runner.run([unit], {}):
            results.append(res)
        self.assertEqual(len(results), 1)
        payload = results[0].payload
        self.assertEqual(set(payload["tiers"].keys()), {"panel", "scene", "chapter", "arc"})
        self.assertGreaterEqual(len(payload["tiers"]["panel"]), 3)
        self.assertEqual(len(payload["tiers"]["scene"]), 2)
        self.assertEqual(len(payload["tiers"]["chapter"]), 1)
        self.assertEqual(len(payload["tiers"]["arc"]), 1)
        # Flashback must be preserved in scene & chapter summaries
        sc2 = next(s for s in payload["tiers"]["scene"] if s["scene_id"] == "sc-2")
        self.assertTrue(sc2["contains_flashback"])
        self.assertEqual(runner.validate(results[0]), [])

        direct = build_hierarchical_memory(
            sequence_pages=["pg1"],
            scenes=[],
            resolutions=[{"page_uid": "pg1", "panel_id": "p1", "resolved_speaker": "char_kuro", "text": "Ready"}],
            flashbacks=[],
            chapter_id="ch-1",
        )
        self.assertEqual(len(direct["tiers"]["chapter"]), 1)
