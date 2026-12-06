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
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable
from uuid import uuid4

import jsonschema
import numpy as np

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
ENVELOPE_SCHEMA_PATH = SCHEMAS_DIR / "runtime_envelope.schema.json"
_SECRET_RE = re.compile(r"(api[_-]?key|token|secret|password)\s*[:=]\s*\S+", re.IGNORECASE)
_STREAM_LIMIT_BYTES = 16 * 1024 * 1024
_TRACKED_WORKER_PIDS: set[int] = set()


class MissingRuntimeModelError(RuntimeError):
    """Raised when the isolated runtime exits with code 3 (`MODEL_MISSING`)."""


class RuntimeProtocolError(RuntimeError):
    """Raised when envelope validation fails or subprocess exits abnormally."""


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


@dataclass
class _WarmWorkerEntry:
    py_exe: str
    session_key: tuple[str, tuple[str, ...]]
    proc: asyncio.subprocess.Process
    loop: asyncio.AbstractEventLoop
    loop_id: int
    last_used: float
    io_lock: asyncio.Lock = field(default_factory=asyncio.Lock)


def _close_proc_transports(proc: asyncio.subprocess.Process) -> None:
    if proc.stdin is not None:
        with contextlib.suppress(Exception):
            proc.stdin.close()
    transport = getattr(proc, "_transport", None)
    if transport is not None:
        with contextlib.suppress(Exception):
            transport.close()


class WarmRuntimeSessionPool:
    """Single-slot warm `sf-runtime/2` subprocess pool (`UP-06`: zero VRAM stacking)."""

    def __init__(self) -> None:
        self._entry: _WarmWorkerEntry | None = None
        self._last_worker_pid: int | None = None

    @property
    def active_pid(self) -> int | None:
        if self._entry is not None and self._entry.proc.returncode is None:
            return int(self._entry.proc.pid)
        return None

    @property
    def last_worker_pid(self) -> int | None:
        return self._last_worker_pid

    def _drop_entry_sync(self) -> None:
        entry = self._entry
        self._entry = None
        if entry is not None:
            _kill_process_tree(int(entry.proc.pid))
            _close_proc_transports(entry.proc)

    async def drop(self) -> None:
        """Terminate and clear the active warm subprocess asynchronously."""
        entry = self._entry
        self._entry = None
        if entry is None:
            return
        try:
            if (
                not entry.loop.is_closed()
                and id(asyncio.get_running_loop()) == entry.loop_id
                and entry.proc.returncode is None
                and entry.proc.stdin is not None
            ):
                entry.proc.stdin.write(b'{"command":"shutdown"}\n')
                await entry.proc.stdin.drain()
                with contextlib.suppress(Exception):
                    entry.proc.stdin.close()
                await asyncio.wait_for(entry.proc.wait(), timeout=2.0)
                _TRACKED_WORKER_PIDS.discard(int(entry.proc.pid))
                _close_proc_transports(entry.proc)
                return
        except Exception:
            pass
        _kill_process_tree(int(entry.proc.pid))
        _close_proc_transports(entry.proc)

    async def acquire(
        self,
        *,
        py_exe: str,
        session_key: tuple[str, tuple[str, ...]],
        env_vars: dict[str, str],
        idle_ttl_s: float,
    ) -> _WarmWorkerEntry:
        """Return the matching warm worker on the active event loop or respawn one cleanly."""
        curr_loop = asyncio.get_running_loop()
        curr_loop_id = id(curr_loop)
        now = time.monotonic()

        entry = self._entry
        if entry is not None:
            stale = (now - entry.last_used) > max(1.0, float(idle_ttl_s))
            same_loop = (not entry.loop.is_closed()) and (entry.loop_id == curr_loop_id)
            alive = entry.proc.returncode is None
            same_key = entry.session_key == session_key
            if alive and same_loop and not stale and same_key:
                entry.last_used = now
                return entry
            if same_loop:
                await self.drop()
            else:
                self._drop_entry_sync()

        proc = await asyncio.create_subprocess_exec(
            py_exe,
            "-m",
            "adapter.runner",
            "--session-stdin",
            cwd=str(RUNTIME_DIR),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            env=env_vars,
            limit=_STREAM_LIMIT_BYTES,
        )
        _TRACKED_WORKER_PIDS.add(int(proc.pid))
        self._last_worker_pid = int(proc.pid)
        entry = _WarmWorkerEntry(
            py_exe=py_exe,
            session_key=session_key,
            proc=proc,
            loop=curr_loop,
            loop_id=curr_loop_id,
            last_used=now,
        )
        self._entry = entry
        return entry


_WARM_POOL = WarmRuntimeSessionPool()


