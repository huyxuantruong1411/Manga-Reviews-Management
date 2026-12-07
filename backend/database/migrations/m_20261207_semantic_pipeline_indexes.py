"""Index-only bi-directional migration for Semantic Auto-Pipeline (`sf_pipeline_runs`)."""

from __future__ import annotations

import logging
from typing import Any

from backend.database.connection import get_db
from backend.database.indexes import SEMANTIC_PIPELINE_INDEXES

logger = logging.getLogger(__name__)


async def upgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Create all Semantic Auto-Pipeline (`sf_pipeline_runs`) indexes idempotently."""
    target_db = db if db is not None else get_db()
    report: dict[str, Any] = {
        "dry_run": dry_run,
        "planned": [],
        "created": 0,
        "existing": 0,
        "conflicts": [],
    }
    existing_cache: dict[str, dict[str, Any]] = {}
    for collection, keys, name, kwargs in SEMANTIC_PIPELINE_INDEXES:
        if collection not in existing_cache:
            existing_cache[collection] = await target_db[collection].index_information()
        existing_indexes = existing_cache[collection]
        norm_keys = [(keys, 1)] if isinstance(keys, str) else list(keys)
        if name in existing_indexes:
            current_keys = list(existing_indexes[name].get("key", []))
            if current_keys != norm_keys:
                conflict = {
                    "collection": collection,
                    "name": name,
                    "expected_keys": norm_keys,
                    "existing_keys": current_keys,
                }
                report["conflicts"].append(conflict)
                logger.warning("Index conflict on %s.%s: %s", collection, name, conflict)
            else:
                report["existing"] += 1
            continue
        report["planned"].append({"collection": collection, "name": name, "keys": norm_keys, "kwargs": dict(kwargs)})
        if not dry_run:
            await target_db[collection].create_index(norm_keys, name=name, **kwargs)
            existing_cache[collection] = await target_db[collection].index_information()
            report["created"] += 1
    return report


async def downgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Drop only indexes owned by SEMANTIC_PIPELINE_INDEXES."""
    target_db = db if db is not None else get_db()
    report: dict[str, Any] = {
        "dry_run": dry_run,
        "planned": [],
        "dropped": 0,
    }
    existing_cache: dict[str, dict[str, Any]] = {}
    for collection, _, name, _ in SEMANTIC_PIPELINE_INDEXES:
        if collection not in existing_cache:
            existing_cache[collection] = await target_db[collection].index_information()
        if name in existing_cache[collection]:
            report["planned"].append({"collection": collection, "name": name})
            if not dry_run:
                await target_db[collection].drop_index(name)
                existing_cache[collection].pop(name, None)
                report["dropped"] += 1
    return report
