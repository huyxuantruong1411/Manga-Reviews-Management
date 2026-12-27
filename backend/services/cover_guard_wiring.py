"""Connects CoverGuard to this project's MongoDB and MinIO.

`load_facts`, `rules_from_doc` and `MinioCoverStore` are unit-tested with fakes.
`build_cover_guard` imports project singletons and must be verified in the real app.
"""

from __future__ import annotations

import time
from typing import Any, Callable, Optional
from urllib.parse import urlsplit

from backend.services.cover_guard import (
    LEVEL_TO_STRENGTH,
    CoverFacts,
    CoverGuard,
    Ref,
    StreamRules,
    encode_ref,
)

SETTINGS_ID = "stream_mode"
_STRICTNESS = {"pornographic": 4, "erotica": 3, "unknown": 2, "suggestive": 1, "safe": 0}


def rules_from_doc(doc: Optional[dict]) -> StreamRules:
    if not doc:
        return StreamRules()
    base = StreamRules()
    levels = {**base.levels, **{k: int(v) for k, v in (doc.get("levels") or {}).items() if k in base.levels}}
    clamped_levels = {k: min(max(v, 0), 4) for k, v in levels.items()}
    raw_strengths = doc.get("strengths")
    strengths: Optional[dict[str, int]] = None
    if isinstance(raw_strengths, dict):
        strengths = {
            k: (min(max(int(raw_strengths[k]), 0), 100) if k in raw_strengths else LEVEL_TO_STRENGTH[clamped_levels[k]])
            for k in base.levels
        }
    raw_tag_strength = doc.get("tag_strength")
    tag_strength = min(max(int(raw_tag_strength), 0), 100) if raw_tag_strength is not None else None
    return StreamRules(
        enabled=bool(doc.get("enabled", False)),
        levels=clamped_levels,
        tag_ids=frozenset(str(t) for t in doc.get("tag_ids") or []),
        tag_groups=frozenset(str(g).lower() for g in doc.get("tag_groups") or []),
        tag_level=min(max(int(doc.get("tag_level", 3)), 1), 4),
        style=doc.get("style") if doc.get("style") in ("cutout", "mesh", "mosaic", "bands") else "cutout",
        mute_skin=bool(doc.get("mute_skin", False)),
        strengths=strengths,
        tag_strength=tag_strength,
    )


def rules_to_doc(rules: StreamRules) -> dict:
    return {
        "enabled": rules.enabled,
        "levels": dict(rules.levels),
        "tag_ids": sorted(rules.tag_ids),
        "tag_groups": sorted(rules.tag_groups),
        "tag_level": rules.tag_level,
        "style": rules.style,
        "mute_skin": rules.mute_skin,
        "strengths": dict(rules.strengths) if rules.strengths is not None else None,
        "tag_strength": rules.tag_strength,
    }


def _identify(ref: Ref) -> tuple[Optional[str], Optional[str]]:
    """(manga _id, mangadex_id) that can be read straight from a key or URL."""
    kind, value = ref
    if kind == "k":
        parts = value.split("/")
        if parts[0] == "covers" and len(parts) == 2:
            return parts[1].rsplit(".", 1)[0], None
        if parts[0] == "cover-arts" and len(parts) == 3:
            return None, parts[1]
    if kind == "u":
        parts = urlsplit(value).path.split("/")  # "", "covers", <dex id>, <file>
        if len(parts) >= 4:
            return None, parts[2]
    return None, None


