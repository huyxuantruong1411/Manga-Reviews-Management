"""OpenAI-compatible / vLLM structured-JSON VLM backend (`SF-400`)."""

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
from backend.services.semantic.vlm.privacy import is_local_url


class OpenAICompatVlmBackend(VlmBackend):
    """OpenAI-compatible `/chat/completions` VLM client (local vLLM or external host)."""

    backend_name = "openai_compat"
    is_test_only = False

    def __init__(
        self,
        *,
        base_url: str = "http://127.0.0.1:8001/v1",
        model: str = "Qwen/Qwen2.5-VL-7B-Instruct",
        api_key: str = "",
    ) -> None:
        super().__init__(model=model)
        self.base_url = base_url.rstrip("/")
        self._api_key = (api_key or "").strip()
        self.is_external = not is_local_url(self.base_url)

    async def _generate_structured(self, req: VlmRequest) -> VlmResponse:
        model_name = req.model or self.model
        image_b64 = base64.b64encode(req.som_image_bytes).decode("ascii")
        data_uri = f"data:{req.mime_type};base64,{image_b64}"
        headers = {"Content-Type": "application/json"}
        if self._api_key:
            headers["Authorization"] = f"Bearer {self._api_key}"

        payload: dict[str, Any] = {
            "model": model_name,
            "temperature": req.temperature,
            "max_tokens": req.max_output_tokens,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "manga_page_vlm",
                    "strict": True,
                    "schema": req.json_schema,
                },
            },
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": req.prompt},
                        {"type": "image_url", "image_url": {"url": data_uri}},
                    ],
                }
            ],
        }
        t0 = time.perf_counter()
        async with httpx.AsyncClient(timeout=req.timeout_s) as client:
            resp = await client.post(f"{self.base_url}/chat/completions", headers=headers, json=payload)
        latency_ms = (time.perf_counter() - t0) * 1000.0
        if resp.status_code >= 400:
            raise VlmError(
                "OPENAI_COMPAT_HTTP_ERROR",
                f"OpenAI-compatible endpoint returned HTTP {resp.status_code}",
                retryable=resp.status_code in {429, 500, 502, 503, 504},
            )

        data = resp.json()
        choices = data.get("choices") or []
        raw_text = str((((choices[0] or {}).get("message") or {}).get("content")) or "") if choices else ""
        return VlmResponse(
            raw_text=raw_text,
            parsed_json=parse_json_payload(raw_text),
            model=model_name,
            backend=self.backend_name,
            latency_ms=round(latency_ms, 2),
            is_external=self.is_external,
            usage=dict(data.get("usage") or {}),
        )
