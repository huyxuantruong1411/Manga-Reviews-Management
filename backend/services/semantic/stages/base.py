"""Base Stage interface, registry decorator, and common Result validator (07A §0)."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Callable, Protocol, TypeVar

from pydantic import BaseModel, Field

from backend.models.semantic import (
    HardwareProfile,
    LicenseClass,
    ReadinessStatus,
    StageRuntime,
    StageScope,
)

MAX_INLINE_PAYLOAD_BYTES = 1_048_576  # 1 MiB
VALID_CONF_STATUSES = {"calibrated", "uncalibrated", "heuristic"}
VALID_GATE_TIERS = {"T0", "T0_UNCALIBRATED", "T1A", "T1B", "T2_HITL", "HELD", "HUMAN"}


class StageSpec(BaseModel):
    """Static metadata for a semantic extraction stage."""

    key: str
    version: str
    title: str
    scope: StageScope
    phase: int = Field(ge=1, le=7)
    runtime: StageRuntime
    min_profile: HardwareProfile
    requires: list[str] = Field(default_factory=list)
    uses: list[str] = Field(default_factory=list)
    context_keys: list[str] = Field(default_factory=list)
    license_class: LicenseClass = "none"
    modes: list[str] = Field(default_factory=list)
    models: list[str] = Field(default_factory=list)
    model_keys: list[str] = Field(default_factory=list)
    output_schema_version: int = 1


class Readiness(BaseModel):
    """Truthful stage readiness evaluation."""

    status: ReadinessStatus
    mode: str | None = None
    reasons: list[str] = Field(default_factory=list)
    missing_models: list[str] = Field(default_factory=list)
    missing_inputs: list[str] = Field(default_factory=list)


@dataclass
class VectorOut:
    slot: str
    data: list[float]
    dim: int
    normalized: bool = True


@dataclass
class ArtifactOut:
    kind: str
    data: bytes
    content_type: str
    ext: str = "bin"
    key: str | None = None


class UnitResult(BaseModel):
    """Standardized output for a single unit (page / panel / sequence / library)."""

    unit_id: str | None = None
    payload: dict[str, Any]
    mode: str
    quality: dict[str, Any] = Field(default_factory=dict)
    vectors: list[VectorOut] = Field(default_factory=list)
    artifacts: list[ArtifactOut] = Field(default_factory=list)
    alternatives: dict[str, Any] | None = None
    timings: dict[str, float] = Field(default_factory=dict)


class UnitFailure(BaseModel):
    unit_id: str
    code: str
    message: str
    retryable: bool = False
    details: dict[str, Any] | None = None


class ValidationIssue(BaseModel):
    code: str
    message: str
    path: str = ""


@dataclass
class ExecutionUnit:
    unit_id: str
    page_uid: str | None = None
    manga_id: str | None = None
    chapter_id: str | None = None
    content_sha256: str | None = None
    image_bytes: bytes | None = None
    image_path: str | None = None
    inputs: dict[str, Any] = field(default_factory=dict)
    context: dict[str, Any] = field(default_factory=dict)
    idempotency_key: str = ""


class StageRunner(Protocol):
    stage_key: str

    async def readiness(self, ctx: Any) -> Readiness: ...

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]: ...

    def validate(self, result: UnitResult) -> list[ValidationIssue]: ...


_STAGE_RUNNERS: dict[str, Any] = {}
T = TypeVar("T")


def register_stage(stage_key: str) -> Callable[[T], T]:
    """Decorator registering a StageRunner class or factory for `stage_key`."""

    def _decorator(obj: T) -> T:
        _STAGE_RUNNERS[stage_key] = obj
        if hasattr(obj, "stage_key"):
            obj.stage_key = stage_key
        return obj

    return _decorator


def get_registered_stage_keys() -> set[str]:
    return set(_STAGE_RUNNERS.keys())


def get_stage_runner(stage_key: str) -> Any | None:
    if stage_key not in _STAGE_RUNNERS:
        from backend.services.semantic.stages import ensure_builtin_stages_registered

        ensure_builtin_stages_registered()
    entry = _STAGE_RUNNERS.get(stage_key)
    if entry is None:
        return None
    if isinstance(entry, type):
        instance = entry()
        _STAGE_RUNNERS[stage_key] = instance
        return instance
    return entry


def _walk_check_payload(obj: Any, path: str, issues: list[ValidationIssue]) -> None:
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            issues.append(ValidationIssue(code="NON_FINITE_NUMBER", message="Float must be finite", path=path))
    elif isinstance(obj, dict):
        for k, v in obj.items():
            sub = f"{path}.{k}" if path else str(k)
            if (
                k == "bbox"
                and isinstance(v, (list, tuple))
                and len(v) == 4
                and all(isinstance(x, (int, float)) for x in v)
            ):
                x1, y1, x2, y2 = v
                if not (0.0 <= x1 < x2 <= 1.0 and 0.0 <= y1 < y2 <= 1.0):
                    issues.append(
                        ValidationIssue(
                            code="INVALID_BBOX",
                            message=f"Normalized bbox must satisfy 0<=x1<x2<=1 and 0<=y1<y2<=1, got {v}",
                            path=sub,
                        )
                    )
            elif k == "q" and isinstance(v, dict):
                conf_status = v.get("conf_status")
                if conf_status is not None and conf_status not in VALID_CONF_STATUSES:
                    issues.append(
                        ValidationIssue(
                            code="INVALID_CONF_STATUS",
                            message=f"Unsupported conf_status: {conf_status}",
                            path=f"{sub}.conf_status",
                        )
                    )
                tier = v.get("qa_gate_tier")
                if tier is not None and tier not in VALID_GATE_TIERS:
                    issues.append(
                        ValidationIssue(
                            code="INVALID_GATE_TIER",
                            message=f"Unsupported qa_gate_tier: {tier}",
                            path=f"{sub}.qa_gate_tier",
                        )
                    )
            _walk_check_payload(v, sub, issues)
    elif isinstance(obj, (list, tuple)):
        for idx, item in enumerate(obj):
            _walk_check_payload(item, f"{path}[{idx}]", issues)


def validate_unit_result(result: UnitResult, *, enforce_payload_size: bool = True) -> list[ValidationIssue]:
    """Common invariant validation executed prior to staged->published (07A §0.2)."""
    issues: list[ValidationIssue] = []

    _walk_check_payload(result.payload, "payload", issues)

    if enforce_payload_size:
        try:
            encoded = json.dumps(result.payload, allow_nan=False, ensure_ascii=False).encode("utf-8")
            if len(encoded) > MAX_INLINE_PAYLOAD_BYTES:
                issues.append(
                    ValidationIssue(
                        code="PAYLOAD_TOO_LARGE",
                        message=f"Payload size {len(encoded)} exceeds {MAX_INLINE_PAYLOAD_BYTES} bytes",
                        path="payload",
                    )
                )
        except (TypeError, ValueError) as exc:
            issues.append(
                ValidationIssue(
                    code="PAYLOAD_NOT_JSON_SERIALIZABLE",
                    message=str(exc),
                    path="payload",
                )
            )

    for idx, vec in enumerate(result.vectors):
        if len(vec.data) != vec.dim:
            issues.append(
                ValidationIssue(
                    code="VECTOR_DIM_MISMATCH",
                    message=f"Expected dim {vec.dim}, got {len(vec.data)}",
                    path=f"vectors[{idx}]",
                )
            )
            continue
        if any(math.isnan(x) or math.isinf(x) for x in vec.data):
            issues.append(
                ValidationIssue(
                    code="VECTOR_NON_FINITE",
                    message="Vector contains NaN or Inf",
                    path=f"vectors[{idx}]",
                )
            )
            continue
        if vec.normalized:
            norm = math.sqrt(sum(x * x for x in vec.data))
            if abs(norm - 1.0) > 1e-3:
                issues.append(
                    ValidationIssue(
                        code="VECTOR_NOT_NORMALIZED",
                        message=f"Expected L2 norm ~1.0, got {norm:.6f}",
                        path=f"vectors[{idx}]",
                    )
                )

    return issues


def normalize_stage_page_map(
    raw_input: Any,
    page_uid: str | None,
    single_page_keys: tuple[str, ...],
) -> dict[str, dict[str, Any]]:
    """Normalize upstream input into `{page_uid: payload_dict}` for both chapter maps and single-page executor inputs."""
    if not isinstance(raw_input, dict) or not raw_input:
        return {}
    uid_key = str(page_uid or "page")
    if uid_key in raw_input and isinstance(raw_input[uid_key], dict):
        return {str(k): v for k, v in raw_input.items() if isinstance(v, dict)}
    is_single = any(k in raw_input for k in single_page_keys) or any(
        not isinstance(v, dict) for v in raw_input.values()
    )
    if is_single:
        return {uid_key: raw_input}
    return {str(k): v for k, v in raw_input.items() if isinstance(v, dict)}
