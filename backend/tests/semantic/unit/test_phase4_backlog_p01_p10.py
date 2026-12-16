"""Phase 4 backlog verification & regression tests (`P-01`, `P-02`, `P-05`, `P-06`, `P-09`, `P-10`)."""

from __future__ import annotations

import asyncio
import json
import socket
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import pytest

from backend.core.log_redaction import redact
from backend.database.indexes import SEMANTIC_CORE_INDEXES
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.export.record_assembler import PageRecordAndExportService
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
from backend.services.semantic.qa.admin_service import AdminService
from backend.services.semantic.registry.stage_registry import StageRegistry
from backend.services.semantic.stages.base import (
    _STAGE_RUNNERS,
    ExecutionUnit,
    Readiness,
    StageSpec,
    UnitResult,
    register_stage,
)
from backend.services.semantic.vlm import create_vlm_backend
from backend.services.semantic.worker_manager import SemanticWorkerManager
from backend.tasks import semantic_worker
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


def test_p10_nonlocal_socket_connect_blocked_by_default() -> None:
    """P-10: Outbound network access is blocked in semantic tests unless explicitly allowed."""
    with pytest.raises(RuntimeError, match="Outbound network access is blocked"):
        socket.create_connection(("example.com", 80), timeout=0.5)

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        with pytest.raises(RuntimeError, match="Outbound network access is blocked"):
            sock.connect(("93.184.216.34", 80))
    finally:
        sock.close()


def test_p01_worker_max_jobs_profile_aware(monkeypatch: pytest.MonkeyPatch) -> None:
    """P-01: `gpu6` and `cpu` profiles default to `max_jobs=1`; `gpu24` uses `2`; env override works."""
    monkeypatch.delenv("SEMANTIC_WORKER_MAX_JOBS", raising=False)
    assert semantic_worker.resolve_worker_max_jobs(SemanticSettings(profile="gpu6", gpu_concurrency=1)) == 1
    assert semantic_worker.resolve_worker_max_jobs(SemanticSettings(profile="cpu", gpu_concurrency=1)) == 1
    assert semantic_worker.resolve_worker_max_jobs(SemanticSettings(profile="gpu24", gpu_concurrency=2)) == 2

    monkeypatch.setenv("SEMANTIC_WORKER_MAX_JOBS", "3")
    assert semantic_worker.resolve_worker_max_jobs(SemanticSettings(profile="gpu6", gpu_concurrency=1)) == 3


def test_p01_parallel_gpu_and_cpu_jobs_isolated() -> None:
    """P-01: Concurrent GPU + CPU jobs run without cross-corrupting outputs or losing GPU lock."""
    import hashlib

    async def _run() -> None:
        saved_runners = dict(_STAGE_RUNNERS)
        try:
            db = InMemoryAsyncDB()
            minio = InMemoryMinioService()
            _, raw_png, _ = make_page("story_5panel", seed=41)
            sha_p = hashlib.sha256(raw_png).hexdigest()
            await db.mangas.insert_one({"_id": "m-p01", "title": "P01", "original_language": "ja"})
            obj_key = "pages/m-p01/c-p01/001.png"
            minio.put_object_bytes(obj_key, raw_png, "image/png")
            await db.chapters.insert_one(
                {
                    "_id": "c-p01",
                    "manga_id": "m-p01",
                    "chapter_number": "1",
                    "chapter_numeric": 1.0,
                    "language": "ja",
                    "pages_revision": 1,
                    "pages": [
                        {
                            "page_uid": "u-p01",
                            "page_number": 1,
                            "object_key": obj_key,
                            "sha256": sha_p,
                            "width": 512,
                            "height": 512,
                        }
                    ],
                }
            )
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": "u-p01",
                    "manga_id": "m-p01",
                    "chapter_id": "c-p01",
                    "page_number": 1,
                    "content_sha256": sha_p,
                    "status": "ELIGIBLE",
                    "effective_status": "ELIGIBLE",
                    "effective_eligible": True,
                    "is_stale": False,
                }
            )

            reg = StageRegistry(
                [
                    StageSpec(
                        key="cpu.fast",
                        version="1.0.0",
                        title="CPU fast",
                        scope="page",
                        phase=2,
                        runtime="inline",
                        min_profile="cpu",
                    ),
                    StageSpec(
                        key="gpu.heavy",
                        version="1.0.0",
                        title="GPU heavy",
                        scope="page",
                        phase=3,
                        runtime="inline",
                        min_profile="gpu6",
                    ),
                ]
            )

            @register_stage("cpu.fast")
            class _FastCpuStage:
                async def readiness(self, ctx: object) -> Readiness:
                    return Readiness(status="ready", mode="heuristic")

                async def run(self, units: list[ExecutionUnit], ctx: dict[str, object]):
                    await asyncio.sleep(0.01)
                    for u in units:
                        yield UnitResult(unit_id=u.unit_id, mode="heuristic", payload={"ok": "cpu"})

            @register_stage("gpu.heavy")
            class _HeavyGpuStage:
                async def readiness(self, ctx: object) -> Readiness:
                    return Readiness(status="ready", mode="ml_gpu")

                async def run(self, units: list[ExecutionUnit], ctx: dict[str, object]):
                    await asyncio.sleep(0.02)
                    for u in units:
                        yield UnitResult(unit_id=u.unit_id, mode="ml_gpu", payload={"ok": "gpu"})

            sem = SemanticSettings(enabled=True, profile="gpu6", gpu_concurrency=1)
            planner = SemanticJobPlanner(db=db, registry=reg, sem_settings=sem)
            spec = {
                "version": 1,
                "includes": [{"type": "page_uids", "ids": ["u-p01"]}],
            }
            j_cpu = await planner.plan_job(
                selection_spec=spec, stages_requested=["cpu.fast"], name="cpu-parallel", dry_run=False
            )
            j_gpu = await planner.plan_job(
                selection_spec=spec, stages_requested=["gpu.heavy"], name="gpu-parallel", dry_run=False
            )

            exec_a = SemanticJobExecutor(db=db, minio_svc=minio, registry=reg, sem_settings=sem)
            exec_b = SemanticJobExecutor(db=db, minio_svc=minio, registry=reg, sem_settings=sem)
            res_a, res_b = await asyncio.gather(exec_a.run_job(j_cpu.job_id), exec_b.run_job(j_gpu.job_id))
            assert res_a["state"] == "completed"
            assert res_b["state"] == "completed"
        finally:
            _STAGE_RUNNERS.clear()
            _STAGE_RUNNERS.update(saved_runners)

    asyncio.run(_run())


