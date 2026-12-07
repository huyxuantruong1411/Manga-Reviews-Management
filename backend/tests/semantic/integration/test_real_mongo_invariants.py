"""Real standalone MongoDB invariant tests (`AF-14`): migrations, CAS, IXSCAN explain, $graphLookup, aggregation."""

from __future__ import annotations

import os
import unittest
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

import pytest
from motor.motor_asyncio import AsyncIOMotorClient

from backend.config import settings
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryMinioService

pytestmark = pytest.mark.real_mongo


def _collect_plan_stages(node: Any) -> set[str]:
    stages: set[str] = set()
    if isinstance(node, dict):
        st = node.get("stage")
        if isinstance(st, str):
            stages.add(st)
        for val in node.values():
            stages.update(_collect_plan_stages(val))
    elif isinstance(node, list):
        for item in node:
            stages.update(_collect_plan_stages(item))
    return stages


@asynccontextmanager
async def _temp_real_mongo_db() -> AsyncGenerator[Any, None]:
    mongo_uri = os.environ.get("MONGODB_URI") or settings.mongodb_uri
    client = AsyncIOMotorClient(mongo_uri, serverSelectionTimeoutMS=2000)
    try:
        await client.admin.command("ping")
    except Exception as exc:
        client.close()
        if os.environ.get("SEMANTIC_REQUIRE_REAL_MONGO") == "1":
            raise AssertionError(f"SEMANTIC_REQUIRE_REAL_MONGO=1 but MongoDB unreachable: {exc}") from exc
        pytest.skip(f"MongoDB not reachable: {exc}")
        return

    db_name = f"manga_sf_real_{uuid4().hex[:12]}"
    try:
        yield client[db_name]
    finally:
        await client.drop_database(db_name)
        client.close()


