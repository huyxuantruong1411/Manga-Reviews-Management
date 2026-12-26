"""Stage-major chunk-lease executor with CAS fencing, WAP+QA commit, retry/DLQ, and control API (`08 §3`, SF-201)."""

from __future__ import annotations

import errno
import logging
import os
import statistics
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.orchestrator.events import SemanticEventBroker, get_event_broker
from backend.services.semantic.orchestrator.gpu_lock import GpuBusyError
from backend.services.semantic.orchestrator.liveness import annotate_job_stall
from backend.services.semantic.qa.contract import build_provenance_facet, validate_quality_contract
from backend.services.semantic.qa.escalation import run_qa_escalation
from backend.services.semantic.qa.gate import evaluate_qa_gate
from backend.services.semantic.qa.hitl_service import HitlService
from backend.services.semantic.registry.model_registry import load_model_records
from backend.services.semantic.registry.stage_registry import StageRegistry, get_stage_registry
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    UnitFailure,
    UnitResult,
    get_stage_runner,
)
from backend.services.semantic.store.artifact_store import ArtifactStore, get_collection
from backend.services.semantic.store.feature_store import FeatureStore, StagedInFlightError, StaleFenceError
from backend.services.semantic.store.idempotency import compute_config_hash, compute_idempotency_key
from backend.services.semantic.store.lance_store import LanceVectorStore
from backend.services.semantic.store.vector_store import VectorStore

logger = logging.getLogger("semantic_executor")

MAX_UNIT_ATTEMPTS = 5
MAX_BATCH_HALVINGS = 3


