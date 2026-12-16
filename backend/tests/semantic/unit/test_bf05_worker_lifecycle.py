"""TDD tests for BF-05: worker duplicate prevention & detached lifecycle isolation."""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx

from backend.config import Settings
from backend.main import app


class WorkerLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_start_checked_rejects_external_worker_with_409(self) -> None:
        from backend.services.semantic.worker_manager import SemanticWorkerManager, WorkerAlreadyRunningError

        fake_redis = MagicMock()
        fake_redis.keys = AsyncMock(return_value=["arq:health-check:arq:semantic:1"])
        mgr = SemanticWorkerManager()

        with self.assertRaises(WorkerAlreadyRunningError):
            await mgr.start_checked(redis_client=fake_redis)

        fake_settings = Settings(_env_file=None, semantic_enabled=True)
        with (
            patch("backend.routers.semantic.settings", fake_settings),
            patch("backend.services.semantic.config.settings", fake_settings),
            patch(
                "backend.routers.semantic.semantic_worker_manager.start_checked",
                side_effect=WorkerAlreadyRunningError("Worker đang chạy bên ngoài"),
            ),
        ):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000"
            ) as client:
                res = await client.post("/api/semantic/worker/start")
                self.assertEqual(res.status_code, 409)
                self.assertEqual(res.json()["detail"]["code"], "WORKER_ALREADY_RUNNING")

    def test_start_spawns_detached_process_group_and_writes_pid_file(self) -> None:
        from backend.services.semantic.worker_manager import SemanticWorkerManager

        with tempfile.TemporaryDirectory() as tmp:
            pid_file = Path(tmp) / "managed-worker.json"
            mgr = SemanticWorkerManager(pid_file=pid_file)
            fake_proc = MagicMock()
            fake_proc.pid = 51515
            fake_proc.poll.return_value = None
            fake_proc.stdout = None

            with patch("subprocess.Popen", return_value=fake_proc) as popen_mock:
                res1 = mgr.start()
                self.assertTrue(res1["running"])
                self.assertFalse(res1["already_running"])
                self.assertTrue(res1["managed"])
                self.assertTrue(pid_file.is_file())

                kwargs = popen_mock.call_args.kwargs
                if os.name == "nt":
                    self.assertEqual(kwargs.get("creationflags"), subprocess.CREATE_NEW_PROCESS_GROUP)
                else:
                    self.assertTrue(kwargs.get("start_new_session"))

                # Second call does not spawn duplicate
                res2 = mgr.start()
                self.assertTrue(res2["already_running"])
                self.assertEqual(popen_mock.call_count, 1)

                mgr.stop()
                self.assertFalse(pid_file.exists())

    def test_stop_only_stops_managed_worker_not_external(self) -> None:
        from backend.services.semantic.worker_manager import SemanticWorkerManager

        mgr = SemanticWorkerManager()
        res_ext = mgr.stop()
        self.assertFalse(res_ext["running"])
        self.assertFalse(res_ext["stopped"])
        self.assertFalse(res_ext["managed"])
        self.assertIsNone(res_ext["pid"])

        fake_proc = MagicMock()
        fake_proc.pid = 61616
        fake_proc.poll.return_value = None
        fake_proc.stdout = None
        with patch("subprocess.Popen", return_value=fake_proc):
            mgr.start()
            res_stop = mgr.stop()
        self.assertTrue(res_stop["stopped"])
        self.assertTrue(res_stop["managed"])
        self.assertEqual(res_stop["pid"], 61616)
        fake_proc.terminate.assert_called_once()
