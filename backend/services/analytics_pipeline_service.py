"""Background orchestration service for UI-triggered Medallion Analytics pipeline runs.

Keeps AnalyticsLabService strictly read-only while letting end users refresh snapshots,
monitor redacted progress logs, cancel running jobs, and activate verified releases
directly from the web UI (no CLI required).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import threading
import uuid
from collections import deque
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from backend.services.analytics_lab_service import (
    AnalyticsLabForbiddenError,
    AnalyticsLabInvalidInputError,
    AnalyticsLabNotFoundError,
    analytics_lab_service,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
DATE_DIR_RE = re.compile(r"^dt=(\d{4}-\d{2}-\d{2})$")
MONGO_URI_RE = re.compile(r"mongodb(?:\+srv)?://[^\s\"']+", re.IGNORECASE)
PUBLISHED_RELEASE_RE = re.compile(r"Published active release pointer ->\s*([A-Za-z0-9][A-Za-z0-9._-]{0,63})")

PipelineMode = Literal["full", "rebuild_latest"]
PipelineState = Literal["idle", "running", "cancelling", "succeeded", "failed", "cancelled"]


class AnalyticsPipelineError(Exception):
    """Base error for Analytics pipeline orchestration."""


class AnalyticsPipelineBusyError(AnalyticsPipelineError):
    """Raised when attempting to run or switch releases while another job is active."""


class AnalyticsPipelineInvalidRequestError(AnalyticsPipelineError):
    """Raised when requested pipeline operation cannot proceed due to missing prerequisites."""


class AnalyticsPipelineService:
    """Single-flight background runner for analytics.scripts.run_pipeline."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._cancel_requested = False
        self._job_id: str | None = None
        self._status: PipelineState = "idle"
        self._mode: PipelineMode | None = None
        self._stage: str = "Sẵn sàng"
        self._progress_pct: int = 0
        self._started_at: str | None = None
        self._completed_at: str | None = None
        self._last_release_id: str | None = None
        self._error_message: str | None = None
        self._logs: deque[str] = deque(maxlen=80)

    def _reset_for_tests(self) -> None:
        with self._lock:
            self._proc = None
            self._cancel_requested = False
            self._job_id = None
            self._status = "idle"
            self._mode = None
            self._stage = "Sẵn sàng"
            self._progress_pct = 0
            self._started_at = None
            self._completed_at = None
            self._last_release_id = None
            self._error_message = None
            self._logs.clear()

    def list_available_bronze_snapshots(self) -> list[str]:
        home = analytics_lab_service.get_analytics_home()
        mangas_dir = home / "lake" / "bronze" / "mangas"
        if not mangas_dir.is_dir():
            return []
        dates: list[str] = []
        for entry in mangas_dir.iterdir():
            if not entry.is_dir():
                continue
            m = DATE_DIR_RE.match(entry.name)
            if m:
                dates.append(m.group(1))
        dates.sort(reverse=True)
        return dates

    def _resolve_command(
        self,
        *,
        mode: PipelineMode,
        force_extract: bool,
        existing_snapshot: str | None,
    ) -> list[str]:
        win_python = REPO_ROOT / "analytics" / ".venv" / "Scripts" / "python.exe"
        posix_python = REPO_ROOT / "analytics" / ".venv" / "bin" / "python"
        if win_python.is_file():
            base_cmd = [str(win_python), "-m", "analytics.scripts.run_pipeline"]
        elif posix_python.is_file():
            base_cmd = [str(posix_python), "-m", "analytics.scripts.run_pipeline"]
        else:
            uv_bin = shutil.which("uv")
            if not uv_bin:
                raise AnalyticsPipelineInvalidRequestError(
                    "Không tìm thấy môi trường Python analytics hoặc lệnh uv trên máy chủ."
                )
            base_cmd = [uv_bin, "run", "--project", "analytics", "python", "-m", "analytics.scripts.run_pipeline"]

        if mode == "rebuild_latest":
            if not existing_snapshot:
                raise AnalyticsPipelineInvalidRequestError(
                    "Chưa có snapshot Bronze cục bộ để tính lại nhanh. Hãy chọn 'Cập nhật dữ liệu ngay'."
                )
            return [*base_cmd, "--skip-extract", "--existing-snapshot", existing_snapshot]

        cmd = [*base_cmd, "--allow-existing-uri"]
        if force_extract:
            cmd.append("--force")
        return cmd

    def _redact_log_line(self, line: str, home: Path) -> str:
        clean = line.rstrip("\r\n")
        clean = MONGO_URI_RE.sub("mongodb://***", clean)
        for path_obj, placeholder in ((home.resolve(), "<analytics_home>"), (REPO_ROOT.resolve(), "<workspace>")):
            raw = str(path_obj)
            clean = clean.replace(raw, placeholder)
            clean = clean.replace(raw.replace("\\", "/"), placeholder)
        return clean

    def _infer_stage(self, line: str) -> tuple[str, int, str | None] | None:
        m_pub = PUBLISHED_RELEASE_RE.search(line)
        if m_pub:
            return ("Đang hoàn tất xuất bản release mới", 95, m_pub.group(1))
        if "Exported gld_" in line:
            return ("Đang xuất dữ liệu Arrow cho giao diện", 80, None)
        if "Running dbt build" in line:
            return ("Đang chạy dbt biến đổi Silver & Gold", 55, None)
        if "review_feature" in line or "extract_review_features" in line:
            return ("Đang phân tích đặc trưng review", 35, None)
        if "extract_bronze" in line or "Extracting" in line:
            return ("Đang trích xuất snapshot dữ liệu nguồn (read-only)", 15, None)
        return None

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "job_id": self._job_id,
                "status": self._status,
                "mode": self._mode,
                "stage": self._stage,
                "progress_pct": self._progress_pct,
                "started_at": self._started_at,
                "completed_at": self._completed_at,
                "last_release_id": self._last_release_id,
                "error_message": self._error_message,
                "recent_logs": list(self._logs),
                "available_bronze_snapshots": self.list_available_bronze_snapshots(),
            }

    def start_run(self, *, mode: PipelineMode = "full", force_extract: bool = False) -> dict[str, Any]:
        snapshots = self.list_available_bronze_snapshots()
        latest_snapshot = snapshots[0] if snapshots else None

        with self._lock:
            if self._status in ("running", "cancelling"):
                raise AnalyticsPipelineBusyError("Một tiến trình cập nhật dữ liệu đang chạy.")

            cmd = self._resolve_command(
                mode=mode,
                force_extract=force_extract,
                existing_snapshot=latest_snapshot,
            )
            home = analytics_lab_service.get_analytics_home()

            self._job_id = uuid.uuid4().hex[:12]
            self._status = "running"
            self._mode = mode
            self._stage = (
                "Đang chuẩn bị tính lại từ snapshot cục bộ..."
                if mode == "rebuild_latest"
                else "Đang khởi động trích xuất snapshot..."
            )
            self._progress_pct = 5
            self._started_at = datetime.now(UTC).isoformat()
            self._completed_at = None
            self._error_message = None
            self._cancel_requested = False
            self._logs.clear()

            env = os.environ.copy()
            env["ANALYTICS_HOME"] = str(home)
            env["PYTHONUNBUFFERED"] = "1"

            try:
                proc = subprocess.Popen(
                    cmd,
                    cwd=str(REPO_ROOT),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    shell=False,
                    env=env,
                )
            except OSError as exc:
                self._status = "failed"
                self._completed_at = datetime.now(UTC).isoformat()
                self._error_message = self._redact_log_line(f"Không thể khởi chạy pipeline: {exc}", home)
                raise AnalyticsPipelineInvalidRequestError(self._error_message) from exc

            self._proc = proc
            worker = threading.Thread(
                target=self._monitor_process,
                args=(proc, home),
                name=f"analytics-pipeline-{self._job_id}",
                daemon=True,
            )
            worker.start()

            return {
                "job_id": self._job_id,
                "status": self._status,
                "mode": self._mode,
                "stage": self._stage,
                "progress_pct": self._progress_pct,
                "started_at": self._started_at,
                "completed_at": self._completed_at,
                "last_release_id": self._last_release_id,
                "error_message": self._error_message,
                "recent_logs": list(self._logs),
                "available_bronze_snapshots": snapshots,
            }

    def _monitor_process(self, proc: subprocess.Popen[str], home: Path) -> None:
        detected_release_id: str | None = None
        last_line = ""
        try:
            if proc.stdout is not None:
                for raw_line in proc.stdout:
                    clean = self._redact_log_line(raw_line, home)
                    if not clean:
                        continue
                    last_line = clean
                    stage_info = self._infer_stage(clean)
                    with self._lock:
                        self._logs.append(clean)
                        if stage_info is not None:
                            stage_label, pct, rel_id = stage_info
                            self._stage = stage_label
                            if pct > self._progress_pct:
                                self._progress_pct = pct
                            if rel_id:
                                detected_release_id = rel_id
                                self._last_release_id = rel_id
            rc = proc.wait()
        except Exception as exc:
            rc = 1
            last_line = self._redact_log_line(f"Lỗi theo dõi tiến trình: {exc}", home)
        finally:
            if proc.stdout is not None:
                try:
                    proc.stdout.close()
                except Exception:
                    pass

        with self._lock:
            self._proc = None
            self._completed_at = datetime.now(UTC).isoformat()
            if self._cancel_requested:
                self._status = "cancelled"
                self._stage = "Đã hủy theo yêu cầu"
                self._error_message = None
            elif rc == 0:
                self._status = "succeeded"
                self._progress_pct = 100
                self._stage = "Cập nhật dữ liệu hoàn tất"
                if detected_release_id:
                    self._last_release_id = detected_release_id
                self._error_message = None
            else:
                self._status = "failed"
                self._stage = "Cập nhật dữ liệu thất bại"
                self._error_message = last_line or f"Pipeline thoát với mã lỗi {rc}"

    def cancel_run(self) -> dict[str, Any]:
        with self._lock:
            proc = self._proc
            if proc is None or self._status not in ("running", "cancelling"):
                return {
                    "job_id": self._job_id,
                    "status": self._status,
                    "mode": self._mode,
                    "stage": self._stage,
                    "progress_pct": self._progress_pct,
                    "started_at": self._started_at,
                    "completed_at": self._completed_at,
                    "last_release_id": self._last_release_id,
                    "error_message": self._error_message,
                    "recent_logs": list(self._logs),
                    "available_bronze_snapshots": self.list_available_bronze_snapshots(),
                }
            self._cancel_requested = True
            self._status = "cancelling"
            self._stage = "Đang hủy tiến trình..."
            try:
                proc.terminate()
            except OSError:
                try:
                    proc.kill()
                except OSError:
                    pass
            return {
                "job_id": self._job_id,
                "status": self._status,
                "mode": self._mode,
                "stage": self._stage,
                "progress_pct": self._progress_pct,
                "started_at": self._started_at,
                "completed_at": self._completed_at,
                "last_release_id": self._last_release_id,
                "error_message": self._error_message,
                "recent_logs": list(self._logs),
                "available_bronze_snapshots": self.list_available_bronze_snapshots(),
            }

    def activate_release(self, release_id: str) -> dict[str, Any]:
        with self._lock:
            if self._status in ("running", "cancelling"):
                raise AnalyticsPipelineBusyError("Không thể đổi phiên bản chính khi đang cập nhật dữ liệu.")

        # Validate manifest and safe release path via read-only service
        manifest = analytics_lab_service.get_manifest(release_id)
        datasets = manifest.get("datasets") or {}

        for ds_name, ds_meta in datasets.items():
            if not isinstance(ds_meta, dict) or not ds_meta.get("enabled", False):
                continue
            arrow_path, verified_meta = analytics_lab_service.resolve_dataset_arrow_file(release_id, ds_name)
            expected_sha = str(verified_meta.get("sha256") or "")
            if expected_sha:
                actual_sha = hashlib.sha256(arrow_path.read_bytes()).hexdigest()
                if actual_sha != expected_sha:
                    raise AnalyticsPipelineInvalidRequestError(
                        f"Dữ liệu dataset '{ds_name}' không khớp mã kiểm tra SHA-256."
                    )

        releases_root = analytics_lab_service.get_releases_root()
        manifest_path = releases_root / release_id / "manifest.json"
        if not manifest_path.is_file():
            raise AnalyticsLabNotFoundError(f"Manifest không tồn tại cho release '{release_id}'.")

        pointer_payload = {
            "release_id": release_id,
            "published_at": datetime.now(UTC).isoformat(),
            "snapshot_date": manifest.get("snapshot_date"),
            "manifest_sha256": hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
            "activated_from_ui": True,
        }
        tmp_pointer = releases_root / f".current_release.activate.{uuid.uuid4().hex[:8]}.tmp"
        final_pointer = releases_root / "current_release.json"
        tmp_pointer.write_text(json.dumps(pointer_payload, indent=2), encoding="utf-8")
        os.replace(tmp_pointer, final_pointer)

        with self._lock:
            self._last_release_id = release_id

        return {
            "active_release_id": release_id,
            "snapshot_date": manifest.get("snapshot_date"),
            "published_at": pointer_payload["published_at"],
        }


analytics_pipeline_service = AnalyticsPipelineService()

__all__ = [
    "AnalyticsLabForbiddenError",
    "AnalyticsLabInvalidInputError",
    "AnalyticsLabNotFoundError",
    "AnalyticsPipelineBusyError",
    "AnalyticsPipelineError",
    "AnalyticsPipelineInvalidRequestError",
    "AnalyticsPipelineService",
    "analytics_pipeline_service",
]
