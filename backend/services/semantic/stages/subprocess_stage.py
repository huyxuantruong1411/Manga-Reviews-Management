"""Backend adapter spawning isolated `services/semantic-runtime` subprocesses (`08 §5`, SF-202)."""

from __future__ import annotations

import asyncio
import atexit
import contextlib
import inspect
import json
import logging
import os
import re
import subprocess
import sys
import tempfile
import time
from collections import deque
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable
from uuid import uuid4

import jsonschema
import numpy as np

from backend.core.log_redaction import redact as _redact_core_log
from backend.services.semantic.config import REPO_ROOT, SCHEMAS_DIR, SemanticSettings, get_semantic_settings
from backend.services.semantic.orchestrator.executor import OOMRetryError
from backend.services.semantic.orchestrator.gpu_lock import (
    SemanticGpuLock,
    resolve_redis_client,
    stage_requires_gpu_lock,
)
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    VectorOut,
)

logger = logging.getLogger("semantic_subprocess")

RUNTIME_DIR = REPO_ROOT / "services" / "semantic-runtime"
RUNTIME_LOGS_DIR = REPO_ROOT / "semantic_runtime_logs"
RUNTIME_STDERR_TAIL_MAX_BYTES = 4096
RUNTIME_LOG_ROTATE_BYTES = 1_048_576
RUNTIME_LOG_BACKUPS = 2
ENVELOPE_SCHEMA_PATH = SCHEMAS_DIR / "runtime_envelope.schema.json"
_SECRET_RE = re.compile(
    r"(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*\S+",
    re.IGNORECASE,
)
_SK_TOKEN_RE = re.compile(r"\bsk-[0-9A-Za-z_\-]{12,}\b")
_PRESIGNED_EXTRA_RE = re.compile(r"([?&](?:sig|X-Amz-Security-Token)=)[^&\s\"']+", re.IGNORECASE)
_SAFE_PATH_SEG_RE = re.compile(r"[^A-Za-z0-9._\-]+")
_STREAM_LIMIT_BYTES = 16 * 1024 * 1024
_TRACKED_WORKER_PIDS: set[int] = set()


def redact_runtime_log(text: str) -> str:
    """Redact API keys, bearer tokens, passwords, and MinIO presigned URLs from runtime logs (`BF-08`)."""
    out = _redact_core_log(text)
    out = _SECRET_RE.sub(r"\1=[REDACTED]", out)
    out = _SK_TOKEN_RE.sub("[REDACTED]", out)
    out = _PRESIGNED_EXTRA_RE.sub(r"\1[REDACTED]", out)
    return out


def _safe_log_segment(raw: str, fallback: str) -> str:
    cleaned = _SAFE_PATH_SEG_RE.sub("_", str(raw or "").strip()).strip("._")
    return cleaned[:96] or fallback


class _RotatingRedactedLogSink:
    """Rotating per-stage runtime log file with bounded redacted UTF-8 tail (`<= 4 KB`, `BF-08`)."""

    def __init__(
        self,
        log_path: Path | None = None,
        *,
        max_bytes: int = RUNTIME_LOG_ROTATE_BYTES,
        backups: int = RUNTIME_LOG_BACKUPS,
        tail_max_bytes: int = RUNTIME_STDERR_TAIL_MAX_BYTES,
    ) -> None:
        self.log_path: Path | None = log_path
        self.max_bytes = max(512, int(max_bytes))
        self.backups = max(1, int(backups))
        self.tail_max_bytes = max(256, int(tail_max_bytes))
        self._tail_lines: deque[str] = deque()
        self._tail_bytes = 0
        if self.log_path is not None:
            self.log_path.parent.mkdir(parents=True, exist_ok=True)

    def set_target(self, log_path: Path) -> None:
        self.log_path = log_path
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        self._tail_lines.clear()
        self._tail_bytes = 0

    def _rotate_if_needed(self, incoming_len: int) -> None:
        if self.log_path is None or not self.log_path.is_file():
            return
        try:
            cur_size = self.log_path.stat().st_size
        except OSError:
            return
        if cur_size + incoming_len <= self.max_bytes:
            return
        for idx in range(self.backups - 1, 0, -1):
            src = Path(f"{self.log_path}.{idx}")
            dst = Path(f"{self.log_path}.{idx + 1}")
            if src.is_file():
                with contextlib.suppress(OSError):
                    src.replace(dst)
        backup_one = Path(f"{self.log_path}.1")
        with contextlib.suppress(OSError):
            self.log_path.replace(backup_one)

    def write_line(self, raw_line: str) -> None:
        clean_line = redact_runtime_log(raw_line.rstrip("\r\n"))
        encoded_line = clean_line.encode("utf-8", errors="replace")
        if len(encoded_line) > self.tail_max_bytes:
            trimmed = encoded_line[-self.tail_max_bytes :]
            clean_line = trimmed.decode("utf-8", errors="ignore")
            encoded_line = clean_line.encode("utf-8", errors="replace")

        self._tail_lines.append(clean_line)
        self._tail_bytes += len(encoded_line) + 1
        while len(self._tail_lines) > 1 and self._tail_bytes > self.tail_max_bytes:
            removed = self._tail_lines.popleft()
            self._tail_bytes -= len(removed.encode("utf-8", errors="replace")) + 1

        if self.log_path is not None:
            disk_bytes = (clean_line + "\n").encode("utf-8", errors="replace")
            self._rotate_if_needed(len(disk_bytes))
            with contextlib.suppress(OSError):
                self.log_path.parent.mkdir(parents=True, exist_ok=True)
                with self.log_path.open("ab") as fh:
                    fh.write(disk_bytes)

    def get_tail(self) -> str:
        joined = "\n".join(self._tail_lines)
        raw = joined.encode("utf-8", errors="replace")
        if len(raw) <= self.tail_max_bytes:
            return joined
        return raw[-self.tail_max_bytes :].decode("utf-8", errors="ignore")


