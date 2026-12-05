"""Comprehensive AF-01 / AF-02 integration tests for FeatureStore atomic reclaim, young-staged protection, and flip-time async fencing."""

from __future__ import annotations

import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from typing import Any
from unittest.mock import patch

from backend.services.semantic.stages.base import ArtifactOut, UnitResult, VectorOut
from backend.services.semantic.store.artifact_store import ArtifactStore
from backend.services.semantic.store.feature_store import FeatureStore, StagedInFlightError, StaleFenceError
from backend.services.semantic.store.vector_store import InMemoryVectorStore
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


async def _setup_store() -> tuple[InMemoryAsyncDB, InMemoryVectorStore, FeatureStore]:
    db = InMemoryAsyncDB()
    await db.sf_features.create_index([("subject_digest", 1), ("stage_key", 1), ("idempotency_key", 1)], unique=True)
    await db.sf_feature_heads.create_index([("subject_type", 1), ("subject_id", 1), ("stage_key", 1)], unique=True)
    vec = InMemoryVectorStore()
    store = FeatureStore(db=db, artifact_store=ArtifactStore(db=db, minio_svc=InMemoryMinioService()), vector_store=vec)
    return db, vec, store


def _result_with_vec_and_art(val: int = 1) -> UnitResult:
    return UnitResult(
        payload={"val": val},
        mode="exact",
        quality={"confidence": 0.9, "warnings": [], "flags": []},
        vectors=[VectorOut(slot="page", data=[1.0, 0.0, 0.0, 0.0], dim=4)],
        artifacts=[ArtifactOut(kind="mask", data=b"mask-bytes", content_type="application/octet-stream", ext="bin")],
    )


