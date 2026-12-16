"""Scrub legacy plaintext `secrets` from MongoDB `settings` documents (`BF-03`)."""

from __future__ import annotations

import copy
from typing import Any

from backend.database.connection import get_db
from backend.services.semantic.config_service import SETTINGS_DOC_ID, _mask_secret


async def upgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Strip any legacy plaintext `secrets` from `settings` while preserving masked `secret_meta` hints."""
    target_db = db if db is not None else get_db()
    col = target_db["settings"]
    doc = await col.find_one({"_id": SETTINGS_DOC_ID})
    if not isinstance(doc, dict) or "secrets" not in doc:
        return {"dry_run": dry_run, "scrubbed_docs": 0, "scrubbed_keys": []}

    raw_secrets = doc.get("secrets") or {}
    scrubbed_keys = sorted(str(k) for k in raw_secrets.keys()) if isinstance(raw_secrets, dict) else ["secrets"]
    meta = copy.deepcopy(dict(doc.get("secret_meta") or {}))
    if isinstance(raw_secrets, dict):
        for k, v in raw_secrets.items():
            if k not in meta and isinstance(v, str):
                has_val, hint = _mask_secret(v)
                meta[str(k)] = {"has_secret": has_val, "hint": hint}

    if not dry_run:
        await col.update_one(
            {"_id": SETTINGS_DOC_ID},
            {"$unset": {"secrets": ""}, "$set": {"secret_meta": meta}},
        )

    return {"dry_run": dry_run, "scrubbed_docs": 1, "scrubbed_keys": scrubbed_keys}


async def downgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """No-op downgrade: plaintext secrets are intentionally never restored into MongoDB."""
    _ = db
    return {"dry_run": dry_run, "restored_docs": 0, "note": "Plaintext secrets remain excluded from MongoDB."}
