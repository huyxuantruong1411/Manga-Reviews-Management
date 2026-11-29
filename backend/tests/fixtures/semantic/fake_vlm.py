"""Deterministic FakeVLMBackend for contract/QA tests ONLY (07D §13, 11 §2)."""

from __future__ import annotations

from typing import Any


class FakeVLMBackend:
    """Test-only VLM backend; every output carries `mode='fake'`."""

    name = "fake"
    is_external = False
    mode = "fake"

    def __init__(self, canned_responses: list[dict[str, Any]] | None = None) -> None:
        self._canned = list(canned_responses or [])
        self._idx = 0

    async def health(self) -> dict[str, Any]:
        return {"ok": True, "backend": self.name, "mode": self.mode}

    def count_tokens(self, text: str) -> int:
        return max(1, len(text) // 4)

    async def generate(self, req: Any) -> dict[str, Any]:
        if self._canned:
            resp = self._canned[min(self._idx, len(self._canned) - 1)]
            self._idx += 1
            return {**resp, "mode": self.mode}
        return {
            "mode": self.mode,
            "reasoning_trace": "Fake VLM contract response grounded on panel p0.",
            "panels": [
                {
                    "panel_id": "p0",
                    "action_summary": "Character speaks in panel p0.",
                    "interactions": [],
                    "narrative_role": "exposition",
                    "emotional_shift": "neutral",
                    "claims": [
                        {
                            "id": "c1",
                            "type": "entity",
                            "subject_ref": "p0",
                            "predicate": "present",
                            "object": "character",
                            "panel_id": "p0",
                            "box_refs": ["p0"],
                            "confidence": 0.85,
                        }
                    ],
                }
            ],
            "usage": {"prompt_tokens": 120, "completion_tokens": 64},
        }