class FeatureStoreReclaimTests(unittest.IsolatedAsyncioTestCase):
    async def test_retry_after_stale_fence_preserves_single_doc_head_vector_and_artifact_ref(self) -> None:
        db, vec, store = await _setup_store()
        kwargs = dict(
            unit_type="page",
            subject_id="p1",
            subject_digest="a" * 64,
            page_uid="p1",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.siglip2",
            stage_version="1.0.0",
            idempotency_key="idem-reclaim-1",
            result=_result_with_vec_and_art(1),
            vector_table="sf_vec__vis_siglip2__v1",
            run_meta={"job_id": "j1", "fencing_token": 1},
        )
        with self.assertRaises(StaleFenceError):
            await store.commit_feature(**kwargs, fence_check=lambda: False)

        out = await store.commit_feature(**kwargs, fence_check=lambda: True)
        self.assertEqual(out["publish_state"], "published")
        self.assertEqual(out["reclaimed_from"], "rejected")
        self.assertEqual(await db.sf_features.count_documents({"idempotency_key": "idem-reclaim-1"}), 1)
        self.assertEqual(await db.sf_feature_heads.count_documents({"subject_id": "p1", "stage_key": "vis.siglip2"}), 1)
        head = await store.get_current_head(subject_type="page", subject_id="p1", stage_key="vis.siglip2")
        self.assertIsNotNone(head)
        self.assertEqual(head["feature_id"], out["_id"])

        # Vector rows should exist exactly once for idempotency_key, and artifact refs should contain only active feature id
        self.assertEqual(len(vec._tables.get("sf_vec__vis_siglip2__v1", {})), 1)
        art_doc = await db.sf_artifacts.find_one({})
        self.assertIsNotNone(art_doc)
        self.assertEqual(art_doc["refs"], [{"type": "feature", "id": str(out["_id"])}])

    async def test_simulated_crash_between_stage_and_cas_head_flip_recovers_cleanly(self) -> None:
        db, _, store = await _setup_store()
        orig_flip = store._cas_flip_head
        called = {"n": 0}

        async def _flaky_flip(**kw: Any):
            called["n"] += 1
            if called["n"] == 1:
                raise RuntimeError("Simulated crash between Step 3 and Step 5")
            return await orig_flip(**kw)

        kwargs = dict(
            unit_type="page",
            subject_id="p2",
            subject_digest="b" * 64,
            page_uid="p2",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.tone_motion",
            stage_version="1.0.0",
            idempotency_key="idem-crash-1",
            result=UnitResult(payload={"tone": 0.5}, mode="exact", quality={"confidence": 0.9}),
        )
        with patch.object(store, "_cas_flip_head", side_effect=_flaky_flip):
            with self.assertRaises(RuntimeError):
                await store.commit_feature(**kwargs)

        stale_doc = await db.sf_features.find_one({"idempotency_key": "idem-crash-1"})
        self.assertIsNotNone(stale_doc)
        self.assertEqual(stale_doc["publish_state"], "staged")

        with patch.object(store, "_cas_flip_head", side_effect=_flaky_flip):
            out = await store.commit_feature(**kwargs)
        self.assertEqual(out["publish_state"], "published")
        self.assertEqual(out["reclaimed_from"], "staged")
        self.assertEqual(await db.sf_features.count_documents({"idempotency_key": "idem-crash-1"}), 1)

    async def test_young_staged_with_active_chunk_lease_raises_staged_in_flight(self) -> None:
        db, _, store = await _setup_store()
        now = datetime.now(timezone.utc)
        await db.sf_job_chunks.insert_one(
            {
                "job_id": "j-active",
                "chunk_id": "ch-1",
                "state": "running",
                "fencing_token": 11,
                "lease_until": now + timedelta(seconds=60),
            }
        )
        await db.sf_features.insert_one(
            {
                "unit_type": "page",
                "subject_digest": "c" * 64,
                "stage_key": "vis.tone_motion",
                "idempotency_key": "idem-active-1",
                "publish_state": "staged",
                "produced_at": now,
                "run": {"job_id": "j-active", "fencing_token": 11},
            }
        )
        kwargs = dict(
            unit_type="page",
            subject_id="p3",
            subject_digest="c" * 64,
            page_uid="p3",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.tone_motion",
            stage_version="1.0.0",
            idempotency_key="idem-active-1",
            result=UnitResult(payload={"tone": 0.7}, mode="exact", quality={"confidence": 0.9}),
            run_meta={"job_id": "j-new", "fencing_token": 12},
        )
        with self.assertRaises(StagedInFlightError):
            await store.commit_feature(**kwargs)

        # Once the old chunk lease expires, the new owner reclaims and publishes immediately
        await db.sf_job_chunks.update_one(
            {"chunk_id": "ch-1"},
            {"$set": {"lease_until": now - timedelta(seconds=1)}},
        )
        out = await store.commit_feature(**kwargs)
        self.assertEqual(out["publish_state"], "published")

    async def test_concurrent_reclaim_of_rejected_feature_raises_no_duplicate_key_error(self) -> None:
        db, _, store = await _setup_store()
        base = dict(
            unit_type="page",
            subject_id="p4",
            subject_digest="d" * 64,
            page_uid="p4",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.tone_motion",
            stage_version="1.0.0",
            idempotency_key="idem-race-1",
            result=UnitResult(payload={"tone": 0.8}, mode="exact", quality={"confidence": 0.9}),
        )
        with self.assertRaises(StaleFenceError):
            await store.commit_feature(**base, run_meta={"fencing_token": 1}, fence_check=lambda: False)

        # Delay find_one_and_update via yield so both tasks race after hitting DuplicateKeyError
        orig_fau = db.sf_features.find_one_and_update

        async def _yielding_fau(*args: Any, **kwargs: Any):
            await asyncio.sleep(0)
            return await orig_fau(*args, **kwargs)

        with patch.object(db.sf_features, "find_one_and_update", side_effect=_yielding_fau):
            results = await asyncio.gather(
                store.commit_feature(**base, run_meta={"fencing_token": 2}),
                store.commit_feature(**base, run_meta={"fencing_token": 3}),
                return_exceptions=True,
            )

        from pymongo.errors import DuplicateKeyError

        for r in results:
            self.assertNotIsInstance(r, DuplicateKeyError)
        published_outs = [r for r in results if isinstance(r, dict) and r.get("publish_state") == "published"]
        self.assertGreaterEqual(len(published_outs), 1)
        self.assertEqual(await db.sf_features.count_documents({"idempotency_key": "idem-race-1"}), 1)
        self.assertEqual(
            await db.sf_feature_heads.count_documents({"subject_id": "p4", "stage_key": "vis.tone_motion"}), 1
        )

    async def test_executor_recovers_unit_after_stale_fence_rejection_on_same_key(self) -> None:
        """Executor: worker A fails fence at commit -> rejected(stale_fence) -> worker B resumes same key cleanly."""
        import hashlib
        from typing import AsyncIterator

        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry
        from backend.services.semantic.stages.base import (
            _STAGE_RUNNERS,
            ExecutionUnit,
            Readiness,
            StageSpec,
            UnitResult,
            register_stage,
        )

        saved_runners = dict(_STAGE_RUNNERS)
        try:
            db = InMemoryAsyncDB()
            await db.sf_features.create_index(
                [("subject_digest", 1), ("stage_key", 1), ("idempotency_key", 1)], unique=True
            )
            await db.sf_feature_heads.create_index(
                [("subject_type", 1), ("subject_id", 1), ("stage_key", 1)], unique=True
            )
            minio = InMemoryMinioService()
            raw = b"fake-png-af01"
            sha = hashlib.sha256(raw).hexdigest()
            minio.put_object_bytes("pages/c-af1/1.png", raw, "image/png")
            await db.mangas.insert_one({"_id": "m-af1", "title": "AF1 Manga"})
            await db.chapters.insert_one(
                {
                    "_id": "c-af1",
                    "manga_id": "m-af1",
                    "pages": [
                        {"page_uid": "u-af1-1", "page_number": 1, "object_key": "pages/c-af1/1.png", "sha256": sha}
                    ],
                    "pages_revision": 1,
                }
            )
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": "u-af1-1",
                    "manga_id": "m-af1",
                    "chapter_id": "c-af1",
                    "content_sha256": sha,
                    "status": "ELIGIBLE",
                    "effective_eligible": True,
                    "effective_status": "ELIGIBLE",
                    "is_stale": False,
                }
            )
            reg = StageRegistry(
                [
                    StageSpec(
                        key="test.af1",
                        version="1.0.0",
                        title="AF1 Stage",
                        scope="page",
                        phase=2,
                        runtime="inline",
                        min_profile="cpu",
                    )
                ]
            )

            @register_stage("test.af1")
            class _StageAF1:
                async def readiness(self, ctx: Any) -> Readiness:
                    return Readiness(status="ready", mode="exact")

                async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                    for u in units:
                        yield UnitResult(unit_id=u.unit_id, payload={"ok": True}, mode="exact")

            sem = SemanticSettings(enabled=True, profile="cpu", lease_seconds_cpu=30)
            planner = SemanticJobPlanner(
                db, minio_svc=minio, registry=reg, registered_stages={"test.af1"}, sem_settings=sem
            )
            plan = await planner.plan_job(
                selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-af1-1"]}]},
                stages_requested=["test.af1"],
                dry_run=False,
            )
            exec_a = SemanticJobExecutor(db, minio_svc=minio, registry=reg, sem_settings=sem, worker_id="w-a")
            t0 = datetime.now(timezone.utc)
            chunk = await exec_a.claim_next_chunk(plan.job_id, "test.af1", now=t0)
            assert chunk is not None

            # Worker A fails fence during commit (simulated stale_fence rejection on same idempotency_key)
            await exec_a._still_owns_chunk(plan.job_id, chunk["chunk_id"], int(chunk["fencing_token"]))
            with patch.object(exec_a.feature_store, "commit_feature", side_effect=StaleFenceError("stale_fence")):
                with self.assertRaises(StaleFenceError):
                    await exec_a.execute_single_unit_in_chunk(plan.job_id, chunk, "u-af1-1")
            await db.sf_features.insert_one(
                {
                    "unit_type": "page",
                    "subject_digest": sha,
                    "stage_key": "test.af1",
                    "idempotency_key": (await db.sf_stage_runs.find_one({"unit_id": "u-af1-1"}))["idempotency_key"],
                    "publish_state": "rejected",
                    "stale_reason": "stale_fence",
                }
            )

            # Recover & let worker B finish the exact same unit despite existing rejected doc
            recovered = await exec_a.recover_stuck_chunks(now=t0 + timedelta(seconds=60))
            self.assertEqual(recovered, 1)
            exec_b = SemanticJobExecutor(db, minio_svc=minio, registry=reg, sem_settings=sem, worker_id="w-b")
            res = await exec_b.run_job(plan.job_id)
            self.assertEqual(res["state"], "completed")
            self.assertEqual(
                await db.sf_feature_heads.count_documents({"subject_id": "u-af1-1", "stage_key": "test.af1"}), 1
            )
        finally:
            _STAGE_RUNNERS.clear()
            _STAGE_RUNNERS.update(saved_runners)

    async def test_held_branch_evaluates_async_fence_and_rejects_when_stale(self) -> None:
        """AF-02: HELD commits must evaluate async fence_check and reject instead of persisting held."""
        db, _, store = await _setup_store()
        calls = {"n": 0}

        async def _stale() -> bool:
            calls["n"] += 1
            return False

        with self.assertRaises(StaleFenceError):
            await store.commit_feature(
                unit_type="page",
                subject_id="p-held-fence",
                subject_digest="e" * 64,
                page_uid="p-held-fence",
                manga_id="m1",
                chapter_id="c1",
                stage_key="vlm.page",
                stage_version="1.0.0",
                idempotency_key="idem-held-fence",
                result=UnitResult(payload={"panels": []}, mode="exact", quality={"confidence": 0.4}),
                fence_check=_stale,
                target_publish_state="held",
            )
        self.assertEqual(calls["n"], 1)
        doc = await db.sf_features.find_one({"idempotency_key": "idem-held-fence"})
        self.assertIsNotNone(doc)
        self.assertEqual(doc["publish_state"], "rejected")
        self.assertEqual(doc["stale_reason"], "stale_fence")

    async def test_executor_fence_checked_after_vector_write_when_token_changes_mid_commit(self) -> None:
        """AF-02: token swap after vector_store.upsert must fail fence before head flip and mark RETRYABLE_FAILED."""
        import hashlib
        from typing import AsyncIterator

        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry
        from backend.services.semantic.stages.base import (
            _STAGE_RUNNERS,
            ExecutionUnit,
            Readiness,
            StageSpec,
            UnitResult,
            register_stage,
        )

        saved_runners = dict(_STAGE_RUNNERS)
        try:
            db = InMemoryAsyncDB()
            await db.sf_features.create_index(
                [("subject_digest", 1), ("stage_key", 1), ("idempotency_key", 1)], unique=True
            )
            await db.sf_feature_heads.create_index(
                [("subject_type", 1), ("subject_id", 1), ("stage_key", 1)], unique=True
            )
            minio = InMemoryMinioService()
            raw = b"fake-png-af02"
            sha = hashlib.sha256(raw).hexdigest()
            minio.put_object_bytes("pages/c-af2/1.png", raw, "image/png")
            await db.mangas.insert_one({"_id": "m-af2", "title": "AF2 Manga"})
            await db.chapters.insert_one(
                {
                    "_id": "c-af2",
                    "manga_id": "m-af2",
                    "pages": [
                        {"page_uid": "u-af2-1", "page_number": 1, "object_key": "pages/c-af2/1.png", "sha256": sha}
                    ],
                    "pages_revision": 1,
                }
            )
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": "u-af2-1",
                    "manga_id": "m-af2",
                    "chapter_id": "c-af2",
                    "content_sha256": sha,
                    "status": "ELIGIBLE",
                    "effective_eligible": True,
                    "effective_status": "ELIGIBLE",
                    "is_stale": False,
                }
            )
            reg = StageRegistry(
                [
                    StageSpec(
                        key="test.af2",
                        version="1.0.0",
                        title="AF2 Stage",
                        scope="page",
                        phase=2,
                        runtime="inline",
                        min_profile="cpu",
                    )
                ]
            )

            @register_stage("test.af2")
            class _StageAF2:
                async def readiness(self, ctx: Any) -> Readiness:
                    return Readiness(status="ready", mode="exact")

                async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                    for u in units:
                        yield UnitResult(
                            unit_id=u.unit_id,
                            payload={"ok": True},
                            mode="exact",
                            vectors=[VectorOut(slot="page", data=[1.0, 0.0], dim=2)],
                        )

            sem = SemanticSettings(enabled=True, profile="cpu")
            planner = SemanticJobPlanner(
                db, minio_svc=minio, registry=reg, registered_stages={"test.af2"}, sem_settings=sem
            )
            plan = await planner.plan_job(
                selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-af2-1"]}]},
                stages_requested=["test.af2"],
                dry_run=False,
            )
            self.assertTrue(plan.ok)
            vec = InMemoryVectorStore()
            executor = SemanticJobExecutor(
                db, minio_svc=minio, registry=reg, sem_settings=sem, vector_store=vec, worker_id="w-old"
            )
            chunk = await executor.claim_next_chunk(plan.job_id, "test.af2")
            assert chunk is not None

            orig_upsert = vec.upsert

            async def _swap_token_during_vector_write(table: str, rows: Any) -> None:
                await orig_upsert(table, rows)
                await db.sf_job_chunks.update_one(
                    {"chunk_id": chunk["chunk_id"]},
                    {"$set": {"fencing_token": 999}},
                )

            with patch.object(vec, "upsert", side_effect=_swap_token_during_vector_write):
                with self.assertRaises(StaleFenceError):
                    await executor.execute_single_unit_in_chunk(plan.job_id, chunk, "u-af2-1")

            self.assertEqual(
                await db.sf_feature_heads.count_documents({"subject_id": "u-af2-1", "stage_key": "test.af2"}), 0
            )
            run_doc = await db.sf_stage_runs.find_one({"unit_id": "u-af2-1", "stage_key": "test.af2"})
            self.assertIsNotNone(run_doc)
            self.assertEqual(run_doc.get("state") or run_doc.get("status"), "RETRYABLE_FAILED")
        finally:
            _STAGE_RUNNERS.clear()
            _STAGE_RUNNERS.update(saved_runners)
