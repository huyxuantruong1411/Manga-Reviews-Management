"""Sequence context expansion policy (`none` | `window[W]` | `full_chapter`, 05 §7)."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from backend.services.semantic.store.artifact_store import get_collection


async def expand_sequence_context_pages(
    db: Any,
    selected_page_uids: list[str],
    *,
    policy: str = "window",
    window: int = 2,
    include_review: bool = False,
) -> list[dict[str, Any]]:
    """Expand sparse selected pages with eligible neighboring context pages per chapter."""
    if not selected_page_uids:
        return []

    chapters_col = get_collection(db, "chapters")
    curation_col = get_collection(db, "sf_page_curation")
    if chapters_col is None:
        return [{"page_uid": uid, "role": "selected"} for uid in selected_page_uids]

    selected_set = set(selected_page_uids)
    chap_docs = await chapters_col.find(
        {"pages.page_uid": {"$in": list(selected_set)}},
        {"_id": 1, "manga_id": 1, "pages": 1, "chapter_numeric": 1},
    ).to_list(length=5000)

    if policy == "none":
        out_none: list[dict[str, Any]] = []
        seen: set[str] = set()
        for ch in chap_docs:
            cid = str(ch["_id"])
            mid = str(ch.get("manga_id", ""))
            for idx, p in enumerate(ch.get("pages") or []):
                if not isinstance(p, dict):
                    continue
                uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}")
                if uid in selected_set and uid not in seen:
                    seen.add(uid)
                    out_none.append(
                        {
                            "page_uid": uid,
                            "chapter_id": cid,
                            "manga_id": mid,
                            "page_number": int(p.get("page_number", idx + 1) or (idx + 1)),
                            "role": "selected",
                        }
                    )
        return out_none

    # Gather all candidate page_uids across those chapters to check eligibility in batches
    all_chap_uids: list[str] = []
    for ch in chap_docs:
        cid = str(ch["_id"])
        for idx, p in enumerate(ch.get("pages") or []):
            if isinstance(p, dict):
                all_chap_uids.append(str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}"))

    eligible_set: set[str] = set(selected_set)
    if curation_col is not None and all_chap_uids:
        for i in range(0, len(all_chap_uids), 1000):
            batch = all_chap_uids[i : i + 1000]
            async for doc in curation_col.find(
                {"page_uid": {"$in": batch}}, {"page_uid": 1, "effective_status": 1, "is_stale": 1}
            ):
                eff = str(doc.get("effective_status", "PENDING"))
                if not doc.get("is_stale") and (eff == "ELIGIBLE" or (include_review and eff == "REVIEW")):
                    eligible_set.add(str(doc["page_uid"]))

    expanded: list[dict[str, Any]] = []
    seen_out: set[str] = set()
    w_steps = max(0, window)

    # Sort chapters deterministically
    chap_docs.sort(
        key=lambda c: (str(c.get("manga_id", "")), float(c.get("chapter_numeric", 0.0) or 0.0), str(c["_id"]))
    )
    for ch in chap_docs:
        cid = str(ch["_id"])
        mid = str(ch.get("manga_id", ""))
        ordered_pages = sorted(
            [p for p in (ch.get("pages") or []) if isinstance(p, dict)],
            key=lambda p: int(p.get("page_number", 0) or 0),
        )
        roles_by_uid: dict[str, str] = {}
        selected_indices = [
            idx
            for idx, p in enumerate(ordered_pages)
            if str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}") in selected_set
        ]
        for idx in selected_indices:
            uid = str(ordered_pages[idx].get("page_uid") or f"{cid}:{ordered_pages[idx].get('page_number', idx + 1)}")
            roles_by_uid[uid] = "selected"

        if policy in {"full_chapter", "chapter"}:
            for idx, p in enumerate(ordered_pages):
                uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}")
                if uid in eligible_set and uid not in roles_by_uid:
                    roles_by_uid[uid] = "context_only"
        else:
            # window: walk outward skipping ineligible pages until W eligible context neighbors found on each side
            for sel_idx in selected_indices:
                # Left
                needed = w_steps
                pos = sel_idx - 1
                while pos >= 0 and needed > 0:
                    p = ordered_pages[pos]
                    uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', pos + 1)}")
                    if uid in eligible_set:
                        if uid not in roles_by_uid:
                            roles_by_uid[uid] = "context_only"
                        needed -= 1
                    pos -= 1
                # Right
                needed = w_steps
                pos = sel_idx + 1
                while pos < len(ordered_pages) and needed > 0:
                    p = ordered_pages[pos]
                    uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', pos + 1)}")
                    if uid in eligible_set:
                        if uid not in roles_by_uid:
                            roles_by_uid[uid] = "context_only"
                        needed -= 1
                    pos += 1

        for idx, p in enumerate(ordered_pages):
            uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}")
            if uid in roles_by_uid and uid not in seen_out:
                seen_out.add(uid)
                expanded.append(
                    {
                        "page_uid": uid,
                        "chapter_id": cid,
                        "manga_id": mid,
                        "page_number": int(p.get("page_number", idx + 1) or (idx + 1)),
                        "role": roles_by_uid[uid],
                    }
                )

    return expanded


def summarize_context_counts(expanded: list[dict[str, Any]]) -> dict[str, Any]:
    by_chap: dict[str, dict[str, int]] = defaultdict(lambda: {"selected": 0, "context_only": 0})
    selected_cnt = 0
    ctx_cnt = 0
    for item in expanded:
        cid = str(item.get("chapter_id", ""))
        if item.get("role") == "context_only":
            ctx_cnt += 1
            by_chap[cid]["context_only"] += 1
        else:
            selected_cnt += 1
            by_chap[cid]["selected"] += 1
    return {
        "selected": selected_cnt,
        "context_only": ctx_cnt,
        "total_with_context": selected_cnt + ctx_cnt,
        "chapters": {k: v for k, v in by_chap.items() if v["context_only"] > 0},
    }
