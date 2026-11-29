"""Unit & dry-run tests for `calibrate_curation.py` and `curation/calibration.py` (SF-107)."""

from __future__ import annotations

import unittest

import numpy as np

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_library, make_page


class CalibrationTests(unittest.IsolatedAsyncioTestCase):
    def test_li_minimum_cross_entropy_separates_bimodal_distribution(self) -> None:
        from backend.services.semantic.curation.calibration import li_threshold

        rng = np.random.default_rng(42)
        low_mode = rng.normal(loc=4.0, scale=1.5, size=300)
        high_mode = rng.normal(loc=65.0, scale=8.0, size=700)
        vals = np.clip(np.concatenate([low_mode, high_mode]), 0.0, 128.0)
        t = li_threshold(vals)
        self.assertGreater(t, 8.0)
        self.assertLess(t, 50.0)

    def test_distribution_percentiles_and_label_acceptance(self) -> None:
        from backend.services.semantic.curation.calibration import (
            compute_metric_distribution,
            evaluate_labeled_acceptance,
        )
        from backend.services.semantic.curation.thresholds import load_effective_thresholds

        cfg, _ = load_effective_thresholds()
        dist = compute_metric_distribution([float(x) for x in range(1, 101)])
        self.assertEqual(dist["count"], 100)
        self.assertAlmostEqual(dist["p50"], 50.5, delta=1.5)
        self.assertLess(dist["p1"], dist["p5"])
        self.assertLess(dist["p95"], dist["p99"])

        # Insufficient labels -> uncalibrated_insufficient_labels
        insuf = evaluate_labeled_acceptance([], [], cfg)
        self.assertEqual(insuf["status"], "uncalibrated_insufficient_labels")
        self.assertFalse(insuf["accepted"])

        # Sufficient high-accuracy labels (>=100 total, >=30 junk) -> accepted
        cur_docs = []
        labels = []
        for i in range(110):
            uid = f"u-{i}"
            is_junk = i < 35
            cur_docs.append({"page_uid": uid, "effective_status": "EXCLUDED_JUNK_CREDIT" if is_junk else "ELIGIBLE"})
            labels.append({"page_uid": uid, "value": {"label": "junk" if is_junk else "keep"}})
        acc = evaluate_labeled_acceptance(cur_docs, labels, cfg)
        self.assertEqual(acc["status"], "calibrated_accepted")
        self.assertTrue(acc["accepted"])
        self.assertGreaterEqual(acc["precision_eligible"], 0.95)
        self.assertGreaterEqual(acc["junk_recall"], 0.85)
        self.assertLessEqual(acc["false_exclude_rate"], 0.03)

    async def test_run_curation_calibration_bimodal_sanity_warning_and_dry_run(self) -> None:
        from backend.services.semantic.curation.calibration import run_curation_calibration

        # Build library with elevated excluded/review ratio (>15%) to verify sanity warning fires
        lib = make_library(n_manga=1, chapters=2, pages=10, seed=42)
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        await db.mangas.insert_many(lib["mangas"])
        await db.chapters.insert_many(lib["chapters"])
        for p in lib["pages"]:
            minio.put_object_bytes(p["object_key"], p["bytes"], "image/png")

        # Turn pages 2..5 in chap 1 into spread & blanks so excluded ratio > 15% and spread metrics populated
        _, spread_raw, _ = make_page("spread", seed=5)
        _, blank_raw, _ = make_page("blank_white", seed=5)
        ch1 = await db.chapters.find_one({"_id": "c-syn-1-1"})
        minio.put_object_bytes(ch1["pages"][1]["object_key"], spread_raw, "image/png")
        for idx in (2, 3, 4):
            minio.put_object_bytes(ch1["pages"][idx]["object_key"], blank_raw, "image/png")

        report = await run_curation_calibration(
            db=db,
            minio_svc=minio,
            manga_ids=["m-syn-1"],
            sample_n=50,
            dry_run=True,
        )
        self.assertEqual(report["sample_size"], 20)
        self.assertIn("single_pages", report["distributions"])
        self.assertIn("spread_pages", report["distributions"])
        self.assertGreaterEqual(report["distributions"]["spread_pages"]["count"], 1)
        self.assertIn("proposed_thresholds", report)
        self.assertIn("what_if", report)
        self.assertTrue(any(w["code"] == "THRESHOLD_TOO_STRICT_WARNING" for w in report["warnings"]))
        # dry_run must NOT persist runs into sf_curation_runs
        self.assertEqual(await db.sf_curation_runs.count_documents({}), 0)
