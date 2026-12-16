"""Phase 4 verification tests for `P-03` (HITL overflow/bulk), `P-07` (POSIX scripts), and `P-11` (25k scale)."""

from __future__ import annotations

import asyncio
import shutil
import subprocess
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from bson import ObjectId

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.qa.hitl_service import HitlService
from backend.services.semantic.selection.resolver import SelectionResolver
from backend.services.semantic.store.artifact_store import ArtifactStore
from backend.services.semantic.store.feature_store import FeatureStore
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService

REPO_ROOT = Path(__file__).resolve().parents[4]


def test_p03_hitl_overflow_stale_count_and_bulk_resolve_drain() -> None:
    """P-03: 60 held items with hitl_max_open=50 overflow cleanly; bulk_resolve frees slots & drains overflow."""

    async def _run() -> None:
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        sem = SemanticSettings(hitl_max_open=50)
        fstore = FeatureStore(db=db, artifact_store=ArtifactStore(db=db, minio_svc=minio))
        hsvc = HitlService(db=db, feature_store=fstore, sem_settings=sem)

        now = datetime.now(timezone.utc)
        old_dt = now - timedelta(days=35)
        fids: list[ObjectId] = []
        for idx in range(60):
            fid = ObjectId()
            fids.append(fid)
            await db.sf_features.insert_one(
                {
                    "_id": fid,
                    "unit_type": "page",
                    "page_uid": f"m-hitl:c-1:{idx + 1}",
                    "subject_id": f"m-hitl:c-1:{idx + 1}",
                    "subject_digest": f"dig-{idx}",
                    "manga_id": "m-hitl",
                    "chapter_id": "c-1",
                    "stage_key": "vlm.page",
                    "publish_state": "held",
                    "idempotency_key": f"idem-{idx}",
                    "produced_at": old_dt if idx < 5 else now,
                    "created_at": old_dt if idx < 5 else now,
                    "quality": {"flags": ["QUOTE_MISMATCH"], "qa_gate_tier": "HELD"},
                    "payload": {"claims": [], "speaker_links": []},
                }
            )
            res = await hsvc.ensure_held_item(
                hold_feature_id=str(fid),
                stage_key="vlm.page",
                page_uid=f"m-hitl:c-1:{idx + 1}",
                manga_id="m-hitl",
                chapter_id="c-1",
                reasons=["QUOTE_MISMATCH"],
            )
            if idx < 50:
                assert res["enqueued"] is True
                assert res["queue_overflow"] is False
            else:
                assert res["enqueued"] is False
                assert res["queue_overflow"] is True

        await db.sf_hitl_items.update_many(
            {"page_uid": {"$in": [f"m-hitl:c-1:{i + 1}" for i in range(5)]}},
            {"$set": {"created_at": old_dt}},
        )

        listed = await hsvc.list_items(status="open", limit=50)
        assert listed["open_count"] == 50
        assert listed["queue_overflow"] is True
        assert listed["queue_overflow_count"] == 10
        assert listed["stale_held_count"] == 5
        assert listed["stale_threshold_days"] == 30

        bulk_res = await hsvc.bulk_resolve(reason="QUOTE_MISMATCH", decision="reject", note="Batch clean", limit=10)
        assert bulk_res["resolved_count"] == 10
        assert bulk_res["drained_overflow_count"] == 10
        assert bulk_res["open_count"] == 50
        assert bulk_res["queue_overflow_count"] == 0

        listed_after = await hsvc.list_items(status="open", limit=50)
        assert listed_after["queue_overflow_count"] == 0
        assert listed_after["open_count"] == 50

        # Resolving 1 more brings open_count to 49 < 50 so queue_overflow clears to False
        extra_res = await hsvc.bulk_resolve(reason="QUOTE_MISMATCH", decision="accept", note="Free below cap", limit=1)
        assert extra_res["resolved_count"] == 1
        assert extra_res["open_count"] == 49
        listed_below = await hsvc.list_items(status="open", limit=50)
        assert listed_below["queue_overflow"] is False
        assert listed_below["queue_overflow_count"] == 0

    asyncio.run(_run())


def test_p07_posix_launcher_scripts_valid_and_lf() -> None:
    """P-07: POSIX `scripts/start_app.sh` and `scripts/stop_app.sh` exist, use LF EOL, and pass syntax checks."""
    start_sh = REPO_ROOT / "scripts" / "start_app.sh"
    stop_sh = REPO_ROOT / "scripts" / "stop_app.sh"
    assert start_sh.is_file()
    assert stop_sh.is_file()

    start_bytes = start_sh.read_bytes()
    stop_bytes = stop_sh.read_bytes()
    assert b"\r\n" not in start_bytes, "start_app.sh must use LF line endings"
    assert b"\r\n" not in stop_bytes, "stop_app.sh must use LF line endings"

    start_txt = start_bytes.decode("utf-8")
    stop_txt = stop_bytes.decode("utf-8")
    assert "backend.tasks.semantic_worker.WorkerSettings" in start_txt
    assert "--auto-start-worker" in start_txt
    assert 'PID_FILE="$LOCAL_DIR/app-pids.json"' in start_txt
    assert "app-pids.json" in stop_txt

    bash_exe = shutil.which("bash")
    if bash_exe and "WindowsApps" not in bash_exe:
        for rel_script in ("scripts/start_app.sh", "scripts/stop_app.sh"):
            proc = subprocess.run(
                [bash_exe, "-n", rel_script], cwd=REPO_ROOT, capture_output=True, text=True, check=False
            )
            assert proc.returncode == 0, f"bash -n failed for {rel_script}: {proc.stderr}"


