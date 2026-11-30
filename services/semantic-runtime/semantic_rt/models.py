"""Local model directory & SHA-256 manifest verifier (never downloads weights implicitly, `08 §6`)."""

from __future__ import annotations

import json
from pathlib import Path

from semantic_rt.protocol import ModelRef


class MissingModelError(FileNotFoundError):
    """Raised when a required model directory or verified manifest is missing/corrupted."""


def verify_model_ref(model_ref: ModelRef) -> Path:
    model_dir = Path(model_ref.dir)
    if not model_dir.is_dir():
        raise MissingModelError(f"Model directory does not exist for '{model_ref.model_key}': {model_dir}")

    manifest_path = model_dir / "manifest.json"
    if not manifest_path.is_file():
        raise MissingModelError(f"Missing verified manifest.json for '{model_ref.model_key}'")

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise MissingModelError(f"Corrupt manifest.json for '{model_ref.model_key}': {exc}") from exc

    if model_ref.weights_sha256 and manifest.get("weights_sha256") != model_ref.weights_sha256:
        raise MissingModelError(
            f"Weights SHA-256 mismatch for '{model_ref.model_key}': "
            f"expected {model_ref.weights_sha256}, got {manifest.get('weights_sha256')}"
        )
    return model_dir
