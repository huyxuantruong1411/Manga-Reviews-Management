"""Dedicated ARQ Worker configuration for `arq:semantic` (`08 §10`, SF-201).

Run command:
    uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
"""

from __future__ import annotations

import logging
from typing import Any

from backend.core.redis import close_redis_pool, get_redis_settings, init_redis_pool
from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
from backend.services.minio_service import minio_service
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.tasks.semantic import (
    run_calibration_job,
    run_curation_scan,
    run_semantic_gc,
    run_semantic_job,
)

logger = logging.getLogger("semantic_worker")


async def recover_stuck_chunks(ctx: dict[str, Any]) -> None:
    """Startup hook: connect Mongo & Redis, recover expired chunk leases, and clean expired staged docs."""
    await connect_to_mongo()
    await init_redis_pool()
    db = get_db()
    executor = SemanticJobExecutor(db=db, minio_svc=minio_service)
    recovered = await executor.recover_stuck_chunks()
    logger.info("Semantic worker started; recovered %d expired chunk(s).", recovered)


async def release_resources(ctx: dict[str, Any]) -> None:
    """Shutdown hook: cleanly close Redis & MongoDB connections."""
    await close_redis_pool()
    await close_mongo_connection()


class WorkerSettings:
    """ARQ WorkerSettings bound to the isolated `arq:semantic` queue (`08 §10`)."""

    functions = [run_semantic_job, run_curation_scan, run_semantic_gc, run_calibration_job]
    queue_name = "arq:semantic"
    redis_settings = get_redis_settings()
    max_jobs = 2
    job_timeout = 6 * 3600
    keep_result = 3600
    max_tries = 1  # Retries are managed deterministically by `sf_stage_runs` ledger
    on_startup = recover_stuck_chunks
    on_shutdown = release_resources
