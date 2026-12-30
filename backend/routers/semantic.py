"""Thin FastAPI router for Semantic Feature Extraction (`/api/semantic/*`, 09)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import ValidationError

from backend.config import settings
from backend.core.redis import get_arq_pool
from backend.database.connection import get_db
from backend.models.semantic import (
    AdminBackfillRequest,
    AdminDryRunRequest,
    BackupMetadataRequest,
    CalibrationFitRequest,
    CapabilitiesResponseDTO,
    CoordMode,
    CurationCalibrateRequest,
    CurationLabelRequest,
    CurationOverrideRequest,
    CurationPageDTO,
    CurationPagesResponseDTO,
    CurationReviewQueueResponseDTO,
    CurationScanRequest,
    CurationSummaryDTO,
    CurationThresholdsResponseDTO,
    CurationThresholdsUpdateRequest,
    DriftCheckRequest,
    ExportAuditPdfRequest,
    ExportCreateRequest,
    ExportUpdateRequest,
    FeatureHeadDTO,
    FeatureInvalidateRequest,
    GoldCsvImportRequest,
    GoldenBuildRequest,
    GoldenLabelRequest,
    GoldScoreRequest,
    HitlBulkResolveRequest,
    HitlResolveRequest,
    HitlUndoRequest,
    JobCreateRequest,
    ModelInstallRequest,
    ModelPlanRequest,
    ModelVerifyRequest,
    OpsTaskCreateRequest,
    PageSetCombineRequest,
    PageSetCreateRequest,
    PageSetDTO,
    PageSetDuplicateRequest,
    PageSetUpdateRequest,
    PipelineCreateRequest,
    PipelineRecoverRequest,
    PipelineResumeRequest,
    PublishHoldRequest,
    QaPolicyUpdateRequest,
    SelectionPreviewRequest,
    SemanticSearchRequest,
    SemanticSearchResponse,
    SemanticSettingsResetRequest,
    SemanticSettingsUpdateRequest,
    StageCatalogItemDTO,
)
from backend.services.minio_service import minio_service
from backend.services.semantic.activity_service import SemanticActivityService
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.config_service import SemanticConfigService
from backend.services.semantic.curation.service import (
    CurationConflictError,
    CurationNotFoundError,
    CurationService,
)
from backend.services.semantic.curation.thresholds import (
    CurationThresholds,
    get_curation_version,
    load_effective_thresholds,
    save_local_thresholds,
)
from backend.services.semantic.evaluation.gold_csv_service import GoldCsvService
from backend.services.semantic.evaluation.golden_service import GoldenService
from backend.services.semantic.export.record_assembler import (
    ExportValidationError,
    PageRecordAndExportService,
    SemanticRecordNotFoundError,
)
from backend.services.semantic.graph.mnkg_service import MnkgService
from backend.services.semantic.ops_service import semantic_ops_runner
from backend.services.semantic.orchestrator.events import get_event_broker
from backend.services.semantic.orchestrator.executor import (
    JobNotFoundError,
    JobStateError,
    SemanticJobExecutor,
)
from backend.services.semantic.orchestrator.pipeline_service import (
    PipelineError,
    PipelineNotFoundError,
    SemanticPipelineService,
)
from backend.services.semantic.orchestrator.planner import PlanningError, SemanticJobPlanner
from backend.services.semantic.qa.admin_service import AdminService
from backend.services.semantic.qa.drift import (
    check_drift_for_stage,
    list_drift_snapshots,
    override_publish_hold,
)
from backend.services.semantic.qa.hitl_service import (
    HitlConflictError,
    HitlNotFoundError,
    HitlService,
)
from backend.services.semantic.qa.policy import (
    load_effective_qa_policy,
    reset_local_qa_policy,
    save_local_qa_policy,
)
from backend.services.semantic.qa.qa_service import QaService
from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db
from backend.services.semantic.registry.model_manager import ModelManager
from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.search.search_service import SearchValidationError, SemanticSearchService
from backend.services.semantic.selection.page_set_service import PageSetError, PageSetService
from backend.services.semantic.selection.resolver import SelectionError, SelectionResolver
from backend.services.semantic.store.artifact_store import ArtifactStore, get_collection
from backend.services.semantic.store.feature_store import FeatureStore
from backend.services.semantic.store.lance_store import LanceVectorStore
from backend.services.semantic.worker_manager import semantic_worker_manager
from backend.tasks.semantic import enqueue_semantic_task


def semantic_error(
    status_code: int,
    code: str,
    message: str,
    *,
    hint: str = "",
    data: dict[str, Any] | None = None,
) -> HTTPException:
    return HTTPException(
        status_code=status_code,
        detail={
            "code": code,
            "message": message,
            "hint": hint,
            "data": data or {},
        },
    )


def require_semantic_enabled() -> None:
    if not settings.semantic_enabled:
        raise semantic_error(
            503,
            "SEMANTIC_DISABLED",
            "Module trích xuất đặc trưng ngữ nghĩa đang tắt.",
            hint="Bấm 'Bật Phòng đặc trưng ngay' trên giao diện hoặc bật trong Cài đặt hệ thống.",
        )


def get_db_safe() -> Any | None:
    try:
        return get_db()
    except RuntimeError:
        return None


# Accessible even when SEMANTIC_ENABLED=false so end users can turn on & configure everything via GUI.
config_router = APIRouter(
    prefix="/api/semantic/settings",
    tags=["semantic-settings"],
)


def _config_svc() -> SemanticConfigService:
    return SemanticConfigService(db=get_db_safe(), app_settings=settings)


@config_router.get("")
async def get_semantic_gui_settings() -> dict[str, Any]:
    """Return effective Semantic Lab settings (with API secrets masked)."""
    return await _config_svc().get_effective_settings()


@config_router.put("")
async def update_semantic_gui_settings(body: SemanticSettingsUpdateRequest) -> dict[str, Any]:
    """Update Semantic Lab settings live in memory, MongoDB `settings`, and optionally `backend/.env`."""
    raw = body.model_dump(exclude={"persist_to_env", "actor"}, exclude_none=True)
    for secret_key in ("gemini_api_key", "vlm_openai_api_key"):
        if secret_key in body.model_fields_set and getattr(body, secret_key) == "":
            raw[secret_key] = ""
    try:
        return await _config_svc().update_settings(raw, persist_to_env=body.persist_to_env, actor=body.actor)
    except ValueError as exc:
        raise semantic_error(422, "SETTINGS_VALIDATION_ERROR", str(exc)) from exc


@config_router.post("/reset")
async def reset_semantic_gui_settings(
    body: SemanticSettingsResetRequest = Body(default_factory=SemanticSettingsResetRequest),
) -> dict[str, Any]:
    """Reset Semantic Lab settings back to safe defaults."""
    return await _config_svc().reset_settings(persist_to_env=body.persist_to_env, actor=body.actor)


router = APIRouter(
    prefix="/api/semantic",
    tags=["semantic"],
    dependencies=[Depends(require_semantic_enabled)],
)


@router.get("/capabilities", response_model=CapabilitiesResponseDTO)
async def get_semantic_capabilities() -> CapabilitiesResponseDTO:
    """Return honest runtime hardware probe, policy flags, and per-stage readiness."""
    sem_settings = SemanticSettings.from_app_settings(settings)
    return await evaluate_capabilities_from_db(get_db_safe(), sem_settings=sem_settings)


@router.get("/stages", response_model=list[StageCatalogItemDTO])
async def list_semantic_stages() -> list[StageCatalogItemDTO]:
    """Return full catalog of declared semantic stages and dependency metadata."""
    reg = get_stage_registry()
    return [
        StageCatalogItemDTO(
            key=s.key,
            version=s.version,
            title=s.title,
            scope=s.scope,
            phase=s.phase,
            runtime=s.runtime,
            min_profile=s.min_profile,
            requires=s.requires,
            uses=s.uses,
            license_class=s.license_class,
            modes=s.modes,
            model_keys=s.model_keys,
            context_keys=s.context_keys,
        )
        for s in reg.list_stages()
    ]


@router.post("/curation/scan", status_code=202)
async def start_curation_scan(body: CurationScanRequest) -> Any:
    """Enqueue background curation scan (202) or run pure what-if simulation (200)."""
    db = get_db_safe()
    scope = {
        k: v
        for k, v in {
            "manga_ids": body.manga_ids,
            "chapter_ids": body.chapter_ids,
            "page_uids": body.page_uids,
        }.items()
        if v
    }
    svc = CurationService(db=db, minio_svc=minio_service)

    if body.what_if:
        candidate_cfg: CurationThresholds | None = None
        if body.thresholds is not None:
            try:
                candidate_cfg = CurationThresholds.model_validate(body.thresholds)
            except ValidationError as exc:
                raise semantic_error(422, "VALIDATION_ERROR", str(exc)) from exc
        report = await svc.scan_scope(scope, what_if=True, candidate_thresholds=candidate_cfg)
        return JSONResponse(status_code=200, content=report)

    pool = await get_arq_pool()
    if pool is None:
        raise semantic_error(
            503,
            "QUEUE_UNAVAILABLE",
            "Redis / hàng đợi arq:semantic không khả dụng.",
            hint="Vào Tab 8 (Cài đặt & Vận hành -> Worker & Model AI) để kiểm tra Redis và bật Worker.",
        )

    run_id = f"cur-{uuid4().hex[:12]}"
    runs_col = get_collection(db, "sf_curation_runs")
    if runs_col is not None:
        await runs_col.update_one(
            {"run_id": run_id},
            {
                "$set": {
                    "run_id": run_id,
                    "kind": "scan",
                    "scope": scope,
                    "state": "queued",
                    "counts": {"total": 0, "processed": 0, "skipped_unchanged": 0, "failed": 0},
                    "started_at": datetime.now(timezone.utc),
                    "finished_at": None,
                }
            },
            upsert=True,
        )

    job = await pool.enqueue_job(
        "run_curation_scan",
        run_id,
        scope,
        body.force,
        _queue_name="arq:semantic",
    )
    job_id = getattr(job, "job_id", run_id) if job is not None else run_id
    return {"run_id": run_id, "job_id": job_id, "state": "queued"}


@router.get("/curation/runs/{run_id}")
async def get_curation_run(run_id: str) -> dict[str, Any]:
    """Get progress & counts for a background curation scan run."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    run_doc = await svc.get_run(run_id)
    if not run_doc:
        raise semantic_error(404, "NOT_FOUND", f"Không tìm thấy lượt curation {run_id}")
    return run_doc


