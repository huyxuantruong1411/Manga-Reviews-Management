"""Regression tests for keeping primary manga cover art updated to the latest MangaDex cover."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from bson import ObjectId

from backend.services.cover_art_service import CoverArtService
from backend.services.manga_service import manga_service
from backend.services.mangadex_service import MangaDexService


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
async def test_get_manga_details_extracts_cover_id():
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    cover_id = "2b1406eb-5752-49f3-8f55-887a3f2c4b92"
    payload = {
        "data": {
            "id": dex_id,
            "attributes": {
                "title": {"en": "Mentori-Sama"},
                "altTitles": [],
                "description": {"en": "Test"},
                "year": 2023,
                "status": "completed",
                "tags": [],
                "links": {},
            },
            "relationships": [
                {"id": cover_id, "type": "cover_art", "attributes": {"fileName": "4118bc83.jpg"}},
            ],
        }
    }

    service = MangaDexService()
    with patch.object(service, "_request", AsyncMock(return_value=payload)):
        details = await service.get_manga_details(dex_id)

    assert details is not None
    assert details["cover_id"] == cover_id
    assert details["cover_url"] == f"https://uploads.mangadex.org/covers/{dex_id}/4118bc83.jpg"


@pytest.mark.anyio
async def test_sync_manga_metadata_updates_cover_key_without_overwriting_old_cover_art():
    manga_id = str(ObjectId())
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    old_cover_id = "ae23af0c-df05-40d3-8fc1-e02647f57ba6"
    new_cover_id = "2b1406eb-5752-49f3-8f55-887a3f2c4b92"
    old_key = f"cover-arts/{dex_id}/{old_cover_id}.jpg"
    new_key = f"cover-arts/{dex_id}/{new_cover_id}.jpg"

    initial_doc = {
        "_id": ObjectId(manga_id),
        "mangadex_id": dex_id,
        "title": "Mentori-Sama",
        "alt_titles": [],
        "author": "Author",
        "artist": "Artist",
        "status": "ongoing",
        "chapters": 5,
        "volumes": 1,
        "tag_ids": [],
        "links": [],
        "minio_cover_key": old_key,
        "metadata_locks": {},
        "metadata_provenance": {},
        "metadata_revision": 1,
    }
    updated_doc = {**initial_doc, "status": "completed", "minio_cover_key": new_key, "metadata_revision": 2}

    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[initial_doc, updated_doc])
    mock_coll.update_one = AsyncMock()
    mock_tags_coll = MagicMock()
    mock_tags_coll.find = MagicMock(return_value=_make_async_cursor([]))

    details = {
        "title": "Mentori-Sama",
        "alt_titles": [],
        "description": "Updated",
        "author": "Author",
        "artist": "Artist",
        "authors_meta": [],
        "artists_meta": [],
        "year": "2023",
        "status": "completed",
        "cover_id": new_cover_id,
        "cover_url": f"https://uploads.mangadex.org/covers/{dex_id}/4118bc83.jpg",
        "tags": [],
        "content_rating": "safe",
        "publication_demographic": None,
        "original_language": "ja",
        "last_volume": "2",
        "last_chapter": "10",
        "links": [],
    }

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "_get_tags_collection", return_value=mock_tags_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=details)),
        patch(
            "backend.services.manga_service.mangadex_service.download_cover_with_fallback",
            AsyncMock(return_value=b"new-vol-2-jpeg"),
        ),
        patch("backend.services.manga_service.minio_service.upload_cover") as mock_upload,
        patch(
            "backend.services.manga_service.minio_service.get_presigned_url",
            side_effect=lambda k: f"http://minio/{k}",
        ),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch.object(manga_service, "enrich_manga_tracker_metadata", AsyncMock(return_value=updated_doc)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()),
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()),
    ):
        res = await manga_service.sync_manga_metadata(manga_id)

    mock_upload.assert_called_once_with(new_key, b"new-vol-2-jpeg")
    update_set = mock_coll.update_one.call_args.args[1]["$set"]
    assert update_set["minio_cover_key"] == new_key
    assert res["minio_cover_key"] == new_key
    assert res["cover_url"] == f"http://minio/{new_key}"


@pytest.mark.anyio
async def test_sync_manga_metadata_without_cover_id_does_not_overwrite_shared_cover_art_key():
    manga_id = str(ObjectId())
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    old_key = f"cover-arts/{dex_id}/old-cover-id.jpg"
    expected_default_key = f"covers/{manga_id}.jpg"

    initial_doc = {
        "_id": ObjectId(manga_id),
        "mangadex_id": dex_id,
        "title": "Test",
        "alt_titles": [],
        "author": "A",
        "artist": "A",
        "status": "ongoing",
        "tag_ids": [],
        "links": [],
        "minio_cover_key": old_key,
        "metadata_locks": {},
        "metadata_provenance": {},
        "metadata_revision": 1,
    }
    updated_doc = {**initial_doc, "minio_cover_key": expected_default_key}

    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[initial_doc, updated_doc])
    mock_coll.update_one = AsyncMock()
    mock_tags_coll = MagicMock()
    mock_tags_coll.find = MagicMock(return_value=_make_async_cursor([]))

    details = {
        "title": "Test",
        "alt_titles": [],
        "description": "",
        "author": "A",
        "artist": "A",
        "authors_meta": [],
        "artists_meta": [],
        "year": "2023",
        "status": "completed",
        "cover_url": f"https://uploads.mangadex.org/covers/{dex_id}/latest.jpg",
        "tags": [],
        "links": [],
    }

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "_get_tags_collection", return_value=mock_tags_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=details)),
        patch(
            "backend.services.manga_service.mangadex_service.download_cover_with_fallback",
            AsyncMock(return_value=b"jpeg"),
        ),
        patch("backend.services.manga_service.minio_service.upload_cover") as mock_upload,
        patch(
            "backend.services.manga_service.minio_service.get_presigned_url",
            side_effect=lambda k: f"http://minio/{k}",
        ),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch.object(manga_service, "enrich_manga_tracker_metadata", AsyncMock(return_value=updated_doc)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()),
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()),
    ):
        await manga_service.sync_manga_metadata(manga_id)

    mock_upload.assert_called_once_with(expected_default_key, b"jpeg")
    assert mock_coll.update_one.call_args.args[1]["$set"]["minio_cover_key"] == expected_default_key


@pytest.mark.anyio
async def test_sync_manga_metadata_skips_cover_upload_when_cover_locked():
    manga_id = str(ObjectId())
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    locked_key = f"covers/{manga_id}.jpg"

    initial_doc = {
        "_id": ObjectId(manga_id),
        "mangadex_id": dex_id,
        "title": "Locked Cover",
        "alt_titles": [],
        "author": "A",
        "artist": "A",
        "status": "ongoing",
        "tag_ids": [],
        "links": [],
        "minio_cover_key": locked_key,
        "metadata_locks": {"minio_cover_key": True},
        "metadata_provenance": {},
        "metadata_revision": 1,
    }
    mock_coll = MagicMock()
    mock_coll.find_one = AsyncMock(side_effect=[initial_doc, initial_doc])
    mock_coll.update_one = AsyncMock()
    mock_tags_coll = MagicMock()
    mock_tags_coll.find = MagicMock(return_value=_make_async_cursor([]))

    details = {
        "title": "Locked Cover",
        "alt_titles": [],
        "description": "",
        "author": "A",
        "artist": "A",
        "authors_meta": [],
        "artists_meta": [],
        "year": "2023",
        "status": "completed",
        "cover_id": "new-cover-id",
        "cover_url": f"https://uploads.mangadex.org/covers/{dex_id}/latest.jpg",
        "tags": [],
        "links": [],
    }

    with (
        patch.object(manga_service, "_get_mangas_collection", return_value=mock_coll),
        patch.object(manga_service, "_get_tags_collection", return_value=mock_tags_coll),
        patch("backend.services.manga_service.mangadex_service.get_manga_details", AsyncMock(return_value=details)),
        patch("backend.services.manga_service.mangadex_service.download_cover_with_fallback") as mock_download,
        patch("backend.services.manga_service.minio_service.upload_cover") as mock_upload,
        patch("backend.services.manga_service.minio_service.get_presigned_url", return_value="http://minio/locked.jpg"),
        patch.object(manga_service, "log_action", AsyncMock()),
        patch.object(manga_service, "enrich_manga_tracker_metadata", AsyncMock(return_value=initial_doc)),
        patch("backend.services.manga_service.delete_cache", AsyncMock()),
        patch("backend.services.manga_service.delete_cache_pattern", AsyncMock()),
    ):
        await manga_service.sync_manga_metadata(manga_id)

    mock_download.assert_not_called()
    mock_upload.assert_not_called()
    assert mock_coll.update_one.call_args.args[1]["$set"]["minio_cover_key"] == locked_key


@pytest.mark.anyio
async def test_sync_covers_for_manga_updates_primary_cover_and_invalidates_cache():
    manga_id = str(ObjectId())
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    old_cover_id = "ae23af0c-df05-40d3-8fc1-e02647f57ba6"
    new_cover_id = "2b1406eb-5752-49f3-8f55-887a3f2c4b92"
    old_key = f"cover-arts/{dex_id}/{old_cover_id}.jpg"
    new_key = f"cover-arts/{dex_id}/{new_cover_id}.jpg"

    manga_doc = {
        "_id": ObjectId(manga_id),
        "title": "Mentori-Sama",
        "mangadex_id": dex_id,
        "minio_cover_key": old_key,
        "metadata_locks": {},
    }
    mock_db = MagicMock()
    mock_db.mangas.find_one = AsyncMock(return_value=manga_doc)
    mock_db.mangas.update_one = AsyncMock()
    mock_db.settings.find_one = AsyncMock(return_value=None)
    mock_db.cover_arts.update_one = AsyncMock()

    covers_meta = [
        {
            "mangadex_cover_id": old_cover_id,
            "file_name": "vol1.jpg",
            "volume": "1",
            "description": "",
            "locale": "ja",
            "version": 1,
            "created_at": "2023-01-01T00:00:00+00:00",
            "updated_at": "2023-01-01T00:00:00+00:00",
        },
        {
            "mangadex_cover_id": new_cover_id,
            "file_name": "vol2.jpg",
            "volume": "2",
            "description": "",
            "locale": "ja",
            "version": 1,
            "created_at": "2024-06-01T00:00:00+00:00",
            "updated_at": "2024-06-01T00:00:00+00:00",
        },
    ]

    service = CoverArtService()
    with (
        patch("backend.services.cover_art_service.get_db", return_value=mock_db),
        patch(
            "backend.services.cover_art_service.mangadex_service.get_manga_covers", AsyncMock(return_value=covers_meta)
        ),
        patch(
            "backend.services.cover_art_service.mangadex_service.get_manga_details",
            AsyncMock(
                return_value={
                    "cover_id": new_cover_id,
                    "cover_url": f"https://uploads.mangadex.org/covers/{dex_id}/vol2.jpg",
                }
            ),
        ),
        patch(
            "backend.services.cover_art_service.mangadex_service.download_image_bytes",
            AsyncMock(return_value=b"cover-bytes"),
        ),
        patch("backend.services.cover_art_service.minio_service.upload_cover"),
        patch(
            "backend.services.cover_art_service.minio_service.get_presigned_url",
            side_effect=lambda k: f"http://minio/{k}",
        ),
        patch("backend.services.cover_art_service.delete_cache", AsyncMock()) as mock_del_cache,
        patch("backend.services.cover_art_service.delete_cache_pattern", AsyncMock()) as mock_del_pattern,
    ):
        res = await service.sync_covers_for_manga(manga_id)

    assert res["covers_synced"] == 2
    assert res["primary_cover_updated"] is True
    assert res["minio_cover_key"] == new_key
    assert res["cover_url"] == f"http://minio/{new_key}"
    mock_db.mangas.update_one.assert_awaited_once()
    assert mock_db.mangas.update_one.call_args.args[1]["$set"]["minio_cover_key"] == new_key
    mock_del_cache.assert_awaited_with(f"manga:detail:{manga_id}")
    mock_del_pattern.assert_awaited_with("analytics:*")


@pytest.mark.anyio
async def test_sync_covers_for_manga_respects_cover_lock():
    manga_id = str(ObjectId())
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    locked_key = f"covers/{manga_id}.jpg"
    new_cover_id = "2b1406eb-5752-49f3-8f55-887a3f2c4b92"

    manga_doc = {
        "_id": ObjectId(manga_id),
        "title": "Custom Cover Manga",
        "mangadex_id": dex_id,
        "minio_cover_key": locked_key,
        "metadata_locks": {"cover_url": True},
    }
    mock_db = MagicMock()
    mock_db.mangas.find_one = AsyncMock(return_value=manga_doc)
    mock_db.mangas.update_one = AsyncMock()
    mock_db.settings.find_one = AsyncMock(return_value=None)
    mock_db.cover_arts.update_one = AsyncMock()

    covers_meta = [
        {
            "mangadex_cover_id": new_cover_id,
            "file_name": "vol2.jpg",
            "volume": "2",
            "description": "",
            "locale": "ja",
            "version": 1,
            "created_at": "2024-06-01T00:00:00+00:00",
            "updated_at": "2024-06-01T00:00:00+00:00",
        }
    ]

    service = CoverArtService()
    with (
        patch("backend.services.cover_art_service.get_db", return_value=mock_db),
        patch(
            "backend.services.cover_art_service.mangadex_service.get_manga_covers", AsyncMock(return_value=covers_meta)
        ),
        patch(
            "backend.services.cover_art_service.mangadex_service.get_manga_details",
            AsyncMock(return_value={"cover_id": new_cover_id}),
        ),
        patch(
            "backend.services.cover_art_service.mangadex_service.download_image_bytes",
            AsyncMock(return_value=b"cover-bytes"),
        ),
        patch("backend.services.cover_art_service.minio_service.upload_cover"),
        patch(
            "backend.services.cover_art_service.minio_service.get_presigned_url", return_value="http://minio/locked.jpg"
        ),
        patch("backend.services.cover_art_service.delete_cache", AsyncMock()),
        patch("backend.services.cover_art_service.delete_cache_pattern", AsyncMock()),
    ):
        res = await service.sync_covers_for_manga(manga_id)

    assert res["covers_synced"] == 1
    assert res["primary_cover_updated"] is False
    mock_db.mangas.update_one.assert_not_awaited()


@pytest.mark.anyio
async def test_sync_covers_for_manga_fallback_selects_latest_numbered_volume_when_details_unavailable():
    manga_id = str(ObjectId())
    dex_id = "082b408a-9a6e-4380-aab6-b96141250746"
    vol1_id = "ae23af0c-df05-40d3-8fc1-e02647f57ba6"
    vol2_id = "2b1406eb-5752-49f3-8f55-887a3f2c4b92"
    promo_id = "99999999-5752-49f3-8f55-887a3f2c4b92"
    old_key = f"covers/{manga_id}.jpg"
    expected_key = f"cover-arts/{dex_id}/{vol2_id}.jpg"

    manga_doc = {
        "_id": ObjectId(manga_id),
        "title": "Mentori-Sama",
        "mangadex_id": dex_id,
        "minio_cover_key": old_key,
        "metadata_locks": {},
    }
    mock_db = MagicMock()
    mock_db.mangas.find_one = AsyncMock(return_value=manga_doc)
    mock_db.mangas.update_one = AsyncMock()
    mock_db.settings.find_one = AsyncMock(return_value=None)
    mock_db.cover_arts.update_one = AsyncMock()

    covers_meta = [
        {
            "mangadex_cover_id": vol1_id,
            "file_name": "vol1.jpg",
            "volume": "1",
            "description": "",
            "locale": "ja",
            "version": 1,
            "created_at": "2023-01-01T00:00:00+00:00",
            "updated_at": "2023-01-01T00:00:00+00:00",
        },
        {
            "mangadex_cover_id": vol2_id,
            "file_name": "vol2.jpg",
            "volume": "2",
            "description": "",
            "locale": "ja",
            "version": 1,
            "created_at": "2024-06-01T00:00:00+00:00",
            "updated_at": "2024-06-01T00:00:00+00:00",
        },
        {
            "mangadex_cover_id": promo_id,
            "file_name": "promo.jpg",
            "volume": None,
            "description": "Bonus",
            "locale": "ja",
            "version": 1,
            "created_at": "2025-01-01T00:00:00+00:00",
            "updated_at": "2025-01-01T00:00:00+00:00",
        },
    ]

    service = CoverArtService()
    with (
        patch("backend.services.cover_art_service.get_db", return_value=mock_db),
        patch(
            "backend.services.cover_art_service.mangadex_service.get_manga_covers", AsyncMock(return_value=covers_meta)
        ),
        patch("backend.services.cover_art_service.mangadex_service.get_manga_details", AsyncMock(return_value=None)),
        patch(
            "backend.services.cover_art_service.mangadex_service.download_image_bytes",
            AsyncMock(return_value=b"cover-bytes"),
        ),
        patch("backend.services.cover_art_service.minio_service.upload_cover"),
        patch(
            "backend.services.cover_art_service.minio_service.get_presigned_url",
            side_effect=lambda k: f"http://minio/{k}",
        ),
        patch("backend.services.cover_art_service.delete_cache", AsyncMock()),
        patch("backend.services.cover_art_service.delete_cache_pattern", AsyncMock()),
    ):
        res = await service.sync_covers_for_manga(manga_id)

    assert res["primary_cover_updated"] is True
    assert res["minio_cover_key"] == expected_key
    assert mock_db.mangas.update_one.call_args.args[1]["$set"]["minio_cover_key"] == expected_key
