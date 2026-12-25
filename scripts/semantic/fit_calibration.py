#!/usr/bin/env python3
"""Fit probability calibration tables from real human gold labels (`sf_labels`, `NX-04`/`NX-10`).

Usage:
  uv run --project backend python scripts/semantic/fit_calibration.py --dry-run
"""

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


TARGETS: tuple[tuple[str, str, str], ...] = (
    ("chr.emotion_manpu", "gold_emotion", "temperature"),
    ("bun.links", "gold_speaker", "platt"),
    ("txt.bubble_type", "gold_panels", "temperature"),
)


async def _run(args: argparse.Namespace) -> int:
    from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
    from backend.services.semantic.qa.qa_service import QaService
    from backend.services.semantic.store.artifact_store import get_collection

    await connect_to_mongo()
    try:
        db = get_db()
        labels_col = get_collection(db, "sf_labels")
        svc = QaService(db=db)
        report: list[dict[str, Any]] = []
        for stage_key, label_type, method in TARGETS:
            cnt = (
                await labels_col.count_documents({"label_type": label_type, "split": "calibration"})
                if labels_col is not None
                else 0
            )
            if cnt < 20:
                report.append(
                    {
                        "stage_key": stage_key,
                        "label_type": label_type,
                        "method": method,
                        "calibration_labels": int(cnt),
                        "status": "deferred_insufficient_labels",
                        "message": f"Deferred pending user NX-03 labels (found {cnt}, need >=20).",
                    }
                )
                continue
            try:
                res = await svc.fit_calibration_from_gold_labels(
                    stage_key=stage_key,
                    label_type=label_type,
                    method=method,  # type: ignore[arg-type]
                    dry_run=args.dry_run,
                )
                report.append({"status": "fitted", **res})
            except Exception as exc:
                report.append({"stage_key": stage_key, "label_type": label_type, "status": "error", "error": str(exc)})
        print(json.dumps({"dry_run": args.dry_run, "targets": report}, ensure_ascii=False, indent=2))
        return 0
    finally:
        await close_mongo_connection()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fit calibration tables strictly from real human sf_labels.")
    parser.add_argument("--dry-run", action="store_true", help="Do not persist tables to sf_calibration_tables")
    args = parser.parse_args(argv)
    return asyncio.run(_run(args))


if __name__ == "__main__":
    raise SystemExit(main())
