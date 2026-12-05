"""Bi-directional migration backfilling `split` on legacy `sf_labels` and `sf_golden_labels` (`AF-12`)."""

from __future__ import annotations

from typing import Any

from backend.database.connection import get_db

MIGRATION_TAG = "m_20261205_semantic_label_split"


async def upgrade(db: Any = None, *, dry_run: bool = False, batch_size: int = 500) -> dict[str, Any]:
    """Backfill `split` on legacy label documents (`sf_labels` -> `calibration`, `sf_golden_labels` -> `evaluation`)."""
    target_db = db if db is not None else get_db()
    sf_labels = target_db["sf_labels"]
    sf_golden = target_db["sf_golden_labels"]

    missing_filter = {"split": {"$exists": False}}
    labels_missing = int(await sf_labels.count_documents(missing_filter))
    golden_missing = int(await sf_golden.count_documents(missing_filter))

    if dry_run:
        return {
            "dry_run": True,
            "sf_labels_missing_split": labels_missing,
            "sf_golden_missing_split": golden_missing,
        }

    bsize = max(1, int(batch_size))
    sf_labels_backfilled = 0
    while True:
        batch = await sf_labels.find(missing_filter, {"_id": 1}).limit(bsize).to_list(length=bsize)
        if not batch:
            break
        ids = [d["_id"] for d in batch]
        res = await sf_labels.update_many(
            {"_id": {"$in": ids}, "split": {"$exists": False}},
            {"$set": {"split": "calibration", "split_backfilled_by": MIGRATION_TAG}},
        )
        mod = int(getattr(res, "modified_count", 0))
        if mod <= 0:
            break
        sf_labels_backfilled += mod

    sf_golden_backfilled = 0
    while True:
        batch = await sf_golden.find(missing_filter, {"_id": 1}).limit(bsize).to_list(length=bsize)
        if not batch:
            break
        ids = [d["_id"] for d in batch]
        res = await sf_golden.update_many(
            {"_id": {"$in": ids}, "split": {"$exists": False}},
            {"$set": {"split": "evaluation", "split_backfilled_by": MIGRATION_TAG}},
        )
        mod = int(getattr(res, "modified_count", 0))
        if mod <= 0:
            break
        sf_golden_backfilled += mod

    await sf_labels.create_index([("label_type", 1), ("split", 1)], name="sf_labels_type_split")
    await sf_golden.create_index([("stage_key", 1), ("split", 1)], name="sf_golden_stage_split")

    return {
        "dry_run": False,
        "sf_labels_backfilled": sf_labels_backfilled,
        "sf_golden_backfilled": sf_golden_backfilled,
    }


async def downgrade(db: Any = None, *, dry_run: bool = False) -> dict[str, Any]:
    """Revert backfilled `split` fields created by this migration and drop split indexes."""
    target_db = db if db is not None else get_db()
    sf_labels = target_db["sf_labels"]
    sf_golden = target_db["sf_golden_labels"]

    filt = {"split_backfilled_by": MIGRATION_TAG}
    if dry_run:
        return {
            "dry_run": True,
            "sf_labels_to_revert": int(await sf_labels.count_documents(filt)),
            "sf_golden_to_revert": int(await sf_golden.count_documents(filt)),
        }

    res_l = await sf_labels.update_many(filt, {"$unset": {"split": "", "split_backfilled_by": ""}})
    res_g = await sf_golden.update_many(filt, {"$unset": {"split": "", "split_backfilled_by": ""}})

    for col, idx_name in ((sf_labels, "sf_labels_type_split"), (sf_golden, "sf_golden_stage_split")):
        existing = await col.index_information()
        if idx_name in existing:
            await col.drop_index(idx_name)

    return {
        "dry_run": False,
        "downgraded": True,
        "sf_labels_reverted": int(getattr(res_l, "modified_count", 0)),
        "sf_golden_reverted": int(getattr(res_g, "modified_count", 0)),
    }
