"""Stream-mode settings and safe-cover endpoints."""

from typing import Literal, Optional

from fastapi import APIRouter, Header, Query, Response
from pydantic import BaseModel, Field

from backend.services import safe_cover_service as safe
from backend.services.cover_guard_wiring import (
    MinioCoverStore,
    build_cover_guard,
    rules_from_doc,
    rules_to_doc,
)
from backend.services.mangadex_service import mangadex_service
from backend.services.minio_service import minio_service

router = APIRouter(tags=["Stream Mode"])
cover_guard, rules_cache = build_cover_guard()
cover_store = MinioCoverStore(minio_service)


class StreamModePayload(BaseModel):
    enabled: bool
    levels: dict[str, int] = Field(default_factory=dict)
    tag_ids: list[str] = Field(default_factory=list)
    tag_groups: list[str] = Field(default_factory=list)
    tag_level: int = Field(3, ge=1, le=4)
    style: Literal["cutout", "mesh", "mosaic", "bands"] = "cutout"
    mute_skin: bool = False
    strengths: Optional[dict[str, int]] = None
    tag_strength: Optional[int] = Field(None, ge=0, le=100)


@router.get("/api/stream-mode")
async def read_stream_mode(response: Response):
    response.headers["Cache-Control"] = "no-store"
    rules = await rules_cache.get()
    return {**rules_to_doc(rules), "configured": await rules_cache.is_configured()}


@router.put("/api/stream-mode")
async def write_stream_mode(payload: StreamModePayload, response: Response):
    await rules_cache.save(rules_from_doc(payload.model_dump()))
    return await read_stream_mode(response)


async def safe_cover_response(
    token: str,
    level: int,
    style: str,
    mute_skin: bool,
    *,
    strength: Optional[int] = None,
    if_none_match: Optional[str] = None,
    no_store: bool = False,
) -> Response:
    cover = await safe.get_safe_cover(
        token,
        level,
        style,
        mute_skin,
        store=cover_store,
        fetch_external=mangadex_service.download_cover_with_fallback,
        strength=strength,
    )
    if cover.placeholder or no_store:
        return Response(cover.data, media_type=cover.content_type, headers={"Cache-Control": "no-store"})
    etag = f'"{cover.etag}"'
    headers = {"Cache-Control": "private, no-cache", "ETag": etag}
    if if_none_match == etag:
        return Response(status_code=304, headers=headers)
    return Response(cover.data, media_type=cover.content_type, headers=headers)


@router.get("/api/covers/safe")
async def safe_cover(
    ref: str = Query("", max_length=4096),
    level: int = Query(3),
    strength: Optional[int] = Query(None),
    style: str = Query("cutout"),
    skin: bool = Query(False),
    if_none_match: Optional[str] = Header(None),
):
    return await safe_cover_response(ref, level, style, skin, strength=strength, if_none_match=if_none_match)
