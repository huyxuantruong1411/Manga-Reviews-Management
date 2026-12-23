"""FastAPI router for Manga Deep Analytics Arrow delivery and UI-triggered pipeline control."""

from __future__ import annotations

from typing import Any, Dict, Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Response, status
from fastapi import Path as ApiPath
from pydantic import BaseModel, Field

from backend.services.analytics_lab_service import (
    AnalyticsLabForbiddenError,
    AnalyticsLabInvalidInputError,
    AnalyticsLabNotFoundError,
    analytics_lab_service,
)
from backend.services.analytics_pipeline_service import (
    AnalyticsPipelineBusyError,
    AnalyticsPipelineInvalidRequestError,
    analytics_pipeline_service,
)

router = APIRouter(prefix="/api/analytics-lab", tags=["Analytics Lab"])

ARROW_MEDIA_TYPE = "application/vnd.apache.arrow.stream"


class AnalyticsLabHealthResponse(BaseModel):
    status: str
    active_release_id: Optional[str] = None
    snapshot_date: Optional[str] = None
    enabled_datasets: int = 0


class AnalyticsLabReleaseSummary(BaseModel):
    release_id: str
    created_at: str = ""
    snapshot_date: Optional[str] = None
    pipeline_version: Optional[str] = None
    metric_definition_version: Optional[str] = None
    status: str = "published"
    enabled_datasets: int = 0
    has_insight_feed: bool = False
    has_manga_profile: bool = False
    is_active: bool = False


class AnalyticsPipelineRunRequest(BaseModel):
    mode: Literal["full", "rebuild_latest"] = Field(
        default="full",
        description="'full' extracts latest MongoDB snapshot and rebuilds; 'rebuild_latest' rebuilds from latest local Bronze snapshot.",
    )
    force_extract: bool = Field(
        default=False,
        description="Overwrite existing Bronze snapshot for today when mode='full'.",
    )


class AnalyticsPipelineStatusResponse(BaseModel):
    job_id: Optional[str] = None
    status: Literal["idle", "running", "cancelling", "succeeded", "failed", "cancelled"]
    mode: Optional[Literal["full", "rebuild_latest"]] = None
    stage: str = "Sẵn sàng"
    progress_pct: int = 0
    started_at: Optional[str] = None
    completed_at: Optional[str] = None
    last_release_id: Optional[str] = None
    error_message: Optional[str] = None
    recent_logs: list[str] = Field(default_factory=list)
    available_bronze_snapshots: list[str] = Field(default_factory=list)


class AnalyticsReleaseActivateResponse(BaseModel):
    active_release_id: str
    snapshot_date: Optional[str] = None
    published_at: str


def _translate_error(exc: Exception) -> HTTPException:
    if isinstance(exc, (AnalyticsLabInvalidInputError, AnalyticsPipelineInvalidRequestError)):
        return HTTPException(status_code=422, detail=str(exc))
    if isinstance(exc, AnalyticsPipelineBusyError):
        return HTTPException(status_code=409, detail=str(exc))
    if isinstance(exc, AnalyticsLabForbiddenError):
        return HTTPException(status_code=403, detail=str(exc))
    if isinstance(exc, AnalyticsLabNotFoundError):
        return HTTPException(status_code=404, detail=str(exc))
    return HTTPException(status_code=500, detail="Analytics Lab delivery error")


@router.get("/health", response_model=AnalyticsLabHealthResponse)
async def get_analytics_lab_health() -> AnalyticsLabHealthResponse:
    return AnalyticsLabHealthResponse(**analytics_lab_service.get_health())


@router.get("/manifest")
async def get_active_manifest() -> Dict[str, Any]:
    try:
        return analytics_lab_service.get_manifest()
    except Exception as exc:
        raise _translate_error(exc) from exc


@router.get("/releases", response_model=list[AnalyticsLabReleaseSummary])
async def list_analytics_lab_releases(
    limit: int = Query(50, ge=1, le=200, description="Maximum number of release summaries to return"),
) -> list[AnalyticsLabReleaseSummary]:
    try:
        return [AnalyticsLabReleaseSummary(**item) for item in analytics_lab_service.list_releases(limit=limit)]
    except Exception as exc:
        raise _translate_error(exc) from exc


@router.post("/releases/{release_id}/activate", response_model=AnalyticsReleaseActivateResponse)
async def activate_analytics_lab_release(
    release_id: str = ApiPath(...),
) -> AnalyticsReleaseActivateResponse:
    try:
        return AnalyticsReleaseActivateResponse(**analytics_pipeline_service.activate_release(release_id))
    except Exception as exc:
        raise _translate_error(exc) from exc


@router.get("/pipeline/status", response_model=AnalyticsPipelineStatusResponse)
async def get_analytics_pipeline_status() -> AnalyticsPipelineStatusResponse:
    return AnalyticsPipelineStatusResponse(**analytics_pipeline_service.get_status())


@router.post(
    "/pipeline/run",
    response_model=AnalyticsPipelineStatusResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_analytics_pipeline_run(
    payload: AnalyticsPipelineRunRequest,
) -> AnalyticsPipelineStatusResponse:
    try:
        return AnalyticsPipelineStatusResponse(
            **analytics_pipeline_service.start_run(
                mode=payload.mode,
                force_extract=payload.force_extract,
            )
        )
    except Exception as exc:
        raise _translate_error(exc) from exc


@router.post("/pipeline/cancel", response_model=AnalyticsPipelineStatusResponse)
async def cancel_analytics_pipeline_run() -> AnalyticsPipelineStatusResponse:
    return AnalyticsPipelineStatusResponse(**analytics_pipeline_service.cancel_run())


@router.get("/releases/{release_id}/manifest")
async def get_release_manifest(release_id: str = ApiPath(...)) -> Dict[str, Any]:
    try:
        return analytics_lab_service.get_manifest(release_id)
    except Exception as exc:
        raise _translate_error(exc) from exc


@router.get("/releases/{release_id}/datasets/{dataset_name}.arrow")
async def get_dataset_arrow_stream(
    release_id: str = ApiPath(...),
    dataset_name: str = ApiPath(...),
) -> Response:
    try:
        arrow_path, ds_meta = analytics_lab_service.resolve_dataset_arrow_file(release_id, dataset_name)
    except Exception as exc:
        raise _translate_error(exc) from exc

    payload = arrow_path.read_bytes()
    sha256 = str(ds_meta.get("sha256") or "")
    headers = {
        "Content-Length": str(len(payload)),
        "Cache-Control": "public, max-age=31536000, immutable",
    }
    if sha256:
        headers["ETag"] = f'"{sha256}"'
        headers["X-Payload-SHA256"] = sha256

    return Response(content=payload, media_type=ARROW_MEDIA_TYPE, headers=headers)
