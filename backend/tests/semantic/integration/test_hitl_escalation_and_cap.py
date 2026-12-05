"""AF-05 RED -> GREEN integration tests for zero-orphan HELD -> HITL, queue cap, T1A rerank, and honest T1B routing."""

from __future__ import annotations

import hashlib
import unittest
from typing import Any, AsyncIterator
from unittest.mock import patch

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import (
    _STAGE_RUNNERS,
    ExecutionUnit,
    Readiness,
    StageSpec,
    UnitResult,
    register_stage,
)
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class HitlEscalationAndCapTests(unittest.IsolatedAsyncioTestCase):
    async def test_low_conf_held_creates_single_hitl_item_cap_overflow_and_resolve(self) -> None:
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.qa.hitl_service import HitlService
        from backend.services.semantic.registry.stage_registry import StageRegistry

        saved = dict(_STAGE_RUNNERS)
        try:
            db = InMemoryAsyncDB()
            minio = InMemoryMinioService()
            pages = []
            for i in range(1, 4):
                uid = f"u-hitl-{i}"
                raw = f"img-hitl-{i}".encode()
                sha = hashlib.sha256(raw).hexdigest()
                minio.put_object_bytes(f"pages/c-h/{i}.png", raw, "image/png")
                pages.append({"page_uid": uid, "page_number": i, "object_key": f"pages/c-h/{i}.png", "sha256": sha})
                await db.sf_page_curation.insert_one(
                    {
                        "page_uid": uid,
                        "manga_id": "m-h",
                        "chapter_id": "c-h",
                        "content_sha256": sha,
                        "status": "ELIGIBLE",
                        "effective_eligible": True,
                        "effective_status": "ELIGIBLE",
                        "is_stale": False,
                    }
                )
            await db.mangas.insert_one({"_id": "m-h", "title": "HITL Manga"})
            await db.chapters.insert_one({"_id": "c-h", "manga_id": "m-h", "pages": pages, "pages_revision": 1})

            reg = StageRegistry(
                [
                    StageSpec(
                        key="test.lowconf",
                        version="1.0.0",
                        title="LowConf",
                        scope="page",
                        phase=2,
                        runtime="inline",
                        min_profile="cpu",
                    )
                ]
            )

            @register_stage("test.lowconf")
            class _LowConfStage:
                async def readiness(self, ctx: Any) -> Readiness:
                    return Readiness(status="ready", mode="exact")

                async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                    for u in units:
                        yield UnitResult(
                            unit_id=u.unit_id,
                            payload={"claims": [{"id": "c1", "predicate": "holding", "object": "book"}]},
                            mode="exact",
                            quality={"conf_status": "calibrated", "calibrated_conf": 0.30, "raw_conf": 0.30},
                        )

            # Cap = 2 so pages 1 & 2 enqueue into sf_hitl_items and page 3 hits queue_overflow without auto-approving!
            sem = SemanticSettings(
                enabled=True,
                profile="cpu",
                hitl_max_open=2,
                vlm_allow_external_upload=False,
            )
            planner = SemanticJobPlanner(
                db, minio_svc=minio, registry=reg, registered_stages={"test.lowconf"}, sem_settings=sem
            )
            plan = await planner.plan_job(
                selection_spec={"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-h"]}]},
                stages_requested=["test.lowconf"],
                dry_run=False,
            )
            self.assertTrue(plan.ok)
            executor = SemanticJobExecutor(db, minio_svc=minio, registry=reg, sem_settings=sem)
            out = await executor.run_job(plan.job_id)
            self.assertEqual(out["state"], "completed")

            held_features = await db.sf_features.find({"publish_state": "held"}).to_list(10)
            self.assertEqual(len(held_features), 3)

            open_items = await db.sf_hitl_items.find({"status": "open"}).to_list(10)
            self.assertEqual(len(open_items), 2)

            # Every non-overflow held feature MUST have an sf_hitl_items entry (0 orphans!)
            overflow_docs = [f for f in held_features if f.get("queue_overflow") is True]
            non_overflow_docs = [f for f in held_features if not f.get("queue_overflow")]
            self.assertEqual(len(overflow_docs), 1)
            self.assertIn("HITL_QUEUE_OVERFLOW", (overflow_docs[0].get("quality") or {}).get("flags", []))
            for nf in non_overflow_docs:
                matched = await db.sf_hitl_items.find_one({"hold_feature_id": str(nf["_id"])})
                self.assertIsNotNone(matched, f"Orphan held feature {nf['_id']} has no sf_hitl_items entry")

            # Re-running ensure_held_item on existing held doc is idempotent
            hitl = HitlService(db=db, feature_store=executor.feature_store, sem_settings=sem)
            again = await hitl.ensure_held_item(
                hold_feature_id=str(non_overflow_docs[0]["_id"]),
                stage_key="test.lowconf",
                page_uid=str(non_overflow_docs[0]["page_uid"]),
                manga_id="m-h",
                chapter_id="c-h",
                reasons=["CALIBRATED_CONF_LOW"],
                priority=2,
            )
            self.assertFalse(again["created"])
            self.assertEqual(await db.sf_hitl_items.count_documents({"status": "open"}), 2)

            # Queue summary surfaces queue_overflow flag
            listing = await hitl.list_items(status="open")
            self.assertTrue(listing["queue_overflow"])
            self.assertEqual(listing["queue_overflow_count"], 1)

            # Confirm item 1 -> published + head updated; reject item 2 -> rejected + no head
            res_acc = await hitl.resolve_item(str(open_items[0]["_id"]), decision="accept", actor="op")
            self.assertEqual(res_acc["status"], "resolved")
            h1 = await db.sf_feature_heads.find_one(
                {"subject_id": open_items[0]["page_uid"], "stage_key": "test.lowconf"}
            )
            self.assertIsNotNone(h1)

            res_rej = await hitl.resolve_item(str(open_items[1]["_id"]), decision="reject", actor="op")
            self.assertEqual(res_rej["status"], "rejected")
            h2 = await db.sf_feature_heads.find_one(
                {"subject_id": open_items[1]["page_uid"], "stage_key": "test.lowconf"}
            )
            self.assertIsNone(h2)
        finally:
            _STAGE_RUNNERS.clear()
            _STAGE_RUNNERS.update(saved)

    async def test_t1a_local_rerank_and_t1b_external_disabled_zero_network_calls(self) -> None:
        from backend.services.semantic.qa.escalation import run_qa_escalation
        from backend.services.semantic.qa.gate import evaluate_qa_gate

        # 1. T1A for bun.links applies strict 1-to-1 constraint rerank & records escalation_history
        res_links = UnitResult(
            unit_id="u-1",
            mode="rules",
            payload={
                "text_to_speaker": [
                    {
                        "text_id": "t1",
                        "panel_id": "p1",
                        "speaker_id": "e1",
                        "speaker_candidates": [{"target": "e1", "score": 0.72}, {"target": "OFFPANEL", "score": 0.36}],
                    },
                    {
                        "text_id": "t2",
                        "panel_id": "p1",
                        "speaker_id": "e1",
                        "speaker_candidates": [
                            {"target": "e1", "score": 0.61},
                            {"target": "e2", "score": 0.59},
                            {"target": "OFFPANEL", "score": 0.36},
                        ],
                    },
                ],
            },
            quality={"conf_status": "calibrated", "calibrated_conf": 0.70, "top1_top2_margin": 0.04},
        )
        gate_t1a = evaluate_qa_gate(
            stage_key="bun.links",
            raw_conf=0.70,
            conf_status="calibrated",
            calibrated_conf=0.70,
            top1_top2_margin=0.04,
        )
        self.assertEqual(gate_t1a.tier, "T1A")

        new_res, new_gate, esc_history = await run_qa_escalation(
            stage_key="bun.links",
            result=res_links,
            decision=gate_t1a,
            unit=ExecutionUnit(
                unit_id="u-1",
                page_uid="u-1",
                inputs={
                    "bun.layout": {
                        "faces": [
                            {"entity_id": "e1", "kind": "face", "bbox": [0.1, 0.1, 0.2, 0.2]},
                            {"entity_id": "e2", "kind": "face", "bbox": [0.6, 0.1, 0.7, 0.2]},
                        ],
                        "balloons": [],
                    },
                    "bun.order": {
                        "panels": [{"panel_id": "p1", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                        "balloons": [],
                    },
                    "txt.ocr": {
                        "texts": [
                            {"text_id": "t1", "panel_id": "p1", "bbox": [0.12, 0.25, 0.22, 0.32]},
                            {"text_id": "t2", "panel_id": "p1", "bbox": [0.58, 0.25, 0.68, 0.32]},
                        ]
                    },
                },
            ),
            sem_settings=SemanticSettings(vlm_allow_external_upload=False),
            job_options={},
        )
        self.assertGreaterEqual(len(esc_history), 1)
        self.assertEqual(esc_history[0]["tier"], "T1A")
        self.assertIn("escalation_history", new_res.quality)
        # 1-to-1 rerank assigned t1->e1 and t2->e2 distinctly!
        speakers = {lk["text_id"]: lk["speaker_id"] for lk in new_res.payload["text_to_speaker"]}
        self.assertEqual(speakers.get("t1"), "e1")
        self.assertEqual(speakers.get("t2"), "e2")

        # 1b. T1A for txt.ocr reranks disputed crop and promotes if improved above c_auto
        import io

        from PIL import Image

        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (240, 240, 240)).save(buf, format="PNG")
        res_ocr = UnitResult(
            unit_id="u-ocr",
            mode="model",
            payload={
                "texts": [
                    {
                        "text_id": "t0",
                        "bbox": [0.1, 0.1, 0.5, 0.5],
                        "ocr_raw": "?",
                        "n_best": [{"text": "?", "score": 0.65}],
                        "q": {"conf_status": "calibrated", "calibrated_conf": 0.65, "raw_conf": 0.65},
                    }
                ]
            },
            quality={"conf_status": "calibrated", "calibrated_conf": 0.65, "raw_conf": 0.65},
        )
        gate_ocr = evaluate_qa_gate(stage_key="txt.ocr", raw_conf=0.65, conf_status="calibrated", calibrated_conf=0.65)
        self.assertEqual(gate_ocr.tier, "T1A")
        ocr_out, ocr_gate, ocr_hist = await run_qa_escalation(
            stage_key="txt.ocr",
            result=res_ocr,
            decision=gate_ocr,
            unit=ExecutionUnit(unit_id="u-ocr", page_uid="u-ocr", image_bytes=buf.getvalue()),
            sem_settings=SemanticSettings(),
            ocr_rerank_fn=lambda crop_bytes, t: [{"text": "RUN!", "score": 0.92}],
        )
        self.assertEqual(ocr_out.payload["texts"][0]["ocr_raw"], "RUN!")
        self.assertEqual(ocr_gate.target_publish_state, "published")
        self.assertEqual(ocr_hist[0]["outcome"], "reranked_improved")

        # 2. T1B with vlm_allow_external_upload=False (or unconfirmed) skips straight to T2_HITL with 0 HTTP calls!
        gate_t1b = evaluate_qa_gate(
            stage_key="vis.siglip2",
            raw_conf=0.30,
            conf_status="calibrated",
            calibrated_conf=0.30,
            external_vlm_allowed=True,
        )
        self.assertEqual(gate_t1b.tier, "T1B")
        with patch("httpx.AsyncClient") as spy_http:
            _, routed_gate, t1b_hist = await run_qa_escalation(
                stage_key="vis.siglip2",
                result=UnitResult(
                    unit_id="u-2",
                    mode="model",
                    payload={"x": 1},
                    quality={"conf_status": "calibrated", "calibrated_conf": 0.30},
                ),
                decision=gate_t1b,
                unit=ExecutionUnit(unit_id="u-2", page_uid="u-2"),
                sem_settings=SemanticSettings(vlm_allow_external_upload=False),
                job_options={"external_upload_confirmed": True},
            )
        spy_http.assert_not_called()
        self.assertEqual(routed_gate.tier, "T2_HITL")
        self.assertEqual(routed_gate.target_publish_state, "held")
        self.assertEqual(t1b_hist[0]["outcome"], "skipped_to_t2_external_disabled")
