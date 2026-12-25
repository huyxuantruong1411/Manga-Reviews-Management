"""Process lifecycle & health manager for the local `arq:semantic` worker."""

from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import threading
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backend.core.redis import get_redis_client
from backend.services.semantic.config import REPO_ROOT, SemanticSettings, get_semantic_settings
from backend.services.semantic.orchestrator.gpu_lock import inspect_gpu_lock_status
from backend.services.semantic.registry.capabilities import _probe_local_hardware_cached
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_worker_manager")
_REAL_POPEN = subprocess.Popen


class WorkerAlreadyRunningError(RuntimeError):
    """Raised when starting a managed worker while an external worker is already active (`BF-05`)."""

    def __init__(self, message: str = "Worker arq:semantic đang chạy bên ngoài.") -> None:
        super().__init__(message)
        self.code = "WORKER_ALREADY_RUNNING"


class SemanticWorkerManager:
    """Starts, stops, and inspects the local `arq:semantic` background worker from GUI."""

    def __init__(self, *, pid_file: Path | None = None) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._started_at: datetime | None = None
        self._logs: deque[str] = deque(maxlen=400)
        self._custom_pid_file = pid_file is not None
        self._pid_file = pid_file or (REPO_ROOT / ".local" / "semantic-worker-managed.json")

    def _is_managed_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _pump_output(self, proc: subprocess.Popen[str]) -> None:
        from backend.services.semantic.orchestrator.events import get_event_broker

        stream = proc.stdout
        if stream is None:
            return
        broker = get_event_broker()
        try:
            for line in iter(stream.readline, ""):
                txt = line.rstrip("\r\n")
                if txt:
                    self._logs.append(txt)
                    low = txt.lower()
                    lvl = (
                        "error"
                        if ("error" in low or "traceback" in low or "exception" in low)
                        else ("warn" if "warn" in low else "info")
                    )
                    broker.record_activity_sync(source="worker", level=lvl, message=txt)
        except Exception:
            pass

    def _write_managed_pid_file(self, pid: int) -> None:
        if os.environ.get("PYTEST_CURRENT_TEST") and not self._custom_pid_file:
            return
        try:
            self._pid_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "pid": int(pid),
                "started_at": self._started_at.isoformat() if self._started_at else None,
                "owner_api_pid": os.getpid(),
            }
            self._pid_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except Exception:
            pass

    def _clear_managed_pid_file(self, expected_pid: int | None = None) -> None:
        if os.environ.get("PYTEST_CURRENT_TEST") and not self._custom_pid_file:
            return
        try:
            if not self._pid_file.is_file():
                return
            if expected_pid is not None:
                data = json.loads(self._pid_file.read_text(encoding="utf-8"))
                if int(data.get("pid") or -1) != int(expected_pid):
                    return
            self._pid_file.unlink(missing_ok=True)
        except Exception:
            pass

    async def _detect_redis_worker(self, *, redis_client: Any | None = None) -> bool:
        cli = redis_client
        if cli is None:
            try:
                cli = await get_redis_client()
            except Exception:
                cli = None
        if cli is None:
            return False
        try:
            for key_pat in ("arq:health-check:arq:semantic*", "arq:semantic:health-check*"):
                keys = await cli.keys(key_pat)
                if keys:
                    return True
        except Exception:
            return False
        return False

    def start(self, *, external_worker_detected: bool = False) -> dict[str, Any]:
        with self._lock:
            if self._is_managed_running():
                return {
                    "running": True,
                    "already_running": True,
                    "managed": True,
                    "pid": self._proc.pid if self._proc else None,
                    "started_at": self._started_at.isoformat() if self._started_at else None,
                }
            if external_worker_detected:
                raise WorkerAlreadyRunningError(
                    "Worker arq:semantic đang chạy bên ngoài (Redis/script); không khởi chạy thêm tiến trình trùng."
                )
            cmd = [sys.executable, "-m", "arq", "backend.tasks.semantic_worker.WorkerSettings"]
            popen_kwargs: dict[str, Any] = {
                "cwd": str(REPO_ROOT),
                "stdout": subprocess.PIPE,
                "stderr": subprocess.STDOUT,
                "text": True,
                "bufsize": 1,
            }
            if os.name == "nt":
                popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
            else:
                popen_kwargs["start_new_session"] = True
            proc = subprocess.Popen(cmd, **popen_kwargs)
            self._proc = proc
            self._started_at = datetime.now(timezone.utc)
            self._write_managed_pid_file(int(proc.pid))
            self._logs.append(f"[{self._started_at.isoformat()}] Started arq:semantic PID={proc.pid}")
            if proc.stdout is not None:
                t = threading.Thread(target=self._pump_output, args=(proc,), daemon=True)
                t.start()
            return {
                "running": proc.poll() is None,
                "already_running": False,
                "managed": True,
                "pid": proc.pid,
                "started_at": self._started_at.isoformat(),
            }

    async def start_checked(self, *, redis_client: Any | None = None) -> dict[str, Any]:
        """Start managed worker only if neither managed nor external Redis worker is active (`BF-05`)."""
        if self._is_managed_running():
            return self.start()
        ext = await self._detect_redis_worker(redis_client=redis_client)
        return self.start(external_worker_detected=ext)

    def stop(self, timeout_s: float = 5.0) -> dict[str, Any]:
        with self._lock:
            if self._proc is None:
                return {"running": False, "stopped": False, "managed": False, "pid": None}
            pid = self._proc.pid
            if self._proc.poll() is None:
                if os.name == "nt" and isinstance(self._proc, _REAL_POPEN):
                    try:
                        subprocess.run(
                            ["taskkill", "/PID", str(pid), "/T", "/F"],
                            capture_output=True,
                            check=False,
                            timeout=5.0,
                        )
                    except (OSError, subprocess.SubprocessError):
                        self._proc.terminate()
                    try:
                        self._proc.wait(timeout=2.0)
                    except subprocess.TimeoutExpired:
                        pass
                else:
                    self._proc.terminate()
                    try:
                        self._proc.wait(timeout=timeout_s)
                    except subprocess.TimeoutExpired:
                        self._proc.kill()
                        self._proc.wait(timeout=2.0)
            self._clear_managed_pid_file(expected_pid=int(pid))
            self._logs.append(f"[{datetime.now(timezone.utc).isoformat()}] Stopped arq:semantic PID={pid}")
            self._proc = None
            self._started_at = None
            return {"running": False, "stopped": True, "managed": True, "pid": pid}

    def restart(self) -> dict[str, Any]:
        self.stop()
        return self.start()

    async def restart_checked(self, *, redis_client: Any | None = None) -> dict[str, Any]:
        """Stop managed worker (if owned by API) and start cleanly, rejecting external collisions."""
        self.stop()
        return await self.start_checked(redis_client=redis_client)

    async def get_status(
        self,
        *,
        db: Any | None = None,
        sem_settings: SemanticSettings | None = None,
    ) -> dict[str, Any]:
        sem = sem_settings or get_semantic_settings()
        managed_running = self._is_managed_running()
        pid = self._proc.pid if managed_running and self._proc is not None else None

        redis_ok = False
        redis_worker_detected = False
        redis_queued = 0
        redis_in_progress = 0
        try:
            redis_cli = await get_redis_client()
        except Exception:
            redis_cli = None
        if redis_cli is not None:
            try:
                await redis_cli.ping()
                redis_ok = True
                for key_pat in ("arq:health-check:arq:semantic*", "arq:semantic:health-check*"):
                    keys = await redis_cli.keys(key_pat)
                    if keys:
                        redis_worker_detected = True
                        break
                if callable(getattr(redis_cli, "zcard", None)):
                    redis_queued = int(await redis_cli.zcard("arq:semantic") or 0)
                in_prog_keys = await redis_cli.keys("arq:in-progress:*")
                redis_in_progress = len(in_prog_keys or [])
            except Exception:
                redis_ok = False

        mongo_ok = db is not None
        minio_ok = False
        try:
            from backend.services.minio_service import minio_service

            client = getattr(minio_service, "client", None)
            minio_ok = client is not None
        except Exception:
            minio_ok = False

        hw = _probe_local_hardware_cached()
        gpu_lock = await inspect_gpu_lock_status(
            redis_client=redis_cli,
            db=db,
            concurrency=sem.gpu_concurrency,
            respect_translation_gpu=sem.respect_translation_gpu,
        )

        queues = {
            "jobs_queued": 0,
            "jobs_running": 0,
            "curation_active": 0,
            "pipelines_active": 0,
            "hitl_open": 0,
            "redis_queued": redis_queued,
            "redis_in_progress": redis_in_progress,
        }
        last_gc_at: str | None = None
        if db is not None:
            jobs_col = get_collection(db, "sf_jobs")
            cur_col = get_collection(db, "sf_curation_runs")
            pipe_col = get_collection(db, "sf_pipeline_runs")
            hitl_col = get_collection(db, "sf_hitl_items")
            settings_col = get_collection(db, "settings")
            if jobs_col is not None:
                queues["jobs_queued"] = int(await jobs_col.count_documents({"state": "queued"}))
                queues["jobs_running"] = int(await jobs_col.count_documents({"state": "running"}))
            if cur_col is not None:
                queues["curation_active"] = int(
                    await cur_col.count_documents({"state": {"$in": ["queued", "running"]}})
                )
            if pipe_col is not None:
                queues["pipelines_active"] = int(
                    await pipe_col.count_documents({"state": {"$in": ["queued", "running"]}})
                )
            if hitl_col is not None:
                queues["hitl_open"] = int(await hitl_col.count_documents({"status": "open"}))
            if settings_col is not None:
                gc_doc = await settings_col.find_one({"_id": "semantic_gc_last_run"})
                if gc_doc is not None and gc_doc.get("last_run_at") is not None:
                    dt_val = gc_doc["last_run_at"]
                    last_gc_at = dt_val.isoformat() if isinstance(dt_val, datetime) else str(dt_val)

        warm_session: dict[str, Any] = {"active_pid": None, "models": [], "idle_s": None, "vram_mb": None}
        if redis_cli is not None:
            try:
                raw_warm = await redis_cli.get("semantic:warm:state")
                if raw_warm:
                    txt_warm = raw_warm.decode("utf-8") if isinstance(raw_warm, (bytes, bytearray)) else str(raw_warm)
                    parsed = json.loads(txt_warm)
                    if isinstance(parsed, dict):
                        warm_session.update(parsed)
            except Exception:
                pass
        if not warm_session.get("active_pid"):
            try:
                from backend.services.semantic.stages.subprocess_stage import get_warm_runtime_status

                local_warm = get_warm_runtime_status()
                if local_warm.get("active_pid"):
                    warm_session.update(local_warm)
            except Exception:
                pass

        return {
            "running": managed_running,
            "managed": managed_running,
            "external_running": (not managed_running and redis_worker_detected),
            "lifecycle_mode": (
                "detached_managed" if managed_running else ("external" if redis_worker_detected else "stopped")
            ),
            "redis_worker_detected": redis_worker_detected,
            "effective_running": managed_running or redis_worker_detected,
            "pid": pid,
            "started_at": self._started_at.isoformat() if self._started_at else None,
            "auto_start_worker": sem.auto_start_worker,
            "last_gc_at": last_gc_at,
            "warm_session": warm_session,
            "services": {
                "mongodb": mongo_ok,
                "redis": redis_ok,
                "minio": minio_ok,
                "cuda": bool(hw.get("cuda")),
                "gpu_name": hw.get("gpu_name") or hw.get("gpu") or "",
                "vram_mb": int(hw.get("vram_mb") or 0),
                "profile": sem.profile,
                "gpu_lock": gpu_lock,
            },
            "queues": queues,
            "log_tail": list(self._logs)[-80:],
        }


semantic_worker_manager = SemanticWorkerManager()
