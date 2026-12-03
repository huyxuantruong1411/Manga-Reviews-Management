"""RED->GREEN unit tests for SF-504 `seq.coref` (`W=2` sliding window zero-anaphora coref)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit


class TestSeqCoref(unittest.IsolatedAsyncioTestCase):
    async def test_sliding_window_coref_resolves_omitted_subjects_and_pronouns(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.coref")
        self.assertIsNotNone(runner)

        unit = ExecutionUnit(
            unit_id="chap-coref-1",
            chapter_id="chap-coref-1",
            inputs={
                "seq.reid": {
                    "clusters": [
                        {"cluster_id": "char_1", "members": ["e1", "e3"], "page_uids": ["p1", "p2"]},
                        {"cluster_id": "char_2", "members": ["e2"], "page_uids": ["p1"]},
                    ],
                    "entity_to_cluster": {"e1": "char_1", "e3": "char_1", "e2": "char_2"},
                },
                "vlm.page": {
                    "p1": {
                        "claims": [
                            {"claim_id": "c1", "subject_id": "e1", "predicate": "holding", "object": "lantern"},
                        ],
                        "speaker_links": [
                            {"bubble_id": "b1", "speaker_entity_id": "e1", "addressee_id": "e2", "confidence": 0.9},
                        ],
                    },
                    "p2": {
                        "claims": [
                            {
                                "claim_id": "c2",
                                "subject_id": "UNKNOWN",
                                "predicate": "running",
                                "object": "exit",
                                "evidence_quote": "Run!",
                            },
                        ],
                        "speaker_links": [
                            {
                                "bubble_id": "b2",
                                "speaker_entity_id": "UNKNOWN",
                                "addressee_id": "PAGE",
                                "confidence": 0.6,
                            },
                        ],
                    },
                },
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}]},
        )

        res = None
        async for item in runner.run([unit], {"config": {"window": 2}}):
            res = item
        self.assertIsNotNone(res)
        self.assertEqual(res.mode, "vlm_assisted")
        self.assertGreaterEqual(res.payload["resolved_count"], 2)
        resolved = {m["ref_id"]: m["resolved_cluster_id"] for m in res.payload["resolutions"]}
        self.assertEqual(resolved["c2"], "char_1")
        self.assertEqual(resolved["b2"], "char_1")
