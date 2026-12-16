"""GUI-driven configuration persistence (MongoDB + allowlisted `.env` sync) for Semantic Lab."""

from __future__ import annotations

import copy
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backend.config import Settings, settings
from backend.services.semantic.config import REPO_ROOT, SemanticSettings
from backend.services.semantic.store.artifact_store import get_collection

SETTINGS_DOC_ID = "semantic_config"
DEFAULT_ENV_PATH = REPO_ROOT / "backend" / ".env"

FIELD_TO_APP_ATTR: dict[str, str] = {
    "enabled": "semantic_enabled",
    "profile": "semantic_profile",
    "runtime_python_path": "semantic_runtime_python_path",
    "runtime_keep_warm": "semantic_runtime_keep_warm",
    "runtime_idle_ttl_s": "semantic_runtime_idle_ttl_s",
    "auto_start_worker": "semantic_auto_start_worker",
    "models_dir": "semantic_models_dir",
    "lance_dir": "semantic_lance_dir",
    "artifact_prefix": "semantic_artifact_prefix",
    "allow_noncommercial_models": "semantic_allow_noncommercial_models",
    "allow_cpu_slow": "semantic_allow_cpu_slow",
    "vlm_backend": "semantic_vlm_backend",
    "vlm_allow_external_upload": "semantic_vlm_allow_external_upload",
    "vlm_max_pages_per_job": "semantic_vlm_max_pages_per_job",
    "vlm_gemini_model": "semantic_vlm_gemini_model",
    "vlm_ollama_url": "semantic_vlm_ollama_url",
    "vlm_ollama_model": "semantic_vlm_ollama_model",
    "vlm_openai_base_url": "semantic_vlm_openai_base_url",
    "vlm_openai_model": "semantic_vlm_openai_model",
    "max_pages_per_job": "semantic_max_pages_per_job",
    "max_pages_per_set": "semantic_max_pages_per_set",
    "confirm_pages": "semantic_confirm_pages",
    "gpu_concurrency": "semantic_gpu_concurrency",
    "gpu_lock_timeout_s": "semantic_gpu_lock_timeout_s",
    "cpu_concurrency": "semantic_cpu_concurrency",
    "respect_translation_gpu": "semantic_respect_translation_gpu",
    "lease_seconds_cpu": "semantic_lease_seconds_cpu",
    "lease_seconds_gpu": "semantic_lease_seconds_gpu",
    "staged_ttl_min": "semantic_staged_ttl_min",
    "artifact_warn_gb": "semantic_artifact_warn_gb",
    "auto_curate_on_import": "semantic_auto_curate_on_import",
    "hitl_max_open": "semantic_hitl_max_open",
    "thresholds_file": "semantic_thresholds_file",
    "qa_policy_file": "semantic_qa_policy_file",
    "export_ttl_days": "semantic_export_ttl_days",
    "qa_enabled": "semantic_qa_enabled",
    "psi_lock_enabled": "semantic_psi_lock_enabled",
}

SECRET_FIELD_TO_APP_ATTR: dict[str, str] = {
    "gemini_api_key": "gemini_api_key",
    "vlm_openai_api_key": "semantic_vlm_openai_api_key",
}

