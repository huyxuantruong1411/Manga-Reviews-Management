"""Bi-directional migration renaming legacy `sf_stage_runs.status` -> `sf_stage_runs.state` (`AF-04`)."""

from __future__ import annotations

from typing import Any

from backend.database.connection import get_db

VALID_STAGE_RUN_STATES: tuple[str, ...] = (
    "PENDING",
    "IN_FLIGHT",
    "RETRYABLE_FAILED",
    "QUARANTINED_DLQ",
    "STAGED",
    "SUCCEEDED",
    "SKIPPED",
    "FAILED",
)


async def dry_run(db: Any = None) -> dict[str, Any]:
    """Count legacy `sf_stage_runs` documents needing `status -> state` migration."""
    target_db = db if db is not None else get_db()
    col = target_db["sf_stage_runs"]
    legacy_status_only = await col.count_documents({"status": {"$exists": True}, "state": {"$exists": False}})
    both_present = await col.count_documents({"status": {"$exists": True}, "state": {"$exists": True}})
    already_state_only = await col.count_documents({"state": {"$exists": True}, "status": {"$exists": False}})
    return {
        "dry_run": True,
        "legacy_status_only": int(legacy_status_only),
        "both_present": int(both_present),
        "already_state_only": int(already_state_only),
    }


async def upgrade(db: Any = None, *, batch_size: int = 500) -> dict[str, Any]:
    """Rename `status -> state` in batches on `sf_stage_runs` and drop redundant `status` where `state` exists."""
    target_db = db if db is not None else get_db()
    col = target_db["sf_stage_runs"]
    bsize = max(1, int(batch_size))

    renamed_to_state = 0
    while True:
        batch = (
            await col.find({"status": {"$exists": True}, "state": {"$exists": False}}, {"_id": 1})
            .limit(bsize)
            .to_list(length=bsize)
        )
        if not batch:
            break
        ids = [d["_id"] for d in batch]
        res = await col.update_many(
            {"_id": {"$in": ids}, "status": {"$exists": True}, "state": {"$exists": False}},
            {"$rename": {"status": "state"}},
        )
        mod = int(getattr(res, "modified_count", 0))
        if mod <= 0:
            break
        renamed_to_state += mod

    cleaned_duplicate_status = 0
    while True:
        batch = (
            await col.find({"status": {"$exists": True}, "state": {"$exists": True}}, {"_id": 1})
            .limit(bsize)
            .to_list(length=bsize)
        )
        if not batch:
            break
        ids = [d["_id"] for d in batch]
        res = await col.update_many(
            {"_id": {"$in": ids}, "status": {"$exists": True}, "state": {"$exists": True}},
            {"$unset": {"status": ""}},
        )
        mod = int(getattr(res, "modified_count", 0))
        if mod <= 0:
            break
        cleaned_duplicate_status += mod

    return {
        "dry_run": False,
        "renamed_to_state": renamed_to_state,
        "cleaned_duplicate_status": cleaned_duplicate_status,
    }


async def downgrade(db: Any = None, *, batch_size: int = 500) -> dict[str, Any]:
    """Revert `state -> status` in batches on `sf_stage_runs` for rollback compatibility."""
    target_db = db if db is not None else get_db()
    col = target_db["sf_stage_runs"]
    bsize = max(1, int(batch_size))

    renamed_to_status = 0
    while True:
        batch = (
            await col.find({"state": {"$exists": True}, "status": {"$exists": False}}, {"_id": 1})
            .limit(bsize)
            .to_list(length=bsize)
        )
        if not batch:
            break
        ids = [d["_id"] for d in batch]
        res = await col.update_many(
            {"_id": {"$in": ids}, "state": {"$exists": True}, "status": {"$exists": False}},
            {"$rename": {"state": "status"}},
        )
        mod = int(getattr(res, "modified_count", 0))
        if mod <= 0:
            break
        renamed_to_status += mod

    return {"dry_run": False, "renamed_to_status": renamed_to_status}
