"""Stage `cur.t2_zeroshot`: SigLIP 2 NaFlex 6-class curation classifier (`04 §5.2`, SF-301)."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.curation.prompts import PROMPTS_HASH, ZEROSHOT_CURATION_PROMPTS
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner

logger = logging.getLogger("semantic_cur_t2_zeroshot")

NARRATIVE_GROUPS = ("narrative_bw", "narrative_color")
JUNK_GROUPS = ("credit_recruit", "cover_toc_promo", "text_only_tl_note", "fanart_meme")


def compute_zeroshot_margin(probs: dict[str, float]) -> float:
    """Compute exact 04 §5.2 narrative-vs-junk probability margin."""
    keep_max = max(float(probs.get(k, 0.0)) for k in NARRATIVE_GROUPS)
    junk_max = max(float(probs.get(k, 0.0)) for k in JUNK_GROUPS)
    return round(keep_max - junk_max, 6)


@register_stage("cur.t2_zeroshot")
class Tier2ZeroshotStage:
    """Zero-shot page curation stage backed by isolated SigLIP 2 NaFlex subprocess runtime."""

    stage_key = "cur.t2_zeroshot"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="cur.t2_zeroshot",
            stage_version="1.0.0",
            mode="zero_shot",
            model_key_candidates=[["siglip2_so400m_naflex"], ["siglip2_base_naflex"]],
        )

    def readiness_sync(self, sem_settings: SemanticSettings | None = None) -> Readiness:
        sem = sem_settings or get_semantic_settings()
        return self._runner.readiness_sync(sem)

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        return self.readiness_sync(sem)

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        ctx_dict.setdefault("sem_settings", get_semantic_settings())
        cfg = dict(ctx_dict.get("config") or {})
        cfg.setdefault("prompts", ZEROSHOT_CURATION_PROMPTS)
        cfg.setdefault("prompts_hash", PROMPTS_HASH)
        ctx_dict["config"] = cfg

        try:
            async for item in self._runner.run(units, ctx_dict):
                yield item
        except MissingRuntimeModelError as exc:
            for u in units:
                yield UnitFailure(
                    unit_id=u.unit_id,
                    code="MODEL_NOT_INSTALLED",
                    message=str(exc),
                    retryable=False,
                )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        probs = result.payload.get("probs")
        if not isinstance(probs, dict) or not probs:
            issues.append(ValidationIssue(code="MISSING_PROBS", message="probs dict required", path="probs"))
            return issues
        for k, v in probs.items():
            try:
                fv = float(v)
            except (TypeError, ValueError):
                issues.append(
                    ValidationIssue(code="INVALID_PROB", message=f"Non-numeric prob for {k}", path=f"probs.{k}")
                )
                continue
            if not (0.0 <= fv <= 1.0):
                issues.append(
                    ValidationIssue(code="PROB_OUT_OF_RANGE", message=f"{k}={fv} outside [0,1]", path=f"probs.{k}")
                )
        margin = result.payload.get("margin")
        if margin is None or not (-1.0 <= float(margin) <= 1.0):
            issues.append(ValidationIssue(code="MARGIN_OUT_OF_RANGE", message="margin outside [-1,1]", path="margin"))
        return issues


async def run_zeroshot_batch(
    units: list[ExecutionUnit],
    *,
    sem_settings: SemanticSettings | None = None,
) -> dict[str, dict[str, Any]]:
    """Run `cur.t2_zeroshot` when a SigLIP2 checkpoint is verified; otherwise return `{}` honestly."""
    sem = sem_settings or get_semantic_settings()
    stage = Tier2ZeroshotStage()
    if stage.readiness_sync(sem).status != "ready":
        return {}
    out: dict[str, dict[str, Any]] = {}
    async for res in stage.run(units, {"sem_settings": sem}):
        if isinstance(res, UnitResult):
            out[res.unit_id] = dict(res.payload)
    return out
