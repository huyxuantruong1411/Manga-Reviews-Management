"""Depth stratification stage: `cin.depth` (`07B`, SF-600)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import numpy as np

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner

NC_DEPTH_VARIANTS = frozenset({"depth_anything_v2_base", "depth_anything_v2_large"})
ALLOWED_DEPTH_VARIANTS = frozenset({"depth_anything_v2_small", *NC_DEPTH_VARIANTS})


def compute_panel_depth_tiers(*, depth_grid: Any, panel_id: str) -> dict[str, Any]:
    """Stratify normalized depth map into foreground / midground / background ratios."""
    raw = np.asarray(depth_grid, dtype=np.float32)
    arr = raw[np.isfinite(raw)]
    if arr.size == 0:
        return {
            "panel_id": panel_id,
            "foreground_ratio": 0.0,
            "midground_ratio": 1.0,
            "background_ratio": 0.0,
            "mean_depth": 0.5,
            "depth_range": 0.0,
            "layer_separation_score": 0.0,
        }

    dmin = float(np.min(arr))
    dmax = float(np.max(arr))
    span = dmax - dmin
    if not np.isfinite(span):
        span = 0.0
    if 0.0 <= dmin and dmax <= 1.0 and span > 1e-6:
        norm = arr
    elif span > 1e-6:
        norm = (arr - dmin) / span
    else:
        norm = np.full_like(arr, 0.5, dtype=np.float32)

    fg = float(np.mean(norm >= 0.67))
    bg = float(np.mean(norm < 0.33))
    mid = max(0.0, 1.0 - fg - bg)
    return {
        "panel_id": panel_id,
        "foreground_ratio": round(fg, 4),
        "midground_ratio": round(mid, 4),
        "background_ratio": round(bg, 4),
        "mean_depth": round(float(np.mean(norm)), 4),
        "depth_range": round(span, 4),
        "layer_separation_score": round(min(1.0, float(np.std(norm)) * 2.5), 4),
    }


@register_stage("cin.depth")
class CinDepthStage:
    """Relative depth stratification using Apache-2.0 Depth Anything V2 Small (NC variants gated)."""

    stage_key = "cin.depth"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="cin.depth",
            stage_version="1.0.0",
            mode="model",
            model_keys=["depth_anything_v2_small"],
        )

    def readiness_sync(self, sem_settings: SemanticSettings | None = None) -> Readiness:
        return self._runner.readiness_sync(sem_settings or get_semantic_settings())

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        return self.readiness_sync(ctx_dict.get("sem_settings"))

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        sem_settings: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        ctx_dict["sem_settings"] = sem_settings

        stage_cfg = dict(ctx_dict.get("config") or {})
        variant = str(stage_cfg.get("model_variant") or "depth_anything_v2_small")
        if variant not in ALLOWED_DEPTH_VARIANTS:
            for u in units:
                yield UnitFailure(
                    unit_id=u.unit_id,
                    code="INVALID_DEPTH_VARIANT",
                    message=f"Unsupported depth model_variant '{variant}'",
                    retryable=False,
                )
            return

        if variant in NC_DEPTH_VARIANTS and not sem_settings.allow_noncommercial_models:
            for u in units:
                yield UnitFailure(
                    unit_id=u.unit_id,
                    code="NC_MODEL_POLICY_BLOCKED",
                    message=f"Depth variant '{variant}' is CC-BY-NC-4.0 and blocked when allow_noncommercial_models=False",
                    retryable=False,
                )
            return

        non_empty_units: list[ExecutionUnit] = []
        for u in units:
            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            panels = bundle.get("panels") or []
            if not panels:
                q_empty = build_quality_block(raw_conf=1.0, conf_status="uncalibrated")
                q_empty["warnings"] = ["NO_PANELS_IN_BUNDLE"]
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={"panels": [], "model_variant": variant},
                    mode="model",
                    quality=q_empty,
                    timings={"total_ms": 0.1},
                )
            else:
                non_empty_units.append(u)

        if not non_empty_units:
            return

        try:
            async for item in self._runner.run(non_empty_units, ctx_dict):
                yield item
        except MissingRuntimeModelError as exc:
            for u in non_empty_units:
                yield UnitFailure(unit_id=u.unit_id, code="MODEL_NOT_INSTALLED", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        panels = result.payload.get("panels")
        if not isinstance(panels, list):
            issues.append(ValidationIssue(code="MISSING_PANELS", message="panels list required", path="panels"))
            return issues
        for idx, p in enumerate(panels):
            fg = float(p.get("foreground_ratio", -1.0))
            mid = float(p.get("midground_ratio", -1.0))
            bg = float(p.get("background_ratio", -1.0))
            if min(fg, mid, bg) < -1e-4 or abs((fg + mid + bg) - 1.0) > 0.02:
                issues.append(
                    ValidationIssue(
                        code="DEPTH_RATIO_SUM",
                        message="Depth tier ratios must be non-negative and sum to ~1.0",
                        path=f"panels[{idx}]",
                    )
                )
        return issues
