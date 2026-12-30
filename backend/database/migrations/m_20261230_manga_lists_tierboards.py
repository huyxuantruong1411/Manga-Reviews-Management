"""Bi-directional index migration for manga_lists, tierboards, and audit_logs period filter."""

from __future__ import annotations

from typing import Any

from backend.database.connection import get_db
from backend.database.indexes import MANGA_LISTS_TIERBOARDS_INDEXES


async def upgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Create indexes idempotently for manga_lists, tierboards, and audit_logs."""
    target_db = db if db is not None else get_db()
    specs = [
        {"collection": col, "keys": keys, "name": name, "kwargs": kwargs}
        for col, keys, name, kwargs in MANGA_LISTS_TIERBOARDS_INDEXES
    ]
    if dry_run:
        return {"dry_run": True, "created": 0, "indexes": specs}
    created = 0
    for col_name, keys, name, kwargs in MANGA_LISTS_TIERBOARDS_INDEXES:
        await target_db[col_name].create_index(keys, name=name, **kwargs)
        created += 1
    return {"dry_run": False, "created": created, "indexes": specs}


async def downgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Drop indexes created by `upgrade`."""
    target_db = db if db is not None else get_db()
    names = [(col, name) for col, _, name, _ in MANGA_LISTS_TIERBOARDS_INDEXES]
    if dry_run:
        return {"dry_run": True, "dropped": 0, "indexes": names}
    dropped = 0
    for col_name, idx_name in names:
        col = target_db[col_name]
        existing = await col.index_information()
        if idx_name in existing:
            await col.drop_index(idx_name)
            dropped += 1
    return {"dry_run": False, "dropped": dropped, "indexes": names}