FIELD_TO_ENV_KEY: dict[str, str] = {
    "enabled": "SEMANTIC_ENABLED",
    "profile": "SEMANTIC_PROFILE",
    "runtime_python_path": "SEMANTIC_RUNTIME_PYTHON_PATH",
    "runtime_keep_warm": "SEMANTIC_RUNTIME_KEEP_WARM",
    "runtime_idle_ttl_s": "SEMANTIC_RUNTIME_IDLE_TTL_S",
    "auto_start_worker": "SEMANTIC_AUTO_START_WORKER",
    "models_dir": "SEMANTIC_MODELS_DIR",
    "lance_dir": "SEMANTIC_LANCE_DIR",
    "artifact_prefix": "SEMANTIC_ARTIFACT_PREFIX",
    "allow_noncommercial_models": "SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS",
    "allow_cpu_slow": "SEMANTIC_ALLOW_CPU_SLOW",
    "vlm_backend": "SEMANTIC_VLM_BACKEND",
    "vlm_allow_external_upload": "SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD",
    "vlm_max_pages_per_job": "SEMANTIC_VLM_MAX_PAGES_PER_JOB",
    "vlm_gemini_model": "SEMANTIC_VLM_GEMINI_MODEL",
    "vlm_ollama_url": "SEMANTIC_VLM_OLLAMA_URL",
    "vlm_ollama_model": "SEMANTIC_VLM_OLLAMA_MODEL",
    "vlm_openai_base_url": "SEMANTIC_VLM_OPENAI_BASE_URL",
    "vlm_openai_model": "SEMANTIC_VLM_OPENAI_MODEL",
    "vlm_openai_api_key": "SEMANTIC_VLM_OPENAI_API_KEY",
    "gemini_api_key": "GEMINI_API_KEY",
    "max_pages_per_job": "SEMANTIC_MAX_PAGES_PER_JOB",
    "max_pages_per_set": "SEMANTIC_MAX_PAGES_PER_SET",
    "confirm_pages": "SEMANTIC_CONFIRM_PAGES",
    "gpu_concurrency": "SEMANTIC_GPU_CONCURRENCY",
    "gpu_lock_timeout_s": "SEMANTIC_GPU_LOCK_TIMEOUT_S",
    "cpu_concurrency": "SEMANTIC_CPU_CONCURRENCY",
    "respect_translation_gpu": "SEMANTIC_RESPECT_TRANSLATION_GPU",
    "lease_seconds_cpu": "SEMANTIC_LEASE_SECONDS_CPU",
    "lease_seconds_gpu": "SEMANTIC_LEASE_SECONDS_GPU",
    "staged_ttl_min": "SEMANTIC_STAGED_TTL_MIN",
    "artifact_warn_gb": "SEMANTIC_ARTIFACT_WARN_GB",
    "auto_curate_on_import": "SEMANTIC_AUTO_CURATE_ON_IMPORT",
    "hitl_max_open": "SEMANTIC_HITL_MAX_OPEN",
    "thresholds_file": "SEMANTIC_THRESHOLDS_FILE",
    "qa_policy_file": "SEMANTIC_QA_POLICY_FILE",
    "export_ttl_days": "SEMANTIC_EXPORT_TTL_DAYS",
    "qa_enabled": "SEMANTIC_QA_ENABLED",
    "psi_lock_enabled": "SEMANTIC_PSI_LOCK_ENABLED",
}

_DEFAULTS_SETTINGS = Settings(_env_file=None)


def _mask_secret(raw: str | None) -> tuple[bool, str]:
    val = str(raw or "").strip()
    if not val:
        return False, ""
    if len(val) <= 4:
        return True, "*" * len(val)
    return True, f"••••{val[-4:]}"


def _format_env_value(val: Any) -> str:
    if isinstance(val, bool):
        return "true" if val else "false"
    txt = str(val if val is not None else "")
    if any(ch in txt for ch in ("\r", "\n", "\x00")):
        raise ValueError("Configuration values must not contain newline or NUL characters.")
    if any(ch in txt for ch in (" ", "\t", "#")):
        return f'"{txt}"'
    return txt


