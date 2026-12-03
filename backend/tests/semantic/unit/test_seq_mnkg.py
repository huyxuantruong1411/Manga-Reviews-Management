"""RED->GREEN unit tests for SF-503 `seq.mnkg`, `sf_graph_*` indexes/migration, cascade & `/graph/*` API."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import httpx

from backend.config import settings
from backend.main import app
from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class TestSeqMnkgAndGraphApi(unittest.IsolatedAsyncioTestCase):
    async def test_seq_mnkg_builds_ordered_nodes_edges_persists_and_queries_neighbors(self) -> None:
        from backend.services.semantic.graph.mnkg_service import MnkgService
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner
        from backend.services.semantic.store.cascade import delete_for_pages

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.mnkg")
        self.assertIsNotNone(runner)

        db = InMemoryAsyncDB()
        unit = ExecutionUnit(
            unit_id="chap-g1",
            manga_id="m-g1",
            chapter_id="chap-g1",
            inputs={
                "seq.reid": {
                    "clusters": [
                        {"cluster_id": "char_1", "members": ["e1", "e3"], "page_uids": ["p1", "p2"]},
                        {"cluster_id": "char_2", "members": ["e2"], "page_uids": ["p1"]},
                    ]
                },
                "seq.scene": {
                    "scenes": [
                        {
                            "scene_id": "chap-g1:sc-1",
                            "page_uids": ["p1", "p2"],
                            "character_clusters": ["char_1", "char_2"],
                        }
                    ]
                },
                "vlm.page": {
                    "p1": {
                        "claims": [
                            {
                                "claim_id": "c1",
                                "subject_id": "e1",
                                "predicate": "holding",
                                "object": "lantern",
                                "status": "verified",
                            }
                        ],
                        "speaker_links": [
                            {"bubble_id": "b1", "speaker_entity_id": "e1", "addressee_id": "e2", "confidence": 0.9}
                        ],
                    }
                },
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}]},
        )

        res = None
        async for item in runner.run([unit], {"db": db}):
            res = item
        self.assertIsNotNone(res)
        self.assertGreaterEqual(res.payload["node_count"], 4)
        self.assertGreaterEqual(res.payload["edge_count"], 3)

        gsvc = MnkgService(db=db)
        chars = await gsvc.list_characters(manga_id="m-g1")
        self.assertEqual(chars["total"], 2)

        nbrs1 = await gsvc.get_neighbors("char:chap-g1:char_1", hops=1)
        self.assertGreaterEqual(len(nbrs1["edges"]), 2)
        nbrs2 = await gsvc.get_neighbors("char:chap-g1:char_1", hops=2)
        self.assertGreaterEqual(len(nbrs2["nodes"]), len(nbrs1["nodes"]))

        # HTTP endpoints `/api/semantic/graph/characters` and `/api/semantic/graph/neighbors`
        from backend.routers import semantic as semantic_router

        orig_get_db = semantic_router.get_db_safe
        semantic_router.get_db_safe = lambda: db  # type: ignore[assignment]
        try:
            with patch.object(settings, "semantic_enabled", True):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://127.0.0.1:8000",
                ) as client:
                    r_ch = await client.get("/api/semantic/graph/characters", params={"manga_id": "m-g1"})
                    self.assertEqual(r_ch.status_code, 200)
                    self.assertEqual(r_ch.json()["total"], 2)
                    r_nb = await client.get(
                        "/api/semantic/graph/neighbors",
                        params={"node_id": "char:chap-g1:char_1", "hops": 2},
                    )
                    self.assertEqual(r_nb.status_code, 200)
                    self.assertGreaterEqual(len(r_nb.json()["edges"]), 2)
        finally:
            semantic_router.get_db_safe = orig_get_db

        # Cascade delete_for_pages removes p2 graph nodes/edges cleanly
        await delete_for_pages(db, ["p2"])
        p2_node = await db["sf_graph_nodes"].find_one({"page_uid": "p2"})
        self.assertIsNone(p2_node)

    async def test_graph_indexes_migration_up_down_dry_run(self) -> None:
        from backend.database.migrations.m_20261203_semantic_graph_indexes import downgrade, upgrade

        db = InMemoryAsyncDB()
        dry = await upgrade(db=db, dry_run=True)
        self.assertGreaterEqual(len(dry["planned"]), 6)
        self.assertEqual(dry["created"], 0)
        up1 = await upgrade(db=db, dry_run=False)
        self.assertEqual(up1["created"], len(dry["planned"]))
        self.assertEqual(up1["conflicts"], [])
        up2 = await upgrade(db=db, dry_run=False)
        self.assertEqual(up2["created"], 0)
        down = await downgrade(db=db, dry_run=False)
        self.assertEqual(down["dropped"], len(dry["planned"]))
