"""Non-destructive real-library Phase 2 smoke & reuse benchmark (`SF-215`).

Usage:
    uv run --project backend python scripts/semantic/smoke_phase2.py --pages-per-manga 3
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


async def _run_smoke(pages_per_manga: int) -> dict[str, Any]:
    from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.curation.service import CurationService
    from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
    from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
    from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db

    await connect_to_mongo()
    try:
        db = get_db()
        caps = await evaluate_capabilities_from_db(db)
        by_status: dict[str, int] = {}
        for st in caps.stages:
            by_status[st.status] = by_status.get(st.status, 0) + 1

        # Pick 2 distinct mangas that have chapters with stored pages in MinIO
        chosen_uids: list[str] = []
        chosen_mangas: list[str] = []
        seen_mangas: set[str] = set()

        async for ch in db.chapters.find({"pages.0": {"$exists": True}}).limit(60):
            mid = str(ch.get("manga_id", ""))
            if not mid or mid in seen_mangas:
                continue
            cid = str(ch["_id"])
            uids_for_m: list[str] = []
            for p in ch.get("pages") or []:
                if not isinstance(p, dict) or not p.get("object_key"):
                    continue
                if not minio_service.object_exists(str(p["object_key"])):
                    continue
                uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number')}")
                uids_for_m.append(uid)
                if len(uids_for_m) >= pages_per_manga:
                    break
            if uids_for_m:
                seen_mangas.add(mid)
                chosen_mangas.append(mid)
                chosen_uids.extend(uids_for_m)
            if len(chosen_mangas) >= 2:
                break

        if not chosen_uids:
            raise RuntimeError("No accessible pages found in local MongoDB/MinIO for smoke run.")

        # Ensure curation records exist on those candidate pages (writes ONLY to `sf_page_curation`)
        cur_svc = CurationService(db=db, minio_svc=minio_service)
        await cur_svc.scan_scope({"page_uids": chosen_uids}, force=False, what_if=False)

        # Keep only pages curated as ELIGIBLE
        eligible_uids: list[str] = []
        async for cdoc in db.sf_page_curation.find({"page_uid": {"$in": chosen_uids}}):
            if cdoc.get("effective_eligible"):
                eligible_uids.append(str(cdoc["page_uid"]))

        if not eligible_uids:
            raise RuntimeError("None of the sampled real pages were ELIGIBLE after curation.")

        spec = {"version": 1, "includes": [{"type": "page_uids", "ids": eligible_uids}]}
        stages = [
            "cur.t4_spread",
            "bun.assemble",
            "vis.tone_motion",
            "txt.bubble_type",
            "txt.sfx",
            "cin.action_lines",
            "cin.pacing",
            "cin.shot_angle",
        ]

        planner = SemanticJobPlanner(db=db, minio_svc=minio_service)
        executor = SemanticJobExecutor(db=db, minio_svc=minio_service)

        t0 = time.perf_counter()
        plan1 = await planner.plan_job(
            selection_spec=spec,
            stages_requested=stages,
            name="Phase 2 Real-Library Smoke #1",
        )
        res1 = await executor.run_job(plan1.job_id)
        run1_sec = round(time.perf_counter() - t0, 3)

        t1 = time.perf_counter()
        plan2 = await planner.plan_job(
            selection_spec=spec,
            stages_requested=stages,
            name="Phase 2 Real-Library Smoke #2 (Reuse Check)",
        )
        res2 = await executor.run_job(plan2.job_id)
        run2_sec = round(time.perf_counter() - t1, 3)

        metrics = await executor.get_stage_metrics()

        return {
            "profile": caps.profile,
            "probe": caps.probe,
            "capability_counts": by_status,
            "mangas_tested": len(chosen_mangas),
            "eligible_pages_tested": len(eligible_uids),
            "run1": {
                "job_id": plan1.job_id,
                "state": res1["state"],
                "units_total": plan1.totals["units_total"],
                "units_reused": plan1.totals["units_reused"],
                "units_to_compute": plan1.totals["units_to_compute"],
                "elapsed_s": run1_sec,
            },
            "run2_reuse": {
                "job_id": plan2.job_id,
                "state": res2["state"],
                "units_total": plan2.totals["units_total"],
                "units_reused": plan2.totals["units_reused"],
                "units_to_compute": plan2.totals["units_to_compute"],
                "reuse_ratio": round(
                    plan2.totals["units_reused"] / max(1, plan2.totals["units_total"]),
                    4,
                ),
                "elapsed_s": run2_sec,
            },
            "stage_metrics": metrics.get("stages", []),
        }
    finally:
        await close_mongo_connection()


def main() -> None:
    parser = argparse.ArgumentParser(description="Non-destructive Phase 2 real-library smoke & reuse test.")
    parser.add_argument("--pages-per-manga", type=int, default=3)
    args = parser.parse_args()

    report = asyncio.run(_run_smoke(max(1, args.pages_per_manga)))
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if report["run2_reuse"]["units_to_compute"] != 0:
        sys.exit(2)


if __name__ == "__main__":
    main()