async def _drain_stream_to_sink(stream: Any, sink: _RotatingRedactedLogSink) -> None:
    try:
        while True:
            raw_line = await stream.readline()
            if not raw_line:
                break
            txt = (
                raw_line.decode("utf-8", errors="replace")
                if isinstance(raw_line, (bytes, bytearray))
                else str(raw_line)
            )
            sink.write_line(txt)
    except asyncio.CancelledError:
        raise
    except Exception:
        pass


class MissingRuntimeModelError(RuntimeError):
    """Raised when the isolated runtime exits with code 3 (`MODEL_MISSING`)."""


class RuntimeProtocolError(RuntimeError):
    """Raised when envelope validation fails or subprocess exits abnormally."""

    def __init__(self, message: str = "", *, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.error_code = "RUNTIME_CRASH"
        self.details = details


class _WarmWorkerBrokenError(RuntimeError):
    """Internal signal to retry cold when a warm session exits before processing a chunk."""


def _load_envelope_schema() -> dict[str, Any]:
    return json.loads(ENVELOPE_SCHEMA_PATH.read_text(encoding="utf-8"))


def _kill_process_tree(pid: int) -> None:
    """Terminate a subprocess and all child processes cleanly on Windows and POSIX."""
    _TRACKED_WORKER_PIDS.discard(pid)
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(pid)],
            capture_output=True,
            check=False,
        )
    else:
        try:
            os.kill(pid, 9)
        except ProcessLookupError:
            pass


def _cleanup_tracked_workers() -> None:
    for pid in list(_TRACKED_WORKER_PIDS):
        _kill_process_tree(pid)


atexit.register(_cleanup_tracked_workers)


def build_warm_session_config_signature(sem: SemanticSettings) -> tuple[str, bool, str]:
    """Return runtime config fingerprint so GUI config changes invalidate old warm sessions (`P-09`)."""
    return (str(sem.resolved_models_dir), bool(sem.allow_noncommercial_models), str(sem.profile))


@dataclass
class _WarmWorkerEntry:
    py_exe: str
    session_key: tuple[Any, ...]
    proc: asyncio.subprocess.Process
    loop: asyncio.AbstractEventLoop
    loop_id: int
    last_used: float
    io_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    stderr_sink: _RotatingRedactedLogSink | None = None
    stderr_task: asyncio.Task[None] | None = None


def _cancel_stderr_task(entry: _WarmWorkerEntry | None) -> None:
    if entry is not None and entry.stderr_task is not None and not entry.stderr_task.done():
        entry.stderr_task.cancel()


def _close_proc_transports(proc: asyncio.subprocess.Process) -> None:
    if proc.stdin is not None:
        with contextlib.suppress(Exception):
            proc.stdin.close()
    transport = getattr(proc, "_transport", None)
    if transport is not None:
        with contextlib.suppress(Exception):
            transport.close()


