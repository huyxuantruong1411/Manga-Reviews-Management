"""Additional stress & lifecycle tests for BF-01 & BF-02 (`WarmRuntimeSessionPool`, reaper, end-of-job cleanup)."""

from __future__ import annotations

import asyncio
import random
import unittest
from types import SimpleNamespace
from unittest import mock


class _FakeStdin:
    def __init__(self) -> None:
        self.writes: list[bytes] = []

    def write(self, data: bytes) -> None:
        self.writes.append(data)

    async def drain(self) -> None:
        return None

    def close(self) -> None:
        return None


class _FakeStdout:
    async def readline(self) -> bytes:
        return b""


class _FakeProc:
    _next_pid = 9000

    def __init__(self) -> None:
        _FakeProc._next_pid += 1
        self.pid = _FakeProc._next_pid
        self.returncode: int | None = None
        self.stdin = _FakeStdin()
        self.stdout = _FakeStdout()

    async def wait(self) -> int:
        self.returncode = 0
        return 0


class WarmPoolSerializationAndCleanupTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_alternating_keys_serialize_without_killing_in_use_proc(self) -> None:
        from backend.services.semantic.stages import subprocess_stage as ss

        pool = ss.WarmRuntimeSessionPool()
        killed: list[int] = []
        active_pids: set[int] = set()

        async def _spawn(*args, **kwargs):
            _ = args, kwargs
            return _FakeProc()

        with (
            mock.patch.object(ss, "_kill_process_tree", side_effect=lambda pid: killed.append(pid)),
            mock.patch.object(ss, "_close_proc_transports"),
            mock.patch("asyncio.create_subprocess_exec", side_effect=_spawn),
        ):
            rng = random.Random(42)

            async def _worker(idx: int) -> None:
                key = ("K0" if rng.random() < 0.5 else "K1", (f"m{idx % 3}",))
                entry = await pool.acquire(py_exe="py", session_key=key, env_vars={}, idle_ttl_s=120.0)
                async with entry.io_lock:
                    pid = int(entry.proc.pid)
                    assert pid not in killed, f"Process {pid} killed while active!"
                    active_pids.add(pid)
                    await asyncio.sleep(0.005)
                    assert int(entry.proc.pid) not in killed
                    active_pids.discard(pid)

            await asyncio.gather(*(_worker(i) for i in range(20)))
            await pool.drop()

        self.assertEqual(killed, [])
        self.assertIsNone(pool.active_pid)

    async def test_sequential_same_key_reuses_same_pid_then_post_job_releases(self) -> None:
        from backend.services.semantic.stages import subprocess_stage as ss
        from backend.tasks import semantic as semantic_tasks

        pool = ss.WarmRuntimeSessionPool()
        with (
            mock.patch.object(ss, "_kill_process_tree"),
            mock.patch.object(ss, "_close_proc_transports"),
            mock.patch("asyncio.create_subprocess_exec", side_effect=lambda *_a, **_kw: _FakeProc()),
        ):
            e1 = await pool.acquire(py_exe="py", session_key=("K", ("m1",)), env_vars={}, idle_ttl_s=60.0)
            e2 = await pool.acquire(py_exe="py", session_key=("K", ("m1",)), env_vars={}, idle_ttl_s=60.0)
            self.assertEqual(e1.proc.pid, e2.proc.pid)

            with mock.patch.object(ss, "_WARM_POOL", pool):
                chunks_col = SimpleNamespace(count_documents=mock.AsyncMock(return_value=0))
                db = {"sf_job_chunks": chunks_col}
                with mock.patch(
                    "backend.services.semantic.store.artifact_store.get_collection",
                    return_value=chunks_col,
                ):
                    await semantic_tasks._release_warm_if_no_more_chunks(db)
            self.assertIsNone(pool.active_pid)
