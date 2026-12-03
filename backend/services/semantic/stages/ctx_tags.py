"""Stage `ctx.tags`: WD-Tagger v3 ONNX dense scene/attribute tagging (`07B §3`, SF-304)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner

_INDOOR_TAGS = {
    "indoors",
    "interior",
    "room",
    "bedroom",
    "classroom",
    "hallway",
    "kitchen",
    "office",
    "library",
    "shop",
}
_OUTDOOR_TAGS = {
    "outdoors",
    "sky",
    "cloud",
    "street",
    "city",
    "forest",
    "mountain",
    "beach",
    "ocean",
    "rooftop",
    "park",
}
_NIGHT_TAGS = {"night", "night_sky", "moonlight", "moon", "dark", "starry_sky"}
_SUNSET_TAGS = {"sunset", "twilight", "dusk", "orange_sky"}
_DAY_TAGS = {"day", "blue_sky", "sunlight"}
_RAIN_TAGS = {"rain", "raining", "raindrops", "umbrella"}
_SNOW_TAGS = {"snow", "snowing", "snowflakes"}


def derive_scene_from_tags(general_tags: list[dict[str, Any]]) -> dict[str, str]:
    """Static scene mapping from WD general tags (`07B §3`)."""
    names = {str(t.get("tag", "")).lower().replace(" ", "_") for t in general_tags if float(t.get("p", 0.0)) >= 0.35}
    indoor_outdoor = "unknown"
    if names & _INDOOR_TAGS and not (names & _OUTDOOR_TAGS):
        indoor_outdoor = "indoors"
    elif names & _OUTDOOR_TAGS and not (names & _INDOOR_TAGS):
        indoor_outdoor = "outdoors"

    time_of_day = "unknown"
    if names & _NIGHT_TAGS:
        time_of_day = "night"
    elif names & _SUNSET_TAGS:
        time_of_day = "sunset"
    elif names & _DAY_TAGS:
        time_of_day = "day"

    weather = "unknown"
    if names & _RAIN_TAGS:
        weather = "rain"
    elif names & _SNOW_TAGS:
        weather = "snow"
    return {"indoor_outdoor": indoor_outdoor, "time_of_day": time_of_day, "weather": weather}


@register_stage("ctx.tags")
class CtxTagsStage:
    stage_key = "ctx.tags"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="ctx.tags",
            stage_version="1.0.0",
            mode="model",
            model_keys=["wd_swinv2_v3"],
        )

    def readiness_sync(self, sem_settings: SemanticSettings | None = None) -> Readiness:
        return self._runner.readiness_sync(sem_settings or get_semantic_settings())

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        return self.readiness_sync(ctx_dict.get("sem_settings"))

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        ctx_dict.setdefault("sem_settings", get_semantic_settings())
        try:
            async for item in self._runner.run(units, ctx_dict):
                yield item
        except MissingRuntimeModelError as exc:
            for u in units:
                yield UnitFailure(unit_id=u.unit_id, code="MODEL_NOT_INSTALLED", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        valid_ratings = {"general", "sensitive", "questionable", "explicit"}
        panels = result.payload.get("panels")
        if not isinstance(panels, list):
            issues.append(ValidationIssue(code="MISSING_PANELS", message="panels list required", path="panels"))
            return issues
        for idx, p in enumerate(panels):
            if p.get("rating") not in valid_ratings:
                issues.append(
                    ValidationIssue(
                        code="INVALID_RATING", message="rating missing or invalid", path=f"panels[{idx}].rating"
                    )
                )
            gen = p.get("general") or []
            if len(gen) > 64:
                issues.append(
                    ValidationIssue(code="TOO_MANY_TAGS", message="top_k=64 exceeded", path=f"panels[{idx}].general")
                )
            for t_idx, tag in enumerate(gen):
                prob = float(tag.get("p", -1.0))
                if not (0.0 <= prob <= 1.0):
                    issues.append(
                        ValidationIssue(
                            code="PROB_OUT_OF_RANGE",
                            message=f"tag prob {prob} outside [0,1]",
                            path=f"panels[{idx}].general[{t_idx}].p",
                        )
                    )
        return issues
