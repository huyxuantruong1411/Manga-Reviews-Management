"""Unit tests verifying extended MongoDB operators in InMemoryAsyncDB."""

from datetime import datetime, timedelta, timezone

import pytest

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


@pytest.mark.anyio
async def test_all_operator_and_list_regex():
    db = InMemoryAsyncDB()
    await db.mangas.insert_many(
        [
            {"_id": "m1", "tag_ids": ["t1", "t2", "t3"], "alt_titles": ["ja|葬送のフリーレン", "Frieren"]},
            {"_id": "m2", "tag_ids": ["t1"], "alt_titles": ["en|Solo Leveling"]},
        ]
    )

    docs_all = await db.mangas.find({"tag_ids": {"$all": ["t1", "t3"]}}).to_list(length=10)
    assert [d["_id"] for d in docs_all] == ["m1"]

    docs_re = await db.mangas.find({"alt_titles": {"$regex": "frieren", "$options": "i"}}).to_list(length=10)
    assert [d["_id"] for d in docs_re] == ["m1"]


@pytest.mark.anyio
async def test_naive_and_aware_utc_datetime_comparisons():
    db = InMemoryAsyncDB()
    t_naive = datetime(2025, 12, 31, 17, 0, 0)
    t_before = datetime(2025, 12, 31, 16, 59, 59, tzinfo=timezone.utc)
    await db.mangas.insert_many(
        [
            {"_id": "m_in", "completed_at": t_naive},
            {"_id": "m_out", "completed_at": t_before},
        ]
    )

    start_aware = datetime(2025, 12, 31, 17, 0, 0, tzinfo=timezone.utc)
    end_aware = start_aware + timedelta(days=1)
    found = await db.mangas.find({"completed_at": {"$gte": start_aware, "$lt": end_aware}}).to_list(length=10)
    assert [d["_id"] for d in found] == ["m_in"]


@pytest.mark.anyio
async def test_pull_all_positional_nested_items():
    db = InMemoryAsyncDB()
    await db.tierboards.insert_one(
        {
            "_id": "tb1",
            "revision": 1,
            "members": [{"manga_id": "m1"}, {"manga_id": "m2"}],
            "excluded_ids": ["m1", "m3"],
            "tiers": [
                {"row_id": "s", "items": [{"manga_id": "m1"}, {"manga_id": "m2"}]},
                {"row_id": "a", "items": [{"manga_id": "m1"}]},
            ],
        }
    )

    await db.tierboards.update_many(
        {"members.manga_id": "m1"},
        {
            "$pull": {
                "members": {"manga_id": "m1"},
                "excluded_ids": "m1",
                "tiers.$[].items": {"manga_id": "m1"},
            },
            "$inc": {"revision": 1},
        },
    )

    doc = await db.tierboards.find_one({"_id": "tb1"})
    assert doc is not None
    assert doc["revision"] == 2
    assert doc["members"] == [{"manga_id": "m2"}]
    assert doc["excluded_ids"] == ["m3"]
    assert doc["tiers"][0]["items"] == [{"manga_id": "m2"}]
    assert doc["tiers"][1]["items"] == []
