"""RED->GREEN unit tests for SF-602 `qa.grounding` (crop SigLIP visual sensitivity ablation)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit


class TestQaGrounding(unittest.IsolatedAsyncioTestCase):
    async def test_grounding_detects_visual_sensitivity_drop_and_low_sensitivity(self) -> None:
        from backend.services.semantic.qa.grounding import evaluate_claim_grounding
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("qa.grounding")
        self.assertIsNotNone(runner)

        # Grounded claim: real crop matches claim well while black ablation drops score > 0.25
        def grounded_scorer(crop_kind: str, claim_text: str) -> float:
            _ = claim_text
            return 0.84 if crop_kind == "original" else 0.18

        good = evaluate_claim_grounding(
            claim={"claim_id": "c1", "text": "character holds glowing sword", "subject_ref": "P1"},
            score_fn=lambda is_black: grounded_scorer("black" if is_black else "original", "sword"),
        )
        self.assertTrue(good["grounded"])
        self.assertGreater(good["sensitivity_delta"], 0.25)

        # Ungrounded hallucination: black ablation keeps same score -> LOW_VISUAL_SENSITIVITY
        bad = evaluate_claim_grounding(
            claim={"claim_id": "c2", "text": "background has invisible castle", "subject_ref": "P1"},
            score_fn=lambda is_black: 0.72 if is_black else 0.75,
        )
        self.assertFalse(bad["grounded"])
        self.assertEqual(bad["flag"], "LOW_VISUAL_SENSITIVITY")

        # Stage ExecutionUnit test with injected embedding scorer / similarity inputs
        unit = ExecutionUnit(
            unit_id="pg-gr-1",
            page_uid="pg-gr-1",
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "panels": [{"panel_id": "P1", "bbox": [0.1, 0.1, 0.9, 0.9]}],
                        "entities": [{"entity_id": "C1", "panel_id": "P1", "bbox": [0.2, 0.2, 0.6, 0.8]}],
                    }
                },
                "vlm.page": {
                    "claims": [
                        {
                            "claim_id": "clm-1",
                            "text": "warrior swings katana",
                            "subject_ref": "P1",
                            "grounding_score": 0.82,
                            "black_ablation_score": 0.20,
                        },
                        {
                            "claim_id": "clm-2",
                            "text": "phantom clock on blank wall",
                            "subject_ref": "P1",
                            "grounding_score": 0.74,
                            "black_ablation_score": 0.70,
                        },
                    ]
                },
                "vis.siglip2": {
                    "panels": [{"panel_id": "P1", "embedding": [0.8, 0.6, 0.0]}],
                },
            },
        )
        out = []
        async for res in runner.run([unit], {}):
            out.append(res)
        self.assertEqual(len(out), 1)
        payload = out[0].payload
        self.assertEqual(payload["grounded_count"], 1)
        self.assertEqual(payload["flagged_count"], 1)
        self.assertEqual(payload["checks"][0]["grounded"], True)
        self.assertEqual(payload["checks"][1]["flag"], "LOW_VISUAL_SENSITIVITY")
        self.assertEqual(runner.validate(out[0]), [])
