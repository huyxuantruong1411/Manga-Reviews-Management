"""Semantic deletion cascade hooks (03 §8).

Preserves shared content-addressed features when duplicate pages still exist,
updates page set counts, marks affected sequence features stale, decrements
artifact references, and safely cancels/skips active job pages without crashing.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Iterable

from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger(__name__)


async def _recount_affected_sets(db: Any, affected_set_ids: set[str]) -> None:
    if not affected_set_ids:
        return
    sets_col = get_collection(db, "sf_page_sets")
    items_col = get_collection(db, "sf_page_set_items")
    curation_col = get_collection(db, "sf_page_curation")
    if sets_col is None or items_col is None:
        return

    now = datetime.now(timezone.utc)
    for set_id in affected_set_ids:
        items = await items_col.find({"set_id": set_id}).to_list(length=50000)
        total = len(items)
        eligible = 0
        review = 0
        blocked = 0
        if total > 0 and curation_col is not None:
            uids = [it["page_uid"] for it in items if "page_uid" in it]
            cur_docs = await curation_col.find({"page_uid": {"$in": uids}}).to_list(length=50000)
            by_uid = {d["page_uid"]: d for d in cur_docs}
            for uid in uids:
                eff = (by_uid.get(uid) or {}).get("effective_status", "PENDING")
                if eff == "ELIGIBLE":
                    eligible += 1
                elif eff == "REVIEW":
                    review += 1
                elif str(eff).startswith("EXCLUDED"):
                    blocked += 1
        await sets_col.update_one(
            {"set_id": set_id},
            {
                "$set": {
                    "counts": {
                        "total": total,
                        "eligible": eligible,
                        "review": review,
                        "blocked": blocked,
                    },
                    "updated_at": now,
                }
            },
        )


async def _orphan_unreferenced_features(db: Any, candidate_feature_ids: list[Any], now: datetime) -> None:
    if not candidate_feature_ids:
        return
    heads_col = get_collection(db, "sf_feature_heads")
    features_col = get_collection(db, "sf_features")
    artifacts_col = get_collection(db, "sf_artifacts")
    if features_col is None:
        return

    for fid in candidate_feature_ids:
        if heads_col is not None:
            still_referenced = await heads_col.find_one({"feature_id": fid})
            if still_referenced is not None:
                continue
        feat = await features_col.find_one({"_id": fid})
        if feat is None or feat.get("orphaned_at") is not None:
            continue
        await features_col.update_one({"_id": fid}, {"$set": {"orphaned_at": now}})
        if artifacts_col is not None:
            for aref in feat.get("artifact_refs") or []:
                key = aref.get("key")
                if key:
                    await artifacts_col.update_one(
                        {"key": key}, {"$pull": {"refs": {"type": "feature", "id": str(fid)}}}
                    )


async def cancel_semantic_jobs(db: Any, *, chapter_id: str | None = None, manga_id: str | None = None) -> None:
    """Request cancellation for running/queued semantic jobs overlapping a deleted chapter/manga."""
    jobs_col = get_collection(db, "sf_jobs")
    job_pages_col = get_collection(db, "sf_job_pages")
    if jobs_col is None or job_pages_col is None:
        return

    page_filter: dict[str, Any] = {}
    if chapter_id is not None:
        page_filter["chapter_id"] = chapter_id
    elif manga_id is not None:
        page_filter["manga_id"] = manga_id
    else:
        return

    affected_job_ids = await job_pages_col.distinct("job_id", page_filter)
    if not affected_job_ids:
        return

    now = datetime.now(timezone.utc)
    await job_pages_col.update_many(
        {**page_filter, "state": {"$in": ["pending", "queued", "running"]}},
        {"$set": {"state": "skipped", "skip_reason": "page_deleted", "updated_at": now}},
    )
    if chapter_id is not None and manga_id is None:
        # Mark active jobs touching this chapter with cancel_requested if all pages skipped or requested
        await jobs_col.update_many(
            {"job_id": {"$in": affected_job_ids}, "state": {"$in": ["queued", "planning", "running", "paused"]}},
            {"$set": {"updated_at": now}},
        )
    else:
        await jobs_col.update_many(
            {"job_id": {"$in": affected_job_ids}, "state": {"$in": ["queued", "planning", "running", "paused"]}},
            {"$set": {"cancel_requested": True, "updated_at": now}},
        )


async def delete_for_pages(db: Any, page_uids: Iterable[str]) -> dict[str, int]:
    """Cascade semantic records when specific `page_uid`s are removed."""
    uids = [u for u in page_uids if u]
    if not uids or db is None:
        return {"pages": 0}

    now = datetime.now(timezone.utc)
    curation_col = get_collection(db, "sf_page_curation")
    heads_col = get_collection(db, "sf_feature_heads")
    features_col = get_collection(db, "sf_features")
    bundles_col = get_collection(db, "sf_page_bundles")
    job_pages_col = get_collection(db, "sf_job_pages")
    set_items_col = get_collection(db, "sf_page_set_items")
    hitl_col = get_collection(db, "sf_hitl_items")

    candidate_fids: list[Any] = []
    if heads_col is not None:
        async for h in heads_col.find({"subject_type": "page", "subject_id": {"$in": uids}}):
            if "feature_id" in h:
                candidate_fids.append(h["feature_id"])
        await heads_col.delete_many({"subject_type": "page", "subject_id": {"$in": uids}})

    if curation_col is not None:
        await curation_col.delete_many({"page_uid": {"$in": uids}})

    if bundles_col is not None:
        await bundles_col.delete_many({"page_uid": {"$in": uids}})

    if hitl_col is not None:
        await hitl_col.delete_many({"page_uid": {"$in": uids}})

    for gcol_name in ("sf_graph_nodes", "sf_graph_edges"):
        gcol = get_collection(db, gcol_name)
        if gcol is not None:
            await gcol.delete_many({"page_uid": {"$in": uids}})

    if job_pages_col is not None:
        await job_pages_col.update_many(
            {"page_uid": {"$in": uids}, "state": {"$in": ["pending", "queued", "running"]}},
            {"$set": {"state": "skipped", "skip_reason": "page_deleted", "updated_at": now}},
        )

    if features_col is not None:
        await features_col.update_many(
            {"unit_type": "sequence", "sequence_pages": {"$in": uids}},
            {"$set": {"is_stale": True, "stale_reason": "page_deleted"}},
        )

    affected_sets: set[str] = set()
    if set_items_col is not None:
        async for item in set_items_col.find({"page_uid": {"$in": uids}}, {"set_id": 1}):
            if item.get("set_id"):
                affected_sets.add(item["set_id"])
        await set_items_col.delete_many({"page_uid": {"$in": uids}})
        await _recount_affected_sets(db, affected_sets)

    await _orphan_unreferenced_features(db, candidate_fids, now)
    return {"pages": len(uids)}


async def delete_for_chapter(db: Any, chapter_id: str) -> dict[str, int]:
    """Cascade semantic records for a deleted chapter."""
    if not chapter_id or db is None:
        return {"pages": 0}

    now = datetime.now(timezone.utc)
    curation_col = get_collection(db, "sf_page_curation")
    heads_col = get_collection(db, "sf_feature_heads")
    features_col = get_collection(db, "sf_features")
    job_pages_col = get_collection(db, "sf_job_pages")
    set_items_col = get_collection(db, "sf_page_set_items")
    chapters_col = get_collection(db, "chapters")

    uids: set[str] = set()
    if curation_col is not None:
        async for d in curation_col.find({"chapter_id": chapter_id}, {"page_uid": 1}):
            if d.get("page_uid"):
                uids.add(d["page_uid"])
    if job_pages_col is not None:
        async for d in job_pages_col.find({"chapter_id": chapter_id}, {"page_uid": 1}):
            if d.get("page_uid"):
                uids.add(d["page_uid"])
    if set_items_col is not None:
        async for d in set_items_col.find({"chapter_id": chapter_id}, {"page_uid": 1}):
            if d.get("page_uid"):
                uids.add(d["page_uid"])
    if chapters_col is not None:
        from bson import ObjectId

        q = {"_id": ObjectId(chapter_id)} if ObjectId.is_valid(chapter_id) else {"_id": chapter_id}
        chap = await chapters_col.find_one(q, {"pages": 1})
        if chap:
            for p in chap.get("pages") or []:
                if isinstance(p, dict) and p.get("page_uid"):
                    uids.add(p["page_uid"])

    await cancel_semantic_jobs(db, chapter_id=chapter_id)
    res = await delete_for_pages(db, list(uids))

    if features_col is not None:
        await features_col.update_many(
            {"unit_type": "sequence", "chapter_id": chapter_id},
            {"$set": {"is_stale": True, "stale_reason": "chapter_deleted", "orphaned_at": now}},
        )
    if heads_col is not None:
        # Remove sequence heads belonging to this chapter (`subject_id == chapter_id` or prefixed)
        async for h in heads_col.find({"subject_type": "sequence"}):
            sid = str(h.get("subject_id", ""))
            if sid == chapter_id or sid.startswith(f"{chapter_id}:"):
                await heads_col.delete_one({"_id": h["_id"]})

    # Clean up MNKG graph nodes/edges if present (Phase 5 collections)
    for gcol_name in ("sf_graph_nodes", "sf_graph_edges"):
        gcol = get_collection(db, gcol_name)
        if gcol is not None:
            await gcol.delete_many({"chapter_id": chapter_id})

    return res


async def delete_for_manga(db: Any, manga_id: str) -> dict[str, int]:
    """Cascade remaining semantic records for a deleted manga."""
    if not manga_id or db is None:
        return {"removed": 0}

    now = datetime.now(timezone.utc)
    await cancel_semantic_jobs(db, manga_id=manga_id)

    curation_col = get_collection(db, "sf_page_curation")
    heads_col = get_collection(db, "sf_feature_heads")
    features_col = get_collection(db, "sf_features")
    set_items_col = get_collection(db, "sf_page_set_items")

    uids: list[str] = []
    if curation_col is not None:
        async for d in curation_col.find({"manga_id": manga_id}, {"page_uid": 1}):
            if d.get("page_uid"):
                uids.append(d["page_uid"])
    if uids:
        await delete_for_pages(db, uids)

    if set_items_col is not None:
        affected_sets: set[str] = set()
        async for it in set_items_col.find({"manga_id": manga_id}, {"set_id": 1}):
            if it.get("set_id"):
                affected_sets.add(it["set_id"])
        await set_items_col.delete_many({"manga_id": manga_id})
        await _recount_affected_sets(db, affected_sets)

    if heads_col is not None:
        await heads_col.delete_many({"subject_type": "library", "subject_id": manga_id})

    if features_col is not None:
        await features_col.update_many(
            {"manga_id": manga_id, "orphaned_at": {"$exists": False}},
            {"$set": {"orphaned_at": now}},
        )

    for gcol_name in ("sf_graph_nodes", "sf_graph_edges"):
        gcol = get_collection(db, gcol_name)
        if gcol is not None:
            await gcol.delete_many({"manga_id": manga_id})

    return {"removed": len(uids)}
