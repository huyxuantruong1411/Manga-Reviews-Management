"""Integration tests for Semantic Core DB indexes, bi-directional migration, and backup (SF-003)."""

from __future__ import annotations

import os
import unittest
from uuid import uuid4

import pytest
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import MongoClient

from backend.config import settings
from scripts.backup_metadata import backup, restore_drill


class _FakeCollection:
    def __init__(self, name: str) -> None:
        self.name = name
        self._indexes: dict[str, dict] = {"_id_": {"key": [("_id", 1)]}}

    async def index_information(self) -> dict[str, dict]:
        return dict(self._indexes)

    async def create_index(self, keys, name: str | None = None, **kwargs):
        norm_keys = [(keys, 1)] if isinstance(keys, str) else list(keys)
        idx_name = name or "_".join(f"{k}_{v}" for k, v in norm_keys)
        if idx_name in self._indexes:
            existing = self._indexes[idx_name]
            if existing["key"] != norm_keys:
                raise ValueError(f"Index '{idx_name}' already exists with different keys")
            return idx_name
        self._indexes[idx_name] = {"key": norm_keys, **kwargs}
        return idx_name

    async def drop_index(self, name: str):
        if name in self._indexes and name != "_id_":
            del self._indexes[name]


class _FakeDB:
    def __init__(self) -> None:
        self._cols: dict[str, _FakeCollection] = {}

    def __getitem__(self, name: str) -> _FakeCollection:
        if name not in self._cols:
            self._cols[name] = _FakeCollection(name)
        return self._cols[name]

    def __getattr__(self, name: str) -> _FakeCollection:
        return self[name]


class SemanticMigrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_migration_dry_run_upgrade_downgrade_and_conflict_report(self):
        from backend.database.indexes import SEMANTIC_CORE_INDEXES
        from backend.database.migrations.m_20261130_semantic_core_indexes import downgrade, upgrade

        fake_db = _FakeDB()

        # Dry run must not create indexes
        dry_report = await upgrade(db=fake_db, dry_run=True)
        self.assertTrue(dry_report["dry_run"])
        self.assertEqual(dry_report["created"], 0)
        self.assertGreaterEqual(len(dry_report["planned"]), len(SEMANTIC_CORE_INDEXES))

        # Upgrade twice is idempotent
        up1 = await upgrade(db=fake_db, dry_run=False)
        self.assertEqual(up1["created"], len(SEMANTIC_CORE_INDEXES))
        self.assertEqual(up1["conflicts"], [])

        up2 = await upgrade(db=fake_db, dry_run=False)
        self.assertEqual(up2["created"], 0)
        self.assertEqual(up2["existing"], len(SEMANTIC_CORE_INDEXES))

        # Inject conflicting index name with different keys -> reported cleanly
        await fake_db["sf_page_curation"].drop_index("sf_curation_page_uid_uniq")
        await fake_db["sf_page_curation"].create_index([("manga_id", 1)], name="sf_curation_page_uid_uniq")
        up3 = await upgrade(db=fake_db, dry_run=False)
        self.assertTrue(any(c["name"] == "sf_curation_page_uid_uniq" for c in up3["conflicts"]))

        # Downgrade removes semantic indexes cleanly and is idempotent
        down1 = await downgrade(db=fake_db, dry_run=False)
        self.assertGreater(down1["dropped"], 0)
        down2 = await downgrade(db=fake_db, dry_run=False)
        self.assertEqual(down2["dropped"], 0)

    @pytest.mark.real_mongo
    async def test_isolated_real_mongodb_migration_if_reachable(self):
        from backend.database.indexes import SEMANTIC_CORE_INDEXES
        from backend.database.migrations.m_20261130_semantic_core_indexes import downgrade, upgrade

        mongo_uri = os.environ.get("MONGODB_URI") or settings.mongodb_uri
        client = AsyncIOMotorClient(mongo_uri, serverSelectionTimeoutMS=1500)
        try:
            await client.admin.command("ping")
        except Exception as exc:
            if os.environ.get("SEMANTIC_REQUIRE_REAL_MONGO") == "1":
                raise AssertionError(f"SEMANTIC_REQUIRE_REAL_MONGO=1 but MongoDB unreachable: {exc}") from exc
            self.skipTest("MongoDB not reachable in this environment")
            return

        db_name = f"manga_sf_test_{uuid4().hex[:12]}"
        try:
            test_db = client[db_name]
            await upgrade(db=test_db, dry_run=False)
            for col_name, _, idx_name, _ in SEMANTIC_CORE_INDEXES:
                info = await test_db[col_name].index_information()
                self.assertIn(idx_name, info)
            await downgrade(db=test_db, dry_run=False)
            for col_name, _, idx_name, _ in SEMANTIC_CORE_INDEXES:
                info = await test_db[col_name].index_information()
                self.assertNotIn(idx_name, info)
        finally:
            await client.drop_database(db_name)
            client.close()


@pytest.mark.real_mongo
def test_backup_metadata_includes_semantic_user_collections(tmp_path):
    mongo_uri = os.environ.get("MONGODB_URI") or settings.mongodb_uri
    with MongoClient(mongo_uri, serverSelectionTimeoutMS=1500) as client:
        try:
            client.admin.command("ping")
        except Exception as exc:
            if os.environ.get("SEMANTIC_REQUIRE_REAL_MONGO") == "1":
                raise AssertionError(f"SEMANTIC_REQUIRE_REAL_MONGO=1 but MongoDB unreachable: {exc}") from exc
            pytest.skip("MongoDB not reachable for backup_metadata test")

        db_name = f"manga_sf_backup_test_{uuid4().hex[:12]}"
        try:
            db = client[db_name]
            db.sf_labels.insert_one({"label_id": "lbl-1", "page_uid": "p-1", "value": "keep"})
            db.sf_page_sets.insert_one({"set_id": "set-1", "name": "Demo Set"})
            db.sf_page_curation.insert_one({"page_uid": "p-1", "effective_status": "ELIGIBLE"})

            out_dir = tmp_path / "backup"
            manifest = backup(db, out_dir)
            names = {c["name"] for c in manifest["collections"]}
            assert {"sf_labels", "sf_page_sets", "sf_page_curation"}.issubset(names)
            assert "semantic_user_collections" in manifest

            res = restore_drill(client, out_dir)
            assert res["status"] == "verified"
            assert res["collections"] == 3
        finally:
            client.drop_database(db_name)
