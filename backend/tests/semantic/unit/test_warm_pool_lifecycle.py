"""BF-01 / BF-02 — Đặt vào backend/tests/semantic/unit/. PHẢI ĐỎ trên code hiện tại, XANH sau khi sửa.

BF-01: phiên runtime 'warm' không bao giờ được đóng khi worker tắt / hết job / quá idle TTL (VRAM bị giữ,
       khóa GPU đã nhả).  BF-02: acquire() với session_key khác sẽ drop() phiên đang được dùng bởi coroutine khác.
"""

from __future__ import annotations

import asyncio
import unittest
from unittest import mock


class _FakeProc:
    def __init__(self, pid: int) -> None:
        self.pid = pid
        self.returncode = None
        self.stdin = None


class WarmPoolLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_worker_shutdown_closes_warm_sessions(self):
        """BF-01a: on_shutdown của worker phải đóng phiên warm (không chỉ đóng Redis/Mongo)."""
        from backend.tasks import semantic_worker

        with (
            mock.patch(
                "backend.services.semantic.stages.subprocess_stage.close_warm_runtime_sessions",
                new=mock.AsyncMock(),
            ) as closer,
            mock.patch.object(semantic_worker, "close_redis_pool", new=mock.AsyncMock()),
            mock.patch.object(semantic_worker, "close_mongo_connection", new=mock.AsyncMock()),
        ):
            await semantic_worker.release_resources({})
        closer.assert_awaited()

    async def test_idle_warm_session_is_reaped_without_new_acquire(self):
        """BF-01b: quá idle TTL, phiên warm phải tự bị đóng (reaper), không chờ lần acquire kế tiếp."""
        from backend.services.semantic.stages import subprocess_stage as ss

        pool = ss.WarmRuntimeSessionPool()
        loop = asyncio.get_running_loop()
        entry = ss._WarmWorkerEntry(
            py_exe="py", session_key=("k", ()), proc=_FakeProc(4242), loop=loop, loop_id=id(loop), last_used=0.0
        )
        pool._entry = entry
        reaper = getattr(pool, "reap_idle", None)
        self.assertIsNotNone(reaper, "WarmRuntimeSessionPool cần reap_idle(idle_ttl_s) + tác vụ nền gọi định kỳ")
        with mock.patch.object(ss, "_kill_process_tree"), mock.patch.object(ss, "_close_proc_transports"):
            await reaper(idle_ttl_s=1.0)
        self.assertIsNone(pool.active_pid)

    async def test_acquire_does_not_evict_entry_in_use_by_another_coroutine(self):
        """BF-02: entry đang bị giữ (io_lock) bởi coroutine A không được bị coroutine B (key khác) drop/kill."""
        from backend.services.semantic.stages import subprocess_stage as ss

        pool = ss.WarmRuntimeSessionPool()
        loop = asyncio.get_running_loop()
        proc = _FakeProc(5151)
        entry = ss._WarmWorkerEntry(
            py_exe="py", session_key=("A", ()), proc=proc, loop=loop, loop_id=id(loop), last_used=1e12
        )
        pool._entry = entry
        killed: list[int] = []
        with (
            mock.patch.object(ss, "_kill_process_tree", side_effect=lambda pid: killed.append(pid)),
            mock.patch.object(ss, "_close_proc_transports"),
            mock.patch("asyncio.create_subprocess_exec", new=mock.AsyncMock(return_value=_FakeProc(6262))),
        ):
            async with entry.io_lock:  # coroutine A đang chạy chunk trên phiên này
                task = asyncio.create_task(
                    pool.acquire(py_exe="py", session_key=("B", ()), env_vars={}, idle_ttl_s=120.0)
                )
                await asyncio.sleep(0.05)
                self.assertNotIn(5151, killed, "tiến trình đang được dùng đã bị kill bởi acquire() khác key")
                task.cancel()
                with self.assertRaises((asyncio.CancelledError, Exception)):
                    await task


if __name__ == "__main__":
    unittest.main()
