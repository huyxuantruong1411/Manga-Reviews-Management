"""TDD tests for general Tierboards CRUD, import, sync, auto-seed, 409/422, and stream-safe covers (WP4)."""

from datetime import datetime, timezone

import httpx
import pytest
from bson import ObjectId
from fastapi import FastAPI

from backend.services.cover_guard import CoverFacts, CoverGuard, CoverGuardMiddleware, StreamRules
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


@pytest.fixture
async def tb_env(monkeypatch):
    db = InMemoryAsyncDB()
    now_2026 = datetime(2026, 3, 1, 10, 0, tzinfo=timezone.utc)
    m1 = ObjectId("630000000000000000000001")
    m2 = ObjectId("630000000000000000000002")
    m3 = ObjectId("630000000000000000000003")
    m4 = ObjectId("630000000000000000000004")

    await db.mangas.insert_many(
        [
            {
                "_id": m1,
                "title": "One",
                "read_status": "completed",
                "completed_at": now_2026,
                "personal_rating": 9.5,
                "content_rating": "safe",
                "tag_ids": ["t1"],
                "minio_cover_key": f"covers/{m1}.jpg",
            },
            {
                "_id": m2,
                "title": "Two Sensitive",
                "read_status": "completed",
                "completed_at": now_2026,
                "personal_rating": 8.0,
                "content_rating": "erotica",
                "tag_ids": ["t1"],
                "minio_cover_key": f"covers/{m2}.jpg",
            },
            {
                "_id": m3,
                "title": "Three Manual",
                "read_status": "unread",
                "personal_rating": 7.0,
                "content_rating": "safe",
                "tag_ids": ["t2"],
                "minio_cover_key": f"covers/{m3}.jpg",
            },
            {
                "_id": m4,
                "title": "Four Future",
                "read_status": "unread",
                "personal_rating": 6.0,
                "content_rating": "safe",
                "tag_ids": ["t1"],
                "minio_cover_key": f"covers/{m4}.jpg",
            },
        ]
    )

    monkeypatch.setattr("backend.services.tierboard_service.get_db", lambda: db)
    monkeypatch.setattr("backend.services.pool_filter_service.get_db", lambda: db)
    monkeypatch.setattr("backend.services.tierlist_service.get_db", lambda: db)
    monkeypatch.setattr(
        "backend.services.tierboard_service.minio_service.get_presigned_url",
        lambda k: f"http://localhost:9000/manga-library/{k}",
    )
    monkeypatch.setattr(
        "backend.services.pool_filter_service.minio_service.get_presigned_url",
        lambda k: f"http://localhost:9000/manga-library/{k}",
    )

    from backend.routers.tierboards import router as tierboards_router

    app = FastAPI()
    app.include_router(tierboards_router)
    return db, app, [str(m1), str(m2), str(m3), str(m4)]


@pytest.mark.anyio
async def test_tierboard_crud_invariants_autoseed_and_409(tb_env):
    _, app, ids = tb_env
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        # Create from 2026 completed filter, excluding m2
        res = await client.post(
            "/api/tierboards",
            json={
                "title": "2026 Tierlist",
                "filter": {
                    "period": {"preset": "this_year", "date_from": "2026-01-01", "date_to": "2026-12-31"},
                    "activities": ["completed"],
                },
                "excluded_ids": [ids[1]],
            },
        )
        assert res.status_code == 201
        tb = res.json()
        tb_id = tb["_id"]
        assert tb["settings"]["show_title"] is False
        assert tb["settings"]["show_rating"] is False
        assert [i["manga_id"] for i in tb["unranked_pool"]] == [ids[0]]
        assert [i["manga_id"] for i in tb["excluded_pool"]] == [ids[1]]
        assert tb["unranked_pool"][0]["last_read_at"] is not None

        # Duplicate manga across tiers -> 422
        dup_tiers = list(tb["tiers"])
        dup_tiers[0] = {**dup_tiers[0], "items": [{"manga_id": ids[0]}]}
        dup_tiers[1] = {**dup_tiers[1], "items": [{"manga_id": ids[0]}]}
        bad = await client.put(
            f"/api/tierboards/{tb_id}",
            json={"tiers": dup_tiers, "expected_revision": tb["revision"]},
        )
        assert bad.status_code == 422

        # Cross-manga selected_minio_key -> 403/422
        rogue_tiers = list(tb["tiers"])
        rogue_tiers[0] = {
            **rogue_tiers[0],
            "items": [{"manga_id": ids[0], "selected_minio_key": f"covers/{ids[2]}.jpg"}],
        }
        rogue = await client.put(
            f"/api/tierboards/{tb_id}",
            json={"tiers": rogue_tiers, "expected_revision": tb["revision"]},
        )
        assert rogue.status_code in (403, 422)

        # Auto-seed ranks unranked m1 into S (9.5 >= 9.0), leaves excluded m2 excluded
        seeded = (await client.post(f"/api/tierboards/{tb_id}/auto-seed")).json()
        assert [i["manga_id"] for i in seeded["tiers"][0]["items"]] == [ids[0]]
        assert [i["manga_id"] for i in seeded["excluded_pool"]] == [ids[1]]

        # Stale revision -> 409
        stale = await client.put(
            f"/api/tierboards/{tb_id}",
            json={"title": "Stale", "expected_revision": 1},
        )
        assert stale.status_code == 409

        # Clone & Delete
        cloned = await client.post(f"/api/tierboards/{tb_id}/clone", json={"new_title": "Clone 2026"})
        assert cloned.status_code == 201
        assert (await client.delete(f"/api/tierboards/{cloned.json()['_id']}")).status_code == 204


