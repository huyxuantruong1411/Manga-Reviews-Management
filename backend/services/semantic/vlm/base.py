"""Base VLM backend contracts and shared privacy-gated execution (`SF-400`)."""

from __future__ import annotations

import json
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Mapping

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.vlm.privacy import (
    assert_vlm_call_allowed,
    write_external_upload_audit,
)


class VlmError(RuntimeError):
    """Structured VLM backend failure."""

    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        self.code = code
        self.message = message
        self.retryable = retryable
        super().__init__(f"{code}: {message}")


@dataclass(frozen=True, slots=True)
class VlmRequest:
    """Single-page structured VLM inference request."""

    page_uid: str
    som_image_bytes: bytes
    prompt: str
    json_schema: dict[str, Any]
    mime_type: str = "image/jpeg"
    max_output_tokens: int = 1200
    temperature: float = 0.0
    timeout_s: float = 45.0
    model: str | None = None


@dataclass(slots=True)
class VlmResponse:
    """Structured VLM inference response."""

    raw_text: str
    parsed_json: dict[str, Any] | None
    model: str
    backend: str
    latency_ms: float
    is_external: bool
    is_test_only: bool = False
    usage: dict[str, Any] = field(default_factory=dict)


def parse_json_payload(raw_text: str) -> dict[str, Any] | None:
    """Extract a JSON object from model text output (handling fenced JSON blocks)."""
    text = (raw_text or "").strip()
    if not text:
        return None
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, flags=re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end <= start:
            return None
        try:
            parsed = json.loads(text[start : end + 1])
        except json.JSONDecodeError:
            return None
    return parsed if isinstance(parsed, dict) else None


class VlmBackend(ABC):
    """Abstract VLM backend with centralized privacy/audit gate."""

    backend_name: str = "off"
    is_external: bool = False
    is_test_only: bool = False

    def __init__(self, *, model: str) -> None:
        self.model = model

    @abstractmethod
    async def _generate_structured(self, req: VlmRequest) -> VlmResponse:
        """Execute structured JSON-schema generation on a single SoM page image (call via `generate_with_gate`)."""

    async def generate_with_gate(
        self,
        *,
        req: VlmRequest,
        db: Any,
        sem_settings: SemanticSettings,
        job_options: Mapping[str, Any] | None,
        job_id: str,
        pages_count: int = 1,
    ) -> VlmResponse:
        """Enforce privacy policy & external opt-in BEFORE dispatching any request."""
        await assert_vlm_call_allowed(
            db=db,
            sem_settings=sem_settings,
            backend_name=self.backend_name,
            is_external=self.is_external,
            job_options=job_options,
            pages_count=pages_count,
            is_test_only=self.is_test_only,
        )
        if self.is_external:
            await write_external_upload_audit(
                db=db,
                job_id=job_id,
                page_uid=req.page_uid,
                backend=self.backend_name,
                model=req.model or self.model,
                bytes_sent=len(req.som_image_bytes),
            )
        return await self._generate_structured(req)
