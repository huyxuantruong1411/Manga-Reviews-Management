"""RED->GREEN unit/integration tests for SF-403 QA Gate, CRC, HITL service, Admin ops & QA migration."""

from __future__ import annotations

import hashlib
import unittest

import httpx
from bson import ObjectId

from backend.main import app
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import UnitResult
from backend.services.semantic.store.artifact_store import ArtifactStore
from backend.services.semantic.store.feature_store import FeatureStore
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class TestQaGateAndHitl(unittest.IsolatedAsyncioTestCase):
    async def test_crc_guarantee_achieves_95_percent_retained_accuracy(self) -> None:
        from backend.services.semantic.qa.crc import apply_crc_filter, fit_crc_threshold

        # Mix noisy low-confidence errors and high-confidence clean items
        scores = [0.20, 0.35, 0.45, 0.52, 0.61, 0.68, 0.74, 0.79, 0.84, 0.88, 0.91, 0.93, 0.95, 0.96, 0.98, 0.99]
        # loss = 1.0 (contradicted) for items < 0.75, loss = 0.0 above 0.75
        losses = [1.0 if s < 0.75 else 0.0 for s in scores]
        fit = fit_crc_threshold(scores, losses, alpha=0.05)
        self.assertLessEqual(fit["risk_at_lambda"], 0.05)
        kept = apply_crc_filter(
            [
                {"id": i, "conf": s, "loss": loss_val}
                for i, (s, loss_val) in enumerate(zip(scores, losses, strict=True))
            ],
            fit["lambda_hat"],
            score_key="conf",
        )
        accuracy = 1.0 - (sum(x["loss"] for x in kept) / max(1, len(kept)))
        self.assertGreaterEqual(accuracy, 0.95)

    async def test_hitl_resolve_accept_edit_reject_transitions_and_audit(self) -> None:
        from backend.services.semantic.qa.hitl_service import HitlConflictError, HitlService
        from backend.services.semantic.qa.qa_service import QaService

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        fstore = FeatureStore(db=db, artifact_store=ArtifactStore(db=db, minio_svc=minio))
        sem = SemanticSettings(hitl_max_open=10)

        # Create held vlm.page features for p1 (will accept), p2 (will reject)
        for uid in ("p-h-1", "p-h-2"):
            sha = hashlib.sha256(uid.encode()).hexdigest()
            doc = await fstore.commit_feature(
                unit_type="page",
                subject_id=uid,
                subject_digest=sha,
                page_uid=uid,
                manga_id="m1",
                chapter_id="c1",
                stage_key="vlm.page",
                stage_version="1.0.0",
                idempotency_key=f"idem-{uid}",
                result=UnitResult(
                    unit_id=uid,
                    mode="ollama",
                    payload={
                        "summary": "orig",
                        "claims": [{"claim_id": "c1", "predicate": "holding", "object": "sword", "raw_conf": 0.9}],
                        "speaker_links": [],
                    },
                ),
                target_publish_state="held",
            )
            await db["sf_hitl_items"].insert_one(
                {
                    "_id": ObjectId(),
                    "page_uid": uid,
                    "manga_id": "m1",
                    "chapter_id": "c1",
                    "stage_key": "vlm.page",
                    "vlm_feature_id": str(doc["_id"]),
                    "status": "open",
                    "priority": 1,
                    "reason": "vlm_hard_contradiction",
                    "qa_gate_tier": "T2_HITL",
                    "contradictions": [{"claim_id": "c1", "code": "EMPTY_HANDS"}],
                    "claims": doc["payload"]["claims"],
                    "speaker_links": [],
                }
            )

        hitl = HitlService(db=db, feature_store=fstore, sem_settings=sem)
        queue = await hitl.list_items(status="open")
        self.assertEqual(queue["total"], 2)

        item1_id = str(queue["items"][0]["item_id"])
        res1 = await hitl.resolve_item(
            item1_id,
            decision="edit",
            edited_claims=[
                {
                    "claim_id": "c1",
                    "predicate": "standing",
                    "object": "empty_hands",
                    "raw_conf": 1.0,
                    "status": "verified",
                }
            ],
            note="Fixed hallucinated sword",
            actor="reviewer-1",
        )
        self.assertEqual(res1["status"], "resolved")
        # Promoted to sf_feature_heads and published!
        head1 = await db["sf_feature_heads"].find_one(
            {"subject_type": "page", "subject_id": "p-h-1", "stage_key": "vlm.page"}
        )
        self.assertIsNotNone(head1)
        feat1 = await db["sf_features"].find_one({"_id": head1["feature_id"]})
        self.assertEqual(feat1["publish_state"], "published")
        self.assertTrue(feat1["quality"]["human_verified"])
        self.assertEqual(feat1["payload"]["claims"][0]["object"], "empty_hands")

        # Re-resolving already resolved item raises 409 conflict
        with self.assertRaises(HitlConflictError):
            await hitl.resolve_item(item1_id, decision="accept")

        # Rejecting item 2 marks feature rejected & never flips sf_feature_heads
        item2_id = str(queue["items"][1]["item_id"])
        res2 = await hitl.resolve_item(item2_id, decision="reject", note="Hallucinated panel", actor="reviewer-1")
        self.assertEqual(res2["status"], "rejected")
        head2 = await db["sf_feature_heads"].find_one(
            {"subject_type": "page", "subject_id": "p-h-2", "stage_key": "vlm.page"}
        )
        self.assertIsNone(head2)

        # Operational summary reports all 4 operational metrics
        qa_svc = QaService(db=db, sem_settings=sem)
        summary = await qa_svc.get_summary()
        self.assertIn("operational_metrics", summary)
        for k in ("held_backlog", "contradiction_rate", "calibration_coverage", "human_agreement_rate"):
            self.assertIn(k, summary["operational_metrics"])

        # Reason facets & uncertainty quality projection on list_items
        resolved_q = await hitl.list_items(status="resolved")
        self.assertEqual(len(resolved_q["items"]), 1)
        self.assertIn("reasons_available", resolved_q)
        self.assertEqual(resolved_q["reasons_available"][0]["reason"], "vlm_hard_contradiction")
        self.assertIn("quality", resolved_q["items"][0])

        # Undo gold-override reverts item 1 back to open, restores feature/head & marks label reverted
        undone = await hitl.undo_resolution(item1_id, reason="Mistaken edit", actor="auditor-1")
        self.assertEqual(undone["status"], "open")
        self.assertEqual(undone["undo_count"], 1)
        self.assertEqual(undone["claims"][0]["object"], "sword")
        head1_after = await db["sf_feature_heads"].find_one(
            {"subject_type": "page", "subject_id": "p-h-1", "stage_key": "vlm.page"}
        )
        self.assertIsNone(head1_after)
        feat1_after = await db["sf_features"].find_one({"_id": feat1["_id"]})
        self.assertEqual(feat1_after["publish_state"], "held")
        self.assertFalse(feat1_after["quality"]["human_verified"])
        lbl_reverted = await db["sf_labels"].find_one({"page_uid": "p-h-1", "reverted": True})
        self.assertIsNotNone(lbl_reverted)
        audit_undo = await db["audit_logs"].find_one({"entity_id": item1_id, "action": "hitl_undo"})
        self.assertIsNotNone(audit_undo)

        # Undoing already open item raises HitlConflictError
        with self.assertRaises(HitlConflictError):
            await hitl.undo_resolution(item1_id, reason="Duplicate undo")

    async def test_qa_and_admin_http_endpoints(self) -> None:
        from unittest.mock import patch

        from backend.config import settings
        from backend.routers import semantic as semantic_router

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        orig_get_db = semantic_router.get_db_safe
        semantic_router.get_db_safe = lambda: db  # type: ignore[assignment]
        try:
            with patch.object(settings, "semantic_enabled", True):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://127.0.0.1:8000",
                ) as client:
                    r_sum = await client.get("/api/semantic/qa/summary")
                    self.assertEqual(r_sum.status_code, 200)
                    r_hitl = await client.get("/api/semantic/qa/hitl")
                    self.assertEqual(r_hitl.status_code, 200)
                    r_undo = await client.post(
                        "/api/semantic/qa/hitl/000000000000000000000000/undo",
                        json={"reason": "test"},
                    )
                    self.assertEqual(r_undo.status_code, 404)
                    r_rec = await client.post("/api/semantic/admin/reconcile", json={"dry_run": True})
                    self.assertEqual(r_rec.status_code, 200)
                    r_gc = await client.post("/api/semantic/admin/gc", json={"dry_run": True})
                    self.assertEqual(r_gc.status_code, 200)
        finally:
            semantic_router.get_db_safe = orig_get_db
        _ = minio

    async def test_qa_indexes_migration_up_down_dry_run(self) -> None:
        from backend.database.migrations.m_20261203_semantic_qa_indexes import downgrade, upgrade

        db = InMemoryAsyncDB()
        dry = await upgrade(db=db, dry_run=True)
        self.assertGreaterEqual(len(dry["planned"]), 7)
        self.assertEqual(dry["created"], 0)

        up1 = await upgrade(db=db, dry_run=False)
        self.assertEqual(up1["created"], 7)
        self.assertEqual(up1["conflicts"], [])

        up2 = await upgrade(db=db, dry_run=False)
        self.assertEqual(up2["created"], 0)
        self.assertEqual(up2["existing"], 7)

        down = await downgrade(db=db, dry_run=False)
        self.assertEqual(down["dropped"], 7)
