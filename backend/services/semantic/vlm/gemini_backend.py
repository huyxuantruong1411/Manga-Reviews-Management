"""Google Gemini structured-JSON VLM backend (external, opt-in required, `SF-400`)."""

from __future__ import annotations

import base64
import time
from typing import Any

import httpx

from backend.services.semantic.vlm.base import (
    VlmBackend,
    VlmError,
    VlmRequest,
    VlmResponse,
    parse_json_payload,
)

_GEMINI_API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models"


def _strip_unsupported_schema_keys(node: Any) -> Any:
    """Keep Gemini-compatible JSON Schema keys without mutating caller schema."""
    if isinstance(node, list):
        return [_strip_unsupported_schema_keys(x) for x in node]
    if not isinstance(node, dict):
        return node
    cleaned: dict[str, Any] = {}
    for k, v in node.items():
        if k in {"$schema", "additionalProperties", "title", "default"}:
            continue
        cleaned[k] = _strip_unsupported_schema_keys(v)
    return cleaned


class GeminiVlmBackend(VlmBackend):
    """Gemini REST `generateContent` backend with responseSchema enforcement."""

    backend_name = "gemini"
    is_external = True
    is_test_only = False

    def __init__(self, *, api_key: str, model: str = "gemini-2.5-flash") -> None:
        super().__init__(model=model)
        self._api_key = (api_key or "").strip()

    async def _generate_structured(self, req: VlmRequest) -> VlmResponse:
        if not self._api_key:
            raise VlmError("GEMINI_API_KEY_MISSING", "Gemini API key is not configured", retryable=False)

        model_name = req.model or self.model
        url = f"{_GEMINI_API_ROOT}/{model_name}:generateContent"
        image_b64 = base64.b64encode(req.som_image_bytes).decode("ascii")
        payload: dict[str, Any] = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": req.prompt},
                        {"inlineData": {"mimeType": req.mime_type, "data": image_b64}},
                    ],
                }
            ],
            "generationConfig": {
                "temperature": req.temperature,
                "maxOutputTokens": req.max_output_tokens,
                "responseMimeType": "application/json",
                "responseSchema": _strip_unsupported_schema_keys(req.json_schema),
            },
        }

        t0 = time.perf_counter()
        async with httpx.AsyncClient(timeout=req.timeout_s) as client:
            resp = await client.post(
                url,
                params={"key": self._api_key},
                json=payload,
            )
        latency_ms = (time.perf_counter() - t0) * 1000.0
        if resp.status_code >= 400:
            raise VlmError(
                "GEMINI_HTTP_ERROR",
                f"Gemini returned HTTP {resp.status_code}",
                retryable=resp.status_code in {429, 500, 502, 503, 504},
            )

        data = resp.json()
        raw_text = ""
        candidates = data.get("candidates") or []
        if candidates:
            parts = ((candidates[0] or {}).get("content") or {}).get("parts") or []
            raw_text = "".join(str(p.get("text") or "") for p in parts if isinstance(p, dict))

        parsed = parse_json_payload(raw_text)
        return VlmResponse(
            raw_text=raw_text,
            parsed_json=parsed,
            model=model_name,
            backend=self.backend_name,
            latency_ms=round(latency_ms, 2),
            is_external=True,
            usage=dict(data.get("usageMetadata") or {}),
        )
