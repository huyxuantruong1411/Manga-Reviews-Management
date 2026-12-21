"""Stage-major DAG planner, content-addressed reuse resolver, and cost estimator (`08 §2`, SF-200)."""

from __future__ import annotations

import statistics
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from bson import ObjectId

from backend.models.semantic import JobState, StagePlanDTO
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.registry.capabilities import evaluate_all_capabilities
from backend.services.semantic.registry.model_registry import load_model_records
from backend.services.semantic.registry.stage_registry import StageRegistry, get_stage_registry
from backend.services.semantic.selection.context_policy import expand_sequence_context_pages
from backend.services.semantic.selection.resolver import SelectionResolver
from backend.services.semantic.store.artifact_store import ArtifactStore, get_collection
from backend.services.semantic.store.feature_store import FeatureStore
from backend.services.semantic.store.idempotency import compute_config_hash, compute_idempotency_key

# Default per-unit duration estimates (milliseconds) when `sf_stage_runs` has no history (`est_confidence="low"`).
DEFAULT_STAGE_MS: dict[str, float] = {
    "cur.t1_stats": 25.0,
    "cur.t1_dedup": 8.0,
    "cur.t2_layout": 35.0,
    "cur.t2_ocr_lexicon": 420.0,
    "cur.t2_zeroshot": 140.0,
    "cur.t3_fusion": 4.0,
    "cur.t4_spread": 10.0,
    "bun.normalize": 20.0,
    "bun.layout": 35.0,
    "bun.order": 12.0,
    "txt.ocr": 550.0,
    "bun.layers": 180.0,
    "bun.links": 18.0,
    "bun.assemble": 10.0,
    "vis.tone_motion": 90.0,
    "vis.siglip2": 160.0,
    "vis.dino": 180.0,
    "vis.fused": 8.0,
    "txt.bubble_type": 20.0,
    "txt.sfx": 65.0,
    "txt.embed": 40.0,
    "txt.affect": 10.0,
    "ctx.tags": 150.0,
    "chr.pose": 220.0,
    "chr.gaze": 240.0,
    "chr.emotion_manpu": 85.0,
    "cin.action_lines": 55.0,
    "cin.pacing": 12.0,
    "cin.shot_angle": 20.0,
    "vlm.page": 2800.0,
    "qa.vlm_consistency": 45.0,
    "rag.page_doc": 55.0,
}


class PlanningError(Exception):
    def __init__(self, status_code: int, code: str, message: str, *, reasons: list[str] | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.reasons = reasons or []


@dataclass
class JobPlanResult:
    ok: bool
    job_id: str
    state: JobState
    dry_run: bool
    stages_planned: list[StagePlanDTO] = field(default_factory=list)
    totals: dict[str, Any] = field(default_factory=dict)
    estimates: dict[str, Any] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    precondition_errors: list[str] = field(default_factory=list)
    needs_confirmation: bool = False
    selection_hash: str = ""
    chunks_created: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "job_id": self.job_id,
            "state": self.state,
            "dry_run": self.dry_run,
            "stages_planned": [s.model_dump() for s in self.stages_planned],
            "totals": self.totals,
            "estimates": self.estimates,
            "warnings": self.warnings,
            "precondition_errors": self.precondition_errors,
            "needs_confirmation": self.needs_confirmation,
            "selection_hash": self.selection_hash,
            "chunks_created": self.chunks_created,
        }


