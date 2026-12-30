"""FastAPI router for static Manga Lists (/api/manga-lists)."""

from __future__ import annotations

from typing import List, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Response

from backend.models.manga_list import (
    MangaListAddFromFilterRequest,
    MangaListAddItemsRequest,
    MangaListAddItemsResponse,
    MangaListCloneRequest,
    MangaListCreateRequest,
    MangaListDetail,
    MangaListRemoveItemsRequest,
    MangaListRemoveItemsResponse,
    MangaListResolveRequest,
    MangaListResolveResponse,
    MangaListSummary,
    MangaListUpdateRequest,
)
from backend.services.manga_list_service import (
    MangaListNotFoundError,
    MangaListRevisionConflictError,
    MangaListValidationError,
    manga_list_service,
)

router = APIRouter(prefix="/api/manga-lists", tags=["Manga Lists"])


@router.get("", response_model=List[MangaListSummary])
async def list_manga_lists():
    """Return summaries of all static manga lists with up to 4 cover previews."""
    return await manga_list_service.list_summaries()


@router.post("", response_model=MangaListDetail, status_code=201)
async def create_manga_list(payload: MangaListCreateRequest):
    """Create a new static manga list."""
    try:
        return await manga_list_service.create_list(payload)
    except MangaListValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/resolve", response_model=MangaListResolveResponse)
async def resolve_manga_list_inputs(payload: MangaListResolveRequest):
    """Resolve pasted lines, MangaDex links, JSON, or CSV against library without mutating DB."""
    try:
        return await manga_list_service.resolve_inputs(payload)
    except MangaListValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/{list_id}", response_model=MangaListDetail)
async def get_manga_list(list_id: str = Path(...)):
    """Get full hydrated detail for a single manga list."""
    try:
        return await manga_list_service.get_list(list_id)
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.patch("/{list_id}", response_model=MangaListDetail)
async def update_manga_list(payload: MangaListUpdateRequest, list_id: str = Path(...)):
    """Rename or update description of a manga list with optimistic locking."""
    try:
        return await manga_list_service.update_list(list_id, payload)
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MangaListRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.delete("/{list_id}", status_code=204)
async def delete_manga_list(list_id: str = Path(...)):
    """Delete a static manga list."""
    try:
        await manga_list_service.delete_list(list_id)
        return Response(status_code=204)
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{list_id}/clone", response_model=MangaListDetail, status_code=201)
async def clone_manga_list(payload: MangaListCloneRequest, list_id: str = Path(...)):
    """Clone an existing manga list."""
    try:
        return await manga_list_service.clone_list(list_id, payload)
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/{list_id}/items", response_model=MangaListAddItemsResponse)
async def add_manga_list_items(payload: MangaListAddItemsRequest, list_id: str = Path(...)):
    """Add manga IDs to a list, skipping duplicates and reporting missing IDs."""
    try:
        return await manga_list_service.add_items(
            list_id,
            payload.manga_ids,
            source=payload.source,
            expected_revision=payload.expected_revision,
        )
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MangaListRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except MangaListValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{list_id}/items/remove", response_model=MangaListRemoveItemsResponse)
async def remove_manga_list_items(payload: MangaListRemoveItemsRequest, list_id: str = Path(...)):
    """Remove manga IDs from a list."""
    try:
        return await manga_list_service.remove_items(
            list_id,
            payload.manga_ids,
            expected_revision=payload.expected_revision,
        )
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MangaListRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/{list_id}/items/from-filter", response_model=MangaListAddItemsResponse)
async def add_manga_list_items_from_filter(payload: MangaListAddFromFilterRequest, list_id: str = Path(...)):
    """Add all matching mangas from either pool_filter or library_query."""
    try:
        return await manga_list_service.add_items_from_filter(list_id, payload)
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MangaListRevisionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except MangaListValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/{list_id}/export")
async def export_manga_list(
    list_id: str = Path(...),
    format: Literal["json", "csv"] = Query("json"),
):
    """Export a manga list as mangalist.v1 JSON or formula-safe UTF-8 CSV."""
    try:
        content, media_type, filename = await manga_list_service.export_list(list_id, format)
        return Response(
            content=content.encode("utf-8"),
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )
    except MangaListNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