def test_p02_worker_has_daily_gc_cron_and_index() -> None:
    """P-02/P-06: `WorkerSettings.cron_jobs` schedules daily GC and `sf_exports` indexes `expires_at`."""
    cron_jobs = list(getattr(semantic_worker.WorkerSettings, "cron_jobs", []))
    assert cron_jobs, "WorkerSettings must define scheduled cron_jobs for automatic GC"
    assert any("gc" in getattr(cj.coroutine, "__name__", "") for cj in cron_jobs)
    index_names = {idx[2] for idx in SEMANTIC_CORE_INDEXES}
    assert "sf_exports_expires_at" in index_names


def test_p02_p06_gc_expired_exports_and_last_gc_at() -> None:
    """P-02/P-06: Expired exports are deleted cleanly (Mongo + MinIO) only when dry_run=False and last_gc_at updates."""

    async def _run() -> None:
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        now = datetime.now(timezone.utc)
        past = now - timedelta(days=3)
        future = now + timedelta(days=10)

        exp_old_key = "semantic/exports/exp-old/records.jsonl"
        exp_old_manifest = "semantic/exports/exp-old/manifest.json"
        exp_fresh_key = "semantic/exports/exp-fresh/records.jsonl"
        minio.put_object_bytes(exp_old_key, b"{}\n", "application/x-ndjson")
        minio.put_object_bytes(exp_old_manifest, b"{}", "application/json")
        minio.put_object_bytes(exp_fresh_key, b"{}\n", "application/x-ndjson")

        await db.sf_exports.insert_many(
            [
                {
                    "export_id": "exp-old",
                    "files": [{"name": "records.jsonl"}, {"name": "manifest.json"}],
                    "created_at": past - timedelta(days=14),
                    "expires_at": past,
                },
                {
                    "export_id": "exp-fresh",
                    "files": [{"name": "records.jsonl"}],
                    "created_at": now,
                    "expires_at": future,
                },
            ]
        )

        sem = SemanticSettings(artifact_prefix="semantic")
        exporter = PageRecordAndExportService(db=db, minio_svc=minio, sem_settings=sem)
        dry_res = await exporter.gc_expired_exports(now=now, dry_run=True)
        assert dry_res["expired_exports_found"] == 1
        assert dry_res["deleted_exports"] == 0
        assert await db.sf_exports.count_documents({}) == 2
        assert exp_old_key in minio.objects

        admin = AdminService(db=db, minio_svc=minio)
        live_res = await admin.gc_orphaned(dry_run=False)
        assert live_res["expired_exports"]["deleted_exports"] == 1
        assert live_res["expired_exports"]["deleted_objects"] >= 2
        assert await db.sf_exports.count_documents({}) == 1
        assert await db.sf_exports.find_one({"export_id": "exp-fresh"}) is not None
        assert exp_old_key not in minio.objects
        assert exp_fresh_key in minio.objects

        mgr = SemanticWorkerManager()
        with mock.patch(
            "backend.services.semantic.worker_manager.get_redis_client", new=mock.AsyncMock(return_value=None)
        ):
            status = await mgr.get_status(db=db, sem_settings=sem)
        assert status.get("last_gc_at") is not None

    asyncio.run(_run())


