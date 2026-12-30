"""Behavior-locking parity tests for MangaService.get_mangas before extracting manga_query.py."""

from datetime import datetime, timezone

import pytest
from bson import ObjectId

from backend.services.manga_service import MangaService
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


@pytest.fixture
async def seeded_db(monkeypatch):
    db = InMemoryAsyncDB()
    now = datetime(2026, 6, 1, 0, 0, tzinfo=timezone.utc)
    await db.creators.insert_one(
        {
            "_id": ObjectId("600000000000000000000001"),
            "creator_id": "cid-inoue",
            "mangadex_id": "dx-inoue",
            "slug": "takehiko-inoue",
            "name": "Takehiko Inoue",
        }
    )
    await db.mangas.insert_many(
        [
            {
                "_id": ObjectId("600000000000000000000101"),
                "mangadex_id": "md-1",
                "title": "Frieren: Beyond Journey's End",
                "alt_titles": ["ja|葬送のフリーレン", "Sousou no Frieren"],
                "author": "Kanehito Yamada",
                "artist": "Tsukasa Abe",
                "creators": [{"creator_id": "cid-yamada", "name": "Kanehito Yamada", "role": "author"}],
                "read_status": "completed",
                "personal_rating": 9.5,
                "tag_ids": ["t-fantasy", "t-drama"],
                "content_rating": "safe",
                "publication_demographic": "shounen",
                "status": "ongoing",
                "original_language": "ja",
                "year": "2020",
                "added_at": now,
                "updated_at": now,
            },
            {
                "_id": ObjectId("600000000000000000000102"),
                "mangadex_id": None,
                "title": "Vagabond",
                "alt_titles": ["バガボンド"],
                "author": "Takehiko Inoue, Eiji Yoshikawa",
                "artist": "Takehiko Inoue",
                "creators": [],  # Legacy empty creators array for fallback test
                "read_status": "reading",
                "personal_rating": 10.0,
                "tag_ids": ["t-action", "t-drama"],
                "content_rating": "suggestive",
                "publication_demographic": "seinen",
                "status": "hiatus",
                "original_language": "ja",
                "year": "1998",
                "added_at": now,
                "updated_at": now,
            },
            {
                "_id": ObjectId("600000000000000000000103"),
                "mangadex_id": "md-3",
                "title": "Solo Leveling",
                "alt_titles": ["en|Only I Level Up"],
                "author": "Chugong",
                "artist": "DUBU",
                "creators": [{"creator_id": "cid-chugong", "name": "Chugong", "role": "author"}],
                "read_status": "dropped",
                "personal_rating": 6.5,
                "tag_ids": ["t-action", "t-fantasy"],
                "content_rating": "safe",
                "publication_demographic": "shounen",
                "status": "completed",
                "original_language": "ko",
                "year": "2018",
                "added_at": now,
                "updated_at": now,
            },
            {
                "_id": ObjectId("600000000000000000000104"),
                "mangadex_id": "md-4",
                "title": "No Year Manual",
                "alt_titles": [],
                "author": "Anon",
                "artist": "Anon",
                "creators": [],
                "read_status": "unread",
                "personal_rating": None,
                "tag_ids": ["t-slice"],
                "content_rating": "erotica",
                "publication_demographic": "josei",
                "status": "completed",
                "original_language": "vi",
                "year": "N/A",
                "added_at": now,
                "updated_at": now,
            },
        ]
    )

    monkeypatch.setattr("backend.services.manga_service.get_db", lambda: db)
    monkeypatch.setattr("backend.services.manga_service.minio_service.get_presigned_url", lambda k: f"http://minio/{k}")
    return db


@pytest.mark.anyio
async def test_get_mangas_search_and_status_filters(seeded_db):
    svc = MangaService()

    # Single-word & alt_titles search
    res = await svc.get_mangas(search="Sousou")
    assert [i["title"] for i in res["items"]] == ["Frieren: Beyond Journey's End"]

    # Multi-word search across fields
    res_mw = await svc.get_mangas(search="Frieren Yamada")
    assert [i["title"] for i in res_mw["items"]] == ["Frieren: Beyond Journey's End"]

    # Read status include + exclude
    res_rs = await svc.get_mangas(read_statuses=["completed", "reading"], exclude_read_statuses=["reading"])
    assert [i["title"] for i in res_rs["items"]] == ["Frieren: Beyond Journey's End"]

    # Manual vs MangaDex
    res_manual = await svc.get_mangas(is_manual=True)
    assert [i["title"] for i in res_manual["items"]] == ["Vagabond"]
    res_dex = await svc.get_mangas(is_manual=False)
    assert res_dex["total"] == 3


@pytest.mark.anyio
async def test_get_mangas_tags_metadata_and_exclude_wins(seeded_db):
    svc = MangaService()

    # tag_mode=all
    res_all = await svc.get_mangas(tags=["t-fantasy", "t-drama"], tag_mode="all")
    assert [i["title"] for i in res_all["items"]] == ["Frieren: Beyond Journey's End"]

    # tag_mode=any with exclude_tags winning over include
    res_any = await svc.get_mangas(tags=["t-fantasy", "t-action"], tag_mode="any", exclude_tags=["t-drama"])
    assert [i["title"] for i in res_any["items"]] == ["Solo Leveling"]

    # Metadata filters
    res_meta = await svc.get_mangas(
        content_ratings=["safe"],
        demographics=["shounen"],
        statuses=["completed"],
        original_languages=["ko"],
    )
    assert [i["title"] for i in res_meta["items"]] == ["Solo Leveling"]


@pytest.mark.anyio
async def test_get_mangas_creators_ratings_and_year_ranges(seeded_db):
    svc = MangaService()

    # Exact comma-separated author match
    res_auth = await svc.get_mangas(author="Takehiko Inoue")
    assert [i["title"] for i in res_auth["items"]] == ["Vagabond"]

    # creator_id fallback for legacy empty creators array
    res_cid = await svc.get_mangas(creator_id="cid-inoue")
    assert [i["title"] for i in res_cid["items"]] == ["Vagabond"]

    # Rating range
    res_rating = await svc.get_mangas(rating_min=9.0, rating_max=9.5)
    assert [i["title"] for i in res_rating["items"]] == ["Frieren: Beyond Journey's End"]

    # Year range excludes "N/A"
    res_year = await svc.get_mangas(year_start="2015", year_end="2021")
    titles = {i["title"] for i in res_year["items"]}
    assert titles == {"Frieren: Beyond Journey's End", "Solo Leveling"}

    # Exact year
    res_exact_y = await svc.get_mangas(year="1998")
    assert [i["title"] for i in res_exact_y["items"]] == ["Vagabond"]
