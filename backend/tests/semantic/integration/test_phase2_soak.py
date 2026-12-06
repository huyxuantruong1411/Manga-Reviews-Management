"""Phase 2 end-to-end 210-page soak, full CPU DAG execution, 100% reuse & export test (`SF-215`)."""

from __future__ import annotations

import hashlib
import io
import unittest
from datetime import datetime, timezone

import pytest
from PIL import Image

from backend.services.semantic.export.record_assembler import PageRecordAndExportService
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
from backend.services.semantic.store.vector_store import InMemoryVectorStore
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


def _compact_story_png(seed: int) -> tuple[bytes, str]:
    im, _raw, _gt = make_page("story_5panel", seed=seed, size=(384, 512))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    data = buf.getvalue()
    return data, hashlib.sha256(data).hexdigest()


class Phase2SoakTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage(
        "cur.t2_layout",
        "bun.assemble",
        "vis.tone_motion",
        "txt.bubble_type",
        "cin.pacing",
        "cur.t4_spread",
    )
    async def test_210_page_soak_full_cpu_dag_and_100_percent_second_run_reuse(self) -> None:
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        vec_store = InMemoryVectorStore()

        # Build a 210-page synthetic library (2 mangas x 5 chapters x 21 pages; 205 ELIGIBLE, 5 EXCLUDED_JUNK_CREDIT)
        # Share 12 distinct rendered story page contents across chapters to verify cross-UID content-SHA deduplication too!
        palette = [_compact_story_png(100 + k) for k in range(12)]
        now = datetime.now(timezone.utc)
        eligible_uids: list[str] = []

        for m_idx in range(2):
            manga_id = f"m-soak-{m_idx + 1}"
            await db.mangas.insert_one({"_id": manga_id, "title": f"Soak Manga {m_idx + 1}"})
            for c_idx in range(5):
                chap_id = f"c-soak-{m_idx + 1}-{c_idx + 1}"
                pages_arr = []
                for p_idx in range(21):
                    pnum = p_idx + 1
                    uid = f"soak-{m_idx + 1}-{c_idx + 1}-{pnum:02d}"
                    raw_bytes, sha = palette[(m_idx * 5 + c_idx + p_idx) % len(palette)]
                    obj_key = f"pages/{manga_id}/{chap_id}/{pnum:03d}.png"
                    minio.put_object_bytes(obj_key, raw_bytes, "image/png")
                    pages_arr.append(
                        {
                            "page_uid": uid,
                            "page_number": pnum,
                            "sha256": sha,
                            "width": 384,
                            "height": 512,
                            "object_key": obj_key,
                        }
                    )
                    is_credit = m_idx == 0 and pnum == 21
                    status = "EXCLUDED_JUNK_CREDIT" if is_credit else "ELIGIBLE"
                    if not is_credit:
                        eligible_uids.append(uid)
                    await db.sf_page_curation.insert_one(
                        {
                            "page_uid": uid,
                            "manga_id": manga_id,
                            "chapter_id": chap_id,
                            "page_number": pnum,
                            "content_sha256": sha,
                            "status": status,
                            "effective_status": status,
                            "effective_eligible": not is_credit,
                            "eligibility_source": "computed",
                            "flags": [],
                            "reasons": [],
                            "updated_at": now,
                        }
                    )
                await db.chapters.insert_one(
                    {
                        "_id": chap_id,
                        "manga_id": manga_id,
                        "chapter_number": str(c_idx + 1),
                        "pages_revision": 1,
                        "pages": pages_arr,
                    }
                )

        # Pre-seed V3 analyses on 11 of the 12 unique content hashes so 1 hash exercises live OCR/layout & 11 exercise V3 reuse!
        for raw_bytes, sha in palette[:-1]:
            _ = Image.open(io.BytesIO(raw_bytes))
            await db.vision_page_analyses.insert_one(
                {
                    "page_hash": sha,
                    "analysis_version": 3,
                    "frames": [
                        {"id": "f0", "bbox": [0.52, 0.05, 0.95, 0.45], "confidence": 0.95},
                        {"id": "f1", "bbox": [0.05, 0.05, 0.48, 0.45], "confidence": 0.94},
                    ],
                    "balloons": [
                        {"id": "b0", "bbox": [0.60, 0.08, 0.85, 0.24], "confidence": 0.92},
                    ],
                    "texts": [
                        {
                            "id": "t0",
                            "bbox": [0.62, 0.10, 0.82, 0.20],
                            "ocr_raw": "Move forward!",
                            "ocr_normalized": "Move forward!",
                            "confidence": 0.96,
                            "role": "speech",
                            "lang": "en",
                        }
                    ],
                }
            )

        self.assertEqual(len(eligible_uids), 205)  # 210 total pages -> 205 ELIGIBLE, 5 EXCLUDED skipped!

        spec = {
            "version": 1,
            "includes": [{"type": "manga", "manga_ids": ["m-soak-1", "m-soak-2"]}],
            "limits": {"max_pages": 500},
        }
        requested = ["bun.assemble", "vis.tone_motion", "txt.bubble_type", "cin.pacing", "cur.t4_spread"]

        planner = SemanticJobPlanner(db=db, minio_svc=minio)
        executor = SemanticJobExecutor(db=db, minio_svc=minio, vector_store=vec_store)

        plan1 = await planner.plan_job(
            selection_spec=spec,
            stages_requested=requested,
            name="Phase 2 205-page Soak Run 1",
        )
        self.assertTrue(plan1.ok)
        self.assertEqual(plan1.totals["pages_selected"], 205)
        self.assertGreater(plan1.totals["units_to_compute"], 0)

        res1 = await executor.run_job(plan1.job_id)
        self.assertEqual(res1["state"], "completed")
        self.assertEqual(res1["progress"]["failed"], 0)

        # Immediately plan Run #2 with identical spec & stages -> MUST achieve 100% reuse (`units_to_compute == 0`)!
        plan2 = await planner.plan_job(
            selection_spec=spec,
            stages_requested=requested,
            name="Phase 2 205-page Soak Run 2 (Reuse)",
        )
        self.assertTrue(plan2.ok)
        self.assertEqual(plan2.totals["pages_selected"], 205)
        self.assertEqual(plan2.totals["units_to_compute"], 0)
        self.assertEqual(plan2.totals["units_reused"], plan1.totals["units_total"])

        # Export JSONL from Job #1 and verify all 205 records assemble cleanly
        rec_svc = PageRecordAndExportService(db=db, minio_svc=minio)
        exp = await rec_svc.create_export(job_id=plan1.job_id, export_format="jsonl", coords="lmm_1000")
        self.assertEqual(exp["state"], "completed")
        self.assertEqual(exp["record_count"], 205)
