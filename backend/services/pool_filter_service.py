"""Pool filter engine using timezone half-open UTC ranges and audit_logs activity history."""

from __future__ import annotations

import re
from datetime import datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from zoneinfo import ZoneInfo

from bson import ObjectId

from backend.database.connection import get_db
from backend.models.tierboard import (
    ActivityKind,
    PeriodSpec,
    PoolFilter,
    TierboardHydratedItem,
    TierboardPoolPreviewResponse,
)
from backend.services.manga_query import build_metadata_filter_clauses
from backend.services.minio_service import minio_service

ALL_ACTIVITY_KINDS: Tuple[ActivityKind, ...] = ("completed", "reading", "re_reading", "dropped", "on_hold")


def normalize_status_value(raw: Any) -> str:
    """Normalize read_status or audit log new_value (handles 'ReadStatus.COMPLETED')."""
    if raw is None:
        return ""
    s = str(raw).strip().lower()
    if s.startswith("readstatus."):
        s = s.split(".", 1)[1]
    elif "." in s:
        s = s.rsplit(".", 1)[1]
    return s


def to_utc_aware(dt: Any) -> Optional[datetime]:
    """Normalize naive or aware datetime to aware UTC."""
    if not isinstance(dt, datetime):
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def period_to_utc_range(period: PeriodSpec) -> Tuple[Optional[datetime], Optional[datetime]]:
    """Convert inclusive local dates into half-open UTC interval [start_utc, end_utc)."""
    tz = ZoneInfo(period.timezone)
    start_utc: Optional[datetime] = None
    end_utc: Optional[datetime] = None
    if period.date_from is not None:
        local_start = datetime.combine(period.date_from, time.min, tzinfo=tz)
        start_utc = local_start.astimezone(timezone.utc)
    if period.date_to is not None:
        local_end = datetime.combine(period.date_to + timedelta(days=1), time.min, tzinfo=tz)
        end_utc = local_end.astimezone(timezone.utc)
    return start_utc, end_utc


def compute_last_read_at(
    manga_doc: Dict[str, Any],
    audit_timestamps_by_manga: Dict[str, datetime],
    activities: Optional[List[ActivityKind]] = None,
) -> Optional[datetime]:
    """Compute latest known activity timestamp across mangas.{k}_at and update_status audit logs."""
    kinds = activities or list(ALL_ACTIVITY_KINDS)
    candidates: List[datetime] = []
    for k in kinds:
        dt = to_utc_aware(manga_doc.get(f"{k}_at"))
        if dt is not None:
            candidates.append(dt)
    log_dt = audit_timestamps_by_manga.get(str(manga_doc["_id"]))
    if log_dt is not None:
        candidates.append(log_dt)
    if not candidates:
        return None
    return max(candidates)


def hydrate_pool_item(
    manga_doc: Dict[str, Any],
    *,
    last_read_at: Optional[datetime] = None,
    selected_cover_art_id: Optional[str] = None,
    selected_minio_key: Optional[str] = None,
    note: Optional[str] = None,
) -> TierboardHydratedItem:
    cover_key = manga_doc.get("minio_cover_key")
    default_cover_url = minio_service.get_presigned_url(cover_key) if cover_key else manga_doc.get("cover_url")
    cover_url = minio_service.get_presigned_url(selected_minio_key) if selected_minio_key else default_cover_url
    return TierboardHydratedItem(
        manga_id=str(manga_doc["_id"]),
        selected_cover_art_id=selected_cover_art_id,
        selected_minio_key=selected_minio_key,
        note=note,
        title=manga_doc.get("title", ""),
        cover_url=cover_url,
        default_cover_url=default_cover_url,
        personal_rating=manga_doc.get("personal_rating"),
        read_status=normalize_status_value(manga_doc.get("read_status")) or "unread",
        year=str(manga_doc["year"]) if manga_doc.get("year") else None,
        status=manga_doc.get("status"),
        content_rating=manga_doc.get("content_rating"),
        tag_ids=[str(t) for t in (manga_doc.get("tag_ids") or [])],
        creator_role="both",
        is_newly_discovered=False,
        last_read_at=last_read_at,
    )


