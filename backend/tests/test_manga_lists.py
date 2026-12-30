"""TDD tests for static Manga Lists API, resolve, CSV/JSON export, migration, and delete cascade (WP3)."""

from datetime import datetime, timezone

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI

from backend.database.migrations.m_20261230_manga_lists_tierboards import downgrade, upgrade
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


@pytest.fixture
async def list_env(monkeypatch):
    db = InMemoryAsyncDB()
    now = datetime(2026, 6, 1, 0, 0, tzinfo=timezone.utc)
    m1 = ObjectId("610000000000000000000001")
    m2 = ObjectId("610000000000000000000002")
    m3 = ObjectId("610000000000000000000003")
    m4 = ObjectId("610000000000000000000004")

    await db.mangas.insert_many(
        [
            {
                "_id": m1,
                "mangadex_id": "11111111-1111-1111-1111-111111111111",
                "title": "Frieren: Beyond Journey's End",
                "alt_titles": ["ja|葬送のフリーレン"],
                "author": "Kanehito Yamada",
                "read_status": "completed",
                "completed_at": now,
                "personal_rating": 9.5,
                "tag_ids": ["t-fantasy"],
                "content_rating": "safe",
                "minio_cover_key": f"covers/{m1}.jpg",
                "added_at": now,
                "updated_at": now,
            },
            {
                "_id": m2,
                "mangadex_id": "22222222-2222-2222-2222-222222222222",
                "title": "=HYPERLINK('evil')",
                "alt_titles": ["Formula Manga"],
                "author": "Test",
                "read_status": "reading",
                "personal_rating": 8.0,
                "tag_ids": ["t-action"],
                "content_rating": "safe",
                "minio_cover_key": f"covers/{m2}.jpg",
                "added_at": now,
                "updated_at": now,
            },
            {
                "_id": m3,
                "mangadex_id": "33333333-3333-3333-3333-333333333333",
                "title": "Shadow Duplicate",
                "alt_titles": [],
                "read_status": "unread",
                "personal_rating": 7.0,
                "tag_ids": ["t-drama"],
                "content_rating": "erotica",
                "minio_cover_key": f"covers/{m3}.jpg",
                "added_at": now,
                "updated_at": now,
            },
            {
                "_id": m4,
                "mangadex_id": "44444444-4444-4444-4444-444444444444",
                "title": "Shadow Duplicate",
                "alt_titles": ["Shadow Second"],
                "read_status": "unread",
                "personal_rating": 6.0,
                "tag_ids": ["t-drama"],
                "content_rating": "safe",
                "minio_cover_key": f"covers/{m4}.jpg",
                "added_at": now,
                "updated_at": now,
            },
        ]
    )

    monkeypatch.setattr("backend.services.manga_list_service.get_db", lambda: db)
    monkeypatch.setattr("backend.services.pool_filter_service.get_db", lambda: db)
    monkeypatch.setattr("backend.services.manga_service.get_db", lambda: db)
    monkeypatch.setattr("backend.services.manga_query.get_db", lambda: db)
    monkeypatch.setattr(
        "backend.services.manga_list_service.minio_service.get_presigned_url",
        lambda k: f"http://localhost:9000/manga-library/{k}",
    )
    monkeypatch.setattr(
        "backend.services.manga_service.minio_service.get_presigned_url",
        lambda k: f"http://localhost:9000/manga-library/{k}",
    )
    monkeypatch.setattr(
        "backend.services.pool_filter_service.minio_service.get_presigned_url",
        lambda k: f"http://localhost:9000/manga-library/{k}",
    )

    from backend.routers.manga_lists import router as manga_lists_router

    app = FastAPI()
    app.include_router(manga_lists_router)
    return db, app, [str(m1), str(m2), str(m3), str(m4)]


