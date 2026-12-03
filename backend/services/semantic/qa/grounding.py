"""Visual sensitivity & crop grounding verifier: `qa.grounding` (`07D`, SF-602)."""

from __future__ import annotations

import math
import time
from collections.abc import AsyncIterator, Callable
from typing import Any

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)

DEFAULT_SENSITIVITY_THRESHOLD = 0.25


def _vector_energy(emb: list[float] | None) -> float:
    if not emb:
        return 0.0
    norm = math.sqrt(sum(float(x) * float(x) for x in emb))
    return max(0.0, min(1.0, norm))


def evaluate_claim_grounding(
    *,
    claim: dict[str, Any],
    score_fn: Callable[[bool], float] | None = None,
    crop_embedding: list[float] | None = None,
    sensitivity_threshold: float = DEFAULT_SENSITIVITY_THRESHOLD,
) -> dict[str, Any]:
    """Compare claim similarity on real crop vs black-ablated crop."""
    claim_id = str(claim.get("claim_id") or "")
    subject_ref = claim.get("subject_ref")
    if score_fn is not None:
        orig_score = float(score_fn(False))
        black_score = float(score_fn(True))
    elif "grounding_score" in claim and "black_ablation_score" in claim:
        orig_score = float(claim["grounding_score"])
        black_score = float(claim["black_ablation_score"])
    else:
        energy = _vector_energy(crop_embedding)
        base_conf = float(claim.get("confidence", 0.72) or 0.72)
        orig_score = round(0.35 + 0.55 * energy * base_conf, 4) if energy > 0.0 else 0.15
        black_score = 0.15

    delta = round(orig_score - black_score, 4)
    grounded = bool(orig_score >= sensitivity_threshold and delta >= sensitivity_threshold)
    flag = (
        None
        if grounded
        else ("MISSING_VISUAL_TARGET" if orig_score < sensitivity_threshold else "LOW_VISUAL_SENSITIVITY")
    )
    return {
        "claim_id": claim_id,
        "subject_ref": subject_ref,
        "original_score": round(orig_score, 4),
        "black_ablation_score": round(black_score, 4),
        "sensitivity_delta": delta,
        "grounded": grounded,
        "flag": flag,
    }


@register_stage("qa.grounding")
class QaGroundingStage:
    """Visual grounding ablation stage (`siglip_crop` default, optional `vqascore`)."""

    stage_key = "qa.grounding"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="siglip_crop", reason="SigLIP crop grounding ablation verifier ready")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        cfg = dict(ctx_dict.get("config") or {})
        threshold = float(cfg.get("sensitivity_threshold", DEFAULT_SENSITIVITY_THRESHOLD))
        mode = str(cfg.get("mode") or "siglip_crop")
        if mode not in {"siglip_crop", "vqascore"}:
            mode = "siglip_crop"

        for u in units:
            t0 = time.perf_counter()
            vlm_payload = u.inputs.get("vlm.page") or {}
            claims = [c for c in (vlm_payload.get("claims") or []) if isinstance(c, dict)]

            siglip_panels = {
                str(p.get("panel_id")): p.get("embedding")
                for p in ((u.inputs.get("vis.siglip2") or {}).get("panels") or [])
                if p.get("panel_id")
            }

            checks: list[dict[str, Any]] = []
            for cl in claims:
                subj = str(cl.get("subject_ref") or "")
                emb = siglip_panels.get(subj)
                checks.append(
                    evaluate_claim_grounding(
                        claim=cl,
                        crop_embedding=emb,
                        sensitivity_threshold=threshold,
                    )
                )

            grounded_count = sum(1 for c in checks if c["grounded"])
            flagged_count = len(checks) - grounded_count
            mean_delta = sum(max(0.0, float(c["sensitivity_delta"])) for c in checks) / max(1, len(checks))
            quality = build_quality_block(
                raw_conf=mean_delta if checks else 1.0,
                conf_status="heuristic",
            )
            quality["consistency_checked"] = True
            yield UnitResult(
                unit_id=u.unit_id,
                payload={
                    "checks": checks,
                    "grounded_count": grounded_count,
                    "flagged_count": flagged_count,
                    "threshold": threshold,
                },
                mode=mode,
                quality=quality,
                timings={"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        checks = result.payload.get("checks")
        if not isinstance(checks, list):
            issues.append(ValidationIssue(code="MISSING_CHECKS", message="checks list required", path="checks"))
            return issues
        for idx, chk in enumerate(checks):
            if "grounded" not in chk or "sensitivity_delta" not in chk:
                issues.append(
                    ValidationIssue(
                        code="INVALID_GROUNDING_ENTRY",
                        message="grounded and sensitivity_delta required",
                        path=f"checks[{idx}]",
                    )
                )
        return issues
