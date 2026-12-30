"""Thread-safe in-memory registry & tracker for live Semantic export/PDF/bundle progress."""

from __future__ import annotations

import contextlib
import copy
import threading
import time
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from backend.services.semantic.orchestrator.events import get_event_broker

ExportOperationKind = Literal[
    "dataset_export",
    "audit_pdf_attach",
    "single_page_pdf",
    "single_page_bundle",
]

RETAIN_FINISHED_TTL_S = 180.0
MAX_OPERATIONS = 200


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _clamp_pct(value: int | float) -> int:
    return max(0, min(100, round(float(value))))


def sanitize_operation_id(raw: str | None) -> str:
    cleaned = (raw or "").strip()
    if cleaned:
        return cleaned[:128]
    return f"expop-{uuid4().hex[:12]}"


class ExportOperationTracker:
    """Handle passed through export services to push real-time stage progress & SSE activity events."""

    def __init__(self, registry: ExportProgressRegistry, operation_id: str) -> None:
        self._registry = registry
        self.operation_id = operation_id

    async def update(
        self,
        *,
        phase: str,
        step_label: str,
        progress_pct: int | float,
        current: int | None = None,
        total: int | None = None,
        detail: str | None = None,
        export_id: str | None = None,
        emit_log: bool = True,
        level: str = "info",
    ) -> None:
        snap = self._registry.update_operation(
            self.operation_id,
            phase=phase,
            step_label=step_label,
            progress_pct=progress_pct,
            current=current,
            total=total,
            detail=detail,
            export_id=export_id,
        )
        if not emit_log or snap is None:
            return
        msg_parts = [step_label]
        if detail:
            msg_parts.append(detail)
        elif snap["total"] > 0 and snap["current"] > 0:
            msg_parts.append(f"({snap['current']}/{snap['total']} {snap['unit']})")
        msg = f"[{snap['title']}] {' '.join(msg_parts)} — {snap['progress_pct']}%"
        with contextlib.suppress(Exception):
            await get_event_broker().emit_activity(
                source="export",
                level=level,
                message=msg,
                run_id=self.operation_id,
                phase=phase,
                step=step_label,
                current=snap["current"],
                total=snap["total"],
                metrics={
                    "operation_id": self.operation_id,
                    "export_id": snap.get("export_id"),
                    "kind": snap["kind"],
                    "progress_pct": snap["progress_pct"],
                    "elapsed_ms": snap["elapsed_ms"],
                    "detail": snap.get("detail"),
                },
            )

    async def complete(
        self,
        *,
        message: str,
        export_id: str | None = None,
        detail: str | None = None,
        total_bytes: int | None = None,
    ) -> None:
        snap = self._registry.finish_operation(
            self.operation_id,
            state="completed",
            phase="done",
            step_label=message,
            export_id=export_id,
            detail=detail,
            total_bytes=total_bytes,
            error=None,
        )
        if snap is None:
            return
        with contextlib.suppress(Exception):
            await get_event_broker().emit_activity(
                source="export",
                level="info",
                message=f"[{snap['title']}] {message}",
                run_id=self.operation_id,
                phase="done",
                step=message,
                current=snap["total"] if snap["total"] > 0 else snap["current"],
                total=snap["total"],
                metrics={
                    "operation_id": self.operation_id,
                    "export_id": snap.get("export_id"),
                    "kind": snap["kind"],
                    "progress_pct": 100,
                    "elapsed_ms": snap["elapsed_ms"],
                    "total_bytes": snap.get("total_bytes"),
                    "detail": snap.get("detail"),
                },
            )

    async def fail(self, *, message: str, error: str) -> None:
        snap = self._registry.finish_operation(
            self.operation_id,
            state="failed",
            phase="error",
            step_label=message,
            error=error,
        )
        if snap is None:
            return
        with contextlib.suppress(Exception):
            await get_event_broker().emit_activity(
                source="export",
                level="error",
                message=f"[{snap['title']}] {message}: {error}",
                run_id=self.operation_id,
                phase="error",
                step=message,
                current=snap["current"],
                total=snap["total"],
                metrics={
                    "operation_id": self.operation_id,
                    "export_id": snap.get("export_id"),
                    "kind": snap["kind"],
                    "progress_pct": snap["progress_pct"],
                    "elapsed_ms": snap["elapsed_ms"],
                    "error": error,
                },
            )


