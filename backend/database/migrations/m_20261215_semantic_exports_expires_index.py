"""Bi-directional index migration for expired Semantic export cleanup (`sf_exports.expires_at`, P-06)."""

from __future__ import annotations

from typing import Any

from backend.database.connection import get_db

_INDEX_SPEC = ("sf_exports", [("expires_at", 1)], "sf_exports_expires_at", {})


async def upgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Create `sf_exports_expires_at` index idempotently."""
    target_db = db if db is not None else get_db()
    col_name, keys, name, kwargs = _INDEX_SPEC
    spec = {"collection": col_name, "keys": keys, "name": name, "kwargs": kwargs}
    if dry_run:
        return {"dry_run": True, "created": 0, "indexes": [spec]}
    await target_db[col_name].create_index(keys, name=name, **kwargs)
    return {"dry_run": False, "created": 1, "indexes": [spec]}


async def downgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Drop `sf_exports_expires_at` index."""
    target_db = db if db is not None else get_db()
    col_name, _, name, _ = _INDEX_SPEC
    if dry_run:
        return {"dry_run": True, "dropped": 0, "indexes": [name]}
    col = target_db[col_name]
    existing = await col.index_information()
    dropped = 0
    if name in existing:
        await col.drop_index(name)
        dropped = 1
    return {"dry_run": False, "dropped": dropped, "indexes": [name]}
