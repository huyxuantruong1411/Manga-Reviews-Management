"""Build stratified + manga-clustered + Unseen-Author Golden Set (`07D §8`, `SF-407`)."""

from __future__ import annotations

import argparse
import asyncio
import json

from motor.motor_asyncio import AsyncIOMotorClient

from backend.config import settings
from backend.services.semantic.evaluation.golden_service import GoldenService


async def main() -> None:
    parser = argparse.ArgumentParser(description="Build semantic Golden Set split")
    parser.add_argument("--target-n", type=int, default=None)
    parser.add_argument("--unseen-ratio", type=float, default=0.25)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    client = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
    try:
        db = client[settings.database_name]
        svc = GoldenService(db=db)
        res = await svc.build_golden_set(
            target_n=args.target_n,
            unseen_author_ratio=args.unseen_ratio,
            seed=args.seed,
        )
        print(
            json.dumps(
                {
                    "split_id": res["split_id"],
                    "population_size": res["population_size"],
                    "target_n": res["target_n"],
                    "selected_count": len(res["selected_pages"]),
                    "unseen_authors": len(res["unseen_authors"]),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    finally:
        client.close()


if __name__ == "__main__":
    asyncio.run(main())
