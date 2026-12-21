"""RED->GREEN unit tests for SF-601 `cin.transition` (McCloud 6-class panel transitions)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit, UnitResult


class TestCinTransition(unittest.IsolatedAsyncioTestCase):
    async def test_mccloud_six_classes_and_stage_runner(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner
        from backend.services.semantic.stages.cin_transition import MCCLOUD_CLASSES, classify_panel_transition

        ensure_builtin_stages_registered()
        runner = get_stage_runner("cin.transition")
        self.assertIsNotNone(runner)
        self.assertEqual(len(MCCLOUD_CLASSES), 6)

        # 1. moment_to_moment: near-identical frames, same entity, tiny change
        r1 = classify_panel_transition(
            prev_panel={"panel_id": "p1", "entity_ids": ["c1"], "siglip_sim_next": 0.96, "text_count": 0},
            curr_panel={"panel_id": "p2", "entity_ids": ["c1"], "text_count": 0},
        )
        self.assertEqual(r1["transition_type"], "moment_to_moment")

        # 2. action_to_action: same entity performing dynamic motion / action lines
        r2 = classify_panel_transition(
            prev_panel={"panel_id": "p1", "entity_ids": ["c1"], "siglip_sim_next": 0.72, "pose_delta": 0.55},
            curr_panel={"panel_id": "p2", "entity_ids": ["c1"], "action_score": 0.7},
        )
        self.assertEqual(r2["transition_type"], "action_to_action")

        # 3. subject_to_subject: distinct entities in same scene
        r3 = classify_panel_transition(
            prev_panel={"panel_id": "p1", "entity_ids": ["c1"], "siglip_sim_next": 0.52},
            curr_panel={"panel_id": "p2", "entity_ids": ["c2"]},
        )
        self.assertEqual(r3["transition_type"], "subject_to_subject")

        # 4. scene_to_scene: explicit scene break / setting shift
        r4 = classify_panel_transition(
            prev_panel={"panel_id": "p1", "entity_ids": ["c1"], "siglip_sim_next": 0.25, "scene_id": "s1"},
            curr_panel={"panel_id": "p2", "entity_ids": ["c2"], "scene_id": "s2"},
        )
        self.assertEqual(r4["transition_type"], "scene_to_scene")

        # 5. aspect_to_aspect: environment/mood details (no dialogue, no character continuity)
        r5 = classify_panel_transition(
            prev_panel={"panel_id": "p1", "entity_ids": [], "siglip_sim_next": 0.58, "text_count": 0},
            curr_panel={"panel_id": "p2", "entity_ids": [], "text_count": 0},
        )
        self.assertEqual(r5["transition_type"], "aspect_to_aspect")

        # 6. non_sequitur: abrupt unrelated jump (<0.15 sim, no scene id continuity, disjoint non-empty signals)
        r6 = classify_panel_transition(
            prev_panel={"panel_id": "p1", "entity_ids": ["c1"], "siglip_sim_next": 0.08, "non_sequitur_cue": True},
            curr_panel={"panel_id": "p2", "entity_ids": ["c9"], "non_sequitur_cue": True},
        )
        self.assertEqual(r6["transition_type"], "non_sequitur")

        # Full ExecutionUnit run over a 3-panel page
        unit = ExecutionUnit(
            unit_id="pg-tr-1",
            page_uid="pg-tr-1",
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "panels": [
                            {"panel_id": "p1", "bbox": [0.05, 0.05, 0.95, 0.30], "reading_order": 0},
                            {"panel_id": "p2", "bbox": [0.05, 0.35, 0.95, 0.65], "reading_order": 1},
                            {"panel_id": "p3", "bbox": [0.05, 0.70, 0.95, 0.95], "reading_order": 2},
                        ],
                        "entities": [
                            {"entity_id": "e1", "panel_id": "p1", "bbox": [0.2, 0.1, 0.4, 0.25]},
                            {"entity_id": "e1", "panel_id": "p2", "bbox": [0.2, 0.4, 0.4, 0.6]},
                            {"entity_id": "e2", "panel_id": "p3", "bbox": [0.5, 0.75, 0.7, 0.9]},
                        ],
                        "text_regions": [
                            {"region_id": "t1", "panel_id": "p2", "text": "Look out!"},
                        ],
                    }
                },
                "vis.siglip2": {
                    "panels": [
                        {"panel_id": "p1", "embedding": [1.0, 0.0, 0.0]},
                        {"panel_id": "p2", "embedding": [0.75, 0.66, 0.0]},
                        {"panel_id": "p3", "embedding": [0.40, 0.91, 0.0]},
                    ]
                },
                "chr.pose": {
                    "characters": [
                        {"entity_id": "e1", "panel_id": "p1", "keypoints": [[0.2, 0.1, 0.9]]},
                        {"entity_id": "e1", "panel_id": "p2", "keypoints": [[0.6, 0.5, 0.9]]},
                    ]
                },
            },
        )
        results = []
        async for res in runner.run([unit], {}):
            results.append(res)
        self.assertEqual(len(results), 1)
        payload = results[0].payload
        self.assertEqual(len(payload["transitions"]), 2)
        for tr in payload["transitions"]:
            self.assertIn(tr["transition_type"], MCCLOUD_CLASSES)
        self.assertEqual(runner.validate(results[0]), [])

    async def test_cin_transition_loads_siglip2_vectors_from_vector_store_and_reads_text_elements(self) -> None:
        from backend.services.semantic.stages.cin_transition import CinTransitionStage
        from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow

        vstore = InMemoryVectorStore()
        await vstore.upsert(
            "sf_vec__vis_siglip2__v1",
            [
                VectorRow(
                    vector_id="vid-sig-0",
                    subject_type="page",
                    page_uid="pg-tr-vs",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="panel:0",
                    idempotency_key="ik0",
                    vector=[1.0, 0.0, 0.0],
                ),
                VectorRow(
                    vector_id="vid-sig-1",
                    subject_type="page",
                    page_uid="pg-tr-vs",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="panel:1",
                    idempotency_key="ik1",
                    vector=[0.25, 0.9682458, 0.0],
                ),
            ],
        )

        unit = ExecutionUnit(
            unit_id="pg-tr-vs",
            page_uid="pg-tr-vs",
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "panels": [
                            {"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.45], "reading_order": 0},
                            {"panel_id": "p1", "bbox": [0.05, 0.55, 0.95, 0.95], "reading_order": 1},
                        ],
                        "entities": [],
                        "text_elements": [
                            {"text_id": "t0", "panel_id": "p0", "normalized": "Hey!"},
                        ],
                    }
                },
                "vis.siglip2": {
                    "panels": [
                        {"panel_id": "p0", "slot": "panel:0", "dim": 3},
                        {"panel_id": "p1", "slot": "panel:1", "dim": 3},
                    ],
                    "_vector_refs": [
                        {"table": "sf_vec__vis_siglip2__v1", "vector_id": "vid-sig-0", "slot": "panel:0"},
                        {"table": "sf_vec__vis_siglip2__v1", "vector_id": "vid-sig-1", "slot": "panel:1"},
                    ],
                },
            },
        )
        res = [r async for r in CinTransitionStage().run([unit], {"vector_store": vstore})][0]
        assert isinstance(res, UnitResult)
        tr = res.payload["transitions"][0]
        self.assertAlmostEqual(tr["siglip_similarity"], 0.25, places=3)
        # Because text_elements has 1 item on p0, it must NOT fall into aspect_to_aspect!
        self.assertEqual(tr["transition_type"], "scene_to_scene")
