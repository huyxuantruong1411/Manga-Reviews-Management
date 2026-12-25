"""TDD tests for graceful SSE shutdown/disconnect handling and Windows worker tree stop."""

from __future__ import annotations

import asyncio
import signal
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch


class _FakeRequest:
    def __init__(self, disconnected: bool = False) -> None:
        self.is_disconnected = AsyncMock(return_value=disconnected)


class _FakeDb:
    def __init__(self) -> None:
        self.sf_jobs = MagicMock()
        self.sf_jobs.find_one = AsyncMock(return_value={"job_id": "job-1", "state": "running", "progress": {}})

    def __getitem__(self, name: str):
        return getattr(self, name)


class _DummyPopen(subprocess.Popen):
    """Subclass of subprocess.Popen that does not spawn an OS process."""

    def __init__(self, pid: int = 42424) -> None:
        self.pid = pid
        self.stdout = None
        self._terminated = False

    def poll(self):
        return None if not self._terminated else 0

    def wait(self, timeout: float | None = None):
        _ = timeout
        self._terminated = True
        return 0

    def terminate(self) -> None:
        self._terminated = True

    def kill(self) -> None:
        self._terminated = True


class ShutdownCoordinatorTests(unittest.IsolatedAsyncioTestCase):
    def tearDown(self) -> None:
        from backend.core.shutdown import reset_shutdown_signal, restore_shutdown_signal_hooks

        restore_shutdown_signal_hooks()
        reset_shutdown_signal()

    def test_shutdown_signal_state_and_handler_chaining(self) -> None:
        from backend.core.shutdown import (
            install_shutdown_signal_hooks,
            is_shutting_down,
            mark_shutting_down,
            reset_shutdown_signal,
            restore_shutdown_signal_hooks,
        )

        reset_shutdown_signal()
        self.assertFalse(is_shutting_down())
        mark_shutting_down()
        self.assertTrue(is_shutting_down())
        reset_shutdown_signal()
        self.assertFalse(is_shutting_down())

        called: list[int] = []
        orig_handler = signal.getsignal(signal.SIGINT)

        def prev_handler(signum, frame):
            _ = frame
            called.append(signum)

        try:
            signal.signal(signal.SIGINT, prev_handler)
            install_shutdown_signal_hooks(force=True)
            current = signal.getsignal(signal.SIGINT)
            self.assertIsNot(current, prev_handler)
            self.assertTrue(callable(current))

            current(signal.SIGINT, None)
            self.assertTrue(is_shutting_down())
            self.assertEqual(called, [signal.SIGINT])

            restore_shutdown_signal_hooks()
            self.assertIs(signal.getsignal(signal.SIGINT), prev_handler)
        finally:
            restore_shutdown_signal_hooks()
            signal.signal(signal.SIGINT, orig_handler)
            reset_shutdown_signal()

    async def test_stream_activity_sse_exits_on_shutdown_and_disconnect(self) -> None:
        from backend.core.shutdown import mark_shutting_down, reset_shutdown_signal
        from backend.services.semantic.orchestrator.events import SemanticEventBroker

        broker = SemanticEventBroker()

        # Case 1: Global shutdown triggered
        reset_shutdown_signal()
        try:
            with patch("backend.services.semantic.orchestrator.events.get_redis_client", AsyncMock(return_value=None)):

                async def _consume_shutdown() -> list[str]:
                    frames: list[str] = []
                    async for frame in broker.stream_activity_sse(heartbeat_sec=30.0):
                        frames.append(frame)
                        mark_shutting_down()
                    return frames

                frames = await asyncio.wait_for(_consume_shutdown(), timeout=1.5)
                self.assertGreaterEqual(len(frames), 1)
                self.assertIn('"type": "snapshot"', frames[0])
        finally:
            reset_shutdown_signal()

        # Case 2: Client disconnects
        reset_shutdown_signal()
        try:
            req = _FakeRequest(disconnected=True)
            with patch("backend.services.semantic.orchestrator.events.get_redis_client", AsyncMock(return_value=None)):

                async def _consume_disconnect() -> list[str]:
                    return [frame async for frame in broker.stream_activity_sse(heartbeat_sec=30.0, request=req)]

                frames = await asyncio.wait_for(_consume_disconnect(), timeout=1.5)
                self.assertGreaterEqual(len(frames), 1)
                req.is_disconnected.assert_awaited()
        finally:
            reset_shutdown_signal()

    async def test_stream_sse_job_exits_on_shutdown_and_disconnect(self) -> None:
        from backend.core.shutdown import mark_shutting_down, reset_shutdown_signal
        from backend.services.semantic.orchestrator.events import SemanticEventBroker

        broker = SemanticEventBroker()
        fake_db = _FakeDb()

        # Case 1: Global shutdown triggered
        reset_shutdown_signal()
        try:
            with patch("backend.services.semantic.orchestrator.events.get_redis_client", AsyncMock(return_value=None)):

                async def _consume_shutdown() -> list[str]:
                    frames: list[str] = []
                    async for frame in broker.stream_sse(fake_db, "job-1", heartbeat_sec=30.0):
                        frames.append(frame)
                        mark_shutting_down()
                    return frames

                frames = await asyncio.wait_for(_consume_shutdown(), timeout=1.5)
                self.assertGreaterEqual(len(frames), 1)
                self.assertIn('"type": "job_state"', frames[0])
        finally:
            reset_shutdown_signal()

        # Case 2: Client disconnects
        reset_shutdown_signal()
        try:
            req = _FakeRequest(disconnected=True)
            with patch("backend.services.semantic.orchestrator.events.get_redis_client", AsyncMock(return_value=None)):

                async def _consume_disconnect() -> list[str]:
                    return [
                        frame async for frame in broker.stream_sse(fake_db, "job-1", heartbeat_sec=30.0, request=req)
                    ]

                frames = await asyncio.wait_for(_consume_disconnect(), timeout=1.5)
                self.assertGreaterEqual(len(frames), 1)
                req.is_disconnected.assert_awaited()
        finally:
            reset_shutdown_signal()

    async def test_vision_and_external_reviews_sse_exit_on_shutdown_and_disconnect(self) -> None:
        from backend.core.shutdown import mark_shutting_down, reset_shutdown_signal
        from backend.routers.external_reviews import stream_sync_progress
        from backend.routers.vision import stream_global_scan_progress, stream_scan_progress

        # 1. vision.stream_global_scan_progress
        reset_shutdown_signal()
        try:
            q: asyncio.Queue = asyncio.Queue()
            with (
                patch("backend.routers.vision.panel_scanner_service.register_global_queue", return_value=q),
                patch("backend.routers.vision.panel_scanner_service.unregister_global_queue") as unreg,
                patch(
                    "backend.routers.vision.panel_scanner_service.get_global_scan_status",
                    return_value={"status": "idle"},
                ),
            ):
                req = _FakeRequest(disconnected=False)
                resp = await stream_global_scan_progress(request=req)

                async def _run_global() -> list[str]:
                    out = []
                    async for chunk in resp.body_iterator:
                        out.append(chunk if isinstance(chunk, str) else chunk.decode())
                        mark_shutting_down()
                    return out

                chunks = await asyncio.wait_for(_run_global(), timeout=1.5)
                self.assertEqual(len(chunks), 1)
                unreg.assert_called_once_with(q)
        finally:
            reset_shutdown_signal()

        # 2. vision.stream_scan_progress (client disconnect)
        reset_shutdown_signal()
        try:
            q2: asyncio.Queue = asyncio.Queue()
            with (
                patch("backend.routers.vision.panel_scanner_service.register_queue", return_value=q2),
                patch("backend.routers.vision.panel_scanner_service.unregister_queue") as unreg2,
                patch(
                    "backend.routers.vision.panel_scanner_service.get_scan_status",
                    return_value={"status": "scanning"},
                ),
            ):
                req2 = _FakeRequest(disconnected=True)
                resp2 = await stream_scan_progress(request=req2, manga_id="m1")

                async def _run_scan() -> list[str]:
                    return [c if isinstance(c, str) else c.decode() async for c in resp2.body_iterator]

                chunks2 = await asyncio.wait_for(_run_scan(), timeout=1.5)
                self.assertEqual(len(chunks2), 1)
                unreg2.assert_called_once_with("m1", q2)
        finally:
            reset_shutdown_signal()

        # 3. external_reviews.stream_sync_progress (shutdown & disconnect)
        for use_disconnect in (False, True):
            reset_shutdown_signal()
            try:
                q3: asyncio.Queue = asyncio.Queue()
                with (
                    patch(
                        "backend.routers.external_reviews.external_review_service.register_queue",
                        AsyncMock(return_value=q3),
                    ),
                    patch("backend.routers.external_reviews.external_review_service.unregister_queue") as unreg3,
                ):
                    if not use_disconnect:
                        mark_shutting_down()
                    req3 = _FakeRequest(disconnected=use_disconnect)
                    resp3 = await stream_sync_progress(request=req3, manga_id="m2")

                    async def _run_sync(iterator=resp3.body_iterator) -> list[str]:
                        return [c if isinstance(c, str) else c.decode() async for c in iterator]

                    chunks3 = await asyncio.wait_for(_run_sync(), timeout=1.5)
                    self.assertEqual(chunks3, [])
                    unreg3.assert_called_once_with("m2", q3)
            finally:
                reset_shutdown_signal()

    def test_worker_manager_stop_uses_taskkill_tree_on_windows_real_popen(self) -> None:
        from backend.services.semantic.worker_manager import SemanticWorkerManager

        with tempfile.TemporaryDirectory() as tmp:
            pid_file = Path(tmp) / "managed-worker.json"
            mgr = SemanticWorkerManager(pid_file=pid_file)
            dummy_proc = _DummyPopen(pid=54321)
            mgr._proc = dummy_proc
            mgr._write_managed_pid_file(54321)

            with (
                patch("backend.services.semantic.worker_manager.os.name", "nt"),
                patch("backend.services.semantic.worker_manager.subprocess.run") as run_mock,
            ):
                res = mgr.stop()

            self.assertTrue(res["stopped"])
            self.assertEqual(res["pid"], 54321)
            run_mock.assert_called_once()
            cmd = run_mock.call_args.args[0]
            self.assertEqual(cmd, ["taskkill", "/PID", "54321", "/T", "/F"])
            self.assertFalse(pid_file.exists())
