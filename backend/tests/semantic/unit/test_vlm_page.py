"""RED->GREEN unit tests for SF-401 `vlm.page` (SoM + JSON schema + NEVER direct published)."""

from __future__ import annotations

import hashlib
import io
import unittest

from PIL import Image

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.vlm.fake_backend import FakeVlmBackend
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _make_jpeg_bytes(w: int = 320, h: int = 440) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (245, 245, 245)).save(buf, format="JPEG")
    return buf.getvalue()


class TestVlmPageStage(unittest.IsolatedAsyncioTestCase):
    async def test_vlm_page_renders_som_produces_atomic_claims_and_stays_held(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import ExecutionUnit, get_stage_runner
        from backend.services.semantic.vlm.som import render_som_image

        ensure_builtin_stages_registered()
        img_bytes = _make_jpeg_bytes()
        bundle_payload = {
            "panels": [
                {"panel_id": "pan-1", "bbox_norm": [0.05, 0.05, 0.95, 0.50]},
                {"panel_id": "pan-2", "bbox_norm": [0.05, 0.52, 0.95, 0.95]},
            ],
            "entities": [
                {"entity_id": "ent-1", "panel_id": "pan-1", "bbox_norm": [0.20, 0.10, 0.55, 0.45]},
            ],
            "bubbles": [
                {"bubble_id": "bub-1", "panel_id": "pan-1", "bbox_norm": [0.60, 0.08, 0.90, 0.25]},
            ],
        }

        som_bytes, marks = render_som_image(img_bytes, bundle_payload)
        self.assertGreater(len(som_bytes), 100)
        self.assertEqual(marks["P1"], "pan-1")
        self.assertEqual(marks["C1"], "ent-1")
        self.assertEqual(marks["B1"], "bub-1")

        fake_vlm = FakeVlmBackend(
            responder=lambda req: {
                "reasoning_trace": [
                    {
                        "step": "Identified character holding a lantern inside panel P1",
                        "evidence_refs": ["P1", "C1"] if "C1" in req.prompt else ["P1"],
                    }
                ],
                "summary": "Hero holds a lantern inside a dark corridor.",
                "panels": [
                    {
                        "panel_id": "P1",
                        "caption": "Character holds lantern",
                        "setting": "corridor",
                        "action": "walking",
                    }
                ],
                "entities": [{"entity_id": "C1", "role": "hero", "raw_conf": 0.9}] if "C1" in req.prompt else [],
                "claims": [
                    {
                        "id": "cl-1",
                        "type": "action",
                        "subject_ref": "C1" if "C1" in req.prompt else "P1",
                        "predicate": "holding",
                        "object": "lantern",
                        "raw_conf": 0.91,
                        "panel_id": "P1",
                        "box_refs": ["C1"] if "C1" in req.prompt else ["P1"],
                        "evidence_quote": "Look there!",
                    }
                ],
                "speaker_links": (
                    [{"bubble_mark": "B1", "speaker_mark": "C1", "addressee_mark": "PAGE", "raw_conf": 0.87}]
                    if "B1" in req.prompt and "C1" in req.prompt
                    else []
                ),
            }
        )

        from backend.tests.fixtures.semantic.synthetic_pages import make_page

        _, png_bytes, _ = make_page("story_5panel", seed=7)
        sha = _sha256(png_bytes)

        # Full end-to-end execution through SemanticJobExecutor must leave vlm.page in HELD, NOT published!
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        sem = SemanticSettings(vlm_backend="ollama", vlm_allow_external_upload=False)
        minio.put_object_bytes("m1/c1/001.png", png_bytes, content_type="image/png")
        await db["mangas"].insert_one({"_id": "m1", "title": "VLM Test Manga", "original_language": "ja"})
        await db["chapters"].insert_one(
            {
                "_id": "c1",
                "manga_id": "m1",
                "chapter_number": 1,
                "pages": [{"page_uid": "p-vlm-1", "page_number": 1, "object_key": "m1/c1/001.png", "sha256": sha}],
            }
        )
        await db["sf_page_curation"].insert_one(
            {
                "page_uid": "p-vlm-1",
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

        # Run CPU prerequisites first so p-vlm-1 has bun.assemble, txt.ocr, txt.bubble_type
        planner = SemanticJobPlanner(db=db, registry=get_stage_registry(), sem_settings=sem)
        executor = SemanticJobExecutor(db=db, minio_svc=minio, sem_settings=sem, vlm_backend=fake_vlm)

        sel_spec = {"version": 1, "includes": [{"type": "page_uids", "ids": ["p-vlm-1"]}], "excludes": []}
        plan_prereq = await planner.plan_job(
            selection_spec=sel_spec,
            stages_requested=["txt.ocr", "txt.bubble_type"],
            options={"auto_include_dependencies": True},
        )
        await executor.run_job(plan_prereq.job_id)

        # Now run vlm.page via runner directly with unit inputs AND via executor
        runner = get_stage_runner("vlm.page")
        self.assertIsNotNone(runner)
        unit = ExecutionUnit(
            unit_id="p-vlm-1",
            page_uid="p-vlm-1",
            manga_id="m1",
            chapter_id="c1",
            content_sha256=_sha256(img_bytes),
            image_bytes=img_bytes,
            inputs={
                "bun.assemble": bundle_payload,
                "txt.ocr": {"lines": [{"text": "Look there!", "bubble_id": "bub-1"}]},
                "txt.bubble_type": {"bubbles": [{"bubble_id": "bub-1", "kind": "speech"}]},
            },
            context={},
            idempotency_key="idem-vlm-1",
        )
        out = None
        async for item in runner.run(
            [unit],
            {
                "db": db,
                "sem_settings": sem,
                "vlm_backend": fake_vlm,
                "job_id": "j-test",
                "job_options": {},
                "pages_count": 1,
            },
        ):
            out = item
        self.assertIsNotNone(out)
        self.assertEqual(out.payload["claims"][0]["object"], "lantern")
        self.assertEqual(out.payload["speaker_links"][0]["speaker_entity_id"], "ent-1")
        self.assertFalse(out.quality["consistency_checked"])

        # Executor run for vlm.page alone MUST store publish_state='held', qa_gate_tier='HELD', and NO published head!
        plan_vlm = await planner.plan_job(
            selection_spec=sel_spec,
            stages_requested=["vlm.page"],
            options={"auto_include_dependencies": False},
        )
        await executor.run_job(plan_vlm.job_id)

        head = await db["sf_feature_heads"].find_one(
            {"subject_type": "page", "subject_id": "p-vlm-1", "stage_key": "vlm.page"}
        )
        self.assertIsNone(head, "vlm.page MUST NEVER write a published sf_feature_heads pointer directly")
        held_doc = await db["sf_features"].find_one({"page_uid": "p-vlm-1", "stage_key": "vlm.page"})
        self.assertIsNotNone(held_doc)
        self.assertEqual(held_doc["publish_state"], "held")
        self.assertEqual(held_doc["quality"]["qa_gate_tier"], "HELD")
