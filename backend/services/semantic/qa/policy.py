"""Loader and strict Pydantic v2 schema for `qa_policy.default.yaml` (`07D §6`)."""

from __future__ import annotations

import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field

from backend.config import settings
from backend.services.semantic.config import SCHEMAS_DIR, SemanticSettings
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.idempotency import compute_config_hash


class CalibrationPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    min_samples: dict[str, int] = Field(default_factory=lambda: {"temperature": 200, "platt": 100, "isotonic": 1000})
    ece_bins: int = Field(default=10, ge=2, le=50)
    ece_gate_release: float = Field(default=0.05, gt=0.0, le=0.5)


class RoutingPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    c_auto: float = Field(default=0.85, ge=0.5, le=1.0)
    c_low: float = Field(default=0.55, ge=0.0, le=0.95)
    margin_min: float = Field(default=0.12, ge=0.0, le=1.0)
    u_epistemic_max: float = Field(default=0.45, ge=0.0, le=1.0)
    order_edge_margin: float = Field(default=0.20, ge=0.0, le=1.0)
    topk: dict[str, int] = Field(default_factory=lambda: {"ocr": 3, "order": 2, "speaker": 3})
    hitl_max_open: int = Field(default=50, ge=1, le=5000)


class ConsistencyPoseWeight(BaseModel):
    model_config = ConfigDict(extra="forbid")

    w0: float = Field(default=1.0, ge=0.0, le=10.0)
    c0: float = Field(default=0.5, ge=0.0, le=1.0)
    k: float = Field(default=8.0, ge=0.1, le=50.0)


class ConsistencyPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tau_tag_low: float = Field(default=0.35, ge=0.0, le=1.0)
    tau_tag_ok: float = Field(default=0.55, ge=0.0, le=1.0)
    tau_hand: float = Field(default=0.50, ge=0.0, le=1.0)
    pose_weight: ConsistencyPoseWeight = Field(default_factory=ConsistencyPoseWeight)
    quote_cer_contradiction: float = Field(default=0.25, ge=0.0, le=1.0)
    count_mismatch_min_det_conf: float = Field(default=0.6, ge=0.0, le=1.0)
    crop_expand: float = Field(default=1.25, ge=1.0, le=2.0)


class GroundingPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tau_score: float = Field(default=0.5, ge=0.0, le=1.0)
    tau_black_delta: float = Field(default=0.15, ge=0.0, le=1.0)


class SemanticEntropySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    n_samples: int = Field(default=3, ge=2, le=10)
    temperature: list[float] = Field(default_factory=lambda: [0.7, 1.0])
    sim_threshold: float = Field(default=0.82, ge=0.0, le=1.0)


class CrcPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    alpha_default: float = Field(default=0.05, gt=0.0, lt=1.0)
    loss_bound_B: float = Field(default=1.0, gt=0.0, le=10.0)


class PsiPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    window: int = Field(default=200, ge=20, le=50000)
    bins: int = Field(default=10, ge=2, le=50)
    epsilon: float = Field(default=1.0e-4, gt=0.0, le=1.0e-1)
    warn: float = Field(default=0.10, gt=0.0, le=2.0)
    lock: float = Field(default=0.25, gt=0.0, le=5.0)
    lock_enabled: bool = True


class GoldenPolicySection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    n_target: int = Field(default=300, ge=20, le=10000)
    hard_slice_n: int = Field(default=60, ge=0, le=5000)
    pilot_n: int = Field(default=60, ge=10, le=2000)
    cluster_len: int = Field(default=10, ge=1, le=200)
    unseen_author_pct: float = Field(default=0.20, ge=0.0, le=0.9)
    retest_pct: float = Field(default=0.10, ge=0.0, le=1.0)
    retest_min_days: int = Field(default=7, ge=0, le=365)
    alpha_krippendorff_lower_ci_min: float = Field(default=0.80, ge=0.0, le=1.0)
    iou_box_min: float = Field(default=0.85, ge=0.0, le=1.0)
    iou_mask_min: float = Field(default=0.90, ge=0.0, le=1.0)


