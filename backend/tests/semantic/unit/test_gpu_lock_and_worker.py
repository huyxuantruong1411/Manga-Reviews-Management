"""Unit tests for Redis GPU lock, translation mutual exclusion, and semantic ARQ worker recovery (SF-010)."""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class _FakeRedis:
    def __init__(self) -> None:
        self._kv: dict[str, str] = {}

    async def set(self, key: str, value: str, *, nx: bool = False, px: int | None = None):
        if nx and key in self._kv:
            return False
        self._kv[key] = value
        return True

    async def get(self, key: str):
        return self._kv.get(key)

    async def eval(self, script: str, numkeys: int, *keys_and_args):
        key = keys_and_args[0]
        owner = keys_and_args[1]
        if "pexpire" in script:
            if self._kv.get(key) == owner:
                return 1
            return 0
        if "del" in script:
            if self._kv.get(key) == owner:
                del self._kv[key]
                return 1
            return 0
        return 0


class GpuLockAndWorkerTests(unittest.IsolatedAsyncioTestCase):
    async def test_gpu_lock_contention_renew_and_owner_release(self):
        from backend.services.semantic.orchestrator.gpu_lock import SemanticGpuLock

        r = _FakeRedis()
        db = InMemoryAsyncDB()
        lock1 = SemanticGpuLock(redis_client=r, owner="w1:j1", ttl_ms=5000, db=db, respect_translation_gpu=True)
        lock2 = SemanticGpuLock(redis_client=r, owner="w2:j2", ttl_ms=5000, db=db, respect_translation_gpu=True)

        self.assertTrue(await lock1.acquire(timeout_s=0.1))
        self.assertFalse(await lock2.acquire(timeout_s=0.05))
        self.assertTrue(await lock1.renew())
        # lock2 cannot release lock1's lock
        self.assertFalse(await lock2.release())
        self.assertTrue(await lock1.release())
        # Now lock2 can acquire
        self.assertTrue(await lock2.acquire(timeout_s=0.1))
        self.assertTrue(await lock2.release())

    async def test_gpu_lock_respects_running_translation_job(self):
        from backend.services.semantic.orchestrator.gpu_lock import SemanticGpuLock

        r = _FakeRedis()
        db = InMemoryAsyncDB()
        await db.translation_jobs.insert_one({"job_id": "tr-1", "state": "running"})
        lock = SemanticGpuLock(redis_client=r, owner="w1:j1", ttl_ms=5000, db=db, respect_translation_gpu=True)
        self.assertFalse(await lock.acquire(timeout_s=0.05))

    async def test_recover_stuck_chunks_and_worker_settings(self):
        from backend.tasks.semantic_worker import WorkerSettings, recover_stuck_chunks, resolve_worker_max_jobs

        self.assertEqual(WorkerSettings.queue_name, "arq:semantic")
        self.assertEqual(WorkerSettings.max_jobs, resolve_worker_max_jobs())
        self.assertGreaterEqual(WorkerSettings.max_jobs, 1)
        self.assertEqual(WorkerSettings.max_tries, 1)

        db = InMemoryAsyncDB()
        expired = datetime.now(timezone.utc) - timedelta(minutes=10)
        stale_staged = datetime.now(timezone.utc) - timedelta(minutes=120)
        future = datetime.now(timezone.utc) + timedelta(minutes=10)
        await db.sf_job_chunks.insert_many(
            [
                {"job_id": "j1", "chunk_id": "c-expired", "state": "running", "lease_until": expired},
                {"job_id": "j1", "chunk_id": "c-active", "state": "running", "lease_until": future},
            ]
        )
        await db.sf_features.insert_one(
            {
                "subject_digest": "a" * 64,
                "stage_key": "vis.tone_motion",
                "publish_state": "staged",
                "produced_at": stale_staged,
                "quality": {},
            }
        )

        report = await recover_stuck_chunks(db=db, staged_ttl_min=60)
        self.assertEqual(report["recovered_chunks"], 1)
        self.assertEqual(report["expired_staged"], 1)

        c_exp = await db.sf_job_chunks.find_one({"chunk_id": "c-expired"})
        c_act = await db.sf_job_chunks.find_one({"chunk_id": "c-active"})
        self.assertEqual(c_exp["state"], "queued")
        self.assertEqual(c_act["state"], "running")
