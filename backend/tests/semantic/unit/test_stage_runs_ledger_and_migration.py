"""AF-04 RED -> GREEN tests for standardized `sf_stage_runs.state` schema and migration."""

from __future__ import annotations

import hashlib
import unittest
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import (
    _STAGE_RUNNERS,
    ExecutionUnit,
    Readiness,
    StageSpec,
    UnitFailure,
    UnitResult,
    register_stage,
)
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class StageRunsLedgerAndMigrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_executor_writes_state_schema_without_status_and_supports_legacy_read(self) -> None:
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry

        saved = dict(_STAGE_RUNNERS)
        try:
            db = InMemoryAsyncDB()
            minio = InMemoryMinioService()
            p1 = b"ledger-p1"
            p2 = b"ledger-p2"
            s1 = hashlib.sha256(p1).hexdigest()
            s2 = hashlib.sha256(p2).hexdigest()
            minio.put_object_bytes("pages/c-l/1.png", p1, "image/png")
            minio.put_object_bytes("pages/c-l/2.png", p2, "image/png")
            await db.mangas.insert_one({"_id": "m-l", "title": "Ledger"})
            await db.chapters.insert_one(
                {
                    "_id": "c-l",
                    "manga_id": "m-l",
                    "pages": [
                        {"page_uid": "u-l-1", "page_number": 1, "object_key": "pages/c-l/1.png", "sha256": s1},
                        {"page_uid": "u-l-2", "page_number": 2, "object_key": "pages/c-l/2.png", "sha256": s2},
                    ],
                    "pages_revision": 1,
                }
            )
            for uid, sha in [("u-l-1", s1), ("u-l-2", s2)]:
                await db.sf_page_curation.insert_one(
                    {
                        "page_uid": uid,
                        "manga_id": "m-l",
                        "chapter_id": "c-l",
                        "content_sha256": sha,
                        "status": "ELIGIBLE",
                        "effective_eligible": True,
                        "effective_status": "ELIGIBLE",
                        "is_stale": False,
                    }
                )
            # Legacy pre-AF-04 succeeded ledger doc using "status" should still be readable by planner/metrics
            await db.sf_stage_runs.insert_one(
                {
                    "unit_id": "legacy-u",
                    "stage_key": "test.l1",
                    "idempotency_key": "legacy-k",
                    "status": "SUCCEEDED",
                    "timings": {"total_ms": 12.0},
                }
            )

            reg = StageRegistry(
                [
                    StageSpec(
                        key="test.l1",
                        version="1.0.0",
                        title="Ledger Stage",
                        scope="page",
                        phase=2,
                        runtime="inline",
                        min_profile="cpu",
                    )
                ]
            )

            @register_stage("test.l1")
            class _StageL1:
                async def readiness(self, ctx: Any) -> Readiness:
                    return Readiness(status="ready", mode="exact")

                async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
                    for u in units:
                        if u.unit_id == "u-l-2":
                            yield UnitFailure(unit_id=u.unit_id, code="BAD_DATA", message="corrupt", retryable=False)
                        else:
                            yield UnitResult(
                                unit_id=u.unit_id, payload={"ok": True}, mode="exact", timings={"total_ms": 7.5}
                            )

            sem = SemanticSettings(enabled=True, profile="cpu")
            planner = SemanticJobPlanner(
                db, minio_svc=minio, registry=reg, registered_stages={"test.l1"}, sem_settings=sem
            )
            plan = await planner.plan_job(
                selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-l-1", "u-l-2"]}]},
                stages_requested=["test.l1"],
                dry_run=False,
            )
            executor = SemanticJobExecutor(db, minio_svc=minio, registry=reg, sem_settings=sem)
            out = await executor.run_job(plan.job_id)
            self.assertEqual(out["state"], "partial")

            ok_run = await db.sf_stage_runs.find_one({"unit_id": "u-l-1", "stage_key": "test.l1"})
            self.assertIsNotNone(ok_run)
            self.assertNotIn("status", ok_run)
            self.assertEqual(ok_run["state"], "SUCCEEDED")
            self.assertIsNotNone(ok_run.get("heartbeat_ts"))
            self.assertEqual(ok_run.get("fencing_token"), 1)
            self.assertIsNotNone(ok_run.get("feature_id"))
            self.assertEqual(ok_run.get("timings", {}).get("total_ms"), 7.5)

            fail_run = await db.sf_stage_runs.find_one({"unit_id": "u-l-2", "stage_key": "test.l1"})
            self.assertIsNotNone(fail_run)
            self.assertNotIn("status", fail_run)
            self.assertEqual(fail_run["state"], "FAILED")
            self.assertEqual(fail_run["error"]["code"], "BAD_DATA")
            self.assertFalse(fail_run["error"]["retryable"])
            self.assertEqual(fail_run.get("fencing_token"), 1)

            metrics = await executor.get_stage_metrics()
            # Counts both legacy SUCCEEDED (status) and new SUCCEEDED (state)
            self.assertEqual(metrics["stages"]["test.l1"]["succeeded"], 2)
            self.assertEqual(metrics["stages"]["test.l1"]["failed"], 1)
        finally:
            _STAGE_RUNNERS.clear()
            _STAGE_RUNNERS.update(saved)

    async def test_ledger_state_migration_dry_run_upgrade_and_downgrade(self) -> None:
        from backend.database.migrations.m_20261205_semantic_ledger_state import downgrade, dry_run, upgrade

        db = InMemoryAsyncDB()
        now = datetime.now(timezone.utc)
        await db.sf_stage_runs.insert_many(
            [
                {"unit_id": "u1", "stage_key": "vis.tone_motion", "idempotency_key": "k1", "status": "SUCCEEDED"},
                {"unit_id": "u2", "stage_key": "vis.tone_motion", "idempotency_key": "k2", "status": "FAILED"},
                {"unit_id": "u3", "stage_key": "vis.tone_motion", "idempotency_key": "k3", "state": "SUCCEEDED"},
                {
                    "unit_id": "u4",
                    "stage_key": "vis.tone_motion",
                    "idempotency_key": "k4",
                    "state": "RETRYABLE_FAILED",
                    "status": "IN_FLIGHT",
                    "lease_until": now - timedelta(minutes=1),
                },
            ]
        )

        dry = await dry_run(db)
        self.assertEqual(dry["legacy_status_only"], 2)
        self.assertEqual(dry["both_present"], 1)
        self.assertEqual(await db.sf_stage_runs.count_documents({"state": {"$exists": False}}), 2)

        up = await upgrade(db, batch_size=1)
        self.assertEqual(up["renamed_to_state"], 2)
        self.assertEqual(up["cleaned_duplicate_status"], 1)
        self.assertEqual(await db.sf_stage_runs.count_documents({"status": {"$exists": True}}), 0)
        self.assertEqual(await db.sf_stage_runs.count_documents({"state": {"$exists": True}}), 4)

        down = await downgrade(db, batch_size=1)
        self.assertGreaterEqual(down["renamed_to_status"], 3)
        self.assertEqual(await db.sf_stage_runs.count_documents({"state": {"$exists": True}}), 0)
        self.assertEqual(await db.sf_stage_runs.count_documents({"status": {"$exists": True}}), 4)
