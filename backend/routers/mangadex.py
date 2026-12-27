from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Path, Query, Response

from backend.routers import stream_mode
from backend.services.cover_guard import decide_level, encode_ref
from backend.services.mangadex_service import mangadex_service

router = APIRouter(prefix="/api/mangadex", tags=["MangaDex Proxy"])


@router.get("/search")
async def search_mangadex(query: str = Query(..., min_length=1)):
    """Search manga directly on MangaDex (proxy)."""
    try:
        results = await mangadex_service.search_manga(query)
        return results
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error searching MangaDex: {e}")


@router.get("/manga/{mangadex_id}/languages")
async def get_manga_languages(mangadex_id: str = Path(...)):
    """Get list of available translated languages for a manga."""
    try:
        languages = await mangadex_service.get_available_languages(mangadex_id)
        return languages
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching languages: {e}")


@router.get("/manga/{mangadex_id}/chapters")
async def get_manga_chapters(mangadex_id: str = Path(...), lang: str = Query("en", description="Language code")):
    """Get aggregate list of chapters for a manga in a specific language."""
    try:
        chapters = await mangadex_service.get_manga_chapters(mangadex_id, lang)
        return chapters
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching chapters: {e}")


def _detect_image_media_type(data: bytes) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    return "image/jpeg"


@router.get("/cover-proxy")
async def proxy_mangadex_cover(url: str = Query(..., min_length=1)):
    """Proxy a MangaDex cover image for browser previews when direct CDN access fails."""
    parsed = urlparse(url.strip())
    if (
        parsed.scheme != "https"
        or parsed.netloc.lower() != "uploads.mangadex.org"
        or not parsed.path.startswith("/covers/")
        or ".." in parsed.path
        or parsed.username
        or parsed.password
    ):
        raise HTTPException(status_code=400, detail="Only https://uploads.mangadex.org/covers/ URLs are allowed")

    rules = await stream_mode.rules_cache.get()
    if rules.enabled:
        from backend.services.cover_guard import decide_strength, strength_to_level

        ref = ("u", url.strip())
        facts = await stream_mode.cover_guard.get_facts([ref])
        strength = decide_strength(rules, None, facts.get(ref))
        if strength is not None:
            if strength > 0:
                return await stream_mode.safe_cover_response(
                    encode_ref(ref),
                    max(1, strength_to_level(strength)),
                    rules.style,
                    rules.mute_skin,
                    strength=strength,
                    no_store=True,
                )
        else:
            level = decide_level(rules, None, facts.get(ref))
            if level > 0:
                return await stream_mode.safe_cover_response(
                    encode_ref(ref), level, rules.style, rules.mute_skin, no_store=True
                )

    image_bytes = await mangadex_service.download_image_bytes(url.strip())
    if not image_bytes and not url.strip().endswith((".512.jpg", ".256.jpg")):
        image_bytes = await mangadex_service.download_cover_with_fallback(url.strip())
    if not image_bytes:
        raise HTTPException(status_code=502, detail="Could not fetch cover image from MangaDex")

    return Response(
        content=image_bytes,
        media_type=_detect_image_media_type(image_bytes),
        headers={"Cache-Control": "no-store"},
    )