def _query_pid_vram_mb(pid: int | None) -> int | None:
    if not pid or pid <= 0:
        return None
    try:
        res = subprocess.run(
            ["nvidia-smi", "--query-compute-apps=pid,used_memory", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=1.5,
            check=False,
        )
        if res.returncode != 0 or not res.stdout:
            return None
        total = 0
        matched = False
        for line in res.stdout.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 2 and parts[0].isdigit() and int(parts[0]) == int(pid):
                total += int(float(parts[1]))
                matched = True
        return total if matched else None
    except Exception:
        return None


async def _publish_warm_state_safe(payload: dict[str, Any] | None) -> None:
    """Best-effort mirror of active warm runtime session status to Redis (`BF-01`)."""
    with contextlib.suppress(Exception):
        from backend.core.redis import get_redis_client

        client = await get_redis_client()
        if client is None:
            return
        if payload is None or not payload.get("active_pid"):
            await client.delete("semantic:warm:state")
        else:
            await client.set("semantic:warm:state", json.dumps(payload, ensure_ascii=False), ex=30)


class WarmRuntimeSessionPool:
    """Single-slot warm `sf-runtime/2` subprocess pool with pool-level serialization & idle reaper (`BF-01`/`BF-02`)."""

    def __init__(self) -> None:
        self._entry: _WarmWorkerEntry | None = None
        self._last_worker_pid: int | None = None
        self._pool_locks: dict[int, asyncio.Lock] = {}

    def _get_pool_lock(self) -> asyncio.Lock:
        loop_id = id(asyncio.get_running_loop())
        lock = self._pool_locks.get(loop_id)
        if lock is None:
            lock = asyncio.Lock()
            self._pool_locks[loop_id] = lock
        return lock

    @property
    def active_pid(self) -> int | None:
        if self._entry is not None and getattr(self._entry.proc, "returncode", None) is None:
            return int(self._entry.proc.pid)
        return None

    @property
    def last_worker_pid(self) -> int | None:
        return self._last_worker_pid

    def snapshot_status(self, *, include_vram: bool = False) -> dict[str, Any]:
        entry = self._entry
        if entry is None or getattr(entry.proc, "returncode", None) is not None:
            return {"active_pid": None, "models": [], "idle_s": None, "vram_mb": None}
        pid = int(entry.proc.pid)
        idle_s = max(0.0, round(time.monotonic() - entry.last_used, 1))
        return {
            "active_pid": pid,
            "models": list(entry.session_key[1]),
            "idle_s": idle_s,
            "in_use": entry.io_lock.locked(),
            "vram_mb": _query_pid_vram_mb(pid) if include_vram else None,
        }

    def _drop_entry_sync(self) -> None:
        entry = self._entry
        self._entry = None
        if entry is not None:
            _cancel_stderr_task(entry)
            _kill_process_tree(int(entry.proc.pid))
            _close_proc_transports(entry.proc)

    async def _drop_locked(self) -> None:
        entry = self._entry
        self._entry = None
        if entry is None:
            return
        try:
            if (
                not entry.loop.is_closed()
                and id(asyncio.get_running_loop()) == entry.loop_id
                and getattr(entry.proc, "returncode", None) is None
                and entry.proc.stdin is not None
            ):
                entry.proc.stdin.write(b'{"command":"shutdown"}\n')
                await entry.proc.stdin.drain()
                with contextlib.suppress(Exception):
                    entry.proc.stdin.close()
                await asyncio.wait_for(entry.proc.wait(), timeout=2.0)
                if entry.stderr_task is not None and not entry.stderr_task.done():
                    with contextlib.suppress(asyncio.TimeoutError, asyncio.CancelledError, Exception):
                        await asyncio.wait_for(entry.stderr_task, timeout=0.3)
                _TRACKED_WORKER_PIDS.discard(int(entry.proc.pid))
                _close_proc_transports(entry.proc)
                return
        except Exception:
            pass
        _cancel_stderr_task(entry)
        _kill_process_tree(int(entry.proc.pid))
        _close_proc_transports(entry.proc)

    async def drop(self, *, force: bool = False) -> None:
        """Terminate and clear the active warm subprocess asynchronously without killing an in-use chunk."""
        pool_lock = self._get_pool_lock()
        while True:
            await pool_lock.acquire()
            try:
                entry = self._entry
                if entry is None:
                    return
                same_loop = (not entry.loop.is_closed()) and (id(asyncio.get_running_loop()) == entry.loop_id)
                if not force and same_loop and entry.io_lock.locked():
                    wait_entry = entry
                else:
                    wait_entry = None
                if wait_entry is None:
                    if same_loop:
                        await self._drop_locked()
                    else:
                        self._drop_entry_sync()
                    await _publish_warm_state_safe(None)
                    return
            finally:
                if pool_lock.locked():
                    pool_lock.release()
            # Wait outside pool_lock for active coroutine to finish its chunk
            async with wait_entry.io_lock:
                pass

    async def reap_idle(self, *, idle_ttl_s: float) -> bool:
        """Drop an idle warm runtime subprocess once `idle_ttl_s` elapses without waiting for next acquire."""
        pool_lock = self._get_pool_lock()
        async with pool_lock:
            entry = self._entry
            if entry is None:
                return False
            if entry.io_lock.locked():
                return False
            alive = getattr(entry.proc, "returncode", None) is None
            now = time.monotonic()
            expired = (now - entry.last_used) >= max(0.0, float(idle_ttl_s))
            if not alive or expired:
                same_loop = (not entry.loop.is_closed()) and (id(asyncio.get_running_loop()) == entry.loop_id)
                if same_loop:
                    await self._drop_locked()
                else:
                    self._drop_entry_sync()
                await _publish_warm_state_safe(None)
                return True
            await _publish_warm_state_safe(self.snapshot_status())
            return False

    async def acquire(
        self,
        *,
        py_exe: str,
        session_key: tuple[Any, ...],
        env_vars: dict[str, str],
        idle_ttl_s: float,
    ) -> _WarmWorkerEntry:
        """Return matching warm worker serialized under pool lock; never evicts an entry while `io_lock` is held."""
        pool_lock = self._get_pool_lock()
        while True:
            wait_entry: _WarmWorkerEntry | None = None
            await pool_lock.acquire()
            try:
                curr_loop = asyncio.get_running_loop()
                curr_loop_id = id(curr_loop)
                now = time.monotonic()

                entry = self._entry
                if entry is not None:
                    stale = (now - entry.last_used) > max(1.0, float(idle_ttl_s))
                    same_loop = (not entry.loop.is_closed()) and (entry.loop_id == curr_loop_id)
                    alive = getattr(entry.proc, "returncode", None) is None
                    same_key = entry.session_key == session_key
                    if alive and same_loop and not stale and same_key:
                        entry.last_used = now
                        await _publish_warm_state_safe(self.snapshot_status())
                        return entry
                    if same_loop and alive and entry.io_lock.locked():
                        wait_entry = entry
                    elif same_loop:
                        await self._drop_locked()
                    else:
                        self._drop_entry_sync()

                if wait_entry is None:
                    proc = await asyncio.create_subprocess_exec(
                        py_exe,
                        "-m",
                        "adapter.runner",
                        "--session-stdin",
                        cwd=str(RUNTIME_DIR),
                        stdin=asyncio.subprocess.PIPE,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        env=env_vars,
                        limit=_STREAM_LIMIT_BYTES,
                    )
                    _TRACKED_WORKER_PIDS.add(int(proc.pid))
                    self._last_worker_pid = int(proc.pid)
                    sink = _RotatingRedactedLogSink()
                    stderr_stream = getattr(proc, "stderr", None)
                    stderr_task = (
                        asyncio.create_task(_drain_stream_to_sink(stderr_stream, sink))
                        if (stderr_stream is not None and stderr_stream is not proc.stdout)
                        else None
                    )
                    entry = _WarmWorkerEntry(
                        py_exe=py_exe,
                        session_key=session_key,
                        proc=proc,
                        loop=curr_loop,
                        loop_id=curr_loop_id,
                        last_used=now,
                        stderr_sink=sink,
                        stderr_task=stderr_task,
                    )
                    self._entry = entry
                    await _publish_warm_state_safe(self.snapshot_status())
                    return entry
            finally:
                if pool_lock.locked():
                    pool_lock.release()

            async with wait_entry.io_lock:
                pass


_WARM_POOL = WarmRuntimeSessionPool()


def get_warm_runtime_pool() -> WarmRuntimeSessionPool:
    """Expose the process-wide single-slot warm runtime session pool (`UP-06`)."""
    return _WARM_POOL


async def close_warm_runtime_sessions(*, force: bool = False) -> None:
    """Shut down any active warm semantic runtime subprocess cleanly."""
    await _WARM_POOL.drop(force=force)


def get_warm_runtime_status() -> dict[str, Any]:
    """Return local warm runtime session PID/VRAM status."""
    return _WARM_POOL.snapshot_status(include_vram=True)


def _parse_unit_result_event(ev: dict[str, Any], *, default_mode: str) -> UnitResult:
    payload = ev.get("payload")
    if payload is None and ev.get("payload_path"):
        payload = json.loads(Path(ev["payload_path"]).read_text(encoding="utf-8"))
    vectors: list[VectorOut] = []
    if isinstance(ev.get("vectors"), list):
        for v_item in ev["vectors"]:
            if not isinstance(v_item, dict):
                continue
            raw_data = [float(x) for x in (v_item.get("data") or [])]
            if raw_data:
                vectors.append(
                    VectorOut(
                        slot=str(v_item.get("slot") or "page"),
                        data=raw_data,
                        dim=int(v_item.get("dim") or len(raw_data)),
                        normalized=bool(v_item.get("normalized", True)),
                    )
                )
    if ev.get("vectors_path"):
        vpath = Path(str(ev["vectors_path"]))
        if vpath.suffix.lower() == ".npz":
            with np.load(vpath) as npz_data:
                slot_specs = ev.get("vector_slots") or []
                if slot_specs:
                    for sp in slot_specs:
                        arr = np.asarray(npz_data[str(sp["key"])], dtype=np.float32).reshape(-1)
                        vectors.append(
                            VectorOut(
                                slot=str(sp["slot"]),
                                data=[float(x) for x in arr],
                                dim=int(arr.size),
                                normalized=bool(sp.get("normalized", True)),
                            )
                        )
                else:
                    for k in npz_data.files:
                        arr = np.asarray(npz_data[k], dtype=np.float32).reshape(-1)
                        vectors.append(
                            VectorOut(
                                slot=str(k),
                                data=[float(x) for x in arr],
                                dim=int(arr.size),
                                normalized=True,
                            )
                        )
        else:
            arr = np.load(vpath)
            vectors.append(
                VectorOut(
                    slot=str(ev.get("vector_slot") or "page"),
                    data=[float(x) for x in arr.reshape(-1)],
                    dim=int(arr.size),
                    normalized=bool(ev.get("vector_normalized", True)),
                )
            )
    return UnitResult(
        unit_id=str(ev["unit_id"]),
        payload=dict(payload or {}),
        mode=str(ev.get("mode", default_mode)),
        quality=dict(ev.get("quality") or {}),
        vectors=vectors,
        timings=dict(ev.get("timings") or {}),
    )


class SubprocessStageRunner:
    """Executes a batch/chunk of `ExecutionUnit`s inside an isolated Python subprocess (`sf-runtime/1`)."""

    def __init__(
        self,
        *,
        stage_key: str,
        stage_version: str = "1.0.0",
        mode: str = "model",
        models: list[dict[str, Any]] | None = None,
        model_keys: list[str] | None = None,
        model_key_candidates: list[list[str]] | None = None,
        timeout_sec: float = 600.0,
    ) -> None:
        self.stage_key = stage_key
        self.stage_version = stage_version
        self.mode = mode
        self.models = list(models or [])
        self.model_keys = list(model_keys or [])
        self.model_key_candidates = [list(c) for c in (model_key_candidates or [])]
        self.timeout_sec = timeout_sec

    def resolve_models_sync(self, sem: SemanticSettings) -> tuple[list[dict[str, Any]], list[str]]:
        """Resolve local verified model references or return honest missing reasons."""
        if self.models:
            missing: list[str] = []
            for m in self.models:
                mdir = Path(m.get("dir", ""))
                if not (mdir / "manifest.json").is_file():
                    missing.append(f"MODEL_NOT_VERIFIED:{m.get('model_key')}")
            return ([] if missing else self.models), missing

        candidates = list(self.model_key_candidates)
        if self.model_keys and self.model_keys not in candidates:
            candidates.insert(0, self.model_keys)
        if not candidates:
            return [], ["NO_RUNTIME_MODELS_CONFIGURED"]

        from backend.services.semantic.registry.model_manager import ModelManager, ModelVerificationError

        mgr = ModelManager(sem_settings=sem)
        first_reasons: list[str] = []
        for idx, group in enumerate(candidates):
            try:
                refs = mgr.resolve_runtime_model_refs(group)
                return refs, []
            except (ModelVerificationError, KeyError):
                if idx == 0:
                    for mk in group:
                        try:
                            mgr.verify_local_model(mk, verify_file_hashes=False)
                        except (ModelVerificationError, KeyError):
                            first_reasons.append(f"MODEL_NOT_INSTALLED:{mk}")
        return [], (first_reasons or [f"MODEL_NOT_INSTALLED:{candidates[0][0]}"])

    def _resolve_python_executable(self, sem: SemanticSettings) -> str:
        if sem.runtime_python_path and Path(sem.runtime_python_path).is_file():
            return str(Path(sem.runtime_python_path))
        venv_win = RUNTIME_DIR / ".venv" / "Scripts" / "python.exe"
        if venv_win.is_file():
            return str(venv_win)
        venv_posix = RUNTIME_DIR / ".venv" / "bin" / "python"
        if venv_posix.is_file():
            return str(venv_posix)
        return sys.executable

    def readiness_sync(self, sem: SemanticSettings) -> Readiness:
        refs, missing = self.resolve_models_sync(sem)
        if missing:
            return Readiness(status="unavailable", reasons=missing)
        if not refs:
            return Readiness(status="unavailable", reasons=["NO_RUNTIME_MODELS_CONFIGURED"])
        return Readiness(status="ready", mode=self.mode)

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        return self.readiness_sync(sem)

    async def run(
        self,
        units: list[ExecutionUnit],
        ctx: Any,
        *,
        fence_check: Callable[[], Awaitable[bool] | bool] | None = None,
    ) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        cfg = dict(ctx_dict.get("config") or {})
        batch_size = max(1, int(ctx_dict.get("batch_size", 8) or 8))
        py_exe = self._resolve_python_executable(sem)

        @asynccontextmanager
        async def _noop_lock() -> AsyncIterator[None]:
            yield None

        requires_gpu = ctx_dict.get("requires_gpu_lock")
        if requires_gpu is None:
            requires_gpu = stage_requires_gpu_lock(self.stage_key)

        if bool(requires_gpu):
            gpu_lock = ctx_dict.get("gpu_lock")
            if gpu_lock is None:
                job_tag = str(ctx_dict.get("job_id") or "direct")
                worker_tag = str(ctx_dict.get("worker_id") or f"pid{os.getpid()}")
                gpu_lock = SemanticGpuLock(
                    redis_client=resolve_redis_client(ctx_dict.get("redis_client")),
                    owner=f"{worker_tag}:{job_tag}:{self.stage_key}",
                    ttl_ms=max(1000, int(sem.lease_seconds_gpu * 1000)),
                    db=ctx_dict.get("db"),
                    respect_translation_gpu=bool(sem.respect_translation_gpu),
                    concurrency=int(sem.gpu_concurrency),
                )
            lock_cm = gpu_lock.hold(
                timeout_s=float(ctx_dict.get("gpu_lock_timeout_s", sem.gpu_lock_timeout_s)),
            )
        else:
            lock_cm = _noop_lock()

        with tempfile.TemporaryDirectory(prefix="sf_rt_") as tmp_dir_str:
            work_dir = Path(tmp_dir_str)
            results_dir = work_dir / "results"
            results_dir.mkdir(parents=True, exist_ok=True)
            cancel_token = work_dir / "cancel.token"

            unit_entries: list[dict[str, Any]] = []
            for idx, u in enumerate(units):
                img_path = u.image_path
                if not img_path and u.image_bytes is not None:
                    staged_img = work_dir / f"unit_{idx}.img"
                    staged_img.write_bytes(u.image_bytes)
                    img_path = str(staged_img)
                entry: dict[str, Any] = {
                    "unit_id": u.unit_id,
                    "inputs": u.inputs or {},
                }
                if u.page_uid:
                    entry["page_uid"] = u.page_uid
                if img_path:
                    entry["image_path"] = str(img_path)
                if u.idempotency_key:
                    entry["idempotency_key"] = u.idempotency_key
                unit_entries.append(entry)

            envelope: dict[str, Any] = {
                "protocol": "sf-runtime/1",
                "stage_key": self.stage_key,
                "stage_version": self.stage_version,
                "mode": self.mode,
                "batch_size": batch_size,
                "config": cfg,
                "paths": {
                    "workdir": str(work_dir),
                    "models_dir": str(sem.resolved_models_dir),
                    "cancel_token": str(cancel_token),
                    "results_dir": str(results_dir),
                },
                "units": unit_entries,
            }
            if ctx_dict.get("job_id"):
                envelope["job_id"] = str(ctx_dict["job_id"])
            resolved_models = list(self.models)
            if not resolved_models and (self.model_keys or self.model_key_candidates):
                resolved_models, missing_reasons = self.resolve_models_sync(sem)
                if missing_reasons:
                    raise MissingRuntimeModelError("; ".join(missing_reasons))
            if resolved_models:
                envelope["models"] = resolved_models

            jsonschema.validate(instance=envelope, schema=_load_envelope_schema())

            env_vars = dict(os.environ)
            env_vars["PYTHONUTF8"] = "1"

            job_seg = _safe_log_segment(str(ctx_dict.get("job_id") or "direct"), "direct")
            stage_seg = _safe_log_segment(self.stage_key, "stage")
            chunk_log_path = RUNTIME_LOGS_DIR / job_seg / f"{stage_seg}.log"
            try:
                chunk_log_rel = chunk_log_path.relative_to(REPO_ROOT).as_posix()
            except ValueError:
                chunk_log_rel = str(chunk_log_path)

            yielded_items: list[UnitResult | UnitFailure] = []
            oom_message: str | None = None
            missing_model_msg: str | None = None
            last_err_details: dict[str, Any] | None = None

            def _build_err_details(sink: _RotatingRedactedLogSink | None) -> dict[str, Any] | None:
                if sink is None:
                    return None
                tail = sink.get_tail().strip()
                if not tail and (sink.log_path is None or not sink.log_path.is_file()):
                    return None
                out: dict[str, Any] = {"log_file": chunk_log_rel}
                if tail:
                    out["stderr_tail"] = tail
                return out

            async def _check_fence() -> bool:
                if fence_check is None:
                    return True
                fence_ok = fence_check()
                if inspect.isawaitable(fence_ok):
                    fence_ok = await fence_ok
                return bool(fence_ok)

            def _handle_protocol_event(
                ev: dict[str, Any],
                *,
                err_details: dict[str, Any] | None = None,
            ) -> None:
                nonlocal oom_message, missing_model_msg
                ev_type = ev.get("type")
                if ev_type == "unit_result":
                    yielded_items.append(_parse_unit_result_event(ev, default_mode=self.mode))
                elif ev_type == "unit_failed":
                    if ev.get("code") in {"CUDA_OOM", "INSUFFICIENT_MEMORY"}:
                        oom_message = str(ev.get("message", "OOM"))
                    else:
                        yielded_items.append(
                            UnitFailure(
                                unit_id=str(ev["unit_id"]),
                                code=str(ev.get("code", "RUNTIME_UNIT_ERROR")),
                                message=str(ev.get("message", "")),
                                retryable=bool(ev.get("retryable", False)),
                                details=err_details,
                            )
                        )
                elif ev_type == "error":
                    if ev.get("code") == "MODEL_MISSING":
                        missing_model_msg = str(ev.get("message", "Missing model"))
                    elif ev.get("code") == "INSUFFICIENT_MEMORY":
                        oom_message = str(ev.get("message", "Insufficient memory"))

            async def _run_cold_v1() -> int:
                nonlocal oom_message, missing_model_msg, last_err_details
                yielded_items.clear()
                oom_message = None
                missing_model_msg = None
                last_err_details = None
                envelope_v1 = {**envelope, "protocol": "sf-runtime/1"}
                v1_bytes = json.dumps(envelope_v1, ensure_ascii=False).encode("utf-8")
                cold_sink = _RotatingRedactedLogSink(chunk_log_path)
                proc = await asyncio.create_subprocess_exec(
                    py_exe,
                    "-m",
                    "adapter.runner",
                    "--envelope-stdin",
                    cwd=str(RUNTIME_DIR),
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    env=env_vars,
                    limit=_STREAM_LIMIT_BYTES,
                )

                assert proc.stdin is not None
                assert proc.stdout is not None
                stderr_stream = getattr(proc, "stderr", None)
                stderr_task = (
                    asyncio.create_task(_drain_stream_to_sink(stderr_stream, cold_sink))
                    if (stderr_stream is not None and stderr_stream is not proc.stdout)
                    else None
                )

                proc.stdin.write(v1_bytes)
                await proc.stdin.drain()
                proc.stdin.close()

                try:
                    while True:
                        if not await _check_fence():
                            cancel_token.write_text("stale_fence", encoding="utf-8")
                            _kill_process_tree(proc.pid)
                            break

                        raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=self.timeout_sec)
                        if not raw_line:
                            break
                        line = raw_line.decode("utf-8", errors="replace").strip()
                        if not line.startswith("EVENT:"):
                            continue
                        ev_parsed = json.loads(line[6:])
                        if ev_parsed.get("type") == "unit_failed":
                            await asyncio.sleep(0.02)
                            _handle_protocol_event(ev_parsed, err_details=_build_err_details(cold_sink))
                        else:
                            _handle_protocol_event(ev_parsed)

                    if stderr_task is not None:
                        with contextlib.suppress(asyncio.TimeoutError, asyncio.CancelledError, Exception):
                            await asyncio.wait_for(stderr_task, timeout=1.0)
                    last_err_details = _build_err_details(cold_sink)
                    tail = (last_err_details or {}).get("stderr_tail", "")
                    if tail:
                        logger.debug("semantic-runtime stderr (%s): %s", self.stage_key, tail)

                    rc = await asyncio.wait_for(proc.wait(), timeout=10.0)
                    if yielded_items and last_err_details:
                        for idx, yi in enumerate(yielded_items):
                            if isinstance(yi, UnitFailure) and yi.details is None:
                                yielded_items[idx] = yi.model_copy(update={"details": last_err_details})
                    return rc
                except asyncio.TimeoutError as exc:
                    cancel_token.write_text("timeout", encoding="utf-8")
                    if stderr_task is not None and not stderr_task.done():
                        stderr_task.cancel()
                    _kill_process_tree(proc.pid)
                    raise TimeoutError(f"Runtime timed out for stage '{self.stage_key}'") from exc
                except BaseException:
                    cancel_token.write_text("cancelled", encoding="utf-8")
                    if stderr_task is not None and not stderr_task.done():
                        stderr_task.cancel()
                    _kill_process_tree(proc.pid)
                    raise

            async def _run_warm_v2() -> int:
                nonlocal oom_message, missing_model_msg, last_err_details
                yielded_items.clear()
                oom_message = None
                missing_model_msg = None
                last_err_details = None
                model_group = tuple(sorted(str(m.get("model_key") or "") for m in resolved_models)) or (self.stage_key,)
                session_key = (py_exe, model_group, build_warm_session_config_signature(sem))
                entry = await _WARM_POOL.acquire(
                    py_exe=py_exe,
                    session_key=session_key,
                    env_vars=env_vars,
                    idle_ttl_s=sem.runtime_idle_ttl_s,
                )
                req_id = f"req-{uuid4().hex[:12]}"
                envelope_v2 = {**envelope, "protocol": "sf-runtime/2"}
                req_bytes = (
                    json.dumps({"request_id": req_id, "envelope": envelope_v2}, ensure_ascii=False) + "\n"
                ).encode("utf-8")

                assert entry.proc.stdin is not None
                assert entry.proc.stdout is not None

                seen_any_for_req = False
                chunk_exit_code = 0
                async with entry.io_lock:
                    if entry.stderr_sink is not None:
                        entry.stderr_sink.set_target(chunk_log_path)
                    try:
                        entry.proc.stdin.write(req_bytes)
                        await entry.proc.stdin.drain()
                    except (BrokenPipeError, ConnectionResetError, OSError) as exc:
                        await asyncio.sleep(0.03)
                        last_err_details = _build_err_details(entry.stderr_sink)
                        await _WARM_POOL.drop(force=True)
                        raise _WarmWorkerBrokenError("Warm worker stdin closed before chunk write") from exc

                    try:
                        while True:
                            if not await _check_fence():
                                cancel_token.write_text("stale_fence", encoding="utf-8")
                                await _WARM_POOL.drop(force=True)
                                return 130

                            raw_line = await asyncio.wait_for(entry.proc.stdout.readline(), timeout=self.timeout_sec)
                            if not raw_line:
                                if entry.stderr_task is not None and not entry.stderr_task.done():
                                    with contextlib.suppress(asyncio.TimeoutError, asyncio.CancelledError, Exception):
                                        await asyncio.wait_for(asyncio.shield(entry.stderr_task), timeout=0.25)
                                last_err_details = _build_err_details(entry.stderr_sink)
                                await _WARM_POOL.drop(force=True)
                                if (
                                    not seen_any_for_req
                                    and not yielded_items
                                    and not missing_model_msg
                                    and not oom_message
                                ):
                                    raise _WarmWorkerBrokenError("Warm worker EOF before emitting events")
                                raise RuntimeProtocolError(
                                    f"Warm runtime exited unexpectedly during stage '{self.stage_key}'",
                                    details=last_err_details,
                                )

                            line = raw_line.decode("utf-8", errors="replace").strip()
                            if not line.startswith("EVENT:"):
                                continue
                            ev = json.loads(line[6:])
                            ev_req = ev.get("request_id")
                            if ev_req is not None and str(ev_req) != req_id:
                                continue
                            seen_any_for_req = True
                            if ev.get("type") == "session_chunk_done":
                                chunk_exit_code = int(ev.get("exit_code", 0))
                                break
                            if ev.get("type") == "unit_failed":
                                await asyncio.sleep(0.02)
                                _handle_protocol_event(ev, err_details=_build_err_details(entry.stderr_sink))
                            else:
                                _handle_protocol_event(ev)

                        if chunk_exit_code != 0 or oom_message or yielded_items:
                            await asyncio.sleep(0.02)
                            last_err_details = _build_err_details(entry.stderr_sink)
                            if yielded_items and last_err_details:
                                for idx, yi in enumerate(yielded_items):
                                    if isinstance(yi, UnitFailure) and yi.details is None:
                                        yielded_items[idx] = yi.model_copy(update={"details": last_err_details})
                        entry.last_used = time.monotonic()
                        if chunk_exit_code == 4 or oom_message:
                            await _WARM_POOL.drop(force=True)
                        elif chunk_exit_code not in (0, 3, 130):
                            await _WARM_POOL.drop(force=True)
                        return chunk_exit_code
                    except asyncio.TimeoutError as exc:
                        cancel_token.write_text("timeout", encoding="utf-8")
                        await _WARM_POOL.drop(force=True)
                        raise TimeoutError(f"Runtime timed out for stage '{self.stage_key}'") from exc
                    except _WarmWorkerBrokenError:
                        raise
                    except BaseException:
                        cancel_token.write_text("cancelled", encoding="utf-8")
                        await _WARM_POOL.drop(force=True)
                        raise

            keep_warm_opt = ctx_dict.get("keep_warm")
            use_warm = bool(sem.runtime_keep_warm if keep_warm_opt is None else keep_warm_opt)

            async with lock_cm:
                if use_warm:
                    try:
                        return_code = await _run_warm_v2()
                    except _WarmWorkerBrokenError:
                        return_code = await _run_cold_v1()
                else:
                    return_code = await _run_cold_v1()

            if return_code == 3 or missing_model_msg:
                raise MissingRuntimeModelError(missing_model_msg or f"Missing model for '{self.stage_key}'")
            if return_code == 4 or oom_message:
                raise OOMRetryError(
                    oom_message or f"Insufficient memory in runtime for '{self.stage_key}'",
                    details=last_err_details,
                )
            if return_code not in (0, 130):
                raise RuntimeProtocolError(
                    f"Runtime exited with code {return_code} for '{self.stage_key}'",
                    details=last_err_details,
                )

            for item in yielded_items:
                yield item
