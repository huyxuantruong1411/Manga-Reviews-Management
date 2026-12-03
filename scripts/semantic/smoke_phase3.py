"""Non-destructive real-library Phase 3 smoke test & 100% reuse verifier (`SF-308`).

Runs across 2 real mangas (4 eligible pages):
  - `ctx.tags` (REAL `wd_swinv2_v3` ONNX via `services/semantic-runtime`)
  - `vis.tone_motion` (64-d vectors written to LanceDB)
  - `txt.affect` (CPU rules)
  - `SemanticSearchService` queries (`vector_similar`, `tags`)
  - Second identical job plan verifying 100% reuse (`units_to_compute == 0`)
"""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import time
from pathlib import Path
from uuid import uuid4

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


async def main_async() -> int:
    from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config import SemanticSettings
    from backend.services.semantic.curation.service import CurationService
    from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
    from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
    from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
    from backend.services.semantic.search.search_service import SemanticSearchService
    from backend.services.semantic.stages import ensure_builtin_stages_registered
    from backend.services.semantic.store.lance_store import LanceVectorStore

    ensure_builtin_stages_registered()
    verified = inspect_local_verified_manifests()
    if "wd_swinv2_v3" not in verified:
        print("FAIL: wd_swinv2_v3 not verified locally", file=sys.stderr)
        return 2

    await connect_to_mongo()
    try:
        db = get_db()
        from backend.config import settings

        await db.sf_model_registry.update_one(
            {"model_key": "wd_swinv2_v3"},
            {
                "$set": {
                    "status": "verified",
                    "revision": verified["wd_swinv2_v3"]["revision"],
                    "weights_sha256": verified["wd_swinv2_v3"]["weights_sha256"],
                }
            },
            upsert=True,
        )

        # Pick 2 distinct mangas x 2 pages verified to exist in MinIO
        chosen_uids: list[str] = []
        seen_mangas: set[str] = set()
        async for ch in db.chapters.find({"pages.0": {"$exists": True}}).limit(60):
            mid = str(ch.get("manga_id", ""))
            if not mid or mid in seen_mangas:
                continue
            cid = str(ch["_id"])
            uids_m: list[str] = []
            for p in ch.get("pages") or []:
                if not isinstance(p, dict) or not p.get("object_key"):
                    continue
                if not minio_service.object_exists(str(p["object_key"])):
                    continue
                uids_m.append(str(p.get("page_uid") or f"{cid}:{p.get('page_number')}"))
                if len(uids_m) >= 2:
                    break
            if uids_m:
                seen_mangas.add(mid)
                chosen_uids.extend(uids_m)
            if len(seen_mangas) >= 2:
                break

        if not chosen_uids:
            print("FAIL: no accessible pages found in MongoDB/MinIO", file=sys.stderr)
            return 2

        sem = SemanticSettings.from_app_settings(settings).model_copy(update={"enabled": True, "profile": "gpu6"})

        cur_svc = CurationService(db=db, minio_svc=minio_service)
        await cur_svc.scan_scope({"page_uids": chosen_uids}, force=False, what_if=False)

        eligible_uids: list[str] = []
        async for cdoc in db.sf_page_curation.find({"page_uid": {"$in": chosen_uids}}):
            if cdoc.get("effective_eligible"):
                eligible_uids.append(str(cdoc["page_uid"]))
        if not eligible_uids:
            print("FAIL: no eligible pages among sampled pages", file=sys.stderr)
            return 2

        stages = ["vis.tone_motion", "ctx.tags", "txt.affect", "chr.pose", "chr.emotion_manpu"]
        spec = {"version": 1, "includes": [{"type": "page_uids", "ids": eligible_uids}], "excludes": []}

        with tempfile.TemporaryDirectory(prefix="sf_smoke3_lance_") as ldir:
            lance = LanceVectorStore(base_dir=ldir)
            planner = SemanticJobPlanner(db=db, minio_svc=minio_service, sem_settings=sem)
            t0 = time.perf_counter()
            plan1 = await planner.plan_job(
                selection_spec=spec,
                stages_requested=stages,
                options={"force": True},
                name=f"smoke-phase3-{uuid4().hex[:6]}",
                dry_run=False,
            )
            if not plan1.ok:
                print(f"FAIL plan1: {plan1.precondition_errors}", file=sys.stderr)
                return 3

            executor = SemanticJobExecutor(
                db=db,
                minio_svc=minio_service,
                sem_settings=sem,
                vector_store=lance,
            )
            res1 = await executor.run_job(plan1.job_id)
            elapsed1 = time.perf_counter() - t0

            # Measure ctx.tags latency from sf_stage_runs
            tag_runs = await db.sf_stage_runs.find(
                {"job_id": plan1.job_id, "stage_key": "ctx.tags", "status": "SUCCEEDED"}
            ).to_list(length=50)
            tag_latencies = [float((r.get("timings") or {}).get("total_ms", 0.0)) for r in tag_runs]

            t1 = time.perf_counter()
            plan2 = await planner.plan_job(
                selection_spec=spec,
                stages_requested=stages,
                name=f"smoke-phase3-reuse-{uuid4().hex[:6]}",
                dry_run=False,
            )
            _ = await executor.run_job(plan2.job_id)
            elapsed2 = time.perf_counter() - t1

            search_svc = SemanticSearchService(db=db, minio_svc=minio_service, vector_store=lance)
            vec_res = await search_svc.search(mode="vector_similar", page_uid=eligible_uids[0], k=3)
            tag_res = await search_svc.search(mode="tags", tags=["monochrome"], k=3)

            summary = {
                "mangas": sorted(seen_mangas),
                "eligible_pages": len(eligible_uids),
                "run1_job_id": plan1.job_id,
                "run1_state": res1.get("state"),
                "run1_elapsed_s": round(elapsed1, 3),
                "run1_stages_planned": [s.key for s in plan1.stages_planned],
                "ctx_tags_ms_per_page": sorted(round(x, 2) for x in tag_latencies),
                "run2_job_id": plan2.job_id,
                "run2_units_total": plan2.totals.get("units_total"),
                "run2_units_reused": plan2.totals.get("units_reused"),
                "run2_units_to_compute": plan2.totals.get("units_to_compute"),
                "run2_elapsed_s": round(elapsed2, 4),
                "search_vector_similar_hits": vec_res["total"],
                "search_vector_table": vec_res["vector_table"],
                "search_tags_monochrome_hits": tag_res["total"],
            }
            print(json.dumps(summary, indent=2))

            if int(plan2.totals.get("units_to_compute", -1)) != 0:
                print("FAIL: Run #2 was not 100% reused!", file=sys.stderr)
                return 4
            if vec_res["total"] < 1:
                print("FAIL: expected >=1 vector_similar hit", file=sys.stderr)
                return 5
        return 0
    finally:
        await close_mongo_connection()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main_async()))
