"""Authoritative page eligibility partitioning & job admission invariant (05 §4, 04 §1)."""

from __future__ import annotations

from typing import Any

from backend.services.semantic.store.artifact_store import get_collection


class EligibilityError(Exception):
    def __init__(self, code: str, message: str, *, status_code: int = 412, data: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.data = data or {}


def partition_page_eligibility(
    page_uids: list[str],
    cur_map: dict[str, dict[str, Any]],
    *,
    mode: str = "eligible_only",
    honor_overrides: bool = True,
    known_uids: set[str] | None = None,
) -> dict[str, Any]:
    """Partition `page_uids` into `selectable`, `review`, `blocked`, `not_curated`, `missing`."""
    selectable: list[str] = []
    review: list[str] = []
    blocked: list[dict[str, Any]] = []
    not_curated: list[str] = []
    missing: list[str] = []
    by_reason: dict[str, int] = {}

    for uid in page_uids:
        if known_uids is not None and uid not in known_uids:
            missing.append(uid)
            by_reason["MISSING_PAGE"] = by_reason.get("MISSING_PAGE", 0) + 1
            continue

        doc = cur_map.get(uid)
        if not doc or doc.get("status", "PENDING") == "PENDING" or doc.get("is_stale"):
            not_curated.append(uid)
            reason_code = "STALE_CURATION" if (doc and doc.get("is_stale")) else "PENDING"
            by_reason[reason_code] = by_reason.get(reason_code, 0) + 1
            continue

        eff_status = str(doc.get("effective_status", doc.get("status"))) if honor_overrides else str(doc.get("status"))

        if eff_status == "ELIGIBLE":
            selectable.append(uid)
        elif eff_status == "REVIEW":
            if mode == "include_review":
                selectable.append(uid)
            else:
                review.append(uid)
                by_reason["REVIEW"] = by_reason.get("REVIEW", 0) + 1
        else:
            # EXCLUDED_* (including EXCLUDED_MANUAL, EXCLUDED_CORRUPT, etc.) NEVER enter selectable!
            blocked.append(
                {
                    "page_uid": uid,
                    "reason_code": eff_status,
                    "reasons": doc.get("reasons") or [],
                }
            )
            by_reason[eff_status] = by_reason.get(eff_status, 0) + 1

    return {
        "selectable": selectable,
        "review": review,
        "blocked": blocked,
        "not_curated": not_curated,
        "missing": missing,
        "by_reason": by_reason,
    }


async def assert_job_pages_eligible(
    db: Any,
    page_uids: list[str],
    *,
    include_review: bool = False,
    honor_overrides: bool = True,
) -> list[str]:
    """Re-verify fresh `sf_page_curation` records before creating or running any job."""
    if not page_uids:
        return []
    curation_col = get_collection(db, "sf_page_curation")
    cur_map: dict[str, dict[str, Any]] = {}
    if curation_col is not None:
        for i in range(0, len(page_uids), 1000):
            batch = page_uids[i : i + 1000]
            async for doc in curation_col.find({"page_uid": {"$in": batch}}):
                cur_map[str(doc["page_uid"])] = doc

    mode = "include_review" if include_review else "eligible_only"
    part = partition_page_eligibility(page_uids, cur_map, mode=mode, honor_overrides=honor_overrides)
    if part["not_curated"]:
        raise EligibilityError(
            "NOT_CURATED",
            f"Có {len(part['not_curated'])} trang chưa chạy curation hoặc bị cũ (stale).",
            status_code=412,
            data={"not_curated_count": len(part["not_curated"]), "sample": part["not_curated"][:10]},
        )
    if part["blocked"] or part["review"]:
        raise EligibilityError(
            "INELIGIBLE_PAGES",
            f"Có {len(part['blocked']) + len(part['review'])} trang không đủ điều kiện vào job.",
            status_code=412,
            data={
                "blocked_count": len(part["blocked"]),
                "review_count": len(part["review"]),
                "by_reason": part["by_reason"],
            },
        )
    return part["selectable"]