async def load_facts(
    db: Any,
    refs: list[Ref],
    *,
    to_object_id: Callable[[str], Any] = lambda v: v,
    normalize: Callable[[Any], str] = lambda v: str(v or "unknown").strip().lower(),
) -> dict[Ref, CoverFacts]:
    """Batch lookup. Refs with no matching manga are simply absent (treated as unknown)."""
    keys = [v for k, v in refs if k == "k"]
    by_ref_ids = {ref: _identify(ref) for ref in refs}

    cover_owner: dict[str, str] = {}
    if keys:
        async for doc in db.cover_arts.find({"minio_key": {"$in": keys}}, {"minio_key": 1, "manga_id": 1}):
            cover_owner[doc["minio_key"]] = str(doc["manga_id"])

    ids = {i for i, _ in by_ref_ids.values() if i} | set(cover_owner.values())
    dex = {d for _, d in by_ref_ids.values() if d}
    clauses: list[dict] = []
    if ids:
        clauses.append({"_id": {"$in": [to_object_id(i) for i in ids]}})
    if dex:
        clauses.append({"mangadex_id": {"$in": list(dex)}})
    if keys:
        clauses.append({"minio_cover_key": {"$in": keys}})
    mangas: list[dict] = []
    if clauses:
        projection = {"content_rating": 1, "tag_ids": 1, "mangadex_id": 1, "minio_cover_key": 1}
        mangas = [m async for m in db.mangas.find({"$or": clauses}, projection)]

    tag_ids = {str(t) for m in mangas for t in (m.get("tag_ids") or [])}
    groups: dict[str, str] = {}
    if tag_ids:
        async for tag in db.tags.find({"_id": {"$in": [to_object_id(t) for t in tag_ids]}}, {"group": 1}):
            groups[str(tag["_id"])] = str(tag.get("group") or "").lower()

    overrides: dict[str, dict] = {}
    tokens = [encode_ref(r) for r in refs]
    async for doc in db.cover_safety.find({"_id": {"$in": tokens}}):
        overrides[doc["_id"]] = doc

    result: dict[Ref, CoverFacts] = {}
    for ref, token in zip(refs, tokens, strict=True):
        manga_id, dex_id = by_ref_ids[ref]
        key = ref[1] if ref[0] == "k" else None
        matched = [
            m
            for m in mangas
            if str(m["_id"]) in (manga_id, cover_owner.get(key or ""))
            or (dex_id and m.get("mangadex_id") == dex_id)
            or (key and m.get("minio_cover_key") == key)
        ]
        safety = overrides.get(token) or {}
        if not matched and not safety:
            continue
        tags = tuple(sorted({str(t) for m in matched for t in (m.get("tag_ids") or [])}))
        ratings = [normalize(m.get("content_rating")) for m in matched]
        result[ref] = CoverFacts(
            content_rating=max(ratings, key=lambda r: _STRICTNESS.get(r, 2)) if ratings else None,
            tag_ids=tags,
            tag_groups=tuple(sorted({groups[t] for t in tags if groups.get(t)})),
            floor_level=int(safety.get("floor_level") or 0),
            override_level=safety.get("override_level"),
        )
    return result


class MinioCoverStore:
    """Adapts the project's MinioService to the CoverStore protocol."""

    def __init__(self, service: Any) -> None:
        self.service = service

    def etag(self, key: str) -> Optional[str]:
        try:
            return self.service.client.stat_object(self.service.bucket, key).etag
        except Exception as exc:
            if getattr(exc, "code", None) in ("NoSuchKey", "NoSuchObject"):
                return None
            raise

    def read(self, key: str) -> bytes:
        data, _ = self.service.get_object_stream(key)
        return data

    def write(self, key: str, data: bytes, content_type: str) -> None:
        self.service.put_object_bytes(key, data, content_type)


class RulesCache:
    """Small TTL cache so the middleware does not hit MongoDB on every request."""

    def __init__(self, get_db: Callable[[], Any], ttl: float = 2.0) -> None:
        self.get_db, self.ttl = get_db, ttl
        self._value: Optional[StreamRules] = None
        self._at = 0.0

    async def get(self) -> StreamRules:
        if self._value is None or time.monotonic() - self._at > self.ttl:
            db = self.get_db()
            if db is None:
                return self._value if self._value is not None else StreamRules(enabled=False)
            doc = await db.settings.find_one({"_id": SETTINGS_ID})
            self._value, self._at = rules_from_doc(doc), time.monotonic()
        return self._value

    async def is_configured(self) -> bool:
        db = self.get_db()
        if db is None:
            return False
        return await db.settings.find_one({"_id": SETTINGS_ID}) is not None

    async def save(self, rules: StreamRules) -> None:
        db = self.get_db()
        if db is None:
            raise RuntimeError("Database connection not initialized.")
        await db.settings.update_one({"_id": SETTINGS_ID}, {"$set": rules_to_doc(rules)}, upsert=True)
        self._value = None


def build_cover_guard() -> tuple[CoverGuard, RulesCache]:
    """Production wiring. Imports are local so the helpers above stay testable."""
    from bson import ObjectId

    from backend.config import settings
    from backend.database.connection import db_instance, get_db
    from backend.services.reader_contract_service import normalize_content_rating

    def to_object_id(value: str) -> Any:
        return ObjectId(value) if ObjectId.is_valid(value) else value

    cache = RulesCache(lambda: db_instance.db)

    async def facts(refs: list[Ref]) -> dict[Ref, CoverFacts]:
        return await load_facts(get_db(), refs, to_object_id=to_object_id, normalize=normalize_content_rating)

    netlocs = {settings.minio_endpoint}
    if settings.minio_endpoint.startswith(("localhost:", "127.0.0.1:")):
        port = settings.minio_endpoint.rsplit(":", 1)[1]
        netlocs |= {f"localhost:{port}", f"127.0.0.1:{port}"}
    guard = CoverGuard(get_rules=cache.get, get_facts=facts, storage_netlocs=netlocs, bucket=settings.minio_bucket)
    return guard, cache
