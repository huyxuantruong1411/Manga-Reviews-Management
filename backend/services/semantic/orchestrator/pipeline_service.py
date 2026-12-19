"""End-to-end Auto-Pipeline orchestrator (`Curation -> Static PageSet -> Extract -> Export`)."""

from __future__ import annotations

import asyncio
import contextlib
import copy
import inspect
import logging
import os
import pickle
from datetime import datetime, timezone
from typing import Any, Callable
from uuid import uuid4

from bson import ObjectId

from backend.config import settings
from backend.core.redis import delete_cache_pattern
from backend.models.semantic import CoordMode
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.curation.service import CurationService
from backend.services.semantic.export.record_assembler import PageRecordAndExportService
from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db
from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.selection.page_set_service import PageSetError, PageSetService
from backend.services.semantic.selection.resolver import SelectionResolver
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_pipeline")

FAST_CPU_PRESET_STAGES: tuple[str, ...] = (
    "bun.assemble",
    "vis.tone_motion",
    "txt.bubble_type",
    "txt.sfx",
    "cin.action_lines",
    "cin.pacing",
    "cin.shot_angle",
)
VLM_STAGE_KEYS: frozenset[str] = frozenset(
    {"vlm.page", "qa.vlm_consistency", "qa.grounding", "seq.coref", "seq.memory"}
)
MAX_PIPELINE_LOGS = 400
STALE_HEARTBEAT_SECONDS = 90
STALE_QUEUED_SECONDS = 45
PHASE_KEYS: tuple[str, ...] = ("curation", "page_set", "extract", "export")
PHASE_WEIGHTS: dict[str, int] = {
    "curation": 20,
    "page_set": 5,
    "extract": 65,
    "export": 10,
}


