"""Process lifecycle & health manager for the local `arq:semantic` worker."""

from __future__ import annotations

import logging
import subprocess
import sys
import threading
from collections import deque
from datetime import datetime, timezone
from typing import Any

from backend.core.redis import get_redis_client
from backend.services.semantic.config import REPO_ROOT, SemanticSettings, get_semantic_settings
from backend.services.semantic.orchestrator.gpu_lock import inspect_gpu_lock_status
from backend.services.semantic.registry.capabilities import _probe_local_hardware_cached
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_worker_manager")


class SemanticWorkerManager:
    """Starts, stops, and inspects the local `arq:semantic` background worker from GUI."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._started_at: datetime | None = None
        self._logs: deque[str] = deque(maxlen=200)

    def _is_managed_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _pump_output(self, proc: subprocess.Popen[str]) -> None:
        stream = proc.stdout
        if stream is None:
            return
        try:
            for line in iter(stream.readline, ""):
                txt = line.rstrip("\r\n")
                if txt:
                    self._logs.append(txt)
        except Exception:
            pass

    def start(self) -> dict[str, Any]:
        with self._lock:
            if self._is_managed_running():
                return {
                    "running": True,
                    "already_running": True,
                    "pid": self._proc.pid if self._proc else None,
                    "started_at": self._started_at.isoformat() if self._started_at else None,
                }
            cmd = [sys.executable, "-m", "arq", "backend.tasks.semantic_worker.WorkerSettings"]
            proc = subprocess.Popen(
                cmd,
                cwd=str(REPO_ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
            self._proc = proc
            self._started_at = datetime.now(timezone.utc)
            self._logs.append(f"[{self._started_at.isoformat()}] Started arq:semantic PID={proc.pid}")
            if proc.stdout is not None:
                t = threading.Thread(target=self._pump_output, args=(proc,), daemon=True)
                t.start()
            return {
                "running": proc.poll() is None,
                "already_running": False,
                "pid": proc.pid,
                "started_at": self._started_at.isoformat(),
            }

    def stop(self, timeout_s: float = 5.0) -> dict[str, Any]:
        with self._lock:
            if self._proc is None:
                return {"running": False, "stopped": False, "pid": None}
            pid = self._proc.pid
            if self._proc.poll() is None:
                self._proc.terminate()
                try:
                    self._proc.wait(timeout=timeout_s)
                except subprocess.TimeoutExpired:
                    self._proc.kill()
                    self._proc.wait(timeout=2.0)
            self._logs.append(f"[{datetime.now(timezone.utc).isoformat()}] Stopped arq:semantic PID={pid}")
            self._proc = None
            self._started_at = None
            return {"running": False, "stopped": True, "pid": pid}

    def restart(self) -> dict[str, Any]:
        self.stop()
        return self.start()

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
            except Exception:
                redis_ok = False

        mongo_ok = db is not None
        minio_ok = False
        try:
            from backend.services.minio_service import minio_service

            client = getattr(minio_service, "client", None)
            minio_ok = bool(client is not None)
        except Exception:
            minio_ok = False

        hw = _probe_local_hardware_cached()
        gpu_lock = await inspect_gpu_lock_status(
            redis_client=redis_cli,
            db=db,
            concurrency=sem.gpu_concurrency,
            respect_translation_gpu=sem.respect_translation_gpu,
        )

        queues = {"jobs_queued": 0, "jobs_running": 0, "curation_active": 0, "hitl_open": 0}
        if db is not None:
            jobs_col = get_collection(db, "sf_jobs")
            cur_col = get_collection(db, "sf_curation_runs")
            hitl_col = get_collection(db, "sf_hitl_items")
            if jobs_col is not None:
                queues["jobs_queued"] = int(await jobs_col.count_documents({"state": "queued"}))
                queues["jobs_running"] = int(await jobs_col.count_documents({"state": "running"}))
            if cur_col is not None:
                queues["curation_active"] = int(
                    await cur_col.count_documents({"state": {"$in": ["queued", "running"]}})
                )
            if hitl_col is not None:
                queues["hitl_open"] = int(await hitl_col.count_documents({"status": "open"}))

        return {
            "running": managed_running,
            "redis_worker_detected": redis_worker_detected,
            "effective_running": managed_running or redis_worker_detected,
            "pid": pid,
            "started_at": self._started_at.isoformat() if self._started_at else None,
            "auto_start_worker": sem.auto_start_worker,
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
