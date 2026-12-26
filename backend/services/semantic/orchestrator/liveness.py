"""Shared liveness, PID check, stall annotation, and orphan ARQ lock cleanup helpers."""

from __future__ import annotations

import contextlib
import os
import pickle
from datetime import datetime, timezone
from typing import Any

STALE_HEARTBEAT_SECONDS = 90
STALE_QUEUED_SECONDS = 45
STALE_JOB_HEARTBEAT_SECONDS = 180
STALE_JOB_QUEUED_SECONDS = 60


def parse_utc(val: Any) -> datetime | None:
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


def annotate_job_stall(doc: dict[str, Any], *, now: datetime | None = None) -> dict[str, Any]:
    """Annotate an `sf_jobs` dict with `seconds_since_heartbeat`, `is_stalled`, and `stall_reason`."""
    ref_now = now or datetime.now(timezone.utc)
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=timezone.utc)
    state = str(doc.get("state") or "")
    hb_dt = parse_utc(
        doc.get("heartbeat_at") or doc.get("updated_at") or doc.get("started_at") or doc.get("created_at")
    )
    secs = max(0, int((ref_now - hb_dt).total_seconds())) if hb_dt is not None else None
    doc["seconds_since_heartbeat"] = secs
    if hb_dt is not None and doc.get("heartbeat_at") is not None:
        raw_hb = doc.get("heartbeat_at")
        if isinstance(raw_hb, datetime):
            doc["heartbeat_at"] = hb_dt.isoformat()

    is_stalled = False
    stall_reason: str | None = None
    worker_pid = doc.get("worker_pid")
    if state == "running":
        if isinstance(worker_pid, int) and worker_pid > 0 and not is_pid_alive(worker_pid):
            is_stalled = True
            stall_reason = f"Worker PID {worker_pid} đã ngừng hoạt động giữa chừng (job có thể đã bị treo/crash)."
        elif secs is not None and secs >= STALE_JOB_HEARTBEAT_SECONDS:
            is_stalled = True
            stall_reason = f"Không có nhịp tim mới trong {secs}s — tiến trình trích xuất có thể bị treo hoặc đã crash."
    elif state == "queued" and secs is not None and secs >= STALE_JOB_QUEUED_SECONDS:
        is_stalled = True
        stall_reason = f"Job chờ trong hàng đợi đã {secs}s nhưng worker chưa nhận chạy."

    doc["is_stalled"] = is_stalled
    doc["stall_reason"] = stall_reason
    return doc


def annotate_curation_stall(doc: dict[str, Any], *, now: datetime | None = None) -> dict[str, Any]:
    """Annotate an `sf_curation_runs` dict with `seconds_since_heartbeat`, `is_stalled`, and `stall_reason`."""
    ref_now = now or datetime.now(timezone.utc)
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=timezone.utc)
    state = str(doc.get("state") or "")
    hb_dt = parse_utc(doc.get("heartbeat_at") or doc.get("updated_at") or doc.get("started_at"))
    secs = max(0, int((ref_now - hb_dt).total_seconds())) if hb_dt is not None else None
    doc["seconds_since_heartbeat"] = secs
    if hb_dt is not None and doc.get("heartbeat_at") is not None:
        raw_hb = doc.get("heartbeat_at")
        if isinstance(raw_hb, datetime):
            doc["heartbeat_at"] = hb_dt.isoformat()

    is_stalled = False
    stall_reason: str | None = None
    worker_pid = doc.get("worker_pid")
    if state == "running":
        if isinstance(worker_pid, int) and worker_pid > 0 and not is_pid_alive(worker_pid):
            is_stalled = True
            stall_reason = f"Worker PID {worker_pid} đã ngừng hoạt động giữa chừng khi quét tinh tuyển."
        elif secs is not None and secs >= STALE_HEARTBEAT_SECONDS:
            is_stalled = True
            stall_reason = f"Không có nhịp tim mới trong {secs}s khi quét tinh tuyển."
    elif state == "queued" and secs is not None and secs >= STALE_QUEUED_SECONDS:
        is_stalled = True
        stall_reason = f"Tiến trình tinh tuyển chờ trong hàng đợi đã {secs}s."

    doc["is_stalled"] = is_stalled
    doc["stall_reason"] = stall_reason
    return doc


async def clear_orphan_arq_locks(
    fn_name: str,
    target_id: str,
    arq_job_id: str | None = None,
    *,
    redis_client: Any | None = None,
) -> int:
    """Delete stale `arq:in-progress:*`, `arq:retry:*`, `arq:job:*`, and queued zset entries for `(fn_name, target_id)`."""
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
                    and decoded.get("f") == fn_name
                    and tuple(decoded.get("a") or ())[:1] == (target_id,)
                ):
                    matched = True
            except Exception:
                matched = False
        elif isinstance(raw, str) and target_id in raw:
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
