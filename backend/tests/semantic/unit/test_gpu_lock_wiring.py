"""Unit & wiring tests for AF-03: SemanticGpuLock in GPU subprocess execution, heartbeat, translation guard, and CPU bypass."""

from __future__ import annotations

import asyncio
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

from PIL import Image

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class _FakeTimedRedis:
    """Fake async Redis enforcing key TTL expiry so lost-heartbeat tests work accurately."""

    def __init__(self, clock: list[float]) -> None:
        self._kv: dict[str, tuple[str, float | None]] = {}
        self._clock = clock

    def _purge(self, key: str) -> None:
        item = self._kv.get(key)
        if item is not None and item[1] is not None and self._clock[0] >= item[1]:
            del self._kv[key]

    async def set(self, key: str, value: str, *, nx: bool = False, px: int | None = None):
        self._purge(key)
        if nx and key in self._kv:
            return False
        exp = (self._clock[0] + px / 1000.0) if px is not None else None
        self._kv[key] = (value, exp)
        return True

    async def get(self, key: str):
        self._purge(key)
        item = self._kv.get(key)
        return item[0] if item else None

    async def eval(self, script: str, numkeys: int, *keys_and_args):
        key = keys_and_args[0]
        owner = keys_and_args[1]
        self._purge(key)
        item = self._kv.get(key)
        if item is None or item[0] != owner:
            return 0
        if "pexpire" in script:
            px = int(keys_and_args[2])
            self._kv[key] = (owner, self._clock[0] + px / 1000.0)
            return 1
        if "del" in script:
            del self._kv[key]
            return 1
        return 0


class GpuLockWiringTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_gpu_subprocess_runs_are_serialized(self) -> None:
        from backend.services.semantic.stages.subprocess_stage import SubprocessStageRunner

        clock = [100.0]
        redis = _FakeTimedRedis(clock)
        db = InMemoryAsyncDB()
        timeline: list[tuple[str, str]] = []

        class _FakeProc:
            def __init__(self, tag: str) -> None:
                self.pid = 1234
                self.tag = tag
                self.stdin = self
                self.stdout = self
                self.stderr = self
                self._lines = [
                    b'EVENT:{"type":"unit_result","unit_id":"u1","mode":"model","payload":{"ok":1}}\n',
                    b"",
                ]

            def write(self, data: bytes) -> None:
                _ = data

            async def drain(self) -> None:
                return None

            def close(self) -> None:
                return None

            async def readline(self) -> bytes:
                if len(self._lines) == 2:
                    timeline.append((self.tag, "session_start"))
                    await asyncio.sleep(0.06)
                return self._lines.pop(0)

            async def read(self) -> bytes:
                return b""

            async def wait(self) -> int:
                timeline.append((self.tag, "session_end"))
                return 0

        counter = {"n": 0}

        async def _fake_exec(*args: Any, **kwargs: Any):
            counter["n"] += 1
            return _FakeProc(f"run{counter['n']}")

        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "p.png"
            Image.new("RGB", (32, 32), (255, 255, 255)).save(img_path)
            mdir = Path(tmp) / "m"
            mdir.mkdir()
            (mdir / "manifest.json").write_text("{}", encoding="utf-8")

            runner = SubprocessStageRunner(
                stage_key="vis.siglip2",
                stage_version="1.0.0",
                models=[{"model_key": "siglip2_so400m_naflex", "dir": str(mdir), "weights_sha256": "a" * 64}],
            )
            unit = ExecutionUnit(unit_id="u1", page_uid="u1", image_path=str(img_path))
            sem = SemanticSettings(
                enabled=True,
                gpu_concurrency=1,
                gpu_lock_timeout_s=5.0,
                runtime_keep_warm=False,
            )

            async def _run_one():
                out = []
                async for item in runner.run([unit], {"db": db, "redis_client": redis, "sem_settings": sem}):
                    out.append(item)
                return out

            with patch("asyncio.create_subprocess_exec", side_effect=_fake_exec):
                await asyncio.gather(_run_one(), _run_one())

        # Sessions must strictly serialize: start1 -> end1 -> start2 -> end2
        self.assertEqual(
            [ev for _, ev in timeline],
            ["session_start", "session_end", "session_start", "session_end"],
        )
        self.assertIsNone(await redis.get("semantic:gpu_lock"))

    async def test_lock_released_on_exception_and_cancellation(self) -> None:
        from backend.services.semantic.stages.subprocess_stage import RuntimeProtocolError, SubprocessStageRunner

        clock = [100.0]
        redis = _FakeTimedRedis(clock)
        db = InMemoryAsyncDB()
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "p.png"
            Image.new("RGB", (32, 32), (255, 255, 255)).save(img_path)
            mdir = Path(tmp) / "m"
            mdir.mkdir()
            (mdir / "manifest.json").write_text("{}", encoding="utf-8")

            runner = SubprocessStageRunner(
                stage_key="vis.siglip2",
                stage_version="1.0.0",
                models=[{"model_key": "siglip2_so400m_naflex", "dir": str(mdir), "weights_sha256": "a" * 64}],
            )
            unit = ExecutionUnit(unit_id="u1", page_uid="u1", image_path=str(img_path))
            sem = SemanticSettings(enabled=True, gpu_concurrency=1, gpu_lock_timeout_s=2.0)

            async def _crash_exec(*args: Any, **kwargs: Any):
                raise RuntimeError("boom")

            with patch("asyncio.create_subprocess_exec", side_effect=_crash_exec):
                with self.assertRaises(RuntimeError):
                    async for _ in runner.run([unit], {"db": db, "redis_client": redis, "sem_settings": sem}):
                        pass
            self.assertIsNone(await redis.get("semantic:gpu_lock"))

            class _SlowProc:
                pid = 5678
                stdin = stdout = stderr = None

                def __init__(self) -> None:
                    self.stdin = self
                    self.stdout = self
                    self.stderr = self

                def write(self, data: bytes) -> None:
                    return None

                async def drain(self) -> None:
                    return None

                def close(self) -> None:
                    return None

                async def readline(self) -> bytes:
                    await asyncio.sleep(5.0)
                    return b""

                async def read(self) -> bytes:
                    return b""

                async def wait(self) -> int:
                    return 0

            async def _slow_exec(*args: Any, **kwargs: Any):
                return _SlowProc()

            with (
                patch("asyncio.create_subprocess_exec", side_effect=_slow_exec),
                patch("backend.services.semantic.stages.subprocess_stage._kill_process_tree"),
            ):

                async def _consume():
                    async for _ in runner.run([unit], {"db": db, "redis_client": redis, "sem_settings": sem}):
                        pass

                task = asyncio.create_task(_consume())
                await asyncio.sleep(0.05)
                self.assertIsNotNone(await redis.get("semantic:gpu_lock"))
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task
            self.assertIsNone(await redis.get("semantic:gpu_lock"))
            _ = RuntimeProtocolError

    async def test_lost_heartbeat_expires_lock_for_next_owner(self) -> None:
        from backend.services.semantic.orchestrator.gpu_lock import SemanticGpuLock

        clock = [100.0]
        redis = _FakeTimedRedis(clock)
        l1 = SemanticGpuLock(redis_client=redis, owner="w1", ttl_ms=1000)
        l2 = SemanticGpuLock(redis_client=redis, owner="w2", ttl_ms=1000)

        self.assertTrue(await l1.acquire(timeout_s=0.1))
        clock[0] += 1.5  # simulate dead heartbeat beyond TTL
        self.assertTrue(await l2.acquire(timeout_s=0.1))
        self.assertFalse(await l1.release())
        self.assertTrue(await l2.release())

    async def test_translation_running_triggers_gpu_busy_and_cpu_stage_skips_lock(self) -> None:
        from backend.services.semantic.orchestrator.gpu_lock import GpuBusyError, stage_requires_gpu_lock
        from backend.services.semantic.stages.subprocess_stage import SubprocessStageRunner

        clock = [100.0]
        redis = _FakeTimedRedis(clock)
        db = InMemoryAsyncDB()
        await db.translation_jobs.insert_one({"job_id": "tr-live", "state": "running"})

        # Register a CPU subprocess stage transiently vs GPU stage check
        self.assertTrue(stage_requires_gpu_lock("vis.siglip2"))
        self.assertFalse(stage_requires_gpu_lock("cur.t1_stats"))

        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "p.png"
            Image.new("RGB", (32, 32), (255, 255, 255)).save(img_path)
            mdir = Path(tmp) / "m"
            mdir.mkdir()
            (mdir / "manifest.json").write_text("{}", encoding="utf-8")

            runner = SubprocessStageRunner(
                stage_key="vis.siglip2",
                stage_version="1.0.0",
                models=[{"model_key": "siglip2_so400m_naflex", "dir": str(mdir), "weights_sha256": "a" * 64}],
            )
            unit = ExecutionUnit(unit_id="u1", page_uid="u1", image_path=str(img_path))
            sem = SemanticSettings(
                enabled=True, respect_translation_gpu=True, gpu_concurrency=1, gpu_lock_timeout_s=0.1
            )
            with self.assertRaises(GpuBusyError):
                async for _ in runner.run([unit], {"db": db, "redis_client": redis, "sem_settings": sem}):
                    pass

            # CPU subprocess stage must NOT acquire GPU lock even when translation job is running!
            cpu_runner = SubprocessStageRunner(stage_key="test.echo", stage_version="1.0.0")
            items = []
            async for item in cpu_runner.run(
                [unit],
                {"db": db, "redis_client": redis, "sem_settings": sem, "config": {"_test_echo": True}},
            ):
                items.append(item)
            self.assertEqual(len(items), 1)

    async def test_gpu_concurrency_slots_and_executor_gpu_busy_mapping(self) -> None:
        from backend.services.semantic.orchestrator.gpu_lock import GpuBusyError, SemanticGpuLock

        clock = [100.0]
        redis = _FakeTimedRedis(clock)
        l1 = SemanticGpuLock(redis_client=redis, owner="w1", ttl_ms=2000, concurrency=2)
        l2 = SemanticGpuLock(redis_client=redis, owner="w2", ttl_ms=2000, concurrency=2)
        l3 = SemanticGpuLock(redis_client=redis, owner="w3", ttl_ms=2000, concurrency=2)

        self.assertTrue(await l1.acquire(timeout_s=0.1))
        self.assertTrue(await l2.acquire(timeout_s=0.1))
        self.assertFalse(await l3.acquire(timeout_s=0.05))
        self.assertTrue(await l1.release())
        self.assertTrue(await l3.acquire(timeout_s=0.1))
        self.assertTrue(await l2.release())
        self.assertTrue(await l3.release())

        # Executor maps GpuBusyError to RETRYABLE_FAILED(GPU_BUSY)
        import hashlib
        from typing import AsyncIterator

        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry
        from backend.services.semantic.stages.base import _STAGE_RUNNERS, Readiness, StageSpec, register_stage
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryMinioService

        saved = dict(_STAGE_RUNNERS)
        try:
            db = InMemoryAsyncDB()
            minio = InMemoryMinioService()
            raw = b"gpu-busy-img"
            sha = hashlib.sha256(raw).hexdigest()
            minio.put_object_bytes("pages/c-gb/1.png", raw, "image/png")
            await db.mangas.insert_one({"_id": "m-gb", "title": "GB"})
            await db.chapters.insert_one(
                {
                    "_id": "c-gb",
                    "manga_id": "m-gb",
                    "pages": [
                        {"page_uid": "u-gb-1", "page_number": 1, "object_key": "pages/c-gb/1.png", "sha256": sha}
                    ],
                    "pages_revision": 1,
                }
            )
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": "u-gb-1",
                    "manga_id": "m-gb",
                    "chapter_id": "c-gb",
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
                        key="test.gpu_busy",
                        version="1.0.0",
                        title="GPU Busy",
                        scope="page",
                        phase=2,
                        runtime="subprocess",
                        min_profile="gpu6",
                    )
                ]
            )

            @register_stage("test.gpu_busy")
            class _GpuBusyStage:
                async def readiness(self, ctx: Any) -> Readiness:
                    return Readiness(status="ready", mode="model")

                async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[Any]:
                    raise GpuBusyError("GPU_BUSY: occupied")
                    yield  # pragma: no cover

            sem = SemanticSettings(enabled=True, profile="gpu6")
            planner = SemanticJobPlanner(
                db, minio_svc=minio, registry=reg, registered_stages={"test.gpu_busy"}, sem_settings=sem
            )
            plan = await planner.plan_job(
                selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-gb-1"]}]},
                stages_requested=["test.gpu_busy"],
                dry_run=False,
            )
            executor = SemanticJobExecutor(db, minio_svc=minio, registry=reg, sem_settings=sem)
            out = await executor.run_job(plan.job_id)
            self.assertEqual(out["state"], "failed")
            run_doc = await db.sf_stage_runs.find_one({"unit_id": "u-gb-1", "stage_key": "test.gpu_busy"})
            self.assertIsNotNone(run_doc)
            self.assertEqual(run_doc.get("state") or run_doc.get("status"), "RETRYABLE_FAILED")
            self.assertEqual((run_doc.get("error") or {}).get("code"), "GPU_BUSY")
        finally:
            _STAGE_RUNNERS.clear()
            _STAGE_RUNNERS.update(saved)
