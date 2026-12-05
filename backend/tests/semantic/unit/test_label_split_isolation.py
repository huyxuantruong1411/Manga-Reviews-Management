"""TDD tests for calibration vs evaluation label split isolation (`AF-12`)."""

from __future__ import annotations

import math
import random
import unittest
from datetime import datetime, timezone

from bson import ObjectId

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class LabelSplitIsolationTests(unittest.IsolatedAsyncioTestCase):
    async def test_hitl_resolve_and_golden_add_write_explicit_split(self) -> None:
        from backend.services.semantic.evaluation.golden_service import GoldenService
        from backend.services.semantic.qa.hitl_service import HitlService
        from backend.services.semantic.store.artifact_store import ArtifactStore
        from backend.services.semantic.store.feature_store import FeatureStore

        db = InMemoryAsyncDB()
        item_oid = ObjectId()
        feat_oid = ObjectId()
        now = datetime.now(timezone.utc)
        await db.sf_features.insert_one(
            {
                "_id": feat_oid,
                "page_uid": "p-split-1",
                "stage_key": "vlm.page",
                "idempotency_key": "idem-split-1",
                "publish_state": "held",
                "payload": {"claims": [{"id": "c1"}], "speaker_links": []},
                "quality": {"raw_conf": 0.4},
                "quality_history": [],
                "created_at": now,
            }
        )
        await db.sf_hitl_items.insert_one(
            {
                "_id": item_oid,
                "page_uid": "p-split-1",
                "manga_id": "m-1",
                "stage_key": "vlm.page",
                "hold_feature_id": str(feat_oid),
                "status": "open",
                "claims": [{"id": "c1"}],
                "speaker_links": [],
                "created_at": now,
            }
        )

        fstore = FeatureStore(db=db, artifact_store=ArtifactStore(db=db, minio_svc=InMemoryMinioService()))
        hitl = HitlService(db=db, feature_store=fstore)
        await hitl.resolve_item(str(item_oid), decision="accept", actor="rev1")
        lbl_default = await db.sf_labels.find_one({"page_uid": "p-split-1"})
        assert lbl_default is not None
        self.assertEqual(lbl_default["split"], "calibration")

        item_oid2 = ObjectId()
        await db.sf_hitl_items.insert_one(
            {
                "_id": item_oid2,
                "page_uid": "p-split-2",
                "manga_id": "m-1",
                "stage_key": "vlm.page",
                "status": "open",
                "claims": [],
                "speaker_links": [],
                "created_at": now,
            }
        )
        await hitl.resolve_item(str(item_oid2), decision="accept", actor="rev1", split="evaluation")
        lbl_eval = await db.sf_labels.find_one({"page_uid": "p-split-2"})
        assert lbl_eval is not None
        self.assertEqual(lbl_eval["split"], "evaluation")

        golden = GoldenService(db=db)
        g_eval = await golden.add_label(page_uid="p-g1", stage_key="ctx.tags", payload={"label": 1})
        g_cal = await golden.add_label(page_uid="p-g2", stage_key="ctx.tags", split="calibration", payload={"label": 1})
        self.assertEqual(g_eval["split"], "evaluation")
        self.assertEqual(g_cal["split"], "calibration")

    async def test_fit_calibration_ignores_evaluation_and_eval_scripts_ignore_calibration(self) -> None:
        from backend.services.semantic.qa.qa_service import QaService
        from scripts.semantic import eval_canary, eval_release

        db = InMemoryAsyncDB()
        rng = random.Random(42)
        for i in range(40):
            z = rng.uniform(-2.0, 2.0)
            y = 1 if rng.random() < (1.0 / (1.0 + math.exp(-z))) else 0
            raw = 1.0 / (1.0 + math.exp(-(z * 2.2)))
            await db.sf_golden_labels.insert_one(
                {
                    "page_uid": f"cal-{i}",
                    "stage_key": "ctx.tags",
                    "split": "calibration",
                    "raw_conf": raw,
                    "label": y,
                }
            )
        # Insert 100 evaluation labels that MUST NOT be read by fit_calibration
        for i in range(100):
            await db.sf_golden_labels.insert_one(
                {
                    "page_uid": f"eval-{i}",
                    "stage_key": "ctx.tags",
                    "split": "evaluation",
                    "raw_conf": 0.99,
                    "label": 0,
                }
            )

        qa = QaService(db=db)
        res = await qa.fit_calibration(stage_key="ctx.tags", method="temperature")
        self.assertEqual(res["n_samples"], 40)

        docs = [
            {"id": "1", "split": "calibration"},
            {"id": "2", "split": "evaluation"},
            {"id": "3"},
        ]
        self.assertEqual([d["id"] for d in eval_canary.select_evaluation_docs(docs)], ["2"])
        self.assertEqual([d["id"] for d in eval_release.select_evaluation_docs(docs)], ["2"])

    async def test_label_split_migration_dry_run_upgrade_and_downgrade(self) -> None:
        from backend.database.migrations.m_20261205_semantic_label_split import downgrade, upgrade

        db = InMemoryAsyncDB()
        await db.sf_labels.insert_one({"label_id": "l1", "page_uid": "p1", "label_type": "vlm_hitl_resolution"})
        await db.sf_golden_labels.insert_one({"label_id": "g1", "page_uid": "p2", "stage_key": "ctx.tags"})

        dry = await upgrade(db=db, dry_run=True)
        self.assertTrue(dry["dry_run"])
        self.assertGreaterEqual(dry["sf_labels_missing_split"], 1)
        self.assertGreaterEqual(dry["sf_golden_missing_split"], 1)

        up = await upgrade(db=db, dry_run=False)
        self.assertEqual(up["sf_labels_backfilled"], 1)
        self.assertEqual(up["sf_golden_backfilled"], 1)
        l1 = await db.sf_labels.find_one({"label_id": "l1"})
        g1 = await db.sf_golden_labels.find_one({"label_id": "g1"})
        assert l1 is not None and g1 is not None
        self.assertEqual(l1["split"], "calibration")
        self.assertEqual(g1["split"], "evaluation")

        down = await downgrade(db=db, dry_run=False)
        self.assertTrue(down["downgraded"])
