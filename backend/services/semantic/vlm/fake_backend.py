"""Deterministic test-only FakeVlmBackend (`SF-400`) — forbidden in production."""

from __future__ import annotations

import json
from typing import Any, Callable

from backend.services.semantic.vlm.base import VlmBackend, VlmRequest, VlmResponse
from backend.services.semantic.vlm.privacy import assert_fake_not_production


class FakeVlmBackend(VlmBackend):
    """Scripted VLM backend exclusively for unit/integration tests."""

    backend_name = "fake"
    is_external = False
    is_test_only = True

    def __init__(
        self,
        *,
        responses: dict[str, dict[str, Any]] | None = None,
        responder: Callable[[VlmRequest], dict[str, Any]] | None = None,
        model: str = "fake-vlm-test-v1",
    ) -> None:
        super().__init__(model=model)
        self._responses = dict(responses or {})
        self._responder = responder
        self.calls: list[VlmRequest] = []

    async def _generate_structured(self, req: VlmRequest) -> VlmResponse:
        assert_fake_not_production()
        self.calls.append(req)
        if self._responder is not None:
            payload = dict(self._responder(req))
        elif req.page_uid in self._responses:
            payload = dict(self._responses[req.page_uid])
        else:
            payload = {
                "reasoning_trace": [
                    {"step": f"Observed page {req.page_uid} structure", "evidence_refs": ["PAGE"]},
                ],
                "summary": f"Synthetic VLM analysis for {req.page_uid}",
                "panels": [],
                "entities": [],
                "claims": [],
                "speaker_links": [],
                "shot_notes": [],
            }
        raw_text = json.dumps(payload, ensure_ascii=False)
        return VlmResponse(
            raw_text=raw_text,
            parsed_json=payload,
            model=req.model or self.model,
            backend=self.backend_name,
            latency_ms=1.0,
            is_external=False,
            is_test_only=True,
            usage={"prompt_tokens": 100, "completion_tokens": 50},
        )
