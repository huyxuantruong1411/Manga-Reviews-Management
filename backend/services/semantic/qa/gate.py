"""QA Gate routing skeleton & invariants (`07D §6.1`)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

from backend.models.semantic import ConfStatus, QaGateTier
from backend.services.semantic.qa.policy import QaPolicyConfig, load_effective_qa_policy


@dataclass(frozen=True)
class QaGateDecision:
    tier: QaGateTier
    target_publish_state: Literal["published", "held"]
    reasons: list[str] = field(default_factory=list)


def evaluate_qa_gate(
    *,
    stage_key: str,
    raw_conf: float,
    conf_status: ConfStatus = "uncalibrated",
    calibrated_conf: float | None = None,
    top1_top2_margin: float | None = None,
    u_epistemic: float | None = None,
    hard_contradiction: bool = False,
    dag_conflict: bool = False,
    is_vlm_output: bool = False,
    consistency_checked: bool = False,
    external_vlm_allowed: bool = False,
    human_verified: bool = False,
    policy: QaPolicyConfig | None = None,
) -> QaGateDecision:
    """Route a stage unit through the 4-tier QA Gate (`07D §6.1`).

    Invariants enforced:
    1. Raw uncalibrated confidence (`conf_status != "calibrated"`) is NEVER used for threshold escalation.
    2. VLM claims/outputs cannot reach `published` without `consistency_checked=True` and `hard_contradiction=False`.
    """
    _ = raw_conf  # Explicitly unused for threshold routing per 5C §1.3 / 07D §1!
    cfg = policy or load_effective_qa_policy()[0]
    rt = cfg.routing

    if human_verified:
        return QaGateDecision(tier="HUMAN", target_publish_state="published", reasons=["HUMAN_VERIFIED"])

    vlm_flag = is_vlm_output or stage_key.startswith("vlm.")
    if vlm_flag and not consistency_checked:
        return QaGateDecision(
            tier="HELD",
            target_publish_state="held",
            reasons=["VLM_UNCHECKED_BY_CONSISTENCY"],
        )

    if hard_contradiction:
        return QaGateDecision(
            tier="HELD",
            target_publish_state="held",
            reasons=["HARD_CROSS_MODAL_CONTRADICTION"],
        )

    # Cold-start mode: when uncalibrated/heuristic, never escalate on raw_conf; apply hard rules only
    if conf_status != "calibrated" or calibrated_conf is None:
        if dag_conflict:
            return QaGateDecision(tier="T1A", target_publish_state="held", reasons=["DAG_CONFLICT"])
        return QaGateDecision(
            tier="T0_UNCALIBRATED",
            target_publish_state="published",
            reasons=["COLD_START_UNCALIBRATED"],
        )

    # Calibrated routing
    reasons: list[str] = []
    if calibrated_conf < rt.c_low or (u_epistemic is not None and u_epistemic > rt.u_epistemic_max):
        if calibrated_conf < rt.c_low:
            reasons.append(f"CALIBRATED_CONF_LOW:{calibrated_conf:.3f}<{rt.c_low:.3f}")
        if u_epistemic is not None and u_epistemic > rt.u_epistemic_max:
            reasons.append(f"EPISTEMIC_HIGH:{u_epistemic:.3f}>{rt.u_epistemic_max:.3f}")
        next_tier: QaGateTier = "T1B" if external_vlm_allowed else "T2_HITL"
        return QaGateDecision(tier=next_tier, target_publish_state="held", reasons=reasons)

    if dag_conflict:
        return QaGateDecision(tier="T1A", target_publish_state="held", reasons=["DAG_CONFLICT"])

    if top1_top2_margin is not None and top1_top2_margin < rt.margin_min:
        return QaGateDecision(
            tier="T1A",
            target_publish_state="held",
            reasons=[f"MARGIN_NARROW:{top1_top2_margin:.3f}<{rt.margin_min:.3f}"],
        )

    if calibrated_conf < rt.c_auto:
        return QaGateDecision(
            tier="T1A",
            target_publish_state="held",
            reasons=[f"CALIBRATED_CONF_MID:{calibrated_conf:.3f}<{rt.c_auto:.3f}"],
        )

    return QaGateDecision(tier="T0", target_publish_state="published", reasons=["AUTO_COMMIT_OK"])
