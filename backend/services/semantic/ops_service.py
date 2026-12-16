"""Allowlisted GUI-triggered administrative & diagnostic operations runner (`BF-07` durable)."""

from __future__ import annotations

import asyncio
import contextlib
import copy
import os
from collections import deque
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.evaluation.splits import select_evaluation_docs
from backend.services.semantic.orchestrator.gpu_lock import SemanticGpuLock, resolve_redis_client
from backend.services.semantic.registry.model_manager import ModelManager
from backend.services.semantic.store.artifact_store import get_collection

ALLOWED_OPS_KINDS: frozenset[str] = frozenset(
    {
        "model_install",
        "model_verify",
        "probe_env",
        "check_consistency",
        "report_readiness",
        "pilot_vlm",
        "bench_warm_session",
        "eval_release",
        "eval_canary",
        "train_linear_heads",
    }
)

HEAVY_WORKER_OPS_KINDS: frozenset[str] = frozenset(
    {
        "model_install",
        "model_verify",
        "pilot_vlm",
        "bench_warm_session",
        "train_linear_heads",
    }
)


class OpsTaskConflictError(RuntimeError):
    """Raised when an ops concurrency limit (e.g., max 1 active `model_install`) is violated."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.code = "OPS_CONCURRENCY_LIMIT"


class OpsTaskNotFoundError(KeyError):
    """Raised when a requested ops task ID cannot be found in memory or MongoDB."""

    def __init__(self, task_id: str) -> None:
        super().__init__(task_id)
        self.code = "OPS_TASK_NOT_FOUND"


class OpsTaskStateError(RuntimeError):
    """Raised when a state transition (e.g., resume) is invalid for the ops task's current state."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.code = "OPS_INVALID_STATE"


