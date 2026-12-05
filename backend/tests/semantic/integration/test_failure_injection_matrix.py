"""Isolated failure-injection matrix tests (`AF-16`: FI #1 retry same key, #5 Redis outage, #9 ENOSPC, #10 revision)."""

from __future__ import annotations

import errno
import hashlib
import unittest
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator
from unittest.mock import patch

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
from backend.services.semantic.registry.stage_registry import StageRegistry
from backend.services.semantic.stages.base import (
    _STAGE_RUNNERS,
    ArtifactOut,
    ExecutionUnit,
    Readiness,
    StageSpec,
    UnitResult,
    register_stage,
)
from backend.services.semantic.store.artifact_store import ArtifactStore
from backend.services.semantic.store.feature_store import FeatureStore, StaleFenceError
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


class FailureInjectionMatrixTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered

        ensure_builtin_stages_registered()
        self._saved_runners = dict(_STAGE_RUNNERS)
        self.db = InMemoryAsyncDB()
        from backend.database.indexes import ensure_semantic_indexes

        await ensure_semantic_indexes(self.db)
        self.minio = InMemoryMinioService()
        _, raw_png, _ = make_page("story_5panel", seed=16)

        await self.db.mangas.insert_one({"_id": "m-fi", "title": "FI Manga", "original_language": "ja"})
        pages = []
        for idx in range(1, 3):
            uid = f"u-fi-{idx}"
            raw_p = raw_png + f":fi{idx}".encode()
            sha_p = hashlib.sha256(raw_p).hexdigest()
            key = f"pages/c-fi/{idx}.png"
            self.minio.put_object_bytes(key, raw_p, "image/png")
            pages.append({"page_uid": uid, "page_number": idx, "object_key": key, "sha256": sha_p})
            await self.db.sf_page_curation.insert_one(
                {
                    "page_uid": uid,
                    "manga_id": "m-fi",
                    "chapter_id": "c-fi",
                    "page_number": idx,
                    "content_sha256": sha_p,
                    "status": "ELIGIBLE",
                    "effective_status": "ELIGIBLE",
                    "effective_eligible": True,
                    "is_stale": False,
                }
            )
        await self.db.chapters.insert_one(
            {
                "_id": "c-fi",
                "manga_id": "m-fi",
                "chapter_number": "1",
                "chapter_numeric": 1.0,
                "pages_revision": 1,
                "pages": pages,
            }
        )
        self.reg = StageRegistry(
            [
                StageSpec(
                    key="test.fim",
                    version="1.0.0",
                    title="FI Matrix Stage",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                )
            ]
        )
        self.sem = SemanticSettings(enabled=True, profile="cpu", lease_seconds_cpu=30)

    async def asyncTearDown(self) -> None:
        _STAGE_RUNNERS.clear()
        _STAGE_RUNNERS.update(self._saved_runners)

    async def test_fi_01_retry_same_key_after_lease_loss_and_crash(self) -> None:
        fstore = FeatureStore(self.db, ArtifactStore(self.db, self.minio))

        async def _deny_fence() -> bool:
            return False

        with self.assertRaises(StaleFenceError):
            await fstore.commit_feature(
                unit_type="page",
                subject_id="u-fi-1",
                subject_digest="d" * 64,
                page_uid="u-fi-1",
                manga_id="m-fi",
                chapter_id="c-fi",
                stage_key="test.fim",
                stage_version="1.0.0",
                idempotency_key="fi-same-key-1",
                result=UnitResult(payload={"attempt": 1}, mode="exact"),
                fence_check=_deny_fence,
            )

        res_ok = await fstore.commit_feature(
            unit_type="page",
            subject_id="u-fi-1",
            subject_digest="d" * 64,
            page_uid="u-fi-1",
            manga_id="m-fi",
            chapter_id="c-fi",
            stage_key="test.fim",
            stage_version="1.0.0",
            idempotency_key="fi-same-key-1",
            result=UnitResult(payload={"attempt": 2}, mode="exact"),
        )
        self.assertEqual(res_ok["publish_state"], "published")
        self.assertEqual(await self.db.sf_features.count_documents({"idempotency_key": "fi-same-key-1"}), 1)

    async def test_fi_05_redis_down_mid_job_preserves_ledger_and_resumes(self) -> None:
        from backend.services.semantic.orchestrator import events as ev_mod

        calls = 0

        @register_stage("test.fim")
        class _StageRedis:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                nonlocal calls
                for u in units:
                    calls += 1
                    yield UnitResult(unit_id=u.unit_id, payload={"seq": calls}, mode="exact")

        planner = SemanticJobPlanner(
            self.db, minio_svc=self.minio, registry=self.reg, registered_stages={"test.fim"}, sem_settings=self.sem
        )
        plan = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-fi-1", "u-fi-2"]}]},
            stages_requested=["test.fim"],
        )
        executor = SemanticJobExecutor(self.db, minio_svc=self.minio, registry=self.reg, sem_settings=self.sem)
        t0 = datetime.now(timezone.utc)
        chunk = await executor.claim_next_chunk(plan.job_id, "test.fim", now=t0)
        assert chunk is not None

        with patch.object(ev_mod, "_publish_redis_safe", side_effect=ConnectionError("Redis offline")):
            await executor.execute_single_unit_in_chunk(plan.job_id, chunk, "u-fi-1")
            await executor.pause_job(plan.job_id)

        run_done = await self.db.sf_stage_runs.find_one({"unit_id": "u-fi-1", "stage_key": "test.fim"})
        assert run_done is not None
        self.assertEqual(run_done["state"], "SUCCEEDED")

        recovered = await executor.recover_stuck_chunks(now=t0 + timedelta(seconds=60))
        self.assertEqual(recovered, 1)
        await executor.resume_job(plan.job_id)
        final_res = await executor.run_job(plan.job_id)
        self.assertEqual(final_res["state"], "completed")
        self.assertEqual(await self.db.sf_feature_heads.count_documents({"stage_key": "test.fim"}), 2)

    async def test_fi_09_enospc_layer_write_returns_disk_full_without_head_flip(self) -> None:
        @register_stage("test.fim")
        class _StageDiskFull:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        payload={"layer": True},
                        mode="exact",
                        artifacts=[ArtifactOut(kind="lineart", data=b"png", content_type="image/webp", ext="webp")],
                    )

        planner = SemanticJobPlanner(
            self.db, minio_svc=self.minio, registry=self.reg, registered_stages={"test.fim"}, sem_settings=self.sem
        )
        plan = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-fi-1"]}]},
            stages_requested=["test.fim"],
        )
        executor = SemanticJobExecutor(self.db, minio_svc=self.minio, registry=self.reg, sem_settings=self.sem)

        with patch.object(self.minio, "put_object_bytes", side_effect=OSError(errno.ENOSPC, "No space left on device")):
            res = await executor.run_job(plan.job_id)

        self.assertEqual(res["state"], "failed")
        jp = await self.db.sf_job_pages.find_one({"job_id": plan.job_id, "page_uid": "u-fi-1"})
        assert jp is not None
        self.assertEqual(jp["stages"]["test.fim"]["error_code"], "DISK_FULL")
        self.assertIsNone(await self.db.sf_feature_heads.find_one({"subject_id": "u-fi-1", "stage_key": "test.fim"}))

    async def test_fi_10_pages_revision_bump_mid_job_flags_stale(self) -> None:
        @register_stage("test.fim")
        class _StageRev:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    yield UnitResult(unit_id=u.unit_id, payload={"ok": True}, mode="exact")

        planner = SemanticJobPlanner(
            self.db, minio_svc=self.minio, registry=self.reg, registered_stages={"test.fim"}, sem_settings=self.sem
        )
        plan = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-fi-2"]}]},
            stages_requested=["test.fim"],
        )
        await self.db.chapters.update_one({"_id": "c-fi"}, {"$set": {"pages_revision": 2}})
        executor = SemanticJobExecutor(self.db, minio_svc=self.minio, registry=self.reg, sem_settings=self.sem)
        res = await executor.run_job(plan.job_id)
        self.assertEqual(res["state"], "completed")
        jp = await self.db.sf_job_pages.find_one({"job_id": plan.job_id, "page_uid": "u-fi-2"})
        assert jp is not None
        self.assertEqual(jp["stages"]["test.fim"]["state"], "skipped")
        self.assertEqual(jp["stages"]["test.fim"]["skip_reason"], "stale_revision")
