"""Deterministic canonical JSON, hashing, idempotency keys, and vector UUIDv5 (03 §2)."""

from __future__ import annotations

import hashlib
import json
import math
import uuid
from typing import Any, Iterable, Mapping

# Fixed RFC 9562 / UUIDv5 namespace derived solely for semantic vector IDs.
NS_SEMANTIC_VECTOR = uuid.uuid5(uuid.NAMESPACE_URL, "https://manga-reviews.local/semantic/vector/v1")


def _normalize_value(obj: Any) -> Any:
    if isinstance(obj, float):
        if math.isnan(obj) or math.isinf(obj):
            raise ValueError(f"Non-finite float not allowed in canonical JSON: {obj!r}")
        rounded = round(obj, 6)
        return 0.0 if rounded == 0.0 else rounded
    if isinstance(obj, bool) or obj is None or isinstance(obj, (int, str)):
        return obj
    if isinstance(obj, Mapping):
        return {str(k): _normalize_value(v) for k, v in sorted(obj.items(), key=lambda item: str(item[0]))}
    if isinstance(obj, (list, tuple)):
        return [_normalize_value(item) for item in obj]
    raise TypeError(f"Unsupported type for canonical JSON: {type(obj).__name__}")


def canonical_json(obj: Any) -> str:
    """Serialize `obj` deterministically with sorted keys, 6-decimal floats, and no NaN/Inf."""
    normalized = _normalize_value(obj)
    return json.dumps(
        normalized,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )


def compute_sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def compute_sha256_str(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def compute_config_hash(effective_config: Mapping[str, Any], context_values: Mapping[str, Any] | None = None) -> str:
    merged: dict[str, Any] = {"config": dict(effective_config)}
    if context_values:
        merged["context"] = dict(context_values)
    return compute_sha256_str(canonical_json(merged))


def compute_idempotency_key(
    *,
    subject_digest: str,
    stage_key: str,
    stage_version: str,
    weights_sha256: Iterable[str] = (),
    config_hash: str = "",
    upstream_keys: Mapping[str, str] | None = None,
) -> str:
    """Compute immutable stage idempotency key per `03 §2`."""
    weights_part = ",".join(sorted(w for w in weights_sha256 if w))
    upstream_part = ",".join(f"{k}:{v}" for k, v in sorted((upstream_keys or {}).items()))
    raw = f"sf1|{subject_digest}|{stage_key}|{stage_version}|{weights_part}|{config_hash}|{upstream_part}"
    return compute_sha256_str(raw)


def compute_sequence_digest(
    chapter_id: str,
    ordered_content_sha256: Iterable[str],
    context_policy: str,
    window: int,
) -> str:
    """Compute order-sensitive digest for sequence-scoped stages (`03 §2`)."""
    joined = ",".join(ordered_content_sha256)
    return compute_sha256_str(f"{chapter_id}|{joined}|{context_policy}|{window}")


def compute_vector_id(idempotency_key: str, slot: str) -> str:
    """Compute deterministic RFC-valid UUIDv5 string from `(idempotency_key, slot)`."""
    return str(uuid.uuid5(NS_SEMANTIC_VECTOR, f"{idempotency_key}|{slot}"))


def compute_minio_object_sha256(minio_svc: Any, object_key: str) -> str:
    """Fetch object bytes from MinIO service and return its SHA-256 hex digest."""
    data, _content_type = minio_svc.get_object_stream(object_key)
    return compute_sha256_bytes(data)