@router.get("/curation/summary", response_model=CurationSummaryDTO)
async def get_curation_summary(manga_id: str | None = None) -> CurationSummaryDTO:
    """Return status/flag/stale/pending counts across the library or one manga."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    data = await svc.get_summary(manga_id=manga_id)
    return CurationSummaryDTO(**data)


@router.get("/curation/pages", response_model=CurationPagesResponseDTO)
async def list_curation_pages(
    manga_id: str | None = None,
    chapter_id: str | None = None,
    status: str | None = None,
    flag: str | None = None,
    q: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = None,
) -> CurationPagesResponseDTO:
    """List curated pages with filters and short-lived presigned thumbnails."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    res = await svc.list_pages(
        manga_id=manga_id,
        chapter_id=chapter_id,
        status=status,
        flag=flag,
        q=q,
        limit=limit,
        cursor=cursor,
    )
    return CurationPagesResponseDTO(**res)


@router.patch("/curation/pages/{page_uid}/override", response_model=CurationPageDTO)
async def override_curation_page(page_uid: str, body: CurationOverrideRequest) -> CurationPageDTO:
    """Apply or clear manual curation override (blocked for EXCLUDED_CORRUPT)."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    try:
        dto = await svc.apply_override(page_uid, mode=body.mode, note=body.note)
    except CurationConflictError as exc:
        raise semantic_error(409, exc.code, exc.message, hint=exc.hint) from exc
    except CurationNotFoundError as exc:
        raise semantic_error(404, "NOT_FOUND", exc.message) from exc
    return CurationPageDTO(**dto)


@router.get("/curation/review-queue", response_model=CurationReviewQueueResponseDTO)
async def get_curation_review_queue(
    strategy: str = Query(default="boundary", pattern="^(boundary|random|stratified)$"),
    limit: int = Query(default=30, ge=1, le=200),
    manga_id: str | None = None,
) -> CurationReviewQueueResponseDTO:
    """Fetch prioritized queue of REVIEW / boundary / stratified pages for labeling."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    res = await svc.get_review_queue(strategy=strategy, limit=limit, manga_id=manga_id)
    return CurationReviewQueueResponseDTO(**res)


