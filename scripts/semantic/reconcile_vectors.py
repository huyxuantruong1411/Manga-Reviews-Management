"""Bi-directional reconciliation between MongoDB `sf_feature_heads` and `VectorStore` (03 §5)."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.services.semantic.store.artifact_store import get_collection  # noqa: E402
from backend.services.semantic.store.vector_store import VectorStore  # noqa: E402


async def reconcile(db: Any, vector_store: VectorStore, *, dry_run: bool = True) -> dict[str, Any]:
    """Compare current feature heads against VectorStore tables and optionally delete orphans."""
    heads_col = get_collection(db, "sf_feature_heads")
    features_col = get_collection(db, "sf_features")

    expected_by_table: dict[str, set[str]] = {}
    if heads_col is not None and features_col is not None:
        head_docs = await heads_col.find({}).to_list(length=100000)
        feature_ids = [h["feature_id"] for h in head_docs if "feature_id" in h]
        feat_docs = await features_col.find({"_id": {"$in": feature_ids}}).to_list(length=100000) if feature_ids else []
        for fdoc in feat_docs:
            if fdoc.get("publish_state") != "published":
                continue
            for vref in fdoc.get("vector_refs") or []:
                tbl = vref.get("table")
                vid = vref.get("vector_id")
                if tbl and vid:
                    expected_by_table.setdefault(tbl, set()).add(vid)

    tables = set(await vector_store.list_tables()) | set(expected_by_table.keys())
    orphan_vectors = 0
    missing_head_vectors = 0
    deleted_orphan_vectors = 0
    per_table: dict[str, dict[str, int]] = {}

    for tbl in sorted(tables):
        rows = await vector_store.all_rows(tbl)
        actual_ids = {r.vector_id for r in rows}
        expected_ids = expected_by_table.get(tbl, set())

        orphans = sorted(actual_ids - expected_ids)
        missing = sorted(expected_ids - actual_ids)
        orphan_vectors += len(orphans)
        missing_head_vectors += len(missing)

        deleted_here = 0
        if not dry_run and orphans:
            deleted_here = await vector_store.delete(tbl, {"vector_id": orphans})
            deleted_orphan_vectors += deleted_here

        per_table[tbl] = {
            "actual": len(actual_ids),
            "expected": len(expected_ids),
            "orphan_vectors": len(orphans),
            "missing_head_vectors": len(missing),
            "deleted": deleted_here,
        }

    return {
        "dry_run": dry_run,
        "orphan_vectors": orphan_vectors,
        "missing_head_vectors": missing_head_vectors,
        "deleted_orphan_vectors": deleted_orphan_vectors,
        "tables": per_table,
    }


async def _run_cli(fix: bool) -> int:
    from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
    from backend.services.semantic.store.lance_store import LanceVectorStore

    await connect_to_mongo()
    try:
        report = await reconcile(get_db(), LanceVectorStore(), dry_run=not fix)
        print(json.dumps(report, indent=2))
    finally:
        await close_mongo_connection()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", default=True, help="Report drift without deleting")
    parser.add_argument("--fix", action="store_true", help="Delete orphan vectors not referenced by any current head")
    args = parser.parse_args()
    return asyncio.run(_run_cli(fix=args.fix))


if __name__ == "__main__":
    raise SystemExit(main())
