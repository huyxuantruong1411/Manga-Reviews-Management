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


async def run_semantic_job(ctx: dict[str, Any], job_id: str) -> dict[str, Any]:
    """Execute a planned semantic extraction job via `SemanticJobExecutor` (`SF-201`)."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.orchestrator.executor import SemanticJobExecutor

    db = get_db()
    await sync_semantic_settings_from_db(db)
    executor = SemanticJobExecutor(db=db, minio_svc=minio_service)
    return await executor.run_job(job_id)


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
    """Run staged feature TTL and orphan artifact garbage collection."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config import get_semantic_settings
    from backend.services.semantic.config_service import sync_semantic_settings_from_db
    from backend.services.semantic.store.artifact_store import ArtifactStore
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
    return {"features": feat_rep, "artifacts": art_rep}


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
    return await svc.run_pipeline(pipeline_id)