class SemanticJobPlanner:
    """Pure planning + DB inspection service building deterministic stage-major DAG job plans (`08 §2`)."""

    def __init__(
        self,
        db: Any,
        *,
        minio_svc: Any | None = None,
        registry: StageRegistry | None = None,
        registered_stages: set[str] | None = None,
        sem_settings: SemanticSettings | None = None,
        probe: dict[str, Any] | None = None,
    ) -> None:
        self.db = db
        self.minio = minio_svc
        self.reg = registry or get_stage_registry()
        self.registered_stages = registered_stages
        self.sem = sem_settings or get_semantic_settings()
        self.probe = probe

    async def _hydrate_page_contexts(self, page_uids: list[str]) -> dict[str, dict[str, Any]]:
        if not page_uids:
            return {}
        curation_col = get_collection(self.db, "sf_page_curation")
        chapters_col = get_collection(self.db, "chapters")
        mangas_col = get_collection(self.db, "mangas")

        cur_map: dict[str, dict[str, Any]] = {}
        if curation_col is not None:
            for i in range(0, len(page_uids), 1000):
                async for doc in curation_col.find({"page_uid": {"$in": page_uids[i : i + 1000]}}):
                    cur_map[str(doc["page_uid"])] = doc

        chap_ids = sorted({str(d.get("chapter_id", "")) for d in cur_map.values() if d.get("chapter_id")})
        chap_map: dict[str, dict[str, Any]] = {}
        if chapters_col is not None and chap_ids:
            q_ids = [ObjectId(cid) if ObjectId.is_valid(cid) else cid for cid in chap_ids]
            async for ch in chapters_col.find({"_id": {"$in": q_ids}}):
                chap_map[str(ch["_id"])] = ch

        manga_ids = sorted({str(d.get("manga_id", "")) for d in cur_map.values() if d.get("manga_id")})
        manga_map: dict[str, dict[str, Any]] = {}
        if mangas_col is not None and manga_ids:
            q_mids = [ObjectId(mid) if ObjectId.is_valid(mid) else mid for mid in manga_ids]
            async for m in mangas_col.find({"_id": {"$in": q_mids}}, {"_id": 1, "original_language": 1}):
                manga_map[str(m["_id"])] = m

        out: dict[str, dict[str, Any]] = {}
        for uid in page_uids:
            cdoc = cur_map.get(uid) or {}
            cid = str(cdoc.get("chapter_id", ""))
            mid = str(cdoc.get("manga_id", ""))
            pnum = int(cdoc.get("page_number", 1) or 1)
            ch = chap_map.get(cid) or {}
            m = manga_map.get(mid) or {}

            sha = cdoc.get("content_sha256")
            obj_key = ""
            for p in ch.get("pages") or []:
                if isinstance(p, dict):
                    p_uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number')}")
                    if p_uid == uid or int(p.get("page_number", -1) or -1) == pnum:
                        obj_key = str(p.get("object_key", ""))
                        if not sha:
                            sha = p.get("sha256")
                        break

            orig_lang = str(m.get("original_language") or "ja").lower()
            reading_dir = "ltr" if orig_lang in {"en", "ko", "fr"} else "rtl"
            out[uid] = {
                "page_uid": uid,
                "manga_id": mid,
                "chapter_id": cid,
                "chapter_numeric": float(ch.get("chapter_numeric") if ch.get("chapter_numeric") is not None else 0.0),
                "page_number": pnum,
                "pages_revision": int(ch.get("pages_revision", 1) or 1),
                "content_sha256": str(sha or ""),
                "object_key": obj_key,
                "reading_direction": reading_dir,
                "chapter_language": str(ch.get("language") or ""),
                "manga_original_language": orig_lang,
                "eligibility_source": str(cdoc.get("eligibility_source", "computed")),
            }
        return out

    async def _estimate_stage_ms(self, stage_key: str) -> tuple[float, str]:
        runs_col = get_collection(self.db, "sf_stage_runs")
        if runs_col is not None:
            docs = (
                await runs_col.find(
                    {"stage_key": stage_key, "$or": [{"state": "SUCCEEDED"}, {"status": "SUCCEEDED"}]},
                    {"timings": 1},
                )
                .limit(200)
                .to_list(length=200)
            )
            samples: list[float] = []
            for d in docs:
                raw_ms = (d.get("timings") or {}).get("total_ms")
                if isinstance(raw_ms, (int, float)):
                    samples.append(float(raw_ms))
            if len(samples) >= 20:
                return statistics.median(samples), "high"
            if len(samples) >= 5:
                return statistics.median(samples), "medium"
        return DEFAULT_STAGE_MS.get(stage_key, 100.0), "low"

    async def plan_job(
        self,
        *,
        selection_spec: dict[str, Any],
        stages_requested: list[str],
        name: str = "",
        options: dict[str, Any] | None = None,
        dry_run: bool = False,
        job_id: str | None = None,
    ) -> JobPlanResult:
        opts = dict(options or {})
        req_keys = [s.strip() for s in stages_requested if s.strip()]
        if not req_keys:
            raise PlanningError(422, "EMPTY_STAGES", "Phải chọn ít nhất một stage trích xuất.")

        for sk in req_keys:
            if not self.reg.has(sk):
                raise PlanningError(422, "UNKNOWN_STAGE", f"Stage '{sk}' không tồn tại trong registry.")

        actual_job_id = job_id or f"sfjob-{uuid4().hex[:12]}"
        warnings: list[str] = []

        # 1. Evaluate current capabilities
        model_records = await load_model_records(self.db)
        caps = evaluate_all_capabilities(
            sem_settings=self.sem,
            model_records=model_records,
            registered_stages=self.registered_stages,
            probe=self.probe,
            registry=self.reg,
        )
        cap_by_key = {s.key: s for s in caps.stages}

        # 2. Hard dependency closure + optional soft `uses`
        req_set = set(req_keys)
        hard_closure = self.reg.dependency_closure(req_keys, include_uses=False)
        precondition_errors: list[str] = []

        for sk in sorted(hard_closure):
            cap = cap_by_key.get(sk)
            if cap is None or cap.status not in {"ready", "degraded"}:
                rs = ",".join(cap.reasons) if cap and cap.reasons else (cap.status if cap else "missing")
                precondition_errors.append(f"{sk}:{rs}")

        active_keys = set(hard_closure)
        if bool(opts.get("include_optional_inputs", False)) and not precondition_errors:
            with_uses = self.reg.dependency_closure(req_keys, include_uses=True)
            for opt_key in sorted(with_uses - hard_closure):
                opt_cap = cap_by_key.get(opt_key)
                if opt_cap is not None and opt_cap.status in {"ready", "degraded"}:
                    opt_hard = self.reg.dependency_closure([opt_key], include_uses=False)
                    if all(
                        (cap_by_key.get(d) is not None and cap_by_key[d].status in {"ready", "degraded"})
                        for d in opt_hard
                    ):
                        active_keys.update(opt_hard)
                    else:
                        warnings.append(f"OPTIONAL_DEPENDENCY_UNAVAILABLE:{opt_key}")
                else:
                    warnings.append(f"OPTIONAL_DEPENDENCY_UNAVAILABLE:{opt_key}")

        # 3. Resolve selection & enforce eligibility invariant
        resolver = SelectionResolver(db=self.db, minio_svc=self.minio, sem_settings=self.sem)
        resolved = await resolver.preview(selection_spec, use_cache=False)
        selected_uids: list[str] = list(resolved["selectable_page_uids"])
        spec_hash = str(resolved["spec_hash"])

        if not selected_uids:
            precondition_errors.append("NO_ELIGIBLE_PAGES")

        if precondition_errors:
            now = datetime.now(timezone.utc)
            if not dry_run:
                jobs_col = get_collection(self.db, "sf_jobs")
                if jobs_col is not None:
                    await jobs_col.insert_one(
                        {
                            "job_id": actual_job_id,
                            "name": name,
                            "state": "failed_precondition",
                            "selection_spec": resolved["spec_normalized"],
                            "selection_hash": spec_hash,
                            "stages_requested": req_keys,
                            "stages_planned": [],
                            "options": opts,
                            "totals": resolved["totals"],
                            "progress": {"done": 0, "failed": 0, "reused": 0, "skipped": 0, "held": 0},
                            "error": {"code": "FAILED_PRECONDITION", "reasons": precondition_errors},
                            "created_at": now,
                            "started_at": None,
                            "finished_at": now,
                        }
                    )
            return JobPlanResult(
                ok=False,
                job_id=actual_job_id,
                state="failed_precondition",
                dry_run=dry_run,
                totals=resolved["totals"],
                warnings=warnings,
                precondition_errors=precondition_errors,
                selection_hash=spec_hash,
            )

        topo_keys = self.reg.topological_sort(
            active_keys,
            include_uses=bool(opts.get("include_optional_inputs", False)),
            order_uses_in_subset=True,
        )
        topo_keys = [k for k in topo_keys if k in active_keys]

        # 4. Expand sequence context pages if any sequence stage is planned
        needs_seq = any(self.reg.get(k).scope == "sequence" for k in topo_keys)
        role_by_uid: dict[str, str] = {u: "selected" for u in selected_uids}
        all_job_uids = list(selected_uids)
        if needs_seq:
            include_rev = resolved["spec_normalized"].get("eligibility", {}).get("mode") == "include_review"
            expanded = await expand_sequence_context_pages(
                self.db,
                selected_uids,
                policy=str(opts.get("context_policy", "window")),
                window=int(opts.get("context_window", 2)),
                include_review=bool(include_rev),
            )
            all_job_uids = [row["page_uid"] for row in expanded]
            for row in expanded:
                role_by_uid[row["page_uid"]] = str(row.get("role", "selected"))

        page_ctx = await self._hydrate_page_contexts(all_job_uids)

        # 5. Preload existing heads & published features for reuse + cross-UID content dedup
        heads_col = get_collection(self.db, "sf_feature_heads")
        features_col = get_collection(self.db, "sf_features")

        soft_use_keys = {u for k in topo_keys for u in self.reg.get(k).uses}
        preload_stage_keys = sorted(set(topo_keys) | soft_use_keys)
        existing_heads: dict[tuple[str, str], dict[str, Any]] = {}
        if heads_col is not None and all_job_uids:
            for i in range(0, len(all_job_uids), 1000):
                async for h in heads_col.find(
                    {
                        "subject_type": "page",
                        "subject_id": {"$in": all_job_uids[i : i + 1000]},
                        "stage_key": {"$in": preload_stage_keys},
                    }
                ):
                    existing_heads[(str(h["subject_id"]), str(h["stage_key"]))] = h

        all_shas = sorted({c["content_sha256"] for c in page_ctx.values() if c.get("content_sha256")})
        published_by_sha_stage_key: dict[tuple[str, str, str], dict[str, Any]] = {}
        if features_col is not None and all_shas:
            for i in range(0, len(all_shas), 500):
                async for fdoc in features_col.find(
                    {
                        "subject_digest": {"$in": all_shas[i : i + 500]},
                        "stage_key": {"$in": topo_keys},
                        "publish_state": "published",
                    },
                    {"_id": 1, "subject_digest": 1, "stage_key": 1, "idempotency_key": 1},
                ):
                    published_by_sha_stage_key[
                        (str(fdoc["subject_digest"]), str(fdoc["stage_key"]), str(fdoc["idempotency_key"]))
                    ] = fdoc

        force_opt = opts.get("force", False)
        cfg_overrides: dict[str, dict[str, Any]] = opts.get("config_overrides") or {}

        topo_set = set(topo_keys)
        known_idem_by_uid: dict[str, dict[str, str]] = {u: {} for u in all_job_uids}
        for (h_uid, h_sk), h_doc in existing_heads.items():
            if h_sk not in topo_set and not h_doc.get("is_stale") and h_doc.get("idempotency_key"):
                known_idem_by_uid[h_uid][h_sk] = str(h_doc["idempotency_key"])
        per_page_stage_state: dict[str, dict[str, dict[str, Any]]] = {u: {} for u in all_job_uids}
        cross_uid_links_to_flip: list[tuple[str, str, ObjectId, str]] = []

        stage_plans: list[StagePlanDTO] = []
        total_eta_s = 0.0
        vram_peak_mb = 0
        disk_mb = 0.0
        external_calls = 0

        for sk in topo_keys:
            spec = self.reg.get(sk)
            cap = cap_by_key[sk]
            reason_kind = "requested" if sk in req_set else ("required_by" if sk in hard_closure else "optional")
            is_forced = (force_opt is True) or (isinstance(force_opt, list) and sk in force_opt)

            weights_list = sorted(
                str(model_records.get(mk, {}).get("weights_sha256", ""))
                for mk in spec.model_keys
                if model_records.get(mk, {}).get("weights_sha256")
            )
            for m_dto in cap.models:
                vram_peak_mb = max(vram_peak_mb, m_dto.vram_mb_fp16 or 0)

            target_uids = all_job_uids if (spec.scope == "sequence" or sk.startswith("bun.")) else selected_uids
            reused_cnt = 0
            compute_cnt = 0

            stage_cfg = dict(cfg_overrides.get(sk) or {})

            for uid in target_uids:
                pctx = page_ctx[uid]
                sha = pctx["content_sha256"]
                ctx_vals = {"reading_direction": pctx["reading_direction"]}
                for ck in spec.context_keys:
                    if ck in pctx:
                        ctx_vals[ck] = pctx[ck]
                cfg_hash = compute_config_hash(stage_cfg, ctx_vals)

                upstream_ok = all(dep in known_idem_by_uid[uid] for dep in spec.requires) and not any(
                    u_dep in topo_set and u_dep not in known_idem_by_uid[uid] for u_dep in spec.uses
                )
                reused_feature_oid: ObjectId | None = None
                expected_idem = ""

                if not is_forced and sha and upstream_ok:
                    up_map = {dep: known_idem_by_uid[uid][dep] for dep in spec.requires}
                    for u_dep in spec.uses:
                        if u_dep in known_idem_by_uid[uid]:
                            up_map[u_dep] = known_idem_by_uid[uid][u_dep]
                    expected_idem = compute_idempotency_key(
                        subject_digest=sha,
                        stage_key=sk,
                        stage_version=spec.version,
                        weights_sha256=weights_list,
                        config_hash=cfg_hash,
                        upstream_keys=up_map,
                    )
                    h_existing = existing_heads.get((uid, sk))
                    if (
                        h_existing is not None
                        and not h_existing.get("is_stale")
                        and str(h_existing.get("idempotency_key", "")) == expected_idem
                    ):
                        reused_feature_oid = h_existing["feature_id"]
                    else:
                        f_match = published_by_sha_stage_key.get((sha, sk, expected_idem))
                        if f_match is not None:
                            matched_oid = f_match.get("_id")
                            if matched_oid is not None:
                                reused_feature_oid = matched_oid
                                cross_uid_links_to_flip.append((str(uid), sk, matched_oid, expected_idem))

                if reused_feature_oid is not None:
                    reused_cnt += 1
                    known_idem_by_uid[uid][sk] = expected_idem
                    per_page_stage_state[uid][sk] = {
                        "state": "reused",
                        "feature_id": reused_feature_oid,
                        "idempotency_key": expected_idem,
                        "config_hash": cfg_hash,
                    }
                else:
                    compute_cnt += 1
                    per_page_stage_state[uid][sk] = {
                        "state": "pending",
                        "idempotency_key": expected_idem or None,
                        "unknown_upstream": not upstream_ok,
                        "config_hash": cfg_hash,
                    }

            unit_ms, est_conf = await self._estimate_stage_ms(sk)
            est_sec = round((unit_ms * compute_cnt) / 1000.0, 2)
            total_eta_s += est_sec
            if sk == "bun.layers":
                disk_mb += round(0.8 * compute_cnt, 2)
            if sk.startswith("vlm.") and self.sem.vlm_backend == "gemini":
                external_calls += compute_cnt

            stage_plans.append(
                StagePlanDTO(
                    key=sk,
                    reason=reason_kind,
                    mode=cap.mode,
                    units_total=len(target_uids),
                    units_reused=reused_cnt,
                    units_to_compute=compute_cnt,
                    est_seconds=est_sec,
                    est_confidence=est_conf,  # type: ignore[arg-type]
                )
            )

        needs_confirmation = (
            len(selected_uids) > self.sem.confirm_pages and not bool(opts.get("large_job_confirmed"))
        ) or (external_calls > 0 and not bool(opts.get("external_upload_confirmed")))

        estimates = {
            "eta_s": round(total_eta_s, 2),
            "vram_peak_mb": vram_peak_mb,
            "disk_mb": round(disk_mb, 2),
            "external_calls": external_calls,
            "profile": caps.profile,
        }

        total_units = sum(sp.units_total for sp in stage_plans)
        total_reused = sum(sp.units_reused for sp in stage_plans)
        total_to_compute = sum(sp.units_to_compute for sp in stage_plans)
        job_totals = {
            **resolved["totals"],
            "pages_selected": len(selected_uids),
            "pages_context": max(0, len(all_job_uids) - len(selected_uids)),
            "units_total": total_units,
            "units_reused": total_reused,
            "units_to_compute": total_to_compute,
        }

        if dry_run:
            return JobPlanResult(
                ok=True,
                job_id=actual_job_id,
                state="planning",
                dry_run=True,
                stages_planned=stage_plans,
                totals=job_totals,
                estimates=estimates,
                warnings=warnings,
                needs_confirmation=needs_confirmation,
                selection_hash=spec_hash,
                chunks_created=0,
            )

        # 6. Persist live job, flip cross-UID reused heads, and slice chapter-grouped chunks
        now = datetime.now(timezone.utc)
        if cross_uid_links_to_flip:
            fstore = FeatureStore(self.db, ArtifactStore(self.db, self.minio))
            for uid, sk, f_oid, idem in cross_uid_links_to_flip:
                await fstore._cas_flip_head(
                    subject_type="page",
                    subject_id=uid,
                    stage_key=sk,
                    feature_id=f_oid,
                    idempotency_key=idem,
                    now=now,
                )

        job_pages_col = get_collection(self.db, "sf_job_pages")
        chunks_col = get_collection(self.db, "sf_job_chunks")
        jobs_col = get_collection(self.db, "sf_jobs")

        if job_pages_col is not None and all_job_uids:
            page_docs = []
            for order_idx, uid in enumerate(all_job_uids):
                pctx = page_ctx[uid]
                page_docs.append(
                    {
                        "job_id": actual_job_id,
                        "page_uid": uid,
                        "order": order_idx,
                        "role": role_by_uid.get(uid, "selected"),
                        "manga_id": pctx["manga_id"],
                        "chapter_id": pctx["chapter_id"],
                        "page_number": pctx["page_number"],
                        "expected_sha256": pctx["content_sha256"],
                        "expected_pages_revision": pctx["pages_revision"],
                        "object_key": pctx["object_key"],
                        "reading_direction": pctx["reading_direction"],
                        "chapter_language": pctx.get("chapter_language", ""),
                        "manga_original_language": pctx.get("manga_original_language", ""),
                        "eligibility_source": pctx["eligibility_source"],
                        "stages": per_page_stage_state[uid],
                        "updated_at": now,
                    }
                )
            await job_pages_col.insert_many(page_docs)

        chunk_docs: list[dict[str, Any]] = []
        for stage_order, sk in enumerate(topo_keys):
            spec = self.reg.get(sk)
            chunk_size = 32 if spec.min_profile != "cpu" else 64
            pending_uids = [
                uid
                for uid in all_job_uids
                if sk in per_page_stage_state[uid] and per_page_stage_state[uid][sk]["state"] == "pending"
            ]
            if not pending_uids:
                continue

            # Group by chapter_id (preserving natural order) to maximize chapter locality
            by_chap: dict[str, list[str]] = {}
            for uid in pending_uids:
                cid = page_ctx[uid]["chapter_id"]
                by_chap.setdefault(cid, []).append(uid)

            for cid, c_uids in by_chap.items():
                for offset in range(0, len(c_uids), chunk_size):
                    slice_uids = c_uids[offset : offset + chunk_size]
                    chunk_docs.append(
                        {
                            "job_id": actual_job_id,
                            "chunk_id": f"chk-{stage_order:02d}-{uuid4().hex[:8]}",
                            "stage_key": sk,
                            "stage_order": stage_order,
                            "chapter_id": cid,
                            "page_uids": slice_uids,
                            "state": "queued",
                            "attempt": 0,
                            "fencing_token": 0,
                            "worker_id": None,
                            "lease_until": None,
                            "started_at": None,
                            "finished_at": None,
                            "created_at": now,
                        }
                    )

        if chunks_col is not None and chunk_docs:
            await chunks_col.insert_many(chunk_docs)

        initial_state: JobState = "completed" if len(chunk_docs) == 0 else "queued"
        persisted_totals = {
            **job_totals,
            "chunks_total": len(chunk_docs),
        }

        if jobs_col is not None:
            await jobs_col.insert_one(
                {
                    "job_id": actual_job_id,
                    "name": name or f"Job {', '.join(req_keys)}",
                    "state": initial_state,
                    "selection_spec": resolved["spec_normalized"],
                    "selection_hash": spec_hash,
                    "stages_requested": req_keys,
                    "stages_planned": [sp.model_dump() for sp in stage_plans],
                    "options": opts,
                    "totals": persisted_totals,
                    "estimates": estimates,
                    "progress": {
                        "done": 0,
                        "reused": total_reused,
                        "failed": 0,
                        "skipped": 0,
                        "held": 0,
                        "chunks_done": 0,
                        "chunks_total": len(chunk_docs),
                    },
                    "cancel_requested": False,
                    "warnings": warnings,
                    "error": None,
                    "created_at": now,
                    "started_at": now if initial_state == "completed" else None,
                    "finished_at": now if initial_state == "completed" else None,
                }
            )

        return JobPlanResult(
            ok=True,
            job_id=actual_job_id,
            state=initial_state,
            dry_run=False,
            stages_planned=stage_plans,
            totals=persisted_totals,
            estimates=estimates,
            warnings=warnings,
            needs_confirmation=needs_confirmation,
            selection_hash=spec_hash,
            chunks_created=len(chunk_docs),
        )