class PoolFilterService:
    async def _fetch_audit_activity_matches(
        self,
        db: Any,
        activities: List[ActivityKind],
        start_utc: Optional[datetime],
        end_utc: Optional[datetime],
    ) -> Tuple[Set[str], Dict[str, datetime]]:
        """Query audit_logs once for read_status transitions within [start_utc, end_utc)."""
        query: Dict[str, Any] = {
            "entity_type": "manga",
            "action": "update_status",
            "field": "read_status",
        }
        ts_clause: Dict[str, Any] = {}
        if start_utc is not None:
            ts_clause["$gte"] = start_utc
        if end_utc is not None:
            ts_clause["$lt"] = end_utc
        if ts_clause:
            query["timestamp"] = ts_clause

        act_set = set(activities)
        pattern = re.compile(
            r"(^|\.)(" + "|".join(re.escape(a) for a in activities) + r")$",
            re.IGNORECASE,
        )
        matched_ids: Set[str] = set()
        latest_ts: Dict[str, datetime] = {}

        async for log in db.audit_logs.find(query, {"entity_id": 1, "new_value": 1, "timestamp": 1}):
            raw_val = str(log.get("new_value") or "")
            if not pattern.search(raw_val.strip()):
                continue
            norm_val = normalize_status_value(raw_val)
            if norm_val not in act_set:
                continue
            eid = str(log.get("entity_id") or "")
            if not eid:
                continue
            matched_ids.add(eid)
            ts = to_utc_aware(log.get("timestamp"))
            if ts is not None:
                prev = latest_ts.get(eid)
                if prev is None or ts > prev:
                    latest_ts[eid] = ts

        return matched_ids, latest_ts

    async def fetch_latest_read_audit_map(
        self,
        db: Any,
        manga_ids: List[str],
    ) -> Dict[str, datetime]:
        """Batch fetch latest update_status audit log timestamp for a set of manga IDs."""
        if not manga_ids:
            return {}
        latest_map: Dict[str, datetime] = {}
        cursor = db.audit_logs.find(
            {
                "entity_type": "manga",
                "action": "update_status",
                "field": "read_status",
                "entity_id": {"$in": list(manga_ids)},
            },
            {"entity_id": 1, "timestamp": 1},
        )
        async for log in cursor:
            eid = str(log.get("entity_id") or "")
            ts = to_utc_aware(log.get("timestamp"))
            if not eid or ts is None:
                continue
            prev = latest_map.get(eid)
            if prev is None or ts > prev:
                latest_map[eid] = ts
        return latest_map

    async def _collect_list_member_ids(self, db: Any, list_ids: List[str]) -> Set[str]:
        if not list_ids:
            return set()
        query_ids = [ObjectId(lid) if ObjectId.is_valid(lid) else lid for lid in list_ids]
        member_ids: Set[str] = set()
        async for doc in db.manga_lists.find({"_id": {"$in": query_ids}}, {"items.manga_id": 1}):
            for entry in doc.get("items") or []:
                mid = str(entry.get("manga_id") or "")
                if mid:
                    member_ids.add(mid)
        return member_ids

    async def _count_undated_completed(self, db: Any) -> int:
        """Count non-deleted Completed mangas missing both completed_at and any completed audit log."""
        completed_log_ids, _ = await self._fetch_audit_activity_matches(db, ["completed"], None, None)
        count = 0
        async for doc in db.mangas.find(
            {"is_deleted": {"$ne": True}},
            {"_id": 1, "read_status": 1, "completed_at": 1},
        ):
            if normalize_status_value(doc.get("read_status")) != "completed":
                continue
            if to_utc_aware(doc.get("completed_at")) is not None:
                continue
            if str(doc["_id"]) in completed_log_ids:
                continue
            count += 1
        return count

    async def query_matching(self, pool_filter: PoolFilter) -> TierboardPoolPreviewResponse:
        db = get_db()
        start_utc, end_utc = period_to_utc_range(pool_filter.period)
        activities = list(pool_filter.activities)
        has_date_bound = start_utc is not None or end_utc is not None

        audit_matched_ids, audit_latest_ts = await self._fetch_audit_activity_matches(
            db, activities, start_utc, end_utc
        )

        clauses: List[Dict[str, Any]] = [{"is_deleted": {"$ne": True}}]
        clauses.extend(
            build_metadata_filter_clauses(
                tags=pool_filter.include_tags or None,
                exclude_tags=pool_filter.exclude_tags or None,
                tag_mode=pool_filter.include_tag_mode,
                content_ratings=pool_filter.content_ratings or None,
                demographics=pool_filter.demographics or None,
                statuses=pool_filter.publication_statuses or None,
                original_languages=pool_filter.original_languages or None,
                rating_min=pool_filter.rating_min,
                rating_max=pool_filter.rating_max,
                year_start=pool_filter.year_start,
                year_end=pool_filter.year_end,
            )
        )

        # Apply list include / exclude sets (exclude wins)
        include_list_members: Optional[Set[str]] = None
        if pool_filter.include_list_ids:
            include_list_members = await self._collect_list_member_ids(db, pool_filter.include_list_ids)
        exclude_list_members = await self._collect_list_member_ids(db, pool_filter.exclude_list_ids)

        query = clauses[0] if len(clauses) == 1 else {"$and": clauses}
        projection = {
            "_id": 1,
            "title": 1,
            "minio_cover_key": 1,
            "cover_url": 1,
            "personal_rating": 1,
            "read_status": 1,
            "year": 1,
            "status": 1,
            "content_rating": 1,
            "tag_ids": 1,
            "completed_at": 1,
            "reading_at": 1,
            "re_reading_at": 1,
            "dropped_at": 1,
            "on_hold_at": 1,
        }

        act_set = set(activities)
        matched_docs: List[Dict[str, Any]] = []
        async for doc in db.mangas.find(query, projection):
            mid = str(doc["_id"])
            if include_list_members is not None and mid not in include_list_members:
                continue
            if mid in exclude_list_members:
                continue

            matched_activity = mid in audit_matched_ids
            if not matched_activity:
                if has_date_bound:
                    for k in activities:
                        dt = to_utc_aware(doc.get(f"{k}_at"))
                        if dt is None:
                            continue
                        if start_utc is not None and dt < start_utc:
                            continue
                        if end_utc is not None and dt >= end_utc:
                            continue
                        matched_activity = True
                        break
                else:
                    if normalize_status_value(doc.get("read_status")) in act_set:
                        matched_activity = True
                    else:
                        for k in activities:
                            if to_utc_aware(doc.get(f"{k}_at")) is not None:
                                matched_activity = True
                                break

            if matched_activity:
                matched_docs.append(doc)

        # Fetch overall latest read timestamp for sorting in UI pool dock
        all_matched_ids = [str(d["_id"]) for d in matched_docs]
        full_latest_ts = await self.fetch_latest_read_audit_map(db, all_matched_ids)
        for k, v in audit_latest_ts.items():
            prev = full_latest_ts.get(k)
            if prev is None or v > prev:
                full_latest_ts[k] = v

        items: List[TierboardHydratedItem] = []
        for doc in matched_docs:
            last_read = compute_last_read_at(doc, full_latest_ts, activities)
            items.append(hydrate_pool_item(doc, last_read_at=last_read))

        items.sort(
            key=lambda it: (
                it.last_read_at or datetime.min.replace(tzinfo=timezone.utc),
                it.title.lower(),
            ),
            reverse=True,
        )

        undated_count = await self._count_undated_completed(db)
        return TierboardPoolPreviewResponse(
            total=len(items),
            items=items,
            undated_completed_count=undated_count,
        )


pool_filter_service = PoolFilterService()
