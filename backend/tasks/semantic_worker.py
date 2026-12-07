"""Dedicated ARQ Worker configuration for `arq:semantic` (`08 §10`, SF-201).

Run command:
    uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from backend.core.redis import close_redis_pool, get_redis_settings, init_redis_pool
from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
from backend.services.minio_service import minio_service
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.store.artifact_store import get_collection
from backend.tasks.semantic import (
    run_calibration_job,
    run_curation_scan,
    run_semantic_gc,
    run_semantic_job,
    run_semantic_pipeline,
)

logger = logging.getLogger("semantic_worker")


async def recover_stuck_chunks(
    ctx: dict[str, Any] | None = None,
    *,
    db: Any | None = None,
    staged_ttl_min: int | None = None,
) -> dict[str, int]:
    """Startup hook: connect Mongo & Redis if needed, recover expired chunk leases, and clean expired staged docs."""
    if db is None:
        await connect_to_mongo()
        await init_redis_pool()
        db = get_db()

    from backend.services.semantic.config_service import sync_semantic_settings_from_db

    await sync_semantic_settings_from_db(db)
    executor = SemanticJobExecutor(db=db, minio_svc=minio_service)
    chunks_col = get_collection(db, "sf_job_chunks")
    recovered = 0
    if chunks_col is not None:
        res = await chunks_col.update_many(
            {"state": "running", "lease_until": {"$lt": datetime.now(timezone.utc)}},
            {"$set": {"state": "queued", "worker_id": None, "lease_until": None}},
        )
        recovered = int(getattr(res, "modified_count", 0))

    ttl = staged_ttl_min if staged_ttl_min is not None else executor.sem.staged_ttl_min
    gc_report = await executor.feature_store.gc_staged_and_versions(staged_ttl_min=ttl, dry_run=False)
    expired_staged = int(gc_report.get("staged_rejected", 0))
    logger.info(
        "Semantic worker started; recovered %d expired chunk(s), rejected %d staged doc(s).", recovered, expired_staged
    )
    return {"recovered_chunks": recovered, "expired_staged": expired_staged}


async def release_resources(ctx: dict[str, Any]) -> None:
    """Shutdown hook: cleanly close Redis & MongoDB connections."""
    await close_redis_pool()
    await close_mongo_connection()


class WorkerSettings:
    """ARQ WorkerSettings bound to the isolated `arq:semantic` queue (`08 §10`)."""

    functions = [run_semantic_job, run_curation_scan, run_semantic_gc, run_calibration_job, run_semantic_pipeline]
    queue_name = "arq:semantic"
    redis_settings = get_redis_settings()
    max_jobs = 2
    job_timeout = 6 * 3600
    keep_result = 3600
    max_tries = 1  # Retries are managed deterministically by `sf_stage_runs` ledger
    on_startup = recover_stuck_chunks
    on_shutdown = release_resources
