"""AF-07 RED -> GREEN tests for complete 07D §4 qa.vlm_consistency, policy thresholds, and chr.pose alignment."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

from backend.services.semantic.qa.policy import load_effective_qa_policy
from backend.services.semantic.qa.vlm_consistency import normalize_legacy_verdict, verify_vlm_consistency
from backend.services.semantic.stages.chr_stages import ChrPoseStage
from backend.services.semantic.stages.subprocess_stage import SubprocessStageRunner


class TestVlmConsistencyFull07D(unittest.TestCase):
    def test_producer_consumer_chr_pose_hands_free_and_threshold_gating(self) -> None:
        rt_dir = str(Path(__file__).resolve().parents[4] / "services" / "semantic-runtime")
        if rt_dir not in sys.path:
            sys.path.insert(0, rt_dir)
        from semantic_rt.stages.dwpose import compute_character_pose_entry

        pol, _ = load_effective_qa_policy()
        tau_hand = pol.consistency.tau_hand  # 0.50

        # High confidence wrists/hands WITHOUT overlap evidence -> hands_free MUST remain None!
        high_kpts = [[0.5, 0.5, 0.9]] * 133
        ent_no_ev = compute_character_pose_entry(
            idx=0,
            entity={
                "entity_id": "ent-1",
                "panel_id": "pan-1",
                "bbox": [0.1, 0.1, 0.4, 0.8],
                "face_bbox": [0.18, 0.1, 0.32, 0.25],
            },
            kpts=high_kpts,
            tau_hand=tau_hand,
        )
        self.assertGreaterEqual(ent_no_ev["c_hand_mean"], tau_hand)
        self.assertTrue(ent_no_ev["hands_visible"])
        self.assertIsNone(ent_no_ev["hands_free"])
        self.assertFalse(ent_no_ev["hand_object_overlap_evaluated"])

        # Positive evaluated empty-hands evidence -> hands_free is True
        ent_high = compute_character_pose_entry(
            idx=0,
            entity={
                "entity_id": "ent-1",
                "panel_id": "pan-1",
                "bbox": [0.1, 0.1, 0.4, 0.8],
                "face_bbox": [0.18, 0.1, 0.32, 0.25],
                "hand_object_overlap_evaluated": True,
                "holding_object_overlap": False,
            },
            kpts=high_kpts,
            tau_hand=tau_hand,
        )
        self.assertIs(ent_high["hands_free"], True)
        self.assertTrue(ent_high["hand_object_overlap_evaluated"])

        # Visible hands without overlap evidence must NOT hard-veto a weapon claim!
        out_missing_ev = verify_vlm_consistency(
            vlm_payload={
                "claims": [
                    {
                        "id": "cl-no-ev",
                        "type": "action",
                        "subject_ref": "C1",
                        "subject_id": "ent-1",
                        "predicate": "holding",
                        "object": "katana",
                        "panel_id": "pan-1",
                        "box_refs": ["C1"],
                    }
                ]
            },
            ctx_tags_payload={"top_tags": [{"tag": "standing", "score": 0.90}]},
            chr_pose_payload={"characters": [ent_no_ev]},
        )
        self.assertFalse(out_missing_ev["hard_contradiction"])
        self.assertIn("POSE_EVIDENCE_MISSING", out_missing_ev["flags"])
        self.assertIn("POSE_EVIDENCE_MISSING", out_missing_ev["verified_claims"][0]["flags"])

        # Low confidence hand keypoints (< tau_hand) -> hands_free MUST be None, no hard contradiction on pose
        low_kpts = [[0.5, 0.5, 0.85]] * 133
        for idx in range(91, 133):
            low_kpts[idx] = [0.5, 0.5, 0.20]
        ent_low = compute_character_pose_entry(
            idx=1,
            entity={
                "entity_id": "ent-2",
                "panel_id": "pan-1",
                "bbox": [0.5, 0.1, 0.9, 0.8],
                "face_bbox": [0.6, 0.1, 0.75, 0.25],
            },
            kpts=low_kpts,
            tau_hand=tau_hand,
        )
        self.assertLess(ent_low["c_hand_mean"], tau_hand)
        self.assertIsNone(ent_low["hands_free"])

        # Direct producer -> consumer wiring with chr.pose schema (`characters[]`)
        out_low = verify_vlm_consistency(
            vlm_payload={
                "claims": [
                    {
                        "id": "cl-1",
                        "type": "action",
                        "subject_ref": "C2",
                        "subject_id": "ent-2",
                        "predicate": "holding",
                        "object": "katana",
                        "panel_id": "pan-1",
                        "box_refs": ["C2"],
                    }
                ]
            },
            ctx_tags_payload={"top_tags": [{"tag": "standing", "score": 0.85}]},
            chr_pose_payload={"characters": [ent_low]},
        )
        self.assertFalse(out_low["hard_contradiction"])
        self.assertEqual(out_low["verified_claims"][0]["verdict"], "unverifiable")
        _ = ChrPoseStage, SubprocessStageRunner

    def test_chibi_flags_pose_unreliable_without_hard_veto_on_action(self) -> None:
        res = verify_vlm_consistency(
            vlm_payload={
                "claims": [
                    {
                        "id": "cl-chibi-act",
                        "type": "action",
                        "subject_ref": "C1",
                        "subject_id": "ent-1",
                        "predicate": "holding",
                        "object": "katana",
                        "panel_id": "pan-1",
                        "box_refs": ["C1"],
                    }
                ]
            },
            ctx_tags_payload={"top_tags": [{"tag": "standing", "score": 0.90}]},
            chr_pose_payload={
                "characters": [
                    {
                        "entity_id": "ent-1",
                        "c_hand_mean": 0.88,
                        "p_chibi": 0.82,
                        "hands_free": True,
                        "pose_summary": {"hands_visible": True},
                    }
                ]
            },
        )
        self.assertFalse(res["hard_contradiction"])
        self.assertIn("POSE_UNRELIABLE_CHIBI", res["flags"])
        self.assertEqual(res["verified_claims"][0]["verdict"], "unverifiable")

    def test_quote_cer_mismatch_and_count_mismatch_and_child_skip(self) -> None:
        res = verify_vlm_consistency(
            vlm_payload={
                "claims": [
                    {
                        "id": "cl-quote-bad",
                        "type": "text_quote",
                        "subject_ref": "B1",
                        "predicate": "says",
                        "object": "Completely fabricated sentence here",
                        "panel_id": "pan-1",
                        "box_refs": ["B1"],
                    },
                    {
                        "id": "cl-quote-ok",
                        "type": "text_quote",
                        "subject_ref": "B1",
                        "predicate": "says",
                        "object": "Watch out!",
                        "panel_id": "pan-1",
                        "box_refs": ["B1"],
                    },
                    {
                        "id": "cl-count-bad",
                        "type": "count",
                        "subject_ref": "P1",
                        "predicate": "character_count",
                        "object": 5,
                        "panel_id": "pan-1",
                        "box_refs": ["P1"],
                    },
                    {
                        "id": "cl-parent-bad",
                        "type": "entity",
                        "subject_ref": "C1",
                        "subject_id": "ent-1",
                        "predicate": "holding",
                        "object": "katana",
                        "panel_id": "pan-1",
                        "box_refs": ["C1"],
                    },
                    {
                        "id": "cl-child",
                        "type": "attribute",
                        "parent_id": "cl-parent-bad",
                        "subject_ref": "C1",
                        "subject_id": "ent-1",
                        "predicate": "color",
                        "object": "crimson",
                        "panel_id": "pan-1",
                        "box_refs": ["C1"],
                    },
                ]
            },
            ctx_tags_payload={"top_tags": [{"tag": "empty_hands", "score": 0.90}]},
            chr_pose_payload={
                "characters": [
                    {
                        "entity_id": "ent-1",
                        "panel_id": "pan-1",
                        "c_hand_mean": 0.90,
                        "p_chibi": 0.0,
                        "hands_free": True,
                        "hand_object_overlap_evaluated": True,
                    }
                ]
            },
            txt_ocr_payload={
                "texts": [{"text_id": "B1", "panel_id": "pan-1", "ocr_raw": "Watch out!", "normalized": "Watch out!"}]
            },
            bundle_payload={
                "panels": [{"panel_id": "pan-1", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                "entities": [{"entity_id": "ent-1", "panel_id": "pan-1", "bbox": [0.1, 0.1, 0.4, 0.8], "conf": 0.92}],
            },
        )
        by_id = {c["id"]: c for c in res["verified_claims"]}
        self.assertEqual(by_id["cl-quote-bad"]["verdict"], "contradicted")
        self.assertEqual(by_id["cl-quote-bad"]["contradiction_code"], "QUOTE_MISMATCH")
        self.assertEqual(by_id["cl-quote-ok"]["verdict"], "supported")
        self.assertEqual(by_id["cl-count-bad"]["verdict"], "contradicted")
        self.assertEqual(by_id["cl-count-bad"]["contradiction_code"], "COUNT_MISMATCH")
        self.assertEqual(by_id["cl-parent-bad"]["verdict"], "contradicted")
        self.assertIn("PARENT_CONTRADICTED", by_id["cl-child"].get("flags") or [])
        self.assertEqual(by_id["cl-child"]["verdict"], "unverifiable")
        self.assertEqual(normalize_legacy_verdict("verified"), "supported")
        self.assertEqual(normalize_legacy_verdict("unchecked_consistent"), "unverifiable")

    def test_trap_fixture_contradiction_recall_at_least_90_percent(self) -> None:
        traps = (
            [
                # 10 synthetic trapped claims spanning weapon/empty_hands, quote_mismatch, count_mismatch, expression conflict
                {
                    "claim": {
                        "id": f"trap-{i}",
                        "type": "action",
                        "subject_ref": "C1",
                        "subject_id": "e1",
                        "predicate": "holding",
                        "object": w,
                        "panel_id": "P1",
                        "box_refs": ["C1"],
                    },
                    "tags": [{"tag": "empty_hands", "score": 0.9}],
                    "pose": {
                        "characters": [
                            {
                                "entity_id": "e1",
                                "panel_id": "P1",
                                "c_hand_mean": 0.85,
                                "p_chibi": 0.0,
                                "hands_free": True,
                                "hand_object_overlap_evaluated": True,
                            }
                        ]
                    },
                    "ocr": {},
                    "bundle": {
                        "entities": [{"entity_id": "e1", "panel_id": "P1", "bbox": [0.1, 0.1, 0.5, 0.8], "conf": 0.9}]
                    },
                }
                for i, w in enumerate(["katana", "sword", "spear", "rifle"])
            ]
            + [
                {
                    "claim": {
                        "id": f"trap-q-{i}",
                        "type": "text_quote",
                        "subject_ref": "B1",
                        "predicate": "says",
                        "object": fake_q,
                        "panel_id": "P1",
                        "box_refs": ["B1"],
                    },
                    "tags": [],
                    "pose": None,
                    "ocr": {
                        "texts": [
                            {
                                "text_id": "B1",
                                "panel_id": "P1",
                                "ocr_raw": "Stop right there!",
                                "normalized": "Stop right there!",
                            }
                        ]
                    },
                    "bundle": {},
                }
                for i, fake_q in enumerate(["All clear now!", "Good morning everyone", "Open the vault door"])
            ]
            + [
                {
                    "claim": {
                        "id": f"trap-c-{i}",
                        "type": "count",
                        "subject_ref": "P1",
                        "predicate": "character_count",
                        "object": cnt,
                        "panel_id": "P1",
                        "box_refs": ["P1"],
                    },
                    "tags": [],
                    "pose": None,
                    "ocr": {},
                    "bundle": {
                        "entities": [{"entity_id": "e1", "panel_id": "P1", "bbox": [0.1, 0.1, 0.4, 0.8], "conf": 0.95}]
                    },
                }
                for i, cnt in enumerate([3, 4, 6])
            ]
        )
        detected = 0
        for row in traps:
            out = verify_vlm_consistency(
                vlm_payload={"claims": [row["claim"]]},
                ctx_tags_payload={"top_tags": row["tags"]},
                chr_pose_payload=row["pose"],
                txt_ocr_payload=row["ocr"],
                bundle_payload=row["bundle"],
            )
            if out["hard_contradiction"]:
                detected += 1
        recall = detected / len(traps)
        self.assertGreaterEqual(recall, 0.90)
        _ = Path

    def test_pose_to_consistency_key_contract_has_no_unproduced_keys(self) -> None:
        rt_dir = str(Path(__file__).resolve().parents[4] / "services" / "semantic-runtime")
        if rt_dir not in sys.path:
            sys.path.insert(0, rt_dir)
        from semantic_rt.stages.dwpose import compute_character_pose_entry

        entry = compute_character_pose_entry(
            idx=0,
            entity={"entity_id": "e0", "bbox": [0.1, 0.1, 0.5, 0.8], "face_bbox": [0.2, 0.1, 0.35, 0.22]},
            kpts=[[0.5, 0.5, 0.9]] * 133,
            tau_hand=0.50,
        )
        required_keys = {"c_hand_mean", "p_chibi", "hands_visible", "hands_free", "hand_object_overlap_evaluated"}
        self.assertTrue(required_keys.issubset(entry.keys()))