class OOMRetryError(RuntimeError):
    """Raised by runtime/stage when GPU/CPU memory is exhausted so executor halves batch size."""

    def __init__(self, message: str = "", *, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.details = details


class JobNotFoundError(LookupError):
    """Raised when `job_id` does not exist in `sf_jobs`."""


class JobStateError(ValueError):
    """Raised when a control transition is invalid for the current job state."""


class SemanticJobExecutor:
    """Executes planned `sf_jobs` in stage-major topological order with chunk CAS leases (`08 §3`)."""

    def __init__(
        self,
        db: Any,
        *,
        minio_svc: Any | None = None,
        registry: StageRegistry | None = None,
        sem_settings: SemanticSettings | None = None,
        event_broker: SemanticEventBroker | None = None,
        worker_id: str | None = None,
        vector_store: VectorStore | None = None,
        vlm_backend: Any | None = None,
        redis_client: Any | None = None,
    ) -> None:
        self.db = db
        self.minio = minio_svc
        self.reg = registry or get_stage_registry()
        self.sem = sem_settings or get_semantic_settings()
        self.events = event_broker or get_event_broker()
        self.worker_id = worker_id or f"worker-{uuid4().hex[:8]}"
        self.vlm_backend = vlm_backend
        self.redis_client = redis_client

        self.artifact_store = ArtifactStore(db=self.db, minio_svc=self.minio)
        self.vector_store = vector_store or LanceVectorStore(base_dir=self.sem.resolved_lance_dir)
        self.feature_store = FeatureStore(
            db=self.db,
            artifact_store=self.artifact_store,
            vector_store=self.vector_store,
        )

    def _lease_duration_for_stage(self, stage_key: str) -> timedelta:
        if self.reg.has(stage_key) and self.reg.get(stage_key).min_profile != "cpu":
            return timedelta(seconds=self.sem.lease_seconds_gpu)
        return timedelta(seconds=self.sem.lease_seconds_cpu)

    @staticmethod
    def check_fence_sync(chunk_id: str, expected_token: int, *, current_token: int) -> bool:
        _ = chunk_id
        return expected_token == current_token

    async def claim_next_chunk(
        self,
        job_id: str,
        stage_key: str,
        *,
        now: datetime | None = None,
    ) -> dict[str, Any] | None:
        """Atomically claim one `queued` (or lease-expired `running`) chunk with monotonic `fencing_token`."""
        chunks_col = get_collection(self.db, "sf_job_chunks")
        if chunks_col is None:
            return None
        ts = now or datetime.now(timezone.utc)
        lease_until = ts + self._lease_duration_for_stage(stage_key)

        claimed = await chunks_col.find_one_and_update(
            {
                "job_id": job_id,
                "stage_key": stage_key,
                "$or": [
                    {"state": "queued"},
                    {"state": "running", "lease_until": {"$lt": ts}},
                ],
            },
            {
                "$set": {
                    "state": "running",
                    "worker_id": self.worker_id,
                    "lease_until": lease_until,
                    "started_at": ts,
                },
                "$inc": {"attempt": 1, "fencing_token": 1},
            },
            return_document=ReturnDocument.AFTER,
        )
        if claimed is not None:
            await self.events.emit(
                job_id,
                "chunk_claimed",
                stage_key=stage_key,
                chunk_id=claimed["chunk_id"],
                fencing_token=claimed["fencing_token"],
            )
        return claimed

    async def renew_chunk_lease(
        self,
        job_id: str,
        chunk_id: str,
        fencing_token: int,
        *,
        stage_key: str,
        now: datetime | None = None,
    ) -> bool:
        chunks_col = get_collection(self.db, "sf_job_chunks")
        if chunks_col is None:
            return False
        ts = now or datetime.now(timezone.utc)
        lease_until = ts + self._lease_duration_for_stage(stage_key)
        updated = await chunks_col.find_one_and_update(
            {
                "job_id": job_id,
                "chunk_id": chunk_id,
                "state": "running",
                "fencing_token": fencing_token,
            },
            {"$set": {"lease_until": lease_until}},
            return_document=ReturnDocument.AFTER,
        )
        return updated is not None

    async def _still_owns_chunk(self, job_id: str, chunk_id: str, fencing_token: int) -> bool:
        chunks_col = get_collection(self.db, "sf_job_chunks")
        if chunks_col is None:
            return False
        doc = await chunks_col.find_one({"job_id": job_id, "chunk_id": chunk_id})
        if doc is None:
            return False
        return doc.get("state") == "running" and int(doc.get("fencing_token", -1)) == fencing_token

    async def recover_stuck_chunks(self, *, now: datetime | None = None) -> int:
        """Worker `on_startup` recovery (`08 §3.6`): reset expired `running` chunks to `queued` & clean staged TTL."""
        chunks_col = get_collection(self.db, "sf_job_chunks")
        ts = now or datetime.now(timezone.utc)
        recovered = 0
        if chunks_col is not None:
            res = await chunks_col.update_many(
                {"state": "running", "lease_until": {"$lt": ts}},
                {"$set": {"state": "queued", "worker_id": None, "lease_until": None}},
            )
            recovered = int(getattr(res, "modified_count", 0))
        await self.feature_store.gc_staged_and_versions(staged_ttl_min=self.sem.staged_ttl_min, dry_run=False)
        return recovered

    async def _reverify_page_eligibility(
        self,
        jp_doc: dict[str, Any],
        *,
        include_review: bool,
    ) -> tuple[bool, str | None]:
        """Defense-in-depth worker eligibility, deletion & revision re-check (`08 §3.3`)."""
        uid = str(jp_doc["page_uid"])
        cid = str(jp_doc.get("chapter_id", ""))
        expected_rev = int(jp_doc.get("expected_pages_revision", 1) or 1)
        expected_sha = str(jp_doc.get("expected_sha256", ""))

        chapters_col = get_collection(self.db, "chapters")
        if chapters_col is not None and cid:
            q_filter = {"_id": {"$in": [ObjectId(cid), cid]}} if ObjectId.is_valid(cid) else {"_id": cid}
            ch = await chapters_col.find_one(q_filter)
            if ch is None:
                return False, "page_deleted"
            found_page = None
            for p in ch.get("pages") or []:
                if isinstance(p, dict):
                    p_uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number')}")
                    if p_uid == uid:
                        found_page = p
                        break
            if found_page is None:
                return False, "page_deleted"
            actual_rev = int(ch.get("pages_revision", 1) or 1)
            if actual_rev != expected_rev:
                return False, "stale_revision"
            if found_page.get("sha256") and expected_sha and str(found_page["sha256"]) != expected_sha:
                return False, "stale_revision"

        curation_col = get_collection(self.db, "sf_page_curation")
        if curation_col is not None:
            cdoc = await curation_col.find_one({"page_uid": uid})
            if cdoc is None:
                return False, "ineligible"
            if expected_sha and cdoc.get("content_sha256") and str(cdoc["content_sha256"]) != expected_sha:
                return False, "stale_revision"
            eff_el = bool(cdoc.get("effective_eligible", False))
            eff_st = str(cdoc.get("effective_status", "PENDING"))
            if not (eff_el or (include_review and eff_st == "REVIEW")):
                return False, "ineligible"

        return True, None

    async def _load_upstream_for_page(
        self,
        page_uid: str,
        required_stages: list[str],
        *,
        allow_held_for: set[str] | None = None,
    ) -> tuple[dict[str, str], dict[str, dict[str, Any]], list[str]]:
        """Load current upstream `(idempotency_key, payload)` from `sf_feature_heads` -> `sf_features`."""
        idem_map: dict[str, str] = {}
        payload_map: dict[str, dict[str, Any]] = {}
        missing: list[str] = []
        if not required_stages:
            return idem_map, payload_map, missing

        heads_col = get_collection(self.db, "sf_feature_heads")
        features_col = get_collection(self.db, "sf_features")
        held_allowed = allow_held_for or set()
        for dep in required_stages:
            h = (
                await heads_col.find_one({"subject_type": "page", "subject_id": page_uid, "stage_key": dep})
                if heads_col is not None
                else None
            )
            fdoc = None
            if h is not None and h.get("feature_id") is not None and features_col is not None:
                cand = await features_col.find_one({"_id": h["feature_id"]})
                if cand is not None and cand.get("publish_state") == "published":
                    fdoc = cand
            if fdoc is None and dep in held_allowed and features_col is not None:
                held_docs = (
                    await features_col.find(
                        {"page_uid": page_uid, "stage_key": dep, "publish_state": {"$in": ["held", "published"]}}
                    )
                    .sort("produced_at", -1)
                    .to_list(1)
                )
                fdoc = held_docs[0] if held_docs else None
            if fdoc is None:
                missing.append(dep)
                continue
            idem_map[dep] = str(fdoc["idempotency_key"])
            dep_payload = dict(fdoc.get("payload") or {})
            if dep in held_allowed:
                dep_payload["_feature_id"] = str(fdoc["_id"])
                dep_payload["_publish_state"] = str(fdoc.get("publish_state") or "")
            if fdoc.get("vector_refs"):
                dep_payload["_vector_refs"] = list(fdoc.get("vector_refs") or [])
            if fdoc.get("artifact_refs"):
                dep_payload["_artifact_refs"] = list(fdoc.get("artifact_refs") or [])
            payload_map[dep] = dep_payload

        return idem_map, payload_map, missing

    async def _mark_job_page_stage(
        self,
        job_id: str,
        page_uid: str,
        stage_key: str,
        fields: dict[str, Any],
    ) -> None:
        jp_col = get_collection(self.db, "sf_job_pages")
        if jp_col is None:
            return
        doc = await jp_col.find_one({"job_id": job_id, "page_uid": page_uid})
        if doc is None:
            return
        stages_map = dict(doc.get("stages") or {})
        entry = dict(stages_map.get(stage_key) or {})
        entry.update(fields)
        stages_map[stage_key] = entry
        await jp_col.update_one(
            {"_id": doc["_id"]},
            {"$set": {"stages": stages_map, "updated_at": datetime.now(timezone.utc)}},
        )

    async def execute_single_unit_in_chunk(
        self,
        job_id: str,
        chunk_doc: dict[str, Any],
        page_uid: str,
        *,
        include_review: bool = False,
        force: bool = False,
        stage_cfg: dict[str, Any] | None = None,
        batch_size: int = 8,
    ) -> str:
        """Execute a single `(page_uid, stage_key)` inside an owned chunk; returns resulting unit state."""
        stage_key = str(chunk_doc["stage_key"])
        fencing_token = int(chunk_doc["fencing_token"])
        chunk_id = str(chunk_doc["chunk_id"])
        spec = self.reg.get(stage_key)

        if not await self._still_owns_chunk(job_id, chunk_id, fencing_token):
            raise StaleFenceError(f"Lost lease on chunk {chunk_id} before starting {page_uid}")

        jp_col = get_collection(self.db, "sf_job_pages")
        jp_doc = await jp_col.find_one({"job_id": job_id, "page_uid": page_uid}) if jp_col is not None else None
        if jp_doc is None:
            return "skipped"

        ok_el, skip_reason = await self._reverify_page_eligibility(jp_doc, include_review=include_review)
        if not ok_el:
            await self._mark_job_page_stage(
                job_id,
                page_uid,
                stage_key,
                {"state": "skipped", "skip_reason": skip_reason},
            )
            return "skipped"

        allow_held = {"vlm.page"} if stage_key in {"qa.vlm_consistency", "qa.grounding"} else None
        up_idems, up_payloads, missing_deps = await self._load_upstream_for_page(
            page_uid,
            spec.requires,
            allow_held_for=allow_held,
        )
        if missing_deps:
            await self._mark_job_page_stage(
                job_id,
                page_uid,
                stage_key,
                {"state": "skipped", "skip_reason": f"blocked_missing_input:{','.join(missing_deps)}"},
            )
            return "skipped"

        if spec.uses:
            soft_idems, soft_payloads, _ = await self._load_upstream_for_page(
                page_uid,
                spec.uses,
                allow_held_for=allow_held,
            )
            for sk, sidem in soft_idems.items():
                up_idems.setdefault(sk, sidem)
            for sk, spayload in soft_payloads.items():
                up_payloads.setdefault(sk, spayload)

        # Hydrate transitive published payloads (e.g., txt.ocr / bun.assemble) without changing `up_idems`
        try:
            trans_deps = [
                d for d in self.reg.dependency_closure([stage_key]) if d != stage_key and d not in up_payloads
            ]
        except KeyError:
            trans_deps = []
        if trans_deps:
            _, trans_payloads, _ = await self._load_upstream_for_page(
                page_uid,
                trans_deps,
                allow_held_for=allow_held,
            )
            for dk, dpayload in trans_payloads.items():
                up_payloads.setdefault(dk, dpayload)

        model_records = await load_model_records(self.db)
        weights_list = sorted(
            str(model_records.get(mk, {}).get("weights_sha256", ""))
            for mk in spec.model_keys
            if model_records.get(mk, {}).get("weights_sha256")
        )
        ctx_vals: dict[str, Any] = {
            "reading_direction": jp_doc.get("reading_direction", "rtl"),
        }
        for ck in spec.context_keys:
            if ck in jp_doc:
                ctx_vals[ck] = jp_doc[ck]
        cfg_hash = compute_config_hash(stage_cfg or {}, ctx_vals)
        sha = str(jp_doc["expected_sha256"])
        idem_key = compute_idempotency_key(
            subject_digest=sha,
            stage_key=stage_key,
            stage_version=spec.version,
            weights_sha256=weights_list,
            config_hash=cfg_hash,
            upstream_keys=up_idems,
        )

        # Ledger & cross-job deduplication (`08 §3.2`)
        runs_col = get_collection(self.db, "sf_stage_runs")
        now = datetime.now(timezone.utc)
        if not force:
            existing_feat = await self.feature_store.find_reusable_feature(
                subject_digest=sha,
                stage_key=stage_key,
                idempotency_key=idem_key,
            )
            if existing_feat is not None:
                await self.feature_store._cas_flip_head(
                    subject_type="page",
                    subject_id=page_uid,
                    stage_key=stage_key,
                    feature_id=existing_feat["_id"],
                    idempotency_key=idem_key,
                    now=now,
                )
                await self._mark_job_page_stage(
                    job_id,
                    page_uid,
                    stage_key,
                    {"state": "reused", "feature_id": existing_feat["_id"], "idempotency_key": idem_key},
                )
                return "reused"

        ledger_doc = (
            await runs_col.find_one({"unit_id": page_uid, "stage_key": stage_key, "idempotency_key": idem_key})
            if runs_col is not None
            else None
        )
        if ledger_doc is not None and not force:
            ledger_state = str(ledger_doc.get("state") or ledger_doc.get("status") or "")
            if ledger_state == "SUCCEEDED":
                existing_feat = await self.feature_store.find_reusable_feature(
                    subject_digest=sha,
                    stage_key=stage_key,
                    idempotency_key=idem_key,
                )
                if existing_feat is not None:
                    await self.feature_store._cas_flip_head(
                        subject_type="page",
                        subject_id=page_uid,
                        stage_key=stage_key,
                        feature_id=existing_feat["_id"],
                        idempotency_key=idem_key,
                        now=now,
                    )
                    await self._mark_job_page_stage(
                        job_id,
                        page_uid,
                        stage_key,
                        {"state": "reused", "feature_id": existing_feat["_id"], "idempotency_key": idem_key},
                    )
                    return "reused"
            if ledger_state == "QUARANTINED_DLQ":
                await self._mark_job_page_stage(
                    job_id,
                    page_uid,
                    stage_key,
                    {"state": "failed", "error_code": "QUARANTINED_DLQ"},
                )
                return "failed"

        prev_attempts = int((ledger_doc or {}).get("attempt", 0))
        curr_attempt = prev_attempts + 1
        if runs_col is not None:
            lease_until = now + self._lease_duration_for_stage(stage_key)
            in_flight_set = {
                "job_id": job_id,
                "state": "IN_FLIGHT",
                "attempt": curr_attempt,
                "worker_id": self.worker_id,
                "fencing_token": fencing_token,
                "lease_until": lease_until,
                "heartbeat_ts": now,
                "error": None,
                "timings": {},
                "feature_id": None,
                "updated_at": now,
            }
            if ledger_doc is None:
                await runs_col.insert_one(
                    {
                        "unit_id": page_uid,
                        "stage_key": stage_key,
                        "idempotency_key": idem_key,
                        **in_flight_set,
                    }
                )
            else:
                await runs_col.update_one(
                    {"_id": ledger_doc["_id"]},
                    {
                        "$set": in_flight_set,
                        "$unset": {"status": ""},
                    },
                )

        # Load raw page bytes if available in MinIO
        img_bytes: bytes | None = None
        obj_key = str(jp_doc.get("object_key") or "")
        if self.minio is not None and obj_key:
            try:
                img_bytes, _ = self.minio.get_object_stream(obj_key)
            except Exception as exc:
                return await self._record_unit_failure(
                    job_id=job_id,
                    page_uid=page_uid,
                    stage_key=stage_key,
                    idem_key=idem_key,
                    attempt=curr_attempt,
                    code="MINIO_READ_ERROR",
                    message=str(exc),
                    retryable=True,
                )

        runner = get_stage_runner(stage_key)
        if runner is None:
            return await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code="STAGE_NOT_IMPLEMENTED",
                message=f"Stage {stage_key} has no registered runner",
                retryable=False,
            )

        unit = ExecutionUnit(
            unit_id=page_uid,
            page_uid=page_uid,
            manga_id=str(jp_doc["manga_id"]),
            chapter_id=str(jp_doc["chapter_id"]),
            content_sha256=sha,
            image_bytes=img_bytes,
            inputs=up_payloads,
            context=ctx_vals,
            idempotency_key=idem_key,
        )

        # OOM batch halving loop (`08 §3.5`, FI #6)
        eff_batch = max(1, batch_size)
        halvings = 0
        t_start = time.perf_counter()
        stage_item: UnitResult | UnitFailure | None = None

        jobs_col = get_collection(self.db, "sf_jobs")
        job_doc = (
            await jobs_col.find_one({"_id": ObjectId(job_id)})
            if jobs_col is not None and ObjectId.is_valid(job_id)
            else None
        )
        job_options = dict((job_doc or {}).get("options") or {})
        pages_count = int(((job_doc or {}).get("totals") or {}).get("pages_selected") or 1)

        while True:
            ctx = {
                "db": self.db,
                "minio": self.minio,
                "vector_store": self.vector_store,
                "feature_store": self.feature_store,
                "vlm_backend": self.vlm_backend,
                "job_options": job_options,
                "pages_count": pages_count,
                "config": stage_cfg or {},
                "batch_size": eff_batch,
                "job_id": job_id,
                "worker_id": self.worker_id,
                "redis_client": self.redis_client,
                "sem_settings": self.sem,
            }
            try:
                async for yielded in runner.run([unit], ctx):
                    stage_item = yielded
                    break
                break
            except GpuBusyError as exc:
                return await self._record_unit_failure(
                    job_id=job_id,
                    page_uid=page_uid,
                    stage_key=stage_key,
                    idem_key=idem_key,
                    attempt=curr_attempt,
                    code="GPU_BUSY",
                    message=str(exc),
                    retryable=True,
                )
            except OOMRetryError as exc:
                if halvings < MAX_BATCH_HALVINGS and eff_batch > 1:
                    eff_batch = max(1, eff_batch // 2)
                    halvings += 1
                    await self.events.emit(
                        job_id,
                        "warning",
                        stage_key=stage_key,
                        page_uid=page_uid,
                        message=f"OOM detected; halved batch_size to {eff_batch}",
                    )
                    continue
                return await self._record_unit_failure(
                    job_id=job_id,
                    page_uid=page_uid,
                    stage_key=stage_key,
                    idem_key=idem_key,
                    attempt=curr_attempt,
                    code="CUDA_OOM",
                    message=str(exc),
                    retryable=True,
                    details=getattr(exc, "details", None),
                )
            except OSError as exc:
                if exc.errno == errno.ENOSPC:
                    return await self._record_unit_failure(
                        job_id=job_id,
                        page_uid=page_uid,
                        stage_key=stage_key,
                        idem_key=idem_key,
                        attempt=curr_attempt,
                        code="DISK_FULL",
                        message=str(exc),
                        retryable=False,
                    )
                return await self._record_unit_failure(
                    job_id=job_id,
                    page_uid=page_uid,
                    stage_key=stage_key,
                    idem_key=idem_key,
                    attempt=curr_attempt,
                    code="IO_ERROR",
                    message=str(exc),
                    retryable=True,
                )
            except Exception as exc:
                err_code = (
                    "RUNTIME_CRASH"
                    if (
                        getattr(exc, "error_code", None) == "RUNTIME_CRASH"
                        or type(exc).__name__ == "RuntimeProtocolError"
                    )
                    else "STAGE_EXCEPTION"
                )
                return await self._record_unit_failure(
                    job_id=job_id,
                    page_uid=page_uid,
                    stage_key=stage_key,
                    idem_key=idem_key,
                    attempt=curr_attempt,
                    code=err_code,
                    message=str(exc),
                    retryable=True,
                    details=getattr(exc, "details", None),
                )

        if stage_item is None:
            return await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code="EMPTY_STAGE_OUTPUT",
                message="Stage yielded no result",
                retryable=False,
            )

        if isinstance(stage_item, UnitFailure):
            return await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code=stage_item.code,
                message=stage_item.message,
                retryable=stage_item.retryable,
                details=getattr(stage_item, "details", None),
            )

        elapsed_ms = round((time.perf_counter() - t_start) * 1000.0, 3)
        if "total_ms" not in stage_item.timings:
            stage_item.timings["total_ms"] = elapsed_ms

        # QA Gate routing (`07D §6.1`) + T1A/T1B escalation (`AF-05`)
        q_dict = dict(stage_item.quality or {})
        ext_allowed = bool(self.sem.vlm_allow_external_upload and job_options.get("external_upload_confirmed", False))
        gate_decision = evaluate_qa_gate(
            stage_key=stage_key,
            raw_conf=float(q_dict.get("raw_conf", 1.0)),
            conf_status=q_dict.get("conf_status", "uncalibrated"),
            calibrated_conf=q_dict.get("calibrated_conf"),
            top1_top2_margin=q_dict.get("top1_top2_margin"),
            u_epistemic=q_dict.get("u_epistemic"),
            hard_contradiction=bool(q_dict.get("hard_contradiction", False)),
            is_vlm_output=stage_key.startswith("vlm."),
            consistency_checked=bool(q_dict.get("consistency_checked", False)),
            external_vlm_allowed=ext_allowed,
            human_verified=bool(q_dict.get("human_verified", False)),
        )
        if gate_decision.tier in {"T1A", "T1B"}:
            stage_item, gate_decision, _ = await run_qa_escalation(
                stage_key=stage_key,
                result=stage_item,
                decision=gate_decision,
                unit=unit,
                sem_settings=self.sem,
                job_options=job_options,
            )
        stage_item.quality["qa_gate_tier"] = gate_decision.tier
        if "conf_status" not in stage_item.quality:
            stage_item.quality["conf_status"] = "uncalibrated"

        prov = build_provenance_facet(
            subject_digest=sha,
            stage_key=stage_key,
            stage_version=spec.version,
            config_hash=cfg_hash,
            weights_sha256=weights_list,
        )

        def _combined_validator(res: UnitResult):
            issues = list(validate_quality_contract(res.payload))
            validate_fn = getattr(runner, "validate", None)
            if callable(validate_fn):
                extra = validate_fn(res)
                if isinstance(extra, list):
                    issues.extend(extra)
            return issues

        vector_table = f"sf_vec__{stage_key.replace('.', '_')}__v1" if stage_item.vectors else None
        used_models: list[dict[str, Any]] = []
        seen_mkeys: set[str] = set()
        candidate_mkeys: list[str] = list(spec.model_keys)
        payload_model = stage_item.payload.get("model") if isinstance(stage_item.payload, dict) else None
        payload_mkey = payload_model.get("model_key") if isinstance(payload_model, dict) else None
        if isinstance(payload_mkey, str) and payload_mkey.strip():
            candidate_mkeys.append(payload_mkey.strip())
        for mk in candidate_mkeys:
            if mk in seen_mkeys:
                continue
            mrec = model_records.get(mk)
            if isinstance(mrec, dict):
                seen_mkeys.add(mk)
                used_models.append(
                    {
                        "model_key": mk,
                        "weights_sha256": str(mrec.get("weights_sha256") or ""),
                        "license_class": str(mrec.get("license_class") or "permissive"),
                    }
                )
        try:
            saved_doc = await self.feature_store.commit_feature(
                unit_type="page",
                subject_id=page_uid,
                subject_digest=sha,
                page_uid=page_uid,
                manga_id=str(jp_doc["manga_id"]),
                chapter_id=str(jp_doc["chapter_id"]),
                stage_key=stage_key,
                stage_version=spec.version,
                idempotency_key=idem_key,
                result=stage_item,
                config=stage_cfg or {},
                config_hash=cfg_hash,
                upstream=up_idems,
                models=used_models,
                provenance=prov,
                run_meta={
                    "job_id": job_id,
                    "worker_id": self.worker_id,
                    "attempt": curr_attempt,
                    "fencing_token": fencing_token,
                },
                eligibility_source=str(jp_doc.get("eligibility_source", "computed")),
                vector_table=vector_table,
                stage_validator=_combined_validator,
                fence_check=lambda: self._still_owns_chunk(job_id, chunk_id, fencing_token),
                target_publish_state=gate_decision.target_publish_state,
            )
        except StaleFenceError as exc:
            await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code="STALE_FENCE",
                message=str(exc),
                retryable=True,
            )
            raise
        except (DuplicateKeyError, StagedInFlightError) as exc:
            return await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code="STAGED_IN_FLIGHT" if isinstance(exc, StagedInFlightError) else "DUPLICATE_KEY",
                message=str(exc),
                retryable=True,
            )
        except OSError as exc:
            err_code = "DISK_FULL" if exc.errno == errno.ENOSPC else "ARTIFACT_WRITE_ERROR"
            return await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code=err_code,
                message=str(exc),
                retryable=(err_code != "DISK_FULL"),
            )
        except ValueError as exc:
            return await self._record_unit_failure(
                job_id=job_id,
                page_uid=page_uid,
                stage_key=stage_key,
                idem_key=idem_key,
                attempt=curr_attempt,
                code="SCHEMA_INVALID",
                message=str(exc),
                retryable=False,
            )

        if runs_col is not None:
            done_ts = datetime.now(timezone.utc)
            await runs_col.update_one(
                {"unit_id": page_uid, "stage_key": stage_key, "idempotency_key": idem_key},
                {
                    "$set": {
                        "state": "SUCCEEDED",
                        "fencing_token": fencing_token,
                        "heartbeat_ts": done_ts,
                        "feature_id": saved_doc["_id"],
                        "timings": stage_item.timings,
                        "error": None,
                        "updated_at": done_ts,
                    },
                    "$unset": {"status": ""},
                },
            )

        if saved_doc.get("publish_state") == "held":
            hitl_svc = HitlService(db=self.db, feature_store=self.feature_store, sem_settings=self.sem)
            payload_doc = saved_doc.get("payload") or {}
            await hitl_svc.ensure_held_item(
                hold_feature_id=str(saved_doc["_id"]),
                stage_key=stage_key,
                page_uid=page_uid,
                manga_id=str(jp_doc["manga_id"]),
                chapter_id=str(jp_doc["chapter_id"]),
                reasons=list(gate_decision.reasons),
                priority=1 if stage_key.startswith("vlm.") else 2,
                escalation_tier=gate_decision.tier,
                claims=list(payload_doc.get("claims") or []),
                speaker_links=list(payload_doc.get("speaker_links") or []),
                contradictions=list(payload_doc.get("contradictions") or []),
                max_open=self.sem.hitl_max_open,
            )

        final_unit_state = "held" if gate_decision.target_publish_state == "held" else "done"
        await self._mark_job_page_stage(
            job_id,
            page_uid,
            stage_key,
            {
                "state": final_unit_state,
                "feature_id": saved_doc["_id"],
                "idempotency_key": idem_key,
            },
        )
        await self.events.emit(
            job_id,
            "unit_held" if final_unit_state == "held" else "unit_done",
            stage_key=stage_key,
            page_uid=page_uid,
        )
        return final_unit_state

    async def _record_unit_failure(
        self,
        *,
        job_id: str,
        page_uid: str,
        stage_key: str,
        idem_key: str,
        attempt: int,
        code: str,
        message: str,
        retryable: bool,
        details: dict[str, Any] | None = None,
    ) -> str:
        runs_col = get_collection(self.db, "sf_stage_runs")
        now = datetime.now(timezone.utc)
        if not retryable or attempt >= MAX_UNIT_ATTEMPTS:
            ledger_status = "QUARANTINED_DLQ" if retryable else "FAILED"
            next_retry_at = None
        else:
            ledger_status = "RETRYABLE_FAILED"
            backoff_s = min((2**attempt) * 5, 300)
            next_retry_at = now + timedelta(seconds=backoff_s)

        err_doc: dict[str, Any] = {"code": code, "message": message, "retryable": retryable}
        if details:
            err_doc["details"] = details

        if runs_col is not None:
            await runs_col.update_one(
                {"unit_id": page_uid, "stage_key": stage_key, "idempotency_key": idem_key},
                {
                    "$set": {
                        "state": ledger_status,
                        "heartbeat_ts": now,
                        "feature_id": None,
                        "error": err_doc,
                        "next_retry_at": next_retry_at,
                        "updated_at": now,
                    },
                    "$unset": {"status": ""},
                },
            )

        jp_entry: dict[str, Any] = {
            "state": "failed",
            "error_code": code,
            "error_message": message,
            "retryable": retryable and attempt < MAX_UNIT_ATTEMPTS,
        }
        if details:
            jp_entry["error_details"] = details
        await self._mark_job_page_stage(job_id, page_uid, stage_key, jp_entry)

        ev_extra: dict[str, Any] = {"details": details} if details else {}
        await self.events.emit(
            job_id,
            "unit_failed",
            stage_key=stage_key,
            page_uid=page_uid,
            code=code,
            message=message,
            **ev_extra,
        )
        return "failed"

    async def _recompute_job_progress(self, job_id: str) -> dict[str, int]:
        jp_col = get_collection(self.db, "sf_job_pages")
        chunks_col = get_collection(self.db, "sf_job_chunks")
        counts = {"done": 0, "reused": 0, "failed": 0, "skipped": 0, "held": 0, "pending": 0}
        if jp_col is not None:
            async for doc in jp_col.find({"job_id": job_id}):
                for st_entry in (doc.get("stages") or {}).values():
                    st = str(st_entry.get("state", "pending"))
                    if st in counts:
                        counts[st] += 1
        chunks_done = 0
        chunks_total = 0
        if chunks_col is not None:
            chunks_total = await chunks_col.count_documents({"job_id": job_id})
            chunks_done = await chunks_col.count_documents({"job_id": job_id, "state": "done"})
        counts["chunks_done"] = int(chunks_done)
        counts["chunks_total"] = int(chunks_total)

        jobs_col = get_collection(self.db, "sf_jobs")
        if jobs_col is not None:
            await jobs_col.update_one({"job_id": job_id}, {"$set": {"progress": counts}})
        return counts

    async def run_job(self, job_id: str) -> dict[str, Any]:
        """Main worker loop executing all planned stages & chunks for `job_id` (`08 §3`)."""
        jobs_col = get_collection(self.db, "sf_jobs")
        chunks_col = get_collection(self.db, "sf_job_chunks")
        if jobs_col is None:
            raise JobNotFoundError(job_id)

        job_doc = await jobs_col.find_one({"job_id": job_id})
        if job_doc is None:
            raise JobNotFoundError(job_id)

        if job_doc.get("cancel_requested") or job_doc.get("state") == "cancelled":
            if chunks_col is not None:
                await chunks_col.update_many(
                    {"job_id": job_id, "state": {"$in": ["queued", "running"]}},
                    {"$set": {"state": "cancelled"}},
                )
            await jobs_col.update_one(
                {"job_id": job_id},
                {"$set": {"state": "cancelled", "finished_at": datetime.now(timezone.utc)}},
            )
            await self.events.emit(job_id, "job_state", state="cancelled")
            return await jobs_col.find_one({"job_id": job_id}) or job_doc

        if job_doc.get("state") == "paused":
            await self.events.emit(job_id, "job_state", state="paused")
            return job_doc

        if job_doc.get("state") in {"completed", "failed_precondition"}:
            return job_doc

        now = datetime.now(timezone.utc)
        await jobs_col.update_one(
            {"job_id": job_id},
            {
                "$set": {
                    "state": "running",
                    "started_at": job_doc.get("started_at") or now,
                    "worker_pid": os.getpid(),
                    "heartbeat_at": now,
                    "error": None,
                }
            },
        )
        await self.events.emit(job_id, "job_state", state="running")

        opts = dict(job_doc.get("options") or {})
        force_opt = opts.get("force", False)
        cfg_overrides: dict[str, dict[str, Any]] = opts.get("config_overrides") or {}
        batch_size = int(opts.get("batch_size", 8) or 8)
        include_review = (job_doc.get("selection_spec") or {}).get("eligibility", {}).get("mode") == "include_review"

        planned_keys = [str(sp["key"]) for sp in (job_doc.get("stages_planned") or [])]

        for sk in planned_keys:
            latest_job = await jobs_col.find_one({"job_id": job_id})
            if latest_job is None:
                break
            if latest_job.get("cancel_requested") or latest_job.get("state") == "cancelled":
                break
            if latest_job.get("state") == "paused":
                break

            await jobs_col.update_one(
                {"job_id": job_id},
                {
                    "$set": {
                        "active_stage": sk,
                        "heartbeat_at": datetime.now(timezone.utc),
                    }
                },
            )
            await self.events.emit(job_id, "stage_started", stage_key=sk)
            is_forced = (force_opt is True) or (isinstance(force_opt, list) and sk in force_opt)
            stage_cfg = dict(cfg_overrides.get(sk) or {})
            is_sequence_stage = self.reg.has(sk) and self.reg.get(sk).scope == "sequence"
            seq_ctx_policy = str(opts.get("context_policy", "window"))
            seq_ctx_window = int(opts.get("context_window", 2) or 2)
            seq_exec: Any | None = None
            all_ch_pages: dict[tuple[str, str], list[str]] = {}
            selected_ch_pages: dict[tuple[str, str], list[str]] = {}
            uid_to_chapter: dict[str, tuple[str, str]] = {}
            chapter_outcomes: dict[tuple[str, str], dict[str, Any]] = {}
            chapter_errors: dict[tuple[str, str], str] = {}
            if is_sequence_stage:
                from backend.services.semantic.orchestrator.sequence_executor import SequenceExecutor

                seq_exec = SequenceExecutor(
                    db=self.db,
                    feature_store=self.feature_store,
                    registry=self.reg,
                    sem_settings=self.sem,
                    vlm_backend=self.vlm_backend,
                    vector_store=self.vector_store,
                )
                jp_col = get_collection(self.db, "sf_job_pages")
                if jp_col is not None:
                    async for jp in jp_col.find({"job_id": job_id}):
                        p_uid = str(jp.get("page_uid") or "")
                        m_id = str(jp.get("manga_id") or "")
                        c_id = str(jp.get("chapter_id") or "")
                        if p_uid and c_id:
                            key = (m_id, c_id)
                            all_ch_pages.setdefault(key, []).append(p_uid)
                            if jp.get("role", "selected") == "selected":
                                selected_ch_pages.setdefault(key, []).append(p_uid)
                            uid_to_chapter[p_uid] = key

            while True:
                latest_job = await jobs_col.find_one({"job_id": job_id})
                if latest_job and (
                    latest_job.get("cancel_requested") or latest_job.get("state") in {"cancelled", "paused"}
                ):
                    break

                chunk = await self.claim_next_chunk(job_id, sk)
                if chunk is None:
                    break

                chunk_failed = False
                if is_sequence_stage:
                    chunk_uids = [str(u) for u in (chunk.get("page_uids") or [])]
                    chunk_chapters: list[tuple[str, str]] = []
                    for uid in chunk_uids:
                        ch_key = uid_to_chapter.get(uid)
                        if ch_key is not None and ch_key not in chunk_chapters:
                            chunk_chapters.append(ch_key)
                    for ch_key in chunk_chapters:
                        check_job = await jobs_col.find_one({"job_id": job_id})
                        if check_job and (
                            check_job.get("cancel_requested") or check_job.get("state") in {"cancelled", "paused"}
                        ):
                            break
                        if ch_key in chapter_outcomes or ch_key in chapter_errors:
                            continue
                        manga_id, chapter_id = ch_key
                        await jobs_col.update_one(
                            {"job_id": job_id},
                            {
                                "$set": {
                                    "active_stage": sk,
                                    "active_page_uid": f"chapter:{chapter_id}",
                                    "heartbeat_at": datetime.now(timezone.utc),
                                }
                            },
                        )
                        await self.renew_chunk_lease(
                            job_id,
                            chunk["chunk_id"],
                            int(chunk["fencing_token"]),
                            stage_key=sk,
                        )
                        try:
                            assert seq_exec is not None
                            seq_res = await seq_exec.run_sequence_stage(
                                stage_key=sk,
                                manga_id=manga_id,
                                chapter_id=chapter_id,
                                selected_page_uids=selected_ch_pages.get(ch_key) or all_ch_pages.get(ch_key) or [],
                                context_policy=seq_ctx_policy,
                                context_window=seq_ctx_window,
                                include_review=include_review,
                                config=stage_cfg,
                                job_id=job_id,
                                force=is_forced,
                            )
                            chapter_outcomes[ch_key] = seq_res
                        except Exception as exc:
                            logger.warning(
                                "Sequence stage %s failed for chapter %s: %s",
                                sk,
                                chapter_id,
                                exc,
                            )
                            chapter_errors[ch_key] = str(exc)

                    for uid in chunk_uids:
                        ch_key = uid_to_chapter.get(uid)
                        if ch_key is None:
                            await self._mark_job_page_stage(
                                job_id,
                                uid,
                                sk,
                                {
                                    "state": "failed",
                                    "error_code": "MISSING_CHAPTER_ID",
                                    "error_message": "Page is missing chapter_id for sequence stage execution",
                                },
                            )
                            chunk_failed = True
                            continue
                        if ch_key in chapter_outcomes:
                            seq_res = chapter_outcomes[ch_key]
                            u_state = "reused" if seq_res.get("reused") else "done"
                            fields: dict[str, Any] = {
                                "state": u_state,
                                "idempotency_key": seq_res.get("idempotency_key"),
                            }
                            if seq_res.get("feature_id"):
                                fid_raw = str(seq_res["feature_id"])
                                fields["feature_id"] = ObjectId(fid_raw) if ObjectId.is_valid(fid_raw) else fid_raw
                            await self._mark_job_page_stage(job_id, uid, sk, fields)
                        else:
                            err_msg = chapter_errors.get(ch_key, "Sequence stage execution interrupted")
                            if ch_key in chapter_errors:
                                await self._mark_job_page_stage(
                                    job_id,
                                    uid,
                                    sk,
                                    {
                                        "state": "failed",
                                        "error_code": "SEQUENCE_STAGE_FAILED",
                                        "error_message": err_msg,
                                    },
                                )
                                chunk_failed = True
                else:
                    for uid in chunk.get("page_uids") or []:
                        # Cooperative check at unit boundary (`08 §3.6`)
                        check_job = await jobs_col.find_one({"job_id": job_id})
                        if check_job and (
                            check_job.get("cancel_requested") or check_job.get("state") in {"cancelled", "paused"}
                        ):
                            break

                        await jobs_col.update_one(
                            {"job_id": job_id},
                            {
                                "$set": {
                                    "active_stage": sk,
                                    "active_page_uid": str(uid),
                                    "heartbeat_at": datetime.now(timezone.utc),
                                }
                            },
                        )
                        await self.renew_chunk_lease(
                            job_id,
                            chunk["chunk_id"],
                            int(chunk["fencing_token"]),
                            stage_key=sk,
                        )
                        try:
                            u_state = await self.execute_single_unit_in_chunk(
                                job_id,
                                chunk,
                                str(uid),
                                include_review=include_review,
                                force=is_forced,
                                stage_cfg=stage_cfg,
                                batch_size=batch_size,
                            )
                            if u_state == "failed":
                                chunk_failed = True
                        except StaleFenceError:
                            logger.warning(
                                "Chunk %s lost lease fence mid-run; stopping worker loop.", chunk["chunk_id"]
                            )
                            chunk_failed = True
                            break

                if chunks_col is not None:
                    post_job = await jobs_col.find_one({"job_id": job_id})
                    if post_job and (post_job.get("cancel_requested") or post_job.get("state") == "cancelled"):
                        await chunks_col.update_one(
                            {"job_id": job_id, "chunk_id": chunk["chunk_id"], "fencing_token": chunk["fencing_token"]},
                            {"$set": {"state": "cancelled", "finished_at": datetime.now(timezone.utc)}},
                        )
                    elif post_job and post_job.get("state") == "paused":
                        await chunks_col.update_one(
                            {"job_id": job_id, "chunk_id": chunk["chunk_id"], "fencing_token": chunk["fencing_token"]},
                            {"$set": {"state": "queued", "worker_id": None, "lease_until": None}},
                        )
                    else:
                        await chunks_col.update_one(
                            {"job_id": job_id, "chunk_id": chunk["chunk_id"], "fencing_token": chunk["fencing_token"]},
                            {
                                "$set": {
                                    "state": "failed" if chunk_failed else "done",
                                    "finished_at": datetime.now(timezone.utc),
                                }
                            },
                        )

                await self._recompute_job_progress(job_id)

            await self.events.emit(job_id, "stage_finished", stage_key=sk)

        # Finalize job state
        counts = await self._recompute_job_progress(job_id)
        final_job = await jobs_col.find_one({"job_id": job_id}) or job_doc

        if final_job.get("cancel_requested") or final_job.get("state") == "cancelled":
            next_state = "cancelled"
        elif final_job.get("state") == "paused":
            next_state = "paused"
        elif counts["failed"] > 0:
            succeeded_any = (counts["done"] + counts["reused"] + counts["held"] + counts["skipped"]) > 0
            next_state = "partial" if succeeded_any else "failed"
        else:
            next_state = "completed"

        finish_fields: dict[str, Any] = {
            "state": next_state,
            "active_stage": None,
            "active_page_uid": None,
            "worker_pid": None,
        }
        if next_state in {"completed", "partial", "failed", "cancelled"}:
            finish_fields["finished_at"] = datetime.now(timezone.utc)

        await jobs_col.update_one({"job_id": job_id}, {"$set": finish_fields})
        await self.events.emit(job_id, "job_state", state=next_state, counts=counts)
        return await jobs_col.find_one({"job_id": job_id}) or final_job

    # --- Control Plane Methods ---
    async def pause_job(self, job_id: str) -> dict[str, Any]:
        jobs_col = get_collection(self.db, "sf_jobs")
        if jobs_col is None:
            raise JobNotFoundError(job_id)
        doc = await jobs_col.find_one({"job_id": job_id})
        if doc is None:
            raise JobNotFoundError(job_id)
        if doc.get("state") not in {"queued", "running", "paused"}:
            raise JobStateError(f"Không thể tạm dừng job ở trạng thái '{doc.get('state')}'.")
        await jobs_col.update_one({"job_id": job_id}, {"$set": {"state": "paused"}})
        await self.events.emit(job_id, "job_state", state="paused")
        return await jobs_col.find_one({"job_id": job_id}) or doc

    async def resume_job(self, job_id: str) -> dict[str, Any]:
        jobs_col = get_collection(self.db, "sf_jobs")
        if jobs_col is None:
            raise JobNotFoundError(job_id)
        doc = await jobs_col.find_one({"job_id": job_id})
        if doc is None:
            raise JobNotFoundError(job_id)
        if doc.get("state") != "paused":
            raise JobStateError(f"Chỉ có thể tiếp tục job đang 'paused' (hiện tại: '{doc.get('state')}').")
        await jobs_col.update_one({"job_id": job_id}, {"$set": {"state": "queued"}})
        await self.events.emit(job_id, "job_state", state="queued")
        return await jobs_col.find_one({"job_id": job_id}) or doc

    async def cancel_job(self, job_id: str, *, force: bool = False) -> dict[str, Any]:
        jobs_col = get_collection(self.db, "sf_jobs")
        chunks_col = get_collection(self.db, "sf_job_chunks")
        runs_col = get_collection(self.db, "sf_stage_runs")
        if jobs_col is None:
            raise JobNotFoundError(job_id)
        doc = await jobs_col.find_one({"job_id": job_id})
        if doc is None:
            raise JobNotFoundError(job_id)

        now = datetime.now(timezone.utc)
        stalled = bool(annotate_job_stall(dict(doc), now=now).get("is_stalled"))
        immediate = force or doc.get("state") in {"queued", "paused"} or stalled

        if immediate:
            if chunks_col is not None:
                await chunks_col.update_many(
                    {"job_id": job_id, "state": {"$in": ["queued", "running"]}},
                    {"$set": {"state": "cancelled", "worker_id": None, "lease_until": None, "finished_at": now}},
                )
            if runs_col is not None:
                await runs_col.update_many(
                    {"job_id": job_id, "state": "IN_FLIGHT"},
                    {"$set": {"state": "FAILED", "error": "Job cancelled", "updated_at": now}},
                )
            await jobs_col.update_one(
                {"job_id": job_id},
                {
                    "$set": {
                        "cancel_requested": True,
                        "state": "cancelled",
                        "active_stage": None,
                        "active_page_uid": None,
                        "worker_pid": None,
                        "finished_at": now,
                    }
                },
            )
            await self.events.emit(job_id, "job_state", state="cancelled")
            return await jobs_col.find_one({"job_id": job_id}) or doc

        if chunks_col is not None:
            await chunks_col.update_many(
                {"job_id": job_id, "state": "queued"},
                {"$set": {"state": "cancelled", "finished_at": now}},
            )
        new_state = doc.get("state")
        await jobs_col.update_one(
            {"job_id": job_id},
            {
                "$set": {
                    "cancel_requested": True,
                    "state": new_state,
                }
            },
        )
        await self.events.emit(job_id, "job_state", state=str(new_state))
        return await jobs_col.find_one({"job_id": job_id}) or doc

    async def retry_failed_units(self, job_id: str) -> dict[str, Any]:
        """Reset failed / DLQ / stalled units & chunks back to `pending` / `queued` (`08 §3.5`)."""
        jobs_col = get_collection(self.db, "sf_jobs")
        jp_col = get_collection(self.db, "sf_job_pages")
        chunks_col = get_collection(self.db, "sf_job_chunks")
        runs_col = get_collection(self.db, "sf_stage_runs")
        if jobs_col is None:
            raise JobNotFoundError(job_id)
        doc = await jobs_col.find_one({"job_id": job_id})
        if doc is None:
            raise JobNotFoundError(job_id)

        now = datetime.now(timezone.utc)
        stall_info = annotate_job_stall(dict(doc), now=now)
        if doc.get("state") == "running" and not stall_info.get("is_stalled"):
            raise JobStateError("Job đang chạy bình thường; hãy tạm dừng hoặc hủy trước khi chạy lại.")

        failed_pairs: list[tuple[str, str]] = []
        if jp_col is not None:
            async for jp in jp_col.find({"job_id": job_id}):
                stages_map = dict(jp.get("stages") or {})
                changed = False
                for sk, entry in stages_map.items():
                    if entry.get("state") == "failed":
                        stages_map[sk] = {"state": "pending", "config_hash": entry.get("config_hash", "")}
                        failed_pairs.append((str(jp["page_uid"]), str(sk)))
                        changed = True
                if changed:
                    await jp_col.update_one({"_id": jp["_id"]}, {"$set": {"stages": stages_map}})

        if runs_col is not None:
            await runs_col.update_many(
                {"job_id": job_id, "state": "IN_FLIGHT"},
                {"$set": {"state": "PENDING", "error": None, "updated_at": now}},
            )
            if failed_pairs:
                terminal_fail_states = ["FAILED", "RETRYABLE_FAILED", "QUARANTINED_DLQ"]
                for uid, sk in failed_pairs:
                    await runs_col.update_many(
                        {
                            "unit_id": uid,
                            "stage_key": sk,
                            "$or": [
                                {"state": {"$in": terminal_fail_states}},
                                {"status": {"$in": terminal_fail_states}},
                            ],
                        },
                        {
                            "$set": {"state": "PENDING", "attempt": 0, "next_retry_at": None, "error": None},
                            "$unset": {"status": ""},
                        },
                    )

        if chunks_col is not None:
            await chunks_col.update_many(
                {"job_id": job_id, "state": {"$in": ["failed", "running", "cancelled"]}},
                {"$set": {"state": "queued", "worker_id": None, "lease_until": None, "finished_at": None}},
            )

        await jobs_col.update_one(
            {"job_id": job_id},
            {
                "$set": {
                    "state": "queued",
                    "finished_at": None,
                    "cancel_requested": False,
                    "worker_pid": None,
                    "active_stage": None,
                    "active_page_uid": None,
                    "error": None,
                    "heartbeat_at": now,
                }
            },
        )
        await self._recompute_job_progress(job_id)
        await self.events.emit(job_id, "job_state", state="queued")
        return await jobs_col.find_one({"job_id": job_id}) or doc

    async def get_job(self, job_id: str) -> dict[str, Any]:
        jobs_col = get_collection(self.db, "sf_jobs")
        if jobs_col is None:
            raise JobNotFoundError(job_id)
        doc = await jobs_col.find_one({"job_id": job_id})
        if doc is None:
            raise JobNotFoundError(job_id)
        out = dict(doc)
        out.pop("_id", None)

        failed_units: list[dict[str, Any]] = []
        if int((out.get("progress") or {}).get("failed") or 0) > 0:
            jp_col = get_collection(self.db, "sf_job_pages")
            if jp_col is not None:
                async for jp in jp_col.find({"job_id": job_id}):
                    for sk, st in (jp.get("stages") or {}).items():
                        if isinstance(st, dict) and st.get("state") == "failed":
                            failed_units.append(
                                {
                                    "page_uid": str(jp.get("page_uid") or ""),
                                    "stage_key": str(sk),
                                    "error_code": st.get("error_code"),
                                    "error_message": st.get("error_message"),
                                    "error_details": st.get("error_details"),
                                }
                            )
                            if len(failed_units) >= 20:
                                break
                    if len(failed_units) >= 20:
                        break
        if failed_units:
            out["failed_units"] = failed_units
        return annotate_job_stall(out)

    async def list_jobs(self, *, state: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        jobs_col = get_collection(self.db, "sf_jobs")
        if jobs_col is None:
            return []
        query: dict[str, Any] = {"state": state} if state else {}
        docs = await jobs_col.find(query).sort([("created_at", -1)]).limit(limit).to_list(length=limit)
        out = []
        for d in docs:
            cp = dict(d)
            cp.pop("_id", None)
            out.append(annotate_job_stall(cp))
        return out

    async def get_stage_metrics(self) -> dict[str, Any]:
        """Aggregate per-stage p50/p95, failure/reuse/escalation rates & operational alerts (`08 §11`, `UP-09`)."""
        from backend.services.semantic.orchestrator.gpu_lock import inspect_gpu_lock_status, resolve_redis_client
        from backend.services.semantic.qa.drift import is_publish_locked

        runs_col = get_collection(self.db, "sf_stage_runs")
        jobs_col = get_collection(self.db, "sf_jobs")
        feat_col = get_collection(self.db, "sf_features")
        drift_col = get_collection(self.db, "sf_drift_snapshots")
        hitl_col = get_collection(self.db, "sf_hitl_items")

        by_stage: dict[str, dict[str, Any]] = {}
        if runs_col is not None:
            async for r in runs_col.find({}).limit(10000):
                sk = str(r.get("stage_key", ""))
                if not sk:
                    continue
                acc = by_stage.setdefault(
                    sk,
                    {"succeeded": 0, "failed": 0, "dlq": 0, "reused": 0, "escalated": 0, "features": 0, "ms": []},
                )
                st = str(r.get("state") or r.get("status") or "")
                if st == "SUCCEEDED":
                    acc["succeeded"] += 1
                    ms = (r.get("timings") or {}).get("total_ms")
                    if isinstance(ms, (int, float)):
                        acc["ms"].append(float(ms))
                elif st == "QUARANTINED_DLQ":
                    acc["dlq"] += 1
                elif st in {"FAILED", "RETRYABLE_FAILED"}:
                    acc["failed"] += 1

        if jobs_col is not None:
            async for j in jobs_col.find({}).limit(5000):
                for sp in j.get("stages_planned") or []:
                    if not isinstance(sp, dict):
                        continue
                    sk = str(sp.get("key") or "")
                    if not sk:
                        continue
                    acc = by_stage.setdefault(
                        sk,
                        {"succeeded": 0, "failed": 0, "dlq": 0, "reused": 0, "escalated": 0, "features": 0, "ms": []},
                    )
                    acc["reused"] += int(sp.get("units_reused") or 0)

        if feat_col is not None:
            async for f in feat_col.find({}, {"stage_key": 1, "quality.qa_gate_tier": 1}).limit(20000):
                sk = str(f.get("stage_key") or "")
                if not sk:
                    continue
                acc = by_stage.setdefault(
                    sk,
                    {"succeeded": 0, "failed": 0, "dlq": 0, "reused": 0, "escalated": 0, "features": 0, "ms": []},
                )
                acc["features"] += 1
                tier = str(((f.get("quality") or {}).get("qa_gate_tier")) or "")
                if tier in {"T1A", "T1B", "T2_HITL", "HELD"}:
                    acc["escalated"] += 1

        summary: dict[str, Any] = {}
        for sk, acc in sorted(by_stage.items()):
            ms_list = sorted(acc["ms"])
            p50 = round(float(statistics.median(ms_list)), 2) if ms_list else None
            p95 = round(float(ms_list[min(len(ms_list) - 1, int(0.95 * len(ms_list)))]), 2) if ms_list else None
            total = acc["succeeded"] + acc["failed"] + acc["dlq"]
            reused = int(acc["reused"])
            escalated = int(acc["escalated"])
            features_total = int(acc["features"])
            summary[sk] = {
                "total_runs": total,
                "succeeded": acc["succeeded"],
                "failed": acc["failed"],
                "dlq": acc["dlq"],
                "reused": reused,
                "reuse_rate": round(reused / max(1, total + reused), 4),
                "escalated": escalated,
                "escalation_rate": round(escalated / max(1, features_total), 4) if features_total else 0.0,
                "failure_rate": round((acc["failed"] + acc["dlq"]) / max(1, total), 4),
                "p50_ms": p50,
                "p95_ms": p95,
            }

        gpu_status = await inspect_gpu_lock_status(
            redis_client=resolve_redis_client(),
            db=self.db,
            concurrency=self.sem.gpu_concurrency,
            respect_translation_gpu=self.sem.respect_translation_gpu,
        )

        max_psi = 0.0
        if drift_col is not None:
            drift_docs = await drift_col.find({}).sort("window_end", -1).limit(20).to_list(20)
            max_psi = max((float(d.get("psi", 0.0)) for d in drift_docs), default=0.0)
        publish_locked = await is_publish_locked(self.db, sem_settings=self.sem)
        if not publish_locked and get_collection(self.db, "sf_publish_locks") is None:
            publish_locked = self.sem.psi_lock_enabled and max_psi >= 0.25

        open_hitl = await hitl_col.count_documents({"status": "open"}) if hitl_col is not None else 0
        overflow_count = (
            await feat_col.count_documents({"publish_state": "held", "queue_overflow": True})
            if feat_col is not None
            else 0
        )

        alerts: list[dict[str, Any]] = []
        if publish_locked or max_psi >= 0.15:
            alerts.append(
                {
                    "code": "psi_drift",
                    "severity": "critical" if (publish_locked or max_psi >= 0.25) else "warning",
                    "title": "Lệch phân phối PSI",
                    "message": (
                        f"PSI đạt {max_psi:.3f} và đang khóa xuất bản tự động."
                        if publish_locked
                        else f"PSI đạt {max_psi:.3f} (tiệm cận ngưỡng 0.25)."
                    ),
                    "value": round(max_psi, 6),
                }
            )
        if (
            open_hitl >= self.sem.hitl_max_open
            or overflow_count > 0
            or (open_hitl / max(1, self.sem.hitl_max_open)) >= 0.85
        ):
            is_full = open_hitl >= self.sem.hitl_max_open or overflow_count > 0
            alerts.append(
                {
                    "code": "hitl_queue_full",
                    "severity": "critical" if is_full else "warning",
                    "title": "Trần hàng đợi HITL" if is_full else "Hàng đợi HITL sắp đầy",
                    "message": (f"Đang mở {open_hitl}/{self.sem.hitl_max_open} mục HITL (tràn: {overflow_count})."),
                    "value": int(open_hitl),
                }
            )
        if gpu_status["busy"]:
            alerts.append(
                {
                    "code": "gpu_busy",
                    "severity": "info",
                    "title": "GPU đang bận",
                    "message": (
                        "Tác vụ dịch thuật đang dùng GPU."
                        if gpu_status["translation_busy"]
                        else f"Khóa semantic GPU đang được giữ ({', '.join(gpu_status['holders']) or 'active'})."
                    ),
                    "value": True,
                }
            )

        return {"stages": summary, "alerts": alerts, "gpu_status": gpu_status}
