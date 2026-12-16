"""Honest stage readiness & system capability evaluator (SF-002)."""

from __future__ import annotations

import subprocess
from functools import lru_cache
from typing import Any

from backend.models.semantic import (
    CapabilitiesResponseDTO,
    CapabilityStageDTO,
    HardwareProfile,
    ModelStatusDTO,
)
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.registry.model_registry import get_seed_model_map, load_model_records
from backend.services.semantic.registry.stage_registry import (
    CPU_SLOW_CAPABLE_STAGES,
    StageRegistry,
    get_stage_registry,
)
from backend.services.semantic.stages import ensure_builtin_stages_registered
from backend.services.semantic.stages.base import Readiness, StageSpec, get_registered_stage_keys

PROFILE_RANK: dict[HardwareProfile, int] = {
    "cpu": 0,
    "gpu6": 1,
    "gpu12": 2,
    "gpu24": 3,
    "external_or_gpu24": 4,
}


@lru_cache(maxsize=1)
def _probe_local_hardware_cached() -> dict[str, Any]:
    """Quick local hardware probe cached in-process."""
    try:
        res = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            first = res.stdout.strip().splitlines()[0].split(",")
            return {"cuda": True, "gpu": first[0].strip(), "vram_mb": int(float(first[1].strip()))}
    except Exception:
        pass
    return {"cuda": False, "gpu": None, "vram_mb": 0}


def resolve_effective_profile(sem_settings: SemanticSettings, probe: dict[str, Any] | None = None) -> HardwareProfile:
    if sem_settings.profile != "auto":
        return sem_settings.profile
    info = probe if probe is not None else _probe_local_hardware_cached()
    if not info.get("cuda"):
        return "cpu"
    vram = int(info.get("vram_mb", 0) or 0)
    if vram >= 22000:
        return "gpu24"
    if vram >= 11000:
        return "gpu12"
    if vram >= 5500:
        return "gpu6"
    return "cpu"


