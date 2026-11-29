"""Integration tests for semantic deletion cascade & safety hooks (SF-007, 03 §8)."""

from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, patch

from bson import ObjectId

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class SemanticCascadeTests(unittest.IsolatedAsyncioTestCase):
    async def test_delete_duplicate_page_preserves_shared_content_features(self):
        from backend.services.semantic.store.cascade import delete_for_pages

        db = InMemoryAsyncDB()
        shared_sha = "a" * 64
        await db.chapters.insert_one(
            {
                "_id": "c1",
                "manga_id": "m1",
                "pages": [
                    {"page_uid": "p1", "page_number": 1, "object_key": "k1"},
                    {"page_uid": "p2", "page_number": 2, "object_key": "k1"},
                ],
            }
        )
        await db.sf_page_curation.insert_many(
            [
                {"page_uid": "p1", "manga_id": "m1", "chapter_id": "c1", "content_sha256": shared_sha},
                {"page_uid": "p2", "manga_id": "m1", "chapter_id": "c1", "content_sha256": shared_sha},
            ]
        )
        f_id = ObjectId()
        await db.sf_features.insert_one(
            {
                "_id": f_id,
                "unit_type": "page",
                "subject_digest": shared_sha,
                "page_uid": "p1",
                "manga_id": "m1",
                "chapter_id": "c1",
                "stage_key": "vis.tone_motion",
                "publish_state": "published",
            }
        )
        await db.sf_feature_heads.insert_many(
            [
                {"subject_type": "page", "subject_id": "p1", "stage_key": "vis.tone_motion", "feature_id": f_id},
                {"subject_type": "page", "subject_id": "p2", "stage_key": "vis.tone_motion", "feature_id": f_id},
            ]
        )

        # Simulate p1 already removed from chapters.pages, p2 still lives with same content
        await db.chapters.update_one(
            {"_id": "c1"},
            {"$set": {"pages": [{"page_uid": "p2", "page_number": 1, "object_key": "k1"}]}},
        )
        await delete_for_pages(db, ["p1"])

        self.assertIsNone(await db.sf_page_curation.find_one({"page_uid": "p1"}))
        self.assertIsNone(await db.sf_feature_heads.find_one({"subject_id": "p1"}))
        self.assertIsNotNone(await db.sf_feature_heads.find_one({"subject_id": "p2"}))
        # Shared sf_features must NOT be marked orphaned while p2 head still points to it
        feat = await db.sf_features.find_one({"_id": f_id})
        self.assertIsNone(feat.get("orphaned_at"))

        # Now delete p2 as well -> feature gets orphaned_at stamped for GC
        await db.chapters.update_one({"_id": "c1"}, {"$set": {"pages": []}})
        await delete_for_pages(db, ["p2"])
        feat_after = await db.sf_features.find_one({"_id": f_id})
        self.assertIsNotNone(feat_after.get("orphaned_at"))

    async def test_delete_chapter_cleans_sets_sequences_artifacts_and_running_jobs(self):
        from backend.services.semantic.store.cascade import delete_for_chapter

        db = InMemoryAsyncDB()
        await db.sf_page_curation.insert_one(
            {"page_uid": "p1", "manga_id": "m1", "chapter_id": "c1", "effective_status": "ELIGIBLE"}
        )
        await db.sf_page_sets.insert_one(
            {"set_id": "s1", "counts": {"total": 2, "eligible": 2, "review": 0, "blocked": 0}}
        )
        await db.sf_page_set_items.insert_many(
            [
                {"set_id": "s1", "page_uid": "p1", "chapter_id": "c1", "manga_id": "m1", "order": 1},
                {"set_id": "s1", "page_uid": "p_other", "chapter_id": "c2", "manga_id": "m1", "order": 2},
            ]
        )
        await db.sf_page_curation.insert_one(
            {"page_uid": "p_other", "manga_id": "m1", "chapter_id": "c2", "effective_status": "ELIGIBLE"}
        )
        seq_id = ObjectId()
        await db.sf_features.insert_one(
            {
                "_id": seq_id,
                "unit_type": "sequence",
                "chapter_id": "c1",
                "sequence_pages": ["p1", "p0"],
                "publish_state": "published",
                "is_stale": False,
            }
        )
        await db.sf_job_pages.insert_one({"job_id": "j1", "page_uid": "p1", "chapter_id": "c1", "state": "running"})
        await db.sf_jobs.insert_one({"job_id": "j1", "state": "running", "cancel_requested": False})

        await delete_for_chapter(db, "c1")

        self.assertEqual(await db.sf_page_curation.count_documents({"chapter_id": "c1"}), 0)
        set_doc = await db.sf_page_sets.find_one({"set_id": "s1"})
        self.assertEqual(set_doc["counts"]["total"], 1)
        seq_doc = await db.sf_features.find_one({"_id": seq_id})
        self.assertTrue(seq_doc["is_stale"])
        jp = await db.sf_job_pages.find_one({"job_id": "j1", "page_uid": "p1"})
        self.assertEqual(jp["state"], "skipped")
        self.assertEqual(jp["skip_reason"], "page_deleted")

    async def test_chapter_and_manga_service_hooks_trigger_semantic_cascade(self):
        from backend.services.chapter_service import chapter_service
        from backend.services.manga_service import manga_service

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        m_oid = ObjectId()
        c_oid = ObjectId()
        await db.mangas.insert_one({"_id": m_oid, "title": "Cascade Test", "minio_cover_key": "covers/c.png"})
        minio.put_object_bytes("covers/c.png", b"cover")
        minio.put_object_bytes("pages/m/c/001.png", b"p1")
        minio.put_object_bytes("pages/m/c/002.png", b"p2")
        await db.chapters.insert_one(
            {
                "_id": c_oid,
                "manga_id": str(m_oid),
                "chapter_number": "1",
                "pages": [
                    {"page_uid": "uid-1", "page_number": 1, "object_key": "pages/m/c/001.png"},
                    {"page_uid": "uid-2", "page_number": 2, "object_key": "pages/m/c/002.png"},
                ],
                "page_count": 2,
            }
        )
        await db.sf_page_curation.insert_many(
            [
                {"page_uid": "uid-1", "manga_id": str(m_oid), "chapter_id": str(c_oid), "effective_status": "ELIGIBLE"},
                {"page_uid": "uid-2", "manga_id": str(m_oid), "chapter_id": str(c_oid), "effective_status": "ELIGIBLE"},
            ]
        )

        with (
            patch("backend.services.chapter_service.get_db", return_value=db),
            patch("backend.services.manga_service.get_db", return_value=db),
            patch("backend.services.chapter_service.minio_service", minio),
            patch("backend.services.manga_service.minio_service", minio),
            patch("backend.services.audit_service.audit_service.log_event", new_callable=AsyncMock),
            patch("backend.services.manga_service.delete_cache", new_callable=AsyncMock),
        ):
            await chapter_service.delete_pages(str(c_oid), [1])
            self.assertIsNone(await db.sf_page_curation.find_one({"page_uid": "uid-1"}))
            self.assertIsNotNone(await db.sf_page_curation.find_one({"page_uid": "uid-2"}))

            await manga_service.delete_manga(str(m_oid))
            self.assertEqual(await db.sf_page_curation.count_documents({"manga_id": str(m_oid)}), 0)
