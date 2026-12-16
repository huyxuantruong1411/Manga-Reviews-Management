"""Curation domain service: scanning, dedup coordination, overrides, labels & review queue (SF-105)."""

from __future__ import annotations

import asyncio
import inspect
import logging
import os
import random
import time
from datetime import datetime, timezone
from typing import Any, Callable
from uuid import uuid4

from bson import ObjectId

from backend.core.redis import delete_cache_pattern, get_cache, set_cache
from backend.services.semantic.curation.dedup import build_manga_dedup_clusters, extract_page_dedup_map
from backend.services.semantic.curation.fusion import fuse_curation_signals
from backend.services.semantic.curation.ocr_lexicon import compute_ocr_lexicon
from backend.services.semantic.curation.thresholds import (
    CurationThresholds,
    compute_thresholds_hash,
    evaluate_what_if,
    get_curation_version,
    load_effective_thresholds,
)
from backend.services.semantic.curation.tier1_stats import compute_tier1_stats
from backend.services.semantic.curation.tier2_layout import compute_tier2_layout
from backend.services.semantic.curation.tier2_zeroshot import run_zeroshot_batch
from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.stages.base import ExecutionUnit
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.idempotency import compute_idempotency_key

logger = logging.getLogger("semantic_curation_service")


class CurationConflictError(Exception):
    def __init__(self, code: str, message: str, *, hint: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.hint = hint


class CurationNotFoundError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def _chapter_id_query(chapter_ids: list[str]) -> dict[str, Any]:
    candidates: list[Any] = []
    for cid in chapter_ids:
        candidates.append(cid)
        if ObjectId.is_valid(cid):
            candidates.append(ObjectId(cid))
    return {"_id": {"$in": candidates}}


def _page_uid_of(p: dict[str, Any], chapter_id: str, idx: int) -> str:
    return str(p.get("page_uid") or f"{chapter_id}:{p.get('page_number', idx + 1)}")


def _iso_utc(val: Any) -> Any:
    if isinstance(val, datetime):
        if val.tzinfo is None:
            return val.replace(tzinfo=timezone.utc).isoformat()
        return val.isoformat()
    return val


def _serialize_curation_dto(doc: dict[str, Any], thumb_url: str | None = None) -> dict[str, Any]:
    return {
        "page_uid": str(doc["page_uid"]),
        "manga_id": str(doc.get("manga_id", "")),
        "chapter_id": str(doc.get("chapter_id", "")),
        "page_number": int(doc.get("page_number", 1) or 1),
        "status": doc.get("status", "PENDING"),
        "effective_status": doc.get("effective_status", doc.get("status", "PENDING")),
        "effective_eligible": bool(doc.get("effective_eligible", False)),
        "eligibility_source": doc.get("eligibility_source", "computed"),
        "flags": list(doc.get("flags") or []),
        "reasons": list(doc.get("reasons") or []),
        "override": doc.get("override"),
        "thumb_url": thumb_url,
        "is_stale": bool(doc.get("is_stale", False)),
        "stale_reason": doc.get("stale_reason"),
        "content_sha256": doc.get("content_sha256"),
        "curation_version": doc.get("curation_version", "1.0.0"),
        "fusion_score": (doc.get("fusion") or {}).get("score"),
        "updated_at": _iso_utc(doc.get("updated_at")),
    }


async def _safe_audit(
    *,
    entity_id: str,
    action: str,
    field: str | None = None,
    old_value: Any = None,
    new_value: Any = None,
    note: str = "",
    details: dict[str, Any] | None = None,
    actor: str = "local_user",
) -> None:
    try:
        from backend.database.connection import get_db
        from backend.services.audit_service import audit_service

        _ = get_db()
        await audit_service.log_event(
            entity_type="semantic_curation",
            entity_id=entity_id,
            action=action,
            actor=actor,
            field=field,
            old_value=old_value,
            new_value=new_value,
            note=note,
            details=details,
        )
    except Exception:
        # Fail-open if Mongo connection singleton is uninitialized (e.g., unit tests using InMemoryAsyncDB)
        return


class CurationService:
    """High-level orchestration for Stage 1 curation, persistence, overrides & calibration."""

    def __init__(self, *, db: Any, minio_svc: Any | None = None) -> None:
        self.db = db
        self.minio = minio_svc

    async def _resolve_scope_chapters(self, scope: dict[str, Any]) -> tuple[list[dict[str, Any]], set[str] | None]:
        chapters_col = get_collection(self.db, "chapters")
        if chapters_col is None:
            return [], None

        page_uids = [str(x) for x in (scope.get("page_uids") or []) if x]
        chapter_ids = [str(x) for x in (scope.get("chapter_ids") or []) if x]
        manga_ids = [str(x) for x in (scope.get("manga_ids") or []) if x]

        if page_uids:
            docs = await chapters_col.find({"pages.page_uid": {"$in": page_uids}}).to_list(length=50000)
            return docs, set(page_uids)
        if chapter_ids:
            docs = await chapters_col.find(_chapter_id_query(chapter_ids)).to_list(length=50000)
            return docs, None
        if manga_ids:
            docs = await chapters_col.find({"manga_id": {"$in": manga_ids}}).to_list(length=50000)
            return docs, None
        docs = await chapters_col.find({}).to_list(length=50000)
        return docs, None

    async def scan_scope(
        self,
        scope: dict[str, Any],
        *,
        force: bool = False,
        what_if: bool = False,
        run_id: str | None = None,
        candidate_thresholds: CurationThresholds | None = None,
        progress_cb: Callable[[dict[str, Any]], Any] | None = None,
        cancel_check: Callable[[], Any] | None = None,
    ) -> dict[str, Any]:
        """Run (or simulate via `what_if`) curation over `manga_ids`, `chapter_ids`, or `page_uids`."""
        cfg, cfg_hash = load_effective_thresholds()
        if candidate_thresholds is not None:
            cfg = candidate_thresholds
            cfg_hash = compute_thresholds_hash(cfg)
        curation_ver = get_curation_version()

        chapters, page_filter = await self._resolve_scope_chapters(scope)
        targets: list[dict[str, Any]] = []
        for ch in chapters:
            cid = str(ch["_id"])
            mid = str(ch.get("manga_id", ""))
            rev = int(ch.get("pages_revision", 1) or 1)
            raw_pages = ch.get("pages") or []
            chap_total = int(ch.get("page_count") or len(raw_pages) or 1)
            reading_dir = str(ch.get("reading_direction") or "rtl")
            for idx, p in enumerate(raw_pages):
                if not isinstance(p, dict):
                    continue
                uid = _page_uid_of(p, cid, idx)
                if page_filter is not None and uid not in page_filter:
                    continue
                targets.append(
                    {
                        "page_uid": uid,
                        "manga_id": mid,
                        "chapter_id": cid,
                        "page_number": int(p.get("page_number", idx + 1) or (idx + 1)),
                        "chapter_page_count": chap_total,
                        "chapter_pages_revision": rev,
                        "object_key": p.get("object_key", ""),
                        "expected_sha256": p.get("sha256"),
                        "reading_direction": reading_dir,
                    }
                )

        curation_col = get_collection(self.db, "sf_page_curation")
        runs_col = get_collection(self.db, "sf_curation_runs")

        existing_map: dict[str, dict[str, Any]] = {}
        if curation_col is not None and targets:
            target_uids = [t["page_uid"] for t in targets]
            for i in range(0, len(target_uids), 1000):
                batch = target_uids[i : i + 1000]
                async for doc in curation_col.find({"page_uid": {"$in": batch}}):
                    existing_map[str(doc["page_uid"])] = doc

        if what_if:
            sim_docs = list(existing_map.values())
            report = evaluate_what_if(sim_docs, cfg)
            return {"mode": "what_if", **report}

        actual_run_id = run_id or f"cur-{uuid4().hex[:12]}"
        started_at = datetime.now(timezone.utc)
        t_scan_start = time.monotonic()
        total_targets = len(targets)
        if runs_col is not None:
            await runs_col.update_one(
                {"run_id": actual_run_id},
                {
                    "$set": {
                        "run_id": actual_run_id,
                        "scope": scope,
                        "config_hash": cfg_hash,
                        "state": "running",
                        "counts": {"total": total_targets, "processed": 0, "skipped_unchanged": 0, "failed": 0},
                        "progress_pct": 0,
                        "current_step": "init",
                        "current_step_label": f"Chuẩn bị quét {total_targets} trang…",
                        "step_current": 0,
                        "step_total": total_targets,
                        "heartbeat_at": started_at,
                        "worker_pid": os.getpid(),
                        "ms_per_page": None,
                        "eta_seconds": None,
                        "started_at": started_at,
                        "finished_at": None,
                        "error": None,
                    }
                },
                upsert=True,
            )

        reg = get_stage_registry()
        v_t1 = reg.get("cur.t1_stats").version
        v_lay = reg.get("cur.t2_layout").version
        v_ocr = reg.get("cur.t2_ocr_lexicon").version
        v_fus = reg.get("cur.t3_fusion").version

        processed = 0
        skipped_unchanged = 0
        failed = 0
        by_status: dict[str, int] = {}

        async def _should_cancel() -> bool:
            if cancel_check is None:
                return False
            res = cancel_check()
            if inspect.isawaitable(res):
                return bool(await res)
            return bool(res)

        async def _emit_progress(
            step: str,
            label: str,
            *,
            current: int,
            total: int,
            pct: int,
            extra: dict[str, Any] | None = None,
        ) -> None:
            now_hb = datetime.now(timezone.utc)
            elapsed_ms = max(0.0, (time.monotonic() - t_scan_start) * 1000.0)
            done_for_rate = max(processed + skipped_unchanged, current if current > 0 else 0)
            ms_per_page = round(elapsed_ms / done_for_rate, 1) if done_for_rate > 0 else None
            clamped_pct = max(0, min(99, int(pct)))
            eta_seconds: int | None = None
            if 5 <= clamped_pct < 99 and elapsed_ms > 200:
                est_total_ms = elapsed_ms * (100.0 / clamped_pct)
                eta_seconds = max(0, round((est_total_ms - elapsed_ms) / 1000.0))

            counts_snap = {
                "total": total_targets,
                "processed": processed,
                "skipped_unchanged": skipped_unchanged,
                "failed": failed,
                "by_status": dict(by_status),
                **(extra or {}),
            }
            if runs_col is not None:
                await runs_col.update_one(
                    {"run_id": actual_run_id},
                    {
                        "$set": {
                            "counts": counts_snap,
                            "progress_pct": clamped_pct,
                            "current_step": step,
                            "current_step_label": label,
                            "step_current": current,
                            "step_total": total,
                            "heartbeat_at": now_hb,
                            "worker_pid": os.getpid(),
                            "ms_per_page": ms_per_page,
                            "eta_seconds": eta_seconds,
                        }
                    },
                )
            payload = {
                "run_id": actual_run_id,
                "step": step,
                "label": label,
                "current": current,
                "total": total,
                "progress_pct": clamped_pct,
                "processed": processed,
                "skipped_unchanged": skipped_unchanged,
                "failed": failed,
                "by_status": dict(by_status),
                "ms_per_page": ms_per_page,
                "eta_seconds": eta_seconds,
                **(extra or {}),
            }
            if progress_cb is not None:
                cb_res = progress_cb(payload)
                if inspect.isawaitable(cb_res):
                    await cb_res
            try:
                from backend.services.semantic.orchestrator.events import get_event_broker

                await get_event_broker().emit_activity(
                    source="curation",
                    level="info",
                    message=label,
                    run_id=actual_run_id,
                    phase="curation",
                    step=step,
                    current=current,
                    total=total,
                    metrics=payload,
                )
            except Exception:
                pass

        async def _finish_cancelled() -> dict[str, Any]:
            finished_at = datetime.now(timezone.utc)
            summary_counts = {
                "total": total_targets,
                "processed": processed,
                "skipped_unchanged": skipped_unchanged,
                "failed": failed,
                "by_status": by_status,
            }
            if runs_col is not None:
                await runs_col.update_one(
                    {"run_id": actual_run_id},
                    {
                        "$set": {
                            "state": "cancelled",
                            "counts": summary_counts,
                            "current_step": "cancelled",
                            "current_step_label": "Đã hủy quét tinh tuyển theo yêu cầu.",
                            "heartbeat_at": finished_at,
                            "finished_at": finished_at,
                        }
                    },
                )
            return {
                "run_id": actual_run_id,
                "state": "cancelled",
                **summary_counts,
                "config_hash": cfg_hash,
            }

        # Step A: Determine which pages need Tier 1 computation vs can be reused
        page_t1: dict[str, dict[str, Any]] = {}
        page_bytes_cache: dict[str, bytes] = {}
        affected_mangas: set[str] = set()
        last_emit_ts = time.monotonic()

        if total_targets > 0:
            await _emit_progress(
                "loading_images",
                f"Đang nạp ảnh & tính chỉ số Tier 1 (0/{total_targets} trang)…",
                current=0,
                total=total_targets,
                pct=2,
            )

        for idx_t, t in enumerate(targets, 1):
            if await _should_cancel():
                return await _finish_cancelled()

            uid = t["page_uid"]
            existing = existing_map.get(uid)
            if (
                not force
                and existing is not None
                and not existing.get("is_stale")
                and existing.get("config_hash") == cfg_hash
                and int(existing.get("chapter_pages_revision", 0) or 0) == t["chapter_pages_revision"]
                and (not t["expected_sha256"] or existing.get("content_sha256") == t["expected_sha256"])
                and existing.get("status") != "PENDING"
            ):
                skipped_unchanged += 1
                st = str(existing.get("effective_status", "ELIGIBLE"))
                by_status[st] = by_status.get(st, 0) + 1
            else:
                obj_key = t["object_key"]
                if not obj_key or self.minio is None:
                    failed += 1
                else:
                    try:
                        raw_bytes, _ = await asyncio.to_thread(self.minio.get_object_stream, obj_key)
                    except Exception as exc:
                        logger.warning("Failed to fetch MinIO object %s for curation: %s", obj_key, exc)
                        failed += 1
                    else:
                        t1 = await asyncio.to_thread(
                            compute_tier1_stats,
                            raw_bytes,
                            thresholds=cfg,
                            expected_sha256=t["expected_sha256"],
                        )
                        page_t1[uid] = t1
                        if (t1.get("integrity") or {}).get("ok"):
                            page_bytes_cache[uid] = raw_bytes
                        affected_mangas.add(t["manga_id"])

            now_m = time.monotonic()
            if idx_t == 1 or idx_t == total_targets or idx_t % 3 == 0 or (now_m - last_emit_ts) >= 1.0:
                last_emit_ts = now_m
                step_pct = 2 + round((idx_t / max(1, total_targets)) * 23)
                await _emit_progress(
                    "loading_images",
                    f"Đang nạp ảnh & kiểm tra Tier 1 ({idx_t}/{total_targets} trang)…",
                    current=idx_t,
                    total=total_targets,
                    pct=step_pct,
                )
            await asyncio.sleep(0)

        # Step B: Run cur.t1_dedup per affected manga (combining existing + newly scanned pages)
        dedup_by_uid: dict[str, dict[str, Any]] = {}
        target_by_uid = {t["page_uid"]: t for t in targets}
        if affected_mangas:
            await _emit_progress(
                "dedup",
                f"Đang gom nhóm trùng lặp pHash cho {len(affected_mangas)} bộ manga…",
                current=0,
                total=len(affected_mangas),
                pct=26,
            )
        sorted_mangas = sorted(affected_mangas)
        for m_idx, mid in enumerate(sorted_mangas, 1):
            if await _should_cancel():
                return await _finish_cancelled()
            manga_pages_map: dict[str, dict[str, Any]] = {}
            if curation_col is not None:
                async for doc in curation_col.find({"manga_id": mid}):
                    t1_doc = doc.get("tier1") or {}
                    if not (t1_doc.get("integrity") or {}).get("ok", True):
                        continue
                    manga_pages_map[str(doc["page_uid"])] = {
                        "page_uid": str(doc["page_uid"]),
                        "manga_id": mid,
                        "chapter_id": str(doc.get("chapter_id", "")),
                        "page_number": int(doc.get("page_number", 1)),
                        "chapter_page_count": int(doc.get("chapter_page_count") or doc.get("page_number", 1)),
                        "sha256": doc.get("content_sha256"),
                        "phash64": (t1_doc.get("hash") or {}).get("phash64"),
                    }
            for uid, t1 in page_t1.items():
                t = target_by_uid[uid]
                if t["manga_id"] != mid:
                    continue
                if not (t1.get("integrity") or {}).get("ok", False):
                    continue
                manga_pages_map[uid] = {
                    "page_uid": uid,
                    "manga_id": mid,
                    "chapter_id": t["chapter_id"],
                    "page_number": t["page_number"],
                    "chapter_page_count": t["chapter_page_count"],
                    "sha256": t1["hash"]["sha256"],
                    "phash64": t1["hash"]["phash64"],
                }

            dedup_res = await asyncio.to_thread(
                build_manga_dedup_clusters,
                mid,
                list(manga_pages_map.values()),
                thresholds=cfg,
            )
            dedup_by_uid.update(extract_page_dedup_map(dedup_res))
            await _emit_progress(
                "dedup",
                f"Đã đối chiếu trùng lặp ({m_idx}/{len(sorted_mangas)} manga)…",
                current=m_idx,
                total=len(sorted_mangas),
                pct=26 + round((m_idx / max(1, len(sorted_mangas))) * 4),
            )

        # Step C: Tier 2 (layout + optional zero-shot + gated OCR) -> Tier 3 fusion -> upsert sf_page_curation
        now = datetime.now(timezone.utc)
        zs_units = [
            ExecutionUnit(unit_id=uid, page_uid=uid, image_bytes=page_bytes_cache[uid])
            for uid in page_t1
            if uid in page_bytes_cache
            and not (
                {r["rule"] for r in (page_t1[uid].get("rule_hits") or []) if r.get("fired")}
                & {"R_CORRUPT", "R_TOO_SMALL", "R_BLANK", "R_ASPECT"}
            )
        ]
        zeroshot_by_uid: dict[str, dict[str, Any]] = {}
        if zs_units:
            zs_total = len(zs_units)
            zs_batch_size = 8
            zs_done = 0
            await _emit_progress(
                "zeroshot_gpu",
                f"Đang kiểm tra / chạy phân loại SigLIP2 GPU (0/{zs_total} trang)…",
                current=0,
                total=zs_total,
                pct=31,
            )
            for i in range(0, zs_total, zs_batch_size):
                if await _should_cancel():
                    return await _finish_cancelled()
                sub_units = zs_units[i : i + zs_batch_size]
                sub_res = await run_zeroshot_batch(sub_units)
                if not sub_res and i == 0:
                    await _emit_progress(
                        "zeroshot_gpu",
                        "SigLIP2 GPU chưa cài checkpoint — bỏ qua nhánh zero-shot, dùng Layout + OCR.",
                        current=zs_total,
                        total=zs_total,
                        pct=60,
                    )
                    break
                zeroshot_by_uid.update(sub_res)
                zs_done = min(zs_total, i + len(sub_units))
                await _emit_progress(
                    "zeroshot_gpu",
                    f"SigLIP2 Zero-shot GPU ({zs_done}/{zs_total} trang)…",
                    current=zs_done,
                    total=zs_total,
                    pct=31 + round((zs_done / max(1, zs_total)) * 29),
                )

        layout_cache_by_sha: dict[str, dict[str, Any]] = {}
        ocr_text_cache_by_sha: dict[str, list[str]] = {}
        to_fuse_items = list(page_t1.items())
        fuse_total = len(to_fuse_items)
        last_fuse_emit = time.monotonic()

        if fuse_total > 0:
            await _emit_progress(
                "layout_ocr_fusion",
                f"Đang phân tích khung tranh, OCR & hợp nhất quy tắc (0/{fuse_total} trang)…",
                current=0,
                total=fuse_total,
                pct=61,
            )

        for idx_f, (uid, t1) in enumerate(to_fuse_items, 1):
            if await _should_cancel():
                return await _finish_cancelled()
            t = target_by_uid[uid]
            sha = t1["hash"]["sha256"]
            dedup_info = dedup_by_uid.get(
                uid,
                {
                    "exact_cluster_id": None,
                    "near_cluster_id": None,
                    "cluster_size": 1,
                    "cross_chapter_doc_freq": 1,
                    "edge_position_ratio": 0.0,
                    "is_credit_candidate": False,
                    "is_dup_in_chapter": False,
                },
            )
            rule_fired = {r["rule"] for r in (t1.get("rule_hits") or []) if r.get("fired")}
            hard_t1_stop = bool(rule_fired & {"R_CORRUPT", "R_TOO_SMALL", "R_BLANK", "R_ASPECT"})

            t2_zs = zeroshot_by_uid.get(uid)
            zs_margin = float(t2_zs["margin"]) if isinstance(t2_zs, dict) and t2_zs.get("margin") is not None else None

            if not hard_t1_stop and uid in page_bytes_cache:
                raw_bytes = page_bytes_cache[uid]
                t2_layout = layout_cache_by_sha.get(sha)
                if t2_layout is None:
                    t2_layout = await compute_tier2_layout(
                        raw_bytes,
                        page_number=t["page_number"],
                        reading_direction=t["reading_direction"],
                        db=self.db,
                        content_sha256=sha,
                    )
                    layout_cache_by_sha[sha] = t2_layout

                def _cached_ocr_or_run(img_arr, _sha=sha, _raw=raw_bytes):
                    if _sha in ocr_text_cache_by_sha:
                        return ocr_text_cache_by_sha[_sha]
                    from backend.services.vision.ocr.ppocr import ppocr_engine

                    res = ppocr_engine.recognize(img_arr)
                    lines = [s.text_raw for s in res.spans if getattr(s, "text_raw", None)]
                    ocr_text_cache_by_sha[_sha] = lines
                    return lines

                t2_ocr = await compute_ocr_lexicon(
                    raw_bytes,
                    page_number=t["page_number"],
                    chapter_page_count=t["chapter_page_count"],
                    layout=t2_layout,
                    dedup=dedup_info,
                    zeroshot_margin=zs_margin,
                    low_info_fired=("R_LOW_INFO" in rule_fired),
                    thresholds=cfg,
                    ocr_fn=_cached_ocr_or_run,
                )
            else:
                t2_layout = {}
                t2_ocr = {}

            fused = fuse_curation_signals(
                page_uid=uid,
                page_number=t["page_number"],
                chapter_page_count=t["chapter_page_count"],
                tier1=t1,
                dedup=dedup_info,
                layout=t2_layout,
                ocr_lexicon=t2_ocr,
                zeroshot=t2_zs,
                thresholds=cfg,
            )

            existing = existing_map.get(uid) or {}
            prev_override = existing.get("override")
            active_override: dict[str, Any] | None = None
            eff_status = fused["status"]
            eff_source = "computed"

            if isinstance(prev_override, dict) and prev_override.get("mode") in {"force_include", "force_exclude"}:
                ov_sha = prev_override.get("content_sha256") or existing.get("content_sha256")
                can_keep = ov_sha == sha and (
                    prev_override["mode"] == "force_exclude" or fused["status"] != "EXCLUDED_CORRUPT"
                )
                if can_keep:
                    active_override = prev_override
                    eff_status = "ELIGIBLE" if prev_override["mode"] == "force_include" else "EXCLUDED_MANUAL"
                    eff_source = "override"

            eff_eligible = eff_status == "ELIGIBLE"
            k_t1 = compute_idempotency_key(
                subject_digest=sha,
                stage_key="cur.t1_stats",
                stage_version=v_t1,
                config_hash=cfg_hash,
            )
            k_lay = compute_idempotency_key(
                subject_digest=sha,
                stage_key="cur.t2_layout",
                stage_version=v_lay,
                config_hash=cfg_hash,
                upstream_keys={"cur.t1_stats": k_t1},
            )
            k_ocr = compute_idempotency_key(
                subject_digest=sha,
                stage_key="cur.t2_ocr_lexicon",
                stage_version=v_ocr,
                config_hash=cfg_hash,
                upstream_keys={"cur.t1_stats": k_t1, "cur.t2_layout": k_lay},
            )
            k_fus = compute_idempotency_key(
                subject_digest=sha,
                stage_key="cur.t3_fusion",
                stage_version=v_fus,
                config_hash=cfg_hash,
                upstream_keys={"cur.t1_stats": k_t1, "cur.t2_layout": k_lay, "cur.t2_ocr_lexicon": k_ocr},
            )

            doc_to_store = {
                "page_uid": uid,
                "manga_id": t["manga_id"],
                "chapter_id": t["chapter_id"],
                "page_number": t["page_number"],
                "chapter_page_count": t["chapter_page_count"],
                "chapter_pages_revision": t["chapter_pages_revision"],
                "object_key": t["object_key"],
                "content_sha256": sha,
                "md5": t1["hash"]["md5"],
                "image": t1["image"],
                "tier1": t1,
                "dedup": dedup_info,
                "tier2": {
                    "layout": t2_layout,
                    "zeroshot": None,
                    "ocr_lexicon": t2_ocr,
                },
                "fusion": fused["fusion"],
                "status": fused["status"],
                "reasons": fused["reasons"],
                "flags": fused["flags"],
                "override": active_override,
                "effective_status": eff_status,
                "effective_eligible": eff_eligible,
                "eligibility_source": eff_source,
                "curation_version": curation_ver,
                "config_hash": cfg_hash,
                "stage_keys": {
                    "cur.t1_stats": k_t1,
                    "cur.t2_layout": k_lay,
                    "cur.t2_ocr_lexicon": k_ocr,
                    "cur.t3_fusion": k_fus,
                },
                "is_stale": False,
                "stale_reason": None,
                "updated_at": now,
            }

            if curation_col is not None:
                await curation_col.update_one(
                    {"page_uid": uid},
                    {"$set": doc_to_store, "$setOnInsert": {"created_at": now}},
                    upsert=True,
                )
            processed += 1
            by_status[eff_status] = by_status.get(eff_status, 0) + 1
            now_f = time.monotonic()
            if idx_f == fuse_total or idx_f % 2 == 0 or (now_f - last_fuse_emit) >= 1.0:
                last_fuse_emit = now_f
                fuse_pct = 61 + round((idx_f / max(1, fuse_total)) * 38)
                await _emit_progress(
                    "layout_ocr_fusion",
                    f"Phân tích Layout/OCR & chấm điểm ({idx_f}/{fuse_total} trang · hợp lệ: {by_status.get('ELIGIBLE', 0)}, review: {by_status.get('REVIEW', 0)})…",
                    current=idx_f,
                    total=fuse_total,
                    pct=min(99, fuse_pct),
                    extra={
                        "eligible": by_status.get("ELIGIBLE", 0),
                        "review": by_status.get("REVIEW", 0),
                        "blocked": sum(
                            cnt for st_k, cnt in by_status.items() if st_k not in {"ELIGIBLE", "REVIEW", "PENDING"}
                        ),
                    },
                )
            await asyncio.sleep(0)

        finished_at = datetime.now(timezone.utc)
        summary_counts = {
            "total": total_targets,
            "processed": processed,
            "skipped_unchanged": skipped_unchanged,
            "failed": failed,
            "by_status": by_status,
        }
        if runs_col is not None:
            await runs_col.update_one(
                {"run_id": actual_run_id},
                {
                    "$set": {
                        "state": "completed" if failed == 0 else "partial",
                        "counts": summary_counts,
                        "progress_pct": 100,
                        "current_step": "completed",
                        "current_step_label": f"Hoàn tất quét tinh tuyển ({total_targets} trang).",
                        "heartbeat_at": finished_at,
                        "finished_at": finished_at,
                    }
                },
                upsert=True,
            )

        try:
            await delete_cache_pattern("semantic:curation_summary:*")
            await delete_cache_pattern("semantic:selection_preview:*")
        except Exception:
            pass

        return {
            "run_id": actual_run_id,
            "state": "completed" if failed == 0 else "partial",
            **summary_counts,
            "config_hash": cfg_hash,
        }

    async def get_run(self, run_id: str) -> dict[str, Any] | None:
        runs_col = get_collection(self.db, "sf_curation_runs")
        if runs_col is None:
            return None
        doc = await runs_col.find_one({"run_id": run_id})
        if not doc:
            return None
        doc.pop("_id", None)
        for k in ("started_at", "finished_at", "heartbeat_at"):
            if k in doc:
                doc[k] = _iso_utc(doc[k])
        return doc

    async def apply_override(
        self,
        page_uid: str,
        *,
        mode: str | None,
        note: str = "",
        actor: str = "local_user",
        record_label_too: bool = True,
    ) -> dict[str, Any]:
        curation_col = get_collection(self.db, "sf_page_curation")
        if curation_col is None:
            raise CurationNotFoundError("Không tìm thấy collection sf_page_curation")
        doc = await curation_col.find_one({"page_uid": page_uid})
        if not doc:
            raise CurationNotFoundError(f"Trang {page_uid} chưa có bản ghi curation")

        raw_status = str(doc.get("status", "PENDING"))
        if mode == "force_include" and raw_status == "EXCLUDED_CORRUPT":
            raise CurationConflictError(
                "OVERRIDE_FORBIDDEN_CORRUPT",
                "Không thể ghi đè giữ lại trang bị hỏng bitstream (EXCLUDED_CORRUPT).",
                hint="Hãy thay thế tệp ảnh nguồn rồi quét lại curation.",
            )

        now = datetime.now(timezone.utc)
        old_eff = doc.get("effective_status", raw_status)
        sha = doc.get("content_sha256")
        if mode is None:
            override_obj = None
            new_eff = raw_status
            eff_source = "computed"
        else:
            override_obj = {
                "mode": mode,
                "by": actor,
                "at": now,
                "note": note,
                "content_sha256": sha,
            }
            new_eff = "ELIGIBLE" if mode == "force_include" else "EXCLUDED_MANUAL"
            eff_source = "override"

        eff_eligible = new_eff == "ELIGIBLE"
        await curation_col.update_one(
            {"page_uid": page_uid},
            {
                "$set": {
                    "override": override_obj,
                    "effective_status": new_eff,
                    "effective_eligible": eff_eligible,
                    "eligibility_source": eff_source,
                    "updated_at": now,
                }
            },
        )

        if record_label_too and mode is not None:
            labels_col = get_collection(self.db, "sf_labels")
            if labels_col is not None:
                await labels_col.insert_one(
                    {
                        "label_id": f"lbl-{uuid4().hex[:12]}",
                        "page_uid": page_uid,
                        "content_sha256": sha,
                        "label_type": "eligibility",
                        "split": "calibration",
                        "value": {
                            "label": "keep" if mode == "force_include" else "junk",
                            "junk_kind": None if mode == "force_include" else "manual_exclude",
                            "note": note,
                        },
                        "labeler": actor,
                        "source": "review_ui",
                        "at": now,
                    }
                )

        await _safe_audit(
            entity_id=page_uid,
            action="semantic.curation.override",
            field="effective_status",
            old_value=old_eff,
            new_value=new_eff,
            note=note,
            details={"mode": mode, "manga_id": doc.get("manga_id")},
            actor=actor,
        )

        try:
            await delete_cache_pattern("semantic:curation_summary:*")
            await delete_cache_pattern("semantic:selection_preview:*")
        except Exception:
            pass

        updated = await curation_col.find_one({"page_uid": page_uid})
        thumb_url = (
            self.minio.get_presigned_url(updated["object_key"])
            if (self.minio is not None and updated and updated.get("object_key"))
            else None
        )
        return _serialize_curation_dto(updated, thumb_url=thumb_url)

    async def record_label(
        self,
        page_uid: str,
        *,
        label: str,
        junk_kind: str | None = None,
        note: str = "",
        apply_override_too: bool = True,
        actor: str = "local_user",
    ) -> dict[str, Any]:
        curation_col = get_collection(self.db, "sf_page_curation")
        doc = await curation_col.find_one({"page_uid": page_uid}) if curation_col is not None else None
        if not doc:
            raise CurationNotFoundError(f"Trang {page_uid} chưa có bản ghi curation")

        if apply_override_too:
            ov_mode = "force_include" if label == "keep" else "force_exclude"
            try:
                dto = await self.apply_override(
                    page_uid,
                    mode=ov_mode,
                    note=note,
                    actor=actor,
                    record_label_too=False,
                )
            except CurationConflictError:
                dto = _serialize_curation_dto(doc)
        else:
            dto = _serialize_curation_dto(doc)

        now = datetime.now(timezone.utc)
        label_id = f"lbl-{uuid4().hex[:12]}"
        labels_col = get_collection(self.db, "sf_labels")
        if labels_col is not None:
            await labels_col.insert_one(
                {
                    "label_id": label_id,
                    "page_uid": page_uid,
                    "content_sha256": doc.get("content_sha256"),
                    "label_type": "eligibility",
                    "split": "calibration",
                    "value": {"label": label, "junk_kind": junk_kind, "note": note},
                    "labeler": actor,
                    "source": "review_ui",
                    "at": now,
                }
            )
        return {"label_id": label_id, "page": dto}

    async def get_summary(self, *, manga_id: str | None = None) -> dict[str, Any]:
        cache_key = f"semantic:curation_summary:{manga_id or 'all'}"
        cached = await get_cache(cache_key)
        if isinstance(cached, dict):
            return cached

        curation_col = get_collection(self.db, "sf_page_curation")
        chapters_col = get_collection(self.db, "chapters")

        curated_docs: list[dict[str, Any]] = []
        if curation_col is not None:
            q = {"manga_id": manga_id} if manga_id else {}
            curated_docs = await curation_col.find(
                q, {"effective_status": 1, "flags": 1, "is_stale": 1, "page_uid": 1}
            ).to_list(length=100000)

        by_status: dict[str, int] = {}
        by_flag: dict[str, int] = {}
        stale = 0
        for d in curated_docs:
            st = str(d.get("effective_status", "PENDING"))
            by_status[st] = by_status.get(st, 0) + 1
            for fl in d.get("flags") or []:
                by_flag[fl] = by_flag.get(fl, 0) + 1
            if d.get("is_stale"):
                stale += 1

        total_known_pages = len(curated_docs)
        if chapters_col is not None:
            cq = {"manga_id": manga_id} if manga_id else {}
            chap_docs = await chapters_col.find(cq, {"page_count": 1, "pages": 1}).to_list(length=50000)
            chapter_total = sum(int(c.get("page_count") or len(c.get("pages") or [])) for c in chap_docs)
            if chapter_total > total_known_pages:
                total_known_pages = chapter_total

        curated_non_pending = sum(cnt for st, cnt in by_status.items() if st != "PENDING")
        pending = max(0, total_known_pages - curated_non_pending)
        res = {
            "total": total_known_pages,
            "curated": curated_non_pending,
            "by_status": by_status,
            "by_flag": by_flag,
            "stale": stale,
            "pending": pending,
        }
        await set_cache(cache_key, res, ttl=60)
        return res

    async def list_pages(
        self,
        *,
        manga_id: str | None = None,
        chapter_id: str | None = None,
        status: str | None = None,
        flag: str | None = None,
        q: str | None = None,
        limit: int = 50,
        cursor: str | None = None,
    ) -> dict[str, Any]:
        curation_col = get_collection(self.db, "sf_page_curation")
        if curation_col is None:
            return {"items": [], "next_cursor": None, "total": 0}

        query: dict[str, Any] = {}
        if manga_id:
            query["manga_id"] = manga_id
        if chapter_id:
            query["chapter_id"] = chapter_id
        if status:
            query["effective_status"] = status
        if flag:
            query["flags"] = flag
        if q:
            query["page_uid"] = {"$regex": q, "$options": "i"}

        skip = int(cursor) if (cursor and cursor.isdigit()) else 0
        total = await curation_col.count_documents(query)
        docs = (
            await curation_col.find(query)
            .sort([("manga_id", 1), ("chapter_id", 1), ("page_number", 1)])
            .skip(skip)
            .limit(limit)
            .to_list(length=limit)
        )

        obj_keys = [d.get("object_key", "") for d in docs if d.get("object_key")]
        urls: dict[str, str] = {}
        if self.minio is not None and obj_keys:
            urls = self.minio.get_batch_presigned_urls(obj_keys)

        items = [_serialize_curation_dto(d, thumb_url=urls.get(d.get("object_key", ""))) for d in docs]
        next_cursor = str(skip + len(items)) if (skip + len(items)) < total else None
        return {"items": items, "next_cursor": next_cursor, "total": total}

    async def get_review_queue(
        self,
        *,
        strategy: str = "boundary",
        limit: int = 30,
        manga_id: str | None = None,
        seed: int = 42,
    ) -> dict[str, Any]:
        curation_col = get_collection(self.db, "sf_page_curation")
        labels_col = get_collection(self.db, "sf_labels")
        if curation_col is None:
            return {"items": [], "total_review": 0, "labels_count": 0}

        base_q: dict[str, Any] = {"manga_id": manga_id} if manga_id else {}
        review_q = {**base_q, "effective_status": "REVIEW"}
        reviews = (
            await curation_col.find(review_q).sort([("updated_at", -1)]).limit(limit * 2).to_list(length=limit * 2)
        )

        all_docs: list[dict[str, Any]] = []
        if strategy == "boundary":
            selected = reviews[:limit]
            if len(selected) < limit:
                extras = (
                    await curation_col.find({**base_q, "effective_status": {"$ne": "REVIEW"}})
                    .limit(limit * 3)
                    .to_list(length=limit * 3)
                )
                extras.sort(key=lambda d: abs(float((d.get("fusion") or {}).get("score", 0.5)) - 0.5))
                selected.extend(extras[: limit - len(selected)])
            all_docs = selected
        elif strategy == "stratified":
            buckets: dict[str, list[dict[str, Any]]] = {}
            async for d in curation_col.find(base_q).limit(1000):
                st = str(d.get("effective_status", "PENDING"))
                buckets.setdefault(st, []).append(d)
            per_bucket = max(1, limit // max(1, len(buckets)))
            rng = random.Random(seed)
            for st_docs in buckets.values():
                rng.shuffle(st_docs)
                all_docs.extend(st_docs[:per_bucket])
            all_docs = all_docs[:limit]
        else:  # random
            pool = await curation_col.find(base_q).limit(1000).to_list(length=1000)
            rng = random.Random(seed)
            rng.shuffle(pool)
            all_docs = pool[:limit]

        obj_keys = [d.get("object_key", "") for d in all_docs if d.get("object_key")]
        urls = self.minio.get_batch_presigned_urls(obj_keys) if (self.minio is not None and obj_keys) else {}
        items = [_serialize_curation_dto(d, thumb_url=urls.get(d.get("object_key", ""))) for d in all_docs]

        labels_count = 0
        if labels_col is not None:
            labels_count = await labels_col.count_documents({"label_type": "eligibility"})

        return {"items": items, "total_review": len(reviews), "labels_count": int(labels_count)}