def _evaluate_spec_readiness(
    spec: StageSpec,
    sem_settings: SemanticSettings,
    *,
    effective_profile: HardwareProfile,
    model_records: dict[str, dict[str, Any]],
    registered_stages: set[str],
    probe: dict[str, Any],
) -> tuple[Readiness, list[ModelStatusDTO]]:
    seed_models = get_seed_model_map()
    model_dtos: list[ModelStatusDTO] = []
    missing_models: list[str] = []
    reasons: list[str] = []

    for mk in spec.model_keys:
        seed = seed_models.get(mk)
        rec = model_records.get(mk, {})
        status_val = rec.get("status", "not_installed")
        license_cls = rec.get("license_class") or (seed.license_class if seed else "verify")
        license_name = rec.get("license") or (seed.license if seed else "unknown")
        vram_mb = int(rec.get("vram_mb_fp16") or (seed.vram_mb_fp16 if seed else 0))
        hf_id = rec.get("hf_id") or (seed.hf_id if seed else None)

        model_dtos.append(
            ModelStatusDTO(
                model_key=mk,
                hf_id=hf_id,
                license=license_name,
                license_class=license_cls,
                status=status_val,
                vram_mb_fp16=vram_mb,
            )
        )

    if spec.key not in registered_stages:
        return (
            Readiness(
                status="not_implemented",
                mode=None,
                reasons=["STAGE_NOT_IMPLEMENTED"],
                missing_models=[],
                missing_inputs=[],
            ),
            model_dtos,
        )

    if spec.key == "chr.gaze":
        return (
            Readiness(
                status="unavailable",
                mode=None,
                reasons=["NOT_IMPLEMENTED:gazelle_handler"],
                missing_models=[],
                missing_inputs=[],
            ),
            model_dtos,
        )

    # Check license policy
    if spec.license_class == "excluded" or any(m.license_class == "excluded" for m in model_dtos):
        return (
            Readiness(status="disabled_by_policy", mode=None, reasons=["LICENSE_EXCLUDED"]),
            model_dtos,
        )
    if (spec.license_class == "noncommercial" or any(m.license_class == "noncommercial" for m in model_dtos)) and (
        not sem_settings.allow_noncommercial_models
    ):
        return (
            Readiness(status="disabled_by_policy", mode=None, reasons=["LICENSE_NC_BLOCKED"]),
            model_dtos,
        )

    # `chr.emotion_manpu` can operate in honest `tag_mapped` mode when `wd_swinv2_v3` is verified
    if spec.key == "chr.emotion_manpu":
        has_siglip = any(
            (model_records.get(mk) or {}).get("status") == "verified"
            for mk in ("siglip2_so400m_naflex", "siglip2_base_naflex")
        )
        if has_siglip and effective_profile != "cpu":
            return Readiness(status="ready", mode="zero_shot"), model_dtos
        has_wd = (model_records.get("wd_swinv2_v3") or {}).get("status") == "verified"
        if has_wd:
            return (
                Readiness(
                    status="degraded",
                    mode="tag_mapped",
                    reasons=["SIGLIP2_NOT_INSTALLED_USING_WD_TAGS"],
                ),
                model_dtos,
            )

    # Remote VLM stages check backend + privacy policy
    if spec.runtime == "remote":
        backend = sem_settings.vlm_backend
        if backend == "off":
            return (
                Readiness(status="unavailable", mode="off", reasons=["VLM_BACKEND_OFF"]),
                model_dtos,
            )
        if backend == "gemini" and not sem_settings.vlm_allow_external_upload:
            return (
                Readiness(status="disabled_by_policy", mode="off", reasons=["EXTERNAL_VLM_DISABLED"]),
                model_dtos,
            )
        return Readiness(status="ready", mode=backend, reasons=[]), model_dtos

    # Check hardware profile vs stage requirement
    req_rank = PROFILE_RANK[spec.min_profile]
    cur_rank = PROFILE_RANK[effective_profile]
    cpu_slow_used = False
    if cur_rank < req_rank:
        if effective_profile == "cpu" and sem_settings.allow_cpu_slow and spec.key in CPU_SLOW_CAPABLE_STAGES:
            cpu_slow_used = True
            reasons.append("CPU_SLOW_FALLBACK")
        elif effective_profile == "cpu":
            reasons.append("NO_GPU")
        else:
            reasons.append(f"INSUFFICIENT_PROFILE:{effective_profile}<{spec.min_profile}")

    # Heuristic-capable or built-in-RapidOCR-capable CPU stages (`06 §5`, `07B §2`)
    has_heuristic = "heuristic" in spec.modes or spec.key in {"txt.ocr", "txt.sfx"}
    all_models_verified = True
    for m in model_dtos:
        if m.status != "verified":
            all_models_verified = False
            missing_models.append(m.model_key)
            reasons.append(f"MODEL_NOT_INSTALLED:{m.model_key}")

    if reasons and not all_models_verified and has_heuristic:
        if spec.min_profile == "cpu" or effective_profile != "cpu":
            fallback_mode = "heuristic" if "heuristic" in spec.modes else (spec.modes[0] if spec.modes else "exact")
            return (
                Readiness(
                    status="degraded",
                    mode=fallback_mode,
                    reasons=reasons,
                    missing_models=missing_models,
                ),
                model_dtos,
            )

    if any(r == "NO_GPU" or r.startswith("INSUFFICIENT_PROFILE") for r in reasons):
        return (
            Readiness(
                status="unavailable",
                mode=None,
                reasons=reasons,
                missing_models=missing_models,
            ),
            model_dtos,
        )

    if missing_models:
        return (
            Readiness(
                status="unavailable",
                mode=None,
                reasons=reasons,
                missing_models=missing_models,
            ),
            model_dtos,
        )

    if cpu_slow_used:
        return Readiness(status="degraded", mode="cpu_slow", reasons=reasons), model_dtos

    preferred_mode = spec.modes[0] if spec.modes else "exact"
    if preferred_mode == "off" and len(spec.modes) > 1:
        preferred_mode = spec.modes[1]
    return Readiness(status="ready", mode=preferred_mode, reasons=reasons), model_dtos


