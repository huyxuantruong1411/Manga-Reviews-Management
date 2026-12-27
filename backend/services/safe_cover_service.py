"""Generate, cache and serve abstract covers. Never returns source bytes.

Storage and remote download are injected so the logic is testable without MinIO.
"""

from __future__ import annotations

import asyncio
import functools
import hashlib
import io
import logging
from dataclasses import dataclass
from typing import Awaitable, Callable, Optional, Protocol

from PIL import Image

from backend.services import cover_abstraction as ca
from backend.services.cover_guard import decode_ref

logger = logging.getLogger(__name__)

CACHE_PREFIX = "safe-covers/"


class CoverStore(Protocol):
    def etag(self, key: str) -> Optional[str]:
        """Content identifier of an object, or None when it does not exist."""

    def read(self, key: str) -> bytes: ...

    def write(self, key: str, data: bytes, content_type: str) -> None: ...


ExternalFetcher = Callable[[str], Awaitable[Optional[bytes]]]


@dataclass(frozen=True)
class SafeCover:
    data: bytes
    etag: str
    placeholder: bool = False
    content_type: str = "image/webp"


@functools.lru_cache(maxsize=1)
def placeholder() -> SafeCover:
    """Neutral gradient used whenever a safe variant cannot be produced."""
    ramp = Image.linear_gradient("L").resize(ca.OUTPUT_SIZE)
    img = Image.merge(
        "RGB", (ramp.point(lambda v: 30 + v // 6), ramp.point(lambda v: 30 + v // 7), ramp.point(lambda v: 40 + v // 5))
    )
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=85)
    return SafeCover(buf.getvalue(), "placeholder", placeholder=True)


def cache_key(
    ref: str,
    source_id: str,
    level: int,
    style: str,
    mute_skin: bool,
    strength: Optional[int] = None,
) -> str:
    digest = hashlib.sha1(ref.encode()).hexdigest()
    tag = hashlib.sha1(source_id.encode()).hexdigest()[:12]
    skin = "-s" if mute_skin else ""
    suffix = f"s{strength}" if strength is not None else f"l{level}"
    return f"{CACHE_PREFIX}v{ca.ALGO_VERSION}/{digest}/{tag}-{style}-{suffix}{skin}.webp"


def _resolve_style(style: str) -> ca.Style:
    match style:
        case "cutout" | "mesh" | "mosaic" | "bands":
            return style
        case _:
            return "cutout"


async def get_safe_cover(
    token: str,
    level: int,
    style: str,
    mute_skin: bool,
    *,
    store: CoverStore,
    fetch_external: ExternalFetcher,
    strength: Optional[int] = None,
) -> SafeCover:
    level = min(max(level, 1), ca.MAX_LEVEL)  # this endpoint can never yield level 0
    if strength is not None:
        strength = min(max(strength, ca.MIN_STRENGTH), ca.MAX_STRENGTH)
    safe_style = _resolve_style(style)
    try:
        kind, value = decode_ref(token)
        if kind == "x":
            return placeholder()
        if kind == "k":
            source_id = await asyncio.to_thread(store.etag, value)
            if source_id is None:
                return placeholder()
        else:
            source_id = value  # MangaDex file names are content-specific
        target = cache_key(f"{kind}:{value}", source_id, level, safe_style, mute_skin, strength=strength)
        etag = hashlib.sha1(target.encode()).hexdigest()[:16]
        if await asyncio.to_thread(store.etag, target) is not None:
            return SafeCover(await asyncio.to_thread(store.read, target), etag)
        source = await asyncio.to_thread(store.read, value) if kind == "k" else await fetch_external(value)
        if not source:
            return placeholder()
        data = await asyncio.to_thread(
            ca.abstract_cover,
            source,
            level,
            safe_style,
            mute_skin=mute_skin,
            strength=strength,
        )
    except Exception:
        logger.exception("could not build safe cover; serving placeholder")
        return placeholder()
    try:
        await asyncio.to_thread(store.write, target, data, "image/webp")
    except Exception:
        logger.warning("could not cache safe cover", exc_info=True)
    return SafeCover(data, etag)
