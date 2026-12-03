"""Integration tests for `POST /api/semantic/search` (`09 §6`, SF-306)."""

from __future__ import annotations

import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import httpx

from backend.config import settings
from backend.main import app
from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class SemanticSearchTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.db = InMemoryAsyncDB()
        self.minio = InMemoryMinioService()
        self.vstore = InMemoryVectorStore()

        await self.db.mangas.insert_one({"_id": "m1", "title": "Blade Manga"})
        await self.db.mangas.insert_one({"_id": "m2", "title": "Slice Manga"})
        for p, mid, cid in [("p1", "m1", "c1"), ("p2", "m1", "c1"), ("p3", "m2", "c2")]:
            key = f"pages/{cid}/{p}.png"
            self.minio.put_object_bytes(key, b"PNG", "image/png")
            await self.db.chapters.update_one(
                {"_id": cid},
                {
                    "$set": {"manga_id": mid, "chapter_number": "1"},
                    "$push": {"pages": {"page_uid": p, "page_number": int(p[1:]), "object_key": key, "sha256": p * 16}},
                },
                upsert=True,
            )
            await self.db.sf_page_curation.insert_one(
                {
                    "page_uid": p,
                    "manga_id": mid,
                    "chapter_id": cid,
                    "page_number": int(p[1:]),
                    "content_sha256": p * 16,
                    "status": "ELIGIBLE",
                    "effective_status": "ELIGIBLE",
                    "effective_eligible": True,
                }
            )

        # Publish vectors for p1, p2 (very close to p1), p3 (orthogonal)
        await self.vstore.upsert(
            "sf_vec__vis_tone_motion__v1",
            [
                VectorRow(
                    vector_id="vp1",
                    subject_type="page",
                    page_uid="p1",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="p1" * 32,
                    slot="panel:0",
                    idempotency_key="ik1",
                    vector=[1.0, 0.0, 0.0, 0.0],
                ),
                VectorRow(
                    vector_id="vp2",
                    subject_type="page",
                    page_uid="p2",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="p2" * 32,
                    slot="panel:0",
                    idempotency_key="ik2",
                    vector=[0.95, 0.31, 0.0, 0.0],
                ),
                VectorRow(
                    vector_id="vp3",
                    subject_type="page",
                    page_uid="p3",
                    manga_id="m2",
                    chapter_id="c2",
                    content_sha256="p3" * 32,
                    slot="panel:0",
                    idempotency_key="ik3",
                    vector=[0.0, 0.0, 1.0, 0.0],
                ),
            ],
        )

        # Publish ctx.tags & txt.ocr heads
        from bson import ObjectId

        now = datetime.now(timezone.utc)
        for uid, mid, cid, tags_list, txt in [
            (
                "p1",
                "m1",
                "c1",
                [{"tag": "sword", "p": 0.91}, {"tag": "night", "p": 0.72}],
                "Draw the shadow blade!",
            ),
            (
                "p2",
                "m1",
                "c1",
                [{"tag": "sword", "p": 0.60}],
                "My blade will not break.",
            ),
            (
                "p3",
                "m2",
                "c2",
                [{"tag": "school_uniform", "p": 0.88}],
                "Good morning class!",
            ),
        ]:
            fid_t = ObjectId()
            await self.db.sf_features.insert_one(
                {
                    "_id": fid_t,
                    "page_uid": uid,
                    "manga_id": mid,
                    "chapter_id": cid,
                    "stage_key": "ctx.tags",
                    "publish_state": "published",
                    "payload": {
                        "panels": [
                            {
                                "panel_id": "pan0",
                                "general": tags_list,
                                "scene": {"indoor_outdoor": "outdoors"},
                                "rating": "general",
                            }
                        ],
                        "characters": [],
                    },
                    "produced_at": now,
                }
            )
            await self.db.sf_feature_heads.insert_one(
                {
                    "subject_type": "page",
                    "subject_id": uid,
                    "stage_key": "ctx.tags",
                    "feature_id": fid_t,
                    "is_stale": False,
                    "updated_at": now,
                }
            )
            fid_o = ObjectId()
            await self.db.sf_features.insert_one(
                {
                    "_id": fid_o,
                    "page_uid": uid,
                    "manga_id": mid,
                    "chapter_id": cid,
                    "stage_key": "txt.ocr",
                    "publish_state": "published",
                    "payload": {"texts": [{"text_id": "t0", "normalized": txt, "ocr_raw": txt, "role": "speech"}]},
                    "produced_at": now,
                }
            )
            await self.db.sf_feature_heads.insert_one(
                {
                    "subject_type": "page",
                    "subject_id": uid,
                    "stage_key": "txt.ocr",
                    "feature_id": fid_o,
                    "is_stale": False,
                    "updated_at": now,
                }
            )

    async def test_search_vector_similar_tags_text_and_validation(self) -> None:
        transport = httpx.ASGITransport(app=app)
        with (
            patch.object(settings, "semantic_enabled", True),
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
            patch("backend.routers.semantic.get_vector_store_safe", return_value=self.vstore),
        ):
            async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8000") as client:
                # 1. vector_similar
                r_vec = await client.post(
                    "/api/semantic/search",
                    json={"mode": "vector_similar", "page_uid": "p1", "k": 5},
                )
                self.assertEqual(r_vec.status_code, 200, r_vec.text)
                data_vec = r_vec.json()
                hits = data_vec["hits"]
                self.assertEqual(hits[0]["page_uid"], "p2")
                self.assertNotIn("p1", [h["page_uid"] for h in hits])  # excludes self
                self.assertIn("X-Test-Sig", hits[0]["thumb_url"])
                self.assertNotIn("object_key", hits[0])

                # 2. tags search with scope filter
                r_tag = await client.post(
                    "/api/semantic/search",
                    json={"mode": "tags", "tags": ["sword", "night"], "scope": {"manga_ids": ["m1"]}, "k": 5},
                )
                self.assertEqual(r_tag.status_code, 200, r_tag.text)
                tag_hits = r_tag.json()["hits"]
                self.assertEqual([h["page_uid"] for h in tag_hits], ["p1", "p2"])

                # 3. text search
                r_txt = await client.post(
                    "/api/semantic/search",
                    json={"mode": "text", "text": "shadow blade", "k": 5},
                )
                self.assertEqual(r_txt.status_code, 200, r_txt.text)
                txt_hits = r_txt.json()["hits"]
                self.assertEqual(txt_hits[0]["page_uid"], "p1")
                self.assertGreater(len(txt_hits), 1)

                # 4. strict validation rejects unknown fields
                r_bad = await client.post(
                    "/api/semantic/search",
                    json={"mode": "tags", "tags": ["sword"], "unknown_field": 1},
                )
                self.assertEqual(r_bad.status_code, 422)

    async def test_hybrid_rrf_search_includes_mnkg_graph_boost(self) -> None:
        # Insert MNKG graph node & co-occurrence edge linking Kuro & sword to p2 and p3
        await self.db.sf_graph_nodes.insert_one(
            {
                "node_id": "char:kuro",
                "node_type": "character",
                "label": "Kuro",
                "aliases": ["kuro"],
                "manga_id": "m1",
                "page_uids": ["p1", "p2"],
            }
        )
        await self.db.sf_graph_edges.insert_one(
            {
                "src_id": "char:kuro",
                "dst_id": "concept:blade",
                "relation": "WIELDS",
                "manga_id": "m1",
                "page_uids": ["p2"],
                "weight": 2.0,
            }
        )
        transport = httpx.ASGITransport(app=app)
        with (
            patch.object(settings, "semantic_enabled", True),
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
            patch("backend.routers.semantic.get_vector_store_safe", return_value=self.vstore),
        ):
            async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8000") as client:
                res = await client.post(
                    "/api/semantic/search",
                    json={
                        "mode": "hybrid",
                        "page_uid": "p1",
                        "tags": ["sword"],
                        "text": "Kuro blade",
                        "scope": {"manga_ids": ["m1"]},
                        "k": 5,
                    },
                )
                self.assertEqual(res.status_code, 200, res.text)
                hits = res.json()["hits"]
                self.assertTrue(hits)
                p2_hit = next((h for h in hits if h["page_uid"] == "p2"), None)
                self.assertIsNotNone(p2_hit)
                self.assertTrue(
                    any("MNKG" in reason for reason in p2_hit["why"]),
                    f"Expected MNKG graph boost reason in {p2_hit['why']}",
                )
