"""RED->GREEN unit tests & oracles for SF-402 `qa.vlm_consistency` (`07D §4`)."""

from __future__ import annotations

import hashlib
import unittest

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.vlm.fake_backend import FakeVlmBackend
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class TestVlmConsistencyOracle(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import _STAGE_RUNNERS

        ensure_builtin_stages_registered()
        self._saved_runners = dict(_STAGE_RUNNERS)

    async def asyncTearDown(self) -> None:
        from backend.services.semantic.stages.base import _STAGE_RUNNERS

        _STAGE_RUNNERS.clear()
        _STAGE_RUNNERS.update(self._saved_runners)

    async def _setup_page_with_tags_and_pose(
        self,
        *,
        page_uid: str,
        tags: list[dict],
        vlm_payload: dict,
        pose_entities: list[dict] | None = None,
        emotion_entities: list[dict] | None = None,
    ) -> tuple[InMemoryAsyncDB, dict]:
        from backend.services.semantic.stages.base import Readiness, UnitResult, register_stage

        @register_stage("ctx.tags")
        class _StubCtxTags:
            stage_key = "ctx.tags"

            async def readiness(self, ctx):
                return Readiness(status="ready", mode="model")

            async def run(self, units, ctx):
                for u in units:
                    yield UnitResult(unit_id=u.unit_id, mode="model", payload={"top_tags": tags, "tags": tags})

            def validate(self, result):
                return []

        _, png_bytes, _ = make_page("story_5panel", seed=19)
        sha = _sha256(png_bytes)

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        minio.put_object_bytes(f"m1/c1/{page_uid}.png", png_bytes, content_type="image/png")
        await db["mangas"].insert_one({"_id": "m1", "title": "Consistency Manga", "original_language": "ja"})
        await db["chapters"].insert_one(
            {
                "_id": "c1",
                "manga_id": "m1",
                "chapter_number": 1,
                "pages": [
                    {"page_uid": page_uid, "page_number": 1, "object_key": f"m1/c1/{page_uid}.png", "sha256": sha}
                ],
            }
        )
        await db["sf_page_curation"].insert_one(
            {
                "page_uid": page_uid,
                "manga_id": "m1",
                "chapter_id": "c1",
                "page_number": 1,
                "content_sha256": sha,
                "status": "ELIGIBLE",
                "effective_status": "ELIGIBLE",
                "effective_eligible": True,
                "eligibility_source": "computed",
                "is_stale": False,
            }
        )
        await db["sf_model_registry"].insert_one(
            {
                "_id": "wd_swinv2_v3",
                "model_key": "wd_swinv2_v3",
                "status": "verified",
                "weights_sha256": "0" * 64,
                "license": "Apache-2.0",
            }
        )

        sem = SemanticSettings(vlm_backend="ollama", vlm_allow_external_upload=False)
        fake_vlm = FakeVlmBackend(responses={page_uid: vlm_payload})
        probe = {"cuda": True, "gpu": "Test GPU", "vram_mb": 6144}
        planner = SemanticJobPlanner(db=db, registry=get_stage_registry(), sem_settings=sem, probe=probe)
        executor = SemanticJobExecutor(db=db, minio_svc=minio, sem_settings=sem, vlm_backend=fake_vlm)

        spec = {"version": 1, "includes": [{"type": "page_uids", "ids": [page_uid]}], "excludes": []}
        p_pre = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["txt.ocr", "txt.bubble_type", "ctx.tags"],
            options={"auto_include_dependencies": True},
        )
        await executor.run_job(p_pre.job_id)

        fstore = executor.feature_store
        if pose_entities is not None:
            await fstore.commit_feature(
                unit_type="page",
                subject_id=page_uid,
                subject_digest=sha,
                page_uid=page_uid,
                manga_id="m1",
                chapter_id="c1",
                stage_key="chr.pose",
                stage_version="1.0.0",
                idempotency_key=f"idem-pose-{page_uid}",
                result=UnitResult(unit_id=page_uid, mode="model", payload={"entities": pose_entities}),
            )
        if emotion_entities is not None:
            await fstore.commit_feature(
                unit_type="page",
                subject_id=page_uid,
                subject_digest=sha,
                page_uid=page_uid,
                manga_id="m1",
                chapter_id="c1",
                stage_key="chr.emotion_manpu",
                stage_version="1.0.0",
                idempotency_key=f"idem-emo-{page_uid}",
                result=UnitResult(unit_id=page_uid, mode="tag_mapped", payload={"entities": emotion_entities}),
            )

        # Run vlm.page (goes HELD) then qa.vlm_consistency
        p_vlm = await planner.plan_job(
            selection_spec=spec,
            stages_requested=["vlm.page", "qa.vlm_consistency"],
            options={"auto_include_dependencies": False},
        )
        await executor.run_job(p_vlm.job_id)
        qa_doc = await db["sf_features"].find_one({"page_uid": page_uid, "stage_key": "qa.vlm_consistency"})
        return db, qa_doc

    async def test_empty_hands_plus_katana_triggers_hard_contradiction_and_keeps_vlm_held(self) -> None:
        db, qa_doc = await self._setup_page_with_tags_and_pose(
            page_uid="p-con-1",
            tags=[{"tag": "empty_hands", "score": 0.92}, {"tag": "standing", "score": 0.85}],
            vlm_payload={
                "reasoning_trace": [{"step": "Swinging katana claim", "evidence_refs": ["PAGE"]}],
                "summary": "Warrior swings a katana.",
                "panels": [],
                "entities": [],
                "claims": [
                    {
                        "id": "cl-katana",
                        "type": "action",
                        "subject_ref": "PAGE",
                        "predicate": "holding",
                        "object": "katana",
                        "raw_conf": 0.90,
                        "panel_id": "PAGE",
                        "box_refs": ["PAGE"],
                    }
                ],
                "speaker_links": [],
            },
        )
        self.assertIsNotNone(qa_doc)
        self.assertTrue(qa_doc["payload"]["hard_contradiction"])
        self.assertGreaterEqual(len(qa_doc["payload"]["contradictions"]), 1)
        # vlm.page MUST stay held and NOT have a published head!
        vlm_head = await db["sf_feature_heads"].find_one(
            {"subject_type": "page", "subject_id": "p-con-1", "stage_key": "vlm.page"}
        )
        self.assertIsNone(vlm_head)
        vlm_doc = await db["sf_features"].find_one({"page_uid": "p-con-1", "stage_key": "vlm.page"})
        self.assertEqual(vlm_doc["publish_state"], "held")
        hitl = await db["sf_hitl_items"].find_one({"page_uid": "p-con-1"})
        self.assertIsNotNone(hitl)
        self.assertEqual(hitl["status"], "open")

    async def test_visible_sword_via_implication_closure_passes_and_promotes_vlm_page(self) -> None:
        db, qa_doc = await self._setup_page_with_tags_and_pose(
            page_uid="p-con-2",
            tags=[{"tag": "katana", "score": 0.94}],
            vlm_payload={
                "reasoning_trace": [{"step": "Draws sword claim", "evidence_refs": ["PAGE"]}],
                "summary": "Hero draws a sword.",
                "panels": [],
                "entities": [],
                "claims": [
                    {
                        "id": "cl-sword",
                        "type": "action",
                        "subject_ref": "PAGE",
                        "predicate": "holding",
                        "object": "sword",
                        "raw_conf": 0.92,
                        "panel_id": "PAGE",
                        "box_refs": ["PAGE"],
                    }
                ],
                "speaker_links": [],
            },
        )
        self.assertIsNotNone(qa_doc)
        self.assertFalse(qa_doc["payload"]["hard_contradiction"])
        self.assertTrue(qa_doc["payload"]["promoted_vlm_page"])
        vlm_head = await db["sf_feature_heads"].find_one(
            {"subject_type": "page", "subject_id": "p-con-2", "stage_key": "vlm.page"}
        )
        self.assertIsNotNone(vlm_head)
        vlm_doc = await db["sf_features"].find_one({"page_uid": "p-con-2", "stage_key": "vlm.page"})
        self.assertEqual(vlm_doc["publish_state"], "published")
        self.assertTrue(vlm_doc["quality"]["consistency_checked"])

    async def test_chibi_mismatch_triggers_hard_contradiction(self) -> None:
        db, qa_doc = await self._setup_page_with_tags_and_pose(
            page_uid="p-con-3",
            tags=[{"tag": "chibi", "score": 0.95}],
            vlm_payload={
                "reasoning_trace": [{"step": "Proportion claim", "evidence_refs": ["PAGE"]}],
                "summary": "Realistic tall adult standing formally.",
                "panels": [],
                "entities": [],
                "claims": [
                    {
                        "id": "cl-chibi",
                        "type": "attribute",
                        "subject_ref": "PAGE",
                        "predicate": "appearance",
                        "object": "realistic_adult_proportions",
                        "raw_conf": 0.88,
                        "panel_id": "PAGE",
                        "box_refs": ["PAGE"],
                    }
                ],
                "speaker_links": [],
            },
            emotion_entities=[{"entity_id": "ent-1", "is_chibi": True, "head_to_body_ratio": 0.48}],
        )
        self.assertIsNotNone(qa_doc)
        self.assertTrue(qa_doc["payload"]["hard_contradiction"])
        hitl = await db["sf_hitl_items"].find_one({"page_uid": "p-con-3"})
        self.assertIsNotNone(hitl)
