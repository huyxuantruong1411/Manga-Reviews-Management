"""RED->GREEN unit & HTTP tests for SF-404 PSI drift lock, audited override & calibration fit."""

from __future__ import annotations

import math
import random
import unittest
from unittest.mock import patch

import httpx

from backend.config import settings
from backend.main import app
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class TestPsiAndCalibrationFit(unittest.IsolatedAsyncioTestCase):
    async def test_psi_drift_detection_locks_publish_marks_needs_refit_and_audits_override(self) -> None:
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.qa.drift import (
            compute_psi,
            is_publish_locked,
            override_publish_hold,
            record_drift_snapshot,
        )

        db = InMemoryAsyncDB()
        sem = SemanticSettings(psi_lock_enabled=True)

        # Stable distribution -> PSI < 0.10
        rng = random.Random(42)
        base_scores = [min(0.99, max(0.01, rng.betavariate(5, 2))) for _ in range(300)]
        same_scores = [min(0.99, max(0.01, rng.betavariate(5, 2))) for _ in range(300)]
        psi_low = compute_psi(base_scores, same_scores, bins=10)
        self.assertLess(psi_low, 0.10)

        # Seed active calibration table for ctx.tags
        await db["sf_calibration_tables"].insert_one(
            {
                "stage_key": "ctx.tags",
                "version": 1,
                "active": True,
                "needs_refit": False,
                "method": "temperature",
            }
        )

        # Shifted distribution -> PSI >= 0.25 -> locks publish & marks needs_refit=True!
        shifted_scores = [min(0.99, max(0.01, rng.betavariate(1.5, 6))) for _ in range(300)]
        snap = await record_drift_snapshot(
            db=db,
            stage_key="ctx.tags",
            baseline_scores=base_scores,
            current_scores=shifted_scores,
            sem_settings=sem,
        )
        self.assertGreaterEqual(snap["psi"], 0.25)
        self.assertTrue(snap["locked"])
        self.assertTrue(await is_publish_locked(db, sem_settings=sem))

        cal_doc = await db["sf_calibration_tables"].find_one({"stage_key": "ctx.tags", "active": True})
        self.assertTrue(cal_doc["needs_refit"])

        # Audited override ("Xuat ban du sao") unlocks publish & writes audit_logs
        override_res = await override_publish_hold(
            db=db,
            action="override",
            reason="Verified temporary genre shift",
            actor="lead-qa",
        )
        self.assertFalse(override_res["publish_locked"])
        self.assertFalse(await is_publish_locked(db, sem_settings=sem))
        audit = await db["audit_logs"].find_one({"action": "publish_hold_override"})
        self.assertIsNotNone(audit)
        self.assertEqual(audit["actor"], "lead-qa")

    async def test_calibration_fit_from_labels_achieves_heldout_ece_below_005_and_clears_refit(self) -> None:
        from backend.services.semantic.qa.qa_service import QaService

        db = InMemoryAsyncDB()
        rng = random.Random(101)
        # Generate overconfident logits -> Platt/Temp calibration should reduce held-out ECE <= 0.05
        samples = []
        for idx in range(300):
            # latent true logit
            z = rng.uniform(-2.0, 2.0)
            true_p = 1.0 / (1.0 + math.exp(-z))
            y = 1 if rng.random() < true_p else 0
            # systematically overconfident raw prob (logit * 2.4)
            raw_conf = 1.0 / (1.0 + math.exp(-(z * 2.4)))
            samples.append(
                {
                    "page_uid": f"p-cal-{idx}",
                    "stage_key": "ctx.tags",
                    "split": "calibration",
                    "raw_conf": raw_conf,
                    "label": y,
                    "label_level": "L2",
                }
            )
        for s in samples:
            await db["sf_golden_labels"].insert_one(s)

        qa_svc = QaService(db=db)
        fit_res = await qa_svc.fit_calibration(stage_key="ctx.tags", method="temperature")
        self.assertFalse(fit_res["needs_refit"])
        self.assertEqual(fit_res["version"], 1)
        self.assertLessEqual(fit_res["heldout_ece"], 0.05)

        # HTTP endpoints smoke
        from backend.routers import semantic as semantic_router

        orig_get_db = semantic_router.get_db_safe
        semantic_router.get_db_safe = lambda: db  # type: ignore[assignment]
        try:
            with patch.object(settings, "semantic_enabled", True):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://127.0.0.1:8000",
                ) as client:
                    r_cal = await client.get("/api/semantic/qa/calibration")
                    self.assertEqual(r_cal.status_code, 200)
                    r_drift = await client.get("/api/semantic/qa/drift")
                    self.assertEqual(r_drift.status_code, 200)
                    r_hold = await client.post(
                        "/api/semantic/qa/publish-hold",
                        json={"action": "lock", "reason": "Manual freeze test", "actor": "qa-admin"},
                    )
                    self.assertEqual(r_hold.status_code, 200)
                    self.assertTrue(r_hold.json()["publish_locked"])
        finally:
            semantic_router.get_db_safe = orig_get_db