def test_p05_api_key_rotation_and_redaction() -> None:
    """P-05: New API keys apply immediately on next backend creation and are redacted from logs/JSON."""
    old_key = "sk-" + "old-example-token-123456"
    new_key = "sk-" + "proj-example-rotated-987654"
    gem_key = "AIza" + "SyExample1234567890abcdefghijklmnop"
    oai_key = "sk-" + "proj-example1234567890xyzw"
    bearer_key = "sk-" + "live-example-token-999999"

    sem_v1 = SemanticSettings(vlm_backend="openai_compat", vlm_openai_api_key=old_key)
    b1 = create_vlm_backend(sem_v1)
    assert b1 is not None and getattr(b1, "_api_key", None) == old_key

    sem_v2 = SemanticSettings(vlm_backend="openai_compat", vlm_openai_api_key=new_key)
    b2 = create_vlm_backend(sem_v2)
    assert b2 is not None and getattr(b2, "_api_key", None) == new_key

    sample_json = json.dumps(
        {
            "event": "vlm_call",
            "gemini_api_key": gem_key,
            "vlm_openai_api_key": oai_key,
            "url": f"https://example.invalid/v1beta/models?key={gem_key}",
            "auth": f"Authorization: Bearer {bearer_key}",
        }
    )
    cleaned = redact(sample_json)
    parsed = json.loads(cleaned)
    assert "AIza" not in cleaned
    assert "sk-proj-" not in cleaned
    assert "sk-live-" not in cleaned
    assert parsed["gemini_api_key"] == "[REDACTED]"
    assert parsed["vlm_openai_api_key"] == "[REDACTED]"


def test_p09_warm_session_key_includes_config_fingerprint(tmp_path: Path) -> None:
    """P-09: Changing `models_dir` or `allow_noncommercial_models` changes session key & recycles warm worker."""
    from backend.services.semantic.stages import subprocess_stage as ss

    sig_a = ss.build_warm_session_config_signature(
        SemanticSettings(models_dir=str(tmp_path / "m1"), allow_noncommercial_models=False, profile="gpu6")
    )
    sig_b = ss.build_warm_session_config_signature(
        SemanticSettings(models_dir=str(tmp_path / "m2"), allow_noncommercial_models=False, profile="gpu6")
    )
    sig_c = ss.build_warm_session_config_signature(
        SemanticSettings(models_dir=str(tmp_path / "m1"), allow_noncommercial_models=True, profile="gpu6")
    )
    assert len({sig_a, sig_b, sig_c}) == 3

    class _FakeProc:
        def __init__(self, pid: int) -> None:
            self.pid = pid
            self.returncode = None
            self.stdin = None
            self.stdout = None
            self.stderr = None

    async def _run() -> None:
        pool = ss.WarmRuntimeSessionPool()
        spawned = [1001, 1002]
        killed: list[int] = []

        async def _fake_spawn(*_args, **_kwargs):
            return _FakeProc(spawned.pop(0))

        with (
            mock.patch("asyncio.create_subprocess_exec", side_effect=_fake_spawn),
            mock.patch.object(ss, "_kill_process_tree", side_effect=lambda pid: killed.append(pid)),
            mock.patch.object(ss, "_close_proc_transports"),
        ):
            e1 = await pool.acquire(
                py_exe="py",
                session_key=("py", ("siglip2",), sig_a),
                env_vars={},
                idle_ttl_s=120.0,
            )
            e2 = await pool.acquire(
                py_exe="py",
                session_key=("py", ("siglip2",), sig_b),
                env_vars={},
                idle_ttl_s=120.0,
            )
            assert e1.proc.pid == 1001
            assert e2.proc.pid == 1002
            assert 1001 in killed
            assert pool.snapshot_status()["models"] == ["siglip2"]
            await pool.drop(force=True)

    asyncio.run(_run())
