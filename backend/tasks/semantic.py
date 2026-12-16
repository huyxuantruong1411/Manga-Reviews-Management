"""ARQ task definitions executed exclusively by the `arq:semantic` worker (08 §10)."""

from __future__ import annotations

import logging
from typing import Any

from backend.core.redis import get_arq_pool

logger = logging.getLogger("semantic_tasks")


async def enqueue_semantic_task(fn_name: str, *args: Any, **kwargs: Any) -> str | None:
    """Enqueue an ARQ task on the isolated `arq:semantic` queue; returns job_id or None if Redis down."""
    pool = await get_arq_pool()
    if pool is None:
        return None
    job = await pool.enqueue_job(fn_name, *args, _queue_name="arq:semantic", **kwargs)
    return getattr(job, "job_id", "") if job is not None else None


async def _release_warm_if_no_more_chunks(db: Any) -> None:
    """Immediately release warm VRAM after job/pipeline completes when no pending chunks remain (`BF-01`)."""
    from backend.services.semantic.config import get_semantic_settings
    from backend.services.semantic.stages import subprocess_stage
    from backend.services.semantic.store.artifact_store import get_collection

    try:
        chunks_col = get_collection(db, "sf_job_chunks")
        pending = 0
        if chunks_col is not None:
            pending = int(await chunks_col.count_documents({"state": {"$in": ["queued", "running"]}}))
        sem = get_semantic_settings()
        if pending == 0 or sem.profile in {"cpu", "gpu6"} or sem.respect_translation_gpu:
            await subprocess_stage.close_warm_runtime_sessions()
    except Exception as exc:
        logger.debug("Post-job warm release skipped: %s", exc)


async def run_semantic_job(ctx: dict[str, Any], job_id: str) -> dict[str, Any]:
    """Execute a planned semantic extraction job via `SemanticJobExecutor` (`SF-201`)."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.orchestrator.executor import SemanticJobExecutor

    db = get_db()
    await sync_semantic_settings_from_db(db)
    executor = SemanticJobExecutor(db=db, minio_svc=minio_service)
    try:
        return await executor.run_job(job_id)
    finally:
        await _release_warm_if_no_more_chunks(db)


async def run_curation_scan(
    ctx: dict[str, Any],
    run_id: str,
    scope: dict[str, Any],
    force: bool = False,
) -> dict[str, Any]:
    """Execute background curation scan via CurationService."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.curation.service import CurationService

    db = get_db()
    await sync_semantic_settings_from_db(db)
    svc = CurationService(db=db, minio_svc=minio_service)
    return await svc.scan_scope(scope, force=force, what_if=False, run_id=run_id)


async def run_semantic_gc(ctx: dict[str, Any], dry_run: bool = True) -> dict[str, Any]:
    """Run staged feature TTL, expired export cleanup, and orphan artifact garbage collection (`P-02`/`P-06`)."""
    from datetime import datetime, timezone

    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config import get_semantic_settings
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.export.record_assembler import PageRecordAndExportService
    from backend.services.semantic.store.artifact_store import ArtifactStore, get_collection
    from backend.services.semantic.store.feature_store import FeatureStore
    from backend.services.semantic.store.lance_store import LanceVectorStore

    db = get_db()
    await sync_semantic_settings_from_db(db)
    sem = get_semantic_settings()
    astore = ArtifactStore(db=db, minio_svc=minio_service)
    vstore = LanceVectorStore(base_dir=sem.resolved_lance_dir)
    fstore = FeatureStore(db=db, artifact_store=astore, vector_store=vstore)
    feat_rep = await fstore.gc_staged_and_versions(staged_ttl_min=sem.staged_ttl_min, dry_run=dry_run)
    art_rep = await astore.gc_orphan_artifacts(dry_run=dry_run)
    exp_rep = await PageRecordAndExportService(db=db, minio_svc=minio_service, sem_settings=sem).gc_expired_exports(
        dry_run=dry_run
    )
    summary = {"features": feat_rep, "artifacts": art_rep, "expired_exports": exp_rep}
    if not dry_run:
        settings_col = get_collection(db, "settings")
        if settings_col is not None:
            await settings_col.update_one(
                {"_id": "semantic_gc_last_run"},
                {"$set": {"last_run_at": datetime.now(timezone.utc), "summary": summary}},
                upsert=True,
            )
    return summary


async def run_semantic_gc_scheduled(ctx: dict[str, Any]) -> dict[str, Any]:
    """Daily ARQ cron wrapper running live Semantic GC (`dry_run=False`, `P-02`)."""
    return await run_semantic_gc(ctx, dry_run=False)


async def run_calibration_job(ctx: dict[str, Any], run_id: str, params: dict[str, Any]) -> dict[str, Any]:
    """Execute background curation calibration job (`sf_curation_runs`)."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config import REPO_ROOT
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.curation.calibration import run_curation_calibration

    db = get_db()
    await sync_semantic_settings_from_db(db)
    sheet_dir = REPO_ROOT / "semantic_artifacts" / "calibration"
    return await run_curation_calibration(
        db=db,
        minio_svc=minio_service,
        manga_ids=params.get("manga_ids"),
        sample_n=int(params.get("sample_n", 300)),
        dry_run=False,
        contact_sheet_dir=sheet_dir,
        run_id=run_id,
    )


async def run_semantic_pipeline(ctx: dict[str, Any], pipeline_id: str) -> dict[str, Any]:
    """Execute an end-to-end Auto-Pipeline run (`Curation -> PageSet -> Extract -> Export`)."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.orchestrator.pipeline_service import SemanticPipelineService

    db = get_db()
    await sync_semantic_settings_from_db(db)
    svc = SemanticPipelineService(db=db, minio_svc=minio_service)
    try:
        return await svc.run_pipeline(pipeline_id)
    finally:
        await _release_warm_if_no_more_chunks(db)


async def run_semantic_ops_task(ctx: dict[str, Any], task_id: str) -> dict[str, Any]:
    """Execute a persistent `sf_ops_tasks` heavy operation inside `arq:semantic` (`BF-07`)."""
    from backend.database.connection import get_db
    from backend.services.semantic.config import get_semantic_settings
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.ops_service import semantic_ops_runner

    db = get_db()
    await sync_semantic_settings_from_db(db)
    return await semantic_ops_runner.execute_persisted_task(task_id, db=db, sem_settings=get_semantic_settings())
