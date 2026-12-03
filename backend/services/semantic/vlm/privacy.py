"""Two-layer VLM privacy gate & `audit_logs` writer (`08 §1.2`, `SF-400`)."""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any, Mapping
from urllib.parse import urlparse

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.store.artifact_store import get_collection

_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1", "[::1]"})


class VlmPrivacyError(PermissionError):
    """Raised when VLM call violates local-only privacy policy or opt-in gate."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(f"{code}: {message}")


def is_local_url(url: str) -> bool:
    """Return True only when endpoint host resolves strictly to loopback."""
    parsed = urlparse((url or "").strip())
    host = (parsed.hostname or "").strip().lower()
    return host in _LOOPBACK_HOSTS


def assert_fake_not_production() -> None:
    """Reject FakeVlmBackend whenever runtime environment is production."""
    env = (os.getenv("ENVIRONMENT") or "").strip().lower()
    if env in {"prod", "production"}:
        raise VlmPrivacyError(
            "FAKE_BACKEND_FORBIDDEN_IN_PRODUCTION",
            "FakeVlmBackend cannot be used in production environment",
        )


async def assert_vlm_call_allowed(
    *,
    db: Any,
    sem_settings: SemanticSettings,
    backend_name: str,
    is_external: bool,
    job_options: Mapping[str, Any] | None,
    pages_count: int = 1,
    is_test_only: bool = False,
) -> None:
    """Verify VLM backend activation, 2-layer external upload opt-in, and page caps."""
    if is_test_only:
        assert_fake_not_production()

    if not is_test_only and sem_settings.vlm_backend == "off":
        raise VlmPrivacyError("VLM_BACKEND_OFF", "Semantic VLM backend is disabled (off)")

    if pages_count > sem_settings.vlm_max_pages_per_job:
        raise VlmPrivacyError(
            "VLM_MAX_PAGES_EXCEEDED",
            f"Requested VLM pages ({pages_count}) exceeds cap ({sem_settings.vlm_max_pages_per_job})",
        )

    if is_external:
        if not sem_settings.vlm_allow_external_upload:
            raise VlmPrivacyError(
                "EXTERNAL_VLM_DISABLED",
                "External VLM upload disabled by SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD=false",
            )
        opts = dict(job_options or {})
        if not bool(opts.get("external_upload_confirmed")):
            raise VlmPrivacyError(
                "EXTERNAL_UPLOAD_CONFIRMATION_REQUIRED",
                f"External VLM backend '{backend_name}' requires job.options.external_upload_confirmed=true",
            )

    _ = db  # Reserved for future tenant-level quota lookups


async def write_external_upload_audit(
    *,
    db: Any,
    job_id: str,
    page_uid: str,
    backend: str,
    model: str,
    bytes_sent: int,
) -> None:
    """Record every approved external VLM page upload into `audit_logs` (no image/API-key leakage)."""
    col = get_collection(db, "audit_logs")
    if col is None:
        return
    await col.insert_one(
        {
            "entity_type": "semantic_vlm",
            "entity_id": page_uid,
            "action": "external_vlm_upload",
            "actor": "semantic_executor",
            "note": f"External VLM upload approved via 2-layer opt-in ({backend})",
            "details": {
                "job_id": job_id,
                "page_uid": page_uid,
                "backend": backend,
                "model": model,
                "bytes_sent": int(bytes_sent),
            },
            "timestamp": datetime.now(timezone.utc),
        }
    )
