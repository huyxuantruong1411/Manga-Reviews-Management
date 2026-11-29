"""Unit tests for SEMANTIC_* configuration and domain validation (SF-001)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from backend.config import Settings


def test_semantic_config_defaults_are_safe_and_disabled():
    cfg = Settings(_env_file=None)
    assert cfg.semantic_enabled is False
    assert cfg.semantic_profile == "auto"
    assert cfg.semantic_allow_noncommercial_models is False
    assert cfg.semantic_allow_cpu_slow is False
    assert cfg.semantic_vlm_backend == "off"
    assert cfg.semantic_vlm_allow_external_upload is False
    assert cfg.semantic_vlm_max_pages_per_job == 200
    assert cfg.semantic_max_pages_per_job == 5000
    assert cfg.semantic_max_pages_per_set == 50000
    assert cfg.semantic_confirm_pages == 1000
    assert cfg.semantic_gpu_concurrency == 1
    assert cfg.semantic_cpu_concurrency == 0
    assert cfg.semantic_respect_translation_gpu is True
    assert cfg.semantic_lease_seconds_cpu == 90
    assert cfg.semantic_lease_seconds_gpu == 180
    assert cfg.semantic_staged_ttl_min == 60
    assert cfg.semantic_artifact_warn_gb == 20
    assert cfg.semantic_auto_curate_on_import is False
    assert cfg.semantic_hitl_max_open == 50
    assert cfg.semantic_export_ttl_days == 14
    assert cfg.semantic_qa_enabled is True
    assert cfg.semantic_psi_lock_enabled is True


def test_semantic_config_domain_validation_rejects_invalid_values():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_profile="tpu_99")
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_vlm_backend="anthropic_magic")
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_max_pages_per_job=0)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_max_pages_per_set=60000)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_lease_seconds_cpu=5)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_gpu_concurrency=0)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, semantic_hitl_max_open=0)


def test_semantic_settings_adapter_resolves_effective_cpu_concurrency():
    from backend.services.semantic.config import SemanticSettings, get_semantic_settings

    raw = Settings(_env_file=None, semantic_cpu_concurrency=0, semantic_profile="gpu6")
    sem = SemanticSettings.from_app_settings(raw)
    assert sem.enabled is False
    assert sem.effective_cpu_concurrency >= 1
    assert sem.profile == "gpu6"
    assert isinstance(get_semantic_settings(), SemanticSettings)