@pytest.mark.anyio
async def test_tierboard_import_and_sync_protect_manual_and_excluded(tb_env):
    db, app, ids = tb_env
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        tb = (
            await client.post(
                "/api/tierboards",
                json={
                    "title": "Sync Board",
                    "filter": {
                        "period": {"preset": "this_year", "date_from": "2026-01-01", "date_to": "2026-12-31"},
                        "activities": ["completed"],
                    },
                    "excluded_ids": [ids[1]],
                },
            )
        ).json()
        tb_id = tb["_id"]

        # Rank m1 in S
        tiers = tb["tiers"]
        tiers[0]["items"] = [{"manga_id": ids[0]}]
        tb = (
            await client.put(
                f"/api/tierboards/{tb_id}",
                json={"tiers": tiers, "expected_revision": tb["revision"]},
            )
        ).json()

        # Import preview: m1 already in S, m2 excluded, m3 new, fake missing
        imp_prev = (
            await client.post(
                f"/api/tierboards/{tb_id}/import-preview",
                json={"manga_ids": [ids[0], ids[1], ids[2], "630000000000000000009999"]},
            )
        ).json()
        assert [i["manga_id"] for i in imp_prev["new"]] == [ids[2]]
        assert imp_prev["already"][0]["item"]["manga_id"] == ids[0]
        assert imp_prev["already"][0]["row_id"] == tiers[0]["row_id"]
        assert [i["manga_id"] for i in imp_prev["excluded"]] == [ids[1]]
        assert imp_prev["missing"] == ["630000000000000000009999"]

        # Import m3 as manual (do NOT restore m2)
        tb = (
            await client.post(
                f"/api/tierboards/{tb_id}/import",
                json={"add_ids": [ids[2]], "restore_ids": [], "origin": "manual", "expected_revision": tb["revision"]},
            )
        ).json()
        assert [i["manga_id"] for i in tb["tiers"][0]["items"]] == [ids[0]]
        assert [i["manga_id"] for i in tb["unranked_pool"]] == [ids[2]]

        # Now mark m4 Completed in 2026; sync preview must suggest m4 to_add, NOT m2 (excluded), NOT m3 (manual) in no_longer_matching
        await db.mangas.update_one(
            {"_id": ObjectId(ids[3])},
            {"$set": {"read_status": "completed", "completed_at": datetime(2026, 5, 1, 0, 0, tzinfo=timezone.utc)}},
        )
        sync_prev = (await client.post(f"/api/tierboards/{tb_id}/sync-preview", json={})).json()
        assert [i["manga_id"] for i in sync_prev["to_add"]] == [ids[3]]
        assert sync_prev["no_longer_matching"] == []

        # Apply sync adding m4 -> m1 stays in S, m3 stays in pool
        tb = (
            await client.post(
                f"/api/tierboards/{tb_id}/sync",
                json={"add_ids": [ids[3]], "exclude_ids": [], "remove_ids": [], "expected_revision": tb["revision"]},
            )
        ).json()
        assert [i["manga_id"] for i in tb["tiers"][0]["items"]] == [ids[0]]
        assert {i["manga_id"] for i in tb["unranked_pool"]} == {ids[2], ids[3]}


@pytest.mark.anyio
async def test_stream_safe_covers_rewrites_tierboard_responses(tb_env):
    _, base_app, ids = tb_env

    async def get_rules():
        return StreamRules(enabled=True, levels={"erotica": 3, "unknown": 3}, style="cutout")

    async def get_facts(refs):
        return {ref: CoverFacts(content_rating="erotica" if ids[1] in ref[1] else "safe") for ref in refs}

    guard = CoverGuard(
        get_rules=get_rules,
        get_facts=get_facts,
        storage_netlocs=("localhost:9000",),
        bucket="manga-library",
    )
    guarded_app = CoverGuardMiddleware(base_app, guard=guard)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=guarded_app), base_url="http://test") as client:
        res = await client.post(
            "/api/tierboards",
            json={
                "title": "Stream Board",
                "filter": {
                    "period": {"preset": "this_year", "date_from": "2026-01-01", "date_to": "2026-12-31"},
                    "activities": ["completed"],
                },
            },
        )
        assert res.status_code == 201
        body = res.json()
        sens = next(i for i in body["unranked_pool"] if i["manga_id"] == ids[1])
        assert sens["cover_url"].startswith("/api/covers/safe?")
        assert sens["cover_censored"] is True
        assert f"covers/{ids[1]}.jpg" not in str(body)
