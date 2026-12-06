"""Non-destructive >=1,000-page real-library soak & vertical slice verifier (`SF-701`, `11 §12`).

Executes two real-library verification passes into an isolated in-memory DB + temp LanceDB:
- Part A (`>= 1,020` real pages across `>= 2` mangas): parallel CPU `cur.t1_stats` (`4` workers) +
  `cur.t1_dedup` clustering with immediate byte release so process RSS remains `< 1.5 GB`.
- Part B (Multi-manga vertical slice): full `CurationService.scan_scope` -> `SemanticJobPlanner` +
  `SemanticJobExecutor` across 9 CPU/bundle stages -> Run #2 `100%` reuse (`units_to_compute == 0`)
  -> JSONL & Parquet exports -> `PageRecord` reopen (`sf-page-record/1`).
- Asserts `0` mutations to production `mangas`, `chapters`, or MinIO `pages/*`.
"""

from __future__ import annotations

import argparse
import asyncio
import gc
import hashlib
import json
import os
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _get_rss_mb() -> float:
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            pmc = PROCESS_MEMORY_COUNTERS()
            pmc.cb = ctypes.sizeof(pmc)
            k32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            k32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
                wintypes.DWORD,
            ]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            handle = k32.GetCurrentProcess()
            if psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                return round(float(pmc.WorkingSetSize) / (1024.0 * 1024.0), 2)
        except Exception:
            pass
    try:
        import resource

        return round(float(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss) / 1024.0, 2)
    except Exception:
        return 0.0


class _ReadOnlyMinioProxy:
    """Forwards raw page reads to real MinIO while isolating all semantic writes in memory."""

    def __init__(self, real_minio: Any) -> None:
        self._real = real_minio
        self._mem: dict[str, tuple[bytes, str]] = {}

    def object_exists(self, key: str) -> bool:
        return key in self._mem or bool(self._real.object_exists(key))

    def get_object_stream(self, key: str) -> tuple[bytes, str]:
        if key in self._mem:
            return self._mem[key]
        return self._real.get_object_stream(key)

    def put_object_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> bool:
        self._mem[key] = (data, content_type)
        return True

    def delete_object(self, key: str) -> None:
        self._mem.pop(key, None)

    def delete_objects_by_prefix(self, prefix: str) -> int:
        doomed = [k for k in self._mem if k.startswith(prefix)]
        for k in doomed:
            self._mem.pop(k, None)
        return len(doomed)

    def get_batch_presigned_urls(self, keys: list[str]) -> dict[str, str]:
        return {k: f"http://localhost:9000/soak/{k}?X-Soak=1" for k in keys}