class RealMongoInvariantsTests(unittest.IsolatedAsyncioTestCase):
    async def test_all_semantic_migrations_up_down_real_mongo(self) -> None:
        from backend.database.migrations.m_20261130_semantic_core_indexes import (
            downgrade as down_core,
        )
        from backend.database.migrations.m_20261130_semantic_core_indexes import (
            upgrade as up_core,
        )
        from backend.database.migrations.m_20261203_semantic_graph_indexes import (
            downgrade as down_graph,
        )
        from backend.database.migrations.m_20261203_semantic_graph_indexes import (
            upgrade as up_graph,
        )
        from backend.database.migrations.m_20261203_semantic_qa_indexes import (
            downgrade as down_qa,
        )
        from backend.database.migrations.m_20261203_semantic_qa_indexes import (
            upgrade as up_qa,
        )
        from backend.database.migrations.m_20261205_semantic_label_split import (
            downgrade as down_split,
        )
        from backend.database.migrations.m_20261205_semantic_label_split import (
            upgrade as up_split,
        )
        from backend.database.migrations.m_20261205_semantic_ledger_state import (
            downgrade as down_ledger,
        )
        from backend.database.migrations.m_20261205_semantic_ledger_state import (
            dry_run as dry_ledger,
        )
        from backend.database.migrations.m_20261205_semantic_ledger_state import (
            upgrade as up_ledger,
        )

        async with _temp_real_mongo_db() as db:
            res_core = await up_core(db=db, dry_run=False)
            self.assertEqual(res_core["conflicts"], [])
            res_qa = await up_qa(db=db, dry_run=False)
            self.assertEqual(res_qa["conflicts"], [])
            res_graph = await up_graph(db=db, dry_run=False)
            self.assertEqual(res_graph["conflicts"], [])

            await db.sf_stage_runs.insert_one(
                {"unit_id": "u1", "stage_key": "cur.t1_stats", "idempotency_key": "k1", "status": "SUCCEEDED"}
            )
            await db.sf_labels.insert_one({"label_id": "l1", "page_uid": "p1", "label_type": "vlm_hitl_resolution"})
            await db.sf_golden_labels.insert_one({"label_id": "g1", "page_uid": "p2", "stage_key": "ctx.tags"})

            dry_l = await dry_ledger(db=db)
            self.assertEqual(dry_l["legacy_status_only"], 1)
            up_l = await up_ledger(db=db)
            self.assertEqual(up_l["renamed_to_state"], 1)
            up_s = await up_split(db=db, dry_run=False)
            self.assertEqual(up_s["sf_labels_backfilled"], 1)
            self.assertEqual(up_s["sf_golden_backfilled"], 1)

            down_l = await down_ledger(db=db)
            self.assertEqual(down_l["renamed_to_status"], 1)
            down_s = await down_split(db=db, dry_run=False)
            self.assertTrue(down_s["downgraded"])
            await down_graph(db=db, dry_run=False)
            await down_qa(db=db, dry_run=False)
            await down_core(db=db, dry_run=False)

    async def test_feature_store_cas_unique_index_and_af01_reclaim_real_mongo(self) -> None:
        from backend.database.indexes import ensure_semantic_indexes
        from backend.services.semantic.stages.base import UnitResult
        from backend.services.semantic.store.artifact_store import ArtifactStore
        from backend.services.semantic.store.feature_store import FeatureStore, StaleFenceError

        async with _temp_real_mongo_db() as db:
            await ensure_semantic_indexes(db)
            fstore = FeatureStore(db, ArtifactStore(db, InMemoryMinioService()))

            async def _deny_fence() -> bool:
                return False

            # 1. Stale fence marks rejected under unique index, then retry on SAME idempotency_key reclaims atomically
            with self.assertRaises(StaleFenceError):
                await fstore.commit_feature(
                    unit_type="page",
                    subject_id="p-mongo-1",
                    subject_digest="a" * 64,
                    page_uid="p-mongo-1",
                    manga_id="m1",
                    chapter_id="c1",
                    stage_key="vis.tone_motion",
                    stage_version="1.0.0",
                    idempotency_key="mongo-idem-1",
                    result=UnitResult(payload={"v": 1}, mode="exact"),
                    fence_check=_deny_fence,
                )

            c1 = await fstore.commit_feature(
                unit_type="page",
                subject_id="p-mongo-1",
                subject_digest="a" * 64,
                page_uid="p-mongo-1",
                manga_id="m1",
                chapter_id="c1",
                stage_key="vis.tone_motion",
                stage_version="1.0.0",
                idempotency_key="mongo-idem-1",
                result=UnitResult(payload={"v": 2}, mode="exact"),
            )
            self.assertEqual(c1["publish_state"], "published")
            self.assertEqual(await db.sf_features.count_documents({"idempotency_key": "mongo-idem-1"}), 1)

            # 2. Simulated crash leaves orphan `staged` doc; retry reclaims it without DuplicateKeyError
            await db.sf_features.insert_one(
                {
                    "unit_type": "page",
                    "subject_id": "p-mongo-2",
                    "subject_digest": "b" * 64,
                    "page_uid": "p-mongo-2",
                    "stage_key": "vis.tone_motion",
                    "stage_version": "1.0.0",
                    "idempotency_key": "mongo-idem-2",
                    "publish_state": "staged",
                    "created_at": datetime.now(timezone.utc) - timedelta(seconds=120),
                }
            )
            c2 = await fstore.commit_feature(
                unit_type="page",
                subject_id="p-mongo-2",
                subject_digest="b" * 64,
                page_uid="p-mongo-2",
                manga_id="m1",
                chapter_id="c1",
                stage_key="vis.tone_motion",
                stage_version="1.0.0",
                idempotency_key="mongo-idem-2",
                result=UnitResult(payload={"v": 3}, mode="exact"),
            )
            self.assertEqual(c2["publish_state"], "published")
            head = await db.sf_feature_heads.find_one(
                {"subject_type": "page", "subject_id": "p-mongo-2", "stage_key": "vis.tone_motion"}
            )
            self.assertIsNotNone(head)

    async def test_state_lease_indexes_use_ixscan_real_mongo(self) -> None:
        from backend.database.indexes import ensure_semantic_indexes

        async with _temp_real_mongo_db() as db:
            await ensure_semantic_indexes(db)
            now = datetime.now(timezone.utc)
            await db.sf_job_chunks.insert_one(
                {"job_id": "j1", "chunk_id": "c1", "state": "IN_FLIGHT", "lease_until": now - timedelta(seconds=5)}
            )
            await db.sf_stage_runs.insert_one(
                {
                    "unit_id": "u1",
                    "stage_key": "txt.ocr",
                    "idempotency_key": "k1",
                    "state": "IN_FLIGHT",
                    "lease_until": now - timedelta(seconds=5),
                }
            )
            for col_name in ("sf_job_chunks", "sf_stage_runs"):
                exp = await db.command(
                    "explain",
                    {"find": col_name, "filter": {"state": "IN_FLIGHT", "lease_until": {"$lt": now}}},
                    verbosity="queryPlanner",
                )
                stages = _collect_plan_stages(exp.get("queryPlanner", {}).get("winningPlan", {}))
                self.assertIn("IXSCAN", stages, f"Expected IXSCAN on {col_name}, got {stages}")
                self.assertNotIn("COLLSCAN", stages)

    async def test_graph_lookup_on_mnkg_edges_real_mongo(self) -> None:
        from backend.database.indexes import ensure_semantic_indexes

        async with _temp_real_mongo_db() as db:
            await ensure_semantic_indexes(db)
            await db.sf_graph_edges.insert_many(
                [
                    {
                        "edge_id": "e1",
                        "src_id": "char_A",
                        "dst_id": "char_B",
                        "relation": "speaks_to",
                        "order_index": 0,
                    },
                    {
                        "edge_id": "e2",
                        "src_id": "char_B",
                        "dst_id": "char_C",
                        "relation": "speaks_to",
                        "order_index": 1,
                    },
                ]
            )
            rows = await db.sf_graph_edges.aggregate(
                [
                    {"$match": {"src_id": "char_A"}},
                    {
                        "$graphLookup": {
                            "from": "sf_graph_edges",
                            "startWith": "$dst_id",
                            "connectFromField": "dst_id",
                            "connectToField": "src_id",
                            "as": "reachable",
                            "maxDepth": 3,
                        }
                    },
                ]
            ).to_list(length=10)
            self.assertEqual(len(rows), 1)
            dsts = {r["dst_id"] for r in rows[0]["reachable"]}
            self.assertIn("char_C", dsts)

    async def test_selection_resolver_and_aggregation_real_mongo(self) -> None:
        from backend.database.indexes import ensure_semantic_indexes
        from backend.services.semantic.selection.resolver import SelectionResolver

        async with _temp_real_mongo_db() as db:
            await ensure_semantic_indexes(db)
            await db.mangas.insert_one({"_id": "m-rm", "title": "Real Mongo Manga", "original_language": "ja"})
            await db.chapters.insert_one(
                {
                    "_id": "c-rm-1",
                    "manga_id": "m-rm",
                    "chapter_number": "1",
                    "chapter_numeric": 1.0,
                    "language": "en",
                    "pages_revision": 1,
                    "page_count": 3,
                    "pages": [
                        {"page_uid": "p-rm-1", "page_number": 1, "object_key": "pages/1.png"},
                        {"page_uid": "p-rm-2", "page_number": 2, "object_key": "pages/2.png"},
                        {"page_uid": "p-rm-3", "page_number": 3, "object_key": "pages/3.png"},
                    ],
                }
            )
            await db.sf_page_curation.insert_many(
                [
                    {
                        "page_uid": "p-rm-1",
                        "manga_id": "m-rm",
                        "chapter_id": "c-rm-1",
                        "page_number": 1,
                        "status": "ELIGIBLE",
                        "effective_status": "ELIGIBLE",
                        "effective_eligible": True,
                        "is_stale": False,
                    },
                    {
                        "page_uid": "p-rm-2",
                        "manga_id": "m-rm",
                        "chapter_id": "c-rm-1",
                        "page_number": 2,
                        "status": "ELIGIBLE",
                        "effective_status": "ELIGIBLE",
                        "effective_eligible": True,
                        "is_stale": False,
                    },
                    {
                        "page_uid": "p-rm-3",
                        "manga_id": "m-rm",
                        "chapter_id": "c-rm-1",
                        "page_number": 3,
                        "status": "EXCLUDED_JUNK_CREDIT",
                        "effective_status": "EXCLUDED_JUNK_CREDIT",
                        "effective_eligible": False,
                        "is_stale": False,
                    },
                ]
            )

            resolver = SelectionResolver(db=db, minio_svc=InMemoryMinioService())
            preview = await resolver.preview(
                {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-rm"]}]},
                use_cache=False,
            )
            self.assertEqual(preview["selectable_page_uids"], ["p-rm-1", "p-rm-2"])
            self.assertEqual(preview["totals"]["blocked"], 1)

            counts = await db.sf_page_curation.aggregate(
                [
                    {"$match": {"manga_id": "m-rm"}},
                    {"$group": {"_id": "$effective_status", "count": {"$sum": 1}}},
                ]
            ).to_list(length=10)
            by_st = {d["_id"]: d["count"] for d in counts}
            self.assertEqual(by_st, {"ELIGIBLE": 2, "EXCLUDED_JUNK_CREDIT": 1})

    async def test_model_manager_catalog_and_uninstall_real_mongo(self) -> None:
        import tempfile
        from pathlib import Path

        from backend.database.indexes import ensure_semantic_indexes
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.registry.model_manager import ModelManager

        with tempfile.TemporaryDirectory() as tmp_dir:
            sem = SemanticSettings(enabled=True, models_dir=tmp_dir)
            mdir = Path(tmp_dir) / "wd_swinv2_v3"
            mdir.mkdir(parents=True, exist_ok=True)
            (mdir / "manifest.json").write_text('{"status": "verified"}', encoding="utf-8")

            async with _temp_real_mongo_db() as db:
                await ensure_semantic_indexes(db)
                await db.sf_model_registry.insert_one({"model_key": "wd_swinv2_v3", "status": "verified"})
                mgr = ModelManager(sem_settings=sem, db=db, probe={"cuda": False, "vram_mb": 0})
                catalog = await mgr.list_catalog_status()
                self.assertEqual(len(catalog), 14)
                out = await mgr.uninstall_model("wd_swinv2_v3")
                self.assertTrue(out["removed"])
                doc = await db.sf_model_registry.find_one({"model_key": "wd_swinv2_v3"})
                self.assertEqual(doc["status"], "not_installed")
