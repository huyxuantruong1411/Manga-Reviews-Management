"""Local Ollama structured-JSON VLM backend (`SF-400`)."""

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


class OllamaVlmBackend(VlmBackend):
    """Local Ollama `/api/chat` backend using JSON schema `format`."""

    backend_name = "ollama"
    is_test_only = False

    def __init__(
        self,
        *,
        base_url: str = "http://127.0.0.1:11434",
        model: str = "qwen2.5-vl:7b",
    ) -> None:
        super().__init__(model=model)
        self.base_url = base_url.rstrip("/")
        self.is_external = not is_local_url(self.base_url)

    async def _generate_structured(self, req: VlmRequest) -> VlmResponse:
        model_name = req.model or self.model
        image_b64 = base64.b64encode(req.som_image_bytes).decode("ascii")
        payload: dict[str, Any] = {
            "model": model_name,
            "stream": False,
            "format": req.json_schema or "json",
            "options": {
                "temperature": req.temperature,
                "num_predict": req.max_output_tokens,
            },
            "messages": [
                {
                    "role": "user",
                    "content": req.prompt,
                    "images": [image_b64],
                }
            ],
        }
        t0 = time.perf_counter()
        async with httpx.AsyncClient(timeout=req.timeout_s) as client:
            resp = await client.post(f"{self.base_url}/api/chat", json=payload)
        latency_ms = (time.perf_counter() - t0) * 1000.0
        if resp.status_code >= 400:
            raise VlmError(
                "OLLAMA_HTTP_ERROR",
                f"Ollama returned HTTP {resp.status_code}",
                retryable=resp.status_code >= 500,
            )

        data = resp.json()
        raw_text = str(((data.get("message") or {}).get("content")) or data.get("response") or "")
        return VlmResponse(
            raw_text=raw_text,
            parsed_json=parse_json_payload(raw_text),
            model=model_name,
            backend=self.backend_name,
            latency_ms=round(latency_ms, 2),
            is_external=self.is_external,
            usage={
                "prompt_eval_count": data.get("prompt_eval_count"),
                "eval_count": data.get("eval_count"),
            },
        )
