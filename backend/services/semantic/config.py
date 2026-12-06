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
    auto_start_worker: bool = False
    models_dir: str = "./semantic_models"
    lance_dir: str = "./lance_data"
    artifact_prefix: str = "semantic/"
    allow_noncommercial_models: bool = False
    allow_cpu_slow: bool = False
    vlm_backend: Literal["off", "gemini", "ollama", "openai_compat"] = "off"
    vlm_allow_external_upload: bool = False
    vlm_max_pages_per_job: int = Field(default=200, ge=1, le=5000)
    vlm_gemini_model: str = "gemini-2.5-flash"
    vlm_ollama_url: str = ""
    vlm_ollama_model: str = "qwen2.5-vl:7b"
    vlm_openai_base_url: str = "http://127.0.0.1:8001/v1"
    vlm_openai_model: str = "Qwen/Qwen2.5-VL-7B-Instruct"
    vlm_openai_api_key: str = ""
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
        def _b(attr: str, default: bool) -> bool:
            v = getattr(app_settings, attr, default)
            return v if isinstance(v, bool) else default

        def _f(attr: str, default: float) -> float:
            v = getattr(app_settings, attr, default)
            return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else default

        def _i(attr: str, default: int) -> int:
            v = getattr(app_settings, attr, default)
            return int(v) if isinstance(v, int) and not isinstance(v, bool) else default

        def _s(attr: str, default: str) -> str:
            v = getattr(app_settings, attr, default)
            return v if isinstance(v, str) else default

        profile_raw = _s("semantic_profile", "auto")
        profile = (
            profile_raw if profile_raw in {"auto", "cpu", "gpu6", "gpu12", "gpu24", "external_or_gpu24"} else "auto"
        )
        vlm_raw = _s("semantic_vlm_backend", "off")
        vlm_backend = vlm_raw if vlm_raw in {"off", "gemini", "ollama", "openai_compat"} else "off"

        return cls(
            enabled=_b("semantic_enabled", False),
            profile=profile,  # type: ignore[arg-type]
            runtime_python_path=_s("semantic_runtime_python_path", ""),
            runtime_keep_warm=_b("semantic_runtime_keep_warm", True),
            runtime_idle_ttl_s=_f("semantic_runtime_idle_ttl_s", 120.0),
            auto_start_worker=_b("semantic_auto_start_worker", False),
            models_dir=_s("semantic_models_dir", "./semantic_models"),
            lance_dir=_s("semantic_lance_dir", "./lance_data"),
            artifact_prefix=_s("semantic_artifact_prefix", "semantic/"),
            allow_noncommercial_models=_b("semantic_allow_noncommercial_models", False),
            allow_cpu_slow=_b("semantic_allow_cpu_slow", False),
            vlm_backend=vlm_backend,  # type: ignore[arg-type]
            vlm_allow_external_upload=_b("semantic_vlm_allow_external_upload", False),
            vlm_max_pages_per_job=_i("semantic_vlm_max_pages_per_job", 200),
            vlm_gemini_model=_s("semantic_vlm_gemini_model", "gemini-2.5-flash"),
            vlm_ollama_url=_s("semantic_vlm_ollama_url", ""),
            vlm_ollama_model=_s("semantic_vlm_ollama_model", "qwen2.5-vl:7b"),
            vlm_openai_base_url=_s("semantic_vlm_openai_base_url", "http://127.0.0.1:8001/v1"),
            vlm_openai_model=_s("semantic_vlm_openai_model", "Qwen/Qwen2.5-VL-7B-Instruct"),
            vlm_openai_api_key=_s("semantic_vlm_openai_api_key", ""),
            max_pages_per_job=_i("semantic_max_pages_per_job", 5000),
            max_pages_per_set=_i("semantic_max_pages_per_set", 50000),
            confirm_pages=_i("semantic_confirm_pages", 1000),
            gpu_concurrency=_i("semantic_gpu_concurrency", 1),
            gpu_lock_timeout_s=_f("semantic_gpu_lock_timeout_s", 30.0),
            cpu_concurrency=_i("semantic_cpu_concurrency", 0),
            respect_translation_gpu=_b("semantic_respect_translation_gpu", True),
            lease_seconds_cpu=_i("semantic_lease_seconds_cpu", 90),
            lease_seconds_gpu=_i("semantic_lease_seconds_gpu", 180),
            staged_ttl_min=_i("semantic_staged_ttl_min", 60),
            artifact_warn_gb=_i("semantic_artifact_warn_gb", 20),
            auto_curate_on_import=_b("semantic_auto_curate_on_import", False),
            hitl_max_open=_i("semantic_hitl_max_open", 50),
            thresholds_file=_s("semantic_thresholds_file", "backend/semantic_thresholds.local.yaml"),
            qa_policy_file=_s("semantic_qa_policy_file", "backend/semantic_qa_policy.local.yaml"),
            export_ttl_days=_i("semantic_export_ttl_days", 14),
            qa_enabled=_b("semantic_qa_enabled", True),
            psi_lock_enabled=_b("semantic_psi_lock_enabled", True),
        )


def get_semantic_settings() -> SemanticSettings:
    return SemanticSettings.from_app_settings(settings)