class QaPolicyConfig(BaseModel):
    """Validated QA policy configuration."""

    model_config = ConfigDict(extra="forbid")

    version: int = 1
    calibration: CalibrationPolicySection = Field(default_factory=CalibrationPolicySection)
    routing: RoutingPolicySection = Field(default_factory=RoutingPolicySection)
    consistency: ConsistencyPolicySection = Field(default_factory=ConsistencyPolicySection)
    grounding: GroundingPolicySection = Field(default_factory=GroundingPolicySection)
    semantic_entropy: SemanticEntropySection = Field(default_factory=SemanticEntropySection)
    crc: CrcPolicySection = Field(default_factory=CrcPolicySection)
    psi: PsiPolicySection = Field(default_factory=PsiPolicySection)
    golden: GoldenPolicySection = Field(default_factory=GoldenPolicySection)
    metrics_targets: dict[str, float] = Field(default_factory=dict)


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(merged.get(k), dict):
            merged[k] = _deep_merge(merged[k], v)
        else:
            merged[k] = v
    return merged


def load_effective_qa_policy(override_path: Path | None = None) -> tuple[QaPolicyConfig, str]:
    """Load `qa_policy.default.yaml` merged with optional local override YAML."""
    default_file = SCHEMAS_DIR / "qa_policy.default.yaml"
    raw_default = yaml.safe_load(default_file.read_text(encoding="utf-8")) or {}

    local_file = override_path
    if local_file is None:
        sem = SemanticSettings.from_app_settings(settings)
        local_file = sem.resolved_qa_policy_file

    merged = dict(raw_default)
    if local_file is not None and local_file.exists():
        raw_override = yaml.safe_load(local_file.read_text(encoding="utf-8")) or {}
        if isinstance(raw_override, dict):
            merged = _deep_merge(merged, raw_override)

    cfg = QaPolicyConfig.model_validate(merged)
    cfg_hash = compute_config_hash(cfg.model_dump())
    return cfg, cfg_hash


async def save_local_qa_policy(
    raw_config: dict[str, Any],
    *,
    override_path: Path | None = None,
    db: Any | None = None,
    actor: str = "ui-user",
) -> tuple[QaPolicyConfig, str]:
    """Validate and atomically persist local QA policy YAML override (`UP-08`/GUI)."""
    cfg = QaPolicyConfig.model_validate(raw_config)
    cfg_hash = compute_config_hash(cfg.model_dump())

    target = override_path
    if target is None:
        sem = SemanticSettings.from_app_settings(settings)
        target = sem.resolved_qa_policy_file

    target.parent.mkdir(parents=True, exist_ok=True)
    yaml_text = yaml.safe_dump(cfg.model_dump(mode="json"), sort_keys=False, allow_unicode=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".qa_policy.tmp.", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(yaml_text)
        os.replace(tmp_name, target)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)

    audit_col = get_collection(db, "audit_logs")
    if audit_col is not None:
        await audit_col.insert_one(
            {
                "action": "semantic_qa_policy_updated",
                "actor": actor,
                "timestamp": datetime.now(timezone.utc),
                "details": {"config_hash": cfg_hash, "path": str(target)},
            }
        )
    return cfg, cfg_hash


async def reset_local_qa_policy(
    *,
    override_path: Path | None = None,
    db: Any | None = None,
    actor: str = "ui-user",
) -> tuple[QaPolicyConfig, str]:
    """Remove local QA policy override YAML and return effective defaults."""
    target = override_path
    if target is None:
        sem = SemanticSettings.from_app_settings(settings)
        target = sem.resolved_qa_policy_file
    if target.exists() and target.is_file():
        target.unlink()

    audit_col = get_collection(db, "audit_logs")
    if audit_col is not None:
        await audit_col.insert_one(
            {
                "action": "semantic_qa_policy_reset",
                "actor": actor,
                "timestamp": datetime.now(timezone.utc),
                "details": {"path": str(target)},
            }
        )
    return load_effective_qa_policy(override_path=target)
