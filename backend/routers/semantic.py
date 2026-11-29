"""Thin FastAPI router for Semantic Feature Extraction (`/api/semantic/*`, 09)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from backend.config import settings
from backend.database.connection import get_db
from backend.models.semantic import CapabilitiesResponseDTO, StageCatalogItemDTO
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db
from backend.services.semantic.registry.stage_registry import get_stage_registry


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
            hint="Đặt SEMANTIC_ENABLED=true trong cấu hình backend để sử dụng.",
        )


def get_db_safe() -> Any | None:
    try:
        return get_db()
    except RuntimeError:
        return None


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