def test_p11_selection_preview_25k_pages_and_feature_versions() -> None:
    """P-11: SelectionResolver handles 25,000 pages within budget and FeatureStore bounds published history to keep_n=3."""

    async def _run() -> None:
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()

        manga_docs = []
        chapter_docs = []
        curation_docs = []
        for m_idx in range(50):
            mid = f"m-scale-{m_idx}"
            manga_docs.append({"_id": mid, "title": f"Scale {m_idx}", "original_language": "ja"})
            for c_idx in range(10):
                cid = f"c-scale-{m_idx}-{c_idx}"
                pages = []
                for p_idx in range(1, 51):
                    puid = f"{mid}:{cid}:{p_idx}"
                    pages.append(
                        {
                            "page_uid": puid,
                            "page_number": p_idx,
                            "object_key": f"pages/{mid}/{cid}/{p_idx:03d}.png",
                            "sha256": f"{m_idx:02x}{c_idx:02x}{p_idx:02x}".ljust(64, "0"),
                            "width": 800,
                            "height": 1200,
                        }
                    )
                    curation_docs.append(
                        {
                            "page_uid": puid,
                            "manga_id": mid,
                            "chapter_id": cid,
                            "status": "ELIGIBLE",
                            "effective_status": "ELIGIBLE",
                            "effective_eligible": True,
                            "flags": [],
                            "is_stale": False,
                        }
                    )
                chapter_docs.append(
                    {
                        "_id": cid,
                        "manga_id": mid,
                        "chapter_number": str(c_idx + 1),
                        "chapter_numeric": float(c_idx + 1),
                        "language": "ja",
                        "pages_revision": 1,
                        "pages": pages,
                    }
                )

        await db.mangas.insert_many(manga_docs)
        await db.chapters.insert_many(chapter_docs)
        await db.sf_page_curation.insert_many(curation_docs)

        sem = SemanticSettings(max_pages_per_job=50000)
        resolver = SelectionResolver(db=db, sem_settings=sem)
        spec = {
            "version": 1,
            "includes": [
                {
                    "type": "manga",
                    "manga_ids": [f"m-scale-{i}" for i in range(50)],
                    "chapters": {"mode": "all"},
                    "pages": {"mode": "all"},
                }
            ],
        }
        t0 = time.perf_counter()
        res = await resolver.preview(spec, use_cache=False)
        elapsed_s = time.perf_counter() - t0
        assert res["totals"]["selectable"] == 25000
        assert elapsed_s < 25.0, f"25k-page preview unexpectedly slow in InMemoryAsyncDB: {elapsed_s:.3f}s"

        # Verify FeatureStore keeps <= 3 historical versions per (subject_digest, stage_key)
        fstore = FeatureStore(db=db, artifact_store=ArtifactStore(db=db, minio_svc=minio))
        now = datetime.now(timezone.utc)
        for p_idx in range(200):
            sdigest = f"subj-scale-{p_idx}"
            puid = f"m-scale-0:c-scale-0-0:{(p_idx % 50) + 1}"
            last_id = None
            for v_idx in range(5):
                fid = ObjectId()
                last_id = fid
                is_latest = v_idx == 4
                await db.sf_features.insert_one(
                    {
                        "_id": fid,
                        "unit_type": "page",
                        "subject_id": puid,
                        "subject_digest": sdigest,
                        "page_uid": puid,
                        "stage_key": "vis.siglip2",
                        "publish_state": "published" if is_latest else "superseded",
                        "produced_at": now - timedelta(minutes=(10 - v_idx)),
                        "payload": {"v": v_idx},
                    }
                )
            await db.sf_feature_heads.insert_one(
                {
                    "subject_type": "page",
                    "subject_id": puid,
                    "subject_digest": sdigest,
                    "stage_key": "vis.siglip2",
                    "feature_id": last_id,
                    "updated_at": now,
                }
            )

        gc_res = await fstore.gc_staged_and_versions(staged_ttl_min=60, keep_n=3, dry_run=False)
        assert gc_res["versions_pruned"] >= 200
        remaining_sample = await db.sf_features.count_documents(
            {"subject_digest": "subj-scale-0", "stage_key": "vis.siglip2"}
        )
        assert remaining_sample <= 3  # 1 active head + keep_n-1=2 superseded = <=3 total versions

    asyncio.run(_run())