@pytest.mark.anyio
async def test_manga_list_crud_clone_items_and_concurrency(list_env):
    db, app, ids = list_env
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        # Create
        res = await client.post("/api/manga-lists", json={"name": "Favorites 2026", "initial_manga_ids": [ids[0]]})
        assert res.status_code == 201
        created = res.json()
        list_id = created["_id"]
        assert created["item_count"] == 1
        assert created["revision"] == 1

        # Add items (1 duplicate, 1 new, 1 missing)
        add_res = await client.post(
            f"/api/manga-lists/{list_id}/items",
            json={"manga_ids": [ids[0], ids[1], "610000000000000000009999"], "source": "manual"},
        )
        assert add_res.status_code == 200
        add_data = add_res.json()
        assert add_data["added"] == 1
        assert add_data["skipped_duplicates"] == 1
        assert add_data["missing"] == ["610000000000000000009999"]
        assert add_data["revision"] == 2

        # List summaries include cover_previews
        sum_res = await client.get("/api/manga-lists")
        assert sum_res.status_code == 200
        summaries = sum_res.json()
        assert len(summaries) == 1
        assert len(summaries[0]["cover_previews"]) == 2
        assert "cover_url" in summaries[0]["cover_previews"][0]

        # Stale revision -> 409
        conflict = await client.patch(
            f"/api/manga-lists/{list_id}",
            json={"name": "Stale Rename", "expected_revision": 1},
        )
        assert conflict.status_code == 409

        # Fresh revision -> 200
        renamed = await client.patch(
            f"/api/manga-lists/{list_id}",
            json={"name": "Top Picks", "expected_revision": 2},
        )
        assert renamed.status_code == 200
        assert renamed.json()["name"] == "Top Picks"
        assert renamed.json()["revision"] == 3

        # Clone
        clone_res = await client.post(f"/api/manga-lists/{list_id}/clone", json={"new_name": "Top Picks Copy"})
        assert clone_res.status_code == 201
        clone_id = clone_res.json()["_id"]
        assert clone_id != list_id
        assert clone_res.json()["item_count"] == 2

        # Remove item
        rem_res = await client.post(f"/api/manga-lists/{list_id}/items/remove", json={"manga_ids": [ids[0]]})
        assert rem_res.status_code == 200
        assert rem_res.json()["removed"] == 1
        assert rem_res.json()["item_count"] == 1

        # Delete
        del_res = await client.delete(f"/api/manga-lists/{clone_id}")
        assert del_res.status_code == 204


@pytest.mark.anyio
async def test_from_filter_library_query_and_pool_filter(list_env):
    _, app, ids = list_env
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/api/manga-lists", json={"name": "Filtered"})
        list_id = res.json()["_id"]

        # library_query matches all matching items (not capped at 20)
        lq_res = await client.post(
            f"/api/manga-lists/{list_id}/items/from-filter",
            json={"library_query": {"tags": ["t-drama"]}},
        )
        assert lq_res.status_code == 200
        assert lq_res.json()["added"] == 2

        # pool_filter adds completed manga in 2026
        pf_res = await client.post(
            f"/api/manga-lists/{list_id}/items/from-filter",
            json={
                "pool_filter": {
                    "period": {"preset": "custom", "date_from": "2026-01-01", "date_to": "2026-12-31"},
                    "activities": ["completed"],
                }
            },
        )
        assert pf_res.status_code == 200
        assert pf_res.json()["added"] == 1
        detail = (await client.get(f"/api/manga-lists/{list_id}")).json()
        assert ids[0] in [i["manga_id"] for i in detail["items"]]


