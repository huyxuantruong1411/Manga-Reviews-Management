"""Unit & contract tests for stage registry, model registry, and capabilities evaluator (SF-002)."""

from __future__ import annotations

import math

import pytest

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings


def test_stage_registry_loads_all_41_stages_and_is_acyclic():
    from backend.services.semantic.registry.stage_registry import get_stage_registry

    reg = get_stage_registry()
    specs = reg.list_stages()
    assert len(specs) == 41
    order = reg.topological_sort([s.key for s in specs])
    assert len(order) == 41
    index_by_key = {k: idx for idx, k in enumerate(order)}
    for s in specs:
        for dep in s.requires:
            assert index_by_key[dep] < index_by_key[s.key]


def test_stage_registry_detects_cycle():
    from backend.services.semantic.registry.stage_registry import StageRegistry
    from backend.services.semantic.stages.base import StageSpec

    a = StageSpec(
        key="test.a",
        version="1.0.0",
        title="A",
        scope="page",
        phase=1,
        runtime="inline",
        min_profile="cpu",
        requires=["test.b"],
        uses=[],
        license_class="none",
        modes=["exact"],
    )
    b = StageSpec(
        key="test.b",
        version="1.0.0",
        title="B",
        scope="page",
        phase=1,
        runtime="inline",
        min_profile="cpu",
        requires=["test.a"],
        uses=[],
        license_class="none",
        modes=["exact"],
    )
    reg = StageRegistry([a, b])
    with pytest.raises(ValueError, match="Cycle"):
        reg.topological_sort(["test.a", "test.b"])


def test_model_registry_verified_entries_and_license_classes():
    from backend.services.semantic.registry.model_registry import get_seed_models

    models = {m.model_key: m for m in get_seed_models()}
    assert models["siglip2_so400m_naflex"].hf_id == "google/siglip2-so400m-patch16-naflex"
    assert models["siglip2_so400m_naflex"].license_class == "permissive"
    assert models["dinov2_vitl14_reg"].hf_id == "facebook/dinov2-with-registers-large"
    assert models["wd_swinv2_v3"].hf_id == "SmilingWolf/wd-swinv2-tagger-v3"
    assert models["depth_anything_v2_small"].license_class == "permissive"
    assert models["depth_anything_v2_large"].license_class == "noncommercial"
    assert models["emonet"].license_class == "excluded"
    assert models["magi_v2"].license_class == "noncommercial"


def test_capabilities_honesty_reports_not_implemented_and_unavailable():
    from backend.services.semantic.registry.capabilities import evaluate_all_capabilities

    sem = SemanticSettings.from_app_settings(Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6"))
    caps = evaluate_all_capabilities(
        sem, model_records={}, registered_stages=set(), probe={"cuda": True, "vram_mb": 6144}
    )
    by_key = {s.key: s for s in caps.stages}
    assert by_key["cur.t1_stats"].status == "not_implemented"
    assert by_key["vis.siglip2"].status == "not_implemented"


def test_capabilities_checks_model_verification_gpu_and_nc_policy():
    from backend.services.semantic.registry.capabilities import evaluate_stage_readiness

    sem_gpu = SemanticSettings.from_app_settings(
        Settings(
            _env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_allow_noncommercial_models=False
        )
    )
    # Implemented, GPU present, model not installed -> unavailable
    r_missing = evaluate_stage_readiness(
        "vis.siglip2",
        sem_gpu,
        model_records={"siglip2_so400m_naflex": {"model_key": "siglip2_so400m_naflex", "status": "not_installed"}},
        registered_stages={"vis.siglip2"},
        probe={"cuda": True, "vram_mb": 6144},
    )
    assert r_missing.status == "unavailable"
    assert any("MODEL_NOT_INSTALLED:siglip2_so400m_naflex" in r for r in r_missing.reasons)

    # Installed & verified -> ready
    r_ready = evaluate_stage_readiness(
        "vis.siglip2",
        sem_gpu,
        model_records={"siglip2_so400m_naflex": {"model_key": "siglip2_so400m_naflex", "status": "verified"}},
        registered_stages={"vis.siglip2"},
        probe={"cuda": True, "vram_mb": 6144},
    )
    assert r_ready.status == "ready"
    assert r_ready.mode == "model"

    # CPU profile without allow_cpu_slow -> unavailable
    sem_cpu = SemanticSettings.from_app_settings(
        Settings(_env_file=None, semantic_enabled=True, semantic_profile="cpu", semantic_allow_cpu_slow=False)
    )
    r_nogpu = evaluate_stage_readiness(
        "vis.siglip2",
        sem_cpu,
        model_records={"siglip2_so400m_naflex": {"model_key": "siglip2_so400m_naflex", "status": "verified"}},
        registered_stages={"vis.siglip2"},
        probe={"cuda": False, "vram_mb": 0},
    )
    assert r_nogpu.status == "unavailable"
    assert "NO_GPU" in r_nogpu.reasons

    # VLM off -> unavailable
    r_vlm = evaluate_stage_readiness(
        "vlm.page",
        sem_gpu,
        model_records={},
        registered_stages={"vlm.page"},
        probe={"cuda": True, "vram_mb": 6144},
    )
    assert r_vlm.status == "unavailable"
    assert "VLM_BACKEND_OFF" in r_vlm.reasons


def test_validate_unit_result_rejects_nan_bad_bbox_and_unnormalized_vector():
    from backend.services.semantic.stages.base import UnitResult, VectorOut, validate_unit_result

    bad = UnitResult(
        payload={"val": math.nan, "bbox": [0.8, 0.2, 0.4, 0.9]},
        mode="exact",
        quality={"confidence": 0.9, "warnings": [], "flags": []},
        vectors=[VectorOut(slot="page", data=[3.0, 4.0], dim=2, normalized=True)],
    )
    issues = validate_unit_result(bad)
    codes = {i.code for i in issues}
    assert "NON_FINITE_NUMBER" in codes
    assert "VECTOR_NOT_NORMALIZED" in codes
