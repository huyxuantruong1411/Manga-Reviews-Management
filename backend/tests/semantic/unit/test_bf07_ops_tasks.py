"""TDD tests for BF-07: durable MongoDB sf_ops_tasks, concurrency=1 model_install, cancel/resume, .part & disk check, GPU lock."""

from __future__ import annotations

import asyncio
import tempfile
import unittest
from collections import namedtuple
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import httpx

from backend.config import Settings
from backend.main import app
from backend.services.semantic.config import SemanticSettings
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB

_DiskUsage = namedtuple("_DiskUsage", ["total", "used", "free"])


class DurableOpsTasksTests(unittest.IsolatedAsyncioTestCase):
    async def test_ops_task_persists_interrupted_on_restart_and_resumes_part_file(self) -> None:
        from backend.services.semantic.ops_service import SemanticOpsRunner

        db = InMemoryAsyncDB()
        with tempfile.TemporaryDirectory() as tmp:
            models_dir = Path(tmp) / "models"
            target_dir = models_dir / "wd_swinv2_v3"
            target_dir.mkdir(parents=True)
            part_file = target_dir / "model.onnx.part"
            part_file.write_bytes(b"partial-weights-prefix")

            now = datetime.now(timezone.utc).isoformat()
            await db["sf_ops_tasks"].insert_one(
                {
                    "task_id": "ops-dead-001",
                    "kind": "model_install",
                    "params": {"model_key": "wd_swinv2_v3", "acknowledge_license": False},
                    "state": "running",
                    "execution_mode": "local_async",
                    "owner_pid": 999999,
                    "attempt": 1,
                    "created_at": now,
                    "started_at": now,
                    "finished_at": None,
                    "result": None,
                    "error": None,
                }
            )

            runner = SemanticOpsRunner()
            recovered = await runner.recover_interrupted_tasks(db=db, process_role="api")
            self.assertEqual(recovered, 1)

            doc = await db["sf_ops_tasks"].find_one({"task_id": "ops-dead-001"})
            assert doc is not None
            self.assertEqual(doc["state"], "interrupted")
            self.assertTrue(doc.get("resumable"))

            sem = SemanticSettings(enabled=True, models_dir=str(models_dir))

            async def _fake_install(self_mgr, model_key: str, *, acknowledge_license: bool = False):
                assert part_file.is_file(), ".part partial download must survive restart for Range resume"
                return {
                    "model_key": model_key,
                    "status": "verified",
                    "revision": "a" * 40,
                    "weights_sha256": "b" * 64,
                    "files": [{"path": "model.onnx"}],
                }

            with patch("backend.services.semantic.ops_service.ModelManager.install_model", new=_fake_install):
                resumed = await runner.resume_task("ops-dead-001", db=db, sem_settings=sem)
                self.assertIn(resumed["state"], {"queued", "running", "succeeded"})
                done = await runner.wait_task("ops-dead-001", timeout_s=5.0)
                self.assertEqual(done["state"], "succeeded")
                self.assertEqual(done["attempt"], 2)

            persisted = await db["sf_ops_tasks"].find_one({"task_id": "ops-dead-001"})
            assert persisted is not None
            self.assertEqual(persisted["state"], "succeeded")

    async def test_concurrent_model_install_rejected_with_conflict(self) -> None:
        from backend.services.semantic.ops_service import OpsTaskConflictError, SemanticOpsRunner

        db = InMemoryAsyncDB()
        gate = asyncio.Event()
        entered = asyncio.Event()

        async def _slow_install(self_mgr, model_key: str, *, acknowledge_license: bool = False):
            entered.set()
            await gate.wait()
            return {"status": "verified", "revision": "a" * 40, "weights_sha256": "b" * 64, "files": []}

        runner = SemanticOpsRunner()
        with patch("backend.services.semantic.ops_service.ModelManager.install_model", new=_slow_install):
            t1 = await runner.start_task(
                "model_install",
                {"model_key": "wd_swinv2_v3", "acknowledge_license": False},
                db=db,
            )
            await asyncio.wait_for(entered.wait(), timeout=3.0)

            with self.assertRaises(OpsTaskConflictError):
                await runner.start_task(
                    "model_install",
                    {"model_key": "bge_m3", "acknowledge_license": False},
                    db=db,
                )

            fake_settings = Settings(_env_file=None, semantic_enabled=True)
            with (
                patch("backend.routers.semantic.settings", fake_settings),
                patch("backend.services.semantic.config.settings", fake_settings),
                patch("backend.routers.semantic.get_db_safe", return_value=db),
                patch("backend.routers.semantic.semantic_ops_runner", runner),
            ):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000"
                ) as client:
                    resp = await client.post("/api/semantic/models/bge_m3/install", json={"acknowledge_license": False})
                    self.assertEqual(resp.status_code, 409)
                    self.assertEqual(resp.json()["detail"]["code"], "OPS_CONCURRENCY_LIMIT")

            gate.set()
            await runner.wait_task(t1["task_id"], timeout_s=5.0)

    async def test_ops_task_cancel_stops_running_task(self) -> None:
        from backend.services.semantic.ops_service import SemanticOpsRunner

        db = InMemoryAsyncDB()
        entered = asyncio.Event()

        async def _blocking_install(self_mgr, model_key: str, *, acknowledge_license: bool = False):
            entered.set()
            await asyncio.sleep(30.0)
            return {}

        runner = SemanticOpsRunner()
        with patch("backend.services.semantic.ops_service.ModelManager.install_model", new=_blocking_install):
            task = await runner.start_task("model_install", {"model_key": "wd_swinv2_v3"}, db=db)
            await asyncio.wait_for(entered.wait(), timeout=3.0)
            cancelled = await runner.cancel_task(task["task_id"], db=db)
            self.assertEqual(cancelled["state"], "cancelled")
            doc = await db["sf_ops_tasks"].find_one({"task_id": task["task_id"]})
            assert doc is not None
            self.assertEqual(doc["state"], "cancelled")

    async def test_disk_space_preflight_blocks_model_install(self) -> None:
        from backend.services.semantic.registry.model_manager import ModelManager, ModelVerificationError

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings(enabled=True, models_dir=tmp)
            mgr = ModelManager(
                sem_settings=sem,
                revision_resolver=lambda *_a: "a" * 40,
                downloader=lambda *_a: [],
            )
            with patch(
                "shutil.disk_usage", return_value=_DiskUsage(total=100_000_000, used=90_000_000, free=10_000_000)
            ):
                with self.assertRaises(ModelVerificationError) as ctx:
                    await mgr.install_model("wd_swinv2_v3")
                self.assertEqual(ctx.exception.code, "INSUFFICIENT_DISK_SPACE")

    async def test_gpu_ops_acquire_semantic_gpu_lock(self) -> None:
        from backend.services.semantic.ops_service import SemanticOpsRunner
        from backend.services.semantic.orchestrator.gpu_lock import SemanticGpuLock

        db = InMemoryAsyncDB()
        sem = SemanticSettings(enabled=True, gpu_lock_timeout_s=0.1)
        runner = SemanticOpsRunner()
        lock = SemanticGpuLock(redis_client=None, owner="external-test-holder", ttl_ms=30_000, db=db)
        acquired = await lock.acquire(timeout_s=1.0)
        self.assertTrue(acquired)
        try:
            with patch("scripts.semantic.bench_warm_session._main_async", return_value={"ok": True}):
                t1 = await runner.start_task(
                    "bench_warm_session",
                    {"stages": "txt.embed", "chunks": 2},
                    db=db,
                    sem_settings=sem,
                )
                done1 = await runner.wait_task(t1["task_id"], timeout_s=5.0)
                self.assertEqual(done1["state"], "failed")
                self.assertIn("GpuBusyError", done1["error"] or "")

            with patch(
                "backend.services.semantic.registry.model_manager.ModelManager.verify_local_model",
                return_value={"status": "verified"},
            ):
                t2 = await runner.start_task(
                    "model_verify",
                    {"model_key": "wd_swinv2_v3", "use_gpu": True},
                    db=db,
                    sem_settings=sem,
                )
                done2 = await runner.wait_task(t2["task_id"], timeout_s=5.0)
                self.assertEqual(done2["state"], "failed")
                self.assertIn("GpuBusyError", done2["error"] or "")
        finally:
            await lock.release()

        # Once released, succeeds cleanly
        with patch("scripts.semantic.bench_warm_session._main_async", return_value={"ok": True}):
            t3 = await runner.start_task(
                "bench_warm_session",
                {"stages": "txt.embed", "chunks": 2},
                db=db,
                sem_settings=sem,
            )
            done3 = await runner.wait_task(t3["task_id"], timeout_s=5.0)
            self.assertEqual(done3["state"], "succeeded")

    async def test_ops_tasks_migration_dry_run_up_down(self) -> None:
        from backend.database.migrations.m_20261214_semantic_ops_tasks import downgrade, upgrade

        db = InMemoryAsyncDB()
        dry = await upgrade(db=db, dry_run=True)
        self.assertTrue(dry["dry_run"])
        self.assertGreaterEqual(len(dry["indexes"]), 4)

        up = await upgrade(db=db, dry_run=False)
        self.assertEqual(up["created"], 4)
        idx_info = await db["sf_ops_tasks"].index_information()
        self.assertIn("sf_ops_tasks_id_uniq", idx_info)

        down = await downgrade(db=db, dry_run=False)
        self.assertGreaterEqual(down["dropped"], 4)
