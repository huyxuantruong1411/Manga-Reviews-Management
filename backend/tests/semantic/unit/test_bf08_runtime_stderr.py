"""TDD tests for BF-08: rotating redacted runtime stderr log capture & executor/UI surfacing."""

from __future__ import annotations

import asyncio
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB

_FAKE_GEMINI_KEY = "AIza" + "SyExampleLeak" + ("9" * 22)

_CRASH_RUNNER_CODE = (
    """import sys
def main():
    sys.stderr.write("Traceback (most recent call last):\\n")
    sys.stderr.write('  File "adapter/runner.py", line 42, in run\\n')
    sys.stderr.write("GEMINI_API_KEY="""
    + _FAKE_GEMINI_KEY
    + """\\n")
    sys.stderr.write("https://minio.local/bucket/page.png?X-Amz-Signature=deadbeef123456&X-Amz-Credential=minioadmin%2F2026\\n")
    sys.stderr.write("token=super-secret-token-xyz\\n")
    sys.stderr.write("RuntimeError: simulated CUDA driver boom\\n")
    sys.stderr.flush()
    raise SystemExit(1)

if __name__ == "__main__":
    main()
"""
)


class RuntimeStderrTests(unittest.IsolatedAsyncioTestCase):
    async def test_runtime_crash_captures_redacted_stderr_tail_and_log_file(self) -> None:
        from backend.services.semantic.stages import subprocess_stage
        from backend.services.semantic.stages.subprocess_stage import (
            RuntimeProtocolError,
            SubprocessStageRunner,
            close_warm_runtime_sessions,
        )

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake_rt = tmp_path / "rt"
            (fake_rt / "adapter").mkdir(parents=True)
            (fake_rt / "adapter" / "__init__.py").write_text("", encoding="utf-8")
            (fake_rt / "adapter" / "runner.py").write_text(_CRASH_RUNNER_CODE, encoding="utf-8")
            logs_dir = tmp_path / "logs"

            img_path = tmp_path / "page.png"
            Image.new("RGB", (64, 64), color=(200, 200, 200)).save(img_path)

            unit = ExecutionUnit(unit_id="u-err-1", page_uid="u-err-1", image_path=str(img_path))
            runner = SubprocessStageRunner(stage_key="test.crash", stage_version="1.0.0")
            sem = SemanticSettings(enabled=True, runtime_python_path=sys.executable)

            with (
                patch.object(subprocess_stage, "RUNTIME_DIR", fake_rt),
                patch.object(subprocess_stage, "RUNTIME_LOGS_DIR", logs_dir),
            ):
                for keep_warm in (False, True):
                    await close_warm_runtime_sessions(force=True)
                    with self.assertRaises(RuntimeProtocolError) as ctx:
                        async for _ in runner.run(
                            [unit],
                            {
                                "config": {},
                                "job_id": f"job-crash-{int(keep_warm)}",
                                "keep_warm": keep_warm,
                                "sem_settings": sem,
                            },
                        ):
                            pass

                    details = getattr(ctx.exception, "details", None)
                    self.assertIsInstance(details, dict, f"Expected error.details dict for keep_warm={keep_warm}")
                    assert isinstance(details, dict)
                    tail = details.get("stderr_tail", "")
                    self.assertIn("Traceback", tail)
                    self.assertIn("RuntimeError: simulated CUDA driver boom", tail)
                    self.assertLessEqual(len(tail.encode("utf-8")), 4096)

                    for leaked in (
                        _FAKE_GEMINI_KEY,
                        "deadbeef123456",
                        "super-secret-token-xyz",
                    ):
                        self.assertNotIn(leaked, tail)

                    log_path = logs_dir / f"job-crash-{int(keep_warm)}" / "test.crash.log"
                    self.assertTrue(log_path.is_file(), f"Expected runtime stderr log at {log_path}")
                    disk_txt = log_path.read_text(encoding="utf-8")
                    self.assertIn("Traceback", disk_txt)
                    for leaked in (
                        _FAKE_GEMINI_KEY,
                        "deadbeef123456",
                        "super-secret-token-xyz",
                    ):
                        self.assertNotIn(leaked, disk_txt)
                await close_warm_runtime_sessions(force=True)

    def test_stderr_tail_capped_at_4kb_and_log_rotates(self) -> None:
        from backend.services.semantic.stages.subprocess_stage import _RotatingRedactedLogSink

        with tempfile.TemporaryDirectory() as tmp:
            log_file = Path(tmp) / "job1" / "vis.siglip2.log"
            sink = _RotatingRedactedLogSink(log_file, max_bytes=4096, backups=2, tail_max_bytes=4096)
            for idx in range(250):
                sink.write_line(f"line-{idx:04d} " + ("X" * 60))
            tail = sink.get_tail()
            self.assertLessEqual(len(tail.encode("utf-8")), 4096)
            self.assertIn("line-0249", tail)
            rotated = Path(str(log_file) + ".1")
            self.assertTrue(rotated.is_file())

    async def test_executor_persists_runtime_crash_details_and_exposes_in_get_job(self) -> None:
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.stages.subprocess_stage import RuntimeProtocolError

        class _CrashRunner:
            async def run(self, units, ctx, **kwargs):
                if False:
                    yield None
                raise RuntimeProtocolError(
                    "Runtime crashed abnormally",
                    details={
                        "stderr_tail": "Traceback: boom",
                        "log_file": "semantic_runtime_logs/j1/bun.normalize.log",
                    },
                )

        db = InMemoryAsyncDB()
        now = datetime.now(timezone.utc)
        job_id = "job-crash-ex-1"
        await db["sf_jobs"].insert_one(
            {
                "job_id": job_id,
                "name": "Crash test",
                "state": "queued",
                "options": {},
                "stages_requested": ["cur.t1_stats"],
                "stages_planned": [
                    {
                        "key": "cur.t1_stats",
                        "mode": "exact",
                        "units_total": 1,
                        "units_reused": 0,
                        "units_to_compute": 1,
                    }
                ],
                "totals": {
                    "pages_selected": 1,
                    "pages_context": 0,
                    "units_total": 1,
                    "units_reused": 0,
                    "units_to_compute": 1,
                },
                "progress": {"done": 0, "reused": 0, "failed": 0, "skipped": 0, "pending": 1},
                "created_at": now,
            }
        )
        await db["chapters"].insert_one(
            {
                "_id": "c1",
                "manga_id": "m1",
                "pages_revision": 1,
                "pages": [{"page_uid": "p-crash-1", "page_number": 1, "sha256": "a" * 64}],
            }
        )
        await db["sf_page_curation"].insert_one(
            {
                "page_uid": "p-crash-1",
                "manga_id": "m1",
                "chapter_id": "c1",
                "effective_status": "ELIGIBLE",
                "effective_eligible": True,
            }
        )
        await db["sf_job_pages"].insert_one(
            {
                "job_id": job_id,
                "page_uid": "p-crash-1",
                "manga_id": "m1",
                "chapter_id": "c1",
                "expected_sha256": "a" * 64,
                "stages": {"cur.t1_stats": {"state": "pending", "config_hash": "c1"}},
            }
        )
        await db["sf_job_chunks"].insert_one(
            {
                "job_id": job_id,
                "chunk_id": "chk-1",
                "stage_key": "cur.t1_stats",
                "page_uids": ["p-crash-1"],
                "state": "queued",
                "attempt": 0,
                "fencing_token": 0,
            }
        )

        with patch("backend.services.semantic.orchestrator.executor.get_stage_runner", return_value=_CrashRunner()):
            executor = SemanticJobExecutor(db=db, minio_svc=None)
            await executor.run_job(job_id)

            sr = await db["sf_stage_runs"].find_one({"unit_id": "p-crash-1", "stage_key": "cur.t1_stats"})
            assert sr is not None
            self.assertEqual(sr["error"]["code"], "RUNTIME_CRASH")
            self.assertEqual(sr["error"]["details"]["stderr_tail"], "Traceback: boom")

            job_out = await executor.get_job(job_id)
            failed_units = job_out.get("failed_units") or []
            self.assertEqual(len(failed_units), 1)
            self.assertEqual(failed_units[0]["error_details"]["stderr_tail"], "Traceback: boom")
        await asyncio.sleep(0)
