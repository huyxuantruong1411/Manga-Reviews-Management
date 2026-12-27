"""Integration tests for Stream Mode API, CoverGuard middleware, I5 byte endpoints, tierlist tag_ids, and O5."""

from __future__ import annotations

import hashlib
import io
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import numpy as np
import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from PIL import Image

from backend.services.cover_guard import (
    SAFE_PATH,
    CoverFacts,
    CoverGuard,
    CoverGuardMiddleware,
    StreamRules,
    encode_ref,
)
from backend.services.cover_guard_wiring import RulesCache, rules_from_doc

URL = "http://localhost:9000/manga-library/covers/aaa.jpg?X-Amz-Signature=s"
SAFE_URL = "http://localhost:9000/manga-library/covers/bbb.jpg?X-Amz-Signature=s"
PAGE_URL = "http://localhost:9000/manga-library/chapters/aaa/ch1/001.jpg?X-Amz-Signature=s"
DEX_URL = "https://uploads.mangadex.org/covers/4298a281-a29c-4775-9312-c102c86d8124/abc.jpg"


def _synthetic_png(seed: int = 7, size: tuple[int, int] = (240, 360)) -> bytes:
    rng = np.random.default_rng(seed)
    buf = io.BytesIO()
    arr = rng.integers(0, 256, (size[1], size[0], 3), dtype=np.uint8)
    Image.fromarray(arr).save(buf, "PNG")
    return buf.getvalue()


