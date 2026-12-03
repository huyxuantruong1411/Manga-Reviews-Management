"""Regression tests for recommendation cover art resolution and fallbacks."""

from datetime import datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from bson import ObjectId

from backend.services.mangadex_service import MangaDexService
from backend.services.recommendation_service import RecommendationService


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
async def test_get_manga_recommendations_includes_all_content_ratings_for_covers():
    service = MangaDexService()
    rec_id = "b5927aa9-ad95-4ece-a5b8-f8e6e8905e4e"
    source_id = "082b408a-9a6e-4380-aab6-b96141250746"

    rec_payload = {
        "data": [
            {
                "attributes": {"score": 0.85},
                "relationships": [
                    {
                        "id": rec_id,
                        "type": "manga",
                        "attributes": {"title": {"en": "Erotica Rec"}, "status": "completed", "year": 2020},
                    }
                ],
            }
        ]
    }
    manga_batch_payload = {
        "data": [
            {
                "id": rec_id,
                "relationships": [{"type": "cover_art", "attributes": {"fileName": "cov123.jpg"}}],
            }
        ]
    }

    captured_calls = []

    async def fake_request(endpoint, params=None):
        captured_calls.append((endpoint, params))
        if endpoint.endswith("/recommendation"):
            return rec_payload
        if endpoint == "/manga":
            return manga_batch_payload
        return None

    with patch.object(service, "_request", side_effect=fake_request):
        recs = await service.get_manga_recommendations(source_id)

    assert len(recs) == 1
    assert recs[0]["cover_url"] == f"https://uploads.mangadex.org/covers/{rec_id}/cov123.jpg.256.jpg"
    batch_call = [p for ep, p in captured_calls if ep == "/manga"][0]
    assert batch_call["contentRating[]"] == service.CONTENT_RATINGS


@pytest.mark.anyio
async def test_get_recommendations_uses_local_minio_cover_and_backfills_missing_cached_covers():
    manga_oid = ObjectId()
    local_rec_oid = ObjectId()
    local_dex_id = "11111111-1111-1111-1111-111111111111"
    ext_dex_id = "22222222-2222-2222-2222-222222222222"

    cache_doc = {
        "manga_id": str(manga_oid),
        "mangadex_manga_id": "00000000-0000-0000-0000-000000000000",
        "expires_at": datetime.utcnow() + timedelta(days=3),
        "recommendations": [
            {
                "mangadex_id": local_dex_id,
                "score": 0.9,
                "title": "Local Manga",
                "cover_url": None,
                "status": "completed",
                "year": "2020",
            },
            {
                "mangadex_id": ext_dex_id,
                "score": 0.8,
                "title": "External Erotica Manga",
                "cover_url": None,
                "status": "completed",
                "year": "2021",
            },
        ],
    }

    mock_db = MagicMock()
    mock_db.mangas.find_one = AsyncMock(
        return_value={"_id": manga_oid, "mangadex_id": "00000000-0000-0000-0000-000000000000"}
    )
    mock_db.mangas.find = MagicMock(
        return_value=_make_async_cursor(
            [
                {
                    "_id": local_rec_oid,
                    "mangadex_id": local_dex_id,
                    "read_status": "reading",
                    "minio_cover_key": f"covers/{local_rec_oid}.jpg",
                }
            ]
        )
    )
    mock_db.manga_recommendations.find_one = AsyncMock(return_value=cache_doc)
    mock_db.manga_recommendations.update_one = AsyncMock()

    with (
        patch("backend.services.recommendation_service.get_db", return_value=mock_db),
        patch(
            "backend.services.recommendation_service.minio_service.get_presigned_url",
            side_effect=lambda key: f"http://localhost:9000/manga-library/{key}",
        ),
        patch(
            "backend.services.recommendation_service.mangadex_service.get_cover_urls_by_manga_ids",
            AsyncMock(return_value={ext_dex_id: f"https://uploads.mangadex.org/covers/{ext_dex_id}/ext.jpg.256.jpg"}),
        ),
    ):
        recs = await RecommendationService().get_recommendations(str(manga_oid))

    by_id = {r["mangadex_id"]: r for r in recs}
    assert by_id[local_dex_id]["cover_url"] == f"http://localhost:9000/manga-library/covers/{local_rec_oid}.jpg"
    assert by_id[ext_dex_id]["cover_url"] == f"https://uploads.mangadex.org/covers/{ext_dex_id}/ext.jpg.256.jpg"
    assert mock_db.manga_recommendations.update_one.await_count == 1
