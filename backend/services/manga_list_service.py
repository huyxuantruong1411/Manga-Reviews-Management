"""Domain service for static Manga Lists, read-only import resolver, and safe JSON/CSV export."""

from __future__ import annotations

import csv
import io
import json
import re
import unicodedata
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from bson import ObjectId

from backend.database.connection import get_db
from backend.models.manga_list import (
    MAX_LIST_ITEMS,
    MAX_RESOLVE_BYTES,
    MAX_RESOLVE_LINES,
    LibraryQueryParams,
    ListItemSource,
    MangaListAddFromFilterRequest,
    MangaListAddItemsResponse,
    MangaListCloneRequest,
    MangaListCoverPreview,
    MangaListCreateRequest,
    MangaListDetail,
    MangaListHydratedItem,
    MangaListRemoveItemsResponse,
    MangaListResolveRequest,
    MangaListResolveResponse,
    MangaListSummary,
    MangaListUpdateRequest,
    ResolveAmbiguousEntry,
    ResolveCandidate,
)
from backend.services.manga_query import build_library_manga_query
from backend.services.minio_service import minio_service
from backend.services.pool_filter_service import pool_filter_service
from backend.services.search_ranking_service import calculate_relevance_score

UUID_RE = re.compile(
    r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})",
)
APP_MANGA_URL_RE = re.compile(r"/manga/([0-9a-fA-F]{24})(?:[/?#]|$)")
OBJECT_ID_RE = re.compile(r"^[0-9a-fA-F]{24}$")


class MangaListNotFoundError(Exception):
    """Raised when a manga list document does not exist."""


class MangaListRevisionConflictError(Exception):
    """Raised when expected_revision does not match current revision."""


class MangaListValidationError(Exception):
    """Raised when business constraints (e.g. max 5000 items or 2 MB resolve) are violated."""


def normalize_text(value: str) -> str:
    """NFC normalize, casefold, and collapse whitespace."""
    normalized = unicodedata.normalize("NFC", value or "").casefold()
    return " ".join(normalized.split())


def sanitize_csv_cell(value: Any) -> str:
    """Neutralize spreadsheet formula injection (=, +, -, @)."""
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@"):
        return f"'{text}"
    return text


def _build_presigned_cover(manga_doc: Dict[str, Any]) -> Optional[str]:
    key = manga_doc.get("minio_cover_key")
    if key:
        return minio_service.get_presigned_url(key)
    return manga_doc.get("cover_url")


def _to_candidate(manga_doc: Dict[str, Any]) -> ResolveCandidate:
    cover = _build_presigned_cover(manga_doc)
    return ResolveCandidate(
        manga_id=str(manga_doc["_id"]),
        mangadex_id=manga_doc.get("mangadex_id"),
        title=manga_doc.get("title", ""),
        cover_url=cover,
        default_cover_url=cover,
        content_rating=manga_doc.get("content_rating"),
        tag_ids=[str(t) for t in (manga_doc.get("tag_ids") or [])],
        year=str(manga_doc["year"]) if manga_doc.get("year") else None,
        personal_rating=manga_doc.get("personal_rating"),
    )


def _to_object_id(raw_id: str) -> Any:
    return ObjectId(raw_id) if ObjectId.is_valid(raw_id) else raw_id