class _MemoryStore:
    def __init__(self, initial: dict[str, bytes] | None = None):
        self.objects: dict[str, bytes] = dict(initial or {})

    def etag(self, key: str):
        data = self.objects.get(key)
        return None if data is None else hashlib.md5(data).hexdigest()

    def read(self, key: str) -> bytes:
        return self.objects[key]

    def write(self, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = data


class _FakeSettingsColl:
    def __init__(self):
        self.docs: dict[str, dict] = {}

    async def find_one(self, query):
        return self.docs.get(query["_id"])

    async def update_one(self, query, update, upsert=False):
        self.docs[query["_id"]] = {"_id": query["_id"], **update["$set"]}


class _FakeSettingsDb:
    def __init__(self):
        self.settings = _FakeSettingsColl()


def _make_guard_client(enabled: bool) -> TestClient:
    async def rules():
        return StreamRules(enabled=enabled)

    async def facts(refs):
        out = {}
        for r in refs:
            if r == ("k", "covers/bbb.jpg"):
                out[r] = CoverFacts(content_rating="safe")
            elif r == ("k", "covers/aaa.jpg"):
                out[r] = CoverFacts(content_rating="pornographic")
        return out

    guard = CoverGuard(get_rules=rules, get_facts=facts, storage_netlocs=["localhost:9000"], bucket="manga-library")
    app = FastAPI()
    app.add_middleware(CoverGuardMiddleware, guard=guard)

    @app.get("/j")
    def j():
        return {
            "items": [
                {"cover_url": URL, "content_rating": "pornographic"},
                {"cover_url": SAFE_URL, "content_rating": "safe"},
                {"cover_url": "http://localhost:9000/manga-library/covers/unrated.jpg?X-Amz-Signature=s"},
            ],
            "pages": [{"url": PAGE_URL}],
        }

    @app.get("/s")
    def s():
        return StreamingResponse(iter([f'data: {{"cover_url": "{URL}"}}\n\n']), media_type="text/event-stream")

    @app.get("/if-none-match")
    def inm(if_none_match: str | None = None):
        return {"header": if_none_match}

    return TestClient(app)


def test_real_app_middleware_order():
    from backend.main import app

    assert app.user_middleware[-1].cls is CoverGuardMiddleware


def test_json_and_sse_are_sanitised():
    client = _make_guard_client(True)
    res = client.get("/j", headers={"If-None-Match": '"stale"'})
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    body = res.json()
    assert body["items"][0]["cover_url"].startswith(SAFE_PATH)
    assert body["items"][0]["cover_censored"] is True
    assert body["items"][1]["cover_url"] == SAFE_URL
    assert "cover_censored" not in body["items"][1]
    assert body["items"][2]["cover_url"].startswith(SAFE_PATH)
    assert body["items"][2]["cover_censored"] is True
    assert body["pages"][0]["url"] == PAGE_URL

    sse_text = client.get("/s").text
    assert "X-Amz-Signature" not in sse_text and SAFE_PATH in sse_text


def test_disabled_passes_through():
    data = _make_guard_client(False).get("/j").json()
    assert data["items"][0]["cover_url"] == URL
    assert "cover_censored" not in data["items"][0]


def test_stream_mode_settings_and_safe_cover_endpoints(monkeypatch):
    from backend.routers import stream_mode

    fake_db = _FakeSettingsDb()
    fake_cache = RulesCache(lambda: fake_db, ttl=60)
    src = _synthetic_png(42)
    store = _MemoryStore({"covers/sample.png": src})

    monkeypatch.setattr(stream_mode, "rules_cache", fake_cache)
    monkeypatch.setattr(stream_mode, "cover_store", store)
    monkeypatch.setattr(
        stream_mode.mangadex_service,
        "download_cover_with_fallback",
        AsyncMock(return_value=src),
    )

    app = FastAPI()
    app.include_router(stream_mode.router)
    client = TestClient(app)

    # Default unconfigured state
    initial = client.get("/api/stream-mode")
    assert initial.status_code == 200
    assert initial.headers["cache-control"] == "no-store"
    assert initial.json()["configured"] is False
    assert initial.json()["enabled"] is False
    assert initial.json()["levels"] == {
        "suggestive": 0,
        "erotica": 2,
        "pornographic": 3,
        "unknown": 3,
    }

    # Update rules and verify clamping of levels 0..4
    saved = client.put(
        "/api/stream-mode",
        json={
            "enabled": True,
            "levels": {"suggestive": -2, "erotica": 2, "pornographic": 9, "unknown": 3},
            "tag_ids": ["t1"],
            "tag_groups": ["Content"],
            "tag_level": 4,
            "style": "mosaic",
            "mute_skin": True,
        },
    )
    assert saved.status_code == 200
    data = saved.json()
    assert data["configured"] is True
    assert data["enabled"] is True
    assert data["levels"]["suggestive"] == 0
    assert data["levels"]["pornographic"] == 4
    assert data["tag_groups"] == ["content"]
    assert data["style"] == "mosaic"
    assert data["mute_skin"] is True

    # Valid MinIO cover ref returns abstracted WebP with ETag + 304
    token = encode_ref(("k", "covers/sample.png"))
    resp = client.get("/api/covers/safe", params={"ref": token, "level": 3, "style": "cutout"})
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/webp"
    assert resp.headers["cache-control"] == "private, no-cache"
    assert resp.content != src
    etag = resp.headers["etag"]
    not_mod = client.get(
        "/api/covers/safe",
        params={"ref": token, "level": 3, "style": "cutout"},
        headers={"If-None-Match": etag},
    )
    assert not_mod.status_code == 304

    # I2: level=0 and level=99 clamp to 1..4 and never return source bytes
    for bad_level in (0, -5, 99):
        clamped = client.get("/api/covers/safe", params={"ref": token, "level": bad_level, "style": "cutout"})
        assert clamped.status_code == 200
        assert clamped.headers["content-type"] == "image/webp"
        assert clamped.content != src

    # I3: malformed, disallowed, missing, or external x: refs return neutral placeholder with no-store
    bad_refs = [
        "!!!",
        encode_ref(("k", "chapters/a/b.jpg")),
        encode_ref(("k", "covers/missing.jpg")),
        encode_ref(("x", "https://cdn.example.test/x.jpg")),
    ]
    for bad_ref in bad_refs:
        ph = client.get("/api/covers/safe", params={"ref": bad_ref})
        assert ph.status_code == 200
        assert ph.headers["content-type"] == "image/webp"
        assert ph.headers["cache-control"] == "no-store"
        assert ph.content != src


def test_stream_mode_custom_strength_endpoints(monkeypatch):
    from backend.routers import stream_mode

    fake_db = _FakeSettingsDb()
    fake_cache = RulesCache(lambda: fake_db, ttl=60)
    src = _synthetic_png(17)
    store = _MemoryStore({"covers/strength.png": src})

    monkeypatch.setattr(stream_mode, "rules_cache", fake_cache)
    monkeypatch.setattr(stream_mode, "cover_store", store)
    monkeypatch.setattr(
        stream_mode.mangadex_service,
        "download_cover_with_fallback",
        AsyncMock(return_value=src),
    )

    app = FastAPI()
    app.include_router(stream_mode.router)
    client = TestClient(app)

    saved = client.put(
        "/api/stream-mode",
        json={
            "enabled": True,
            "levels": {"suggestive": 0, "erotica": 1, "pornographic": 2, "unknown": 3},
            "strengths": {"suggestive": -10, "erotica": 25, "pornographic": 140, "unknown": 60},
            "tag_strength": 35,
            "style": "mesh",
            "mute_skin": False,
        },
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["strengths"] == {"suggestive": 0, "erotica": 25, "pornographic": 100, "unknown": 60}
    assert body["tag_strength"] == 35

    token = encode_ref(("k", "covers/strength.png"))
    clamped = client.get("/api/covers/safe", params={"ref": token, "strength": 0, "style": "mesh"})
    assert clamped.status_code == 200
    assert clamped.headers["content-type"] == "image/webp"
    assert clamped.content != src

    gentle = client.get("/api/covers/safe", params={"ref": token, "strength": 20, "style": "mesh"})
    strong = client.get("/api/covers/safe", params={"ref": token, "strength": 90, "style": "mesh"})
    assert gentle.status_code == 200 and strong.status_code == 200
    assert gentle.content != strong.content


@pytest.mark.anyio
async def test_tierlist_cover_image_and_tag_ids_enforcement(monkeypatch):
    from backend.routers import stream_mode, tierlists
    from backend.services.tierlist_service import TierlistService

    src = _synthetic_png(99)
    store = _MemoryStore({"covers/porn.png": src, "covers/safe.png": src})
    fake_db = _FakeSettingsDb()
    fake_cache = RulesCache(lambda: fake_db, ttl=60)

    porn_id = ObjectId()
    safe_id = ObjectId()
    facts_map = {
        ("k", "covers/porn.png"): CoverFacts(content_rating="pornographic", tag_ids=("t-bad",)),
        ("k", "covers/safe.png"): CoverFacts(content_rating="safe", tag_ids=()),
    }

    async def fake_facts(refs):
        return {r: facts_map[r] for r in refs if r in facts_map}

    monkeypatch.setattr(stream_mode, "rules_cache", fake_cache)
    monkeypatch.setattr(stream_mode, "cover_store", store)
    monkeypatch.setattr(stream_mode.cover_guard, "get_facts", fake_facts)

    async def fake_validate(manga_id, minio_key=None):
        if manga_id == str(porn_id):
            if minio_key and minio_key != "covers/porn.png":
                from backend.services.tierlist_service import TierlistAccessDeniedError

                raise TierlistAccessDeniedError("denied")
            return "covers/porn.png"
        return "covers/safe.png"

    monkeypatch.setattr(tierlists.tierlist_service, "validate_and_resolve_cover_key", fake_validate)
    monkeypatch.setattr(
        tierlists.tierlist_service,
        "stream_cover_image_bytes",
        AsyncMock(return_value=(src, "image/png")),
    )

    app = FastAPI()
    app.include_router(tierlists.router)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        # Stream OFF, safe=false -> raw bytes, Cache-Control: no-store
        raw = await client.get(f"/api/tierlists/manga/{porn_id}/cover-image")
        assert raw.status_code == 200
        assert raw.content == src
        assert raw.headers["cache-control"] == "no-store"

        # Stream OFF, safe=1 on pornographic -> abstracted WebP, Cache-Control: no-store
        forced = await client.get(f"/api/tierlists/manga/{porn_id}/cover-image", params={"safe": "1"})
        assert forced.status_code == 200
        assert forced.headers["content-type"] == "image/webp"
        assert forced.headers["cache-control"] == "no-store"
        assert forced.content != src

        # Stream OFF, safe=1 on safe manga -> raw bytes, Cache-Control: no-store
        safe_res = await client.get(f"/api/tierlists/manga/{safe_id}/cover-image", params={"safe": "1"})
        assert safe_res.status_code == 200
        assert safe_res.content == src
        assert safe_res.headers["cache-control"] == "no-store"

        # Cross-manga key stays 403 even when safe=1
        denied = await client.get(
            f"/api/tierlists/manga/{porn_id}/cover-image", params={"minio_key": "covers/other.png", "safe": "1"}
        )
        assert denied.status_code == 403

        # Stream ON -> pornographic censored even without safe=1
        await fake_cache.save(rules_from_doc({"enabled": True}))
        stream_res = await client.get(f"/api/tierlists/manga/{porn_id}/cover-image")
        assert stream_res.status_code == 200
        assert stream_res.headers["content-type"] == "image/webp"
        assert stream_res.headers["cache-control"] == "no-store"
        assert stream_res.content != src

    # HydratedTierItem & comparison diff carry tag_ids (and content_rating on diff)
    tid = ObjectId()
    now = datetime.now(timezone.utc)
    manga_docs = [
        {
            "_id": porn_id,
            "title": "Tagged Work",
            "author": "Alice",
            "artist": "Alice",
            "content_rating": "safe",
            "tag_ids": ["tag-1", "tag-2"],
            "minio_cover_key": "covers/porn.png",
            "created_at": now,
        }
    ]
    tl_doc = {
        "_id": tid,
        "creator_name": "Alice",
        "creator_name_normalized": "alice",
        "title": "Board",
        "tiers": [{"row_id": "r1", "label": "S", "color_key": "crimson", "items": [{"manga_id": str(porn_id)}]}],
        "settings": {},
        "created_at": now,
        "updated_at": now,
    }
    svc = TierlistService()
    with patch("backend.services.tierlist_service.minio_service.get_presigned_url", return_value=URL):
        hydrated = await svc.hydrate_tierlist_doc(tl_doc, all_mangas=manga_docs)
    assert hydrated.tiers[0].items[0].tag_ids == ["tag-1", "tag-2"]


@pytest.mark.anyio
async def test_cover_proxy_enforces_stream_mode_and_no_store(monkeypatch):
    from backend.routers import mangadex, stream_mode

    src = _synthetic_png(12)
    store = _MemoryStore()
    fake_db = _FakeSettingsDb()
    fake_cache = RulesCache(lambda: fake_db, ttl=60)

    monkeypatch.setattr(stream_mode, "rules_cache", fake_cache)
    monkeypatch.setattr(stream_mode, "cover_store", store)
    monkeypatch.setattr(
        stream_mode.mangadex_service,
        "download_cover_with_fallback",
        AsyncMock(return_value=src),
    )
    monkeypatch.setattr(
        mangadex.mangadex_service,
        "download_image_bytes",
        AsyncMock(return_value=src),
    )

    safe_dex = "https://uploads.mangadex.org/covers/safe-dex-id/ok.jpg"

    async def fake_facts(refs):
        return {("u", safe_dex): CoverFacts(content_rating="safe")} if ("u", safe_dex) in refs else {}

    monkeypatch.setattr(stream_mode.cover_guard, "get_facts", fake_facts)

    app = FastAPI()
    app.include_router(mangadex.router)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        bad = await client.get("/api/mangadex/cover-proxy", params={"url": "http://127.0.0.1:9000/secret"})
        assert bad.status_code == 400

        # Disabled -> raw bytes, no-store
        off = await client.get("/api/mangadex/cover-proxy", params={"url": DEX_URL})
        assert off.status_code == 200
        assert off.content == src
        assert off.headers["cache-control"] == "no-store"

        # Enabled -> unknown cover abstracted, no-store
        await fake_cache.save(rules_from_doc({"enabled": True}))
        censored = await client.get("/api/mangadex/cover-proxy", params={"url": DEX_URL})
        assert censored.status_code == 200
        assert censored.headers["content-type"] == "image/webp"
        assert censored.headers["cache-control"] == "no-store"
        assert censored.content != src

        # Enabled -> known safe cover passes through raw, no-store
        allowed = await client.get("/api/mangadex/cover-proxy", params={"url": safe_dex})
        assert allowed.status_code == 200
        assert allowed.content == src
        assert allowed.headers["cache-control"] == "no-store"


def _make_async_cursor(items):
    class _Cursor:
        def __init__(self, data):
            self._data = list(data)

        def __aiter__(self):
            self._iter = iter(self._data)
            return self

        async def __anext__(self):
            try:
                return next(self._iter)
            except StopIteration:
                raise StopAsyncIteration

    return _Cursor(items)


@pytest.mark.anyio
async def test_o5_recommendations_include_content_rating_and_tag_ids():
    from backend.services.mangadex_service import MangaDexService
    from backend.services.recommendation_service import RecommendationService

    dex_service = MangaDexService()
    rec_id = "b5927aa9-ad95-4ece-a5b8-f8e6e8905e4e"
    source_id = "082b408a-9a6e-4380-aab6-b96141250746"

    async def fake_request(endpoint, params=None):
        if endpoint.endswith("/recommendation"):
            return {
                "data": [
                    {
                        "attributes": {"score": 0.9},
                        "relationships": [
                            {
                                "id": rec_id,
                                "type": "manga",
                                "attributes": {
                                    "title": {"en": "Safe Rec"},
                                    "status": "ongoing",
                                    "year": 2024,
                                    "contentRating": "safe",
                                },
                            }
                        ],
                    }
                ]
            }
        if endpoint == "/manga":
            return {
                "data": [{"id": rec_id, "relationships": [{"type": "cover_art", "attributes": {"fileName": "f.jpg"}}]}]
            }
        return None

    with patch.object(dex_service, "_request", side_effect=fake_request):
        recs = await dex_service.get_manga_recommendations(source_id)
    assert recs[0]["content_rating"] == "safe"

    # sync_recommendations caches content_rating; get_recommendations merges local content_rating & tag_ids
    manga_oid = ObjectId()
    local_oid = ObjectId()
    mock_db = MagicMock()
    mock_db.mangas.find_one = AsyncMock(return_value={"_id": manga_oid, "mangadex_id": source_id, "title": "Root"})
    mock_db.mangas.find = MagicMock(
        return_value=_make_async_cursor(
            [
                {
                    "_id": local_oid,
                    "mangadex_id": rec_id,
                    "read_status": "reading",
                    "minio_cover_key": f"covers/{local_oid}.jpg",
                    "content_rating": "erotica",
                    "tag_ids": ["t9"],
                }
            ]
        )
    )
    stored_cache = {}

    async def fake_update_one(q, upd, upsert=False):
        stored_cache.update(upd["$set"])

    mock_db.manga_recommendations.update_one = AsyncMock(side_effect=fake_update_one)
    mock_db.manga_recommendations.find_one = AsyncMock(
        side_effect=lambda q: {
            **stored_cache,
            "expires_at": datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1),
        }
    )

    with (
        patch("backend.services.recommendation_service.get_db", return_value=mock_db),
        patch(
            "backend.services.recommendation_service.mangadex_service.get_manga_recommendations",
            AsyncMock(return_value=recs),
        ),
        patch(
            "backend.services.recommendation_service.minio_service.get_presigned_url",
            side_effect=lambda key: f"http://localhost:9000/manga-library/{key}",
        ),
    ):
        svc = RecommendationService()
        await svc.sync_recommendations(str(manga_oid))
        assert stored_cache["recommendations"][0]["content_rating"] == "erotica"
        merged = await svc.get_recommendations(str(manga_oid))
    assert merged[0]["content_rating"] == "erotica"
    assert merged[0]["tag_ids"] == ["t9"]