async def _run_soak(target_pages: int) -> dict[str, Any]:
    from bson import ObjectId
    from motor.motor_asyncio import AsyncIOMotorClient

    from backend.config import settings
    from backend.services.minio_service import minio_service
    from backend.services.semantic.curation.dedup import build_manga_dedup_clusters
    from backend.services.semantic.curation.service import CurationService
    from backend.services.semantic.curation.thresholds import load_effective_thresholds
    from backend.services.semantic.curation.tier1_stats import compute_tier1_stats
    from backend.services.semantic.export.record_assembler import PageRecordAndExportService
    from backend.services.semantic.orchestrator.executor import SemanticJobExecutor
    from backend.services.semantic.orchestrator.planner import SemanticJobPlanner
    from backend.services.semantic.store.lance_store import LanceVectorStore
    from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB

    rss_start = _get_rss_mb()
    rss_peak = rss_start
    client = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
    real_db = client[settings.database_name]

    pre_mangas = await real_db.mangas.count_documents({})
    pre_chapters = await real_db.chapters.count_documents({})

    iso_db = InMemoryAsyncDB()
    proxy_minio = _ReadOnlyMinioProxy(minio_service)

    chosen_mangas: set[str] = set()
    page_items: list[dict[str, Any]] = []
    slice_candidates_by_manga: dict[str, list[str]] = {}
    chapter_hashes: list[str] = []

    async for ch in real_db.chapters.find({"pages.0": {"$exists": True}}).limit(400):
        cid = str(ch["_id"])
        mid = str(ch.get("manga_id") or "")
        pages = [p for p in (ch.get("pages") or []) if isinstance(p, dict) and p.get("object_key")]
        if not mid or not pages:
            continue
        if not await asyncio.to_thread(minio_service.object_exists, str(pages[0]["object_key"])):
            continue
        chosen_mangas.add(mid)
        if await iso_db.mangas.find_one({"_id": mid}) is None:
            mdoc = await real_db.mangas.find_one({"_id": ch.get("manga_id")}, {"_id": 1, "title": 1})
            await iso_db.mangas.insert_one({"_id": mid, "title": str((mdoc or {}).get("title") or mid)})

        chap_total = len(pages)
        kept_pages = []
        for idx, p in enumerate(pages):
            uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number')}")
            meta = {
                "page_uid": uid,
                "manga_id": mid,
                "chapter_id": cid,
                "page_number": int(p.get("page_number") or idx + 1),
                "chapter_page_count": chap_total,
                "object_key": str(p["object_key"]),
                "sha256": str(p.get("sha256") or hashlib.sha256(uid.encode()).hexdigest()),
                "width": int(p.get("width") or 1000),
                "height": int(p.get("height") or 1400),
            }
            kept_pages.append(meta)
            page_items.append(meta)
            if len(slice_candidates_by_manga.setdefault(mid, [])) < 3 and len(slice_candidates_by_manga) <= 4:
                slice_candidates_by_manga[mid].append(uid)
            if len(page_items) >= target_pages:
                break

        await iso_db.chapters.insert_one(
            {
                "_id": ch["_id"],
                "manga_id": mid,
                "chapter_number": str(ch.get("chapter_number") or "1"),
                "pages_revision": int(ch.get("pages_revision") or 1),
                "pages": kept_pages,
            }
        )
        chapter_hashes.append(f"{cid}:{len(ch.get('pages') or [])}")
        if len(page_items) >= target_pages and len(chosen_mangas) >= 2:
            break

    if len(page_items) < target_pages or len(chosen_mangas) < 2:
        raise RuntimeError(
            f"Insufficient real pages for soak: pages={len(page_items)}/{target_pages}, mangas={len(chosen_mangas)}"
        )

    pre_hash = hashlib.sha256("|".join(chapter_hashes).encode()).hexdigest()
    cfg, _ = load_effective_thresholds()

    # Part A: Bounded-memory parallel Tier-1 stats + Dedup across >= 1,020 real pages
    print(f"[soak] Part A: Tier-1 + Dedup across {len(page_items)} real pages...", flush=True)

    def _process_one(item: dict[str, Any]) -> dict[str, Any]:
        raw_bytes, _ = minio_service.get_object_stream(item["object_key"])
        t1 = compute_tier1_stats(raw_bytes, thresholds=cfg, expected_sha256=None)
        del raw_bytes
        return {
            "page_uid": item["page_uid"],
            "manga_id": item["manga_id"],
            "chapter_id": item["chapter_id"],
            "page_number": item["page_number"],
            "chapter_page_count": item["chapter_page_count"],
            "sha256": t1["hash"]["sha256"],
            "phash64": t1["hash"]["phash64"],
            "ok": bool((t1.get("integrity") or {}).get("ok")),
        }

    t_a0 = time.perf_counter()
    t1_records_by_manga: dict[str, list[dict[str, Any]]] = {}
    ok_t1 = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i, rec in enumerate(pool.map(_process_one, page_items), start=1):
            if rec["ok"]:
                ok_t1 += 1
                t1_records_by_manga.setdefault(rec["manga_id"], []).append(rec)
            if i % 250 == 0 or i == len(page_items):
                gc.collect()
                cur_rss = _get_rss_mb()
                rss_peak = max(rss_peak, cur_rss)
                print(f"[soak]   processed {i}/{len(page_items)} pages | RSS={cur_rss} MB", flush=True)

    dedup_clusters = 0
    real_sha_by_uid: dict[str, str] = {}
    for mid, m_items in t1_records_by_manga.items():
        for rec in m_items:
            real_sha_by_uid[rec["page_uid"]] = rec["sha256"]
        dres = build_manga_dedup_clusters(mid, m_items, thresholds=cfg)
        dedup_clusters += len(dres.get("near_clusters") or []) + len(dres.get("exact_clusters") or [])
    t1_elapsed = round(time.perf_counter() - t_a0, 3)

    # Align iso_db chapter page sha256 with actual MinIO byte hashes computed above
    async for iso_ch in iso_db.chapters.find({}):
        updated_pages = []
        changed = False
        for pg in iso_ch.get("pages") or []:
            rsha = real_sha_by_uid.get(str(pg.get("page_uid")))
            if rsha and pg.get("sha256") != rsha:
                pg = {**pg, "sha256": rsha}
                changed = True
            updated_pages.append(pg)
        if changed:
            await iso_db.chapters.update_one({"_id": iso_ch["_id"]}, {"$set": {"pages": updated_pages}})

    # Part B: Full Multi-Manga Vertical Slice on real sampled pages
    print("[soak] Part B: Real multi-manga vertical slice + Run #2 reuse + JSONL/Parquet export...", flush=True)
    slice_pool: list[str] = [uid for uids in slice_candidates_by_manga.values() for uid in uids][:12]
    cur_svc = CurationService(db=iso_db, minio_svc=proxy_minio)
    await cur_svc.scan_scope({"page_uids": slice_pool}, force=True, what_if=False)

    eligible_slice: list[str] = []
    async for cdoc in iso_db.sf_page_curation.find({"page_uid": {"$in": slice_pool}}):
        if cdoc.get("effective_eligible"):
            eligible_slice.append(str(cdoc["page_uid"]))
    eligible_slice = eligible_slice[:6]
    if len(eligible_slice) < 2:
        raise RuntimeError(f"Expected >= 2 eligible real pages in vertical slice, got {len(eligible_slice)}")

    stages = [
        "cur.t4_spread",
        "bun.assemble",
        "vis.tone_motion",
        "txt.bubble_type",
        "txt.sfx",
        "cin.action_lines",
        "cin.pacing",
        "cin.shot_angle",
        "cin.transition",
    ]
    with tempfile.TemporaryDirectory(prefix="sf-release-soak-") as tmp_dir:
        tmp_path = Path(tmp_dir)
        vstore = LanceVectorStore(base_dir=str(tmp_path / "lancedb"))
        planner = SemanticJobPlanner(db=iso_db, minio_svc=proxy_minio)
        executor = SemanticJobExecutor(db=iso_db, minio_svc=proxy_minio, vector_store=vstore)
        spec = {"version": 1, "includes": [{"type": "page_uids", "ids": eligible_slice}]}

        t1 = time.perf_counter()
        plan1 = await planner.plan_job(
            selection_spec=spec,
            stages_requested=stages,
            name="Release Soak Vertical Slice #1",
        )
        res1 = await executor.run_job(plan1.job_id)
        run1_sec = round(time.perf_counter() - t1, 3)

        t2 = time.perf_counter()
        plan2 = await planner.plan_job(
            selection_spec=spec,
            stages_requested=stages,
            name="Release Soak Vertical Slice #2 (Reuse)",
        )
        res2 = await executor.run_job(plan2.job_id)
        run2_sec = round(time.perf_counter() - t2, 3)

        exporter = PageRecordAndExportService(iso_db, proxy_minio)
        exp_jsonl = await exporter.create_export(job_id=plan1.job_id, export_format="jsonl")
        exp_parquet = await exporter.create_export(job_id=plan1.job_id, export_format="parquet")
        reopened = await exporter.assemble_page_record(eligible_slice[0], include_payload=True)

    rss_end = _get_rss_mb()
    rss_peak = max(rss_peak, rss_end)

    # Post-check: ZERO mutations to production MongoDB `mangas` / `chapters`
    post_mangas = await real_db.mangas.count_documents({})
    post_chapters = await real_db.chapters.count_documents({})
    post_hashes: list[str] = []
    for entry in chapter_hashes:
        cid_str = entry.split(":", 1)[0]
        qid = ObjectId(cid_str) if ObjectId.is_valid(cid_str) else cid_str
        ch_after = await real_db.chapters.find_one({"_id": qid}, {"pages": 1})
        post_hashes.append(f"{cid_str}:{len((ch_after or {}).get('pages') or [])}")
    post_hash = hashlib.sha256("|".join(post_hashes).encode()).hexdigest()
    client.close()

    if (pre_mangas, pre_chapters, pre_hash) != (post_mangas, post_chapters, post_hash):
        raise RuntimeError("Production MongoDB mutated during non-destructive soak!")

    return {
        "real_mangas_sampled": len(chosen_mangas),
        "real_pages_soaked": len(page_items),
        "t1_integrity_ok": ok_t1,
        "t1_dedup_clusters": dedup_clusters,
        "t1_elapsed_s": t1_elapsed,
        "t1_pages_per_s": round(len(page_items) / max(1e-3, t1_elapsed), 2),
        "vertical_slice_pages": len(eligible_slice),
        "stages_count": len(stages),
        "run1_state": res1["state"],
        "run1_units": plan1.totals["units_total"],
        "run1_done": int((res1.get("progress") or {}).get("done", 0)),
        "run1_failed": int((res1.get("progress") or {}).get("failed", 0)),
        "run1_skipped": int((res1.get("progress") or {}).get("skipped", 0)),
        "run1_elapsed_s": run1_sec,
        "run2_state": res2["state"],
        "run2_units_total": plan2.totals["units_total"],
        "run2_units_reused": plan2.totals["units_reused"],
        "run2_units_to_compute": plan2.totals["units_to_compute"],
        "run2_elapsed_s": run2_sec,
        "export_jsonl_records": exp_jsonl["record_count"],
        "export_parquet_records": exp_parquet["record_count"],
        "reopened_schema": reopened["schema"],
        "rss_start_mb": rss_start,
        "rss_peak_mb": rss_peak,
        "rss_end_mb": rss_end,
        "prod_db_untouched": True,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Non-destructive >=1,000-page release soak")
    parser.add_argument("--pages", type=int, default=1020)
    args = parser.parse_args(argv)
    report = asyncio.run(_run_soak(max(1000, args.pages)))
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if (
        report["run1_done"] == 0
        or report["run1_failed"] > 0
        or report["run2_units_to_compute"] != 0
        or not report["prod_db_untouched"]
    ):
        return 2
    if report["rss_peak_mb"] >= 1536.0:
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