@pytest.mark.anyio
async def test_resolve_lines_json_csv_and_export_safety(list_env):
    _, app, ids = list_env
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        lines_text = "\n".join(
            [
                "https://mangadex.org/title/11111111-1111-1111-1111-111111111111/frieren",
                f"/manga/{ids[1]}",
                "葬送のフリーレン",  # duplicate of line 1
                "Shadow Duplicate",  # ambiguous (2 exact matches)
                "Frieren Journey",  # fuzzy -> ambiguous, NEVER auto-selected
                "Totally Nonexistent Title XYZ",
            ]
        )
        r = await client.post("/api/manga-lists/resolve", json={"text": lines_text, "format": "lines"})
        assert r.status_code == 200
        data = r.json()
        matched_ids = [m["manga_id"] for m in data["matched"]]
        assert matched_ids == [ids[0], ids[1]]
        assert len(data["duplicate_inputs"]) == 1
        ambig_raws = [a["raw"] for a in data["ambiguous"]]
        assert "Shadow Duplicate" in ambig_raws
        assert "Frieren Journey" in ambig_raws
        assert data["not_found"] == ["Totally Nonexistent Title XYZ"]

        # CSV with UTF-8 BOM
        csv_content = (
            "\ufeffmanga_id,mangadex_id,title\n,11111111-1111-1111-1111-111111111111,Whatever\n,,Missing One\n"
        )
        r_csv = await client.post("/api/manga-lists/resolve", json={"content": csv_content, "format": "csv"})
        assert r_csv.status_code == 200
        assert [m["manga_id"] for m in r_csv.json()["matched"]] == [ids[0]]
        assert r_csv.json()["not_found"] == ["Missing One"]

        # JSON mangalist.v1
        import json

        payload_json = json.dumps(
            {
                "format": "mangalist.v1",
                "name": "Import",
                "items": [{"manga_id": ids[1]}, {"mangadex_id": "11111111-1111-1111-1111-111111111111"}],
            }
        )
        r_json = await client.post("/api/manga-lists/resolve", json={"content": payload_json, "format": "json"})
        assert r_json.status_code == 200
        assert [m["manga_id"] for m in r_json.json()["matched"]] == [ids[1], ids[0]]

        # Export CSV neutralizes formula injection
        lst = (await client.post("/api/manga-lists", json={"name": "Export", "initial_manga_ids": [ids[1]]})).json()
        exp_csv = await client.get(f"/api/manga-lists/{lst['_id']}/export?format=csv")
        assert exp_csv.status_code == 200
        assert "'=HYPERLINK" in exp_csv.text

        exp_json = await client.get(f"/api/manga-lists/{lst['_id']}/export?format=json")
        assert exp_json.status_code == 200
        assert exp_json.json()["format"] == "mangalist.v1"


@pytest.mark.anyio
async def test_migration_up_up_down_idempotent_and_delete_manga_cleanup(list_env, monkeypatch):
    db, app, ids = list_env
    # Upgrade twice, then downgrade
    u1 = await upgrade(db)
    u2 = await upgrade(db)
    d1 = await downgrade(db)
    assert u1["created"] > 0
    assert u2["created"] > 0
    assert d1["dropped"] > 0

    # Insert a list and a tierboard referencing ids[0], then delete manga ids[0]
    await db.manga_lists.insert_one(
        {
            "_id": ObjectId(),
            "name": "L",
            "name_normalized": "l",
            "items": [{"manga_id": ids[0], "added_at": datetime.now(timezone.utc), "source": "manual"}],
            "revision": 1,
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        }
    )
    await db.tierboards.insert_one(
        {
            "_id": ObjectId(),
            "title": "TB",
            "members": [{"manga_id": ids[0], "origin": "manual", "added_at": datetime.now(timezone.utc)}],
            "excluded_ids": [ids[0]],
            "tiers": [{"row_id": "s", "label": "S", "color_key": "crimson", "items": [{"manga_id": ids[0]}]}],
            "revision": 1,
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        }
    )

    from backend.services.manga_service import MangaService

    monkeypatch.setattr("backend.services.manga_service.minio_service.delete_cover", lambda k: True)
    deleted = await MangaService().delete_manga(ids[0])
    assert deleted is True

    lst = await db.manga_lists.find_one({"name": "L"})
    assert lst["items"] == []
    assert lst["revision"] == 2

    tb = await db.tierboards.find_one({"title": "TB"})
    assert tb["members"] == []
    assert tb["excluded_ids"] == []
    assert tb["tiers"][0]["items"] == []
    assert tb["revision"] == 2
