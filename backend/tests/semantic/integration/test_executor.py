"""Integration & 10-scenario failure-injection tests for Executor, SSE & Job API (`08 §3`, `11 §9`, SF-201)."""

from __future__ import annotations

import errno
import unittest
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator
from unittest.mock import patch

import httpx

from backend.config import settings
from backend.main import app
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import (
    _STAGE_RUNNERS,
    ArtifactOut,
    ExecutionUnit,
    Readiness,
    StageSpec,
    UnitFailure,
    UnitResult,
    register_stage,
)
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


class ExecutorAndFailureInjectionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered

        ensure_builtin_stages_registered()
        self._saved_runners = dict(_STAGE_RUNNERS)
        self.db = InMemoryAsyncDB()
        self.minio = InMemoryMinioService()
        _, self.png_bytes, _ = make_page("story_5panel", seed=7)

        await self.db.mangas.insert_one({"_id": "m-ex", "title": "Executor Manga", "original_language": "ja"})
        pages = []
        import hashlib

        self.sha = hashlib.sha256(self.png_bytes).hexdigest()
        for p in range(1, 5):
            uid = f"u-ex-{p}"
            key = f"pages/c-ex/{p}.png"
            self.minio.put_object_bytes(key, self.png_bytes, "image/png")
            pages.append({"page_uid": uid, "page_number": p, "object_key": key, "sha256": self.sha})
            # Give distinct sha per page when needed, default unique sha by appending byte for p>1
        # Give each page unique bytes so all 4 compute independently unless testing dedup
        for p in range(1, 5):
            uid = f"u-ex-{p}"
            raw_p = self.png_bytes + f":p{p}".encode()
            sha_p = hashlib.sha256(raw_p).hexdigest()
            key = f"pages/c-ex/{p}.png"
            self.minio.put_object_bytes(key, raw_p, "image/png")
            pages[p - 1]["sha256"] = sha_p
            await self.db.sf_page_curation.insert_one(
                {
                    "page_uid": uid,
                    "manga_id": "m-ex",
                    "chapter_id": "c-ex",
                    "page_number": p,
                    "content_sha256": sha_p,
                    "status": "ELIGIBLE",
                    "effective_status": "ELIGIBLE",
                    "effective_eligible": True,
                    "eligibility_source": "computed",
                    "is_stale": False,
                }
            )
        await self.db.chapters.insert_one(
            {
                "_id": "c-ex",
                "manga_id": "m-ex",
                "chapter_number": "1",
                "chapter_numeric": 1.0,
                "pages": pages,
                "pages_revision": 1,
            }
        )

    async def asyncTearDown(self) -> None:
        _STAGE_RUNNERS.clear()
        _STAGE_RUNNERS.update(self._saved_runners)

    def _make_two_stage_registry(self):
        from backend.services.semantic.registry.stage_registry import StageRegistry

        return StageRegistry(
            [
                StageSpec(
                    key="test.s1",
                    version="1.0.0",
                    title="Stage 1",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                ),
                StageSpec(
                    key="test.s2",
                    version="1.0.0",
                    title="Stage 2",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                    requires=["test.s1"],
                ),
            ]
        )

    async def test_executor_happy_path_two_stages_events_and_pause_resume_cancel(self) -> None:
        from backend.services.semantic.orchestrator.events import get_event_broker
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner

        reg = self._make_two_stage_registry()
        calls: list[tuple[str, str]] = []

        @register_stage("test.s1")
        class _S1:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    calls.append(("s1", u.unit_id))
                    yield UnitResult(
                        unit_id=u.unit_id,
                        payload={"step": 1, "uid": u.page_uid},
                        mode="exact",
                        timings={"total_ms": 5.0},
                    )

        @register_stage("test.s2")
        class _S2:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    up = u.inputs.get("test.s1") or {}
                    calls.append(("s2", u.unit_id))
                    yield UnitResult(
                        unit_id=u.unit_id,
                        payload={"step": 2, "from_s1": up.get("step")},
                        mode="exact",
                        timings={"total_ms": 6.0},
                    )

        sem = SemanticSettings(enabled=True, profile="cpu")
        planner = SemanticJobPlanner(
            self.db,
            minio_svc=self.minio,
            registry=reg,
            registered_stages={"test.s1", "test.s2"},
            sem_settings=sem,
        )
        plan = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-ex"]}]},
            stages_requested=["test.s2"],
            dry_run=False,
        )
        self.assertTrue(plan.ok)

        executor = SemanticJobExecutor(
            self.db,
            minio_svc=self.minio,
            registry=reg,
            sem_settings=sem,
        )
        out = await executor.run_job(plan.job_id)
        self.assertEqual(out["state"], "completed")
        self.assertEqual(len(calls), 8)  # 4 pages * 2 stages
        self.assertEqual(await self.db.sf_feature_heads.count_documents({"stage_key": "test.s2"}), 4)

        events = get_event_broker().get_recent_events(plan.job_id)
        event_types = {e["type"] for e in events}
        self.assertIn("stage_started", event_types)
        self.assertIn("unit_done", event_types)
        self.assertIn("job_state", event_types)

        # Pause / resume / cancel lifecycle on a second job
        plan2 = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-ex"]}]},
            stages_requested=["test.s1"],
            options={"force": True},
            dry_run=False,
        )
        await executor.pause_job(plan2.job_id)
        paused_res = await executor.run_job(plan2.job_id)
        self.assertEqual(paused_res["state"], "paused")

        await executor.resume_job(plan2.job_id)
        await executor.cancel_job(plan2.job_id)
        cancelled_res = await executor.run_job(plan2.job_id)
        self.assertEqual(cancelled_res["state"], "cancelled")

    async def test_executor_failure_injections_1_to_10(self) -> None:
        """All 10 mandatory failure injections from `11 §9`."""
        from backend.services.semantic.orchestrator.executor import OOMRetryError, SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry
        from backend.services.semantic.store.artifact_store import ArtifactStore
        from backend.services.semantic.store.feature_store import FeatureStore, StaleFenceError

        reg = StageRegistry(
            [
                StageSpec(
                    key="test.fi",
                    version="1.0.0",
                    title="Failure Injection Stage",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                )
            ]
        )
        sem = SemanticSettings(enabled=True, profile="cpu", lease_seconds_cpu=30)

        # --- FI #1: Worker kill mid-chunk -> lease recovery + fencing token blocks zombie worker ---
        s_runs: list[str] = []

        @register_stage("test.fi")
        class _StageFI1:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    s_runs.append(u.unit_id)
                    yield UnitResult(unit_id=u.unit_id, payload={"ok": 1}, mode="exact")

        planner = SemanticJobPlanner(
            self.db, minio_svc=self.minio, registry=reg, registered_stages={"test.fi"}, sem_settings=sem
        )
        plan1 = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-1", "u-ex-2"]}]},
            stages_requested=["test.fi"],
        )
        exec1 = SemanticJobExecutor(self.db, minio_svc=self.minio, registry=reg, sem_settings=sem, worker_id="w-dead")
        t0 = datetime.now(timezone.utc)
        chunk_a = await exec1.claim_next_chunk(plan1.job_id, "test.fi", now=t0)
        self.assertIsNotNone(chunk_a)
        self.assertEqual(chunk_a["fencing_token"], 1)

        # Simulate w-dead completing ONLY u-ex-1 then freezing until lease expires
        await exec1.execute_single_unit_in_chunk(plan1.job_id, chunk_a, "u-ex-1")
        recovered = await exec1.recover_stuck_chunks(now=t0 + timedelta(seconds=60))
        self.assertEqual(recovered, 1)

        # Worker B claims & finishes remaining work WITHOUT recomputing u-ex-1!
        exec2 = SemanticJobExecutor(self.db, minio_svc=self.minio, registry=reg, sem_settings=sem, worker_id="w-live")
        res1 = await exec2.run_job(plan1.job_id)
        self.assertEqual(res1["state"], "completed")
        self.assertEqual(s_runs.count("u-ex-1"), 1)
        self.assertEqual(s_runs.count("u-ex-2"), 1)

        # Zombie Worker A attempting commit with stale fencing_token=1 MUST raise StaleFenceError
        fstore = FeatureStore(self.db, ArtifactStore(self.db, self.minio))
        with self.assertRaises(StaleFenceError):
            await fstore.commit_feature(
                unit_type="page",
                subject_id="u-ex-1",
                subject_digest="z" * 64,
                page_uid="u-ex-1",
                manga_id="m-ex",
                chapter_id="c-ex",
                stage_key="test.fi",
                stage_version="1.0.0",
                idempotency_key="zombie-idem",
                result=UnitResult(payload={"zombie": True}, mode="exact"),
                fence_check=lambda: exec1.check_fence_sync(chunk_a["chunk_id"], 1, current_token=2),
            )

        # --- FI #2 & #3: Mid-unit crash + transient MinIO failure -> sibling succeeds, retryable -> retry succeeds ---
        flaky_attempts: dict[str, int] = {}

        @register_stage("test.fi")
        class _StageFI23:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
                for u in units:
                    cnt = flaky_attempts.get(u.unit_id, 0) + 1
                    flaky_attempts[u.unit_id] = cnt
                    if u.unit_id == "u-ex-3" and cnt == 1:
                        yield UnitFailure(
                            unit_id=u.unit_id, code="RUNTIME_CRASH", message="Transient crash", retryable=True
                        )
                    else:
                        yield UnitResult(unit_id=u.unit_id, payload={"ok": cnt}, mode="exact")

        plan23 = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-1", "u-ex-3", "u-ex-4"]}]},
            stages_requested=["test.fi"],
            options={"force": True},
        )
        # Inject transient MinIO error on first read of u-ex-4
        orig_get = self.minio.get_object_stream
        minio_fail_once = {"done": False}

        def _flaky_get(key: str):
            if "4.png" in key and not minio_fail_once["done"]:
                minio_fail_once["done"] = True
                raise ConnectionError("MinIO temporary timeout")
            return orig_get(key)

        with patch.object(self.minio, "get_object_stream", side_effect=_flaky_get):
            r_first = await exec2.run_job(plan23.job_id)
        self.assertEqual(r_first["state"], "partial")
        await exec2.retry_failed_units(plan23.job_id)
        r_retry = await exec2.run_job(plan23.job_id)
        self.assertEqual(r_retry["state"], "completed")

        # --- FI #4: DB failure mid-WAP -> head never points to missing/uncommitted doc ---
        prev_head = await self.db.sf_feature_heads.find_one({"subject_id": "u-ex-3", "stage_key": "test.fi"})
        assert prev_head is not None
        with patch.object(self.db.sf_features, "insert_one", side_effect=ConnectionError("Mongo network blip")):
            with self.assertRaises(ConnectionError):
                await fstore.commit_feature(
                    unit_type="page",
                    subject_id="u-ex-3",
                    subject_digest="f" * 64,
                    page_uid="u-ex-3",
                    manga_id="m-ex",
                    chapter_id="c-ex",
                    stage_key="test.fi",
                    stage_version="1.0.0",
                    idempotency_key="fail-mongo-idem",
                    result=UnitResult(payload={"bad": 1}, mode="exact"),
                )
        after_head = await self.db.sf_feature_heads.find_one({"subject_id": "u-ex-3", "stage_key": "test.fi"})
        assert after_head is not None
        self.assertEqual(after_head["feature_id"], prev_head["feature_id"])

        # --- FI #5 & #6: Redis pub/sub down mid-job + OOM batch halving (8 -> 4 -> 2) ---
        seen_batches: list[int] = []

        @register_stage("test.fi")
        class _StageOOM:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                bsize = int(ctx.get("batch_size", 8))
                seen_batches.append(bsize)
                if bsize > 2:
                    raise OOMRetryError("Simulated CUDA out of memory")
                for u in units:
                    yield UnitResult(unit_id=u.unit_id, payload={"batch": bsize}, mode="exact")

        plan56 = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-1"]}]},
            stages_requested=["test.fi"],
            options={"force": True, "batch_size": 8},
        )
        from backend.services.semantic.orchestrator import events as ev_mod

        with patch.object(ev_mod, "_publish_redis_safe", side_effect=ConnectionError("Redis offline")):
            r56 = await exec2.run_job(plan56.job_id)
        self.assertEqual(r56["state"], "completed")
        self.assertEqual(seen_batches, [8, 4, 2])

        # --- FI #8: Two overlapping jobs -> ledger/reuse prevents duplicate computation ---
        overlap_runs = 0

        @register_stage("test.fi")
        class _StageOverlap:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                nonlocal overlap_runs
                for u in units:
                    overlap_runs += 1
                    yield UnitResult(unit_id=u.unit_id, payload={"v": 99}, mode="exact")

        # Clear heads/features for u-ex-2 so both jobs plan u-ex-2 as `pending` concurrently!
        await self.db.sf_feature_heads.delete_many({"subject_id": "u-ex-2"})
        await self.db.sf_features.delete_many({"page_uid": "u-ex-2"})
        await self.db.sf_stage_runs.delete_many({"unit_id": "u-ex-2"})

        p_job_a = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-2"]}]},
            stages_requested=["test.fi"],
        )
        p_job_b = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-2"]}]},
            stages_requested=["test.fi"],
        )
        await exec2.run_job(p_job_a.job_id)
        await exec2.run_job(p_job_b.job_id)
        self.assertEqual(overlap_runs, 1)  # Computed ONCE across two overlapping jobs!

        # --- FI #9: Disk full (ENOSPC) when writing layer artifact -> explicit DISK_FULL error ---
        @register_stage("test.fi")
        class _StageDisk:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        payload={"layer": True},
                        mode="exact",
                        artifacts=[ArtifactOut(kind="lineart", data=b"123", content_type="image/webp", ext="webp")],
                    )

        plan9 = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-1"]}]},
            stages_requested=["test.fi"],
            options={"force": True},
        )
        with patch.object(self.minio, "put_object_bytes", side_effect=OSError(errno.ENOSPC, "No space left on device")):
            r9 = await exec2.run_job(plan9.job_id)
        self.assertEqual(r9["state"], "failed")
        jp9 = await self.db.sf_job_pages.find_one({"job_id": plan9.job_id, "page_uid": "u-ex-1"})
        assert jp9 is not None
        self.assertEqual(jp9["stages"]["test.fi"]["error_code"], "DISK_FULL")

        # --- FI #7 & #10: Page deleted mid-job + pages_revision bumped / ineligible mid-job ---
        plan710 = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-3", "u-ex-4"]}]},
            stages_requested=["test.fi"],
            options={"force": True},
        )
        # Delete u-ex-3 from chapters.pages AND bump pages_revision to 2 for u-ex-4
        ch_doc = await self.db.chapters.find_one({"_id": "c-ex"})
        assert ch_doc is not None
        kept_pages = [p for p in ch_doc["pages"] if p["page_uid"] != "u-ex-3"]
        await self.db.chapters.update_one(
            {"_id": "c-ex"},
            {"$set": {"pages": kept_pages, "pages_revision": 2}},
        )
        r710 = await exec2.run_job(plan710.job_id)
        self.assertIn(r710["state"], {"completed", "partial"})
        jp_del = await self.db.sf_job_pages.find_one({"job_id": plan710.job_id, "page_uid": "u-ex-3"})
        jp_rev = await self.db.sf_job_pages.find_one({"job_id": plan710.job_id, "page_uid": "u-ex-4"})
        assert jp_del is not None and jp_rev is not None
        self.assertEqual(jp_del["stages"]["test.fi"]["state"], "skipped")
        self.assertEqual(jp_del["stages"]["test.fi"]["skip_reason"], "page_deleted")
        self.assertEqual(jp_rev["stages"]["test.fi"]["state"], "skipped")
        self.assertEqual(jp_rev["stages"]["test.fi"]["skip_reason"], "stale_revision")

    async def test_executor_jobs_api_dry_run_redis_503_and_sse_stream(self) -> None:
        @register_stage("cur.t4_spread")
        class _ReadySpread:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="exact")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    yield UnitResult(unit_id=u.unit_id, payload={"is_spread": False}, mode="exact")

        with (
            patch.object(settings, "semantic_enabled", True),
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1:8000") as client:
                # 1. Dry-run returns plan without enqueueing
                r_dry = await client.post(
                    "/api/semantic/jobs?dry_run=true",
                    json={
                        "selection_spec": {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-ex"]}]},
                        "stages": ["cur.t4_spread"],
                    },
                )
                self.assertEqual(r_dry.status_code, 200)
                self.assertTrue(r_dry.json()["dry_run"])

                # 2. Redis offline when creating live job -> 503 REDIS_UNAVAILABLE, while GET /jobs works!
                with patch("backend.routers.semantic.enqueue_semantic_task", return_value=None):
                    r_503 = await client.post(
                        "/api/semantic/jobs",
                        json={
                            "selection_spec": {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-ex"]}]},
                            "stages": ["cur.t4_spread"],
                        },
                    )
                self.assertEqual(r_503.status_code, 503)
                self.assertEqual(r_503.json()["detail"]["code"], "REDIS_UNAVAILABLE")

                # 3. Live job with mocked enqueue -> 201/200, GET /jobs/{id}, SSE replay
                with patch("backend.routers.semantic.enqueue_semantic_task", return_value="arq-123"):
                    r_ok = await client.post(
                        "/api/semantic/jobs",
                        json={
                            "name": "API Spread Job",
                            "selection_spec": {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-ex"]}]},
                            "stages": ["cur.t4_spread"],
                        },
                    )
                self.assertEqual(r_ok.status_code, 200)
                jid = r_ok.json()["job_id"]

                r_get = await client.get(f"/api/semantic/jobs/{jid}")
                self.assertEqual(r_get.status_code, 200)
                self.assertEqual(r_get.json()["job_id"], jid)

                r_sse = await client.get(f"/api/semantic/jobs/{jid}/events?once=true")
                self.assertEqual(r_sse.status_code, 200)
                self.assertIn("data:", r_sse.text)

    async def test_executor_dispatches_sequence_stages_per_chapter_and_records_model_provenance(self) -> None:
        from backend.services.semantic.export.record_assembler import PageRecordAndExportService
        from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
        from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
        from backend.services.semantic.registry.stage_registry import StageRegistry

        await self.db.sf_model_registry.insert_one(
            {
                "model_key": "fake_encoder",
                "weights_sha256": "f" * 64,
                "license_class": "permissive",
                "status": "verified",
            }
        )
        reg = StageRegistry(
            [
                StageSpec(
                    key="test.bun",
                    version="1.0.0",
                    title="Mock Bundle",
                    scope="page",
                    phase=2,
                    runtime="inline",
                    min_profile="cpu",
                    model_keys=("fake_encoder",),
                ),
                StageSpec(
                    key="seq.test_chap",
                    version="1.0.0",
                    title="Mock Sequence",
                    scope="sequence",
                    phase=5,
                    runtime="inline",
                    min_profile="cpu",
                    requires=("test.bun",),
                ),
            ]
        )

        seq_calls: list[list[str]] = []

        @register_stage("test.bun")
        class _MockBun:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="model")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={"entities": [{"entity_id": f"e_{u.page_uid}", "kind": "face"}]},
                    )

        @register_stage("seq.test_chap")
        class _MockSeq:
            async def readiness(self, ctx: Any) -> Readiness:
                return Readiness(status="ready", mode="graph")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                for u in units:
                    sp = [str(p["page_uid"]) for p in (u.context.get("sequence_pages") or [])]
                    seq_calls.append(sp)
                    yield UnitResult(unit_id=u.unit_id, mode="graph", payload={"page_uids": sp, "count": len(sp)})

        sem = SemanticSettings(enabled=True, profile="cpu")
        planner = SemanticJobPlanner(
            self.db,
            minio_svc=self.minio,
            registry=reg,
            registered_stages={"test.bun", "seq.test_chap"},
            sem_settings=sem,
        )
        plan = await planner.plan_job(
            selection_spec={"version": 1, "includes": [{"type": "page_uids", "ids": ["u-ex-1", "u-ex-2"]}]},
            stages_requested=["seq.test_chap"],
            dry_run=False,
        )
        self.assertTrue(plan.ok)

        executor = SemanticJobExecutor(self.db, minio_svc=self.minio, registry=reg, sem_settings=sem)
        out = await executor.run_job(plan.job_id)
        self.assertEqual(out["state"], "completed")

        # Must run ONCE for the chapter spanning all 4 eligible pages expanded by default context_window=2
        self.assertEqual(len(seq_calls), 1)
        self.assertEqual(set(seq_calls[0]), {"u-ex-1", "u-ex-2", "u-ex-3", "u-ex-4"})

        seq_head = await self.db.sf_feature_heads.find_one(
            {"subject_type": "sequence", "subject_id": "c-ex", "stage_key": "seq.test_chap"}
        )
        self.assertIsNotNone(seq_head)

        # Page record assembly must include the chapter-level sequence head (non-stale!) AND model provenance
        rec_svc = PageRecordAndExportService(db=self.db, minio_svc=self.minio, registry=reg, sem_settings=sem)
        rec = await rec_svc.assemble_page_record("u-ex-1")
        self.assertIn("seq.test_chap", rec["features"])
        self.assertEqual(rec["features"]["seq.test_chap"]["payload"]["count"], 4)
        self.assertFalse(rec["features"]["seq.test_chap"]["is_stale"])
        model_keys = [m["model_key"] for m in rec["provenance"]["models"]]
        self.assertIn("fake_encoder", model_keys)
