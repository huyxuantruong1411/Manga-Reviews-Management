"""Build stratified + manga-clustered + Unseen-Author Golden Set (`07D §8`, `SF-407`)."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

from motor.motor_asyncio import AsyncIOMotorClient

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.config import settings  # noqa: E402
from backend.services.semantic.evaluation.golden_service import GoldenService  # noqa: E402


async def main() -> None:
    parser = argparse.ArgumentParser(description="Build semantic Golden Set split")
    parser.add_argument("--target-n", type=int, default=None)
    parser.add_argument("--unseen-ratio", type=float, default=0.25)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--dry-run", action="store_true", help="Compute split without writing to sf_golden_splits")
    parser.add_argument("--out", default="", help="Optional JSON path to save full split summary")
    args = parser.parse_args()

    client = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
    try:
        db = client[settings.database_name]
        svc = GoldenService(db=db)
        res = await svc.build_golden_set(
            target_n=args.target_n,
            unseen_author_ratio=args.unseen_ratio,
            seed=args.seed,
            persist=not args.dry_run,
        )
        summary = {
            "dry_run": bool(args.dry_run),
            "persisted": bool(res.get("persisted")),
            "split_id": res["split_id"],
            "population_size": res["population_size"],
            "target_n": res["target_n"],
            "selected_count": len(res["selected_pages"]),
            "unseen_authors": len(res["unseen_authors"]),
        }
        if args.out:
            out_p = Path(args.out)
            out_p.parent.mkdir(parents=True, exist_ok=True)
            out_p.write_text(json.dumps({**summary, "split": res}, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    finally:
        client.close()


if __name__ == "__main__":
    asyncio.run(main())
