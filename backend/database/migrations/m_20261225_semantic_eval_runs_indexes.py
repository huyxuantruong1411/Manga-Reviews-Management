"""Bi-directional index migration for Semantic golden evaluation runs (`sf_eval_runs`, NX-03)."""

from __future__ import annotations

from typing import Any

from backend.database.connection import get_db
from backend.database.indexes import SEMANTIC_EVAL_INDEXES


async def upgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Create `sf_eval_runs` indexes idempotently."""
    target_db = db if db is not None else get_db()
    specs = [
        {"collection": col, "keys": keys, "name": name, "kwargs": kwargs}
        for col, keys, name, kwargs in SEMANTIC_EVAL_INDEXES
    ]
    if dry_run:
        return {"dry_run": True, "created": 0, "indexes": specs}
    created = 0
    for col_name, keys, name, kwargs in SEMANTIC_EVAL_INDEXES:
        await target_db[col_name].create_index(keys, name=name, **kwargs)
        created += 1
    return {"dry_run": False, "created": created, "indexes": specs}


async def downgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Drop `sf_eval_runs` indexes created by `upgrade`."""
    target_db = db if db is not None else get_db()
    names = [name for _, _, name, _ in SEMANTIC_EVAL_INDEXES]
    if dry_run:
        return {"dry_run": True, "dropped": 0, "indexes": names}
    dropped = 0
    col = target_db["sf_eval_runs"]
    existing = await col.index_information()
    for name in names:
        if name in existing:
            await col.drop_index(name)
            dropped += 1
    return {"dry_run": False, "dropped": dropped, "indexes": names}
