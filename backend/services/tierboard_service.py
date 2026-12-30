"""Domain service for general Tierboards (/api/tierboards)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from bson import ObjectId

from backend.database.connection import get_db
from backend.models.tierboard import (
    MemberOrigin,
    PoolFilter,
    TierboardAnalyticsSummary,
    TierboardCloneRequest,
    TierboardCoverPreview,
    TierboardCreateRequest,
    TierboardDetailResponse,
    TierboardHydratedItem,
    TierboardHydratedRow,
    TierboardImportAlreadyItem,
    TierboardImportPreviewRequest,
    TierboardImportPreviewResponse,
    TierboardImportRequest,
    TierboardPoolPreviewResponse,
    TierboardSettings,
    TierboardSummaryItem,
    TierboardSyncPreviewRequest,
    TierboardSyncPreviewResponse,
    TierboardSyncRequest,
    TierboardUpdateRequest,
)
from backend.models.tierlist import TierItemEntry, TierRowModel
from backend.services.minio_service import minio_service
from backend.services.pool_filter_service import (
    compute_last_read_at,
    hydrate_pool_item,
    pool_filter_service,
)
from backend.services.tierlist_service import (
    TierlistAccessDeniedError,
    TierlistNotFoundError,
    tierlist_service,
)

MAX_TIERBOARD_MEMBERS = 2000


class TierboardNotFoundError(Exception):
    """Raised when a requested tierboard document does not exist."""


class TierboardRevisionConflictError(Exception):
    """Raised when expected_revision does not match current DB revision."""


class TierboardValidationError(Exception):
    """Raised when tierboard invariants or request constraints are violated."""


def _to_oid(board_id: str) -> ObjectId:
    if not ObjectId.is_valid(board_id):
        raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")
    return ObjectId(board_id)


def _to_manga_query_ids(manga_ids: List[str]) -> List[Any]:
    out: List[Any] = []
    for mid in manga_ids:
        s = str(mid).strip()
        if not s:
            continue
        out.append(ObjectId(s) if ObjectId.is_valid(s) else s)
    return out


class TierboardService:
    def _coll(self):
        return get_db().tierboards

    def _mangas_coll(self):
        return get_db().mangas

    async def _fetch_manga_map(self, manga_ids: List[str]) -> Dict[str, Dict[str, Any]]:
        if not manga_ids:
            return {}
        q_ids = _to_manga_query_ids(list(dict.fromkeys(manga_ids)))
        if not q_ids:
            return {}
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
        result: Dict[str, Dict[str, Any]] = {}
        async for doc in self._mangas_coll().find(
            {"_id": {"$in": q_ids}, "is_deleted": {"$ne": True}},
            projection,
        ):
            result[str(doc["_id"])] = doc
        return result

    async def _collect_list_member_ids(self, list_ids: List[str]) -> List[str]:
        if not list_ids:
            return []
        db = get_db()
        q_ids = [ObjectId(lid) if ObjectId.is_valid(lid) else lid for lid in list_ids]
        found: List[str] = []
        seen: Set[str] = set()
        async for doc in db.manga_lists.find({"_id": {"$in": q_ids}}, {"items.manga_id": 1}):
            for entry in doc.get("items") or []:
                mid = str(entry.get("manga_id") or "").strip()
                if mid and mid not in seen:
                    seen.add(mid)
                    found.append(mid)
        return found

    async def _hydrate_board(self, doc: Dict[str, Any]) -> TierboardDetailResponse:
        members = list(doc.get("members") or [])
        member_ids = [str(m.get("manga_id") or "") for m in members if m.get("manga_id")]
        excluded_ids = [str(x) for x in (doc.get("excluded_ids") or []) if x]
        excluded_set = set(excluded_ids)

        raw_tiers = list(doc.get("tiers") or [])
        all_ids_set: Set[str] = set(member_ids) | excluded_set
        for row in raw_tiers:
            for item in row.get("items") or []:
                mid = str(item.get("manga_id") or "")
                if mid:
                    all_ids_set.add(mid)

        all_ids = list(all_ids_set)
        manga_map = await self._fetch_manga_map(all_ids)
        audit_map = await pool_filter_service.fetch_latest_read_audit_map(get_db(), all_ids)

        def _make_item(
            mid: str,
            *,
            selected_cover_art_id: Optional[str] = None,
            selected_minio_key: Optional[str] = None,
            note: Optional[str] = None,
        ) -> Optional[TierboardHydratedItem]:
            mdoc = manga_map.get(mid)
            if not mdoc:
                return None
            last_read = compute_last_read_at(mdoc, audit_map)
            return hydrate_pool_item(
                mdoc,
                last_read_at=last_read,
                selected_cover_art_id=selected_cover_art_id,
                selected_minio_key=selected_minio_key,
                note=note,
            )

        ranked_ids: Set[str] = set()
        rated_scores: List[float] = []
        hydrated_rows: List[TierboardHydratedRow] = []

        for r_dict in raw_tiers:
            row_items: List[TierboardHydratedItem] = []
            for entry in r_dict.get("items") or []:
                mid = str(entry.get("manga_id") or "")
                if not mid:
                    continue
                h_item = _make_item(
                    mid,
                    selected_cover_art_id=entry.get("selected_cover_art_id"),
                    selected_minio_key=entry.get("selected_minio_key"),
                    note=entry.get("note"),
                )
                if h_item is None:
                    continue
                row_items.append(h_item)
                ranked_ids.add(mid)
                if h_item.personal_rating is not None:
                    rated_scores.append(float(h_item.personal_rating))
            hydrated_rows.append(
                TierboardHydratedRow(
                    row_id=r_dict.get("row_id", ""),
                    label=r_dict.get("label", ""),
                    color_key=r_dict.get("color_key", "crimson"),
                    description=r_dict.get("description"),
                    items=row_items,
                )
            )

        unranked_pool: List[TierboardHydratedItem] = []
        for mid in member_ids:
            if mid in ranked_ids or mid in excluded_set:
                continue
            h_item = _make_item(mid)
            if h_item is not None:
                unranked_pool.append(h_item)

        excluded_pool: List[TierboardHydratedItem] = []
        for mid in excluded_ids:
            if mid in ranked_ids:
                continue
            h_item = _make_item(mid)
            if h_item is not None:
                excluded_pool.append(h_item)

        unranked_pool.sort(
            key=lambda it: (
                it.last_read_at or datetime.min.replace(tzinfo=timezone.utc),
                it.title.lower(),
            ),
            reverse=True,
        )

        active_total = len(ranked_ids) + len(unranked_pool)
        completion_pct = round((len(ranked_ids) / active_total) * 100.0, 1) if active_total > 0 else 0.0
        avg_rating = round(sum(rated_scores) / len(rated_scores), 2) if rated_scores else None

        settings_raw = doc.get("settings") or {}
        settings = TierboardSettings(**settings_raw) if isinstance(settings_raw, dict) else settings_raw
        filter_raw = doc.get("filter")
        pool_filter = PoolFilter(**filter_raw) if isinstance(filter_raw, dict) else filter_raw

        return TierboardDetailResponse(
            _id=str(doc["_id"]),
            title=doc.get("title", ""),
            description=doc.get("description"),
            filter=pool_filter,
            revision=int(doc.get("revision", 1)),
            settings=settings,
            tiers=hydrated_rows,
            unranked_pool=unranked_pool,
            excluded_pool=excluded_pool,
            analytics=TierboardAnalyticsSummary(
                total_members=active_total,
                ranked_count=len(ranked_ids),
                unranked_count=len(unranked_pool),
                excluded_count=len(excluded_pool),
                completion_pct=completion_pct,
                overall_ranked_avg_rating=avg_rating,
            ),
            last_synced_at=doc.get("last_synced_at"),
            created_at=doc["created_at"],
            updated_at=doc["updated_at"],
        )

    async def preview_pool(self, pool_filter: PoolFilter) -> TierboardPoolPreviewResponse:
        return await pool_filter_service.query_matching(pool_filter)

    async def list_summaries(self) -> List[TierboardSummaryItem]:
        docs: List[Dict[str, Any]] = []
        preview_ids: List[str] = []
        async for doc in self._coll().find({}).sort("updated_at", -1):
            docs.append(doc)
            ranked_ordered: List[str] = []
            for row in doc.get("tiers") or []:
                for entry in row.get("items") or []:
                    mid = str(entry.get("manga_id") or "")
                    if mid and mid not in ranked_ordered:
                        ranked_ordered.append(mid)
            excluded_set = {str(x) for x in (doc.get("excluded_ids") or [])}
            member_ordered = [
                str(m.get("manga_id") or "")
                for m in (doc.get("members") or [])
                if m.get("manga_id") and str(m.get("manga_id")) not in excluded_set
            ]
            chosen: List[str] = []
            for mid in ranked_ordered + member_ordered:
                if mid not in chosen:
                    chosen.append(mid)
                if len(chosen) >= 4:
                    break
            doc["_preview_ids"] = chosen
            preview_ids.extend(chosen)

        manga_map = await self._fetch_manga_map(preview_ids)
        summaries: List[TierboardSummaryItem] = []
        for doc in docs:
            ranked_count = sum(len(row.get("items") or []) for row in (doc.get("tiers") or []))
            excluded_set = {str(x) for x in (doc.get("excluded_ids") or [])}
            active_members = [
                m
                for m in (doc.get("members") or [])
                if m.get("manga_id") and str(m.get("manga_id")) not in excluded_set
            ]
            previews: List[TierboardCoverPreview] = []
            for mid in doc.get("_preview_ids") or []:
                mdoc = manga_map.get(mid)
                if not mdoc:
                    continue
                cover_key = mdoc.get("minio_cover_key")
                cover_url = minio_service.get_presigned_url(cover_key) if cover_key else mdoc.get("cover_url")
                previews.append(
                    TierboardCoverPreview(
                        manga_id=mid,
                        title=mdoc.get("title", ""),
                        cover_url=cover_url,
                        default_cover_url=cover_url,
                        content_rating=mdoc.get("content_rating"),
                        tag_ids=[str(t) for t in (mdoc.get("tag_ids") or [])],
                    )
                )
            filter_raw = doc.get("filter")
            pool_filter = PoolFilter(**filter_raw) if isinstance(filter_raw, dict) else None
            summaries.append(
                TierboardSummaryItem(
                    _id=str(doc["_id"]),
                    title=doc.get("title", ""),
                    description=doc.get("description"),
                    has_filter=pool_filter is not None,
                    filter=pool_filter,
                    member_count=len(active_members),
                    ranked_count=ranked_count,
                    tier_count=len(doc.get("tiers") or []),
                    cover_previews=previews,
                    revision=int(doc.get("revision", 1)),
                    last_synced_at=doc.get("last_synced_at"),
                    created_at=doc["created_at"],
                    updated_at=doc["updated_at"],
                )
            )
        return summaries

    async def get_tierboard(self, board_id: str) -> TierboardDetailResponse:
        doc = await self._coll().find_one({"_id": _to_oid(board_id)})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")
        return await self._hydrate_board(doc)

    async def create_tierboard(self, payload: TierboardCreateRequest) -> TierboardDetailResponse:
        now = datetime.now(timezone.utc)
        member_entries: List[Dict[str, Any]] = []
        seen_ids: Set[str] = set()

        if payload.filter is not None:
            preview = await pool_filter_service.query_matching(payload.filter)
            for item in preview.items:
                if item.manga_id not in seen_ids:
                    seen_ids.add(item.manga_id)
                    member_entries.append({"manga_id": item.manga_id, "origin": "filter", "added_at": now})

        if payload.list_ids:
            list_member_ids = await self._collect_list_member_ids(payload.list_ids)
            valid_list_map = await self._fetch_manga_map(list_member_ids)
            for mid in list_member_ids:
                if mid in valid_list_map and mid not in seen_ids:
                    seen_ids.add(mid)
                    member_entries.append({"manga_id": mid, "origin": "list", "added_at": now})

        if len(member_entries) > MAX_TIERBOARD_MEMBERS:
            raise TierboardValidationError(f"Tierboard cannot exceed {MAX_TIERBOARD_MEMBERS} members")

        excluded_clean: List[str] = []
        for ex_id in dict.fromkeys(str(x).strip() for x in (payload.excluded_ids or []) if str(x).strip()):
            if ex_id in seen_ids:
                excluded_clean.append(ex_id)

        tiers = tierlist_service.build_preset_tiers(payload.preset)
        settings = payload.settings or TierboardSettings()

        new_doc: Dict[str, Any] = {
            "title": payload.title.strip(),
            "description": payload.description.strip() if payload.description else None,
            "filter": payload.filter.model_dump(mode="json") if payload.filter is not None else None,
            "members": member_entries,
            "excluded_ids": excluded_clean,
            "tiers": [row.model_dump() for row in tiers],
            "settings": settings.model_dump(),
            "revision": 1,
            "last_synced_at": now if payload.filter is not None else None,
            "created_at": now,
            "updated_at": now,
        }
        res = await self._coll().insert_one(new_doc)
        new_doc["_id"] = res.inserted_id
        return await self._hydrate_board(new_doc)

    async def _validate_tiers_and_exclusions(
        self,
        *,
        member_ids_set: Set[str],
        tiers: List[TierRowModel],
        excluded_ids: List[str],
    ) -> Tuple[List[Dict[str, Any]], List[str]]:
        seen_ranked: Set[str] = set()
        for row in tiers:
            for item in row.items:
                mid = str(item.manga_id)
                if mid not in member_ids_set:
                    raise TierboardValidationError(f"Manga '{mid}' is not a member of this tierboard")
                if mid in seen_ranked:
                    raise TierboardValidationError(f"Duplicate manga '{mid}' across tier rows")
                seen_ranked.add(mid)
                if item.selected_minio_key is not None:
                    try:
                        await tierlist_service.validate_and_resolve_cover_key(mid, item.selected_minio_key)
                    except TierlistNotFoundError as exc:
                        raise TierboardValidationError(str(exc)) from exc
                    except TierlistAccessDeniedError:
                        raise

        clean_excluded = list(dict.fromkeys(str(x).strip() for x in excluded_ids if str(x).strip()))
        for ex_id in clean_excluded:
            if ex_id not in member_ids_set:
                raise TierboardValidationError(f"Excluded manga '{ex_id}' is not a member of this tierboard")
            if ex_id in seen_ranked:
                raise TierboardValidationError(f"Manga '{ex_id}' cannot be both ranked and excluded")

        return [row.model_dump() for row in tiers], clean_excluded

    async def update_tierboard(self, board_id: str, payload: TierboardUpdateRequest) -> TierboardDetailResponse:
        oid = _to_oid(board_id)
        coll = self._coll()
        doc = await coll.find_one({"_id": oid})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

        member_ids_set = {str(m.get("manga_id") or "") for m in (doc.get("members") or []) if m.get("manga_id")}
        updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}

        if payload.title is not None:
            updates["title"] = payload.title.strip()
        if payload.description is not None:
            updates["description"] = payload.description.strip() or None
        if payload.settings is not None:
            updates["settings"] = payload.settings.model_dump()

        if payload.tiers is not None or payload.excluded_ids is not None:
            effective_tiers = (
                payload.tiers if payload.tiers is not None else [TierRowModel(**r) for r in (doc.get("tiers") or [])]
            )
            effective_excluded = (
                payload.excluded_ids if payload.excluded_ids is not None else list(doc.get("excluded_ids") or [])
            )
            validated_tiers, validated_excluded = await self._validate_tiers_and_exclusions(
                member_ids_set=member_ids_set,
                tiers=effective_tiers,
                excluded_ids=effective_excluded,
            )
            if payload.tiers is not None:
                updates["tiers"] = validated_tiers
            if payload.excluded_ids is not None:
                updates["excluded_ids"] = validated_excluded

        res = await coll.update_one(
            {"_id": oid, "revision": payload.expected_revision},
            {"$set": updates, "$inc": {"revision": 1}},
        )
        if getattr(res, "matched_count", 0) == 0:
            raise TierboardRevisionConflictError(f"Revision conflict updating tierboard '{board_id}'")

        updated = await coll.find_one({"_id": oid})
        return await self._hydrate_board(updated)  # type: ignore[arg-type]

    async def delete_tierboard(self, board_id: str) -> None:
        res = await self._coll().delete_one({"_id": _to_oid(board_id)})
        if getattr(res, "deleted_count", 0) == 0:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

    async def clone_tierboard(self, board_id: str, payload: TierboardCloneRequest) -> TierboardDetailResponse:
        doc = await self._coll().find_one({"_id": _to_oid(board_id)})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")
        now = datetime.now(timezone.utc)
        clone_title = (payload.new_title or "").strip() or f"{doc.get('title', '')} (Bản sao)"
        clone_doc: Dict[str, Any] = {
            "title": clone_title[:120],
            "description": doc.get("description"),
            "filter": doc.get("filter"),
            "members": [dict(m) for m in (doc.get("members") or [])],
            "excluded_ids": list(doc.get("excluded_ids") or []),
            "tiers": [dict(r, items=[dict(i) for i in (r.get("items") or [])]) for r in (doc.get("tiers") or [])],
            "settings": dict(doc.get("settings") or {}),
            "revision": 1,
            "last_synced_at": doc.get("last_synced_at"),
            "created_at": now,
            "updated_at": now,
        }
        res = await self._coll().insert_one(clone_doc)
        clone_doc["_id"] = res.inserted_id
        return await self._hydrate_board(clone_doc)

    async def auto_seed_tierboard(self, board_id: str) -> TierboardDetailResponse:
        """Distribute ONLY rated unranked pool items; keep already-ranked and excluded items untouched."""
        oid = _to_oid(board_id)
        coll = self._coll()
        doc = await coll.find_one({"_id": oid})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

        tiers = [TierRowModel(**r) for r in (doc.get("tiers") or [])]
        if not tiers:
            return await self._hydrate_board(doc)

        ranked_ids: Set[str] = {str(item.manga_id) for row in tiers for item in row.items}
        excluded_ids: Set[str] = {str(x) for x in (doc.get("excluded_ids") or [])}
        unranked_ids = [
            str(m.get("manga_id") or "")
            for m in (doc.get("members") or [])
            if m.get("manga_id")
            and str(m.get("manga_id")) not in ranked_ids
            and str(m.get("manga_id")) not in excluded_ids
        ]

        manga_map = await self._fetch_manga_map(unranked_ids)
        rated_unranked = [
            manga_map[mid]
            for mid in unranked_ids
            if mid in manga_map and manga_map[mid].get("personal_rating") is not None
        ]
        rated_unranked.sort(key=lambda m: float(m.get("personal_rating") or 0.0), reverse=True)

        num_tiers = len(tiers)
        for mdoc in rated_unranked:
            rating = float(mdoc["personal_rating"])
            if rating >= 9.0:
                idx = 0
            elif rating >= 8.0:
                idx = 1 if num_tiers > 1 else 0
            elif rating >= 7.0:
                idx = 2 if num_tiers > 2 else min(1, num_tiers - 1)
            elif rating >= 5.0:
                idx = 3 if num_tiers > 3 else min(2, num_tiers - 1)
            else:
                idx = num_tiers - 1
            tiers[idx].items.append(TierItemEntry(manga_id=str(mdoc["_id"])))

        current_rev = int(doc.get("revision", 1))
        await coll.update_one(
            {"_id": oid, "revision": current_rev},
            {
                "$set": {"tiers": [r.model_dump() for r in tiers], "updated_at": datetime.now(timezone.utc)},
                "$inc": {"revision": 1},
            },
        )
        updated = await coll.find_one({"_id": oid})
        return await self._hydrate_board(updated)  # type: ignore[arg-type]

    async def import_preview(
        self, board_id: str, payload: TierboardImportPreviewRequest
    ) -> TierboardImportPreviewResponse:
        doc = await self._coll().find_one({"_id": _to_oid(board_id)})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

        requested = list(dict.fromkeys(str(mid).strip() for mid in payload.manga_ids if str(mid).strip()))
        manga_map = await self._fetch_manga_map(requested)
        audit_map = await pool_filter_service.fetch_latest_read_audit_map(get_db(), list(manga_map.keys()))

        member_ids = {str(m.get("manga_id") or "") for m in (doc.get("members") or []) if m.get("manga_id")}
        excluded_ids = {str(x) for x in (doc.get("excluded_ids") or [])}
        row_lookup: Dict[str, Tuple[str, str]] = {}
        for row in doc.get("tiers") or []:
            rid = str(row.get("row_id") or "")
            rlabel = str(row.get("label") or "")
            for entry in row.get("items") or []:
                mid = str(entry.get("manga_id") or "")
                if mid:
                    row_lookup[mid] = (rid, rlabel)

        new_items: List[TierboardHydratedItem] = []
        already_items: List[TierboardImportAlreadyItem] = []
        excluded_items: List[TierboardHydratedItem] = []
        missing_ids: List[str] = []

        for mid in requested:
            mdoc = manga_map.get(mid)
            if not mdoc:
                missing_ids.append(mid)
                continue
            h_item = hydrate_pool_item(mdoc, last_read_at=compute_last_read_at(mdoc, audit_map))
            if mid in excluded_ids:
                excluded_items.append(h_item)
            elif mid in member_ids:
                row_info = row_lookup.get(mid)
                already_items.append(
                    TierboardImportAlreadyItem(
                        item=h_item,
                        row_id=row_info[0] if row_info else None,
                        row_label=row_info[1] if row_info else None,
                    )
                )
            else:
                new_items.append(h_item)

        return TierboardImportPreviewResponse(
            new=new_items,
            already=already_items,
            excluded=excluded_items,
            missing=missing_ids,
        )

    async def import_items(self, board_id: str, payload: TierboardImportRequest) -> TierboardDetailResponse:
        oid = _to_oid(board_id)
        coll = self._coll()
        doc = await coll.find_one({"_id": oid})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

        if int(doc.get("revision", 1)) != payload.expected_revision:
            raise TierboardRevisionConflictError(f"Revision conflict importing into tierboard '{board_id}'")

        now = datetime.now(timezone.utc)
        origin: MemberOrigin = payload.origin
        members = [dict(m) for m in (doc.get("members") or [])]
        member_ids = {str(m.get("manga_id") or "") for m in members if m.get("manga_id")}
        excluded_ids = [str(x) for x in (doc.get("excluded_ids") or [])]

        candidate_ids = list(dict.fromkeys([*payload.add_ids, *payload.restore_ids]))
        valid_map = await self._fetch_manga_map(candidate_ids)

        for mid in dict.fromkeys(str(x).strip() for x in payload.add_ids if str(x).strip()):
            if mid in valid_map and mid not in member_ids:
                members.append({"manga_id": mid, "origin": origin, "added_at": now})
                member_ids.add(mid)

        restore_set = {str(x).strip() for x in payload.restore_ids if str(x).strip()}
        if restore_set:
            excluded_ids = [x for x in excluded_ids if x not in restore_set]
            for mid in restore_set:
                if mid in valid_map and mid not in member_ids:
                    members.append({"manga_id": mid, "origin": origin, "added_at": now})
                    member_ids.add(mid)

        if len(members) > MAX_TIERBOARD_MEMBERS:
            raise TierboardValidationError(f"Tierboard cannot exceed {MAX_TIERBOARD_MEMBERS} members")

        res = await coll.update_one(
            {"_id": oid, "revision": payload.expected_revision},
            {
                "$set": {"members": members, "excluded_ids": excluded_ids, "updated_at": now},
                "$inc": {"revision": 1},
            },
        )
        if getattr(res, "matched_count", 0) == 0:
            raise TierboardRevisionConflictError(f"Revision conflict importing into tierboard '{board_id}'")

        updated = await coll.find_one({"_id": oid})
        return await self._hydrate_board(updated)  # type: ignore[arg-type]

    async def sync_preview(self, board_id: str, payload: TierboardSyncPreviewRequest) -> TierboardSyncPreviewResponse:
        doc = await self._coll().find_one({"_id": _to_oid(board_id)})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

        filter_raw = doc.get("filter")
        effective_filter = payload.filter or (PoolFilter(**filter_raw) if isinstance(filter_raw, dict) else None)
        if effective_filter is None:
            raise TierboardValidationError("Tierboard does not have a saved filter to sync")

        preview = await pool_filter_service.query_matching(effective_filter)
        matched_ids = {item.manga_id for item in preview.items}

        members = list(doc.get("members") or [])
        all_member_ids = {str(m.get("manga_id") or "") for m in members if m.get("manga_id")}
        excluded_set = {str(x) for x in (doc.get("excluded_ids") or [])}

        # Exclude ALL existing members (including excluded_ids) from to_add
        to_add = [item for item in preview.items if item.manga_id not in all_member_ids]

        # ONLY origin=="filter" members can appear in no_longer_matching
        stale_filter_ids = [
            str(m.get("manga_id") or "")
            for m in members
            if m.get("origin") == "filter"
            and m.get("manga_id")
            and str(m.get("manga_id")) not in excluded_set
            and str(m.get("manga_id")) not in matched_ids
        ]
        stale_map = await self._fetch_manga_map(stale_filter_ids)
        audit_map = await pool_filter_service.fetch_latest_read_audit_map(get_db(), stale_filter_ids)
        no_longer = [
            hydrate_pool_item(stale_map[mid], last_read_at=compute_last_read_at(stale_map[mid], audit_map))
            for mid in stale_filter_ids
            if mid in stale_map
        ]

        return TierboardSyncPreviewResponse(
            to_add=to_add,
            no_longer_matching=no_longer,
            undated_completed_count=preview.undated_completed_count,
        )

    async def sync_board(self, board_id: str, payload: TierboardSyncRequest) -> TierboardDetailResponse:
        oid = _to_oid(board_id)
        coll = self._coll()
        doc = await coll.find_one({"_id": oid})
        if not doc:
            raise TierboardNotFoundError(f"Tierboard '{board_id}' not found")

        filter_raw = doc.get("filter")
        effective_filter = payload.filter or (PoolFilter(**filter_raw) if isinstance(filter_raw, dict) else None)
        if effective_filter is None:
            raise TierboardValidationError("Tierboard does not have a saved filter to sync")

        if int(doc.get("revision", 1)) != payload.expected_revision:
            raise TierboardRevisionConflictError(f"Revision conflict syncing tierboard '{board_id}'")

        now = datetime.now(timezone.utc)
        members = [dict(m) for m in (doc.get("members") or [])]
        member_ids = {str(m.get("manga_id") or "") for m in members if m.get("manga_id")}
        excluded_ids = [str(x) for x in (doc.get("excluded_ids") or [])]
        excluded_set = set(excluded_ids)
        tiers = [dict(r, items=[dict(i) for i in (r.get("items") or [])]) for r in (doc.get("tiers") or [])]

        add_clean = list(dict.fromkeys(str(x).strip() for x in payload.add_ids if str(x).strip()))
        valid_add_map = await self._fetch_manga_map(add_clean)
        for mid in add_clean:
            if mid in valid_add_map and mid not in member_ids:
                members.append({"manga_id": mid, "origin": "filter", "added_at": now})
                member_ids.add(mid)

        exclude_set = {str(x).strip() for x in payload.exclude_ids if str(x).strip()}
        if exclude_set:
            for mid in exclude_set:
                if mid in member_ids and mid not in excluded_set:
                    excluded_ids.append(mid)
                    excluded_set.add(mid)
            for row in tiers:
                row["items"] = [i for i in row["items"] if str(i.get("manga_id") or "") not in exclude_set]

        remove_set = {str(x).strip() for x in payload.remove_ids if str(x).strip()}
        if remove_set:
            members = [m for m in members if str(m.get("manga_id") or "") not in remove_set]
            excluded_ids = [x for x in excluded_ids if x not in remove_set]
            for row in tiers:
                row["items"] = [i for i in row["items"] if str(i.get("manga_id") or "") not in remove_set]

        if len(members) > MAX_TIERBOARD_MEMBERS:
            raise TierboardValidationError(f"Tierboard cannot exceed {MAX_TIERBOARD_MEMBERS} members")

        updates: Dict[str, Any] = {
            "members": members,
            "excluded_ids": excluded_ids,
            "tiers": tiers,
            "filter": effective_filter.model_dump(mode="json"),
            "last_synced_at": now,
            "updated_at": now,
        }
        res = await coll.update_one(
            {"_id": oid, "revision": payload.expected_revision},
            {"$set": updates, "$inc": {"revision": 1}},
        )
        if getattr(res, "matched_count", 0) == 0:
            raise TierboardRevisionConflictError(f"Revision conflict syncing tierboard '{board_id}'")

        updated = await coll.find_one({"_id": oid})
        return await self._hydrate_board(updated)  # type: ignore[arg-type]


tierboard_service = TierboardService()
