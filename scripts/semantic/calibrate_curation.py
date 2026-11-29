"""CLI for unsupervised curation threshold calibration, distribution analysis & sanity check (SF-107).

Usage:
    uv run --project backend python scripts/semantic/calibrate_curation.py --sample 200 --dry-run
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _append_calibration_log(log_path: Path, report: dict) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    warn_str = ", ".join(w["code"] for w in report.get("warnings", [])) or "none"
    acc = report.get("acceptance") or {}
    single = report["distributions"]["single_pages"]["metrics"]
    spread = report["distributions"]["spread_pages"]["metrics"]
    lum_p50 = (single.get("lum_std") or {}).get("p50", "n/a")
    canny_p50 = (single.get("canny_density") or {}).get("p50", "n/a")
    entry = (
        f"\n## Run `{report['run_id']}` ({ts})\n\n"
        f"- **Sample size**: {report['sample_size']} (single={report['distributions']['single_pages']['count']}, "
        f"spread={report['distributions']['spread_pages']['count']})\n"
        f"- **Excluded/Review ratio**: {report['excluded_or_review_ratio']:.1%} (warnings: `{warn_str}`)\n"
        f"- **Single-page median**: `lum_std p50={lum_p50}`, `canny_density p50={canny_p50}`\n"
        f"- **Spread pages count**: {len(spread.get('lum_std', {}).get('histogram', [])) and report['distributions']['spread_pages']['count'] or 0}\n"
        f"- **What-if impact (default -> proposed)**: {report['what_if']['changed_count']} page(s) changed (`{report['what_if']['transitions']}`)\n"
        f"- **Acceptance status**: `{acc.get('status')}` (labels={acc.get('n_labels', 0)}, accepted={acc.get('accepted', False)})\n"
        f"- **Auto-applied?**: No (proposal only; human confirmation required)\n"
    )
    if not log_path.exists():
        log_path.write_text("# Curation Calibration Log\n", encoding="utf-8")
    with log_path.open("a", encoding="utf-8") as fh:
        fh.write(entry)


async def _run(args: argparse.Namespace) -> int:
    from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.curation.calibration import run_curation_calibration

    await connect_to_mongo()
    try:
        db = get_db()
        sheet_dir = (
            Path(args.contact_sheet_dir)
            if args.contact_sheet_dir
            else (REPO_ROOT / "semantic_artifacts" / "calibration")
        )
        report = await run_curation_calibration(
            db=db,
            minio_svc=minio_service,
            manga_ids=args.manga_ids or None,
            sample_n=args.sample,
            dry_run=args.dry_run,
            contact_sheet_dir=None if args.dry_run else sheet_dir,
        )
        print(
            json.dumps(
                {
                    "run_id": report["run_id"],
                    "dry_run": report["dry_run"],
                    "sample_size": report["sample_size"],
                    "excluded_or_review_ratio": report["excluded_or_review_ratio"],
                    "warnings": report["warnings"],
                    "what_if_changed": report["what_if"]["changed_count"],
                    "acceptance": report["acceptance"],
                },
                indent=2,
                ensure_ascii=False,
            )
        )
        if not args.dry_run and args.log_file:
            _append_calibration_log(Path(args.log_file), report)
        return 0
    finally:
        await close_mongo_connection()


def main() -> int:
    parser = argparse.ArgumentParser(description="Calibrate curation thresholds non-destructively.")
    parser.add_argument("--manga-ids", nargs="*", default=[], help="Optional manga IDs to sample")
    parser.add_argument("--sample", type=int, default=300, help="Stratified page sample size (max 3000)")
    parser.add_argument("--dry-run", action="store_true", help="Do not write DB runs or contact sheets")
    parser.add_argument("--contact-sheet-dir", default="", help="Optional output folder for local contact sheets")
    parser.add_argument("--log-file", default=str(REPO_ROOT / "docs" / "semantic" / "calibration-log.md"))
    args = parser.parse_args()
    return asyncio.run(_run(args))


if __name__ == "__main__":
    raise SystemExit(main())
