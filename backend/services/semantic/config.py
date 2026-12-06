"""Typed Semantic Feature Extraction configuration adapter."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from backend.config import Settings, settings

REPO_ROOT = Path(__file__).resolve().parents[3]
SCHEMAS_DIR = Path(__file__).resolve().parent / "schemas"


class SemanticSettings(BaseModel):
    """Validated view of SEMANTIC_* settings."""

    model_config = ConfigDict(frozen=True)

    enabled: bool = False
    profile: Literal["auto", "cpu", "gpu6", "gpu12", "gpu24", "external_or_gpu24"] = "auto"
    runtime_python_path: str = ""
    runtime_keep_warm: bool = True
    runtime_idle_ttl_s: float = Field(default=120.0, ge=5.0, le=3600.0)
    models_dir: str = "./semantic_models"
    lance_dir: str = "./lance_data"
    artifact_prefix: str = "semantic/"
    allow_noncommercial_models: bool = False
    allow_cpu_slow: bool = False
    vlm_backend: Literal["off", "gemini", "ollama", "openai_compat"] = "off"
    vlm_allow_external_upload: bool = False
    vlm_max_pages_per_job: int = Field(default=200, ge=1, le=5000)
    max_pages_per_job: int = Field(default=5000, ge=1, le=50000)
    max_pages_per_set: int = Field(default=50000, ge=1, le=50000)
    confirm_pages: int = Field(default=1000, ge=1, le=50000)
    gpu_concurrency: int = Field(default=1, ge=1, le=8)
    gpu_lock_timeout_s: float = Field(default=30.0, ge=0.1, le=600.0)
    cpu_concurrency: int = Field(default=0, ge=0, le=64)
    respect_translation_gpu: bool = True
    lease_seconds_cpu: int = Field(default=90, ge=15, le=3600)
    lease_seconds_gpu: int = Field(default=180, ge=30, le=3600)
    staged_ttl_min: int = Field(default=60, ge=5, le=10080)
    artifact_warn_gb: int = Field(default=20, ge=1, le=2000)
    auto_curate_on_import: bool = False
    hitl_max_open: int = Field(default=50, ge=1, le=5000)
    thresholds_file: str = "backend/semantic_thresholds.local.yaml"
    qa_policy_file: str = "backend/semantic_qa_policy.local.yaml"
    export_ttl_days: int = Field(default=14, ge=1, le=365)
    qa_enabled: bool = True
    psi_lock_enabled: bool = True

    @property
    def effective_cpu_concurrency(self) -> int:
        if self.cpu_concurrency > 0:
            return self.cpu_concurrency
        cores = os.cpu_count() or 2
        return max(1, min(4, cores // 2))

    @property
    def resolved_models_dir(self) -> Path:
        p = Path(self.models_dir)
        return p if p.is_absolute() else (REPO_ROOT / p).resolve()

    @property
    def resolved_lance_dir(self) -> Path:
        p = Path(self.lance_dir)
        return p if p.is_absolute() else (REPO_ROOT / p).resolve()

    @property
    def resolved_thresholds_file(self) -> Path:
        p = Path(self.thresholds_file)
        return p if p.is_absolute() else (REPO_ROOT / p).resolve()

    @property
    def resolved_qa_policy_file(self) -> Path:
        p = Path(self.qa_policy_file)
        return p if p.is_absolute() else (REPO_ROOT / p).resolve()

    @classmethod
    def from_app_settings(cls, app_settings: Settings) -> "SemanticSettings":
        keep_warm_raw = getattr(app_settings, "semantic_runtime_keep_warm", True)
        runtime_keep_warm = keep_warm_raw if isinstance(keep_warm_raw, bool) else True
        idle_ttl_raw = getattr(app_settings, "semantic_runtime_idle_ttl_s", 120.0)
        runtime_idle_ttl_s = (
            float(idle_ttl_raw)
            if isinstance(idle_ttl_raw, (int, float)) and not isinstance(idle_ttl_raw, bool)
            else 120.0
        )
        return cls(
            enabled=app_settings.semantic_enabled,
            profile=app_settings.semantic_profile,
            runtime_python_path=app_settings.semantic_runtime_python_path,
            runtime_keep_warm=runtime_keep_warm,
            runtime_idle_ttl_s=runtime_idle_ttl_s,
            models_dir=app_settings.semantic_models_dir,
            lance_dir=app_settings.semantic_lance_dir,
            artifact_prefix=app_settings.semantic_artifact_prefix,
            allow_noncommercial_models=app_settings.semantic_allow_noncommercial_models,
            allow_cpu_slow=app_settings.semantic_allow_cpu_slow,
            vlm_backend=app_settings.semantic_vlm_backend,
            vlm_allow_external_upload=app_settings.semantic_vlm_allow_external_upload,
            vlm_max_pages_per_job=app_settings.semantic_vlm_max_pages_per_job,
            max_pages_per_job=app_settings.semantic_max_pages_per_job,
            max_pages_per_set=app_settings.semantic_max_pages_per_set,
            confirm_pages=app_settings.semantic_confirm_pages,
            gpu_concurrency=app_settings.semantic_gpu_concurrency,
            gpu_lock_timeout_s=app_settings.semantic_gpu_lock_timeout_s,
            cpu_concurrency=app_settings.semantic_cpu_concurrency,
            respect_translation_gpu=app_settings.semantic_respect_translation_gpu,
            lease_seconds_cpu=app_settings.semantic_lease_seconds_cpu,
            lease_seconds_gpu=app_settings.semantic_lease_seconds_gpu,
            staged_ttl_min=app_settings.semantic_staged_ttl_min,
            artifact_warn_gb=app_settings.semantic_artifact_warn_gb,
            auto_curate_on_import=app_settings.semantic_auto_curate_on_import,
            hitl_max_open=app_settings.semantic_hitl_max_open,
            thresholds_file=app_settings.semantic_thresholds_file,
            qa_policy_file=app_settings.semantic_qa_policy_file,
            export_ttl_days=app_settings.semantic_export_ttl_days,
            qa_enabled=app_settings.semantic_qa_enabled,
            psi_lock_enabled=app_settings.semantic_psi_lock_enabled,
        )


def get_semantic_settings() -> SemanticSettings:
    return SemanticSettings.from_app_settings(settings)