@router.post("/curation/labels")
async def create_curation_label(body: CurationLabelRequest) -> dict[str, Any]:
    """Record human gold eligibility label into `sf_labels` and optional override."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    try:
        return await svc.record_label(
            body.page_uid,
            label=body.label,
            junk_kind=body.junk_kind,
            note=body.note,
            apply_override_too=body.apply_override,
        )
    except CurationNotFoundError as exc:
        raise semantic_error(404, "NOT_FOUND", exc.message) from exc


@router.get("/curation/thresholds", response_model=CurationThresholdsResponseDTO)
async def get_curation_thresholds() -> CurationThresholdsResponseDTO:
    """Return effective curation thresholds, hash, and version."""
    sem_settings = SemanticSettings.from_app_settings(settings)
    local_path = sem_settings.resolved_thresholds_file
    cfg, cfg_hash = load_effective_thresholds(local_path=local_path)
    return CurationThresholdsResponseDTO(
        thresholds=cfg.model_dump(),
        config_hash=cfg_hash,
        curation_version=get_curation_version(local_path=local_path),
    )


@router.put("/curation/thresholds", response_model=CurationThresholdsResponseDTO)
async def update_curation_thresholds(body: CurationThresholdsUpdateRequest) -> CurationThresholdsResponseDTO:
    """Validate and save local threshold overrides, bumping version & marking existing records stale."""
    sem_settings = SemanticSettings.from_app_settings(settings)
    try:
        cfg = CurationThresholds.model_validate(body.thresholds)
    except ValidationError as exc:
        raise semantic_error(422, "VALIDATION_ERROR", str(exc)) from exc
    res = await save_local_thresholds(cfg, db=get_db_safe(), local_path=sem_settings.resolved_thresholds_file)
    return CurationThresholdsResponseDTO(**res)


@router.post("/curation/calibrate", status_code=202)
async def start_curation_calibration(body: CurationCalibrateRequest) -> dict[str, Any]:
    """Enqueue curation threshold calibration job on `arq:semantic`."""
    pool = await get_arq_pool()
    if pool is None:
        raise semantic_error(503, "QUEUE_UNAVAILABLE", "Redis / hàng đợi arq:semantic không khả dụng.")

    run_id = f"cal-{uuid4().hex[:12]}"
    db = get_db_safe()
    runs_col = get_collection(db, "sf_curation_runs")
    if runs_col is not None:
        await runs_col.update_one(
            {"run_id": run_id},
            {
                "$set": {
                    "run_id": run_id,
                    "kind": "calibration",
                    "scope": {"manga_ids": body.manga_ids or [], "sample_n": body.sample_n},
                    "state": "queued",
                    "started_at": datetime.now(timezone.utc),
                    "finished_at": None,
                }
            },
            upsert=True,
        )

    job = await pool.enqueue_job(
        "run_calibration_job",
        run_id,
        {"manga_ids": body.manga_ids, "sample_n": body.sample_n},
        _queue_name="arq:semantic",
    )
    job_id = getattr(job, "job_id", run_id) if job is not None else run_id
    return {"run_id": run_id, "job_id": job_id, "state": "queued"}


@router.get("/curation/calibrate/{run_id}")
async def get_curation_calibration_report(run_id: str) -> dict[str, Any]:
    """Retrieve curation calibration run status and report."""
    svc = CurationService(db=get_db_safe(), minio_svc=minio_service)
    run_doc = await svc.get_run(run_id)
    if not run_doc:
        raise semantic_error(404, "NOT_FOUND", f"Không tìm thấy báo cáo hiệu chuẩn {run_id}")
    return run_doc


@router.post("/selection/preview")
async def preview_selection(body: SelectionPreviewRequest) -> dict[str, Any]:
    """Deterministically resolve a Selection Spec v1 and return partitioned preview & reuse counts."""
    sem_settings = SemanticSettings.from_app_settings(settings)
    resolver = SelectionResolver(db=get_db_safe(), minio_svc=minio_service, sem_settings=sem_settings)
    try:
        return await resolver.preview(body.spec, stages=body.stages)
    except SelectionError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint, data=exc.data) from exc


@router.get("/selection/pages")
async def list_selection_grid_pages(
    manga_id: str = Query(..., min_length=1),
    chapter_id: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    cursor: str | None = None,
) -> dict[str, Any]:
    """Return paginated pages for the Selection Grid UI with eligibility & extracted stage states."""
    sem_settings = SemanticSettings.from_app_settings(settings)
    resolver = SelectionResolver(db=get_db_safe(), minio_svc=minio_service, sem_settings=sem_settings)
    return await resolver.list_grid_pages(manga_id=manga_id, chapter_id=chapter_id, limit=limit, cursor=cursor)


def _page_set_svc() -> PageSetService:
    return PageSetService(
        db=get_db_safe(),
        minio_svc=minio_service,
        sem_settings=SemanticSettings.from_app_settings(settings),
    )


@router.post("/page-sets", response_model=PageSetDTO)
async def create_page_set(body: PageSetCreateRequest) -> PageSetDTO:
    """Create a static or dynamic semantic page set from spec or manual page_uids."""
    try:
        doc = await _page_set_svc().create_set(
            name=body.name,
            description=body.description,
            kind=body.kind,
            spec=body.spec,
            page_uids=body.page_uids,
            freeze=body.freeze,
            tags=body.tags,
        )
        return PageSetDTO(**doc)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint) from exc


@router.get("/page-sets", response_model=list[PageSetDTO])
async def list_page_sets(kind: str | None = None, tag: str | None = None) -> list[PageSetDTO]:
    """List saved semantic page sets."""
    docs = await _page_set_svc().list_sets(kind=kind, tag=tag)
    return [PageSetDTO(**d) for d in docs]


@router.get("/page-sets/{set_id}", response_model=PageSetDTO)
async def get_page_set(set_id: str) -> PageSetDTO:
    """Get metadata and counts for a saved page set."""
    try:
        return PageSetDTO(**await _page_set_svc().get_set(set_id))
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.get("/page-sets/{set_id}/items")
async def get_page_set_items(
    set_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    cursor: str | None = None,
) -> dict[str, Any]:
    """List paginated items in a static or dynamic page set."""
    try:
        return await _page_set_svc().list_items(set_id, limit=limit, cursor=cursor)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.put("/page-sets/{set_id}", response_model=PageSetDTO)
async def update_page_set(set_id: str, body: PageSetUpdateRequest) -> PageSetDTO:
    """Update name, description, or membership of an unfrozen page set (`409 SET_FROZEN`)."""
    try:
        doc = await _page_set_svc().update_set(
            set_id,
            name=body.name,
            description=body.description,
            add_page_uids=body.add_page_uids,
            remove_page_uids=body.remove_page_uids,
        )
        return PageSetDTO(**doc)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.post("/page-sets/{set_id}/freeze", response_model=PageSetDTO)
async def freeze_page_set(set_id: str) -> PageSetDTO:
    """Freeze a page set to guarantee immutable reproducibility."""
    try:
        return PageSetDTO(**await _page_set_svc().freeze_set(set_id))
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.post("/page-sets/{set_id}/duplicate", response_model=PageSetDTO)
async def duplicate_page_set(
    set_id: str,
    body: PageSetDuplicateRequest | None = Body(default=None),
) -> PageSetDTO:
    """Create an editable unfrozen copy of an existing page set."""
    try:
        doc = await _page_set_svc().duplicate_set(set_id, name=body.name if body else None)
        return PageSetDTO(**doc)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.post("/page-sets/{set_id}/combine", response_model=PageSetDTO)
async def combine_page_sets(set_id: str, body: PageSetCombineRequest) -> PageSetDTO:
    """Create a new static set from union, intersect, or diff of two page sets."""
    try:
        doc = await _page_set_svc().combine_sets(
            set_id,
            op=body.op,
            other_set_id=body.other_set_id,
            name=body.name,
        )
        return PageSetDTO(**doc)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.delete("/page-sets/{set_id}")
async def delete_page_set(set_id: str) -> dict[str, Any]:
    """Delete a page set definition without deleting extracted `sf_features`."""
    try:
        return await _page_set_svc().delete_set(set_id)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.get("/page-sets/{set_id}/export")
async def export_page_set(set_id: str, format: str = Query(default="json", pattern="^(json|csv)$")) -> Any:
    """Export `page_uid` membership of a page set as JSON or CSV."""
    try:
        ctype, payload = await _page_set_svc().export_set(set_id, fmt=format)
    except PageSetError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    if ctype == "text/csv":
        return Response(
            content=payload,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{set_id}.csv"'},
        )
    return payload


def _job_planner() -> SemanticJobPlanner:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở dữ liệu.")
    return SemanticJobPlanner(db=db, minio_svc=minio_service)


def _job_executor() -> SemanticJobExecutor:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở dữ liệu.")
    return SemanticJobExecutor(db=db, minio_svc=minio_service)


@router.post("/jobs")
async def create_semantic_job(
    body: JobCreateRequest,
    dry_run: bool = Query(default=False),
) -> dict[str, Any]:
    """Plan (or dry-run) a stage-major semantic extraction job and enqueue onto `arq:semantic` (`08 §2`)."""
    try:
        plan = await _job_planner().plan_job(
            selection_spec=body.selection_spec,
            stages_requested=body.stages,
            name=body.name,
            options=body.options,
            dry_run=dry_run,
        )
    except PlanningError as exc:
        raise semantic_error(
            exc.status_code,
            exc.code,
            exc.message,
            data={"reasons": exc.reasons},
        ) from exc
    except SelectionError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint, data=exc.data) from exc

    if dry_run:
        return plan.to_dict()

    if not plan.ok or plan.state == "failed_precondition":
        raise semantic_error(
            412,
            "FAILED_PRECONDITION",
            "Một hoặc nhiều stage chưa đủ điều kiện thực thi.",
            data=plan.to_dict(),
        )

    if plan.state == "queued":
        arq_job_id = await enqueue_semantic_task("run_semantic_job", plan.job_id)
        if arq_job_id is None:
            await _job_executor().cancel_job(plan.job_id)
            raise semantic_error(
                503,
                "REDIS_UNAVAILABLE",
                "Hàng đợi tác vụ nền Redis hiện không khả dụng; không thể tạo job trích xuất.",
            )

    return plan.to_dict()


@router.get("/jobs")
async def list_semantic_jobs(
    state: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """List semantic extraction jobs ordered by `created_at` descending."""
    items = await _job_executor().list_jobs(state=state, limit=limit)
    return {"items": items, "total": len(items)}


@router.get("/jobs/{job_id}")
async def get_semantic_job(job_id: str) -> dict[str, Any]:
    """Fetch status, stage plans, and progress counters for `job_id`."""
    try:
        return await _job_executor().get_job(job_id)
    except JobNotFoundError as exc:
        raise semantic_error(404, "JOB_NOT_FOUND", f"Không tìm thấy job '{job_id}'.") from exc


@router.get("/jobs/{job_id}/events")
async def stream_semantic_job_events(
    request: Request,
    job_id: str,
    once: bool = Query(default=False),
) -> StreamingResponse:
    """Server-Sent Events (SSE) progress stream with state replay & 15s heartbeat (`08 §8`)."""
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở dữ liệu.")
    try:
        await _job_executor().get_job(job_id)
    except JobNotFoundError as exc:
        raise semantic_error(404, "JOB_NOT_FOUND", f"Không tìm thấy job '{job_id}'.") from exc

    generator = get_event_broker().stream_sse(db, job_id, once=once, request=request)
    return StreamingResponse(
        generator,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/jobs/{job_id}/pause")
async def pause_semantic_job(job_id: str) -> dict[str, Any]:
    try:
        doc = await _job_executor().pause_job(job_id)
        doc.pop("_id", None)
        return doc
    except JobNotFoundError as exc:
        raise semantic_error(404, "JOB_NOT_FOUND", f"Không tìm thấy job '{job_id}'.") from exc
    except JobStateError as exc:
        raise semantic_error(409, "INVALID_JOB_STATE", str(exc)) from exc


@router.post("/jobs/{job_id}/resume")
async def resume_semantic_job(job_id: str) -> dict[str, Any]:
    try:
        doc = await _job_executor().resume_job(job_id)
        doc.pop("_id", None)
    except JobNotFoundError as exc:
        raise semantic_error(404, "JOB_NOT_FOUND", f"Không tìm thấy job '{job_id}'.") from exc
    except JobStateError as exc:
        raise semantic_error(409, "INVALID_JOB_STATE", str(exc)) from exc
    await enqueue_semantic_task("run_semantic_job", job_id)
    return doc


@router.post("/jobs/{job_id}/cancel")
async def cancel_semantic_job(job_id: str) -> dict[str, Any]:
    try:
        doc = await _job_executor().cancel_job(job_id)
        doc.pop("_id", None)
        return doc
    except JobNotFoundError as exc:
        raise semantic_error(404, "JOB_NOT_FOUND", f"Không tìm thấy job '{job_id}'.") from exc


@router.post("/jobs/{job_id}/retry")
async def retry_semantic_job(job_id: str) -> dict[str, Any]:
    try:
        doc = await _job_executor().retry_failed_units(job_id)
        doc.pop("_id", None)
    except JobNotFoundError as exc:
        raise semantic_error(404, "JOB_NOT_FOUND", f"Không tìm thấy job '{job_id}'.") from exc
    except JobStateError as exc:
        raise semantic_error(409, "INVALID_JOB_STATE", str(exc)) from exc
    arq_id = await enqueue_semantic_task("run_semantic_job", job_id)
    if arq_id is None:
        raise semantic_error(503, "REDIS_UNAVAILABLE", "Hàng đợi Redis không khả dụng để chạy lại job.")
    return doc


@router.get("/metrics/stages")
async def get_semantic_stage_metrics() -> dict[str, Any]:
    """Return aggregated p50/p95 durations and failure rates per stage (`08 §11`)."""
    return await _job_executor().get_stage_metrics()


# ---------------------------------------------------------------------------
# Auto-Pipeline Orchestration (`Curation -> Static PageSet -> Extract -> Export`)
# ---------------------------------------------------------------------------


def _pipeline_svc() -> SemanticPipelineService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở dữ liệu.")
    return SemanticPipelineService(
        db=db,
        minio_svc=minio_service,
        sem_settings=SemanticSettings.from_app_settings(settings),
        worker_manager=semantic_worker_manager,
    )


@router.post("/pipelines", status_code=202)
async def create_semantic_pipeline(body: PipelineCreateRequest) -> dict[str, Any]:
    """Create and enqueue an end-to-end Auto-Pipeline run onto `arq:semantic`."""
    try:
        return await _pipeline_svc().create_pipeline(body.model_dump())
    except PipelineError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint or "") from exc


@router.get("/pipelines")
async def list_semantic_pipelines(
    state: str | None = Query(default=None),
    manga_id: str | None = Query(default=None),
    limit: int = Query(default=30, ge=1, le=200),
) -> dict[str, Any]:
    """List Auto-Pipeline runs ordered by `created_at` descending."""
    return await _pipeline_svc().list_pipelines(state=state, manga_id=manga_id, limit=limit)


@router.get("/pipelines/{pipeline_id}")
async def get_semantic_pipeline(pipeline_id: str) -> dict[str, Any]:
    """Fetch full Auto-Pipeline run status, phase breakdown, and unified timeline logs."""
    try:
        return await _pipeline_svc().get_pipeline(pipeline_id)
    except PipelineNotFoundError as exc:
        raise semantic_error(404, exc.code, exc.message) from exc


@router.post("/pipelines/{pipeline_id}/pause")
async def pause_semantic_pipeline(pipeline_id: str) -> dict[str, Any]:
    """Request graceful pause of a running or queued Auto-Pipeline run."""
    try:
        return await _pipeline_svc().pause_pipeline(pipeline_id)
    except PipelineError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint or "") from exc


@router.post("/pipelines/{pipeline_id}/resume")
async def resume_semantic_pipeline(
    pipeline_id: str,
    body: PipelineResumeRequest | None = Body(default=None),
) -> dict[str, Any]:
    """Resume a `waiting_review` or `paused` Auto-Pipeline run."""
    try:
        return await _pipeline_svc().resume_pipeline(
            pipeline_id,
            include_review=body.include_review if body is not None else None,
        )
    except PipelineError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint or "") from exc


@router.post("/pipelines/{pipeline_id}/cancel")
async def cancel_semantic_pipeline(pipeline_id: str) -> dict[str, Any]:
    """Cancel an active or waiting Auto-Pipeline run."""
    try:
        return await _pipeline_svc().cancel_pipeline(pipeline_id)
    except PipelineError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint or "") from exc


@router.post("/pipelines/{pipeline_id}/retry")
async def retry_semantic_pipeline(pipeline_id: str) -> dict[str, Any]:
    """Retry a failed, partial, or cancelled Auto-Pipeline run from incomplete phases."""
    try:
        return await _pipeline_svc().retry_pipeline(pipeline_id)
    except PipelineError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint or "") from exc


@router.post("/pipelines/{pipeline_id}/recover")
async def recover_semantic_pipeline(
    pipeline_id: str,
    body: PipelineRecoverRequest | None = Body(default=None),
) -> dict[str, Any]:
    """Clear orphaned Redis/DB locks for a stalled or interrupted Auto-Pipeline run and optionally restart it."""
    try:
        return await _pipeline_svc().recover_pipeline(
            pipeline_id,
            restart=body.restart if body is not None else True,
        )
    except PipelineError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message, hint=exc.hint or "") from exc


def _activity_svc() -> SemanticActivityService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return SemanticActivityService(
        db=db,
        sem_settings=SemanticSettings.from_app_settings(settings),
        worker_manager=semantic_worker_manager,
    )


@router.get("/activity/snapshot")
async def get_semantic_activity_snapshot(
    limit: int = Query(default=120, ge=1, le=300),
) -> dict[str, Any]:
    """Return live active pipelines, curations, jobs, ops tasks, worker health, and recent telemetry events."""
    return await _activity_svc().get_snapshot(event_limit=limit)


@router.get("/activity/stream")
async def stream_semantic_activity(
    request: Request,
    once: bool = Query(default=False),
) -> StreamingResponse:
    """Stream global live telemetry and log events via SSE (in-process + Redis Pub/Sub bridge)."""
    _ = get_db_safe()
    return StreamingResponse(
        get_event_broker().stream_activity_sse(once=once, request=request),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---------------------------------------------------------------------------
# Phase 2 (`SF-210`): Page Records, Feature Heads, Bundles, Stale & Exports
# ---------------------------------------------------------------------------


def _record_export_svc() -> PageRecordAndExportService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở dữ liệu.")
    return PageRecordAndExportService(db=db, minio_svc=minio_service)


@router.get("/pages/summary-by-manga")
async def list_extracted_mangas_summary() -> dict[str, Any]:
    """Group all extracted/bundled pages by manga and chapter for bulk audit export UX."""
    return await _record_export_svc().list_extracted_mangas_summary()


@router.get("/pages")
async def list_extracted_semantic_pages(
    manga_id: str | None = Query(default=None),
    chapter_id: str | None = Query(default=None),
    stage_key: str | None = Query(default=None),
    has_bundle: bool | None = Query(default=None),
    is_stale: bool | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    """List pages with extracted semantic features or bundles for Tab 5 Library browser."""
    return await _record_export_svc().list_extracted_pages(
        manga_id=manga_id,
        chapter_id=chapter_id,
        stage_key=stage_key,
        has_bundle=has_bundle,
        is_stale=is_stale,
        limit=limit,
        offset=offset,
    )


@router.get("/pages/{page_uid}/record")
async def get_semantic_page_record(
    page_uid: str,
    stages: str | None = Query(default=None),
    include_payload: bool = Query(default=True),
    coords: CoordMode = Query(default="normalized"),
    recalibrate: bool = Query(default=False),
) -> dict[str, Any]:
    """Assemble `Semantic Page Record` (`sf-page-record/1`, `03 §10`, `09 §6`)."""
    _ = recalibrate
    stage_list = [s.strip() for s in stages.split(",") if s.strip()] if stages else None
    try:
        return await _record_export_svc().assemble_page_record(
            page_uid,
            stages=stage_list,
            include_payload=include_payload,
            coords=coords,
        )
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "PAGE_NOT_FOUND", str(exc)) from exc


@router.get("/pages/{page_uid}/features", response_model=list[FeatureHeadDTO])
async def get_semantic_page_features(page_uid: str) -> list[FeatureHeadDTO]:
    """List current published feature heads and staleness status on `page_uid` (`09 §6`)."""
    try:
        return await _record_export_svc().get_page_feature_heads(page_uid)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "PAGE_NOT_FOUND", str(exc)) from exc


@router.get("/features/{feature_id}")
async def get_semantic_feature_by_id(feature_id: str) -> dict[str, Any]:
    """Fetch a single immutable `sf_features` document with provenance and quality history (`09 §6`)."""
    try:
        return await _record_export_svc().get_feature_detail(feature_id)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "FEATURE_NOT_FOUND", str(exc)) from exc


@router.get("/pages/{page_uid}/bundle")
async def get_semantic_page_bundle(
    page_uid: str,
    coords: CoordMode = Query(default="normalized"),
) -> dict[str, Any]:
    """Fetch sanitized `Structured Page Bundle` v1 with safe `layer_urls` (`09 §6`)."""
    try:
        return await _record_export_svc().get_page_bundle(page_uid, coords=coords)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "BUNDLE_NOT_FOUND", str(exc)) from exc


@router.get("/pages/{page_uid}/image")
async def stream_semantic_page_image(page_uid: str) -> Response:
    """Stream original raw page image for Semantic Lab viewer without leaking MinIO `object_key`."""
    try:
        data, content_type = await _record_export_svc().get_page_image_bytes(page_uid)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "PAGE_IMAGE_NOT_FOUND", str(exc)) from exc
    return Response(
        content=data,
        media_type=content_type,
        headers={"Cache-Control": "private, max-age=300"},
    )


@router.get("/pages/{page_uid}/layers/{layer_kind}")
async def stream_semantic_page_layer(page_uid: str, layer_kind: str) -> Response:
    """Stream content-addressed layer image (`text_mask`, `clean_art_lite`, `lineart`, `screentone_map`)."""
    try:
        data, content_type = await _record_export_svc().get_page_layer_bytes(page_uid, layer_kind)
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "LAYER_NOT_FOUND", str(exc)) from exc
    return Response(content=data, media_type=content_type)


@router.get("/pages/{page_uid}/overlay.png")
async def get_semantic_page_overlay_png(
    page_uid: str,
    layers: str = Query(default="panels,balloons,text,entities"),
) -> Response:
    """Render server-side debug PNG overlay (`09 §6`)."""
    layer_set = {s.strip() for s in layers.split(",") if s.strip()}
    try:
        png_bytes = await _record_export_svc().render_overlay_png(page_uid, layers=layer_set)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "PAGE_NOT_FOUND", str(exc)) from exc
    return Response(content=png_bytes, media_type="image/png")


@router.get("/pages/{page_uid}/audit.pdf")
async def get_semantic_page_audit_pdf(
    page_uid: str,
    coords: CoordMode = Query(default="normalized"),
    layers: str = Query(default="panels,balloons,text,entities"),
    include_layers: bool = Query(default=True),
    include_original: bool = Query(default=True),
    compact: bool = Query(default=False),
    operation_id: str | None = Query(default=None, max_length=128),
) -> Response:
    """Generate and download a single-page AI audit PDF with original image + SVG overlay + stage tables."""
    layer_set = {s.strip() for s in layers.split(",") if s.strip()}
    try:
        pdf_bytes = await _record_export_svc().generate_single_page_audit_pdf(
            page_uid,
            coords=coords,
            layers=layer_set,
            include_layers=include_layers,
            include_original=include_original,
            compact=compact,
            operation_id=operation_id,
        )
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "PAGE_NOT_FOUND", str(exc)) from exc
    safe_name = f"audit-page-{page_uid[:12]}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "Content-Length": str(len(pdf_bytes)),
        },
    )


@router.get("/pages/{page_uid}/audit-bundle.zip")
async def get_semantic_page_audit_bundle_zip(
    page_uid: str,
    coords: CoordMode = Query(default="normalized"),
    layers: str = Query(default="panels,balloons,text,entities"),
    include_layers: bool = Query(default=True),
    include_original: bool = Query(default=True),
    compact: bool = Query(default=False),
    operation_id: str | None = Query(default=None, max_length=128),
) -> Response:
    """Download a ZIP bundle containing single-page `audit_report.pdf`, `page_record.json`, and `ai_audit_prompt.md`."""
    layer_set = {s.strip() for s in layers.split(",") if s.strip()}
    try:
        zip_bytes = await _record_export_svc().generate_single_page_audit_bundle_zip(
            page_uid,
            coords=coords,
            layers=layer_set,
            include_layers=include_layers,
            include_original=include_original,
            compact=compact,
            operation_id=operation_id,
        )
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "PAGE_NOT_FOUND", str(exc)) from exc
    safe_name = f"audit-page-{page_uid[:12]}.zip"
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "Content-Length": str(len(zip_bytes)),
        },
    )


@router.post("/features/invalidate")
@router.post("/invalidate")
async def invalidate_semantic_features(body: FeatureInvalidateRequest) -> dict[str, Any]:
    """Mark matching feature heads `is_stale=True` without deleting feature records (`09 §6`)."""
    try:
        return await _record_export_svc().invalidate_features(
            page_uids=body.page_uids,
            set_id=body.set_id,
            stage_keys=body.stage_keys,
            reason=body.reason,
        )
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


@router.post("/exports", status_code=202)
async def create_semantic_export(body: ExportCreateRequest) -> dict[str, Any]:
    """Create a JSONL / Parquet / Audit PDF+Images+ZIP semantic dataset export (`09 §7`)."""
    try:
        return await _record_export_svc().create_export(
            set_id=body.set_id,
            job_id=body.job_id,
            manga_id=body.manga_id,
            chapter_ids=body.chapter_ids,
            page_uids_filter=body.page_uids,
            export_format=body.format,
            stages=body.stages,
            coords=body.coords,
            include_vectors=body.include_vectors,
            compact=body.compact,
            note=body.note,
            include_layers=body.include_layers,
            include_original=body.include_original,
            include_page_images=body.include_page_images,
            include_pdf=body.include_pdf,
            overlay_layers=body.overlay_layers,
            pdf_max_pages=body.pdf_max_pages,
            operation_id=body.operation_id,
        )
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_SOURCE_NOT_FOUND", str(exc)) from exc


@router.get("/exports/operations/{operation_id}")
async def get_semantic_export_operation_status(operation_id: str) -> dict[str, Any]:
    """Fetch live progress snapshot for an active or recently finished export/PDF operation."""
    from backend.services.semantic.export.progress import get_export_progress_registry

    op = get_export_progress_registry().get_operation(operation_id)
    if op is None:
        raise semantic_error(
            404,
            "EXPORT_OPERATION_NOT_FOUND",
            f"Không tìm thấy tiến trình xuất '{operation_id}'.",
        )
    return op


@router.post("/exports/{export_id}/audit-pdf")
async def generate_semantic_export_audit_pdf(
    export_id: str,
    body: ExportAuditPdfRequest = Body(default_factory=ExportAuditPdfRequest),
) -> dict[str, Any]:
    """Generate or refresh `audit_report.pdf` and `audit_bundle.zip` attached to an existing export."""
    try:
        return await _record_export_svc().generate_audit_pdf_for_export(
            export_id,
            include_layers=body.include_layers,
            include_original=body.include_original,
            include_page_images=body.include_page_images,
            include_pdf=body.include_pdf,
            overlay_layers=body.overlay_layers,
            pdf_max_pages=body.pdf_max_pages,
            force=body.force,
            operation_id=body.operation_id,
        )
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_NOT_FOUND", str(exc)) from exc


@router.get("/exports")
async def list_semantic_exports(limit: int = Query(default=50, ge=1, le=200)) -> dict[str, Any]:
    """List generated semantic dataset exports."""
    return await _record_export_svc().list_exports(limit=limit)


@router.get("/exports/{export_id}")
async def get_semantic_export(export_id: str) -> dict[str, Any]:
    """Fetch export status, file checksums, and `manifest.json` (`09 §7`)."""
    try:
        return await _record_export_svc().get_export(export_id)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_NOT_FOUND", str(exc)) from exc


@router.patch("/exports/{export_id}")
async def update_semantic_export_note(export_id: str, body: ExportUpdateRequest) -> dict[str, Any]:
    """Update or clear the user-facing note attached to an export package."""
    try:
        return await _record_export_svc().update_export_note(export_id, note=body.note)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_NOT_FOUND", str(exc)) from exc


@router.post("/exports/{export_id}/dq-report")
async def run_semantic_export_dq_report(export_id: str) -> dict[str, Any]:
    """Run real-data quality gate (`DQ-01..DQ-15`) over an export and persist `sf_exports.dq_report` (`RD-11`)."""
    try:
        return await _record_export_svc().compute_export_dq_report(export_id, force=True)
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_NOT_FOUND", str(exc)) from exc


@router.get("/exports/{export_id}/dq-report")
async def get_semantic_export_dq_report(export_id: str) -> dict[str, Any]:
    """Fetch cached DQ report for an export, or compute it on demand if absent (`RD-11`)."""
    try:
        return await _record_export_svc().compute_export_dq_report(export_id, force=False)
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_NOT_FOUND", str(exc)) from exc


@router.get("/exports/{export_id}/download/{file_name:path}")
async def download_semantic_export_file(export_id: str, file_name: str) -> Response:
    """Safely stream an exported file with path-traversal protection (`09 §7, §12`)."""
    try:
        data, content_type, safe_name = await _record_export_svc().download_export_file(export_id, file_name)
    except ExportValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_FILE_NOT_FOUND", str(exc)) from exc
    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "Content-Length": str(len(data)),
        },
    )


def get_vector_store_safe():
    return LanceVectorStore()


def _search_svc() -> SemanticSearchService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return SemanticSearchService(db=db, minio_svc=minio_service, vector_store=get_vector_store_safe())


@router.post("/search", response_model=SemanticSearchResponse)
async def semantic_search(body: SemanticSearchRequest) -> dict[str, Any]:
    """Multi-modal semantic search across vector similarity, WD tags, and OCR/RAG text (`09 §6`)."""
    try:
        return await _search_svc().search(
            mode=body.mode,
            page_uid=body.page_uid,
            slot=body.slot,
            vector_stage=body.vector_stage,
            text=body.text,
            tags=body.tags,
            scope=body.scope.model_dump(exclude_none=True),
            k=body.k,
            filters=body.filters,
        )
    except SearchValidationError as exc:
        raise semantic_error(exc.status_code, exc.code, exc.message) from exc


def _qa_svc() -> QaService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return QaService(db=db, sem_settings=SemanticSettings.from_app_settings(settings))


def _hitl_svc() -> HitlService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    fstore = FeatureStore(
        db=db,
        artifact_store=ArtifactStore(db=db, minio_svc=minio_service),
        vector_store=get_vector_store_safe(),
    )
    return HitlService(db=db, feature_store=fstore, sem_settings=SemanticSettings.from_app_settings(settings))


def _admin_svc() -> AdminService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return AdminService(db=db, vector_store=get_vector_store_safe(), minio_svc=minio_service)


@router.get("/qa/summary")
async def get_qa_summary() -> dict[str, Any]:
    """Aggregate QA tiers, HITL backlog, PSI drift & 4 operational metrics (`07D`, `09`)."""
    return await _qa_svc().get_summary()


@router.get("/qa/hitl")
async def list_hitl_items(
    status: str | None = Query(default="open"),
    reason: str | None = Query(default=None),
    manga_id: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """List HITL quality review queue items."""
    return await _hitl_svc().list_items(status=status, reason=reason, manga_id=manga_id, skip=skip, limit=limit)


@router.post("/qa/hitl/bulk-resolve")
async def bulk_resolve_hitl_items(body: HitlBulkResolveRequest) -> dict[str, Any]:
    """Resolve open HITL items matching a reason and drain queued overflow items (`P-03`)."""
    return await _hitl_svc().bulk_resolve(
        reason=body.reason,
        decision=body.decision,
        note=body.note,
        actor=body.actor,
        limit=body.limit,
    )


@router.get("/qa/hitl/{item_id}")
async def get_hitl_item(item_id: str) -> dict[str, Any]:
    """Retrieve a single HITL queue item by ID."""
    try:
        return await _hitl_svc().get_item(item_id)
    except HitlNotFoundError as exc:
        raise semantic_error(404, "HITL_ITEM_NOT_FOUND", str(exc)) from exc


@router.post("/qa/hitl/{item_id}/resolve")
async def resolve_hitl_item(item_id: str, body: HitlResolveRequest) -> dict[str, Any]:
    """Accept, edit, or reject an open HITL item (`09`, `SF-403`)."""
    try:
        return await _hitl_svc().resolve_item(
            item_id,
            decision=body.decision,
            edited_claims=body.edited_claims,
            edited_speaker_links=body.edited_speaker_links,
            note=body.note,
            actor=body.actor,
            split=body.split,
        )
    except HitlNotFoundError as exc:
        raise semantic_error(404, "HITL_ITEM_NOT_FOUND", str(exc)) from exc
    except HitlConflictError as exc:
        raise semantic_error(409, "HITL_CONFLICT", str(exc)) from exc


@router.post("/qa/hitl/{item_id}/undo")
async def undo_hitl_item(
    item_id: str,
    body: HitlUndoRequest = Body(default_factory=HitlUndoRequest),
) -> dict[str, Any]:
    """Revert a resolved/rejected HITL override back to open queue (`UP-08`)."""
    try:
        return await _hitl_svc().undo_resolution(item_id, reason=body.reason, actor=body.actor)
    except HitlNotFoundError as exc:
        raise semantic_error(404, "HITL_ITEM_NOT_FOUND", str(exc)) from exc
    except HitlConflictError as exc:
        raise semantic_error(409, "HITL_CONFLICT", str(exc)) from exc


@router.post("/admin/gc")
async def run_semantic_gc(body: AdminDryRunRequest = Body(default_factory=AdminDryRunRequest)) -> dict[str, Any]:
    """Run (or preview with `dry_run=true`) orphaned feature/artifact garbage collection."""
    return await _admin_svc().gc_orphaned(dry_run=body.dry_run)


@router.post("/admin/reconcile")
async def run_semantic_reconcile(body: AdminDryRunRequest = Body(default_factory=AdminDryRunRequest)) -> dict[str, Any]:
    """Check or repair dangling `sf_feature_heads` pointers and orphaned vector rows."""
    return await _admin_svc().reconcile(dry_run=body.dry_run, include_vectors=body.include_vectors)


@router.post("/admin/backfill")
async def run_semantic_backfill(body: AdminBackfillRequest) -> dict[str, Any]:
    """Identify pages eligible for surgical single-stage backfill."""
    return await _admin_svc().backfill_stage(
        stage_key=body.stage_key,
        manga_id=body.manga_id,
        dry_run=body.dry_run,
    )


@router.post("/admin/backup")
async def run_semantic_backup(body: BackupMetadataRequest) -> dict[str, Any]:
    """Create a BSON metadata backup (including `sf_labels`, `sf_page_sets`, overrides) outside repository root."""
    try:
        return await _admin_svc().backup_metadata(directory=body.directory, writers_paused=body.writers_paused)
    except ValueError as exc:
        raise semantic_error(422, "INVALID_BACKUP_DIRECTORY", str(exc)) from exc
    except FileExistsError as exc:
        raise semantic_error(409, "BACKUP_DIRECTORY_EXISTS", f"Thư mục sao lưu đã tồn tại: {body.directory}") from exc


@router.post("/admin/backup/verify")
async def verify_semantic_backup(body: BackupMetadataRequest) -> dict[str, Any]:
    """Verify SHA-256 checksums and run an isolated temporary DB restore drill on a backup directory."""
    try:
        return await _admin_svc().verify_backup(directory=body.directory)
    except (ValueError, FileNotFoundError) as exc:
        raise semantic_error(422, "INVALID_BACKUP_VERIFY", str(exc)) from exc


@router.get("/worker/status")
async def get_semantic_worker_status() -> dict[str, Any]:
    """Return local ARQ semantic worker process status, Redis heartbeat, backing services, and queue counts."""
    return await semantic_worker_manager.get_status(
        db=get_db_safe(),
        sem_settings=SemanticSettings.from_app_settings(settings),
    )


@router.post("/worker/start")
async def start_semantic_worker() -> dict[str, Any]:
    """Start the managed local `arq:semantic` worker process (rejects duplicate external workers)."""
    from backend.services.semantic.worker_manager import WorkerAlreadyRunningError

    try:
        return await semantic_worker_manager.start_checked()
    except WorkerAlreadyRunningError as exc:
        raise semantic_error(409, exc.code, str(exc)) from exc


@router.post("/worker/stop")
async def stop_semantic_worker() -> dict[str, Any]:
    """Stop the managed local `arq:semantic` worker process."""
    return semantic_worker_manager.stop()


@router.post("/worker/restart")
async def restart_semantic_worker() -> dict[str, Any]:
    """Restart the managed local `arq:semantic` worker process."""
    from backend.services.semantic.worker_manager import WorkerAlreadyRunningError

    try:
        return await semantic_worker_manager.restart_checked()
    except WorkerAlreadyRunningError as exc:
        raise semantic_error(409, exc.code, str(exc)) from exc


@router.post("/worker/release-gpu")
async def release_semantic_warm_gpu() -> dict[str, Any]:
    """Close active warm semantic runtime subprocesses and request the worker to free VRAM (`BF-01`)."""
    from backend.core.redis import get_redis_client
    from backend.services.semantic.stages.subprocess_stage import close_warm_runtime_sessions

    await close_warm_runtime_sessions()
    r = await get_redis_client()
    if r is not None:
        await r.set("semantic:warm:release_requested", "1", ex=30)
        await r.delete("semantic:warm:state")
    return await semantic_worker_manager.get_status(
        db=get_db_safe(),
        sem_settings=SemanticSettings.from_app_settings(settings),
    )


@router.get("/models")
async def list_semantic_models() -> dict[str, Any]:
    """Return full 14-model catalog with install state, license gate, VRAM fit, SHA-256 & stage links."""
    mgr = ModelManager(sem_settings=SemanticSettings.from_app_settings(settings), db=get_db_safe())
    items = await mgr.list_catalog_status()
    return {"items": items, "total": len(items)}


@router.post("/models/plan")
async def plan_semantic_models(body: ModelPlanRequest = Body(default_factory=ModelPlanRequest)) -> dict[str, Any]:
    """Preview VRAM headroom and license eligibility before downloading checkpoints."""
    mgr = ModelManager(sem_settings=SemanticSettings.from_app_settings(settings), db=get_db_safe())
    try:
        plans = mgr.dry_run(body.model_keys, acknowledge_license=body.acknowledge_license)
    except KeyError as exc:
        raise semantic_error(404, "MODEL_NOT_FOUND", str(exc)) from exc
    return {
        "items": [
            {
                "model_key": p.model_key,
                "hf_id": p.hf_id,
                "license": p.license,
                "license_class": p.license_class,
                "vram_mb_fp16": p.vram_mb_fp16,
                "allowed": p.allowed,
                "reason": p.reason,
                "target_dir": p.target_dir,
                "allow_patterns": p.allow_patterns,
                "vram_fit": p.vram_fit,
            }
            for p in plans
        ]
    }


@router.post("/models/{model_key}/install", status_code=202)
async def install_semantic_model_task(
    model_key: str,
    body: ModelInstallRequest = Body(default_factory=ModelInstallRequest),
) -> dict[str, Any]:
    """Start async verified checkpoint installation (SHA-256 + smoke check) tracked via `/ops/tasks`."""
    from backend.services.semantic.ops_service import OpsTaskConflictError

    mgr = ModelManager(sem_settings=SemanticSettings.from_app_settings(settings), db=get_db_safe())
    try:
        mgr.get_spec(model_key)
    except KeyError as exc:
        raise semantic_error(404, "MODEL_NOT_FOUND", str(exc)) from exc
    try:
        return await semantic_ops_runner.start_task(
            "model_install",
            {"model_key": model_key, "acknowledge_license": body.acknowledge_license},
            db=get_db_safe(),
            sem_settings=SemanticSettings.from_app_settings(settings),
        )
    except OpsTaskConflictError as exc:
        raise semantic_error(409, exc.code, str(exc)) from exc


@router.post("/models/{model_key}/verify", status_code=202)
async def verify_semantic_model_task(
    model_key: str,
    body: ModelVerifyRequest = Body(default_factory=ModelVerifyRequest),
) -> dict[str, Any]:
    """Start async SHA-256 verification for an installed local model."""
    mgr = ModelManager(sem_settings=SemanticSettings.from_app_settings(settings), db=get_db_safe())
    try:
        mgr.get_spec(model_key)
    except KeyError as exc:
        raise semantic_error(404, "MODEL_NOT_FOUND", str(exc)) from exc
    return await semantic_ops_runner.start_task(
        "model_verify",
        {"model_key": model_key, "verify_file_hashes": body.verify_file_hashes},
        db=get_db_safe(),
        sem_settings=SemanticSettings.from_app_settings(settings),
    )


@router.delete("/models/{model_key}")
async def uninstall_semantic_model(model_key: str) -> dict[str, Any]:
    """Uninstall local weights directory for `model_key` and reset its registry status."""
    mgr = ModelManager(sem_settings=SemanticSettings.from_app_settings(settings), db=get_db_safe())
    try:
        return await mgr.uninstall_model(model_key)
    except KeyError as exc:
        raise semantic_error(404, "MODEL_NOT_FOUND", str(exc)) from exc


@router.get("/qa/policy")
async def get_qa_policy() -> dict[str, Any]:
    """Return effective merged QA policy config and deterministic `config_hash`."""
    cfg, cfg_hash = load_effective_qa_policy()
    return {"config": cfg.model_dump(mode="json"), "config_hash": cfg_hash}


@router.put("/qa/policy")
async def update_qa_policy(body: QaPolicyUpdateRequest) -> dict[str, Any]:
    """Validate and save local QA policy override YAML (`semantic_qa_policy.local.yaml`)."""
    try:
        cfg, cfg_hash = await save_local_qa_policy(body.config, db=get_db_safe(), actor=body.actor)
    except ValidationError as exc:
        raise semantic_error(422, "QA_POLICY_VALIDATION_ERROR", str(exc)) from exc
    return {"config": cfg.model_dump(mode="json"), "config_hash": cfg_hash}


@router.post("/qa/policy/reset")
async def reset_qa_policy() -> dict[str, Any]:
    """Remove local QA policy overrides and restore defaults."""
    cfg, cfg_hash = await reset_local_qa_policy(db=get_db_safe())
    return {"config": cfg.model_dump(mode="json"), "config_hash": cfg_hash}


@router.get("/ops/tasks")
async def list_semantic_ops_tasks(limit: int = Query(default=30, ge=1, le=50)) -> dict[str, Any]:
    """List recent diagnostic, model, benchmark, and evaluation ops tasks (backed by MongoDB)."""
    items = await semantic_ops_runner.list_tasks_async(db=get_db_safe(), limit=limit)
    return {"items": items, "total": len(items)}


@router.post("/ops/tasks", status_code=202)
async def create_semantic_ops_task(body: OpsTaskCreateRequest) -> dict[str, Any]:
    """Launch an allowlisted diagnostic, pilot, benchmark, or evaluation task asynchronously."""
    from backend.services.semantic.ops_service import OpsTaskConflictError

    try:
        return await semantic_ops_runner.start_task(
            body.kind,
            body.params,
            db=get_db_safe(),
            sem_settings=SemanticSettings.from_app_settings(settings),
        )
    except OpsTaskConflictError as exc:
        raise semantic_error(409, exc.code, str(exc)) from exc
    except ValueError as exc:
        raise semantic_error(422, "INVALID_OPS_TASK", str(exc)) from exc


@router.get("/ops/tasks/{task_id}")
async def get_semantic_ops_task(task_id: str) -> dict[str, Any]:
    """Fetch current state and output payload for a diagnostic ops task."""
    rec = await semantic_ops_runner.get_task_async(task_id, db=get_db_safe())
    if rec is None:
        raise semantic_error(404, "OPS_TASK_NOT_FOUND", f"Không tìm thấy tác vụ '{task_id}'.")
    return rec


@router.post("/ops/tasks/{task_id}/cancel")
async def cancel_semantic_ops_task(task_id: str) -> dict[str, Any]:
    """Cancel a queued or running ops task (`BF-07`)."""
    from backend.services.semantic.ops_service import OpsTaskNotFoundError

    try:
        return await semantic_ops_runner.cancel_task(task_id, db=get_db_safe())
    except OpsTaskNotFoundError as exc:
        raise semantic_error(404, "OPS_TASK_NOT_FOUND", f"Không tìm thấy tác vụ '{task_id}'.") from exc


@router.post("/ops/tasks/{task_id}/resume", status_code=202)
async def resume_semantic_ops_task(task_id: str) -> dict[str, Any]:
    """Resume an interrupted, cancelled, or failed ops task (`BF-07`)."""
    from backend.services.semantic.ops_service import (
        OpsTaskConflictError,
        OpsTaskNotFoundError,
        OpsTaskStateError,
    )

    try:
        return await semantic_ops_runner.resume_task(
            task_id,
            db=get_db_safe(),
            sem_settings=SemanticSettings.from_app_settings(settings),
        )
    except OpsTaskNotFoundError as exc:
        raise semantic_error(404, "OPS_TASK_NOT_FOUND", f"Không tìm thấy tác vụ '{task_id}'.") from exc
    except OpsTaskConflictError as exc:
        raise semantic_error(409, exc.code, str(exc)) from exc
    except OpsTaskStateError as exc:
        raise semantic_error(409, exc.code, str(exc)) from exc


@router.get("/qa/calibration")
async def list_qa_calibration(stage_key: str | None = Query(default=None)) -> dict[str, Any]:
    """List versioned probability calibration tables."""
    return await _qa_svc().list_calibration_tables(stage_key=stage_key)


@router.post("/qa/calibration/fit")
async def fit_qa_calibration(body: CalibrationFitRequest) -> dict[str, Any]:
    """Fit and activate a versioned calibration table from golden labels or explicit scores."""
    try:
        return await _qa_svc().fit_calibration(
            stage_key=body.stage_key,
            field_name=body.field_name,
            method=body.method,
            scores=body.scores,
            labels=body.labels,
        )
    except ValueError as exc:
        raise semantic_error(422, "CALIBRATION_FIT_ERROR", str(exc)) from exc


@router.get("/qa/drift")
async def get_qa_drift(
    stage_key: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """List PSI drift snapshots and publish hold status."""
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return await list_drift_snapshots(
        db,
        stage_key=stage_key,
        limit=limit,
        sem_settings=SemanticSettings.from_app_settings(settings),
    )


@router.post("/qa/drift/check")
async def check_qa_drift(body: DriftCheckRequest) -> dict[str, Any]:
    """Compute 10-bin PSI drift snapshot (from supplied scores or live published features) & lock if PSI >= 0.25."""
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    try:
        return await check_drift_for_stage(
            db=db,
            stage_key=body.stage_key,
            baseline_scores=body.baseline_scores,
            current_scores=body.current_scores,
            bins=body.bins,
            sem_settings=SemanticSettings.from_app_settings(settings),
        )
    except ValueError as exc:
        raise semantic_error(422, "INSUFFICIENT_DRIFT_SAMPLES", str(exc)) from exc


@router.post("/qa/publish-hold")
async def manage_qa_publish_hold(body: PublishHoldRequest) -> dict[str, Any]:
    """Engage or override (`Xuất bản dù sao`) the PSI publish lock with audit logging."""
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return await override_publish_hold(
        db=db,
        action=body.action,
        reason=body.reason,
        actor=body.actor,
    )


def _golden_svc() -> GoldenService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return GoldenService(db=db)


@router.get("/qa/golden")
async def get_golden_summary() -> dict[str, Any]:
    """Retrieve Golden Set split metadata, label level counts & test-retest kappa."""
    return await _golden_svc().get_summary()


@router.post("/qa/golden/build")
async def build_golden_set(body: GoldenBuildRequest = Body(default_factory=GoldenBuildRequest)) -> dict[str, Any]:
    """Generate (or dry-run preview) stratified + Unseen-Author golden evaluation split."""
    return await _golden_svc().build_golden_set(
        target_n=body.target_n,
        unseen_author_ratio=body.unseen_author_ratio,
        seed=body.seed,
        persist=not body.dry_run,
    )


@router.get("/qa/golden/labels")
async def list_golden_labels(
    page_uid: str | None = Query(default=None),
    label_level: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    """List recorded golden set L1-L3 labels."""
    items = await _golden_svc().list_labels(page_uid=page_uid, label_level=label_level, limit=limit)
    return {"items": items, "total": len(items)}


@router.post("/qa/golden/labels")
async def add_golden_label(body: GoldenLabelRequest) -> dict[str, Any]:
    """Record an L1-L3 golden annotation label (supporting double-annotation retest)."""
    return await _golden_svc().add_label(
        page_uid=body.page_uid,
        manga_id=body.manga_id,
        label_level=body.label_level,
        stage_key=body.stage_key,
        annotator=body.annotator,
        split=body.split,
        payload=body.payload,
    )


def _gold_csv_svc() -> GoldCsvService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return GoldCsvService(
        db=db,
        minio=minio_service,
        sem_settings=SemanticSettings.from_app_settings(settings),
    )


@router.post("/qa/gold/import-csv")
async def import_gold_csv(body: GoldCsvImportRequest) -> dict[str, Any]:
    """Import human-annotated gold CSV rows into `sf_labels` (`NX-03`)."""
    try:
        return await _gold_csv_svc().import_csv(
            label_type=body.label_type,
            csv_text=body.csv_text,
            split=body.split,
            annotator=body.annotator,
        )
    except ValueError as exc:
        raise semantic_error(422, "GOLD_CSV_INVALID", str(exc)) from exc


@router.post("/qa/gold/score")
async def score_gold_export(body: GoldScoreRequest) -> dict[str, Any]:
    """Score an export against imported gold CSV labels and persist into `sf_eval_runs` (`NX-03`)."""
    try:
        return await _gold_csv_svc().score_export(export_id=body.export_id, split=body.split)
    except SemanticRecordNotFoundError as exc:
        raise semantic_error(404, "EXPORT_NOT_FOUND", str(exc)) from exc
    except ValueError as exc:
        raise semantic_error(422, "GOLD_SCORE_ERROR", str(exc)) from exc


@router.get("/qa/gold/eval-runs")
async def list_gold_eval_runs(
    export_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """List persisted golden evaluation runs from `sf_eval_runs` (`NX-03`)."""
    items = await _gold_csv_svc().list_eval_runs(export_id=export_id, limit=limit)
    return {"items": items, "total": len(items)}


def _mnkg_svc() -> MnkgService:
    db = get_db_safe()
    if db is None:
        raise semantic_error(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở liệu.")
    return MnkgService(db=db)


@router.get("/graph/characters")
async def list_graph_characters(
    manga_id: str | None = Query(default=None),
    chapter_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    """List extracted MNKG character cluster nodes (`09`, `SF-503`)."""
    return await _mnkg_svc().list_characters(manga_id=manga_id, chapter_id=chapter_id, limit=limit)


@router.get("/graph/neighbors")
async def get_graph_neighbors(
    node_id: str = Query(..., min_length=1),
    hops: int = Query(default=1, ge=1, le=3),
    limit: int = Query(default=200, ge=1, le=1000),
) -> dict[str, Any]:
    """Fetch k-hop neighborhood subgraph around a character or scene node (`09`, `SF-503`)."""
    return await _mnkg_svc().get_neighbors(node_id=node_id, hops=hops, limit=limit)