class PipelineError(Exception):
    def __init__(self, status_code: int, code: str, message: str, *, hint: str | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.hint = hint


class PipelineNotFoundError(PipelineError):
    def __init__(self, pipeline_id: str) -> None:
        super().__init__(404, "PIPELINE_NOT_FOUND", f"Không tìm thấy pipeline '{pipeline_id}'.")


def _stage_attr(stage: Any, field: str, default: str = "") -> str:
    if isinstance(stage, dict):
        return str(stage.get(field, default) or default)
    return str(getattr(stage, field, default) or default)


def _stage_requires_ok(stage: Any) -> bool:
    val = stage.get("requires_ok", True) if isinstance(stage, dict) else getattr(stage, "requires_ok", True)
    return val is not False


def _stage_requires_list(stage: Any) -> list[str]:
    val = stage.get("requires", []) if isinstance(stage, dict) else getattr(stage, "requires", [])
    return [str(x) for x in (val or []) if x]


def _transitive_missing_deps(
    stage_key: str,
    status_map: dict[str, str],
    explicit_requires: dict[str, list[str]] | None = None,
) -> list[str]:
    deps: set[str] = set()
    with contextlib.suppress(Exception):
        reg = get_stage_registry()
        if reg.has(stage_key):
            deps.update(reg.dependency_closure([stage_key], include_uses=False) - {stage_key})
    if explicit_requires:
        stack = list(explicit_requires.get(stage_key) or [])
        seen: set[str] = set()
        while stack:
            cur = stack.pop()
            if cur in seen or cur == stage_key:
                continue
            seen.add(cur)
            deps.add(cur)
            stack.extend(explicit_requires.get(cur) or [])
    return sorted(d for d in deps if d in status_map and status_map[d] not in {"ready", "degraded"})


def resolve_preset_stages(
    preset: str,
    capabilities_stages: list[Any],
    custom_stages: list[str] | None = None,
    *,
    vlm_backend: str = "off",
) -> list[str]:
    """Resolve user-chosen pipeline preset into concrete extract stage keys."""
    all_keys: list[str] = []
    status_map: dict[str, str] = {}
    requires_ok_map: dict[str, bool] = {}
    explicit_requires: dict[str, list[str]] = {}
    for st in capabilities_stages:
        k = _stage_attr(st, "key")
        if not k:
            continue
        all_keys.append(k)
        status_map[k] = _stage_attr(st, "status")
        requires_ok_map[k] = _stage_requires_ok(st)
        explicit_requires[k] = _stage_requires_list(st)

    runnable_set: set[str] = set()
    for k in all_keys:
        if status_map.get(k) not in {"ready", "degraded"}:
            continue
        if not requires_ok_map.get(k, True):
            continue
        if _transitive_missing_deps(k, status_map, explicit_requires):
            continue
        runnable_set.add(k)

    if preset == "bundle_only":
        return ["bun.assemble"] if (not all_keys or "bun.assemble" in runnable_set) else []
    if preset == "fast_cpu":
        return [k for k in FAST_CPU_PRESET_STAGES if k in runnable_set]
    if preset == "full_local_gpu":
        return [k for k in all_keys if k in runnable_set and not k.startswith("cur.") and k not in VLM_STAGE_KEYS]
    if preset == "full_with_vlm":
        base = [k for k in all_keys if k in runnable_set and not k.startswith("cur.") and k not in VLM_STAGE_KEYS]
        if vlm_backend != "off":
            all_set = set(all_keys)
            for vk in ("vlm.page", "qa.vlm_consistency", "qa.grounding", "seq.coref", "seq.memory"):
                if vk in all_set and vk not in base:
                    base.append(vk)
        return base
    if preset == "custom":
        seen: set[str] = set()
        out: list[str] = []
        for s in custom_stages or []:
            ks = s.strip()
            if ks and ks not in seen:
                seen.add(ks)
                out.append(ks)
        return out
    return []


def _serialize_value(val: Any) -> Any:
    if isinstance(val, datetime):
        dt = val if val.tzinfo is not None else val.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    if isinstance(val, ObjectId):
        return str(val)
    if isinstance(val, dict):
        return {str(k): _serialize_value(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_serialize_value(v) for v in val]
    return val


def _parse_utc(val: Any) -> datetime | None:
    if isinstance(val, datetime):
        return val if val.tzinfo is not None else val.replace(tzinfo=timezone.utc)
    if isinstance(val, str) and val.strip():
        s = val.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(s)
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def is_pid_alive(pid: int | None) -> bool:
    if not pid or int(pid) <= 0:
        return False
    pid_i = int(pid)
    if pid_i == os.getpid():
        return True
    if os.name == "nt":
        try:
            import ctypes

            k32 = ctypes.windll.kernel32
            handle = k32.OpenProcess(0x1000, False, pid_i)
            if not handle:
                return False
            try:
                exit_code = ctypes.c_ulong()
                if not k32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                    return False
                return int(exit_code.value) == 259
            finally:
                k32.CloseHandle(handle)
        except Exception:
            return False
    try:
        os.kill(pid_i, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def _clean_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(doc)
    out.pop("_id", None)
    return _serialize_value(out)


def _compute_overall_pct(phases: dict[str, Any]) -> int:
    total_w = 0
    weighted_sum = 0.0
    for key in PHASE_KEYS:
        ph = phases.get(key) or {}
        st = str(ph.get("state") or "pending")
        if st == "skipped":
            continue
        w = PHASE_WEIGHTS.get(key, 10)
        total_w += w
        if st in {"completed", "partial"}:
            pct = 100.0
        elif st == "waiting_review":
            pct = 100.0
        else:
            pct = float(ph.get("progress_pct") or 0.0)
        weighted_sum += w * max(0.0, min(100.0, pct))
    if total_w <= 0:
        return 100
    return round(weighted_sum / total_w)


def _initial_phase_doc(state: str = "pending") -> dict[str, Any]:
    return {
        "state": state,
        "progress_pct": 100 if state == "skipped" else 0,
        "started_at": None,
        "finished_at": None,
        "duration_ms": None,
        "message": "",
        "metrics": {},
        "batches": [],
    }


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _duration_ms(started_at: Any, finished_at: datetime) -> int | None:
    if not isinstance(started_at, datetime):
        return None
    s_dt = started_at if started_at.tzinfo is not None else started_at.replace(tzinfo=timezone.utc)
    f_dt = finished_at if finished_at.tzinfo is not None else finished_at.replace(tzinfo=timezone.utc)
    return max(0, int((f_dt - s_dt).total_seconds() * 1000))


class SemanticPipelineService:
    """Sequential, resumable backend orchestrator for end-to-end semantic pipelines."""

    def __init__(
        self,
        *,
        db: Any,
        minio_svc: Any | None = None,
        sem_settings: SemanticSettings | None = None,
        worker_manager: Any | None = None,
        curation_factory: Callable[..., Any] | None = None,
        resolver_factory: Callable[..., Any] | None = None,
        page_set_factory: Callable[..., Any] | None = None,
        planner_factory: Callable[..., Any] | None = None,
        executor_factory: Callable[..., Any] | None = None,
        export_factory: Callable[..., Any] | None = None,
    ) -> None:
        self.db = db
        self.minio = minio_svc
        self.sem = sem_settings or SemanticSettings.from_app_settings(settings)
        self.worker_manager = worker_manager
        self._curation_factory = curation_factory or (lambda db, minio_svc: CurationService(db=db, minio_svc=minio_svc))
        self._resolver_factory = resolver_factory or (
            lambda db, minio_svc, sem_settings: SelectionResolver(db=db, minio_svc=minio_svc, sem_settings=sem_settings)
        )
        self._page_set_factory = page_set_factory or (
            lambda db, minio_svc, sem_settings: PageSetService(db=db, minio_svc=minio_svc, sem_settings=sem_settings)
        )
        self._planner_factory = planner_factory or (
            lambda db, minio_svc, sem_settings: SemanticJobPlanner(
                db=db, minio_svc=minio_svc, sem_settings=sem_settings
            )
        )
        self._executor_factory = executor_factory or (
            lambda db, minio_svc: SemanticJobExecutor(db=db, minio_svc=minio_svc)
        )
        self._export_factory = export_factory or (
            lambda db, minio_svc, sem_settings=None: PageRecordAndExportService(db=db, minio_svc=minio_svc)
        )

    def _effective_sem_for_vlm(self, vlm_backend: str) -> SemanticSettings:
        if vlm_backend != "off" and vlm_backend != self.sem.vlm_backend:
            return self.sem.model_copy(update={"vlm_backend": vlm_backend})
        return self.sem

    async def _lookup_manga_title(self, manga_id: str | None) -> str | None:
        if not manga_id:
            return None
        mangas_col = get_collection(self.db, "mangas")
        if mangas_col is None:
            return None
        query: dict[str, Any]
        if ObjectId.is_valid(manga_id):
            query = {"$or": [{"_id": ObjectId(manga_id)}, {"_id": manga_id}]}
        else:
            query = {"_id": manga_id}
        doc = await mangas_col.find_one(query, {"title": 1})
        if doc and doc.get("title"):
            return str(doc["title"])
        return None

    async def _resolve_scope_manga_ids(self, manga_id: str | None, chapter_ids: list[str]) -> list[str]:
        if manga_id:
            return [manga_id]
        if not chapter_ids:
            return []
        chapters_col = get_collection(self.db, "chapters")
        if chapters_col is None:
            return []
        raw_ids: list[Any] = list(chapter_ids)
        for cid in chapter_ids:
            if ObjectId.is_valid(cid):
                raw_ids.append(ObjectId(cid))
        docs = await chapters_col.find({"_id": {"$in": raw_ids}}, {"manga_id": 1}).to_list(length=5000)
        seen: set[str] = set()
        out: list[str] = []
        for d in docs:
            mid = str(d.get("manga_id") or "").strip()
            if mid and mid not in seen:
                seen.add(mid)
                out.append(mid)
        return out

    @staticmethod
    def _build_selection_spec(
        *,
        manga_ids: list[str],
        chapter_ids: list[str],
        include_review: bool,
    ) -> dict[str, Any]:
        chap_sel: dict[str, Any] = {"mode": "ids", "ids": list(chapter_ids)} if chapter_ids else {"mode": "all"}
        return {
            "version": 1,
            "includes": [
                {
                    "type": "manga",
                    "manga_ids": list(manga_ids),
                    "chapters": chap_sel,
                    "pages": {"mode": "all"},
                }
            ],
            "eligibility": {
                "mode": "include_review" if include_review else "eligible_only",
                "honor_overrides": True,
            },
        }

    async def _append_log(
        self,
        pipeline_id: str,
        phase: str,
        level: str,
        message: str,
        data: dict[str, Any] | None = None,
    ) -> None:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            return
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            return
        seq = int(doc.get("log_seq") or 0) + 1
        logs = list(doc.get("logs") or [])
        entry: dict[str, Any] = {
            "seq": seq,
            "ts": _now_utc().isoformat(),
            "phase": phase,
            "level": level,
            "message": message,
        }
        if data:
            entry["data"] = _serialize_value(data)
        logs.append(entry)
        if len(logs) > MAX_PIPELINE_LOGS:
            logs = logs[-MAX_PIPELINE_LOGS:]
        now = _now_utc()
        await col.update_one(
            {"pipeline_id": pipeline_id},
            {"$set": {"log_seq": seq, "logs": logs, "updated_at": now, "heartbeat_at": now}},
        )
        try:
            from backend.services.semantic.orchestrator.events import get_event_broker

            await get_event_broker().emit_activity(
                source="pipeline",
                level=level,
                message=message,
                pipeline_id=pipeline_id,
                phase=phase,
                metrics=data,
            )
        except Exception:
            pass

    async def _update_doc(self, pipeline_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            return None
        updates_with_ts = {**updates, "updated_at": _now_utc()}
        await col.update_one({"pipeline_id": pipeline_id}, {"$set": updates_with_ts})
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is not None and "overall_progress_pct" not in updates:
            pct = _compute_overall_pct(doc.get("phases") or {})
            if pct != doc.get("overall_progress_pct"):
                await col.update_one({"pipeline_id": pipeline_id}, {"$set": {"overall_progress_pct": pct}})
                doc["overall_progress_pct"] = pct
        return doc

    async def _invalidate_curation_caches(self) -> None:
        try:
            await delete_cache_pattern("semantic:curation_summary:*")
            await delete_cache_pattern("semantic:selection_preview:*")
        except Exception:
            pass

    async def create_pipeline(
        self,
        payload: dict[str, Any],
        *,
        enqueue_fn: Callable[..., Any] | None = None,
    ) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineError(503, "DB_UNAVAILABLE", "Không kết nối được cơ sở dữ liệu.")

        manga_id = (str(payload.get("manga_id") or "").strip()) or None
        chapter_ids = [str(c).strip() for c in (payload.get("chapter_ids") or []) if str(c).strip()]
        if not manga_id and not chapter_ids:
            raise PipelineError(422, "INVALID_SCOPE", "Cần chọn ít nhất một bộ manga hoặc danh sách chương.")

        scope_manga_ids = await self._resolve_scope_manga_ids(manga_id, chapter_ids)
        if not scope_manga_ids:
            raise PipelineError(422, "INVALID_SCOPE", "Không tìm thấy manga tương ứng với các chương đã chọn.")
        if manga_id is None and len(scope_manga_ids) == 1:
            manga_id = scope_manga_ids[0]

        preset = str(payload.get("preset") or "fast_cpu")
        vlm_backend = str(payload.get("vlm_backend") or "off")
        external_confirmed = bool(payload.get("external_upload_confirmed", False))

        if preset == "full_with_vlm" and vlm_backend == "off":
            raise PipelineError(
                422,
                "VLM_BACKEND_REQUIRED",
                "Preset có VLM yêu cầu chọn Backend VLM (Gemini / Ollama / OpenAI-Compatible).",
            )
        if vlm_backend == "gemini" and not external_confirmed:
            raise PipelineError(
                412,
                "EXTERNAL_VLM_NOT_CONFIRMED",
                "Cần xác nhận cho phép gửi ảnh ra Gemini API trước khi chạy.",
            )
        if vlm_backend == "gemini" and not self.sem.vlm_allow_external_upload:
            raise PipelineError(
                412,
                "EXTERNAL_VLM_DISABLED",
                "Chính sách riêng tư đang chặn upload ảnh ra API ngoài.",
                hint="Vào Tab 8 → Cài đặt hệ thống để bật cho phép gửi ảnh ra VLM ngoài.",
            )

        effective_sem = self._effective_sem_for_vlm(vlm_backend)
        caps = await evaluate_capabilities_from_db(self.db, sem_settings=effective_sem)
        resolved_stages = resolve_preset_stages(
            preset,
            list(caps.stages),
            list(payload.get("stages") or []),
            vlm_backend=vlm_backend,
        )
        if not resolved_stages:
            raise PipelineError(
                422,
                "NO_RUNNABLE_STAGES",
                "Không có stage khả dụng nào phù hợp với preset đã chọn.",
                hint="Kiểm tra trạng thái model ở Tab 8 hoặc chọn preset Nhanh (CPU).",
            )
        if preset == "custom":
            status_map = {
                _stage_attr(st, "key"): _stage_attr(st, "status") for st in caps.stages if _stage_attr(st, "key")
            }
            explicit_req = {
                _stage_attr(st, "key"): _stage_requires_list(st) for st in caps.stages if _stage_attr(st, "key")
            }
            blocked: list[str] = []
            for sk in resolved_stages:
                if sk in status_map and status_map[sk] not in {"ready", "degraded"}:
                    blocked.append(f"{sk} ({status_map[sk]})")
                for dep in _transitive_missing_deps(sk, status_map, explicit_req):
                    blocked.append(f"{sk} cần {dep} ({status_map.get(dep, 'unavailable')})")
            if blocked:
                raise PipelineError(
                    412,
                    "EXTRACT_PRECONDITION_FAILED",
                    f"Một số stage đã chọn thiếu stage tiền đề hoặc model chưa sẵn sàng: {', '.join(blocked)}.",
                    hint="Bật VLM / cài model còn thiếu hoặc bỏ các stage phụ thuộc tương ứng.",
                )

        manga_title = (str(payload.get("manga_title") or "").strip()) or None
        if not manga_title and manga_id:
            manga_title = await self._lookup_manga_title(manga_id)

        pipeline_id = f"pipe-{uuid4().hex[:12]}"
        auto_export = bool(payload.get("auto_export", False))
        save_page_set = True if auto_export else bool(payload.get("save_page_set", True))
        run_curation = bool(payload.get("run_curation", True))
        now = _now_utc()

        initial_logs: list[dict[str, Any]] = []
        seq = 0
        if bool(payload.get("auto_start_worker", True)) and self.worker_manager is not None:
            try:
                status = await self.worker_manager.get_status(db=self.db, sem_settings=self.sem)
                redis_ready = bool((status.get("services") or {}).get("redis", status.get("redis_ok", True)))
                if not status.get("effective_running") and redis_ready:
                    self.worker_manager.start()
                    seq += 1
                    initial_logs.append(
                        {
                            "seq": seq,
                            "ts": now.isoformat(),
                            "phase": "system",
                            "level": "info",
                            "message": "Đã tự khởi động worker nền arq:semantic.",
                        }
                    )
            except Exception as exc:
                logger.warning("Auto-start worker check skipped: %s", exc)

        default_name = manga_title or (f"{len(chapter_ids)} chương" if chapter_ids else manga_id or pipeline_id)
        name = (str(payload.get("name") or "").strip()) or f"Auto: {default_name}"

        phases = {
            "curation": _initial_phase_doc("pending" if run_curation else "skipped"),
            "page_set": _initial_phase_doc("pending" if save_page_set else "skipped"),
            "extract": _initial_phase_doc("pending"),
            "export": _initial_phase_doc("pending" if auto_export else "skipped"),
        }

        seq += 1
        initial_logs.append(
            {
                "seq": seq,
                "ts": now.isoformat(),
                "phase": "system",
                "level": "info",
                "message": f"Đã xếp hàng Auto-Pipeline ({preset}, {len(resolved_stages)} stage).",
                "data": {"preset": preset, "stages_count": len(resolved_stages)},
            }
        )

        doc: dict[str, Any] = {
            "pipeline_id": pipeline_id,
            "name": name,
            "state": "queued",
            "manga_id": manga_id,
            "manga_ids": scope_manga_ids,
            "manga_title": manga_title or manga_id or "",
            "chapter_ids": chapter_ids,
            "preset": preset,
            "resolved_stages": resolved_stages,
            "config": {
                "run_curation": run_curation,
                "force_curation": bool(payload.get("force_curation", False)),
                "review_policy": str(payload.get("review_policy") or "eligible_only"),
                "review_pause_threshold": int(payload.get("review_pause_threshold") or 1),
                "save_page_set": save_page_set,
                "page_set_name": (str(payload.get("page_set_name") or "").strip()) or None,
                "freeze_page_set": bool(payload.get("freeze_page_set", False)),
                "context_policy": str(payload.get("context_policy") or "none"),
                "force_extract": bool(payload.get("force_extract", False)),
                "vlm_backend": vlm_backend,
                "external_upload_confirmed": external_confirmed,
                "auto_batch_vlm": bool(payload.get("auto_batch_vlm", True)),
                "auto_export": auto_export,
                "export_format": str(payload.get("export_format") or "jsonl"),
                "export_coords": str(payload.get("export_coords") or "normalized"),
                "include_vectors": bool(payload.get("include_vectors", False)),
            },
            "refs": {
                "curation_run_id": None,
                "page_set_id": None,
                "page_set_name": None,
                "job_ids": [],
                "active_job_id": None,
                "arq_job_id": None,
                "export_id": None,
                "export_files": [],
            },
            "phases": phases,
            "overall_progress_pct": _compute_overall_pct(phases),
            "control_signal": None,
            "review_gate_acknowledged": False,
            "worker_pid": None,
            "heartbeat_at": now,
            "current_step": None,
            "current_step_label": "",
            "error": None,
            "log_seq": seq,
            "logs": initial_logs,
            "created_at": now,
            "updated_at": now,
            "started_at": None,
            "finished_at": None,
        }
        await col.insert_one(doc)

        if enqueue_fn is None:
            from backend.tasks.semantic import enqueue_semantic_task

            enqueue_fn = enqueue_semantic_task

        arq_id = await enqueue_fn("run_semantic_pipeline", pipeline_id)
        if arq_id is None:
            await col.update_one(
                {"pipeline_id": pipeline_id},
                {
                    "$set": {
                        "state": "failed",
                        "error": "Redis / hàng đợi arq:semantic không khả dụng.",
                        "finished_at": _now_utc(),
                        "updated_at": _now_utc(),
                    }
                },
            )
            raise PipelineError(
                503,
                "QUEUE_UNAVAILABLE",
                "Redis / hàng đợi arq:semantic không khả dụng; không thể xếp hàng pipeline.",
            )

        await col.update_one({"pipeline_id": pipeline_id}, {"$set": {"refs.arq_job_id": str(arq_id)}})
        doc["refs"]["arq_job_id"] = str(arq_id)
        return _clean_doc(doc)

    @staticmethod
    def _annotate_stall(out: dict[str, Any]) -> dict[str, Any]:
        state = str(out.get("state") or "")
        hb_dt = _parse_utc(
            out.get("heartbeat_at") or out.get("updated_at") or out.get("started_at") or out.get("created_at")
        )
        secs = max(0, int((_now_utc() - hb_dt).total_seconds())) if hb_dt else None
        out["seconds_since_heartbeat"] = secs
        is_stalled = False
        stall_reason: str | None = None
        worker_pid = out.get("worker_pid")
        if state == "running":
            if isinstance(worker_pid, int) and worker_pid > 0 and not is_pid_alive(worker_pid):
                is_stalled = True
                stall_reason = (
                    f"Worker PID {worker_pid} đã ngừng hoạt động giữa chừng (khóa ARQ có thể đang bị kẹt trong Redis)."
                )
            elif secs is not None and secs >= STALE_HEARTBEAT_SECONDS:
                is_stalled = True
                stall_reason = (
                    f"Không có nhịp tim mới trong {secs}s — tiến trình có thể bị treo hoặc mất kết nối worker."
                )
        elif state == "queued" and secs is not None and secs >= STALE_QUEUED_SECONDS:
            is_stalled = True
            stall_reason = f"Pipeline chờ trong hàng đợi đã {secs}s nhưng worker chưa nhận chạy."
        out["is_stalled"] = is_stalled
        out["stall_reason"] = stall_reason
        return out

    async def list_pipelines(
        self,
        *,
        state: str | None = None,
        manga_id: str | None = None,
        limit: int = 30,
    ) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            return {"items": [], "total": 0}
        q: dict[str, Any] = {}
        if state:
            q["state"] = state
        if manga_id:
            q["manga_id"] = manga_id
        docs = await col.find(q).sort([("created_at", -1)]).limit(limit).to_list(length=limit)
        items: list[dict[str, Any]] = []
        for raw in docs:
            cleaned = self._annotate_stall(_clean_doc(raw))
            logs = cleaned.get("logs") or []
            cleaned["log_count"] = len(logs)
            cleaned["logs"] = logs[-5:]
            items.append(cleaned)
        return {"items": items, "total": len(items)}

    async def get_pipeline(self, pipeline_id: str) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)

        out = self._annotate_stall(_clean_doc(doc))
        out["log_count"] = len(out.get("logs") or [])
        state = str(out.get("state") or "")
        if state not in {"running", "paused"}:
            return out

        phases = dict(out.get("phases") or {})
        refs = out.get("refs") or {}

        cur_id = refs.get("curation_run_id")
        if cur_id and (phases.get("curation") or {}).get("state") == "running":
            runs_col = get_collection(self.db, "sf_curation_runs")
            if runs_col is not None:
                cur_doc = await runs_col.find_one({"run_id": cur_id})
                if cur_doc is not None:
                    counts = dict(cur_doc.get("counts") or {})
                    total = int(counts.get("total") or 0)
                    done = int(counts.get("processed") or 0) + int(counts.get("skipped_unchanged") or 0)
                    raw_pct = cur_doc.get("progress_pct")
                    pct = (
                        int(raw_pct)
                        if isinstance(raw_pct, (int, float))
                        else (round((done / total) * 100) if total > 0 else 0)
                    )
                    cur_metrics = {
                        **((phases.get("curation") or {}).get("metrics") or {}),
                        **counts,
                        "current_step": cur_doc.get("current_step"),
                        "current_step_label": cur_doc.get("current_step_label"),
                        "ms_per_page": cur_doc.get("ms_per_page"),
                        "eta_seconds": cur_doc.get("eta_seconds"),
                    }
                    phases["curation"] = {
                        **(phases.get("curation") or {}),
                        "progress_pct": min(99, max(0, pct)),
                        "message": str(
                            cur_doc.get("current_step_label") or (phases.get("curation") or {}).get("message") or ""
                        ),
                        "metrics": cur_metrics,
                    }
                    if cur_doc.get("current_step"):
                        out["current_step"] = cur_doc.get("current_step")
                    if cur_doc.get("current_step_label"):
                        out["current_step_label"] = cur_doc.get("current_step_label")
                    if cur_doc.get("heartbeat_at"):
                        hb_c = _parse_utc(cur_doc.get("heartbeat_at"))
                        hb_p = _parse_utc(out.get("heartbeat_at"))
                        if hb_c and (hb_p is None or hb_c > hb_p):
                            out["heartbeat_at"] = hb_c.isoformat()
                            self._annotate_stall(out)

        job_ids = list(refs.get("job_ids") or [])
        if job_ids and (phases.get("extract") or {}).get("state") in {"running", "paused"}:
            jobs_col = get_collection(self.db, "sf_jobs")
            if jobs_col is not None:
                live_batches: list[dict[str, Any]] = []
                total_units = 0
                done_units = 0
                for jid in job_ids:
                    jdoc = await jobs_col.find_one({"job_id": jid})
                    if jdoc is None:
                        continue
                    tots = jdoc.get("totals") or {}
                    prog = jdoc.get("progress") or {}
                    u_tot = max(0, int(tots.get("units_total") or 0))
                    u_done = max(0, int(prog.get("done") or 0))
                    u_reused = max(0, int(prog.get("reused") or tots.get("units_reused") or 0))
                    u_fail = max(0, int(prog.get("failed") or 0))
                    total_units += max(1, u_tot)
                    done_units += min(max(1, u_tot), u_done + u_reused)
                    live_batches.append(
                        {
                            "job_id": str(jdoc.get("job_id", jid)),
                            "name": str(jdoc.get("name") or jid),
                            "state": str(jdoc.get("state") or "queued"),
                            "done": u_done,
                            "reused": u_reused,
                            "failed": u_fail,
                            "total": u_tot,
                            "active_stage": jdoc.get("active_stage"),
                        }
                    )
                    if jdoc.get("active_stage") and str(jdoc.get("state")) == "running":
                        out["current_step"] = str(jdoc.get("active_stage"))
                        active_p = jdoc.get("active_page_uid") or ""
                        out["current_step_label"] = (
                            f"Stage {jdoc.get('active_stage')} ({active_p})"
                            if active_p
                            else f"Đang chạy stage {jdoc.get('active_stage')}"
                        )
                if live_batches:
                    ext_pct = round((done_units / max(1, total_units)) * 100)
                    phases["extract"] = {
                        **(phases.get("extract") or {}),
                        "batches": live_batches,
                        "progress_pct": min(99, max(0, ext_pct))
                        if (phases.get("extract") or {}).get("state") == "running"
                        else int((phases.get("extract") or {}).get("progress_pct") or 0),
                    }

        out["phases"] = phases
        out["overall_progress_pct"] = _compute_overall_pct(phases)
        return out

    async def _check_control_stop(self, pipeline_id: str, phase_key: str) -> str | None:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            return None
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            return "cancel"
        sig = doc.get("control_signal")
        if sig not in {"pause", "cancel"}:
            return None

        target_state = "paused" if sig == "pause" else "cancelled"
        phases = copy.deepcopy(doc.get("phases") or {})
        ph = dict(phases.get(phase_key) or _initial_phase_doc())
        ph["state"] = target_state
        phases[phase_key] = ph
        now = _now_utc()
        updates: dict[str, Any] = {
            "state": target_state,
            "phases": phases,
            "control_signal": None,
            "refs.active_job_id": None,
        }
        if target_state == "cancelled":
            updates["finished_at"] = now
        await self._update_doc(pipeline_id, updates)
        await self._append_log(
            pipeline_id,
            phase_key,
            "warn" if target_state == "cancelled" else "info",
            "Đã tạm dừng pipeline theo yêu cầu." if target_state == "paused" else "Pipeline đã được hủy.",
        )
        return target_state

    async def _count_stale_curation(self, scope_manga_ids: list[str], chapter_ids: list[str]) -> int:
        cur_col = get_collection(self.db, "sf_page_curation")
        if cur_col is None:
            return 0
        q: dict[str, Any] = {"is_stale": True}
        if chapter_ids:
            q["chapter_id"] = {"$in": chapter_ids}
        elif scope_manga_ids:
            q["manga_id"] = {"$in": scope_manga_ids}
        docs = await cur_col.find(q, {"page_uid": 1}).to_list(length=50000)
        return len(docs)

    async def run_pipeline(self, pipeline_id: str) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)

        if doc.get("state") in {"completed", "cancelled", "waiting_review"}:
            return _clean_doc(doc)

        run_started_at = doc.get("started_at") or _now_utc()
        await self._update_doc(
            pipeline_id,
            {
                "state": "running",
                "started_at": run_started_at,
                "worker_pid": os.getpid(),
                "heartbeat_at": _now_utc(),
                "error": None,
            },
        )
        doc = await col.find_one({"pipeline_id": pipeline_id}) or doc
        cfg = dict(doc.get("config") or {})
        refs = dict(doc.get("refs") or {})
        phases = copy.deepcopy(doc.get("phases") or {})
        scope_manga_ids = list(doc.get("manga_ids") or ([doc["manga_id"]] if doc.get("manga_id") else []))
        chapter_ids = list(doc.get("chapter_ids") or [])
        resolved_stages = list(doc.get("resolved_stages") or [])
        vlm_backend = str(cfg.get("vlm_backend") or "off")
        effective_sem = self._effective_sem_for_vlm(vlm_backend)

        curation_svc = self._curation_factory(db=self.db, minio_svc=self.minio)
        resolver = self._resolver_factory(db=self.db, minio_svc=self.minio, sem_settings=effective_sem)
        page_set_svc = self._page_set_factory(db=self.db, minio_svc=self.minio, sem_settings=effective_sem)
        planner = self._planner_factory(db=self.db, minio_svc=self.minio, sem_settings=effective_sem)
        executor = self._executor_factory(db=self.db, minio_svc=self.minio)
        export_svc = self._export_factory(db=self.db, minio_svc=self.minio, sem_settings=effective_sem)

        async def _heartbeat_loop() -> None:
            while True:
                await asyncio.sleep(5.0)
                with contextlib.suppress(Exception):
                    await col.update_one(
                        {"pipeline_id": pipeline_id, "state": "running"},
                        {"$set": {"heartbeat_at": _now_utc(), "worker_pid": os.getpid()}},
                    )

        hb_task = asyncio.create_task(_heartbeat_loop())
        current_phase = "curation"
        try:
            # ----------------------------------------------------------------
            # Phase 1: Curation
            # ----------------------------------------------------------------
            cur_phase = dict(phases.get("curation") or _initial_phase_doc())
            if cur_phase.get("state") not in {"completed", "skipped"}:
                if await self._check_control_stop(pipeline_id, "curation") is not None:
                    return await self.get_pipeline(pipeline_id)

                p1_start = _now_utc()
                cur_phase["state"] = "running"
                cur_phase["started_at"] = p1_start
                cur_phase["progress_pct"] = 0
                phases["curation"] = cur_phase
                await self._update_doc(pipeline_id, {"phases": phases})

                spec_elig_check = self._build_selection_spec(
                    manga_ids=scope_manga_ids,
                    chapter_ids=chapter_ids,
                    include_review=False,
                )
                need_scan = bool(cfg.get("force_curation", False))
                existing_preview: dict[str, Any] | None = None
                if not need_scan:
                    existing_preview = await resolver.preview(spec_elig_check, use_cache=False)
                    tots = existing_preview.get("totals") or {}
                    stale_cnt = await self._count_stale_curation(scope_manga_ids, chapter_ids)
                    matched = int(tots.get("matched") or 0)
                    not_cur = int(tots.get("not_curated") or 0)
                    if matched == 0 or not_cur > 0 or stale_cnt > 0:
                        need_scan = True

                if need_scan:
                    cur_run_id = f"cur-{uuid4().hex[:12]}"
                    runs_col = get_collection(self.db, "sf_curation_runs")
                    curation_scope: dict[str, Any] = (
                        {"chapter_ids": chapter_ids} if chapter_ids else {"manga_ids": scope_manga_ids}
                    )
                    if runs_col is not None:
                        await runs_col.update_one(
                            {"run_id": cur_run_id},
                            {
                                "$set": {
                                    "run_id": cur_run_id,
                                    "kind": "scan",
                                    "scope": curation_scope,
                                    "state": "queued",
                                    "counts": {
                                        "total": 0,
                                        "processed": 0,
                                        "skipped_unchanged": 0,
                                        "failed": 0,
                                    },
                                    "started_at": _now_utc(),
                                    "finished_at": None,
                                }
                            },
                            upsert=True,
                        )
                    refs["curation_run_id"] = cur_run_id
                    await self._update_doc(pipeline_id, {"refs": refs})
                    await self._append_log(
                        pipeline_id,
                        "curation",
                        "info",
                        f"Bắt đầu quét tinh tuyển ({cur_run_id})…",
                        {"curation_run_id": cur_run_id},
                    )
                    last_logged_step: str | None = None

                    async def _on_curation_progress(prog_payload: dict[str, Any]) -> None:
                        nonlocal last_logged_step
                        step_k = str(prog_payload.get("step") or "")
                        step_lbl = str(prog_payload.get("label") or "")
                        cur_phase["progress_pct"] = int(prog_payload.get("progress_pct") or 0)
                        cur_phase["message"] = step_lbl
                        cur_phase["metrics"] = {
                            **dict(cur_phase.get("metrics") or {}),
                            "total": int(prog_payload.get("total") or cur_phase.get("metrics", {}).get("total") or 0),
                            "processed": int(prog_payload.get("processed") or 0),
                            "skipped_unchanged": int(prog_payload.get("skipped_unchanged") or 0),
                            "failed": int(prog_payload.get("failed") or 0),
                            "eligible": int(prog_payload.get("eligible") or 0),
                            "review": int(prog_payload.get("review") or 0),
                            "blocked": int(prog_payload.get("blocked") or 0),
                            "current_step": step_k,
                            "current_step_label": step_lbl,
                            "ms_per_page": prog_payload.get("ms_per_page"),
                            "eta_seconds": prog_payload.get("eta_seconds"),
                        }
                        phases["curation"] = cur_phase
                        await self._update_doc(
                            pipeline_id,
                            {
                                "phases": phases,
                                "heartbeat_at": _now_utc(),
                                "current_step": step_k,
                                "current_step_label": step_lbl,
                            },
                        )
                        if step_k and step_k != last_logged_step:
                            last_logged_step = step_k
                            await self._append_log(
                                pipeline_id,
                                "curation",
                                "info",
                                step_lbl,
                                {
                                    "step": step_k,
                                    "progress_pct": cur_phase["progress_pct"],
                                    "ms_per_page": prog_payload.get("ms_per_page"),
                                },
                            )

                    async def _check_curation_cancel() -> bool:
                        d_now = await col.find_one({"pipeline_id": pipeline_id}, {"control_signal": 1})
                        return bool(d_now and d_now.get("control_signal") in {"pause", "cancel"})

                    scan_kwargs: dict[str, Any] = {
                        "force": bool(cfg.get("force_curation", False)),
                        "what_if": False,
                        "run_id": cur_run_id,
                    }
                    scan_sig = inspect.signature(curation_svc.scan_scope)
                    if "progress_cb" in scan_sig.parameters:
                        scan_kwargs["progress_cb"] = _on_curation_progress
                    if "cancel_check" in scan_sig.parameters:
                        scan_kwargs["cancel_check"] = _check_curation_cancel

                    scan_res = await curation_svc.scan_scope(curation_scope, **scan_kwargs)
                    if await self._check_control_stop(pipeline_id, "curation") is not None:
                        return await self.get_pipeline(pipeline_id)
                    if str((scan_res or {}).get("state") or "") == "cancelled":
                        await self._update_doc(
                            pipeline_id,
                            {"state": "cancelled", "finished_at": _now_utc(), "control_signal": None},
                        )
                        return await self.get_pipeline(pipeline_id)
                    post_preview = await resolver.preview(spec_elig_check, use_cache=False)
                    post_tots = post_preview.get("totals") or {}
                    p1_end = _now_utc()
                    cur_phase["finished_at"] = p1_end
                    cur_phase["duration_ms"] = _duration_ms(p1_start, p1_end)
                    cur_phase["progress_pct"] = 100
                    cur_phase["metrics"] = {
                        "total": int(scan_res.get("total") or post_tots.get("matched") or 0),
                        "processed": int(scan_res.get("processed") or 0),
                        "skipped_unchanged": int(scan_res.get("skipped_unchanged") or 0),
                        "failed": int(scan_res.get("failed") or 0),
                        "by_status": dict(scan_res.get("by_status") or {}),
                        "eligible": int(post_tots.get("selectable") or 0),
                        "review": int(post_tots.get("review") or 0),
                        "blocked": int(post_tots.get("blocked") or 0),
                    }
                    cur_phase["message"] = (
                        f"Đã quét {cur_phase['metrics']['total']} trang: "
                        f"{cur_phase['metrics']['eligible']} hợp lệ, "
                        f"{cur_phase['metrics']['review']} REVIEW."
                    )
                    await self._append_log(pipeline_id, "curation", "info", cur_phase["message"], cur_phase["metrics"])
                else:
                    tots = (existing_preview or {}).get("totals") or {}
                    p1_end = _now_utc()
                    cur_phase["finished_at"] = p1_end
                    cur_phase["duration_ms"] = _duration_ms(p1_start, p1_end)
                    cur_phase["progress_pct"] = 100
                    cur_phase["metrics"] = {
                        "total": int(tots.get("matched") or 0),
                        "processed": 0,
                        "skipped_unchanged": int(tots.get("matched") or 0),
                        "failed": 0,
                        "eligible": int(tots.get("selectable") or 0),
                        "review": int(tots.get("review") or 0),
                        "blocked": int(tots.get("blocked") or 0),
                    }
                    cur_phase["message"] = (
                        f"Bỏ qua quét tinh tuyển: toàn bộ {cur_phase['metrics']['total']} trang đã hợp lệ & mới nhất."
                    )
                    await self._append_log(pipeline_id, "curation", "info", cur_phase["message"], cur_phase["metrics"])

                doc = await col.find_one({"pipeline_id": pipeline_id}) or doc
                raw_review = cur_phase["metrics"].get("review")
                review_count = raw_review if isinstance(raw_review, int) else 0
                if (
                    str(cfg.get("review_policy")) == "pause_if_review"
                    and not bool(doc.get("review_gate_acknowledged", False))
                    and review_count >= int(cfg.get("review_pause_threshold") or 1)
                ):
                    cur_phase["state"] = "waiting_review"
                    phases["curation"] = cur_phase
                    await self._update_doc(
                        pipeline_id,
                        {
                            "state": "waiting_review",
                            "phases": phases,
                            "overall_progress_pct": _compute_overall_pct(phases),
                        },
                    )
                    await self._append_log(
                        pipeline_id,
                        "curation",
                        "warn",
                        f"Phát hiện {review_count} trang REVIEW (>= ngưỡng). Tạm dừng chờ bạn duyệt hoặc xác nhận tiếp tục.",
                        {"review": review_count},
                    )
                    return await self.get_pipeline(pipeline_id)

                cur_phase["state"] = "completed"
                phases["curation"] = cur_phase
                await self._update_doc(pipeline_id, {"phases": phases})

            # ----------------------------------------------------------------
            # Phase 2: Resolve Selection & Save Static PageSet
            # ----------------------------------------------------------------
            current_phase = "page_set"
            if await self._check_control_stop(pipeline_id, "page_set") is not None:
                return await self.get_pipeline(pipeline_id)

            doc = await col.find_one({"pipeline_id": pipeline_id}) or doc
            cfg = dict(doc.get("config") or {})
            refs = dict(doc.get("refs") or {})
            include_review = str(cfg.get("review_policy") or "eligible_only") == "include_review"

            p2_start = _now_utc()
            ps_phase = dict(phases.get("page_set") or _initial_phase_doc())
            ps_already_done = ps_phase.get("state") == "completed" and bool(refs.get("page_set_id"))

            full_spec = self._build_selection_spec(
                manga_ids=scope_manga_ids,
                chapter_ids=chapter_ids,
                include_review=include_review,
            )
            full_preview = await resolver.preview(full_spec, use_cache=False)
            selected_uids: list[str] = list(full_preview.get("selectable_page_uids") or [])

            if not selected_uids:
                p2_end = _now_utc()
                ps_phase.update(
                    {
                        "state": "failed",
                        "progress_pct": 0,
                        "started_at": ps_phase.get("started_at") or p2_start,
                        "finished_at": p2_end,
                        "duration_ms": _duration_ms(p2_start, p2_end),
                        "message": "Không có trang hợp lệ (NO_ELIGIBLE_PAGES) để trích xuất.",
                    }
                )
                phases["page_set"] = ps_phase
                err_msg = "Không có trang hợp lệ sau tinh tuyển (NO_ELIGIBLE_PAGES). Hãy kiểm tra lại trạng thái trang ở Tab 1."
                await self._update_doc(
                    pipeline_id,
                    {"state": "failed", "phases": phases, "error": err_msg, "finished_at": p2_end},
                )
                await self._append_log(pipeline_id, "page_set", "error", err_msg, full_preview.get("totals"))
                return await self.get_pipeline(pipeline_id)

            if ps_already_done:
                await self._append_log(
                    pipeline_id,
                    "page_set",
                    "info",
                    f"Tái sử dụng tập trang đã lưu '{refs.get('page_set_name') or refs.get('page_set_id')}' ({len(selected_uids)} trang).",
                )
            elif bool(cfg.get("save_page_set", True)):
                ps_phase["state"] = "running"
                ps_phase["started_at"] = p2_start
                phases["page_set"] = ps_phase
                await self._update_doc(pipeline_id, {"phases": phases})

                ps_name = cfg.get("page_set_name") or f"auto-{pipeline_id[-6:]}"
                try:
                    created_ps = await page_set_svc.create_set(
                        name=ps_name,
                        description=f"Auto-Pipeline {pipeline_id}",
                        kind="static",
                        spec=full_preview.get("spec_normalized"),
                        page_uids=selected_uids,
                        freeze=bool(cfg.get("freeze_page_set", False)),
                        tags=["auto-pipeline"],
                    )
                except PageSetError:
                    ps_name = f"{ps_name}-{pipeline_id[-4:]}"
                    created_ps = await page_set_svc.create_set(
                        name=ps_name,
                        description=f"Auto-Pipeline {pipeline_id}",
                        kind="static",
                        spec=full_preview.get("spec_normalized"),
                        page_uids=selected_uids,
                        freeze=bool(cfg.get("freeze_page_set", False)),
                        tags=["auto-pipeline"],
                    )
                p2_end = _now_utc()
                refs["page_set_id"] = str(created_ps["set_id"])
                refs["page_set_name"] = str(created_ps.get("name") or ps_name)
                ps_phase.update(
                    {
                        "state": "completed",
                        "progress_pct": 100,
                        "finished_at": p2_end,
                        "duration_ms": _duration_ms(p2_start, p2_end),
                        "message": f"Đã lưu tập trang tĩnh '{refs['page_set_name']}' ({len(selected_uids)} trang).",
                        "metrics": {
                            "selected_count": len(selected_uids),
                            "frozen": bool(cfg.get("freeze_page_set", False)),
                            "page_set_id": refs["page_set_id"],
                        },
                    }
                )
                phases["page_set"] = ps_phase
                await self._update_doc(pipeline_id, {"refs": refs, "phases": phases})
                await self._append_log(pipeline_id, "page_set", "info", ps_phase["message"], ps_phase["metrics"])
            else:
                ps_phase.update(
                    {
                        "state": "skipped",
                        "progress_pct": 100,
                        "message": f"Không lưu tập trang riêng ({len(selected_uids)} trang khả dụng).",
                        "metrics": {"selected_count": len(selected_uids)},
                    }
                )
                phases["page_set"] = ps_phase
                await self._update_doc(pipeline_id, {"phases": phases})

            # ----------------------------------------------------------------
            # Phase 3: Extract (Single or Multi-Batch)
            # ----------------------------------------------------------------
            current_phase = "extract"
            if await self._check_control_stop(pipeline_id, "extract") is not None:
                return await self.get_pipeline(pipeline_id)

            ext_phase = dict(phases.get("extract") or _initial_phase_doc())
            if ext_phase.get("state") != "completed":
                p3_start = ext_phase.get("started_at") or _now_utc()
                uses_vlm = any(s in VLM_STAGE_KEYS for s in resolved_stages) and vlm_backend != "off"
                batch_limit = max(1, effective_sem.max_pages_per_job)
                if uses_vlm and bool(cfg.get("auto_batch_vlm", True)):
                    batch_limit = min(batch_limit, max(1, effective_sem.vlm_max_pages_per_job))

                uid_batches = [selected_uids[i : i + batch_limit] for i in range(0, len(selected_uids), batch_limit)]
                ext_phase["state"] = "running"
                ext_phase["started_at"] = p3_start
                phases["extract"] = ext_phase
                await self._update_doc(pipeline_id, {"phases": phases})
                await self._append_log(
                    pipeline_id,
                    "extract",
                    "info",
                    f"Bắt đầu trích xuất {len(selected_uids)} trang qua {len(uid_batches)} lô ({len(resolved_stages)} stage).",
                    {"total_pages": len(selected_uids), "batches_total": len(uid_batches), "batch_limit": batch_limit},
                )

                existing_job_ids: list[str] = list(refs.get("job_ids") or [])
                batches_summary: list[dict[str, Any]] = []
                any_partial = False

                for idx, batch_uids in enumerate(uid_batches):
                    if await self._check_control_stop(pipeline_id, "extract") is not None:
                        return await self.get_pipeline(pipeline_id)

                    jid: str
                    job_state: str
                    if idx < len(existing_job_ids):
                        jid = existing_job_ids[idx]
                        jdoc = await executor.get_job(jid)
                        job_state = str(jdoc.get("state") or "queued")
                        if job_state == "completed":
                            prog = jdoc.get("progress") or {}
                            tots = jdoc.get("totals") or {}
                            batches_summary.append(
                                {
                                    "job_id": jid,
                                    "name": str(jdoc.get("name") or jid),
                                    "state": "completed",
                                    "done": int(prog.get("done") or 0),
                                    "reused": int(prog.get("reused") or tots.get("units_reused") or 0),
                                    "failed": int(prog.get("failed") or 0),
                                    "total": int(tots.get("units_total") or 0),
                                }
                            )
                            continue
                        if job_state == "paused":
                            await executor.resume_job(jid)
                        elif job_state in {"failed", "partial", "cancelled"}:
                            await executor.retry_failed_units(jid)
                        refs["active_job_id"] = jid
                        await self._update_doc(pipeline_id, {"refs": refs})
                        res_job = await executor.run_job(jid)
                        job_state = str((res_job or {}).get("state") or (await executor.get_job(jid)).get("state"))
                    else:
                        batch_name = (
                            f"{doc.get('name', pipeline_id)} [Lô {idx + 1}/{len(uid_batches)}]"
                            if len(uid_batches) > 1
                            else str(doc.get("name") or pipeline_id)
                        )
                        batch_spec = {
                            "version": 1,
                            "includes": [{"type": "page_uids", "ids": batch_uids}],
                            "eligibility": {
                                "mode": "include_review" if include_review else "eligible_only",
                                "honor_overrides": True,
                            },
                        }
                        plan = await planner.plan_job(
                            selection_spec=batch_spec,
                            stages_requested=resolved_stages,
                            name=batch_name,
                            options={
                                "context_policy": str(cfg.get("context_policy") or "none"),
                                "force": bool(cfg.get("force_extract", False)),
                                "include_review": include_review,
                                "vlm_backend": vlm_backend,
                                "external_upload_confirmed": bool(cfg.get("external_upload_confirmed", False)),
                                "large_job_confirmed": True,
                            },
                            dry_run=False,
                        )
                        if not plan.ok or plan.state == "failed_precondition":
                            raise PipelineError(
                                412,
                                "EXTRACT_PRECONDITION_FAILED",
                                f"Kế hoạch trích xuất lô {idx + 1} không đạt điều kiện: {', '.join(plan.precondition_errors)}",
                            )
                        jid = plan.job_id
                        existing_job_ids.append(jid)
                        refs["job_ids"] = existing_job_ids
                        refs["active_job_id"] = jid
                        await self._update_doc(pipeline_id, {"refs": refs})

                        if plan.state == "completed":
                            job_state = "completed"
                            await self._append_log(
                                pipeline_id,
                                "extract",
                                "info",
                                f"Lô {idx + 1}/{len(uid_batches)} ({jid}) tái sử dụng 100% cache.",
                                {"job_id": jid},
                            )
                        else:
                            await self._append_log(
                                pipeline_id,
                                "extract",
                                "info",
                                f"Chạy lô {idx + 1}/{len(uid_batches)} ({jid}) · {len(batch_uids)} trang…",
                                {"job_id": jid, "pages_count": len(batch_uids)},
                            )
                            res_job = await executor.run_job(jid)
                            job_state = str((res_job or {}).get("state") or (await executor.get_job(jid)).get("state"))

                    final_jdoc = await executor.get_job(jid)
                    prog = final_jdoc.get("progress") or {}
                    tots = final_jdoc.get("totals") or {}
                    batch_row = {
                        "job_id": jid,
                        "name": str(final_jdoc.get("name") or jid),
                        "state": job_state,
                        "done": int(prog.get("done") or 0),
                        "reused": int(prog.get("reused") or tots.get("units_reused") or 0),
                        "failed": int(prog.get("failed") or 0),
                        "total": int(tots.get("units_total") or 0),
                    }
                    batches_summary.append(batch_row)
                    ext_phase["batches"] = list(batches_summary)
                    ext_phase["progress_pct"] = round(((idx + 1) / len(uid_batches)) * 100)
                    phases["extract"] = ext_phase
                    await self._update_doc(pipeline_id, {"phases": phases})

                    await self._append_log(
                        pipeline_id,
                        "extract",
                        "warn"
                        if job_state in {"partial", "paused"}
                        else ("error" if job_state == "failed" else "info"),
                        f"Lô {idx + 1}/{len(uid_batches)} ({jid}) → {job_state} (done={batch_row['done']}, reused={batch_row['reused']}, failed={batch_row['failed']}).",
                        batch_row,
                    )

                    if job_state in {"paused", "cancelled"}:
                        ext_phase["state"] = job_state
                        phases["extract"] = ext_phase
                        refs["active_job_id"] = None
                        updates: dict[str, Any] = {
                            "state": job_state,
                            "phases": phases,
                            "refs": refs,
                            "control_signal": None,
                        }
                        if job_state == "cancelled":
                            updates["finished_at"] = _now_utc()
                        await self._update_doc(pipeline_id, updates)
                        return await self.get_pipeline(pipeline_id)

                    if job_state == "failed":
                        p3_end = _now_utc()
                        ext_phase.update(
                            {
                                "state": "failed",
                                "finished_at": p3_end,
                                "duration_ms": _duration_ms(p3_start, p3_end),
                                "message": f"Lô {idx + 1} ({jid}) thất bại.",
                            }
                        )
                        phases["extract"] = ext_phase
                        refs["active_job_id"] = None
                        err_msg = f"Trích xuất lô {idx + 1} ({jid}) thất bại."
                        await self._update_doc(
                            pipeline_id,
                            {
                                "state": "failed",
                                "phases": phases,
                                "refs": refs,
                                "error": err_msg,
                                "finished_at": p3_end,
                            },
                        )
                        return await self.get_pipeline(pipeline_id)

                    if job_state == "partial":
                        any_partial = True

                p3_end = _now_utc()
                refs["active_job_id"] = None
                total_done = sum(b["done"] for b in batches_summary)
                total_reused = sum(b["reused"] for b in batches_summary)
                total_failed = sum(b["failed"] for b in batches_summary)
                ext_phase.update(
                    {
                        "state": "partial" if any_partial else "completed",
                        "progress_pct": 100,
                        "finished_at": p3_end,
                        "duration_ms": _duration_ms(p3_start, p3_end),
                        "batches": batches_summary,
                        "metrics": {
                            "batches_count": len(batches_summary),
                            "units_done": total_done,
                            "units_reused": total_reused,
                            "units_failed": total_failed,
                        },
                        "message": f"Hoàn thành {len(batches_summary)} lô trích xuất (done={total_done}, reused={total_reused}, failed={total_failed}).",
                    }
                )
                phases["extract"] = ext_phase
                await self._update_doc(pipeline_id, {"phases": phases, "refs": refs})

            # ----------------------------------------------------------------
            # Phase 4: Optional Auto-Export
            # ----------------------------------------------------------------
            current_phase = "export"
            exp_phase = dict(phases.get("export") or _initial_phase_doc())
            if bool(cfg.get("auto_export", False)) and exp_phase.get("state") not in {"completed", "skipped"}:
                if await self._check_control_stop(pipeline_id, "export") is not None:
                    return await self.get_pipeline(pipeline_id)

                p4_start = _now_utc()
                exp_phase["state"] = "running"
                exp_phase["started_at"] = p4_start
                phases["export"] = exp_phase
                await self._update_doc(pipeline_id, {"phases": phases})

                raw_coords = cfg.get("export_coords")
                export_coords: CoordMode
                if raw_coords == "pixel":
                    export_coords = "pixel"
                elif raw_coords == "lmm_1000":
                    export_coords = "lmm_1000"
                else:
                    export_coords = "normalized"

                extract_partial = (phases.get("extract") or {}).get("state") == "partial"
                auto_note = (
                    f"Auto-Pipeline {pipeline_id} · {doc.get('name') or 'Không tên'} · "
                    f"preset={doc.get('preset') or 'custom'}"
                )
                if extract_partial:
                    auto_note = f"{auto_note} (trích xuất hoàn tất một phần)"

                exp_res = await export_svc.create_export(
                    set_id=refs.get("page_set_id"),
                    job_id=None if refs.get("page_set_id") else ((refs.get("job_ids") or [None])[0]),
                    export_format=str(cfg.get("export_format") or "jsonl"),
                    coords=export_coords,
                    include_vectors=bool(cfg.get("include_vectors", False)),
                    note=auto_note,
                )
                raw_files = exp_res.get("files") or []
                file_names: list[str] = []
                for rf in raw_files:
                    if isinstance(rf, dict):
                        fn = str(rf.get("name") or rf.get("file_name") or "").strip()
                        if fn:
                            file_names.append(fn)
                    elif isinstance(rf, str) and rf.strip():
                        file_names.append(rf.strip())

                refs["export_id"] = str(exp_res.get("export_id") or "")
                refs["export_files"] = file_names
                p4_end = _now_utc()
                exp_phase.update(
                    {
                        "state": "completed",
                        "progress_pct": 100,
                        "finished_at": p4_end,
                        "duration_ms": _duration_ms(p4_start, p4_end),
                        "metrics": {
                            "export_id": refs["export_id"],
                            "format": str(cfg.get("export_format") or "jsonl"),
                            "records_count": int(exp_res.get("records_count") or len(selected_uids)),
                            "files": file_names,
                        },
                        "message": f"Đã đóng gói export {refs['export_id']} ({len(file_names)} tệp).",
                    }
                )
                phases["export"] = exp_phase
                await self._update_doc(pipeline_id, {"phases": phases, "refs": refs})
                await self._append_log(pipeline_id, "export", "info", exp_phase["message"], exp_phase["metrics"])

            final_state = "partial" if (phases.get("extract") or {}).get("state") == "partial" else "completed"
            await self._update_doc(
                pipeline_id,
                {
                    "state": final_state,
                    "phases": phases,
                    "refs": refs,
                    "overall_progress_pct": 100,
                    "finished_at": _now_utc(),
                },
            )
            await self._append_log(
                pipeline_id,
                "system",
                "warn" if final_state == "partial" else "info",
                "Auto-Pipeline đã hoàn tất toàn bộ quy trình."
                if final_state == "completed"
                else "Auto-Pipeline hoàn tất với một số đơn vị lỗi (partial).",
            )
            await self._invalidate_curation_caches()
            return await self.get_pipeline(pipeline_id)

        except Exception as exc:
            logger.exception("Pipeline %s failed during phase %s: %s", pipeline_id, current_phase, exc)
            err_msg = str(exc)
            now = _now_utc()
            ph = dict(phases.get(current_phase) or _initial_phase_doc())
            if ph.get("state") not in {"completed", "skipped"}:
                ph["state"] = "failed"
                ph["finished_at"] = now
                ph["message"] = err_msg
                phases[current_phase] = ph
            refs["active_job_id"] = None
            await self._update_doc(
                pipeline_id,
                {
                    "state": "failed",
                    "phases": phases,
                    "refs": refs,
                    "error": err_msg,
                    "finished_at": now,
                },
            )
            await self._append_log(pipeline_id, current_phase, "error", f"Lỗi ở pha {current_phase}: {err_msg}")
            return await self.get_pipeline(pipeline_id)
        finally:
            hb_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await hb_task

    async def pause_pipeline(self, pipeline_id: str) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)
        state = str(doc.get("state") or "")
        if state in {"completed", "cancelled", "failed"}:
            raise PipelineError(409, "INVALID_STATE", f"Không thể tạm dừng pipeline đang ở trạng thái '{state}'.")

        updates: dict[str, Any] = {"control_signal": "pause"}
        if state == "queued":
            updates["state"] = "paused"
            updates["control_signal"] = None

        active_jid = (doc.get("refs") or {}).get("active_job_id")
        if active_jid:
            executor = self._executor_factory(db=self.db, minio_svc=self.minio)
            try:
                await executor.pause_job(str(active_jid))
            except Exception as exc:
                logger.warning("Pause active job %s skipped: %s", active_jid, exc)

        await self._update_doc(pipeline_id, updates)
        await self._append_log(pipeline_id, "system", "info", "Đã gửi tín hiệu tạm dừng pipeline.")
        return await self.get_pipeline(pipeline_id)

    async def resume_pipeline(
        self,
        pipeline_id: str,
        *,
        include_review: bool | None = None,
        enqueue_fn: Callable[..., Any] | None = None,
    ) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)
        state = str(doc.get("state") or "")
        if state not in {"waiting_review", "paused"}:
            raise PipelineError(
                409,
                "INVALID_STATE",
                f"Chỉ tiếp tục được từ trạng thái 'waiting_review' hoặc 'paused' (hiện tại: '{state}').",
            )

        cfg = dict(doc.get("config") or {})
        if include_review is not None:
            cfg["review_policy"] = "include_review" if include_review else "eligible_only"

        phases = copy.deepcopy(doc.get("phases") or {})
        if (phases.get("curation") or {}).get("state") == "waiting_review":
            phases["curation"]["state"] = "completed"
            phases["curation"]["progress_pct"] = 100
        for pk in PHASE_KEYS:
            if (phases.get(pk) or {}).get("state") == "paused":
                phases[pk]["state"] = "pending"

        await self._update_doc(
            pipeline_id,
            {
                "state": "queued",
                "config": cfg,
                "phases": phases,
                "control_signal": None,
                "review_gate_acknowledged": True,
            },
        )
        await self._append_log(
            pipeline_id,
            "system",
            "info",
            f"Tiếp tục chạy pipeline (include_review={cfg.get('review_policy') == 'include_review'}).",
        )

        if enqueue_fn is None:
            from backend.tasks.semantic import enqueue_semantic_task

            enqueue_fn = enqueue_semantic_task
        arq_id = await enqueue_fn("run_semantic_pipeline", pipeline_id)
        if arq_id is None:
            raise PipelineError(503, "QUEUE_UNAVAILABLE", "Redis / hàng đợi arq:semantic không khả dụng.")
        await col.update_one(
            {"pipeline_id": pipeline_id},
            {"$set": {"refs.arq_job_id": str(arq_id), "heartbeat_at": _now_utc()}},
        )
        return await self.get_pipeline(pipeline_id)

    async def cancel_pipeline(self, pipeline_id: str) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)
        state = str(doc.get("state") or "")
        if state in {"completed", "cancelled"}:
            raise PipelineError(409, "INVALID_STATE", f"Pipeline đã ở trạng thái '{state}'.")

        active_jid = (doc.get("refs") or {}).get("active_job_id")
        if active_jid:
            executor = self._executor_factory(db=self.db, minio_svc=self.minio)
            try:
                await executor.cancel_job(str(active_jid))
            except Exception as exc:
                logger.warning("Cancel active job %s skipped: %s", active_jid, exc)

        updates: dict[str, Any] = {"control_signal": "cancel"}
        if state != "running":
            phases = copy.deepcopy(doc.get("phases") or {})
            for pk in PHASE_KEYS:
                if (phases.get(pk) or {}).get("state") in {"queued", "paused", "waiting_review"}:
                    phases[pk]["state"] = "cancelled"
            updates.update(
                {
                    "state": "cancelled",
                    "phases": phases,
                    "control_signal": None,
                    "finished_at": _now_utc(),
                }
            )
        await self._update_doc(pipeline_id, updates)
        await self._append_log(pipeline_id, "system", "warn", "Đã yêu cầu hủy pipeline.")
        return await self.get_pipeline(pipeline_id)

    async def _refresh_preset_stages(self, doc: dict[str, Any]) -> tuple[list[str], list[str]]:
        """Re-resolve preset stages on retry/recover so stale VLM-dependent stages are pruned cleanly."""
        preset = str(doc.get("preset") or "")
        current = [str(s) for s in (doc.get("resolved_stages") or []) if str(s).strip()]
        if not preset or preset == "custom":
            return current, []

        cfg = dict(doc.get("config") or {})
        vlm_backend = str(cfg.get("vlm_backend") or "off")
        refreshed: list[str] = []
        try:
            eff_sem = self._effective_sem_for_vlm(vlm_backend)
            caps = await evaluate_capabilities_from_db(self.db, sem_settings=eff_sem)
            if list(caps.stages):
                refreshed = resolve_preset_stages(
                    preset,
                    list(caps.stages),
                    [],
                    vlm_backend=vlm_backend,
                )
        except Exception as exc:
            logger.debug("Preset refresh skipped during retry/recover: %s", exc)

        if not refreshed and preset == "full_local_gpu" and vlm_backend == "off" and current:
            refreshed = [s for s in current if s not in VLM_STAGE_KEYS]

        if not refreshed:
            return current, []
        removed = [s for s in current if s not in refreshed]
        return refreshed, removed

    async def retry_pipeline(
        self,
        pipeline_id: str,
        *,
        enqueue_fn: Callable[..., Any] | None = None,
    ) -> dict[str, Any]:
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)
        state = str(doc.get("state") or "")
        if state not in {"failed", "partial", "cancelled"}:
            raise PipelineError(
                409,
                "INVALID_STATE",
                f"Chỉ chạy lại được khi pipeline đang ở trạng thái lỗi/partial/cancelled (hiện tại: '{state}').",
            )

        phases = copy.deepcopy(doc.get("phases") or {})
        for pk in PHASE_KEYS:
            ph = dict(phases.get(pk) or _initial_phase_doc())
            if ph.get("state") in {"failed", "partial", "cancelled"}:
                ph["state"] = "pending"
                ph["finished_at"] = None
                phases[pk] = ph

        refreshed_stages, removed_stages = await self._refresh_preset_stages(doc)
        update_fields: dict[str, Any] = {
            "state": "queued",
            "phases": phases,
            "control_signal": None,
            "error": None,
            "finished_at": None,
        }
        if refreshed_stages and refreshed_stages != list(doc.get("resolved_stages") or []):
            update_fields["resolved_stages"] = refreshed_stages

        await self._update_doc(pipeline_id, update_fields)
        if removed_stages:
            await self._append_log(
                pipeline_id,
                "system",
                "info",
                f"Đã tự loại bỏ {len(removed_stages)} stage không khả dụng theo preset ({', '.join(removed_stages)}) trước khi chạy lại.",
                {"removed_stages": removed_stages},
            )
        await self._append_log(pipeline_id, "system", "info", "Đang xếp hàng chạy lại pipeline từ pha chưa hoàn tất.")

        if enqueue_fn is None:
            from backend.tasks.semantic import enqueue_semantic_task

            enqueue_fn = enqueue_semantic_task
        arq_id = await enqueue_fn("run_semantic_pipeline", pipeline_id)
        if arq_id is None:
            raise PipelineError(503, "QUEUE_UNAVAILABLE", "Redis / hàng đợi arq:semantic không khả dụng.")
        await col.update_one(
            {"pipeline_id": pipeline_id},
            {"$set": {"refs.arq_job_id": str(arq_id), "heartbeat_at": _now_utc()}},
        )
        return await self.get_pipeline(pipeline_id)

    @staticmethod
    async def clear_orphan_redis_locks(
        pipeline_id: str,
        arq_job_id: str | None = None,
        *,
        redis_client: Any | None = None,
    ) -> int:
        """Delete stale `arq:in-progress:*`, `arq:retry:*`, `arq:job:*`, and queued zset entries for `pipeline_id`."""
        client = redis_client
        if client is None:
            try:
                from backend.core.redis import get_redis_client

                client = await get_redis_client()
            except Exception:
                client = None
        if client is None:
            return 0

        cleared = 0
        target_jids: set[str] = set()
        if arq_job_id:
            target_jids.add(str(arq_job_id))

        try:
            job_keys = await client.keys("arq:job:*")
        except Exception:
            job_keys = []

        for jk in job_keys or []:
            jk_str = jk.decode() if isinstance(jk, (bytes, bytearray)) else str(jk)
            jid = jk_str.split("arq:job:", 1)[-1]
            if not jid:
                continue
            try:
                raw = await client.get(jk)
            except Exception:
                continue
            matched = False
            if isinstance(raw, (bytes, bytearray)):
                try:
                    decoded = pickle.loads(raw)
                    if (
                        isinstance(decoded, dict)
                        and decoded.get("f") == "run_semantic_pipeline"
                        and tuple(decoded.get("a") or ())[:1] == (pipeline_id,)
                    ):
                        matched = True
                except Exception:
                    matched = False
            elif isinstance(raw, str) and pipeline_id in raw:
                matched = True
            if matched:
                target_jids.add(jid)

        for jid in target_jids:
            try:
                cleared += int(
                    await client.delete(
                        f"arq:in-progress:{jid}",
                        f"arq:retry:{jid}",
                        f"arq:job:{jid}",
                    )
                    or 0
                )
            except Exception:
                pass
            if callable(getattr(client, "zrem", None)):
                with contextlib.suppress(Exception):
                    cleared += int(await client.zrem("arq:semantic", jid) or 0)
        return cleared

    async def recover_pipeline(
        self,
        pipeline_id: str,
        *,
        restart: bool = True,
        enqueue_fn: Callable[..., Any] | None = None,
        redis_client: Any | None = None,
    ) -> dict[str, Any]:
        """Clear orphaned Redis/DB locks for a stalled or failed pipeline and optionally re-enqueue it."""
        col = get_collection(self.db, "sf_pipeline_runs")
        if col is None:
            raise PipelineNotFoundError(pipeline_id)
        doc = await col.find_one({"pipeline_id": pipeline_id})
        if doc is None:
            raise PipelineNotFoundError(pipeline_id)
        state = str(doc.get("state") or "")
        if state == "completed":
            raise PipelineError(409, "INVALID_STATE", "Pipeline đã hoàn tất, không cần khôi phục.")

        refs = dict(doc.get("refs") or {})
        arq_jid = refs.get("arq_job_id")
        cleared_locks = await self.clear_orphan_redis_locks(
            pipeline_id,
            str(arq_jid) if arq_jid else None,
            redis_client=redis_client,
        )

        now = _now_utc()
        cur_id = refs.get("curation_run_id")
        if cur_id:
            cur_col = get_collection(self.db, "sf_curation_runs")
            if cur_col is not None:
                await cur_col.update_one(
                    {"run_id": str(cur_id), "state": {"$in": ["queued", "running"]}},
                    {
                        "$set": {
                            "state": "failed",
                            "current_step": "failed",
                            "current_step_label": "Đã giải phóng từ tiến trình bị gián đoạn.",
                            "error": "Recovered from interrupted worker",
                            "finished_at": now,
                            "heartbeat_at": now,
                        }
                    },
                )

        active_jid = refs.get("active_job_id")
        if active_jid:
            executor = self._executor_factory(db=self.db, minio_svc=self.minio)
            with contextlib.suppress(Exception):
                await executor.cancel_job(str(active_jid))
            refs["active_job_id"] = None

        phases = copy.deepcopy(doc.get("phases") or {})
        for pk in PHASE_KEYS:
            ph = dict(phases.get(pk) or _initial_phase_doc())
            if ph.get("state") not in {"completed", "skipped"}:
                ph["state"] = "pending"
                ph["progress_pct"] = 0
                ph["finished_at"] = None
                ph["message"] = ""
                phases[pk] = ph

        if not restart:
            await self._update_doc(
                pipeline_id,
                {
                    "state": "failed",
                    "phases": phases,
                    "refs": refs,
                    "worker_pid": None,
                    "control_signal": None,
                    "current_step": None,
                    "current_step_label": "",
                    "error": "Đã giải phóng tiến trình treo theo yêu cầu.",
                    "finished_at": now,
                },
            )
            await self._append_log(
                pipeline_id,
                "system",
                "warn",
                f"Đã giải phóng khóa treo (cleared_locks={cleared_locks}) và đặt trạng thái failed.",
                {"cleared_locks": cleared_locks},
            )
            return await self.get_pipeline(pipeline_id)

        if self.worker_manager is not None:
            with contextlib.suppress(Exception):
                st = await self.worker_manager.get_status(db=self.db, sem_settings=self.sem)
                redis_ready = bool((st.get("services") or {}).get("redis", True))
                if not st.get("effective_running") and redis_ready:
                    self.worker_manager.start()

        refs["arq_job_id"] = None
        refreshed_stages, removed_stages = await self._refresh_preset_stages(doc)
        recover_updates: dict[str, Any] = {
            "state": "queued",
            "phases": phases,
            "refs": refs,
            "worker_pid": None,
            "heartbeat_at": now,
            "control_signal": None,
            "current_step": None,
            "current_step_label": "",
            "error": None,
            "finished_at": None,
        }
        if refreshed_stages and refreshed_stages != list(doc.get("resolved_stages") or []):
            recover_updates["resolved_stages"] = refreshed_stages

        await self._update_doc(pipeline_id, recover_updates)
        if removed_stages:
            await self._append_log(
                pipeline_id,
                "system",
                "info",
                f"Đã tự loại bỏ {len(removed_stages)} stage không khả dụng theo preset ({', '.join(removed_stages)}) khi khôi phục.",
                {"removed_stages": removed_stages},
            )
        await self._append_log(
            pipeline_id,
            "system",
            "info",
            f"Đã khôi phục tiến trình treo (dọn {cleared_locks} khóa Redis) và xếp hàng chạy lại.",
            {"cleared_locks": cleared_locks},
        )

        if enqueue_fn is None:
            from backend.tasks.semantic import enqueue_semantic_task

            enqueue_fn = enqueue_semantic_task
        new_arq_id = await enqueue_fn("run_semantic_pipeline", pipeline_id)
        if new_arq_id is None:
            raise PipelineError(503, "QUEUE_UNAVAILABLE", "Redis / hàng đợi arq:semantic không khả dụng.")

        await col.update_one(
            {"pipeline_id": pipeline_id},
            {"$set": {"refs.arq_job_id": str(new_arq_id), "heartbeat_at": _now_utc()}},
        )
        return await self.get_pipeline(pipeline_id)
