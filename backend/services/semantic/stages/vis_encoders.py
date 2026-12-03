"""Stages `vis.siglip2`, `vis.dino`, and `vis.fused` (`07B §1`, SF-302)."""

from __future__ import annotations

import math
import time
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
    VectorOut,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner


def _validate_unit_vectors(result: UnitResult) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    if not result.vectors:
        issues.append(ValidationIssue(code="MISSING_VECTORS", message="Expected output vectors", path="vectors"))
        return issues
    for v in result.vectors:
        if len(v.data) != v.dim or v.dim <= 0:
            issues.append(
                ValidationIssue(code="VECTOR_DIM_MISMATCH", message=f"slot={v.slot} dim mismatch", path="vectors")
            )
            continue
        arr = np.asarray(v.data, dtype=np.float32)
        if not np.all(np.isfinite(arr)):
            issues.append(
                ValidationIssue(code="VECTOR_NON_FINITE", message=f"slot={v.slot} has NaN/Inf", path="vectors")
            )
            continue
        if v.normalized:
            norm = float(np.linalg.norm(arr))
            if abs(norm - 1.0) > 1e-2:
                issues.append(
                    ValidationIssue(
                        code="VECTOR_NOT_NORMALIZED",
                        message=f"slot={v.slot} norm={norm:.4f} != 1.0",
                        path="vectors",
                    )
                )
    return issues


@register_stage("vis.siglip2")
class VisSiglip2Stage:
    stage_key = "vis.siglip2"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="vis.siglip2",
            stage_version="1.0.0",
            mode="model",
            model_key_candidates=[["siglip2_so400m_naflex"], ["siglip2_base_naflex"]],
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
        issues = _validate_unit_vectors(result)
        panels = result.payload.get("panels") or []
        if len(result.vectors) != len(panels) + 1:
            issues.append(
                ValidationIssue(
                    code="VECTOR_COUNT_MISMATCH",
                    message=f"Expected {len(panels) + 1} vectors (page + panels), got {len(result.vectors)}",
                    path="vectors",
                )
            )
        return issues


@register_stage("vis.dino")
class VisDinoStage:
    stage_key = "vis.dino"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="vis.dino",
            stage_version="1.0.0",
            mode="model",
            model_keys=["dinov2_vitl14_reg"],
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
        return _validate_unit_vectors(result)


async def _load_vectors_by_slot(
    stage_payload: dict[str, Any],
    vector_store: Any,
) -> dict[str, list[float]]:
    out: dict[str, list[float]] = {}
    inline_map = stage_payload.get("vectors_by_slot")
    if isinstance(inline_map, dict):
        for slot, vec in inline_map.items():
            if isinstance(vec, list) and vec:
                out[str(slot)] = [float(x) for x in vec]
    if vector_store is not None:
        for ref in stage_payload.get("_vector_refs") or []:
            tbl = ref.get("table")
            vid = ref.get("vector_id")
            slot = ref.get("slot")
            if tbl and vid and slot and str(slot) not in out:
                row = await vector_store.get(str(tbl), str(vid))
                if row is not None and row.vector:
                    out[str(slot)] = [float(x) for x in row.vector]
    return out


def _l2_norm_arr(vec: list[float]) -> np.ndarray:
    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    if arr.size == 0 or not np.all(np.isfinite(arr)):
        raise ValueError("Empty or non-finite input vector")
    n = float(np.linalg.norm(arr))
    if n <= 1e-12:
        raise ValueError("Zero-norm vector cannot be normalized cleanly")
    return arr / n


@register_stage("vis.fused")
class VisFusedStage:
    """Multi-view panel embedding fusion (`vis.siglip2 + vis.dino + vis.tone_motion`, `07B §1`)."""

    stage_key = "vis.fused"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="concat")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        vector_store = ctx_dict.get("vector_store")
        cfg = ctx_dict.get("config") or {}
        weights = tuple(float(w) for w in (cfg.get("weights") or (1.0, 1.0, 0.5)))
        if len(weights) != 3:
            weights = (1.0, 1.0, 0.5)

        for u in units:
            t0 = time.perf_counter()
            sig_payload = u.inputs.get("vis.siglip2") or {}
            dino_payload = u.inputs.get("vis.dino") or {}
            tone_payload = u.inputs.get("vis.tone_motion") or {}

            sig_vecs = await _load_vectors_by_slot(sig_payload, vector_store)
            dino_vecs = await _load_vectors_by_slot(dino_payload, vector_store)
            tone_panels = {
                str(p.get("slot") or f"panel:{i}"): p for i, p in enumerate(tone_payload.get("panels") or [])
            }
            if not sig_vecs or not dino_vecs or not tone_panels:
                yield UnitFailure(
                    unit_id=u.unit_id,
                    code="BLOCKED_MISSING_INPUT",
                    message="vis.fused requires published panel vectors from vis.siglip2, vis.dino, and vis.tone_motion",
                    retryable=False,
                )
                continue

            out_panels: list[dict[str, Any]] = []
            vectors: list[VectorOut] = []
            missing_slot: str | None = None
            dim_sem = dim_geo = dim_tone = 0

            for slot, t_panel in sorted(tone_panels.items()):
                v_sem_raw = sig_vecs.get(slot)
                v_geo_raw = dino_vecs.get(slot)
                v_tone_raw = t_panel.get("feat64")
                if not v_sem_raw or not v_geo_raw or not v_tone_raw:
                    missing_slot = slot
                    break
                u_sem = _l2_norm_arr(v_sem_raw) * weights[0]
                u_geo = _l2_norm_arr(v_geo_raw) * weights[1]
                u_tone = _l2_norm_arr([float(x) for x in v_tone_raw]) * weights[2]
                dim_sem, dim_geo, dim_tone = int(u_sem.size), int(u_geo.size), int(u_tone.size)

                fused = np.concatenate([u_sem, u_geo, u_tone]).astype(np.float32)
                fused_norm = float(np.linalg.norm(fused))
                if fused_norm <= 1e-12 or not np.all(np.isfinite(fused)):
                    missing_slot = slot
                    break
                fused = fused / fused_norm
                fused_list = [float(x) for x in fused]
                vectors.append(VectorOut(slot=slot, data=fused_list, dim=int(fused.size), normalized=True))
                out_panels.append(
                    {
                        "panel_id": str(t_panel.get("panel_id") or slot),
                        "slot": slot,
                        "dim": int(fused.size),
                        "q": build_quality_block(raw_conf=1.0, conf_status="uncalibrated"),
                    }
                )

            if missing_slot is not None or not vectors:
                yield UnitFailure(
                    unit_id=u.unit_id,
                    code="BLOCKED_MISSING_INPUT",
                    message=f"vis.fused missing upstream panel vector for slot '{missing_slot}' (zero-padding forbidden)",
                    retryable=False,
                )
                continue

            yield UnitResult(
                unit_id=u.unit_id,
                payload={
                    "panels": out_panels,
                    "dims": {"sem": dim_sem, "geo": dim_geo, "tone": dim_tone, "total": dim_sem + dim_geo + dim_tone},
                    "weights": list(weights),
                },
                mode="concat",
                quality=build_quality_block(raw_conf=1.0, conf_status="uncalibrated"),
                vectors=vectors,
                timings={"total_ms": round((time.perf_counter() - t0) * 1000.0, 3)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues = _validate_unit_vectors(result)
        for v in result.vectors:
            n = math.sqrt(sum(x * x for x in v.data))
            if abs(n - 1.0) > 1e-2:
                issues.append(ValidationIssue(code="VECTOR_NOT_NORMALIZED", message=f"norm={n:.4f}", path="vectors"))
        return issues