def evaluate_stage_readiness(
    stage_key: str,
    sem_settings: SemanticSettings | None = None,
    *,
    model_records: dict[str, dict[str, Any]] | None = None,
    registered_stages: set[str] | None = None,
    probe: dict[str, Any] | None = None,
    registry: StageRegistry | None = None,
) -> Readiness:
    cfg = sem_settings or get_semantic_settings()
    reg = registry or get_stage_registry()
    spec = reg.get(stage_key)
    hw_probe = probe if probe is not None else _probe_local_hardware_cached()
    eff_profile = resolve_effective_profile(cfg, hw_probe)
    if registered_stages is None:
        ensure_builtin_stages_registered()
        reg_stages = get_registered_stage_keys()
    else:
        reg_stages = registered_stages
    readiness, _ = _evaluate_spec_readiness(
        spec,
        cfg,
        effective_profile=eff_profile,
        model_records=model_records or {},
        registered_stages=reg_stages,
        probe=hw_probe,
    )
    return readiness


def evaluate_all_capabilities(
    sem_settings: SemanticSettings | None = None,
    *,
    model_records: dict[str, dict[str, Any]] | None = None,
    registered_stages: set[str] | None = None,
    probe: dict[str, Any] | None = None,
    registry: StageRegistry | None = None,
) -> CapabilitiesResponseDTO:
    cfg = sem_settings or get_semantic_settings()
    reg = registry or get_stage_registry()
    hw_probe = probe if probe is not None else _probe_local_hardware_cached()
    eff_profile = resolve_effective_profile(cfg, hw_probe)
    if registered_stages is None:
        ensure_builtin_stages_registered()
        reg_stages = get_registered_stage_keys()
    else:
        reg_stages = registered_stages
    records = model_records or {}

    stage_dtos: list[CapabilityStageDTO] = []
    readiness_map: dict[str, Readiness] = {}
    for spec in reg.list_stages():
        r, m_dtos = _evaluate_spec_readiness(
            spec,
            cfg,
            effective_profile=eff_profile,
            model_records=records,
            registered_stages=reg_stages,
            probe=hw_probe,
        )
        readiness_map[spec.key] = r
        stage_dtos.append(
            CapabilityStageDTO(
                key=spec.key,
                title=spec.title,
                phase=spec.phase,
                scope=spec.scope,
                runtime=spec.runtime,
                status=r.status,
                mode=r.mode,
                reasons=r.reasons,
                license_class=spec.license_class,
                min_profile=spec.min_profile,
                requires=spec.requires,
                uses=spec.uses,
                requires_ok=True,
                models=m_dtos,
            )
        )

    for dto in stage_dtos:
        req_closure = reg.dependency_closure([dto.key], include_uses=False) - {dto.key}
        blocked_deps = sorted(
            dep
            for dep in req_closure
            if dep in readiness_map and readiness_map[dep].status not in {"ready", "degraded"}
        )
        dto.requires_ok = len(blocked_deps) == 0
        if blocked_deps:
            dep_reason = f"MISSING_REQUIRED_STAGE:{','.join(blocked_deps)}"
            if dep_reason not in dto.reasons:
                dto.reasons.append(dep_reason)

    warnings: list[str] = []
    if not cfg.allow_noncommercial_models:
        warnings.append("NONCOMMERCIAL_MODELS_DISABLED")
    if cfg.vlm_backend == "off" or not cfg.vlm_allow_external_upload:
        warnings.append("EXTERNAL_VLM_DISABLED")

    return CapabilitiesResponseDTO(
        profile=eff_profile,
        probe=hw_probe,
        stages=stage_dtos,
        policy={
            "noncommercial_allowed": cfg.allow_noncommercial_models,
            "external_vlm_allowed": cfg.vlm_allow_external_upload,
            "vlm_backend": cfg.vlm_backend,
            "qa_enabled": cfg.qa_enabled,
            "psi_lock_enabled": cfg.psi_lock_enabled,
        },
        warnings=warnings,
    )


async def evaluate_capabilities_from_db(
    db: Any, sem_settings: SemanticSettings | None = None
) -> CapabilitiesResponseDTO:
    records = await load_model_records(db)
    return evaluate_all_capabilities(sem_settings=sem_settings, model_records=records)
