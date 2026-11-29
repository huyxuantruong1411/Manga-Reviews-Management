"""Unit & integration tests for curation thresholds, local overrides & what_if (SF-102)."""

from __future__ import annotations

import copy
import tempfile
import unittest
from pathlib import Path

from pydantic import ValidationError

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class ThresholdsTests(unittest.IsolatedAsyncioTestCase):
    def test_load_default_and_domain_validation(self) -> None:
        from backend.services.semantic.curation.thresholds import (
            CurationThresholds,
            load_effective_thresholds,
        )

        cfg, cfg_hash = load_effective_thresholds(local_path=Path("/nonexistent/semantic_thresholds.local.yaml"))
        self.assertEqual(cfg.version, 1)
        self.assertEqual(len(cfg_hash), 64)
        self.assertEqual(cfg.fusion.j_lo, 0.35)
        self.assertEqual(cfg.fusion.j_hi, 0.70)

        bad_dict = cfg.model_dump()
        bad_dict["fusion"]["j_lo"] = 0.85
        bad_dict["fusion"]["j_hi"] = 0.50
        with self.assertRaises(ValidationError):
            CurationThresholds.model_validate(bad_dict)

        bad_dict2 = cfg.model_dump()
        bad_dict2["image"]["hard_min_short_side"] = 800
        bad_dict2["image"]["soft_min_short_side"] = 500
        with self.assertRaises(ValidationError):
            CurationThresholds.model_validate(bad_dict2)

    async def test_local_override_save_marks_stale_and_what_if_does_not_write(self) -> None:
        from backend.services.semantic.curation.thresholds import (
            CurationThresholds,
            evaluate_what_if,
            load_effective_thresholds,
            save_local_thresholds,
        )

        db = InMemoryAsyncDB()
        with tempfile.TemporaryDirectory() as tmp:
            local_file = Path(tmp) / "semantic_thresholds.local.yaml"
            base_cfg, base_hash = load_effective_thresholds(local_path=local_file)

            await db.sf_page_curation.insert_many(
                [
                    {
                        "page_uid": "p-low",
                        "manga_id": "m1",
                        "chapter_id": "c1",
                        "page_number": 5,
                        "status": "REVIEW",
                        "effective_status": "REVIEW",
                        "effective_eligible": False,
                        "flags": [],
                        "tier1": {
                            "integrity": {"ok": True},
                            "image": {"width": 1000, "height": 1400, "aspect": 0.714},
                            "stats": {
                                "lum_std": 4.0,
                                "white_ratio": 0.1,
                                "black_ratio": 0.0,
                                "canny_density": 0.001,
                                "ink_ratio": 0.001,
                                "lap_var_1024": 100.0,
                            },
                            "flags": [],
                            "rule_hits": [{"rule": "R_LOW_INFO", "fired": True}],
                        },
                        "dedup": {"cross_chapter_doc_freq": 1, "edge_position_ratio": 0.0},
                        "tier2": {"layout": {"panel_count": 1, "bubble_count": 0, "bubbles_in_panel_ratio": 0.0}},
                        "config_hash": base_hash,
                        "curation_version": "1.0.0",
                        "is_stale": False,
                    },
                    {
                        "page_uid": "p-ok",
                        "manga_id": "m1",
                        "chapter_id": "c1",
                        "page_number": 6,
                        "status": "ELIGIBLE",
                        "effective_status": "ELIGIBLE",
                        "effective_eligible": True,
                        "flags": [],
                        "tier1": {
                            "integrity": {"ok": True},
                            "image": {"width": 1000, "height": 1400, "aspect": 0.714},
                            "stats": {
                                "lum_std": 55.0,
                                "white_ratio": 0.5,
                                "black_ratio": 0.1,
                                "canny_density": 0.08,
                                "ink_ratio": 0.15,
                                "lap_var_1024": 900.0,
                            },
                            "flags": [],
                            "rule_hits": [],
                        },
                        "dedup": {"cross_chapter_doc_freq": 1, "edge_position_ratio": 0.0},
                        "tier2": {"layout": {"panel_count": 5, "bubble_count": 4, "bubbles_in_panel_ratio": 1.0}},
                        "config_hash": base_hash,
                        "curation_version": "1.0.0",
                        "is_stale": False,
                    },
                ]
            )

            modified = copy.deepcopy(base_cfg.model_dump())
            modified["low_information"]["strict"] = True
            new_cfg = CurationThresholds.model_validate(modified)

            # what_if must NOT mutate DB
            docs_before = await db.sf_page_curation.find({}).to_list(length=10)
            what_if_rep = evaluate_what_if(docs_before, new_cfg)
            self.assertEqual(what_if_rep["total_evaluated"], 2)
            self.assertGreaterEqual(what_if_rep["changed_count"], 1)
            self.assertIn("REVIEW->EXCLUDED_LOW_INFO", what_if_rep["transitions"])
            doc_low_after_wi = await db.sf_page_curation.find_one({"page_uid": "p-low"})
            self.assertFalse(doc_low_after_wi["is_stale"])
            self.assertEqual(doc_low_after_wi["status"], "REVIEW")

            # save_local_thresholds persists file, bumps version, and marks docs is_stale=True
            save_res = await save_local_thresholds(new_cfg, db=db, local_path=local_file)
            self.assertTrue(local_file.exists())
            self.assertNotEqual(save_res["config_hash"], base_hash)
            self.assertEqual(save_res["stale_marked"], 2)

            _, reloaded_hash = load_effective_thresholds(local_path=local_file)
            self.assertEqual(reloaded_hash, save_res["config_hash"])
            doc_ok_saved = await db.sf_page_curation.find_one({"page_uid": "p-ok"})
            self.assertTrue(doc_ok_saved["is_stale"])
            self.assertEqual(doc_ok_saved["stale_reason"], "thresholds_changed")
