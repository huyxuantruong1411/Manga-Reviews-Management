"""VLM backend adapters & privacy gate (`SF-400`)."""

from __future__ import annotations

from backend.config import settings as app_settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.vlm.base import (
    VlmBackend,
    VlmError,
    VlmRequest,
    VlmResponse,
    parse_json_payload,
)
from backend.services.semantic.vlm.gemini_backend import GeminiVlmBackend
from backend.services.semantic.vlm.ollama_backend import OllamaVlmBackend
from backend.services.semantic.vlm.openai_compat_backend import OpenAICompatVlmBackend
from backend.services.semantic.vlm.privacy import (
    VlmPrivacyError,
    assert_vlm_call_allowed,
    is_local_url,
    write_external_upload_audit,
)


def create_vlm_backend(
    sem_settings: SemanticSettings,
    *,
    gemini_api_key: str | None = None,
    ollama_url: str | None = None,
    ollama_model: str | None = None,
    openai_base_url: str | None = None,
    openai_model: str | None = None,
    openai_api_key: str | None = None,
) -> VlmBackend | None:
    """Instantiate configured production VLM backend (never returns FakeVlmBackend)."""
    kind = sem_settings.vlm_backend
    if kind == "off":
        return None
    if kind == "gemini":
        return GeminiVlmBackend(
            api_key=gemini_api_key or app_settings.gemini_api_key,
            model=sem_settings.vlm_gemini_model or "gemini-2.5-flash",
        )
    if kind == "ollama":
        return OllamaVlmBackend(
            base_url=ollama_url or sem_settings.vlm_ollama_url or app_settings.datasource_captcha_ollama_url,
            model=ollama_model or sem_settings.vlm_ollama_model or app_settings.datasource_captcha_ollama_model,
        )
    if kind == "openai_compat":
        return OpenAICompatVlmBackend(
            base_url=openai_base_url or sem_settings.vlm_openai_base_url or "http://127.0.0.1:8001/v1",
            model=openai_model or sem_settings.vlm_openai_model or "Qwen/Qwen2.5-VL-7B-Instruct",
            api_key=openai_api_key or sem_settings.vlm_openai_api_key or "",
        )
    raise ValueError(f"Unsupported vlm_backend: {kind}")


__all__ = [
    "GeminiVlmBackend",
    "OllamaVlmBackend",
    "OpenAICompatVlmBackend",
    "VlmBackend",
    "VlmError",
    "VlmPrivacyError",
    "VlmRequest",
    "VlmResponse",
    "assert_vlm_call_allowed",
    "create_vlm_backend",
    "is_local_url",
    "parse_json_payload",
    "write_external_upload_audit",
]
