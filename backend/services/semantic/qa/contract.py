"""Data Quality Contract (`q` block), aleatoric proxy, and OpenLineage provenance facet (`07D §1, §5.2`)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Iterable

from backend.models.semantic import ConfStatus, QaGateTier, QualityBlock
from backend.services.semantic.stages.base import ValidationIssue

ALEATORIC_FLAG_WEIGHTS: dict[str, float] = {
    "BLURRY": 0.28,
    "LOW_RES": 0.22,
    "OVER_SEGMENTED": 0.25,
    "COLOR_PAGE": 0.08,
    "LOW_CONTRAST": 0.15,
}


def compute_aleatoric_proxy(
    *,
    flags: Iterable[str] = (),
    layout_conf: float | None = None,
    occlusion_ratio: float = 0.0,
) -> float:
    """Compute bounded `[0, 1]` aleatoric (data-side) uncertainty proxy (`07D §5.2`)."""
    score = 0.02
    for flag in set(flags):
        score += ALEATORIC_FLAG_WEIGHTS.get(str(flag), 0.0)
    if layout_conf is not None:
        clamped_conf = max(0.0, min(1.0, float(layout_conf)))
        score += 0.30 * (1.0 - clamped_conf)
    score += 0.35 * max(0.0, min(1.0, float(occlusion_ratio)))
    return round(max(0.0, min(1.0, score)), 6)


def build_quality_block(
    *,
    raw_conf: float,
    conf_status: ConfStatus = "uncalibrated",
    calibrated_conf: float | None = None,
    calibration_table: str | None = None,
    u_aleatoric: float = 0.0,
    u_epistemic: float | None = None,
    qa_gate_tier: QaGateTier | None = None,
    cross_modal_flags: list[str] | None = None,
    human_verified: bool = False,
) -> dict[str, Any]:
    """Construct a validated `q` dictionary honoring cold-start honesty rules."""
    effective_cal = calibrated_conf if (conf_status == "calibrated" or human_verified) else None
    effective_table = calibration_table if conf_status == "calibrated" else None
    if qa_gate_tier is None:
        if human_verified:
            effective_tier: QaGateTier = "HUMAN"
        elif conf_status == "calibrated":
            effective_tier = "T0"
        else:
            effective_tier = "T0_UNCALIBRATED"
    else:
        effective_tier = qa_gate_tier

    block = QualityBlock(
        raw_conf=round(max(0.0, min(1.0, float(raw_conf))), 6),
        calibrated_conf=round(max(0.0, min(1.0, float(effective_cal))), 6) if effective_cal is not None else None,
        conf_status=conf_status,
        calibration_table=effective_table,
        u_aleatoric=round(max(0.0, min(1.0, float(u_aleatoric))), 6),
        u_epistemic=round(max(0.0, min(1.0, float(u_epistemic))), 6) if u_epistemic is not None else None,
        qa_gate_tier=effective_tier,
        cross_modal_flags=list(dict.fromkeys(cross_modal_flags or [])),
        human_verified=bool(human_verified),
    )
    return block.model_dump()


def build_provenance_facet(
    *,
    subject_digest: str,
    stage_key: str,
    stage_version: str,
    config_hash: str,
    weights_sha256: list[str] | None = None,
    prompt_hash: str | None = None,
    calibration_table: str | None = None,
    git_commit: str | None = None,
) -> dict[str, Any]:
    """Build OpenLineage-compatible provenance facet stored in `sf_features.provenance` (`07D §1`)."""
    return {
        "schema_url": "https://openlineage.io/spec/facets/1-0-0/SemanticFeatureProvenanceFacet.json",
        "producer": "manga-reviews-semantic/1.0",
        "subject_digest": subject_digest,
        "stage_key": stage_key,
        "stage_version": stage_version,
        "config_hash": config_hash,
        "weights_sha256": sorted(w for w in (weights_sha256 or []) if w),
        "prompt_hash": prompt_hash,
        "calibration_table": calibration_table,
        "git_commit": git_commit,
        "recorded_at": datetime.now(timezone.utc).isoformat(),
    }


def _walk_q_blocks(node: Any, path: str, out: list[ValidationIssue]) -> None:
    if isinstance(node, dict):
        if "q" in node and isinstance(node["q"], dict):
            q = node["q"]
            q_path = f"{path}.q" if path else "q"
            try:
                validated = QualityBlock.model_validate(q)
                if (
                    validated.conf_status != "calibrated"
                    and not validated.human_verified
                    and validated.calibrated_conf is not None
                ):
                    out.append(
                        ValidationIssue(
                            code="QA_UNCALIBRATED_CONF_LEAK",
                            message="Uncalibrated quality block must not set calibrated_conf.",
                            path=q_path,
                        )
                    )
                if validated.conf_status == "calibrated" and not validated.calibration_table:
                    out.append(
                        ValidationIssue(
                            code="QA_MISSING_CALIBRATION_TABLE",
                            message="Calibrated quality block must reference calibration_table.",
                            path=q_path,
                        )
                    )
            except Exception as exc:
                out.append(
                    ValidationIssue(
                        code="QA_INVALID_QUALITY_BLOCK",
                        message=str(exc),
                        path=q_path,
                    )
                )
        for k, v in node.items():
            if k == "q":
                continue
            child_path = f"{path}.{k}" if path else str(k)
            _walk_q_blocks(v, child_path, out)
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            _walk_q_blocks(item, f"{path}[{idx}]", out)


def validate_quality_contract(payload: Any) -> list[ValidationIssue]:
    """Recursively validate all `q` blocks in a stage payload."""
    issues: list[ValidationIssue] = []
    _walk_q_blocks(payload, "", issues)
    return issues
