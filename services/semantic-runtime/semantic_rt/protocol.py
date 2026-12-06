"""Protocol envelope and JSONL event models matching `runtime_envelope.schema.json` (`08 §5`)."""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from typing import Any

PROTOCOL_ID = "sf-runtime/1"
PROTOCOL_V2_ID = "sf-runtime/2"
VALID_PROTOCOLS = {PROTOCOL_ID, PROTOCOL_V2_ID}

EXIT_OK = 0
EXIT_BAD_ENVELOPE = 2
EXIT_MISSING_MODEL = 3
EXIT_INSUFFICIENT_RESOURCE = 4
EXIT_CANCELLED = 130

VALID_MODES = {"model", "heuristic", "zero_shot", "cpu_slow"}
VALID_DEVICES = {"cuda", "cpu", "auto"}
VALID_PRECISIONS = {"fp16", "fp32", "auto"}

_SECRET_PATTERN = re.compile(r"(api[_-]?key|token|secret|password)\s*[:=]\s*\S+", re.IGNORECASE)


def redact_log_line(line: str) -> str:
    return _SECRET_PATTERN.sub(r"\1=***REDACTED***", line)


@dataclass
class RuntimePaths:
    workdir: str
    models_dir: str
    cancel_token: str
    results_dir: str | None = None


@dataclass
class ModelRef:
    model_key: str
    dir: str
    weights_sha256: str = ""


@dataclass
class RuntimeUnit:
    unit_id: str
    inputs: dict[str, Any]
    page_uid: str | None = None
    image_path: str | None = None
    idempotency_key: str | None = None


@dataclass
class RuntimeEnvelope:
    protocol: str
    stage_key: str
    stage_version: str
    units: list[RuntimeUnit]
    config: dict[str, Any]
    paths: RuntimePaths
    job_id: str | None = None
    chunk_id: str | None = None
    fencing_token: int | None = None
    mode: str = "model"
    device: str = "auto"
    precision: str = "auto"
    batch_size: int = 8
    models: list[ModelRef] = field(default_factory=list)

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> "RuntimeEnvelope":
        if not isinstance(raw, dict):
            raise ValueError("Envelope must be a JSON object")
        required = {"protocol", "stage_key", "stage_version", "units", "config", "paths"}
        missing = required - set(raw.keys())
        if missing:
            raise ValueError(f"Missing required envelope fields: {sorted(missing)}")
        if raw["protocol"] not in VALID_PROTOCOLS:
            raise ValueError(f"Unsupported protocol: {raw['protocol']!r}")

        mode = str(raw.get("mode", "model"))
        if mode not in VALID_MODES:
            raise ValueError(f"Invalid mode: {mode!r}")
        device = str(raw.get("device", "auto"))
        if device not in VALID_DEVICES:
            raise ValueError(f"Invalid device: {device!r}")
        precision = str(raw.get("precision", "auto"))
        if precision not in VALID_PRECISIONS:
            raise ValueError(f"Invalid precision: {precision!r}")

        p_raw = raw["paths"]
        if not isinstance(p_raw, dict) or not {"workdir", "models_dir", "cancel_token"}.issubset(p_raw.keys()):
            raise ValueError("Invalid paths object in envelope")
        paths = RuntimePaths(
            workdir=str(p_raw["workdir"]),
            models_dir=str(p_raw["models_dir"]),
            cancel_token=str(p_raw["cancel_token"]),
            results_dir=str(p_raw["results_dir"]) if p_raw.get("results_dir") else None,
        )

        u_raw = raw["units"]
        if not isinstance(u_raw, list) or len(u_raw) == 0:
            raise ValueError("Envelope units must be a non-empty list")
        units: list[RuntimeUnit] = []
        for u in u_raw:
            if not isinstance(u, dict) or "unit_id" not in u or "inputs" not in u:
                raise ValueError("Each unit requires unit_id and inputs")
            units.append(
                RuntimeUnit(
                    unit_id=str(u["unit_id"]),
                    inputs=dict(u["inputs"] or {}),
                    page_uid=str(u["page_uid"]) if u.get("page_uid") else None,
                    image_path=str(u["image_path"]) if u.get("image_path") else None,
                    idempotency_key=str(u["idempotency_key"]) if u.get("idempotency_key") else None,
                )
            )

        models: list[ModelRef] = []
        for m in raw.get("models") or []:
            if not isinstance(m, dict) or "model_key" not in m or "dir" not in m:
                raise ValueError("Invalid model reference in envelope")
            models.append(
                ModelRef(
                    model_key=str(m["model_key"]),
                    dir=str(m["dir"]),
                    weights_sha256=str(m.get("weights_sha256", "")),
                )
            )

        batch_size = int(raw.get("batch_size", 8))
        if batch_size < 1:
            raise ValueError("batch_size must be >= 1")

        return cls(
            protocol=str(raw["protocol"]),
            stage_key=str(raw["stage_key"]),
            stage_version=str(raw["stage_version"]),
            units=units,
            config=dict(raw["config"] or {}),
            paths=paths,
            job_id=str(raw["job_id"]) if raw.get("job_id") else None,
            chunk_id=str(raw["chunk_id"]) if raw.get("chunk_id") else None,
            fencing_token=int(raw["fencing_token"]) if raw.get("fencing_token") is not None else None,
            mode=mode,
            device=device,
            precision=precision,
            batch_size=batch_size,
            models=models,
        )

    def to_dict(self) -> dict[str, Any]:
        raw = asdict(self)
        return {k: v for k, v in raw.items() if v is not None}

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False)
