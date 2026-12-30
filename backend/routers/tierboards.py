"""FastAPI router for general Tierboards (/api/tierboards)."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException, Path, Response

from backend.models.tierboard import (
    TierboardCloneRequest,
    TierboardCreateRequest,
    TierboardDetailResponse,
    TierboardImportPreviewRequest,
    TierboardImportPreviewResponse,
    TierboardImportRequest,
    TierboardPoolPreviewRequest,
    TierboardPoolPreviewResponse,
    TierboardSummaryItem,
    TierboardSyncPreviewRequest,
    TierboardSyncPreviewResponse,
    TierboardSyncRequest,
    TierboardUpdateRequest,
)
from backend.services.tierboard_service import (
    TierboardNotFoundError,
    TierboardRevisionConflictError,
    TierboardValidationError,
    tierboard_service,
)
from backend.services.tierlist_service import TierlistAccessDeniedError

router = APIRouter(prefix="/api/tierboards", tags=["Tierboards"])


@router.post("/pool-preview", response_model=TierboardPoolPreviewResponse)
async def preview_tierboard_pool(payload: TierboardPoolPreviewRequest):
    """Preview matching manga pool for a PoolFilter without creating a board."""
    return await tierboard_service.preview_pool(payload.filter)


@router.get("", response_model=List[TierboardSummaryItem])
async def list_tierboards():
    """Return summaries of all general tierboards with up to 4 cover previews."""
    return await tierboard_service.list_summaries()


@router.post("", response_model=TierboardDetailResponse, status_code=201)
async def create_tierboard(payload: TierboardCreateRequest):
    """Create a new general tierboard from a filter and/or static manga lists."""
    try:
        return await tierboard_service.create_tierboard(payload)
    except TierboardValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/{board_id}", response_model=TierboardDetailResponse)
async def get_tierboard(board_id: str = Path(...)):
    """Get full hydrated detail for a general tierboard."""
    try:
        return await tierboard_service.get_tierboard(board_id)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/{board_id}", response_model=TierboardDetailResponse)
async def update_tierboard(payload: TierboardUpdateRequest, board_id: str = Path(...)):
    """Update title, settings, tiers, or exclusions with optimistic locking."""
    try:
        return await tierboard_service.update_tierboard(board_id, payload)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except TierboardRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except TierlistAccessDeniedError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except TierboardValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.delete("/{board_id}", status_code=204)
async def delete_tierboard(board_id: str = Path(...)):
    """Delete a general tierboard."""
    try:
        await tierboard_service.delete_tierboard(board_id)
        return Response(status_code=204)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{board_id}/clone", response_model=TierboardDetailResponse, status_code=201)
async def clone_tierboard(payload: TierboardCloneRequest, board_id: str = Path(...)):
    """Clone an existing general tierboard."""
    try:
        return await tierboard_service.clone_tierboard(board_id, payload)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{board_id}/auto-seed", response_model=TierboardDetailResponse)
async def auto_seed_tierboard(board_id: str = Path(...)):
    """Distribute rated unranked pool items into tiers without touching ranked or excluded items."""
    try:
        return await tierboard_service.auto_seed_tierboard(board_id)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{board_id}/import-preview", response_model=TierboardImportPreviewResponse)
async def preview_tierboard_import(payload: TierboardImportPreviewRequest, board_id: str = Path(...)):
    """Classify candidate manga IDs as new, already placed, excluded, or missing."""
    try:
        return await tierboard_service.import_preview(board_id, payload)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{board_id}/import", response_model=TierboardDetailResponse)
async def import_tierboard_items(payload: TierboardImportRequest, board_id: str = Path(...)):
    """Add new manga IDs and optionally restore excluded items without altering existing placements."""
    try:
        return await tierboard_service.import_items(board_id, payload)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except TierboardRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except TierboardValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{board_id}/sync-preview", response_model=TierboardSyncPreviewResponse)
async def preview_tierboard_sync(payload: TierboardSyncPreviewRequest, board_id: str = Path(...)):
    """Preview filter drift: newly matching works and filter-origin works no longer matching."""
    try:
        return await tierboard_service.sync_preview(board_id, payload)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except TierboardValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{board_id}/sync", response_model=TierboardDetailResponse)
async def sync_tierboard(payload: TierboardSyncRequest, board_id: str = Path(...)):
    """Apply confirmed sync additions, exclusions, and removals atomically."""
    try:
        return await tierboard_service.sync_board(board_id, payload)
    except TierboardNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except TierboardRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except TierboardValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