class ExportProgressRegistry:
    """Thread-safe registry tracking active & recently completed export/PDF/ZIP operations."""

    def __init__(
        self,
        *,
        retain_finished_ttl_s: float = RETAIN_FINISHED_TTL_S,
        max_operations: int = MAX_OPERATIONS,
    ) -> None:
        self._lock = threading.Lock()
        self._ops: dict[str, dict[str, Any]] = {}
        self._started_mono: dict[str, float] = {}
        self._finished_mono: dict[str, float] = {}
        self._ttl_s = retain_finished_ttl_s
        self._max_ops = max_operations

    def _prune_locked(self, now_mono: float) -> None:
        expired = [op_id for op_id, fin_at in self._finished_mono.items() if (now_mono - fin_at) > self._ttl_s]
        for op_id in expired:
            self._ops.pop(op_id, None)
            self._started_mono.pop(op_id, None)
            self._finished_mono.pop(op_id, None)

        if len(self._ops) > self._max_ops:
            finished_sorted = sorted(self._finished_mono.items(), key=lambda kv: kv[1])
            for op_id, _ in finished_sorted:
                if len(self._ops) <= self._max_ops:
                    break
                self._ops.pop(op_id, None)
                self._started_mono.pop(op_id, None)
                self._finished_mono.pop(op_id, None)

    def start_operation(
        self,
        *,
        operation_id: str | None = None,
        kind: ExportOperationKind,
        title: str,
        total: int = 0,
        unit: str = "trang",
        export_id: str | None = None,
    ) -> ExportOperationTracker:
        op_id = sanitize_operation_id(operation_id)
        now_iso = _now_iso()
        now_mono = time.monotonic()
        record: dict[str, Any] = {
            "operation_id": op_id,
            "export_id": export_id,
            "kind": kind,
            "title": title,
            "state": "running",
            "phase": "resolve",
            "step_label": "Đang khởi tạo tác vụ…",
            "progress_pct": 1,
            "current": 0,
            "total": max(0, total),
            "unit": unit,
            "detail": None,
            "started_at": now_iso,
            "updated_at": now_iso,
            "elapsed_ms": 0,
            "total_bytes": None,
            "error": None,
        }
        with self._lock:
            self._prune_locked(now_mono)
            self._ops[op_id] = record
            self._started_mono[op_id] = now_mono
            self._finished_mono.pop(op_id, None)
        return ExportOperationTracker(self, op_id)

    def update_operation(
        self,
        operation_id: str,
        *,
        phase: str,
        step_label: str,
        progress_pct: int | float,
        current: int | None = None,
        total: int | None = None,
        detail: str | None = None,
        export_id: str | None = None,
    ) -> dict[str, Any] | None:
        now_iso = _now_iso()
        now_mono = time.monotonic()
        with self._lock:
            rec = self._ops.get(operation_id)
            if rec is None:
                return None
            rec["phase"] = phase
            rec["step_label"] = step_label
            rec["progress_pct"] = _clamp_pct(progress_pct)
            if current is not None:
                rec["current"] = max(0, current)
            if total is not None:
                rec["total"] = max(0, total)
            if detail is not None:
                rec["detail"] = detail
            if export_id is not None:
                rec["export_id"] = export_id
            rec["updated_at"] = now_iso
            started = self._started_mono.get(operation_id, now_mono)
            rec["elapsed_ms"] = max(0, round((now_mono - started) * 1000))
            return copy.deepcopy(rec)

    def finish_operation(
        self,
        operation_id: str,
        *,
        state: Literal["completed", "failed"],
        phase: str,
        step_label: str,
        export_id: str | None = None,
        detail: str | None = None,
        total_bytes: int | None = None,
        error: str | None = None,
    ) -> dict[str, Any] | None:
        now_iso = _now_iso()
        now_mono = time.monotonic()
        with self._lock:
            rec = self._ops.get(operation_id)
            if rec is None:
                return None
            rec["state"] = state
            rec["phase"] = phase
            rec["step_label"] = step_label
            if state == "completed":
                rec["progress_pct"] = 100
                if rec["total"] > 0:
                    rec["current"] = rec["total"]
            if export_id is not None:
                rec["export_id"] = export_id
            if detail is not None:
                rec["detail"] = detail
            if total_bytes is not None:
                rec["total_bytes"] = total_bytes
            rec["error"] = error
            rec["updated_at"] = now_iso
            started = self._started_mono.get(operation_id, now_mono)
            rec["elapsed_ms"] = max(0, round((now_mono - started) * 1000))
            self._finished_mono[operation_id] = now_mono
            self._prune_locked(now_mono)
            return copy.deepcopy(rec)

    def list_active(self) -> list[dict[str, Any]]:
        now_mono = time.monotonic()
        with self._lock:
            self._prune_locked(now_mono)
            out: list[dict[str, Any]] = []
            for op_id, rec in self._ops.items():
                if rec.get("state") != "running":
                    continue
                snap = copy.deepcopy(rec)
                started = self._started_mono.get(op_id, now_mono)
                snap["elapsed_ms"] = max(0, round((now_mono - started) * 1000))
                out.append(snap)
            out.sort(key=lambda r: str(r.get("started_at") or ""), reverse=True)
            return out

    def get_operation(self, operation_id: str) -> dict[str, Any] | None:
        now_mono = time.monotonic()
        with self._lock:
            self._prune_locked(now_mono)
            rec = self._ops.get(operation_id)
            if rec is None:
                return None
            snap = copy.deepcopy(rec)
            if snap.get("state") == "running":
                started = self._started_mono.get(operation_id, now_mono)
                snap["elapsed_ms"] = max(0, round((now_mono - started) * 1000))
            return snap

    def clear(self) -> None:
        with self._lock:
            self._ops.clear()
            self._started_mono.clear()
            self._finished_mono.clear()


_GLOBAL_EXPORT_PROGRESS = ExportProgressRegistry()


def get_export_progress_registry() -> ExportProgressRegistry:
    return _GLOBAL_EXPORT_PROGRESS
