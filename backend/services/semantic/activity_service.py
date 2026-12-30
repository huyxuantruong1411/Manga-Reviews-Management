"""Live Semantic Activity snapshot aggregator for the global telemetry drawer (`SF-201`+)."""

from __future__ import annotations

from typing import Any

from backend.config import settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.export.progress import get_export_progress_registry
from backend.services.semantic.ops_service import semantic_ops_runner
from backend.services.semantic.orchestrator.events import get_event_broker
from backend.services.semantic.orchestrator.liveness import annotate_curation_stall, annotate_job_stall
from backend.services.semantic.orchestrator.pipeline_service import (
    SemanticPipelineService,
    _clean_doc,
    _parse_utc,
)
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.worker_manager import semantic_worker_manager


class SemanticActivityService:
    """Aggregates active pipelines, curations, jobs, ops tasks, worker health, and live events."""

    def __init__(
        self,
        *,
        db: Any,
        sem_settings: SemanticSettings | None = None,
        worker_manager: Any | None = None,
    ) -> None:
        self.db = db
        self.sem = sem_settings or SemanticSettings.from_app_settings(settings)
        self.worker_manager = worker_manager or semantic_worker_manager

    async def get_snapshot(self, *, event_limit: int = 120) -> dict[str, Any]:
        worker_status = await self.worker_manager.get_status(db=self.db, sem_settings=self.sem)

        pipe_svc = SemanticPipelineService(
            db=self.db,
            sem_settings=self.sem,
            worker_manager=self.worker_manager,
        )
        pipes_res = await pipe_svc.list_pipelines(limit=10)
        active_pipelines: list[dict[str, Any]] = []
        for item in pipes_res.get("items") or []:
            if item.get("state") in {"queued", "running", "waiting_review", "paused"}:
                try:
                    full_p = await pipe_svc.get_pipeline(str(item["pipeline_id"]))
                    active_pipelines.append(full_p)
                except Exception:
                    active_pipelines.append(item)

        active_curations: list[dict[str, Any]] = []
        cur_col = get_collection(self.db, "sf_curation_runs")
        if cur_col is not None:
            docs = (
                await cur_col.find({"state": {"$in": ["queued", "running"]}})
                .sort([("started_at", -1)])
                .limit(10)
                .to_list(length=10)
            )
            for cdoc in docs:
                cleaned = _clean_doc(cdoc)
                hb_dt = _parse_utc(cdoc.get("heartbeat_at") or cdoc.get("started_at"))
                if hb_dt is not None:
                    cleaned["heartbeat_at"] = hb_dt.isoformat()
                active_curations.append(annotate_curation_stall(cleaned))

        active_jobs: list[dict[str, Any]] = []
        jobs_col = get_collection(self.db, "sf_jobs")
        if jobs_col is not None:
            jdocs = (
                await jobs_col.find({"state": {"$in": ["queued", "running", "planning", "paused"]}})
                .sort([("created_at", -1)])
                .limit(10)
                .to_list(length=10)
            )
            for jdoc in jdocs:
                cleaned = _clean_doc(jdoc)
                hb_dt = _parse_utc(jdoc.get("heartbeat_at") or jdoc.get("started_at") or jdoc.get("created_at"))
                if hb_dt is not None and cleaned.get("heartbeat_at"):
                    cleaned["heartbeat_at"] = hb_dt.isoformat()
                active_jobs.append(annotate_job_stall(cleaned))

        ops_tasks = [t for t in semantic_ops_runner.list_tasks(limit=20) if t.get("state") in {"queued", "running"}]
        active_exports = get_export_progress_registry().list_active()
        events = await get_event_broker().get_recent_activity(limit=event_limit)

        return {
            "worker": worker_status,
            "active_pipelines": active_pipelines,
            "active_curations": active_curations,
            "active_jobs": active_jobs,
            "active_ops": ops_tasks,
            "active_exports": active_exports,
            "events": events,
        }