def get_warm_runtime_pool() -> WarmRuntimeSessionPool:
    """Expose the process-wide single-slot warm runtime session pool (`UP-06`)."""
    return _WARM_POOL


async def close_warm_runtime_sessions() -> None:
    """Shut down any active warm semantic runtime subprocess cleanly."""
    await _WARM_POOL.drop()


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

            yielded_items: list[UnitResult | UnitFailure] = []
            oom_message: str | None = None
            missing_model_msg: str | None = None

            async def _check_fence() -> bool:
                if fence_check is None:
                    return True
                fence_ok = fence_check()
                if inspect.isawaitable(fence_ok):
                    fence_ok = await fence_ok
                return bool(fence_ok)

            def _handle_protocol_event(ev: dict[str, Any]) -> None:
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
                            )
                        )
                elif ev_type == "error":
                    if ev.get("code") == "MODEL_MISSING":
                        missing_model_msg = str(ev.get("message", "Missing model"))
                    elif ev.get("code") == "INSUFFICIENT_MEMORY":
                        oom_message = str(ev.get("message", "Insufficient memory"))

            async def _run_cold_v1() -> int:
                nonlocal oom_message, missing_model_msg
                yielded_items.clear()
                oom_message = None
                missing_model_msg = None
                envelope_v1 = {**envelope, "protocol": "sf-runtime/1"}
                v1_bytes = json.dumps(envelope_v1, ensure_ascii=False).encode("utf-8")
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
                assert proc.stderr is not None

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
                        _handle_protocol_event(json.loads(line[6:]))

                    stderr_bytes = await proc.stderr.read()
                    if stderr_bytes:
                        redacted = _SECRET_RE.sub(
                            r"\1=***REDACTED***",
                            stderr_bytes.decode("utf-8", errors="replace").strip(),
                        )
                        if redacted:
                            logger.debug("semantic-runtime stderr (%s): %s", self.stage_key, redacted)

                    return await asyncio.wait_for(proc.wait(), timeout=10.0)
                except asyncio.TimeoutError as exc:
                    cancel_token.write_text("timeout", encoding="utf-8")
                    _kill_process_tree(proc.pid)
                    raise TimeoutError(f"Runtime timed out for stage '{self.stage_key}'") from exc
                except BaseException:
                    cancel_token.write_text("cancelled", encoding="utf-8")
                    _kill_process_tree(proc.pid)
                    raise

            async def _run_warm_v2() -> int:
                nonlocal oom_message, missing_model_msg
                yielded_items.clear()
                oom_message = None
                missing_model_msg = None
                model_group = tuple(sorted(str(m.get("model_key") or "") for m in resolved_models)) or (self.stage_key,)
                session_key = (py_exe, model_group)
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
                    try:
                        entry.proc.stdin.write(req_bytes)
                        await entry.proc.stdin.drain()
                    except (BrokenPipeError, ConnectionResetError, OSError) as exc:
                        await _WARM_POOL.drop()
                        raise _WarmWorkerBrokenError("Warm worker stdin closed before chunk write") from exc

                    try:
                        while True:
                            if not await _check_fence():
                                cancel_token.write_text("stale_fence", encoding="utf-8")
                                await _WARM_POOL.drop()
                                return 130

                            raw_line = await asyncio.wait_for(entry.proc.stdout.readline(), timeout=self.timeout_sec)
                            if not raw_line:
                                await _WARM_POOL.drop()
                                if (
                                    not seen_any_for_req
                                    and not yielded_items
                                    and not missing_model_msg
                                    and not oom_message
                                ):
                                    raise _WarmWorkerBrokenError("Warm worker EOF before emitting events")
                                raise RuntimeProtocolError(
                                    f"Warm runtime exited unexpectedly during stage '{self.stage_key}'"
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
                            _handle_protocol_event(ev)

                        entry.last_used = time.monotonic()
                        if chunk_exit_code == 4 or oom_message:
                            await _WARM_POOL.drop()
                        elif chunk_exit_code not in (0, 3, 130):
                            await _WARM_POOL.drop()
                        return chunk_exit_code
                    except asyncio.TimeoutError as exc:
                        cancel_token.write_text("timeout", encoding="utf-8")
                        await _WARM_POOL.drop()
                        raise TimeoutError(f"Runtime timed out for stage '{self.stage_key}'") from exc
                    except _WarmWorkerBrokenError:
                        raise
                    except BaseException:
                        cancel_token.write_text("cancelled", encoding="utf-8")
                        await _WARM_POOL.drop()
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
                raise OOMRetryError(oom_message or f"Insufficient memory in runtime for '{self.stage_key}'")
            if return_code not in (0, 130):
                raise RuntimeProtocolError(f"Runtime exited with code {return_code} for '{self.stage_key}'")

            for item in yielded_items:
                yield item