def _write_env_updates(env_path: Path, updates: dict[str, Any]) -> None:
    """Atomically update allowlisted env keys inside `.env` without clobbering unrelated entries."""
    allowed_kv: dict[str, str] = {}
    for field, val in updates.items():
        env_key = FIELD_TO_ENV_KEY.get(field)
        if env_key is None:
            continue
        allowed_kv[env_key] = _format_env_value(val)
    if not allowed_kv:
        return

    lines: list[str] = []
    if env_path.exists():
        lines = env_path.read_text(encoding="utf-8").splitlines()
    else:
        env_path.parent.mkdir(parents=True, exist_ok=True)

    seen: set[str] = set()
    out_lines: list[str] = []
    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in line:
            out_lines.append(line)
            continue
        k = line.split("=", 1)[0].strip()
        if k in allowed_kv:
            out_lines.append(f"{k}={allowed_kv[k]}")
            seen.add(k)
        else:
            out_lines.append(line)

    for k, v in allowed_kv.items():
        if k not in seen:
            out_lines.append(f"{k}={v}")

    payload = "\n".join(out_lines) + "\n"
    env_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".env.tmp.", dir=str(env_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(payload)
        os.replace(tmp_name, env_path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)


def _apply_to_settings_obj(target: Settings, updates: dict[str, Any]) -> None:
    for field, val in updates.items():
        attr = FIELD_TO_APP_ATTR.get(field) or SECRET_FIELD_TO_APP_ATTR.get(field)
        if attr and hasattr(target, attr):
            setattr(target, attr, val)


def _parse_env_secrets(env_path: Path | None) -> dict[str, str]:
    """Read only allowlisted secret keys from `.env` (fallback to `os.environ`) (`BF-03` Option A)."""
    target_env = env_path if env_path is not None else DEFAULT_ENV_PATH
    env_map: dict[str, str] = {}
    if target_env.is_file():
        for raw_line in target_env.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            key = k.strip()
            val = v.strip()
            if len(val) >= 2 and ((val[0] == val[-1] == '"') or (val[0] == val[-1] == "'")):
                val = val[1:-1]
            env_map[key] = val

    out: dict[str, str] = {}
    for field in SECRET_FIELD_TO_APP_ATTR:
        env_key = FIELD_TO_ENV_KEY.get(field)
        if not env_key:
            continue
        if env_key in env_map:
            out[field] = env_map[env_key]
        elif env_key in os.environ:
            out[field] = os.environ[env_key]
    return out


async def sync_semantic_settings_from_db(
    db: Any,
    target_settings: Settings | None = None,
    *,
    env_path: Path | None = None,
) -> dict[str, Any]:
    """Load non-secret semantic overrides from MongoDB `settings` and secrets exclusively from `.env`/env (`BF-03`)."""
    target = target_settings or settings
    combined: dict[str, Any] = {}
    col = get_collection(db, "settings")
    if col is not None:
        doc = await col.find_one({"_id": SETTINGS_DOC_ID})
        if isinstance(doc, dict):
            values = dict(doc.get("values") or {})
            for k, v in values.items():
                if k in FIELD_TO_APP_ATTR:
                    combined[k] = v

    for sk, sv in _parse_env_secrets(env_path).items():
        if sk in SECRET_FIELD_TO_APP_ATTR and isinstance(sv, str):
            combined[sk] = sv

    if combined:
        _apply_to_settings_obj(target, combined)
    return combined


class SemanticConfigService:
    """Manages GUI-editable Semantic Lab settings, secret masking, and `.env` synchronization."""

    def __init__(
        self,
        *,
        db: Any | None = None,
        env_path: Path | None = None,
        app_settings: Settings | None = None,
    ) -> None:
        self.db = db
        self.env_path = env_path if env_path is not None else DEFAULT_ENV_PATH
        self.app_settings = app_settings if app_settings is not None else settings

    def _build_snapshot(self, *, updated_at: str | None = None) -> dict[str, Any]:
        sem = SemanticSettings.from_app_settings(self.app_settings)
        data = sem.model_dump()
        data.pop("vlm_openai_api_key", None)
        has_gemini, gemini_hint = _mask_secret(getattr(self.app_settings, "gemini_api_key", ""))
        has_openai, openai_hint = _mask_secret(getattr(self.app_settings, "semantic_vlm_openai_api_key", ""))
        data["has_gemini_api_key"] = has_gemini
        data["gemini_api_key_hint"] = gemini_hint
        data["has_vlm_openai_api_key"] = has_openai
        data["vlm_openai_api_key_hint"] = openai_hint
        data["env_file_exists"] = self.env_path.is_file()
        data["updated_at"] = updated_at
        return data

    async def get_effective_settings(self) -> dict[str, Any]:
        updated_at: str | None = None
        col = get_collection(self.db, "settings")
        if col is not None:
            doc = await col.find_one({"_id": SETTINGS_DOC_ID})
            if isinstance(doc, dict):
                ts = doc.get("updated_at")
                if isinstance(ts, datetime):
                    updated_at = ts.isoformat()
                elif isinstance(ts, str):
                    updated_at = ts
        return self._build_snapshot(updated_at=updated_at)

    def _validate_updates(self, updates: dict[str, Any]) -> dict[str, Any]:
        cleaned: dict[str, Any] = {}
        candidate_sem = SemanticSettings.from_app_settings(self.app_settings).model_dump()

        for key, raw_val in updates.items():
            if key in SECRET_FIELD_TO_APP_ATTR:
                if raw_val is None:
                    continue
                sval = str(raw_val).strip()
                if any(ch in sval for ch in ("\r", "\n", "\x00")):
                    raise ValueError(f"Secret '{key}' contains invalid control characters.")
                cleaned[key] = sval
                if key == "vlm_openai_api_key":
                    candidate_sem["vlm_openai_api_key"] = sval
                continue

            if key not in FIELD_TO_APP_ATTR:
                raise ValueError(f"Unsupported semantic setting field: '{key}'")
            if raw_val is None:
                continue

            if isinstance(raw_val, str) and any(ch in raw_val for ch in ("\r", "\n", "\x00")):
                raise ValueError(f"Field '{key}' contains invalid newline or NUL character.")
            if key == "runtime_python_path" and str(raw_val).strip():
                p = Path(str(raw_val).strip())
                if not p.is_file():
                    raise ValueError(f"runtime_python_path does not exist or is not a file: {p}")

            cleaned[key] = raw_val
            candidate_sem[key] = raw_val

        # Validate complete Pydantic model before applying/persisting
        SemanticSettings.model_validate(candidate_sem)
        return cleaned

    async def update_settings(
        self,
        updates: dict[str, Any],
        *,
        persist_to_env: bool = True,
        actor: str = "ui-user",
    ) -> dict[str, Any]:
        cleaned = self._validate_updates(updates)
        now = datetime.now(timezone.utc)

        if persist_to_env and cleaned:
            _write_env_updates(self.env_path, cleaned)

        _apply_to_settings_obj(self.app_settings, cleaned)

        col = get_collection(self.db, "settings")
        if col is not None:
            existing = await col.find_one({"_id": SETTINGS_DOC_ID}) or {}
            prev_vals = dict(existing.get("values") or {})
            prev_meta = copy.deepcopy(dict(existing.get("secret_meta") or {}))
            changed_public: dict[str, Any] = {}
            secret_keys_updated: list[str] = []

            for k, v in cleaned.items():
                if k in SECRET_FIELD_TO_APP_ATTR:
                    has_val, hint = _mask_secret(v)
                    prev_meta[k] = {"has_secret": has_val, "hint": hint}
                    secret_keys_updated.append(k)
                else:
                    prev_vals[k] = v
                    changed_public[k] = v

            await col.update_one(
                {"_id": SETTINGS_DOC_ID},
                {
                    "$set": {
                        "_id": SETTINGS_DOC_ID,
                        "values": prev_vals,
                        "secret_meta": prev_meta,
                        "updated_at": now,
                        "updated_by": actor,
                    },
                    "$unset": {"secrets": ""},
                },
                upsert=True,
            )

            audit_col = get_collection(self.db, "audit_logs")
            if audit_col is not None:
                await audit_col.insert_one(
                    {
                        "action": "semantic_settings_updated",
                        "actor": actor,
                        "timestamp": now,
                        "details": {
                            "updated_fields": sorted(changed_public.keys()),
                            "secret_keys_touched": secret_keys_updated,
                            "persist_to_env": persist_to_env,
                        },
                    }
                )

        return self._build_snapshot(updated_at=now.isoformat())

    async def reset_settings(self, *, persist_to_env: bool = True, actor: str = "ui-user") -> dict[str, Any]:
        defaults_map: dict[str, Any] = {
            field: getattr(_DEFAULTS_SETTINGS, attr) for field, attr in FIELD_TO_APP_ATTR.items()
        }
        # Also clear semantic_vlm_openai_api_key, preserve existing gemini_api_key unless env lacked it
        defaults_map["vlm_openai_api_key"] = ""
        if persist_to_env:
            _write_env_updates(self.env_path, defaults_map)
        _apply_to_settings_obj(self.app_settings, defaults_map)

        col = get_collection(self.db, "settings")
        if col is not None:
            await col.delete_one({"_id": SETTINGS_DOC_ID})
            audit_col = get_collection(self.db, "audit_logs")
            if audit_col is not None:
                await audit_col.insert_one(
                    {
                        "action": "semantic_settings_reset",
                        "actor": actor,
                        "timestamp": datetime.now(timezone.utc),
                        "details": {"persist_to_env": persist_to_env},
                    }
                )
        return self._build_snapshot(updated_at=None)
