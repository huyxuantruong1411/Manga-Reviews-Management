"""Explicitly labeled fake encoders/taggers for contract tests ONLY (never for production)."""

from __future__ import annotations

import hashlib
import math
from typing import Any


class FakeDenseEncoder:
    """Deterministic unit-norm vector encoder tagged with `mode='fake'`."""

    mode = "fake"

    def __init__(self, dim: int = 1152) -> None:
        self.dim = dim

    def encode(self, payload: bytes) -> list[float]:
        digest = hashlib.sha256(payload).digest()
        raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(self.dim)]
        norm = math.sqrt(sum(x * x for x in raw)) or 1.0
        return [x / norm for x in raw]


class FakeTagPredictor:
    """Deterministic fake WD-Tagger substitute tagged with `mode='fake'`."""

    mode = "fake"

    def predict(self, payload: bytes) -> dict[str, float]:
        h = hashlib.sha256(payload).digest()
        return {
            "fake_tag_sword": round((h[0] / 255.0) * 0.9, 4),
            "fake_tag_outdoors": round((h[1] / 255.0) * 0.9, 4),
            "fake_tag_1girl": round((h[2] / 255.0) * 0.9, 4),
        }

    def as_payload(self, panel_id: str, payload: bytes) -> dict[str, Any]:
        probs = self.predict(payload)
        return {
            "mode": self.mode,
            "panel_id": panel_id,
            "general": [{"tag": k, "p": v} for k, v in probs.items()],
        }