class MangaListService:
    def _coll(self):
        return get_db().manga_lists

    async def _hydrate_mangas_map(self, manga_ids: List[str]) -> Dict[str, Dict[str, Any]]:
        if not manga_ids:
            return {}
        unique_ids = list(dict.fromkeys(manga_ids))
        query_ids = [_to_object_id(mid) for mid in unique_ids]
        projection = {
            "_id": 1,
            "mangadex_id": 1,
            "title": 1,
            "minio_cover_key": 1,
            "cover_url": 1,
            "personal_rating": 1,
            "read_status": 1,
            "year": 1,
            "status": 1,
            "content_rating": 1,
            "tag_ids": 1,
        }
        result: Dict[str, Dict[str, Any]] = {}
        async for doc in get_db().mangas.find(
            {"_id": {"$in": query_ids}, "is_deleted": {"$ne": True}},
            projection,
        ):
            result[str(doc["_id"])] = doc
        return result

    def _hydrate_detail(
        self,
        doc: Dict[str, Any],
        manga_map: Dict[str, Dict[str, Any]],
    ) -> MangaListDetail:
        items: List[MangaListHydratedItem] = []
        for entry in doc.get("items") or []:
            mid = str(entry.get("manga_id") or "")
            manga = manga_map.get(mid)
            if not manga:
                continue
            cover = _build_presigned_cover(manga)
            items.append(
                MangaListHydratedItem(
                    manga_id=mid,
                    mangadex_id=manga.get("mangadex_id"),
                    title=manga.get("title", ""),
                    cover_url=cover,
                    default_cover_url=cover,
                    personal_rating=manga.get("personal_rating"),
                    read_status=str(manga.get("read_status") or "unread"),
                    year=str(manga["year"]) if manga.get("year") else None,
                    status=manga.get("status"),
                    content_rating=manga.get("content_rating"),
                    tag_ids=[str(t) for t in (manga.get("tag_ids") or [])],
                    added_at=entry.get("added_at") or doc.get("created_at") or datetime.now(timezone.utc),
                    source=entry.get("source") or "manual",
                )
            )
        return MangaListDetail(
            _id=str(doc["_id"]),
            name=doc.get("name", ""),
            description=doc.get("description"),
            items=items,
            item_count=len(items),
            revision=int(doc.get("revision", 1)),
            created_at=doc.get("created_at") or datetime.now(timezone.utc),
            updated_at=doc.get("updated_at") or datetime.now(timezone.utc),
        )

    async def list_summaries(self) -> List[MangaListSummary]:
        docs = await self._coll().find({}).sort("updated_at", -1).to_list(length=500)
        preview_ids: List[str] = []
        for d in docs:
            for entry in (d.get("items") or [])[:4]:
                mid = str(entry.get("manga_id") or "")
                if mid:
                    preview_ids.append(mid)
        manga_map = await self._hydrate_mangas_map(preview_ids)

        summaries: List[MangaListSummary] = []
        for d in docs:
            previews: List[MangaListCoverPreview] = []
            for entry in (d.get("items") or [])[:4]:
                mid = str(entry.get("manga_id") or "")
                manga = manga_map.get(mid)
                if not manga:
                    continue
                cover = _build_presigned_cover(manga)
                previews.append(
                    MangaListCoverPreview(
                        manga_id=mid,
                        title=manga.get("title", ""),
                        cover_url=cover,
                        default_cover_url=cover,
                        content_rating=manga.get("content_rating"),
                        tag_ids=[str(t) for t in (manga.get("tag_ids") or [])],
                    )
                )
            summaries.append(
                MangaListSummary(
                    _id=str(d["_id"]),
                    name=d.get("name", ""),
                    description=d.get("description"),
                    item_count=len(d.get("items") or []),
                    cover_previews=previews,
                    revision=int(d.get("revision", 1)),
                    created_at=d.get("created_at") or datetime.now(timezone.utc),
                    updated_at=d.get("updated_at") or datetime.now(timezone.utc),
                )
            )
        return summaries

    async def get_list(self, list_id: str) -> MangaListDetail:
        doc = await self._coll().find_one({"_id": _to_object_id(list_id)})
        if not doc:
            raise MangaListNotFoundError(f"Manga list '{list_id}' not found")
        manga_ids = [str(e.get("manga_id") or "") for e in (doc.get("items") or []) if e.get("manga_id")]
        manga_map = await self._hydrate_mangas_map(manga_ids)
        return self._hydrate_detail(doc, manga_map)

    async def create_list(self, payload: MangaListCreateRequest) -> MangaListDetail:
        now = datetime.now(timezone.utc)
        unique_ids = list(dict.fromkeys(str(i).strip() for i in payload.initial_manga_ids if str(i).strip()))
        if len(unique_ids) > MAX_LIST_ITEMS:
            raise MangaListValidationError(f"List cannot exceed {MAX_LIST_ITEMS} items")

        manga_map = await self._hydrate_mangas_map(unique_ids)
        items = [{"manga_id": mid, "added_at": now, "source": payload.source} for mid in unique_ids if mid in manga_map]

        doc = {
            "name": payload.name,
            "name_normalized": normalize_text(payload.name),
            "description": payload.description.strip() if payload.description else None,
            "items": items,
            "revision": 1,
            "created_at": now,
            "updated_at": now,
        }
        res = await self._coll().insert_one(doc)
        doc["_id"] = res.inserted_id
        return self._hydrate_detail(doc, manga_map)

    async def update_list(self, list_id: str, payload: MangaListUpdateRequest) -> MangaListDetail:
        coll = self._coll()
        oid = _to_object_id(list_id)
        existing = await coll.find_one({"_id": oid})
        if not existing:
            raise MangaListNotFoundError(f"Manga list '{list_id}' not found")

        update_set: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
        if payload.name is not None:
            update_set["name"] = payload.name
            update_set["name_normalized"] = normalize_text(payload.name)
        if payload.description is not None:
            update_set["description"] = payload.description.strip() if payload.description else None

        filter_query: Dict[str, Any] = {"_id": oid}
        if payload.expected_revision is not None:
            filter_query["revision"] = payload.expected_revision

        res = await coll.update_one(filter_query, {"$set": update_set, "$inc": {"revision": 1}})
        if getattr(res, "matched_count", 0) == 0:
            raise MangaListRevisionConflictError(f"Revision conflict updating manga list '{list_id}'")
        return await self.get_list(list_id)

    async def delete_list(self, list_id: str) -> None:
        res = await self._coll().delete_one({"_id": _to_object_id(list_id)})
        if getattr(res, "deleted_count", 0) == 0:
            raise MangaListNotFoundError(f"Manga list '{list_id}' not found")

    async def clone_list(self, list_id: str, payload: MangaListCloneRequest) -> MangaListDetail:
        source = await self._coll().find_one({"_id": _to_object_id(list_id)})
        if not source:
            raise MangaListNotFoundError(f"Manga list '{list_id}' not found")
        now = datetime.now(timezone.utc)
        new_name = (payload.new_name or f"{source.get('name', 'List')} (Bản sao)").strip()[:120]
        cloned_doc = {
            "name": new_name,
            "name_normalized": normalize_text(new_name),
            "description": source.get("description"),
            "items": list(source.get("items") or []),
            "revision": 1,
            "created_at": now,
            "updated_at": now,
        }
        res = await self._coll().insert_one(cloned_doc)
        cloned_doc["_id"] = res.inserted_id
        manga_ids = [str(e.get("manga_id") or "") for e in cloned_doc["items"] if e.get("manga_id")]
        manga_map = await self._hydrate_mangas_map(manga_ids)
        return self._hydrate_detail(cloned_doc, manga_map)

    async def add_items(
        self,
        list_id: str,
        manga_ids: List[str],
        source: ListItemSource = "manual",
        expected_revision: Optional[int] = None,
    ) -> MangaListAddItemsResponse:
        coll = self._coll()
        oid = _to_object_id(list_id)
        doc = await coll.find_one({"_id": oid})
        if not doc:
            raise MangaListNotFoundError(f"Manga list '{list_id}' not found")

        current_rev = int(doc.get("revision", 1))
        if expected_revision is not None and expected_revision != current_rev:
            raise MangaListRevisionConflictError(f"Revision conflict updating manga list '{list_id}'")

        existing_items = list(doc.get("items") or [])
        existing_ids: Set[str] = {str(e.get("manga_id") or "") for e in existing_items}

        requested = list(dict.fromkeys(str(mid).strip() for mid in manga_ids if str(mid).strip()))
        valid_map = await self._hydrate_mangas_map(requested)

        now = datetime.now(timezone.utc)
        added_entries: List[Dict[str, Any]] = []
        skipped_duplicates = 0
        missing: List[str] = []

        for mid in requested:
            if mid not in valid_map:
                missing.append(mid)
                continue
            if mid in existing_ids:
                skipped_duplicates += 1
                continue
            added_entries.append({"manga_id": mid, "added_at": now, "source": source})
            existing_ids.add(mid)

        if len(existing_items) + len(added_entries) > MAX_LIST_ITEMS:
            raise MangaListValidationError(f"List cannot exceed {MAX_LIST_ITEMS} items")

        new_items = existing_items + added_entries
        res = await coll.update_one(
            {"_id": oid, "revision": current_rev},
            {"$set": {"items": new_items, "updated_at": now}, "$inc": {"revision": 1}},
        )
        if getattr(res, "matched_count", 0) == 0:
            raise MangaListRevisionConflictError(f"Revision conflict updating manga list '{list_id}'")

        return MangaListAddItemsResponse(
            added=len(added_entries),
            skipped_duplicates=skipped_duplicates,
            missing=missing,
            revision=current_rev + 1,
            item_count=len(new_items),
        )

    async def remove_items(
        self,
        list_id: str,
        manga_ids: List[str],
        expected_revision: Optional[int] = None,
    ) -> MangaListRemoveItemsResponse:
        coll = self._coll()
        oid = _to_object_id(list_id)
        doc = await coll.find_one({"_id": oid})
        if not doc:
            raise MangaListNotFoundError(f"Manga list '{list_id}' not found")

        current_rev = int(doc.get("revision", 1))
        if expected_revision is not None and expected_revision != current_rev:
            raise MangaListRevisionConflictError(f"Revision conflict updating manga list '{list_id}'")

        remove_set = {str(mid).strip() for mid in manga_ids if str(mid).strip()}
        existing_items = list(doc.get("items") or [])
        kept = [e for e in existing_items if str(e.get("manga_id") or "") not in remove_set]
        removed = len(existing_items) - len(kept)

        res = await coll.update_one(
            {"_id": oid, "revision": current_rev},
            {"$set": {"items": kept, "updated_at": datetime.now(timezone.utc)}, "$inc": {"revision": 1}},
        )
        if getattr(res, "matched_count", 0) == 0:
            raise MangaListRevisionConflictError(f"Revision conflict updating manga list '{list_id}'")

        return MangaListRemoveItemsResponse(
            removed=removed,
            revision=current_rev + 1,
            item_count=len(kept),
        )

    async def add_items_from_filter(
        self,
        list_id: str,
        payload: MangaListAddFromFilterRequest,
    ) -> MangaListAddItemsResponse:
        if payload.pool_filter is None and payload.library_query is None:
            raise MangaListValidationError("Either pool_filter or library_query must be provided")

        if payload.pool_filter is not None:
            preview = await pool_filter_service.query_matching(payload.pool_filter)
            matched_ids = [item.manga_id for item in preview.items]
        else:
            lq: LibraryQueryParams = payload.library_query  # type: ignore[assignment]
            query = await build_library_manga_query(
                search=lq.search,
                read_status=lq.read_status,
                read_statuses=lq.read_statuses,
                exclude_read_statuses=lq.exclude_read_statuses,
                tags=lq.tags,
                exclude_tags=lq.exclude_tags,
                tag_mode=lq.tag_mode,
                content_ratings=lq.content_ratings,
                demographics=lq.demographics,
                statuses=lq.statuses,
                original_languages=lq.original_languages,
                author=lq.author,
                artist=lq.artist,
                authors=lq.authors,
                artists=lq.artists,
                creator_id=lq.creator_id,
                rating_min=lq.rating_min,
                rating_max=lq.rating_max,
                year=lq.year,
                year_start=lq.year_start,
                year_end=lq.year_end,
                is_manual=lq.is_manual,
            )
            matched_ids = []
            async for doc in get_db().mangas.find(query, {"_id": 1}):
                matched_ids.append(str(doc["_id"]))

        return await self.add_items(
            list_id,
            matched_ids,
            source="filter",
            expected_revision=payload.expected_revision,
        )

    async def _load_library_index(
        self,
    ) -> Tuple[
        List[Dict[str, Any]],
        Dict[str, Dict[str, Any]],
        Dict[str, Dict[str, Any]],
        Dict[str, List[Dict[str, Any]]],
    ]:
        projection = {
            "_id": 1,
            "mangadex_id": 1,
            "title": 1,
            "alt_titles": 1,
            "author": 1,
            "artist": 1,
            "minio_cover_key": 1,
            "cover_url": 1,
            "content_rating": 1,
            "tag_ids": 1,
            "year": 1,
            "personal_rating": 1,
        }
        all_docs: List[Dict[str, Any]] = []
        by_id: Dict[str, Dict[str, Any]] = {}
        by_dex: Dict[str, Dict[str, Any]] = {}
        by_norm_title: Dict[str, List[Dict[str, Any]]] = {}

        async for doc in get_db().mangas.find({"is_deleted": {"$ne": True}}, projection):
            all_docs.append(doc)
            mid = str(doc["_id"])
            by_id[mid] = doc
            dex = doc.get("mangadex_id")
            if dex:
                by_dex[str(dex).strip().lower()] = doc

            seen_keys: Set[str] = set()
            t_norm = normalize_text(str(doc.get("title") or ""))
            if t_norm:
                seen_keys.add(t_norm)
            for alt in doc.get("alt_titles") or []:
                raw_alt = str(alt or "")
                parts = [raw_alt]
                if "|" in raw_alt:
                    parts.append(raw_alt.split("|", 1)[1])
                for p in parts:
                    anorm = normalize_text(p)
                    if anorm:
                        seen_keys.add(anorm)
            for key in seen_keys:
                by_norm_title.setdefault(key, []).append(doc)

        return all_docs, by_id, by_dex, by_norm_title

    def _resolve_single_token(
        self,
        raw_label: str,
        *,
        manga_id: Optional[str] = None,
        mangadex_id: Optional[str] = None,
        title: Optional[str] = None,
        all_docs: List[Dict[str, Any]],
        by_id: Dict[str, Dict[str, Any]],
        by_dex: Dict[str, Dict[str, Any]],
        by_norm_title: Dict[str, List[Dict[str, Any]]],
    ) -> Tuple[str, Any]:
        """Return ('matched', doc) | ('ambiguous', [docs]) | ('not_found', raw_label)."""
        # 1. Explicit manga_id or app link / ObjectId
        cand_id = (manga_id or "").strip()
        if not cand_id:
            app_match = APP_MANGA_URL_RE.search(raw_label)
            if app_match:
                cand_id = app_match.group(1)
            elif OBJECT_ID_RE.match(raw_label.strip()):
                cand_id = raw_label.strip()
        if cand_id and cand_id in by_id:
            return ("matched", by_id[cand_id])

        # 2. Explicit mangadex_id or MangaDex URL / UUID
        cand_dex = (mangadex_id or "").strip().lower()
        if not cand_dex:
            uuid_match = UUID_RE.search(raw_label)
            if uuid_match:
                cand_dex = uuid_match.group(1).lower()
        if cand_dex and cand_dex in by_dex:
            return ("matched", by_dex[cand_dex])

        # 3. Exact normalized title / alt_titles (unique match only)
        cand_title = (title if title is not None else raw_label).strip()
        norm_title = normalize_text(cand_title)
        if not norm_title:
            return ("not_found", raw_label)

        exact_hits = by_norm_title.get(norm_title) or []
        if len(exact_hits) == 1:
            return ("matched", exact_hits[0])
        if len(exact_hits) > 1:
            return ("ambiguous", exact_hits[:5])

        # 4. Fuzzy IR ranking -> require real lexical token overlap first,
        # because calculate_relevance_score unconditionally adds a BM25 density term.
        # NEVER auto-select fuzzy matches; return up to 5 candidates as ambiguous.
        query_tokens = [w for w in norm_title.split() if len(w) >= 2 or any(ord(c) > 127 for c in w)]
        scored: List[Tuple[float, Dict[str, Any]]] = []
        if query_tokens:
            for doc in all_docs:
                haystacks = [normalize_text(str(doc.get("title") or ""))]
                for alt in doc.get("alt_titles") or []:
                    val = str(alt or "")
                    if "|" in val:
                        val = val.split("|", 1)[1]
                    haystacks.append(normalize_text(val))
                if not any(tok in h for tok in query_tokens for h in haystacks if h):
                    continue
                score = calculate_relevance_score(doc, cand_title)
                if score > 0:
                    scored.append((score, doc))
        if scored:
            scored.sort(key=lambda pair: pair[0], reverse=True)
            return ("ambiguous", [doc for _, doc in scored[:5]])

        return ("not_found", raw_label)

    async def resolve_inputs(self, payload: MangaListResolveRequest) -> MangaListResolveResponse:
        raw_content = payload.content or payload.text or ""
        if len(raw_content.encode("utf-8")) > MAX_RESOLVE_BYTES:
            raise MangaListValidationError("Input exceeds 2 MB limit")

        entries: List[Tuple[str, Optional[str], Optional[str], Optional[str]]] = []
        if payload.format == "json":
            try:
                parsed = json.loads(raw_content or "{}")
            except ValueError as exc:
                raise MangaListValidationError(f"Invalid JSON input: {exc}") from exc
            raw_items = parsed.get("items") if isinstance(parsed, dict) else parsed
            if not isinstance(raw_items, list):
                raise MangaListValidationError("JSON must contain an 'items' list")
            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                mid = str(item.get("manga_id") or "").strip() or None
                dex = str(item.get("mangadex_id") or "").strip() or None
                ttl = str(item.get("title") or "").strip() or None
                label = ttl or dex or mid or ""
                if label:
                    entries.append((label, mid, dex, ttl))
        elif payload.format == "csv":
            cleaned = raw_content.lstrip("\ufeff")
            reader = csv.DictReader(io.StringIO(cleaned))
            for row in reader:
                mid = str(row.get("manga_id") or "").strip() or None
                dex = str(row.get("mangadex_id") or "").strip() or None
                ttl = str(row.get("title") or "").strip() or None
                label = ttl or dex or mid or ""
                if label:
                    entries.append((label, mid, dex, ttl))
        else:
            raw_lines = payload.lines if payload.lines is not None else raw_content.splitlines()
            for line in raw_lines:
                cleaned = line.strip()
                if cleaned:
                    entries.append((cleaned, None, None, None))

        if len(entries) > MAX_RESOLVE_LINES:
            raise MangaListValidationError(f"Input exceeds {MAX_RESOLVE_LINES} rows limit")

        all_docs, by_id, by_dex, by_norm_title = await self._load_library_index()

        matched: List[ResolveCandidate] = []
        matched_ids: Set[str] = set()
        ambiguous: List[ResolveAmbiguousEntry] = []
        not_found: List[str] = []
        duplicate_inputs: List[str] = []

        for label, mid, dex, ttl in entries:
            kind, result = self._resolve_single_token(
                label,
                manga_id=mid,
                mangadex_id=dex,
                title=ttl,
                all_docs=all_docs,
                by_id=by_id,
                by_dex=by_dex,
                by_norm_title=by_norm_title,
            )
            if kind == "matched":
                doc_id = str(result["_id"])
                if doc_id in matched_ids:
                    duplicate_inputs.append(label)
                else:
                    matched_ids.add(doc_id)
                    matched.append(_to_candidate(result))
            elif kind == "ambiguous":
                ambiguous.append(
                    ResolveAmbiguousEntry(
                        raw=label,
                        candidates=[_to_candidate(d) for d in result],
                    )
                )
            else:
                not_found.append(label)

        return MangaListResolveResponse(
            matched=matched,
            ambiguous=ambiguous,
            not_found=not_found,
            duplicate_inputs=duplicate_inputs,
        )

    async def export_list(self, list_id: str, fmt: str) -> Tuple[str, str, str]:
        """Return (content, media_type, filename)."""
        detail = await self.get_list(list_id)
        safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "_", detail.name).strip("_") or "manga_list"
        if fmt == "csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["manga_id", "mangadex_id", "title"])
            for item in detail.items:
                writer.writerow(
                    [
                        sanitize_csv_cell(item.manga_id),
                        sanitize_csv_cell(item.mangadex_id or ""),
                        sanitize_csv_cell(item.title),
                    ]
                )
            return buf.getvalue(), "text/csv; charset=utf-8", f"{safe_name}.csv"

        payload = {
            "format": "mangalist.v1",
            "name": detail.name,
            "items": [
                {
                    "manga_id": item.manga_id,
                    "mangadex_id": item.mangadex_id,
                    "title": item.title,
                }
                for item in detail.items
            ],
        }
        return json.dumps(payload, ensure_ascii=False, indent=2), "application/json; charset=utf-8", f"{safe_name}.json"


manga_list_service = MangaListService()
