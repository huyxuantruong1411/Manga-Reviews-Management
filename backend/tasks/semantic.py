"""ARQ task definitions executed exclusively by the `arq:semantic` worker (08 §10)."""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger("semantic_tasks")


async def run_semantic_job(ctx: dict[str, Any], job_id: str) -> dict[str, Any]:
    """Execute a planned semantic extraction job (implemented in Phase 2 SF-201)."""
    logger.info("Semantic job %s received by worker (orchestrator executor pending SF-201)", job_id)
    return {"job_id": job_id, "status": "not_implemented_yet"}


async def run_curation_scan(ctx: dict[str, Any], run_id: str, scope: dict[str, Any]) -> dict[str, Any]:
    """Execute background curation scan (implemented in Phase 1 SF-106)."""
    logger.info("Curation scan %s received by worker (pending SF-106)", run_id)
    return {"run_id": run_id, "status": "not_implemented_yet", "scope": scope}


async def run_semantic_gc(ctx: dict[str, Any], dry_run: bool = True) -> dict[str, Any]:
    """Run staged feature TTL and orphan artifact garbage collection."""
    from backend.database.connection import get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config import get_semantic_settings
    from backend.services.semantic.store.artifact_store import ArtifactStore
    from backend.services.semantic.store.feature_store import FeatureStore
    from backend.services.semantic.store.lance_store import LanceVectorStore

    db = get_db()
    sem = get_semantic_settings()
    astore = ArtifactStore(db=db, minio_svc=minio_service)
    vstore = LanceVectorStore(base_dir=sem.resolved_lance_dir)
    fstore = FeatureStore(db=db, artifact_store=astore, vector_store=vstore)
    feat_rep = await fstore.gc_staged_and_versions(staged_ttl_min=sem.staged_ttl_min, dry_run=dry_run)
    art_rep = await astore.gc_orphan_artifacts(dry_run=dry_run)
    return {"features": feat_rep, "artifacts": art_rep}


async def run_calibration_job(ctx: dict[str, Any], run_id: str, params: dict[str, Any]) -> dict[str, Any]:
    """Execute background curation calibration job (implemented in Phase 1 SF-107)."""
    logger.info("Calibration job %s received by worker (pending SF-107)", run_id)
    return {"run_id": run_id, "status": "not_implemented_yet", "params": params}
