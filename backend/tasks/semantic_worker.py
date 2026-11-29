"""ARQ background worker settings & startup recovery for `arq:semantic` (SF-010, 08 §10).

Launch command:
    uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from backend.core.redis import close_redis_pool, get_redis_settings, init_redis_pool
from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
from backend.database.indexes import init_db_indexes
from backend.services.semantic.config import get_semantic_settings
from backend.services.semantic.store.artifact_store import get_collection
from backend.tasks.semantic import (
    run_calibration_job,
    run_curation_scan,
    run_semantic_gc,
    run_semantic_job,
)

logger = logging.getLogger("semantic_worker")


async def recover_stuck_chunks(*, db: Any = None, staged_ttl_min: int | None = None) -> dict[str, int]:
    """Return lease-expired running chunks to `queued` and reject expired staged features."""
    target_db = db if db is not None else get_db()
    ttl_min = staged_ttl_min if staged_ttl_min is not None else get_semantic_settings().staged_ttl_min
    now = datetime.now(timezone.utc)

    recovered_chunks = 0
    chunks_col = get_collection(target_db, "sf_job_chunks")
    if chunks_col is not None:
        res = await chunks_col.update_many(
            {"state": "running", "lease_until": {"$lt": now}},
            {"$set": {"state": "queued", "updated_at": now}, "$unset": {"lease_until": ""}},
        )
        recovered_chunks = int(getattr(res, "modified_count", 0))

    expired_staged = 0
    features_col = get_collection(target_db, "sf_features")
    if features_col is not None:
        cutoff = now - timedelta(minutes=ttl_min)
        docs = await features_col.find({"publish_state": "staged"}).to_list(length=10000)
        expired_ids = []
        for doc in docs:
            if (doc.get("quality") or {}).get("qa_gate_tier") == "HELD":
                continue
            produced_at = doc.get("produced_at")
            if produced_at is None:
                continue
            if produced_at.tzinfo is None:
                produced_at = produced_at.replace(tzinfo=timezone.utc)
            if produced_at <= cutoff:
                expired_ids.append(doc["_id"])
        if expired_ids:
            res = await features_col.update_many(
                {"_id": {"$in": expired_ids}},
                {"$set": {"publish_state": "rejected", "stale_reason": "staged_ttl_expired"}},
            )
            expired_staged = int(getattr(res, "modified_count", len(expired_ids)))

    return {"recovered_chunks": recovered_chunks, "expired_staged": expired_staged}


async def startup(ctx: dict[str, Any]) -> None:
    """Initialize DB/Redis resources and recover any lease-expired semantic chunks."""
    from backend.core.logging_config import setup_logging

    setup_logging("worker_semantic")
    logger.info("Initializing Semantic ARQ worker...")
    await connect_to_mongo()
    await init_db_indexes()
    await init_redis_pool()
    recovery = await recover_stuck_chunks()
    logger.info("Semantic ARQ worker ready. Recovery report: %s", recovery)


async def release_resources(ctx: dict[str, Any]) -> None:
    """Gracefully close Redis and MongoDB pools on worker shutdown."""
    logger.info("Shutting down Semantic ARQ worker...")
    await close_redis_pool()
    await close_mongo_connection()


class WorkerSettings:
    """Dedicated ARQ Worker settings for Semantic Feature Extraction (`arq:semantic`)."""

    functions = [run_semantic_job, run_curation_scan, run_semantic_gc, run_calibration_job]
    queue_name = "arq:semantic"
    redis_settings = get_redis_settings()
    on_startup = startup
    on_shutdown = release_resources
    max_jobs = 2
    job_timeout = 6 * 3600
    keep_result = 3600
    max_tries = 1
