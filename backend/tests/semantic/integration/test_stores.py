"""Integration tests for ArtifactStore, VectorStore, FeatureStore WAP/CAS, and reconcile_vectors (SF-005)."""

from __future__ import annotations

import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch


class StoreIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_artifact_store_content_addressed_and_ref_gc(self):
        from backend.services.semantic.store.artifact_store import ArtifactStore
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        store = ArtifactStore(db=db, minio_svc=minio)

        a1 = await store.put_layer_artifact(
            content_sha256="a" * 64,
            kind="text_mask",
            cfg8="12345678",
            ext="png",
            data=b"png-bytes-1",
            content_type="image/png",
            ref={"type": "bundle", "id": "b1"},
        )
        # Same content & key + second ref -> deduplicated bytes, 2 refs
        a2 = await store.put_layer_artifact(
            content_sha256="a" * 64,
            kind="text_mask",
            cfg8="12345678",
            ext="png",
            data=b"png-bytes-1",
            content_type="image/png",
            ref={"type": "bundle", "id": "b2"},
        )
        self.assertEqual(a1["key"], a2["key"])
        self.assertEqual(a1["sha256"], a2["sha256"])

        doc = await db.sf_artifacts.find_one({"key": a1["key"]})
        self.assertEqual(len(doc["refs"]), 2)

        await store.remove_ref(a1["key"], {"type": "bundle", "id": "b1"})
        # Still 1 ref -> GC must NOT delete
        gc_keep = await store.gc_orphan_artifacts(dry_run=False, grace_hours=0)
        self.assertEqual(gc_keep["deleted"], 0)
        self.assertTrue(minio.object_exists(a1["key"]))

        # Remove last ref -> past grace -> GC deletes
        await store.remove_ref(a1["key"], {"type": "bundle", "id": "b2"})
        gc_del = await store.gc_orphan_artifacts(dry_run=False, grace_hours=0)
        self.assertEqual(gc_del["deleted"], 1)
        self.assertFalse(minio.object_exists(a1["key"]))

    async def test_vector_store_inmemory_and_lance_roundtrip(self):
        from backend.services.semantic.store.lance_store import LanceVectorStore
        from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow

        for store_factory in (
            lambda tmp: InMemoryVectorStore(),
            lambda tmp: LanceVectorStore(base_dir=tmp),
        ):
            import tempfile

            with tempfile.TemporaryDirectory() as tmp:
                vs = store_factory(tmp)
                await vs.ensure_table("sf_vec__test__v1", dim=4)
                await vs.upsert(
                    "sf_vec__test__v1",
                    [
                        VectorRow(
                            vector_id="v1",
                            subject_type="panel",
                            page_uid="p1",
                            manga_id="m1",
                            chapter_id="c1",
                            content_sha256="a" * 64,
                            slot="panel:0",
                            idempotency_key="k1",
                            vector=[1.0, 0.0, 0.0, 0.0],
                        ),
                        VectorRow(
                            vector_id="v2",
                            subject_type="panel",
                            page_uid="p2",
                            manga_id="m2",
                            chapter_id="c2",
                            content_sha256="b" * 64,
                            slot="panel:0",
                            idempotency_key="k2",
                            vector=[0.0, 1.0, 0.0, 0.0],
                        ),
                    ],
                )
                self.assertEqual(await vs.count("sf_vec__test__v1"), 2)
                hits = await vs.query("sf_vec__test__v1", [0.95, 0.05, 0.0, 0.0], k=2, flt={"manga_id": "m1"})
                self.assertEqual(len(hits), 1)
                self.assertEqual(hits[0].vector_id, "v1")
                got = await vs.get("sf_vec__test__v1", "v2")
                self.assertIsNotNone(got)
                await vs.delete("sf_vec__test__v1", {"page_uid": "p1"})
                self.assertEqual(await vs.count("sf_vec__test__v1"), 1)

    async def test_feature_store_concurrent_cas_midflight_failure_and_staged_ttl(self):
        from backend.services.semantic.stages.base import UnitResult, VectorOut
        from backend.services.semantic.store.artifact_store import ArtifactStore
        from backend.services.semantic.store.feature_store import FeatureStore, StaleFenceError
        from backend.services.semantic.store.vector_store import InMemoryVectorStore
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService

        db = InMemoryAsyncDB()
        await db.sf_features.create_index(
            [("subject_digest", 1), ("stage_key", 1), ("idempotency_key", 1)], unique=True
        )
        await db.sf_feature_heads.create_index([("subject_type", 1), ("subject_id", 1), ("stage_key", 1)], unique=True)
        minio = InMemoryMinioService()
        astore = ArtifactStore(db=db, minio_svc=minio)
        vstore = InMemoryVectorStore()
        fstore = FeatureStore(db=db, artifact_store=astore, vector_store=vstore)

        res1 = UnitResult(
            payload={"panels": [{"panel_id": "p0", "val": 1}]},
            mode="exact",
            quality={"confidence": 0.9, "warnings": [], "flags": []},
            vectors=[VectorOut(slot="panel:0", data=[1.0, 0.0, 0.0, 0.0], dim=4, normalized=True)],
        )
        res2 = UnitResult(
            payload={"panels": [{"panel_id": "p0", "val": 2}]},
            mode="exact",
            quality={"confidence": 0.95, "warnings": [], "flags": []},
            vectors=[VectorOut(slot="panel:0", data=[0.0, 1.0, 0.0, 0.0], dim=4, normalized=True)],
        )

        # Two concurrent writers -> both succeed cleanly via CAS retry and converge on 1 head version=2
        w1 = fstore.commit_feature(
            unit_type="page",
            subject_id="page-1",
            subject_digest="a" * 64,
            page_uid="page-1",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.tone_motion",
            stage_version="1.0.0",
            idempotency_key="idem-1",
            result=res1,
            vector_table="sf_vec__tone__v1",
        )
        w2 = fstore.commit_feature(
            unit_type="page",
            subject_id="page-1",
            subject_digest="a" * 64,
            page_uid="page-1",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.tone_motion",
            stage_version="1.0.1",
            idempotency_key="idem-2",
            result=res2,
            vector_table="sf_vec__tone__v1",
        )
        out1, out2 = await asyncio.gather(w1, w2)
        self.assertEqual(out1["publish_state"], "published")
        self.assertEqual(out2["publish_state"], "published")
        head = await db.sf_feature_heads.find_one(
            {"subject_type": "page", "subject_id": "page-1", "stage_key": "vis.tone_motion"}
        )
        self.assertEqual(head["version"], 2)

        # Stale fencing check rejects before flipping head, leaving head intact
        with self.assertRaises(StaleFenceError):
            await fstore.commit_feature(
                unit_type="page",
                subject_id="page-1",
                subject_digest="a" * 64,
                page_uid="page-1",
                manga_id="m1",
                chapter_id="c1",
                stage_key="vis.tone_motion",
                stage_version="1.0.2",
                idempotency_key="idem-3",
                result=res2,
                vector_table="sf_vec__tone__v1",
                fence_check=lambda: False,
            )
        head_after = await db.sf_feature_heads.find_one(
            {"subject_type": "page", "subject_id": "page-1", "stage_key": "vis.tone_motion"}
        )
        self.assertEqual(head_after["version"], 2)

        # Staged TTL cleanup marks expired staged records rejected
        old_time = datetime.now(timezone.utc) - timedelta(minutes=120)
        await db.sf_features.insert_one(
            {
                "unit_type": "page",
                "subject_digest": "z" * 64,
                "stage_key": "vis.tone_motion",
                "idempotency_key": "idem-stale-staged",
                "publish_state": "staged",
                "produced_at": old_time,
            }
        )
        gc_rep = await fstore.gc_staged_and_versions(staged_ttl_min=60, dry_run=False)
        self.assertGreaterEqual(gc_rep["staged_rejected"], 1)

    async def test_fake_mode_blocked_in_production_and_reconcile_repairs_drift(self):
        from backend.services.semantic.stages.base import UnitResult, VectorOut
        from backend.services.semantic.store.artifact_store import ArtifactStore
        from backend.services.semantic.store.feature_store import FeatureStore
        from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow
        from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
        from scripts.semantic.reconcile_vectors import reconcile

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        astore = ArtifactStore(db=db, minio_svc=minio)
        vstore = InMemoryVectorStore()
        fstore = FeatureStore(db=db, artifact_store=astore, vector_store=vstore)

        fake_res = UnitResult(payload={"ok": True}, mode="fake")
        with patch("backend.services.semantic.store.feature_store.settings") as mock_settings:
            mock_settings.service_environment = "prod"
            with self.assertRaises(PermissionError):
                await fstore.commit_feature(
                    unit_type="page",
                    subject_id="p1",
                    subject_digest="a" * 64,
                    page_uid="p1",
                    manga_id="m1",
                    chapter_id="c1",
                    stage_key="vlm.page",
                    stage_version="1.0.0",
                    idempotency_key="idem-fake",
                    result=fake_res,
                    allow_fake=False,
                )

        # Reconcile detects orphan vector in Lance not referenced by any current head
        res = UnitResult(
            payload={"ok": True},
            mode="exact",
            vectors=[VectorOut(slot="page", data=[1.0, 0.0], dim=2, normalized=True)],
        )
        await fstore.commit_feature(
            unit_type="page",
            subject_id="p1",
            subject_digest="a" * 64,
            page_uid="p1",
            manga_id="m1",
            chapter_id="c1",
            stage_key="vis.tone_motion",
            stage_version="1.0.0",
            idempotency_key="idem-real",
            result=res,
            vector_table="sf_vec__reconcile__v1",
        )
        await vstore.upsert(
            "sf_vec__reconcile__v1",
            [
                VectorRow(
                    vector_id="orphan-vec-1",
                    subject_type="page",
                    page_uid="p-orphan",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="f" * 64,
                    slot="page",
                    idempotency_key="idem-orphan",
                    vector=[0.0, 1.0],
                )
            ],
        )
        dry = await reconcile(db, vstore, dry_run=True)
        self.assertEqual(dry["orphan_vectors"], 1)
        fixed = await reconcile(db, vstore, dry_run=False)
        self.assertEqual(fixed["deleted_orphan_vectors"], 1)
        self.assertEqual(await vstore.count("sf_vec__reconcile__v1"), 1)
