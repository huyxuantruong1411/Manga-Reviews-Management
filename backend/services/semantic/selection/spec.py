"""JSON Schema validation, normalization & deterministic hashing for Selection Spec v1 (05 §2)."""

from __future__ import annotations

import copy
import hashlib
import json
import random
from functools import lru_cache
from typing import Any

import jsonschema

from backend.services.semantic.config import SCHEMAS_DIR
from backend.services.semantic.store.idempotency import canonical_json

MAX_SPEC_BYTES = 262_144  # 256 KiB (09 §12)


class SpecValidationError(Exception):
    def __init__(self, code: str, message: str, *, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@lru_cache(maxsize=1)
def _load_selection_validator() -> jsonschema.Draft202012Validator:
    schema = json.loads((SCHEMAS_DIR / "selection_spec.schema.json").read_text(encoding="utf-8"))
    return jsonschema.Draft202012Validator(schema)


def _normalize_block(block: dict[str, Any], rng: random.Random) -> dict[str, Any]:
    out = copy.deepcopy(block)
    btype = out.get("type")
    if btype == "manga":
        out["manga_ids"] = list(dict.fromkeys(str(m) for m in out.get("manga_ids", []) if str(m)))
        out.setdefault("chapters", {"mode": "all"})
        out.setdefault("pages", {"mode": "all"})
        out.setdefault("filters", {})
        pages_sel = out["pages"]
        if isinstance(pages_sel, dict) and pages_sel.get("mode") == "random" and pages_sel.get("seed") is None:
            pages_sel["seed"] = rng.randint(1, 2_147_483_646)
    elif btype == "page_uids":
        out["ids"] = list(dict.fromkeys(str(x) for x in out.get("ids", []) if str(x)))
    return out


def normalize_and_hash_spec(
    spec: dict[str, Any],
    *,
    default_max_pages: int = 5000,
    seed: int | None = None,
) -> tuple[dict[str, Any], str]:
    """Validate `selection_spec` against JSON Schema, inject missing random seeds, and return `(spec_normalized, spec_hash)`."""
    if not isinstance(spec, dict):
        raise SpecValidationError("INVALID_SPEC", "selection_spec phải là một JSON object.")

    raw_bytes = json.dumps(spec, ensure_ascii=False).encode("utf-8")
    if len(raw_bytes) > MAX_SPEC_BYTES:
        raise SpecValidationError("INVALID_SPEC", f"selection_spec vượt quá giới hạn {MAX_SPEC_BYTES} bytes.")

    validator = _load_selection_validator()
    errors = sorted(validator.iter_errors(spec), key=lambda e: list(e.path))
    if errors:
        first = errors[0]
        path = ".".join(str(p) for p in first.path) or "$"
        raise SpecValidationError("INVALID_SPEC", f"Spec không hợp lệ tại '{path}': {first.message}")

    rng = random.Random(seed) if seed is not None else random.Random()
    norm = copy.deepcopy(spec)
    norm["includes"] = [_normalize_block(b, rng) for b in norm.get("includes", [])]
    norm["excludes"] = [_normalize_block(b, rng) for b in (norm.get("excludes") or [])]

    elig = norm.get("eligibility") or {}
    norm["eligibility"] = {
        "mode": elig.get("mode", "eligible_only"),
        "honor_overrides": bool(elig.get("honor_overrides", True)),
    }
    limits = norm.get("limits") or {}
    norm["limits"] = {"max_pages": int(limits.get("max_pages", default_max_pages))}
    norm["ordering"] = list(norm.get("ordering") or ["manga_title", "chapter_numeric", "page_number"])
    norm["strict"] = bool(norm.get("strict", False))

    sample = norm.get("sample")
    if isinstance(sample, dict):
        s_out = copy.deepcopy(sample)
        if s_out.get("seed") is None:
            s_out["seed"] = rng.randint(1, 2_147_483_646)
        s_out.setdefault("stratify", "none")
        norm["sample"] = s_out
    else:
        norm["sample"] = None

    spec_hash = hashlib.sha256(canonical_json(norm).encode("utf-8")).hexdigest()
    return norm, spec_hash
