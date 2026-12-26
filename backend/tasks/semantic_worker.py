"""Dedicated ARQ Worker configuration for `arq:semantic` (`08 §10`, SF-201).

Run command:
    uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Any

from arq.cron import cron

from backend.core.redis import close_redis_pool, get_redis_client, get_redis_settings, init_redis_pool
from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
from backend.services.minio_service import minio_service
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.liveness import (
    annotate_job_stall,
    clear_orphan_arq_locks,
)
from backend.services.semantic.orchestrator.pipeline_service import (
    STALE_HEARTBEAT_SECONDS,
    SemanticPipelineService,
    _parse_utc,
    is_pid_alive,
)
from backend.services.semantic.store.artifact_store import get_collection
from backend.tasks.semantic import (
    run_calibration_job,
    run_curation_scan,
    run_semantic_gc,
    run_semantic_gc_scheduled,
    run_semantic_job,
    run_semantic_ops_task,
    run_semantic_pipeline,
)

logger = logging.getLogger("semantic_worker")


async def _warm_reaper_loop(interval_s: float = 10.0) -> None:
    """Periodic worker task reaping idle warm runtime sessions and honoring manual GPU release requests (`BF-01`)."""
    from backend.services.semantic.config import get_semantic_settings
    from backend.services.semantic.stages import subprocess_stage

    pool = subprocess_stage.get_warm_runtime_pool()
    while True:
        await asyncio.sleep(max(1.0, float(interval_s)))
        with contextlib.suppress(Exception):
            r = await get_redis_client()
            if r is not None and await r.get("semantic:warm:release_requested"):
                await subprocess_stage.close_warm_runtime_sessions()
                await r.delete("semantic:warm:release_requested")
                continue
        with contextlib.suppress(Exception):
            sem = get_semantic_settings()
            effective_ttl = float(sem.runtime_idle_ttl_s)
            if sem.profile in {"cpu", "gpu6"} or sem.respect_translation_gpu:
                effective_ttl = min(effective_ttl, 20.0)
            await pool.reap_idle(idle_ttl_s=effective_ttl)


async def recover_stuck_chunks(
    ctx: dict[str, Any] | None = None,
    *,
    db: Any | None = None,
    staged_ttl_min: int | None = None,
    redis_client: Any | None = None,
) -> dict[str, int]:
    """Startup hook: recover expired chunks, orphaned pipelines/curations, and stale Redis ARQ locks."""
    if db is None:
        await connect_to_mongo()
        await init_redis_pool()
        db = get_db()

    from backend.services.semantic.config_service import sync_semantic_settings_from_db

    await sync_semantic_settings_from_db(db)
    executor = SemanticJobExecutor(db=db, minio_svc=minio_service)
    chunks_col = get_collection(db, "sf_job_chunks")
    now = datetime.now(timezone.utc)
    recovered = 0
    if chunks_col is not None:
        res = await chunks_col.update_many(
            {"state": "running", "lease_until": {"$lt": now}},
            {"$set": {"state": "queued", "worker_id": None, "lease_until": None}},
        )
        recovered = int(getattr(res, "modified_count", 0))

    ttl = staged_ttl_min if staged_ttl_min is not None else executor.sem.staged_ttl_min
    gc_report = await executor.feature_store.gc_staged_and_versions(staged_ttl_min=ttl, dry_run=False)
    expired_staged = int(gc_report.get("staged_rejected", 0))

    recovered_pipelines = 0
    recovered_curations = 0
    recovered_jobs = 0
    recovered_stage_runs = 0
    cleared_redis_locks = 0
    recovered_curation_ids: set[str] = set()
    alive_curation_ids: set[str] = set()
    recovered_job_ids: set[str] = set()
    alive_job_ids: set[str] = set()

    pipe_col = get_collection(db, "sf_pipeline_runs")
    cur_col = get_collection(db, "sf_curation_runs")
    jobs_col = get_collection(db, "sf_jobs")
    runs_col = get_collection(db, "sf_stage_runs")

    if pipe_col is not None:
        running_pipes = await pipe_col.find({"state": "running"}).to_list(length=500)
        for pdoc in running_pipes:
            pid_val = pdoc.get("worker_pid")
            hb_dt = _parse_utc(pdoc.get("heartbeat_at") or pdoc.get("updated_at") or pdoc.get("started_at"))
            stale_hb = hb_dt is None or (now - hb_dt) >= timedelta(seconds=STALE_HEARTBEAT_SECONDS)
            refs = pdoc.get("refs") or {}
            cur_id = refs.get("curation_run_id")
            child_jids = {str(j) for j in (refs.get("job_ids") or []) if j}
            if refs.get("active_job_id"):
                child_jids.add(str(refs["active_job_id"]))

            # A running pipeline is orphaned when its recorded worker PID is missing/dead
            # (or different dead PID after restart) OR its heartbeat is stale.
            pid_dead = (
                (not isinstance(pid_val, int)) or (not is_pid_alive(pid_val)) or (pid_val != os.getpid() and stale_hb)
            )
            if not pid_dead and not stale_hb:
                if cur_id:
                    alive_curation_ids.add(str(cur_id))
                alive_job_ids.update(child_jids)
                continue

            pipe_id = str(pdoc.get("pipeline_id") or "")
            arq_jid = refs.get("arq_job_id")
            cleared_redis_locks += await SemanticPipelineService.clear_orphan_redis_locks(
                pipe_id,
                str(arq_jid) if arq_jid else None,
                redis_client=redis_client,
            )

            phases = dict(pdoc.get("phases") or {})
            for pk, pv in list(phases.items()):
                if isinstance(pv, dict) and pv.get("state") == "running":
                    phases[pk] = {
                        **pv,
                        "state": "failed",
                        "finished_at": now,
                        "message": "Worker khởi động lại giữa chừng.",
                    }

            updated_refs = dict(refs)
            updated_refs["active_job_id"] = None

            logs = list(pdoc.get("logs") or [])
            seq = int(pdoc.get("log_seq") or 0) + 1
            logs.append(
                {
                    "seq": seq,
                    "ts": now.isoformat(),
                    "phase": "system",
                    "level": "warn",
                    "message": "Phát hiện Worker khởi động lại giữa chừng; đã dọn khóa Redis bị kẹt. Bấm 'Khôi phục & Chạy lại' để tiếp tục.",
                }
            )
            await pipe_col.update_one(
                {"pipeline_id": pipe_id},
                {
                    "$set": {
                        "state": "failed",
                        "phases": phases,
                        "refs": updated_refs,
                        "worker_pid": None,
                        "error": "Tiến trình bị gián đoạn do Worker khởi động lại — bấm 'Khôi phục & Chạy lại' để tiếp tục.",
                        "finished_at": now,
                        "updated_at": now,
                        "heartbeat_at": now,
                        "log_seq": seq,
                        "logs": logs[-400:],
                    }
                },
            )
            recovered_pipelines += 1

            if jobs_col is not None and child_jids:
                for cjid in child_jids:
                    j_res = await jobs_col.update_one(
                        {"job_id": cjid, "state": {"$in": ["queued", "running"]}},
                        {
                            "$set": {
                                "state": "failed",
                                "worker_pid": None,
                                "active_stage": None,
                                "active_page_uid": None,
                                "error": "Tiến trình bị gián đoạn do Worker khởi động lại — bấm 'Khôi phục & Chạy lại' để tiếp tục.",
                                "finished_at": now,
                                "heartbeat_at": now,
                            }
                        },
                    )
                    if int(getattr(j_res, "modified_count", 0)) > 0:
                        recovered_jobs += 1
                        recovered_job_ids.add(cjid)
                        if chunks_col is not None:
                            await chunks_col.update_many(
                                {"job_id": cjid, "state": "running"},
                                {"$set": {"state": "queued", "worker_id": None, "lease_until": None}},
                            )
                        cleared_redis_locks += await clear_orphan_arq_locks(
                            "run_semantic_job", cjid, redis_client=redis_client
                        )

            if cur_id and cur_col is not None:
                c_res = await cur_col.update_one(
                    {"run_id": str(cur_id), "state": {"$in": ["queued", "running"]}},
                    {
                        "$set": {
                            "state": "failed",
                            "current_step": "failed",
                            "current_step_label": "Gián đoạn do Worker khởi động lại.",
                            "error": "Worker khởi động lại giữa chừng.",
                            "finished_at": now,
                            "heartbeat_at": now,
                        }
                    },
                )
                recovered_curation_ids.add(str(cur_id))
                recovered_curations += int(getattr(c_res, "modified_count", 0))

    # Dedicated sweep for standalone or already-unlinked orphaned `sf_jobs`
    if jobs_col is not None:
        running_jobs = await jobs_col.find({"state": {"$in": ["running", "queued"]}}).to_list(length=500)
        for jdoc in running_jobs:
            jid = str(jdoc.get("job_id") or "")
            if not jid or jid in recovered_job_ids or jid in alive_job_ids:
                continue
            j_state = str(jdoc.get("state") or "")
            j_pid = jdoc.get("worker_pid")
            j_hb = _parse_utc(jdoc.get("heartbeat_at") or jdoc.get("updated_at") or jdoc.get("started_at"))
            stale_j_hb = j_hb is None or (now - j_hb) >= timedelta(seconds=STALE_HEARTBEAT_SECONDS)
            stalled = bool(annotate_job_stall(dict(jdoc), now=now).get("is_stalled"))
            pid_mismatch_stale = j_state == "running" and j_pid != os.getpid() and stale_j_hb

            parent_terminal = False
            if pipe_col is not None:
                parent_doc = await pipe_col.find_one({"refs.job_ids": jid})
                if isinstance(parent_doc, dict) and str(parent_doc.get("state") or "") in {
                    "failed",
                    "cancelled",
                    "completed",
                }:
                    parent_terminal = True

            if not (stalled or pid_mismatch_stale or parent_terminal):
                continue

            j_res = await jobs_col.update_one(
                {"job_id": jid, "state": {"$in": ["queued", "running"]}},
                {
                    "$set": {
                        "state": "failed",
                        "worker_pid": None,
                        "active_stage": None,
                        "active_page_uid": None,
                        "error": "Tiến trình bị gián đoạn do Worker khởi động lại — bấm 'Khôi phục & Chạy lại' để tiếp tục.",
                        "finished_at": now,
                        "heartbeat_at": now,
                    }
                },
            )
            if int(getattr(j_res, "modified_count", 0)) > 0:
                recovered_jobs += 1
                recovered_job_ids.add(jid)
                if chunks_col is not None:
                    await chunks_col.update_many(
                        {"job_id": jid, "state": "running"},
                        {"$set": {"state": "queued", "worker_id": None, "lease_until": None}},
                    )
                cleared_redis_locks += await clear_orphan_arq_locks("run_semantic_job", jid, redis_client=redis_client)

    # Clean expired or orphaned IN_FLIGHT `sf_stage_runs`
    if runs_col is not None:
        in_flight_runs = await runs_col.find({"state": "IN_FLIGHT"}).to_list(length=1000)
        for sr in in_flight_runs:
            sr_jid = str(sr.get("job_id") or "")
            lease_dt = _parse_utc(sr.get("lease_until"))
            lease_expired = lease_dt is not None and lease_dt < now
            if sr_jid in recovered_job_ids or lease_expired:
                filt = (
                    {"_id": sr["_id"]}
                    if sr.get("_id") is not None
                    else {"job_id": sr_jid, "unit_id": sr.get("unit_id"), "stage_key": sr.get("stage_key")}
                )
                sr_res = await runs_col.update_one(
                    filt,
                    {
                        "$set": {
                            "state": "RETRYABLE_FAILED",
                            "error": "Worker restarted mid-stage",
                            "updated_at": now,
                        }
                    },
                )
                recovered_stage_runs += int(getattr(sr_res, "modified_count", 0))

    if cur_col is not None:
        running_curs = await cur_col.find({"state": {"$in": ["queued", "running"]}}).to_list(length=500)
        for cdoc in running_curs:
            cid = str(cdoc.get("run_id") or "")
            if not cid or cid in recovered_curation_ids or cid in alive_curation_ids:
                continue
            cpid = cdoc.get("worker_pid")
            chb = _parse_utc(cdoc.get("heartbeat_at") or cdoc.get("started_at"))
            stale_c = chb is None or (now - chb) >= timedelta(seconds=STALE_HEARTBEAT_SECONDS)
            c_dead = (isinstance(cpid, int) and not is_pid_alive(cpid)) or stale_c
            if c_dead:
                c_res = await cur_col.update_one(
                    {"run_id": cid, "state": {"$in": ["queued", "running"]}},
                    {
                        "$set": {
                            "state": "failed",
                            "current_step": "failed",
                            "current_step_label": "Gián đoạn do Worker khởi động lại.",
                            "error": "Worker khởi động lại giữa chừng.",
                            "finished_at": now,
                            "heartbeat_at": now,
                        }
                    },
                )
                recovered_curations += int(getattr(c_res, "modified_count", 0))

    from backend.services.semantic.ops_service import semantic_ops_runner

    recovered_ops = await semantic_ops_runner.recover_interrupted_tasks(db=db, process_role="worker")

    if isinstance(ctx, dict):
        old_task = ctx.get("warm_reaper_task")
        if old_task is not None:
            old_task.cancel()
        ctx["warm_reaper_task"] = asyncio.create_task(_warm_reaper_loop(interval_s=10.0))

    logger.info(
        "Semantic worker started; recovered %d chunks, %d pipelines, %d curations, %d jobs, %d stage_runs, %d ops, cleared %d Redis locks, rejected %d staged.",
        recovered,
        recovered_pipelines,
        recovered_curations,
        recovered_jobs,
        recovered_stage_runs,
        recovered_ops,
        cleared_redis_locks,
        expired_staged,
    )
    return {
        "recovered_chunks": recovered,
        "expired_staged": expired_staged,
        "recovered_pipelines": recovered_pipelines,
        "recovered_curations": recovered_curations,
        "recovered_jobs": recovered_jobs,
        "recovered_stage_runs": recovered_stage_runs,
        "recovered_ops": recovered_ops,
        "cleared_redis_locks": cleared_redis_locks,
    }


async def release_resources(ctx: dict[str, Any]) -> None:
    """Shutdown hook: stop reaper, close warm runtime subprocesses (free VRAM), then close Redis & MongoDB (`BF-01`)."""
    from backend.services.semantic.stages import subprocess_stage

    reaper_task = ctx.get("warm_reaper_task") if isinstance(ctx, dict) else None
    if reaper_task is not None:
        reaper_task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await reaper_task
    try:
        await subprocess_stage.close_warm_runtime_sessions()
    except Exception as exc:
        logger.warning("Failed to close warm runtime sessions on worker shutdown: %s", exc)
    await close_redis_pool()
    await close_mongo_connection()


def resolve_worker_max_jobs(sem: SemanticSettings | None = None) -> int:
    """Resolve `arq:semantic` concurrency from profile/GPU budget or `SEMANTIC_WORKER_MAX_JOBS` (`P-01`)."""
    raw = os.environ.get("SEMANTIC_WORKER_MAX_JOBS", "").strip()
    if raw:
        try:
            return max(1, min(8, int(raw)))
        except ValueError:
            pass
    cfg = sem or get_semantic_settings()
    if cfg.profile in {"cpu", "gpu6"} or int(cfg.gpu_concurrency) <= 1:
        return 1
    return 2


class WorkerSettings:
    """ARQ WorkerSettings bound to the isolated `arq:semantic` queue (`08 §10`)."""

    functions = [
        run_semantic_job,
        run_curation_scan,
        run_semantic_gc,
        run_calibration_job,
        run_semantic_pipeline,
        run_semantic_ops_task,
    ]
    cron_jobs = [cron(run_semantic_gc_scheduled, hour=3, minute=30)]
    queue_name = "arq:semantic"
    redis_settings = get_redis_settings()
    max_jobs = resolve_worker_max_jobs()
    job_timeout = 6 * 3600
    keep_result = 3600
    max_tries = 1  # Retries are managed deterministically by `sf_stage_runs` ledger
    on_startup = recover_stuck_chunks
    on_shutdown = release_resources
