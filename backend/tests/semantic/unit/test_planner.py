"""Unit tests for Stage-Major DAG Planner (`orchestrator/planner.py`, SF-200)."""

from __future__ import annotations

import unittest
from datetime import datetime, timezone

from bson import ObjectId

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import Readiness, StageSpec, register_stage
from backend.services.semantic.store.idempotency import compute_config_hash, compute_idempotency_key
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


@register_stage("cur.t4_spread")
class _DummySpreadStage:
    stage_key = "cur.t4_spread"

    async def readiness(self, ctx):
        return Readiness(status="ready", mode="exact")


class PlannerTests(unittest.IsolatedAsyncioTestCase):
    async def _seed_curated_library(self) -> InMemoryAsyncDB:
        db = InMemoryAsyncDB()
        await db.mangas.insert_one({"_id": "m1", "title": "Manga One"})
        pages_c1 = []
        for p in range(1, 6):
            uid = f"u-c1-{p}"
            # Make u-c1-2 share identical content_sha256 with u-c1-1 to test cross-UID content reuse!
            sha = ("1" * 64) if p in (1, 2) else (f"{p}" * 64)
            pages_c1.append(
                {
                    "page_uid": uid,
                    "page_number": p,
                    "object_key": f"pages/c1/{p}.png",
                    "sha256": sha,
                }
            )
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": uid,
                    "manga_id": "m1",
                    "chapter_id": "c1",
                    "page_number": p,
                    "content_sha256": sha,
                    "status": "ELIGIBLE",
                    "effective_status": "ELIGIBLE",
                    "effective_eligible": True,
                    "eligibility_source": "computed",
                    "is_stale": False,
                }
            )
        await db.chapters.insert_one(
            {
                "_id": "c1",
                "manga_id": "m1",
                "chapter_number": "1",
                "chapter_numeric": 1.0,
                "pages": pages_c1,
                "pages_revision": 1,
            }
        )
        return db

    async def test_planner_dependency_closure_toposort_and_dry_run_zero_writes(self) -> None:
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry

        db = await self._seed_curated_library()
        reg = StageRegistry(
            [
                StageSpec(
                    key="bun.normalize",
                    version="1.0.0",
                    title="Normalize",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                ),
                StageSpec(
                    key="bun.assemble",
                    version="1.0.0",
                    title="Assemble",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                    requires=["bun.normalize"],
                ),
                StageSpec(
                    key="vis.tone_motion",
                    version="1.0.0",
                    title="Tone Motion",
                    scope="panel",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                    requires=["bun.assemble"],
                ),
            ]
        )
        planner = SemanticJobPlanner(
            db,
            registry=reg,
            registered_stages={"bun.normalize", "bun.assemble", "vis.tone_motion"},
            sem_settings=SemanticSettings(enabled=True, profile="cpu"),
        )
        spec = {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m1"]}]}

        plan = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["vis.tone_motion"],
            dry_run=True,
        )
        self.assertTrue(plan.ok)
        self.assertEqual([s.key for s in plan.stages_planned], ["bun.normalize", "bun.assemble", "vis.tone_motion"])
        self.assertEqual(plan.stages_planned[0].reason, "required_by")
        self.assertEqual(plan.stages_planned[2].reason, "requested")
        self.assertEqual(plan.stages_planned[0].units_to_compute, 5)
        self.assertGreater(plan.estimates["eta_s"], 0.0)

        # Dry-run MUST perform zero writes to job collections
        self.assertEqual(await db.sf_jobs.count_documents({}), 0)
        self.assertEqual(await db.sf_job_pages.count_documents({}), 0)
        self.assertEqual(await db.sf_job_chunks.count_documents({}), 0)

    async def test_planner_cross_uid_content_reuse_and_force_bypass(self) -> None:
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry

        db = await self._seed_curated_library()
        reg = StageRegistry(
            [
                StageSpec(
                    key="bun.normalize",
                    version="1.0.0",
                    title="Normalize",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                )
            ]
        )
        cfg_hash = compute_config_hash({}, {"reading_direction": "rtl"})
        idem_sha1 = compute_idempotency_key(
            subject_digest="1" * 64,
            stage_key="bun.normalize",
            stage_version="1.0.0",
            config_hash=cfg_hash,
        )
        # Seed published feature ONLY for u-c1-1; u-c1-2 has identical sha ("1"*64) but NO head yet!
        feat_oid = ObjectId()
        await db.sf_features.insert_one(
            {
                "_id": feat_oid,
                "unit_type": "page",
                "subject_digest": "1" * 64,
                "page_uid": "u-c1-1",
                "manga_id": "m1",
                "chapter_id": "c1",
                "stage_key": "bun.normalize",
                "stage_version": "1.0.0",
                "idempotency_key": idem_sha1,
                "publish_state": "published",
                "produced_at": datetime.now(timezone.utc),
            }
        )
        await db.sf_feature_heads.insert_one(
            {
                "subject_type": "page",
                "subject_id": "u-c1-1",
                "stage_key": "bun.normalize",
                "feature_id": feat_oid,
                "idempotency_key": idem_sha1,
                "is_stale": False,
            }
        )

        planner = SemanticJobPlanner(
            db,
            registry=reg,
            registered_stages={"bun.normalize"},
            sem_settings=SemanticSettings(enabled=True, profile="cpu"),
        )
        spec = {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m1"]}]}

        # Normal live plan: BOTH u-c1-1 AND u-c1-2 (same sha) must be reused -> 2 reused, 3 to_compute!
        live_plan = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["bun.normalize"],
            dry_run=False,
        )
        self.assertTrue(live_plan.ok)
        self.assertEqual(live_plan.stages_planned[0].units_reused, 2)
        self.assertEqual(live_plan.stages_planned[0].units_to_compute, 3)

        # Head for u-c1-2 was linked without recomputing!
        head_u2 = await db.sf_feature_heads.find_one({"subject_id": "u-c1-2", "stage_key": "bun.normalize"})
        self.assertIsNotNone(head_u2)
        self.assertEqual(head_u2["feature_id"], feat_oid)
        self.assertEqual(await db.sf_jobs.count_documents({}), 1)
        self.assertEqual(await db.sf_job_chunks.count_documents({}), 1)

        # Force=True bypasses reuse -> all 5 to_compute
        forced_plan = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["bun.normalize"],
            options={"force": True},
            dry_run=True,
        )
        self.assertEqual(forced_plan.stages_planned[0].units_reused, 0)
        self.assertEqual(forced_plan.stages_planned[0].units_to_compute, 5)

    async def test_planner_failed_precondition_on_unavailable_required_stage_vs_optional_uses(self) -> None:
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry

        db = await self._seed_curated_library()
        reg = StageRegistry(
            [
                StageSpec(
                    key="vis.siglip2",
                    version="1.0.0",
                    title="SigLIP2",
                    scope="panel",
                    phase=3,
                    runtime="subprocess",
                    min_profile="gpu6",
                    model_keys=["siglip2_so400m_naflex"],
                ),
                StageSpec(
                    key="bun.normalize",
                    version="1.0.0",
                    title="Normalize",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                    uses=["vis.siglip2"],
                ),
            ]
        )
        planner = SemanticJobPlanner(
            db,
            registry=reg,
            registered_stages={"bun.normalize", "vis.siglip2"},
            sem_settings=SemanticSettings(enabled=True, profile="cpu"),
        )
        spec = {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m1"]}]}

        # Directly requesting unavailable GPU stage -> failed_precondition, zero chunks
        bad = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["vis.siglip2"],
            dry_run=False,
        )
        self.assertFalse(bad.ok)
        self.assertEqual(bad.state, "failed_precondition")
        self.assertTrue(len(bad.precondition_errors) > 0)
        self.assertEqual(await db.sf_job_chunks.count_documents({}), 0)

        # Optional `uses` unavailable when include_optional_inputs=True -> warns and drops optional stage cleanly
        ok_degraded = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["bun.normalize"],
            options={"include_optional_inputs": True},
            dry_run=True,
        )
        self.assertTrue(ok_degraded.ok)
        self.assertEqual([s.key for s in ok_degraded.stages_planned], ["bun.normalize"])
        self.assertTrue(any("OPTIONAL_DEPENDENCY_UNAVAILABLE" in w for w in ok_degraded.warnings))