def _strip_id(doc: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(doc)
    out.pop("_id", None)
    return out


def _needs_gpu_lock(kind: str, params: dict[str, Any]) -> bool:
    if kind == "bench_warm_session":
        return True
    if kind == "pilot_vlm":
        backend_name = str(params.get("backend") or "fake")
        return backend_name != "fake" or bool(params.get("use_gpu", False))
    if kind == "model_verify":
        return bool(params.get("use_gpu", False))
    return False


def _is_pid_alive(pid: Any) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return False
    if os.name == "nt":
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
            handle = kernel32.OpenProcess(0x1000, False, int(pid))
            if not handle:
                return False
            try:
                exit_code = ctypes.c_uint()
                if kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                    return int(exit_code.value) == 259  # STILL_ACTIVE
                return True
            finally:
                kernel32.CloseHandle(handle)
        except Exception:
            return False
    try:
        os.kill(int(pid), 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


class SemanticOpsRunner:
    """Executes fixed, allowlisted diagnostic/model/benchmark tasks durably across API/worker restarts."""

    def __init__(self, *, max_history: int = 50) -> None:
        self._order: deque[str] = deque(maxlen=max_history)
        self._tasks: dict[str, dict[str, Any]] = {}
        self._async_tasks: dict[str, asyncio.Task[Any]] = {}

    def _track_record(self, rec: dict[str, Any]) -> None:
        tid = str(rec["task_id"])
        if tid not in self._tasks:
            if len(self._order) == self._order.maxlen and self._order:
                evicted = self._order.popleft()
                self._tasks.pop(evicted, None)
                self._async_tasks.pop(evicted, None)
            self._order.append(tid)
        self._tasks[tid] = rec

    async def _persist_record(self, db: Any | None, rec: dict[str, Any]) -> None:
        col = get_collection(db, "sf_ops_tasks")
        if col is None:
            return
        payload = _strip_id(rec)
        await col.update_one({"task_id": rec["task_id"]}, {"$set": payload}, upsert=True)

    async def _has_active_model_install(
        self,
        *,
        db: Any | None = None,
        exclude_task_id: str | None = None,
    ) -> bool:
        for tid, rec in self._tasks.items():
            if exclude_task_id and tid == exclude_task_id:
                continue
            if rec.get("kind") == "model_install" and rec.get("state") in {"queued", "running"}:
                return True
        col = get_collection(db, "sf_ops_tasks")
        if col is not None:
            query: dict[str, Any] = {"kind": "model_install", "state": {"$in": ["queued", "running"]}}
            if exclude_task_id:
                query["task_id"] = {"$ne": exclude_task_id}
            if await col.count_documents(query) > 0:
                return True
        return False

    def list_tasks(self, limit: int = 30) -> list[dict[str, Any]]:
        ids = list(self._order)[-limit:]
        ids.reverse()
        return [_strip_id(self._tasks[tid]) for tid in ids if tid in self._tasks]

    async def list_tasks_async(self, *, db: Any | None = None, limit: int = 30) -> list[dict[str, Any]]:
        col = get_collection(db, "sf_ops_tasks")
        if col is None:
            return self.list_tasks(limit=limit)
        docs = await col.find({}).sort([("created_at", -1)]).limit(limit).to_list(length=limit)
        by_id: dict[str, dict[str, Any]] = {}
        for d in docs:
            clean = _strip_id(d)
            by_id[str(clean["task_id"])] = clean
        for tid, local in self._tasks.items():
            if tid not in by_id:
                by_id[tid] = _strip_id(local)
        items = list(by_id.values())
        items.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
        return items[:limit]

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        rec = self._tasks.get(task_id)
        return _strip_id(rec) if rec is not None else None

    async def get_task_async(self, task_id: str, *, db: Any | None = None) -> dict[str, Any] | None:
        local = self._tasks.get(task_id)
        col = get_collection(db, "sf_ops_tasks")
        if col is not None:
            doc = await col.find_one({"task_id": task_id})
            if doc is not None:
                clean = _strip_id(doc)
                self._track_record(clean)
                return _strip_id(clean)
        return _strip_id(local) if local is not None else None

    async def wait_task(self, task_id: str, timeout_s: float = 30.0) -> dict[str, Any]:
        fut = self._async_tasks.get(task_id)
        if fut is not None and not fut.done():
            with contextlib.suppress(asyncio.CancelledError):
                await asyncio.wait_for(asyncio.shield(fut), timeout=timeout_s)
        rec = self.get_task(task_id)
        if rec is None:
            raise OpsTaskNotFoundError(task_id)
        return rec

    async def _should_enqueue_arq(self, kind: str, db: Any | None) -> bool:
        if db is None or kind not in HEAVY_WORKER_OPS_KINDS:
            return False
        if os.environ.get("PYTEST_CURRENT_TEST"):
            return False
        try:
            from backend.services.semantic.worker_manager import semantic_worker_manager

            return await semantic_worker_manager._detect_redis_worker()
        except Exception:
            return False

    async def _launch_record(
        self,
        rec: dict[str, Any],
        *,
        db: Any | None,
        sem: SemanticSettings,
    ) -> None:
        tid = str(rec["task_id"])
        kind = str(rec["kind"])
        clean_params = dict(rec.get("params") or {})

        if await self._should_enqueue_arq(kind, db):
            from backend.tasks.semantic import enqueue_semantic_task

            arq_id = await enqueue_semantic_task("run_semantic_ops_task", tid)
            if arq_id is not None:
                rec["execution_mode"] = "arq_worker"
                rec["arq_job_id"] = arq_id
                await self._persist_record(db, rec)
                return

        rec["execution_mode"] = "local_async"
        rec["owner_pid"] = os.getpid()
        await self._persist_record(db, rec)
        task = asyncio.create_task(self._execute(tid, kind, clean_params, db=db, sem=sem))
        self._async_tasks[tid] = task

    async def start_task(
        self,
        kind: str,
        params: dict[str, Any] | None = None,
        *,
        db: Any | None = None,
        sem_settings: SemanticSettings | None = None,
    ) -> dict[str, Any]:
        if kind not in ALLOWED_OPS_KINDS:
            raise ValueError(f"Unsupported ops task kind: '{kind}'")
        if kind == "model_install" and await self._has_active_model_install(db=db):
            raise OpsTaskConflictError(
                "Đang có một tác vụ cài đặt model đang chạy/chờ; hệ thống giới hạn tối đa 1 model_install đồng thời."
            )

        clean_params = dict(params or {})
        tid = f"ops-{uuid4().hex[:12]}"
        now = datetime.now(timezone.utc).isoformat()
        rec: dict[str, Any] = {
            "task_id": tid,
            "kind": kind,
            "params": clean_params,
            "state": "queued",
            "attempt": 1,
            "resumable": False,
            "cancel_requested": False,
            "execution_mode": "local_async",
            "owner_pid": os.getpid(),
            "created_at": now,
            "started_at": None,
            "finished_at": None,
            "result": None,
            "error": None,
        }
        self._track_record(rec)
        sem = sem_settings or get_semantic_settings()
        await self._launch_record(rec, db=db, sem=sem)
        return _strip_id(rec)

    async def cancel_task(self, task_id: str, *, db: Any | None = None) -> dict[str, Any]:
        rec = self._tasks.get(task_id)
        if rec is None:
            loaded = await self.get_task_async(task_id, db=db)
            if loaded is None:
                raise OpsTaskNotFoundError(task_id)
            rec = self._tasks[task_id]

        rec["cancel_requested"] = True
        if rec.get("state") in {"queued", "running", "interrupted"}:
            rec["state"] = "cancelled"
            rec["resumable"] = rec.get("kind") == "model_install"
            rec["finished_at"] = datetime.now(timezone.utc).isoformat()
            rec["error"] = rec.get("error") or "Đã hủy theo yêu cầu người dùng."
        await self._persist_record(db, rec)

        fut = self._async_tasks.get(task_id)
        if fut is not None and not fut.done():
            fut.cancel()
        return _strip_id(rec)

    async def resume_task(
        self,
        task_id: str,
        *,
        db: Any | None = None,
        sem_settings: SemanticSettings | None = None,
    ) -> dict[str, Any]:
        rec = self._tasks.get(task_id)
        if rec is None:
            loaded = await self.get_task_async(task_id, db=db)
            if loaded is None:
                raise OpsTaskNotFoundError(task_id)
            rec = self._tasks[task_id]

        if rec.get("state") not in {"interrupted", "failed", "cancelled"}:
            raise OpsTaskStateError(
                f"Chỉ có thể tiếp tục tác vụ ở trạng thái interrupted/failed/cancelled (hiện tại: {rec.get('state')})."
            )

        if rec.get("kind") == "model_install" and await self._has_active_model_install(db=db, exclude_task_id=task_id):
            raise OpsTaskConflictError("Đang có một tác vụ cài đặt model khác hoạt động; không thể tiếp tục cùng lúc.")

        rec["state"] = "queued"
        rec["attempt"] = int(rec.get("attempt") or 1) + 1
        rec["resumable"] = False
        rec["cancel_requested"] = False
        rec["error"] = None
        rec["finished_at"] = None
        self._track_record(rec)
        sem = sem_settings or get_semantic_settings()
        await self._launch_record(rec, db=db, sem=sem)
        return _strip_id(rec)

    async def execute_persisted_task(
        self,
        task_id: str,
        *,
        db: Any,
        sem_settings: SemanticSettings | None = None,
    ) -> dict[str, Any]:
        """Run a persisted `sf_ops_tasks` entry (invoked inside `arq:semantic` worker)."""
        rec = await self.get_task_async(task_id, db=db)
        if rec is None:
            raise OpsTaskNotFoundError(task_id)
        if rec.get("cancel_requested") or rec.get("state") == "cancelled":
            return rec
        live = self._tasks[task_id]
        live["execution_mode"] = "arq_worker"
        live["owner_pid"] = os.getpid()
        sem = sem_settings or get_semantic_settings()
        await self._execute(task_id, str(live["kind"]), dict(live.get("params") or {}), db=db, sem=sem)
        return _strip_id(live)

    async def recover_interrupted_tasks(
        self,
        *,
        db: Any | None = None,
        process_role: str = "api",
    ) -> int:
        """Mark orphaned in-flight `sf_ops_tasks` as `interrupted` & resumable after process restart (`BF-07`)."""
        col = get_collection(db, "sf_ops_tasks")
        if col is None:
            return 0
        now = datetime.now(timezone.utc).isoformat()
        docs = await col.find({"state": {"$in": ["queued", "running"]}}).to_list(length=200)
        count = 0
        cur_pid = os.getpid()
        for doc in docs:
            tid = str(doc.get("task_id") or "")
            mode = str(doc.get("execution_mode") or "local_async")
            owner_pid = doc.get("owner_pid")
            if process_role == "api" and mode == "arq_worker":
                continue
            is_dead = not _is_pid_alive(owner_pid)
            different_owner = isinstance(owner_pid, int) and owner_pid != cur_pid
            if (
                is_dead
                or (mode == "local_async" and process_role == "api" and different_owner)
                or (mode == "arq_worker" and process_role == "worker" and different_owner)
            ):
                await col.update_one(
                    {"task_id": tid, "state": {"$in": ["queued", "running"]}},
                    {
                        "$set": {
                            "state": "interrupted",
                            "resumable": True,
                            "finished_at": now,
                            "error": "Tác vụ bị gián đoạn khi tiến trình khởi động lại; bấm 'Tiếp tục' để chạy tiếp.",
                        }
                    },
                )
                if tid in self._tasks:
                    self._tasks[tid]["state"] = "interrupted"
                    self._tasks[tid]["resumable"] = True
                    self._tasks[tid]["finished_at"] = now
                    self._tasks[tid]["error"] = (
                        "Tác vụ bị gián đoạn khi tiến trình khởi động lại; bấm 'Tiếp tục' để chạy tiếp."
                    )
                count += 1
        return count

    async def _execute(
        self,
        tid: str,
        kind: str,
        params: dict[str, Any],
        *,
        db: Any | None,
        sem: SemanticSettings,
    ) -> None:
        rec = self._tasks[tid]
        if rec.get("cancel_requested") or rec.get("state") == "cancelled":
            rec["state"] = "cancelled"
            rec["finished_at"] = rec.get("finished_at") or datetime.now(timezone.utc).isoformat()
            await self._persist_record(db, rec)
            return

        rec["state"] = "running"
        rec["started_at"] = datetime.now(timezone.utc).isoformat()
        await self._persist_record(db, rec)
        try:
            res = await self._dispatch(kind, params, db=db, sem=sem, task_id=tid)
            if rec.get("cancel_requested") or rec.get("state") == "cancelled":
                rec["state"] = "cancelled"
            else:
                rec["result"] = res
                rec["state"] = "succeeded"
                rec["resumable"] = False
        except asyncio.CancelledError:
            rec["state"] = "cancelled"
            rec["resumable"] = kind == "model_install"
            rec["error"] = rec.get("error") or "Đã hủy tác vụ đang chạy."
        except Exception as exc:
            if rec.get("cancel_requested") or rec.get("state") == "cancelled":
                rec["state"] = "cancelled"
            else:
                rec["error"] = f"{type(exc).__name__}: {exc}"
                rec["state"] = "failed"
                rec["resumable"] = kind == "model_install"
        finally:
            rec["finished_at"] = datetime.now(timezone.utc).isoformat()
            await self._persist_record(db, rec)

    async def _dispatch(
        self,
        kind: str,
        params: dict[str, Any],
        *,
        db: Any | None,
        sem: SemanticSettings,
        task_id: str = "ops",
    ) -> dict[str, Any]:
        @contextlib.asynccontextmanager
        async def _noop_lock():
            yield None

        if _needs_gpu_lock(kind, params):
            lock_cm = SemanticGpuLock(
                redis_client=resolve_redis_client(),
                owner=f"ops:{task_id}:{kind}",
                ttl_ms=max(1000, int(sem.lease_seconds_gpu * 1000)),
                db=db,
                respect_translation_gpu=bool(sem.respect_translation_gpu),
                concurrency=int(sem.gpu_concurrency),
            ).hold(timeout_s=float(sem.gpu_lock_timeout_s))
        else:
            lock_cm = _noop_lock()

        async with lock_cm:
            return await self._dispatch_unlocked(kind, params, db=db, sem=sem)

    async def _dispatch_unlocked(
        self,
        kind: str,
        params: dict[str, Any],
        *,
        db: Any | None,
        sem: SemanticSettings,
    ) -> dict[str, Any]:
        if kind == "model_install":
            mkey = str(params.get("model_key") or "").strip()
            ack = bool(params.get("acknowledge_license", False))
            mgr = ModelManager(sem_settings=sem, db=db)
            manifest = await mgr.install_model(mkey, acknowledge_license=ack)
            return {
                "model_key": mkey,
                "status": manifest.get("status"),
                "revision": manifest.get("revision"),
                "weights_sha256": manifest.get("weights_sha256"),
                "file_count": len(manifest.get("files") or []),
            }

        if kind == "model_verify":
            mkey = str(params.get("model_key") or "").strip()
            verify_hashes = bool(params.get("verify_file_hashes", True))
            mgr = ModelManager(sem_settings=sem, db=db)
            manifest = await asyncio.to_thread(mgr.verify_local_model, mkey, verify_file_hashes=verify_hashes)
            return {
                "model_key": mkey,
                "status": manifest.get("status"),
                "revision": manifest.get("revision"),
                "weights_sha256": manifest.get("weights_sha256"),
                "verified_at": manifest.get("verified_at"),
            }

        if kind == "probe_env":
            from scripts.semantic.probe_env import collect_probe

            return await asyncio.to_thread(collect_probe)

        if kind == "check_consistency":
            from scripts.semantic.check_consistency import run_consistency_checks

            errs, counts = await asyncio.to_thread(run_consistency_checks)
            return {"ok": len(errs) == 0, "errors": errs, "counts": counts}

        if kind == "report_readiness":
            from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db

            caps = await evaluate_capabilities_from_db(db, sem_settings=sem)
            ready = sum(1 for s in caps.stages if s.status == "ready")
            degraded = sum(1 for s in caps.stages if s.status == "degraded")
            unavailable = sum(1 for s in caps.stages if s.status == "unavailable")
            return {
                "profile": caps.profile,
                "total_stages": len(caps.stages),
                "ready": ready,
                "degraded": degraded,
                "unavailable": unavailable,
                "warnings": caps.warnings,
            }

        if kind == "pilot_vlm":
            import argparse

            from scripts.semantic.pilot_vlm import _run_pilot

            backend_name = str(params.get("backend") or "fake")
            if backend_name not in {"fake", "ollama", "gemini"}:
                raise ValueError(f"Unsupported pilot_vlm backend '{backend_name}'")
            allow_ext = bool(params.get("allow_external_upload", False))
            if backend_name == "gemini" and not (allow_ext and sem.vlm_allow_external_upload):
                raise ValueError("Gemini pilot requires both VLM external upload policy enabled and explicit confirm.")
            ns = argparse.Namespace(
                backend=backend_name,
                pages=min(50, max(1, int(params.get("pages", 10)))),
                allow_external_upload=allow_ext,
                out="",
            )
            return await _run_pilot(ns)

        if kind == "bench_warm_session":
            import argparse

            from scripts.semantic.bench_warm_session import _main_async

            ns = argparse.Namespace(
                stages=str(params.get("stages") or "txt.embed,cin.depth"),
                chunks=min(6, max(2, int(params.get("chunks", 3)))),
                out="",
            )
            return await _main_async(ns)

        if kind in {"eval_release", "eval_canary"}:
            col = get_collection(db, "sf_golden_labels")
            labels = await col.find({}).to_list(20000) if col is not None else []
            eval_docs = select_evaluation_docs(labels)
            return {
                "gate": kind,
                "total_golden_labels": len(labels),
                "evaluation_labels": len(eval_docs),
                "status": "ready_for_baseline" if eval_docs else "awaiting_golden_labels",
                "minimum_recommended": 60 if kind == "eval_canary" else 300,
            }

        if kind == "train_linear_heads":
            from scripts.semantic.train_linear_heads import train_linear_head

            head_name = str(params.get("head_name") or "shot_angle")
            col = get_collection(db, "sf_golden_labels")
            docs = await col.find({"label_level": "L1"}).to_list(5000) if col is not None else []
            embeddings: list[list[float]] = []
            y_labels: list[str] = []
            for d in docs:
                payload = d.get("payload") or {}
                emb = payload.get("embedding")
                lbl = payload.get(head_name)
                if isinstance(emb, list) and emb and lbl is not None:
                    embeddings.append([float(x) for x in emb])
                    y_labels.append(str(lbl))
            return await asyncio.to_thread(
                train_linear_head,
                embeddings=embeddings,
                labels=y_labels,
                head_name=head_name,
                min_human_labels=300,
            )

        raise ValueError(f"Unhandled ops kind: '{kind}'")


semantic_ops_runner = SemanticOpsRunner()
