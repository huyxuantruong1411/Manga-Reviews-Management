"""Regression tests for MangaDex metadata sync, Redis cache invalidation, and cover import/proxy."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI

from backend.routers import manga as manga_router
from backend.routers import mangadex as mangadex_router
from backend.services.manga_service import MangaDexSyncError, manga_service
from backend.services.mangadex_service import MangaDexService
from backend.services.sync_manager_service import SyncManagerService
from backend.services.tracker_service import fetch_tracker_metadata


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
async def test_sync_manga_metadata_invalidates_redis_cache_and_updates_status():
    manga_id = str(ObjectId())
    initial_doc = {
        "_id": ObjectId(manga_id),
        "mangadex_id": "82751029-527f-4129-81f4-e0adad81e89d",
        "title": "Test Manga",
        "alt_titles": [],
        "author": "Author A",
        "artist": "Artist A",
        "status": "ongoing",
        "chapters": None,
        "volumes": None,
        "tag_ids": [],
        "links": [],
        "minio_cover_key": f"covers/{manga_id}.jpg",
        "metadata_locks": {},
        "metadata_provenance": {},
        "metadata_revision": 1,
    }
    updated_doc = {
        **initial_doc,
        "status": "completed",
        "chapters": 17,
        "volumes": 4,
        "metadata_revision": 2,
    }

    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[initial_doc, updated_doc])
    mock_coll.update_one = AsyncMock()
    mock_tags_coll = MagicMock()
    mock_tags_coll.find = MagicMock(return_value=_make_async_cursor([]))

    details = {
        "title": "Test Manga",
        "alt_titles": [],
        "description": "Updated",
        "author": "Author A",
        "artist": "Artist A",
        "authors_meta": [],
        "artists_meta": [],
        "year": "2024",
        "status": "completed",
        "cover_url": "https://uploads.mangadex.org/covers/82751029-527f-4129-81f4-e0adad81e89d/cover.jpg",
        "tags": [],
        "content_rating": "safe",
        "publication_demographic": "seinen",
        "original_language": "ja",
        "last_volume": "4",
        "last_chapter": "17",
        "links": [],
    }

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "_get_tags_collection", return_value=mock_tags_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=details)),
        patch("backend.services.manga_service.mangadex_service.download_image_bytes", AsyncMock(return_value=b"jpeg")),
        patch("backend.services.manga_service.minio_service.upload_cover", return_value=f"covers/{manga_id}.jpg"),
        patch("backend.services.manga_service.minio_service.get_presigned_url", return_value="http://minio/cover.jpg"),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch.object(manga_service, "enrich_manga_tracker_metadata", AsyncMock(return_value=updated_doc)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()) as mock_del_cache,
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()) as mock_del_pattern,
    ):
        res = await manga_service.sync_manga_metadata(manga_id)

    assert res["status"] == "completed"
    assert res["chapters"] == 17
    assert res["volumes"] == 4
    mock_del_cache.assert_awaited_with(f"manga:detail:{manga_id}")
    mock_del_pattern.assert_awaited_with("analytics:*")


@pytest.mark.anyio
async def test_sync_manga_metadata_raises_when_mangadex_fetch_fails():
    manga_id = str(ObjectId())
    initial_doc = {
        "_id": ObjectId(manga_id),
        "mangadex_id": "082b408a-9a6e-4380-aab6-b96141250746",
        "title": "Mentori-Sama",
        "status": "ongoing",
    }
    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(return_value=initial_doc)

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=None)),
    ):
        with pytest.raises(RuntimeError):
            await manga_service.sync_manga_metadata(manga_id)

    # Also verify router maps the upstream failure to 502 instead of silently returning 200
    app = FastAPI()
    app.include_router(manga_router.router)
    with patch.object(
        manga_router.manga_service,
        "sync_manga_metadata",
        AsyncMock(side_effect=MangaDexSyncError("Could not fetch details from MangaDex")),
    ):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test"
        ) as client:
            resp = await client.post(f"/api/manga/{manga_id}/sync")
            assert resp.status_code == 502

    # And SyncManagerService marks sync_logs as failed
    mock_db = MagicMock()
    mock_db.mangas.find_one = AsyncMock(return_value=initial_doc)
    mock_db.sync_logs.insert_one = AsyncMock()
    mock_db.sync_logs.update_one = AsyncMock()
    with (
        patch("backend.services.sync_manager_service.get_db", return_value=mock_db),
        patch(
            "backend.services.sync_manager_service.manga_service.sync_manga_metadata",
            AsyncMock(side_effect=RuntimeError("Could not fetch details from MangaDex")),
        ),
    ):
        sync_res = await SyncManagerService().execute_single_sync(manga_id, {"sync_metadata": True})
    assert sync_res["status"] == "failed"
    assert sync_res["details"]["errors"]


@pytest.mark.anyio
async def test_tracker_enrichment_populates_chapters_volumes_and_invalidates_cache():
    manga_id = str(ObjectId())
    links = [{"title": "AniList", "url": "https://anilist.co/manga/12345"}]
    with (
        patch(
            "backend.services.tracker_service.fetch_anilist_metadata",
            AsyncMock(
                return_value={
                    "id": 12345,
                    "status": "FINISHED",
                    "chapters": 42,
                    "volumes": 5,
                    "start_date": "2020-01-01",
                    "end_date": "2023-05-01",
                    "average_score": 80,
                    "popularity": 1000,
                    "source": "ORIGINAL",
                    "format": "MANGA",
                }
            ),
        ),
        patch("backend.services.tracker_service.fetch_jikan_metadata", AsyncMock(return_value=None)),
    ):
        combined_payload = await fetch_tracker_metadata(links)

    assert combined_payload["combined"]["chapters"] == 42
    assert combined_payload["combined"]["volumes"] == 5
    assert combined_payload["combined"]["status"] == "FINISHED"

    manga_doc = {
        "_id": ObjectId(manga_id),
        "title": "Test",
        "links": links,
        "status": "completed",
        "chapters": None,
        "volumes": None,
        "published_start_date": None,
        "published_end_date": None,
        "metadata_locks": {},
    }
    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[manga_doc, {**manga_doc, "chapters": 42, "volumes": 5}])
    mock_coll.update_one = AsyncMock()

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch("backend.services.manga_service.fetch_tracker_metadata", AsyncMock(return_value=combined_payload)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()) as mock_del_cache,
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()) as mock_del_pattern,
    ):
        await manga_service.enrich_manga_tracker_metadata(manga_id, force_refresh=True)

    update_set = mock_coll.update_one.call_args.args[1]["$set"]
    assert update_set["chapters"] == 42
    assert update_set["volumes"] == 5
    assert update_set["published_start_date"] == "2020-01-01"
    assert update_set["published_end_date"] == "2023-05-01"
    mock_del_cache.assert_awaited_with(f"manga:detail:{manga_id}")
    mock_del_pattern.assert_awaited_with("analytics:*")


@pytest.mark.anyio
async def test_sync_falls_back_to_aggregate_when_completed_and_counts_missing():
    manga_id = str(ObjectId())
    initial_doc = {
        "_id": ObjectId(manga_id),
        "mangadex_id": "082b408a-9a6e-4380-aab6-b96141250746",
        "title": "No Last Volume Manga",
        "alt_titles": [],
        "author": "A",
        "artist": "A",
        "status": "ongoing",
        "chapters": None,
        "volumes": None,
        "tag_ids": [],
        "links": [],
        "minio_cover_key": f"covers/{manga_id}.jpg",
        "metadata_locks": {},
        "metadata_provenance": {},
        "metadata_revision": 1,
    }
    updated_doc = {**initial_doc, "status": "completed", "volumes": 2, "chapters": 10}
    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[initial_doc, updated_doc, updated_doc])
    mock_coll.update_one = AsyncMock()
    mock_tags_coll = MagicMock()
    mock_tags_coll.find = MagicMock(return_value=_make_async_cursor([]))

    details = {
        "title": "No Last Volume Manga",
        "alt_titles": [],
        "description": "",
        "author": "A",
        "artist": "A",
        "authors_meta": [],
        "artists_meta": [],
        "year": "2025",
        "status": "completed",
        "cover_url": None,
        "tags": [],
        "content_rating": "safe",
        "publication_demographic": None,
        "original_language": "ja",
        "last_volume": "",
        "last_chapter": None,
        "links": [],
    }

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "_get_tags_collection", return_value=mock_tags_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=details)),
        patch(
            "backend.services.manga_service.mangadex_service.get_manga_aggregate_counts",
            AsyncMock(return_value=(2, 10)),
        ),
        patch("backend.services.manga_service.minio_service.object_exists", return_value=True),
        patch("backend.services.manga_service.minio_service.get_presigned_url", return_value="http://minio/cover.jpg"),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch.object(manga_service, "enrich_manga_tracker_metadata", AsyncMock(return_value=initial_doc)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()),
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()),
    ):
        res = await manga_service.sync_manga_metadata(manga_id)

    assert res["volumes"] == 2
    assert res["chapters"] == 10


@pytest.mark.anyio
async def test_import_stream_recovers_cover_via_512_fallback_or_cover_arts():
    dex_id = "4298a281-a29c-4775-9312-c102c86d8124"
    details = {
        "title": "Furueru Migite",
        "alt_titles": [],
        "description": "Desc",
        "author": "Auth",
        "artist": "Art",
        "authors_meta": [],
        "artists_meta": [],
        "year": "2020",
        "status": "completed",
        "cover_url": f"https://uploads.mangadex.org/covers/{dex_id}/file.jpg",
        "tags": [],
        "content_rating": "safe",
        "publication_demographic": None,
        "original_language": "ja",
        "last_volume": "2",
        "last_chapter": "17",
        "links": [],
    }

    async def fake_download(url: str):
        if url.endswith(".512.jpg"):
            return b"\xff\xd8\xff\xe0fake-jpeg"
        return None

    stored_docs = {}

    async def fake_insert(doc):
        stored_docs[doc["_id"]] = dict(doc)
        return SimpleNamespace(inserted_id=doc["_id"])

    async def fake_find_one(query, *args, **kwargs):
        if "mangadex_id" in query:
            return None
        if "_id" in query:
            return stored_docs.get(query["_id"])
        return None

    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=fake_find_one)
    mock_coll.insert_one = AsyncMock(side_effect=fake_insert)
    mock_coll.update_one = AsyncMock()
    mock_tags_coll = MagicMock()
    mock_tags_coll.find = MagicMock(return_value=_make_async_cursor([]))

    from backend.models.manga import MangaCreateDex

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "_get_tags_collection", return_value=mock_tags_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=details)),
        patch("backend.services.manga_service.mangadex_service.download_image_bytes", side_effect=fake_download),
        patch("backend.services.manga_service.minio_service.upload_cover", return_value="covers/ok.jpg") as mock_upload,
        patch(
            "backend.services.manga_service.minio_service.get_presigned_url",
            side_effect=lambda k: f"http://localhost:9000/manga-library/{k}",
        ),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch.object(manga_service, "enrich_manga_tracker_metadata", AsyncMock(return_value=None)),
        patch("backend.services.cover_art_service.cover_art_service.sync_covers_for_manga", AsyncMock(return_value={})),
        patch(
            "backend.services.recommendation_service.recommendation_service.sync_recommendations",
            AsyncMock(return_value={}),
        ),
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()),
    ):
        events = [ev async for ev in manga_service.import_manga_by_dex_stream(MangaCreateDex(mangadex_id=dex_id))]

    done_event = events[-1]
    assert done_event["step"] == "done"
    assert mock_upload.called
    assert done_event["manga"]["cover_url"] is not None
    assert done_event["manga"]["cover_url"].startswith("http://localhost:9000/manga-library/covers/")


@pytest.mark.anyio
async def test_cover_proxy_validates_mangadex_origin_and_proxies_bytes():
    app = FastAPI()
    app.include_router(mangadex_router.router)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test"
    ) as client:
        bad = await client.get("/api/mangadex/cover-proxy", params={"url": "http://127.0.0.1:9000/secret"})
        assert bad.status_code == 400

        with patch.object(
            mangadex_router.mangadex_service,
            "download_image_bytes",
            AsyncMock(return_value=b"\xff\xd8\xff\xe0jpeg"),
        ):
            ok = await client.get(
                "/api/mangadex/cover-proxy",
                params={"url": "https://uploads.mangadex.org/covers/4298a281-a29c-4775-9312-c102c86d8124/abc.jpg"},
            )
            assert ok.status_code == 200
            assert ok.content == b"\xff\xd8\xff\xe0jpeg"
            assert ok.headers["content-type"].startswith("image/")


@pytest.mark.anyio
async def test_download_image_bytes_rejects_html_block_page_on_200():
    service = MangaDexService()
    html_resp = MagicMock(
        status_code=200,
        headers={"content-type": "text/html; charset=utf-8"},
        content=b"<!doctype html><html><body>Challenge</body></html>",
        text="<!doctype html><html><body>Challenge</body></html>",
    )
    html_resp.raise_for_status = MagicMock()
    mock_client = MagicMock()
    mock_client.get = AsyncMock(return_value=html_resp)

    with (
        patch.object(service, "_get_image_client", AsyncMock(return_value=mock_client)),
        patch.object(service, "_download_via_playwright", AsyncMock(return_value=b"\xff\xd8\xff\xe0real-img")) as pw,
    ):
        result = await service.download_image_bytes("https://uploads.mangadex.org/covers/a/b.jpg")

    assert result == b"\xff\xd8\xff\xe0real-img"
    pw.assert_awaited_once()


@pytest.mark.anyio
async def test_enrich_tracker_merges_mal_extended_without_mongo_path_conflict():
    manga_id = str(ObjectId())
    links = [{"title": "MyAnimeList", "url": "https://myanimelist.net/manga/189013"}]
    manga_doc = {
        "_id": ObjectId(manga_id),
        "title": "Mentori-Sama",
        "links": links,
        "status": "completed",
        "chapters": None,
        "volumes": None,
        "published_start_date": None,
        "published_end_date": None,
        "metadata_locks": {},
    }
    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[manga_doc, manga_doc])
    mock_coll.update_one = AsyncMock()

    tracker_payload = {
        "fetched_at": "2026-12-02T00:00:00+00:00",
        "anilist": None,
        "myanimelist": None,
        "combined": {},
    }
    mal_html = """
    <div class="leftside">
      <div class="spaceit_pad"><span class="dark_text">Volumes:</span> 2</div>
      <div class="spaceit_pad"><span class="dark_text">Chapters:</span> 10</div>
      <div class="spaceit_pad"><span class="dark_text">Published:</span> Jan 1, 2025 to Feb 1, 2026</div>
    </div>
    """

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch("backend.services.manga_service.fetch_tracker_metadata", AsyncMock(return_value=tracker_payload)),
        patch("backend.services.mal_enrichment_service.fetch_mal_manga_page_html", AsyncMock(return_value=mal_html)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()),
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()),
    ):
        await manga_service.enrich_manga_tracker_metadata(manga_id, force_refresh=True)

    update_set = mock_coll.update_one.call_args.args[1]["$set"]
    assert "tracker_metadata" in update_set
    assert not any(k.startswith("tracker_metadata.") for k in update_set)
    assert "mal_extended" in update_set["tracker_metadata"]
    assert update_set["volumes"] == 2
    assert update_set["chapters"] == 10
    assert update_set["published_start_date"] == "2025-01-01"
    assert update_set["published_end_date"] == "2026-02-01"
