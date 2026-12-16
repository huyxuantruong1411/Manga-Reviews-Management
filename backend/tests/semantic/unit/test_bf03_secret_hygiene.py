"""BF-03 tests: ensure API keys never enter MongoDB, audit logs, snapshots, or metadata backups."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from bson import BSON, decode_file_iter


class _SyncFakeCollection:
    def __init__(self, docs: list[dict]) -> None:
        self._docs = docs

    def find(self, filt: dict):
        _ = filt
        return self

    def batch_size(self, n: int):
        _ = n
        return self

    def __iter__(self):
        return iter(self._docs)

    def list_indexes(self):
        return [{"name": "_id_", "key": {"_id": 1}}]


class _SyncFakeDatabase:
    name = "manga_test"

    def __init__(self, collections: dict[str, list[dict]]) -> None:
        self._cols = collections

    def list_collections(self):
        return [{"name": k, "type": "collection"} for k in self._cols]

    def __getitem__(self, item: str) -> _SyncFakeCollection:
        return _SyncFakeCollection(self._cols[item])


class SecretHygieneTests(unittest.IsolatedAsyncioTestCase):
    async def test_api_key_is_never_stored_in_mongo_audit_or_backup_but_worker_reads_env(self) -> None:
        from backend.config import Settings
        from backend.services.semantic.config_service import SemanticConfigService, sync_semantic_settings_from_db
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB
        from scripts.backup_metadata import backup

        sentinel = "SECRET-TEST-123"
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            env_file = tmp_path / ".env"
            env_file.write_text("SEMANTIC_ENABLED=true\n", encoding="utf-8")

            db = InMemoryAsyncDB()
            app_cfg = Settings(_env_file=None, semantic_enabled=True)
            svc = SemanticConfigService(db=db, env_path=env_file, app_settings=app_cfg)

            snap = await svc.update_settings(
                {
                    "enabled": True,
                    "vlm_backend": "openai_compat",
                    "vlm_openai_api_key": sentinel,
                    "gemini_api_key": sentinel,
                },
                persist_to_env=True,
                actor="sec-tester",
            )
            self.assertTrue(snap["has_vlm_openai_api_key"])
            self.assertTrue(snap["has_gemini_api_key"])
            self.assertNotIn(sentinel, json.dumps(snap))

            mongo_settings = await db["settings"].find({}).to_list(20)
            mongo_audits = await db["audit_logs"].find({}).to_list(20)
            self.assertNotIn(sentinel, repr(mongo_settings))
            self.assertNotIn("secrets", mongo_settings[0])
            self.assertIn("secret_meta", mongo_settings[0])
            self.assertNotIn(sentinel, repr(mongo_audits))

            # Simulate worker process syncing settings from DB + .env
            worker_cfg = Settings(_env_file=None, semantic_enabled=False)
            await sync_semantic_settings_from_db(db, target_settings=worker_cfg, env_path=env_file)
            self.assertTrue(worker_cfg.semantic_enabled)
            self.assertEqual(worker_cfg.semantic_vlm_openai_api_key, sentinel)
            self.assertEqual(worker_cfg.gemini_api_key, sentinel)

            # Backup must scrub even if a legacy `secrets` field existed in DB
            legacy_doc = {
                "_id": "semantic_config",
                "values": {"enabled": True},
                "secrets": {"gemini_api_key": sentinel},
            }
            fake_sync_db = _SyncFakeDatabase({"settings": [legacy_doc], "sf_labels": []})
            backup_dir = tmp_path / "backup_out"
            manifest = backup(fake_sync_db, backup_dir)
            self.assertIn("settings.secrets", manifest["excluded_secret_fields"])
            for bson_file in backup_dir.glob("*.bson"):
                raw_bytes = bson_file.read_bytes()
                self.assertNotIn(sentinel.encode("utf-8"), raw_bytes)
                for doc in decode_file_iter(bson_file.open("rb")):
                    self.assertNotIn("secrets", doc)
            _ = BSON

    async def test_migration_scrub_legacy_secrets_idempotent(self) -> None:
        from backend.database.migrations.m_20261214_semantic_scrub_secrets import downgrade, upgrade
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB

        db = InMemoryAsyncDB()
        await db["settings"].insert_one(
            {
                "_id": "semantic_config",
                "values": {"enabled": True},
                "secrets": {"gemini_api_key": "SECRET-TEST-123"},
            }
        )
        dry_rep = await upgrade(db, dry_run=True)
        self.assertEqual(dry_rep["scrubbed_docs"], 1)
        still_there = await db["settings"].find_one({"_id": "semantic_config"})
        self.assertIn("secrets", still_there)

        live_rep = await upgrade(db, dry_run=False)
        self.assertEqual(live_rep["scrubbed_docs"], 1)
        cleaned = await db["settings"].find_one({"_id": "semantic_config"})
        self.assertNotIn("secrets", cleaned)
        self.assertTrue(cleaned["secret_meta"]["gemini_api_key"]["has_secret"])

        down_rep = await downgrade(db, dry_run=False)
        self.assertEqual(down_rep["restored_docs"], 0)
