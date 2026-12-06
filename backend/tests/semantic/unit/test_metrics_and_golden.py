"""RED->GREEN unit tests for SF-407 `11 §8` metric oracles, Golden Set & Canary/Release eval."""

from __future__ import annotations

import random
import unittest
from unittest.mock import patch

import httpx

from backend.config import settings
from backend.main import app
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class TestMetricsAndGoldenOracles(unittest.IsolatedAsyncioTestCase):
    def test_cer_raw_and_nfkc_furigana_normalized_oracle(self) -> None:
        from backend.services.semantic.evaluation.metrics import compute_cer

        ref = "必殺技を3回放った！"
        hyp = "必ひっ殺さつ技わざを３回放った"
        cer_raw = compute_cer(ref, hyp, normalize=False)
        cer_norm = compute_cer(ref, hyp, normalize=True)
        self.assertAlmostEqual(cer_raw, 0.80, places=3)
        self.assertAlmostEqual(cer_norm, 0.10, places=3)

    def test_retrieval_recall_mrr_ndcg_oracle(self) -> None:
        from backend.services.semantic.evaluation.metrics import compute_retrieval_metrics

        # 3 queries with full relevance pool & graded gains reproducing 11 §8 exact oracles:
        # Q1: ranks [rel1(2), rel2(1), neg, neg, rel3(1)] -> hit=1/1=1.0, recall@5=3/3=1.0
        # Q2: ranks [neg, rel1(1), rel2(1), neg, neg], full pool has 3 rels [1,1,1] -> NDCG@5 = (1/log2(3) + 1/log2(4)) / (1 + 1/log2(3) + 1/log2(4)) = 1.1309/2.1309 = 0.5307; wait test with graded gains!
        queries = [
            {
                "ranked": ["d1", "d2", "x1", "x2", "d3"],
                "relevance": {"d1": 2.0, "d2": 1.0, "d3": 1.0},  # all 3 retrieved at rank 1 -> RR=1.0, Recall@5=1.0
            },
            {
                "ranked": ["x1", "d1", "d2", "x2", "x3"],
                "relevance": {"d1": 1.0, "d2": 1.0, "d3": 1.0},  # 2/3 retrieved, rank 2 -> RR=0.5
            },
            {
                "ranked": ["x1", "x2", "x3", "d1", "d2"],
                "relevance": {"d1": 1.0, "d2": 1.0},  # 2/2 retrieved, rank 4 -> RR=0.25
            },
        ]
        res = compute_retrieval_metrics(queries, k=5)
        self.assertAlmostEqual(res["recall_at_k"], 8.0 / 9.0, places=4)  # 0.8889
        self.assertAlmostEqual(res["mrr"], (1.0 + 0.5 + 0.25) / 3.0, places=4)  # 0.5833
        self.assertTrue(0.0 < res["ndcg_at_k"] <= 1.0)
        # Verify explicit IDCG pool (more relevant items in pool than shown in top-k) lowers NDCG properly
        q_pool = [
            {
                "ranked": ["x1", "d1", "d2", "d3", "d4"],
                "relevance": {"d1": 1.0, "d2": 1.0, "d3": 1.0, "d4": 1.0, "d5": 1.0, "d6": 1.0},
            }
        ]
        ndcg_full = compute_retrieval_metrics(q_pool, k=5)["ndcg_at_k"]
        self.assertLess(ndcg_full, 0.85)

    def test_mot_hota_idf1_deta_assa_oracle(self) -> None:
        from backend.services.semantic.evaluation.metrics import compute_tracking_metrics

        # Exact TrackEval 11 §8 oracle: TP=6, FP=2, FN=0 -> DetA=0.75;
        # AssA = (1+1+1+1+1/3+1/3)/6 = 7/9 = 0.7778; IDF1 = 2*5/(6+8) = 10/14 = 0.7143; HOTA = 0.7638.
        gt_tracks = {
            "f1": [("gt1", [0, 0, 10, 10]), ("gt2", [20, 0, 30, 10])],
            "f2": [("gt1", [0, 0, 10, 10]), ("gt2", [20, 0, 30, 10])],
            "f3": [("gt1", [0, 0, 10, 10])],
            "f4": [("gt3", [40, 0, 50, 10])],
        }
        pred_tracks = {
            "f1": [("p1", [0, 0, 10, 10]), ("p2", [20, 0, 30, 10])],
            "f2": [("p1", [0, 0, 10, 10]), ("p3", [20, 0, 30, 10])],
            "f3": [("p1", [0, 0, 10, 10]), ("p2", [80, 80, 90, 90])],
            "f4": [("p4", [40, 0, 50, 10]), ("p3", [80, 80, 90, 90])],
        }
        m = compute_tracking_metrics(gt_tracks, pred_tracks, iou_threshold=0.5)
        self.assertAlmostEqual(m["DetA"], 0.75, places=4)
        self.assertAlmostEqual(m["IDF1"], 10.0 / 14.0, places=4)
        self.assertAlmostEqual(m["AssA"], 7.0 / 9.0, places=4)
        self.assertAlmostEqual(m["HOTA"], 0.763763, places=4)

    def test_cochran_fpc_and_neyman_and_crc_montecarlo(self) -> None:
        from backend.services.semantic.evaluation.sampling import (
            cochran_sample_size,
            neyman_allocation,
        )
        from backend.services.semantic.qa.crc import fit_crc_threshold

        self.assertEqual(cochran_sample_size(population=10000, margin=0.05, confidence=0.95, p=0.5), 370)
        alloc = neyman_allocation(
            total_n=300,
            strata_sizes=[4000, 3000, 1500, 1000, 500],
            strata_stds=[0.24, 0.335, 0.14, 0.15, 0.55],
        )
        self.assertEqual(sum(alloc), 300)
        self.assertEqual(alloc, [111, 116, 24, 17, 32])

        # CRC Monte Carlo verification across 100 trials (`E[R(lam_hat)] <= alpha` in >= 95% of draws)
        rng = random.Random(77)
        pass_count = 0
        risks: list[float] = []
        for _ in range(100):
            cal_scores = [rng.random() for _ in range(250)]
            cal_losses = [1.0 if s < 0.70 else 0.0 for s in cal_scores]
            fit = fit_crc_threshold(cal_scores, cal_losses, alpha=0.05)
            test_scores = [rng.random() for _ in range(2000)]
            test_losses = [1.0 if s < 0.70 else 0.0 for s in test_scores]
            kept = [lval for sc, lval in zip(test_scores, test_losses, strict=True) if sc >= fit["lambda_hat"]]
            risk = (sum(kept) / len(kept)) if kept else 0.0
            risks.append(risk)
            if risk <= 0.05:
                pass_count += 1
        self.assertLessEqual(sum(risks) / len(risks), 0.05)
        self.assertGreaterEqual(pass_count / 100.0, 0.95)

    def test_ece_oracle_2000_distorted_logits(self) -> None:
        import numpy as np

        from backend.services.semantic.qa.calibration import TemperatureScaler, build_reliability_diagram

        rng = np.random.default_rng(1234)
        z = rng.normal(0.0, 1.0, size=2000)
        p_true = 1.0 / (1.0 + np.exp(-z))
        y = (rng.random(2000) < p_true).astype(np.int64)
        z_dist = z * 2.1 + 0.35
        p_dist = 1.0 / (1.0 + np.exp(-z_dist))
        ece_before = build_reliability_diagram(p_dist, y)["ece"]
        self.assertGreater(ece_before, 0.08)
        scaler = TemperatureScaler().fit(z_dist, y)
        p_after = scaler.transform(z_dist)
        ece_after = build_reliability_diagram(p_after, y)["ece"]
        self.assertLess(ece_after, 0.04)
        self.assertLess(ece_after, 0.5 * ece_before)

    async def test_golden_set_builder_retest_and_canary_release_eval(self) -> None:
        from backend.services.semantic.evaluation.golden_service import GoldenService

        db = InMemoryAsyncDB()
        for m_idx in range(1, 5):
            mid = f"m-{m_idx}"
            await db["mangas"].insert_one(
                {
                    "_id": mid,
                    "title": f"Manga {m_idx}",
                    "author": f"Author {m_idx}",
                    "tags": ["action" if m_idx % 2 else "romance"],
                }
            )
            await db["chapters"].insert_one({"_id": f"c-{m_idx}", "manga_id": mid, "chapter_number": 1})
            for p_idx in range(1, 6):
                uid = f"{mid}-p{p_idx}"
                await db["sf_page_curation"].insert_one(
                    {
                        "page_uid": uid,
                        "manga_id": mid,
                        "chapter_id": f"c-{m_idx}",
                        "effective_eligible": True,
                        "stratum": "action" if m_idx % 2 else "romance",
                    }
                )

        gsvc = GoldenService(db=db)
        built = await gsvc.build_golden_set(target_n=12, unseen_author_ratio=0.25, seed=7)
        self.assertGreaterEqual(len(built["selected_pages"]), 10)
        self.assertGreater(len(built["unseen_authors"]), 0)
        self.assertEqual(set(built["train_manga_ids"]) & set(built["unseen_manga_ids"]), set())

        # L1-L3 label persistence & test-retest kappa
        from backend.routers import semantic as semantic_router

        orig_get_db = semantic_router.get_db_safe
        semantic_router.get_db_safe = lambda: db  # type: ignore[assignment]
        try:
            with patch.object(settings, "semantic_enabled", True):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://127.0.0.1:8000",
                ) as client:
                    r_post = await client.post(
                        "/api/semantic/qa/golden/labels",
                        json={
                            "page_uid": "m-1-p1",
                            "manga_id": "m-1",
                            "label_level": "L2",
                            "annotator": "ann-a",
                            "payload": {"eligibility": "keep", "tags": ["katana"]},
                        },
                    )
                    self.assertEqual(r_post.status_code, 200)
                    r_retest = await client.post(
                        "/api/semantic/qa/golden/labels",
                        json={
                            "page_uid": "m-1-p1",
                            "manga_id": "m-1",
                            "label_level": "L2",
                            "annotator": "ann-b",
                            "payload": {"eligibility": "keep", "tags": ["katana"]},
                        },
                    )
                    self.assertEqual(r_retest.status_code, 200)
                    r_get = await client.get("/api/semantic/qa/golden")
                    self.assertEqual(r_get.status_code, 200)
                    self.assertGreaterEqual(r_get.json()["total_labels"], 2)
        finally:
            semantic_router.get_db_safe = orig_get_db

    async def test_golden_dry_run_skips_db_insert(self) -> None:
        from backend.services.semantic.evaluation.golden_service import GoldenService

        db = InMemoryAsyncDB()
        for i in range(6):
            await db["sf_page_curation"].insert_one(
                {
                    "page_uid": f"p-gold-{i}",
                    "manga_id": f"m-{i % 2}",
                    "chapter_id": "c1",
                    "stratum": "narrative",
                    "effective_eligible": True,
                }
            )
            await db["mangas"].insert_one({"_id": f"m-{i % 2}", "author": f"Auth{i % 2}"})

        svc = GoldenService(db=db)
        preview = await svc.build_golden_set(target_n=4, unseen_author_ratio=0.5, persist=False)
        self.assertFalse(preview["persisted"])
        self.assertEqual(len(preview["selected_pages"]), 4)
        self.assertEqual(await db["sf_golden_splits"].count_documents({}), 0)

    async def test_stage_metrics_reuse_escalation_and_operational_alerts(self) -> None:
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryMinioService

        db = InMemoryAsyncDB()
        await db["sf_stage_runs"].insert_many(
            [
                {"stage_key": "vis.siglip2", "state": "SUCCEEDED", "timings": {"total_ms": 120.0}},
                {"stage_key": "vis.siglip2", "state": "FAILED", "timings": {"total_ms": 50.0}},
                {"stage_key": "vis.siglip2", "state": "SUCCEEDED", "timings": {"total_ms": 200.0}},
            ]
        )
        await db["sf_jobs"].insert_one(
            {
                "job_id": "j-met-1",
                "stages_planned": [{"key": "vis.siglip2", "units_reused": 2}],
            }
        )
        await db["sf_features"].insert_many(
            [
                {"stage_key": "vis.siglip2", "quality": {"qa_gate_tier": "T0"}},
                {"stage_key": "vis.siglip2", "quality": {"qa_gate_tier": "T2_HITL"}},
                {
                    "stage_key": "vlm.page",
                    "publish_state": "held",
                    "queue_overflow": True,
                    "quality": {"qa_gate_tier": "HELD"},
                },
            ]
        )
        await db["sf_drift_snapshots"].insert_one({"stage_key": "vis.siglip2", "psi": 0.31, "window_end": "2026-12-06"})
        await db["sf_hitl_items"].insert_one({"status": "open", "page_uid": "p-1"})
        await db["translation_jobs"].insert_one({"state": "running"})

        sem = SemanticSettings(hitl_max_open=1, respect_translation_gpu=True)
        ex = SemanticJobExecutor(
            db=db,
            minio_svc=InMemoryMinioService(),
            sem_settings=sem,
        )
        res = await ex.get_stage_metrics()
        sig = res["stages"]["vis.siglip2"]
        self.assertEqual(sig["total_runs"], 3)
        self.assertEqual(sig["reused"], 2)
        self.assertAlmostEqual(sig["reuse_rate"], 2 / 5, places=4)
        self.assertAlmostEqual(sig["escalation_rate"], 0.5, places=4)
        self.assertTrue(res["gpu_status"]["busy"])
        codes = {a["code"]: a["severity"] for a in res["alerts"]}
        self.assertEqual(codes["psi_drift"], "critical")
        self.assertEqual(codes["hitl_queue_full"], "critical")
        self.assertEqual(codes["gpu_busy"], "info")
