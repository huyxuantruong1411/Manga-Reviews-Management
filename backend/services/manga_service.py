import asyncio
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId

from backend.core.redis import delete_cache, delete_cache_pattern, get_cache, set_cache
from backend.database.connection import get_db
from backend.models.manga import MangaCreate, MangaCreateDex, MangaUpdate, ReadStatus
from backend.services.audit_service import audit_service
from backend.services.content_deletion_service import (
    DeletionStorageError,
    cancel_source_jobs,
    delete_vision_metadata,
    source_object_is_shared,
)
from backend.services.creator_service import (
    deterministic_creator_uuid,
    slugify_creator_name,
    split_creator_names,
)
from backend.services.mangadex_service import mangadex_service
from backend.services.minio_service import minio_service
from backend.services.search_ranking_service import rank_manga_search_results
from backend.services.tracker_service import fetch_tracker_metadata

logger = logging.getLogger(__name__)


def _build_fallback_creator_refs(
    author_str: Optional[str] = None,
    artist_str: Optional[str] = None,
    authors_meta: Optional[List[Dict[str, Any]]] = None,
    artists_meta: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    refs: List[Dict[str, Any]] = []
    seen_id_role: set[tuple[str, str]] = set()
    covered_by_role: Dict[str, set[str]] = {"author": set(), "artist": set()}

    for role, meta_list in (("author", authors_meta or []), ("artist", artists_meta or [])):
        for meta in meta_list:
            if not isinstance(meta, dict):
                continue
            name = str(meta.get("name") or "").strip()
            if not name:
                continue
            dex_id = str(meta.get("id") or meta.get("mangadex_id") or meta.get("creator_id") or "").strip() or None
            cid = deterministic_creator_uuid(name, dex_id)
            if (cid, role) in seen_id_role:
                continue
            seen_id_role.add((cid, role))
            covered_by_role[role].add(name.lower())
            refs.append(
                {
                    "creator_id": cid,
                    "slug": slugify_creator_name(name),
                    "name": name,
                    "role": role,
                    "mangadex_id": dex_id,
                }
            )

    for role, raw in (("author", author_str), ("artist", artist_str)):
        for name in split_creator_names(raw):
            if name.lower() in covered_by_role[role]:
                continue
            cid = deterministic_creator_uuid(name, None)
            if (cid, role) in seen_id_role:
                continue
            seen_id_role.add((cid, role))
            covered_by_role[role].add(name.lower())
            refs.append(
                {
                    "creator_id": cid,
                    "slug": slugify_creator_name(name),
                    "name": name,
                    "role": role,
                    "mangadex_id": None,
                }
            )
    return refs


def serialize_doc(doc: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not doc:
        return doc
    doc = dict(doc)
    if "_id" in doc:
        doc["_id"] = str(doc["_id"])
    if not doc.get("creators"):
        doc["creators"] = _build_fallback_creator_refs(
            author_str=doc.get("author"),
            artist_str=doc.get("artist"),
        )
    return doc


def safe_int(val: Any) -> Optional[int]:
    if val is None or str(val).strip() == "":
        return None
    try:
        return int(float(val))
    except (ValueError, TypeError):
        return None


def get_tag_default_color(name_en: str) -> str:
    name_lower = name_en.lower()
    if name_lower in ["gore", "sexual violence", "mature"]:
        return "#ef4444"
    elif name_lower in ["suggestive"]:
        return "#eab308"
    elif name_lower in ["doujinshi"]:
        return "#7c3aed"
    else:
        return "#3f3f46"


class DuplicateMangaException(ValueError):
    def __init__(self, manga_id: str, title: str):
        self.manga_id = manga_id
        self.title = title
        super().__init__(f"Manga '{title}' already exists in your library")


class MangaDexSyncError(RuntimeError):
    """Raised when MangaDex metadata cannot be fetched during sync."""


class MangaService:
    def _get_mangas_collection(self):
        return get_db().mangas

    def _get_tags_collection(self):
        return get_db().tags

    def _get_audit_collection(self):
        return get_db().audit_logs

    async def _resolve_manga_creators(
        self,
        author_str: Optional[str] = None,
        artist_str: Optional[str] = None,
        authors_meta: Optional[List[Dict[str, Any]]] = None,
        artists_meta: Optional[List[Dict[str, Any]]] = None,
        existing_creators: Optional[List[Dict[str, Any]]] = None,
    ) -> List[Dict[str, Any]]:
        try:
            from backend.services.creator_service import creator_service

            return await creator_service.resolve_or_create_creators_for_manga(
                author_str=author_str,
                artist_str=artist_str,
                authors_meta=authors_meta,
                artists_meta=artists_meta,
                existing_creators=existing_creators,
            )
        except Exception as e:
            logger.debug(f"Fallback in-memory creator resolution: {e}")
            return _build_fallback_creator_refs(
                author_str=author_str,
                artist_str=artist_str,
                authors_meta=authors_meta,
                artists_meta=artists_meta,
            )

    async def log_action(
        self,
        manga_id: str,
        action: str,
        field: Optional[str] = None,
        old_val: Any = None,
        new_val: Any = None,
        note: Optional[str] = None,
        entity_title: Optional[str] = None,
        actor: str = "user",
        details: Optional[Dict[str, Any]] = None,
    ):
        """Helper to create an audit log entry via audit_service."""
        await audit_service.log_event(
            entity_type="manga",
            entity_id=manga_id,
            action=action,
            entity_title=entity_title,
            field=field,
            old_value=old_val,
            new_value=new_val,
            note=note,
            actor=actor,
            details=details,
        )

    async def get_mangas(
        self,
        search: Optional[str] = None,
        read_status: Optional[str] = None,
        read_statuses: Optional[List[str]] = None,
        exclude_read_statuses: Optional[List[str]] = None,
        tags: Optional[List[str]] = None,
        exclude_tags: Optional[List[str]] = None,
        tag_mode: str = "all",
        content_ratings: Optional[List[str]] = None,
        demographics: Optional[List[str]] = None,
        statuses: Optional[List[str]] = None,
        original_languages: Optional[List[str]] = None,
        author: Optional[str] = None,
        artist: Optional[str] = None,
        authors: Optional[List[str]] = None,
        artists: Optional[List[str]] = None,
        creator_id: Optional[str] = None,
        rating_min: Optional[float] = None,
        rating_max: Optional[float] = None,
        year: Optional[str] = None,
        year_start: Optional[str] = None,
        year_end: Optional[str] = None,
        is_manual: Optional[bool] = None,
        sort_by: str = "added_at",
        sort_order: str = "desc",
        skip: int = 0,
        limit: int = 20,
    ) -> Dict[str, Any]:

        clauses = []

        # Filtering
        if search:
            escaped = re.escape(search)
            # Full escaped-string match (exact substring)
            full_match = {
                "$or": [
                    {"title": {"$regex": escaped, "$options": "i"}},
                    {"alt_titles": {"$regex": escaped, "$options": "i"}},
                    {"author": {"$regex": escaped, "$options": "i"}},
                    {"artist": {"$regex": escaped, "$options": "i"}},
                ]
            }
            # Multi-word AND match: each word must appear somewhere in any searchable field
            words = [w.strip() for w in search.split() if w.strip()]
            if len(words) > 1:
                word_patterns = []
                for word in words:
                    ew = re.escape(word)
                    word_patterns.append(
                        {
                            "$or": [
                                {"title": {"$regex": ew, "$options": "i"}},
                                {"alt_titles": {"$regex": ew, "$options": "i"}},
                                {"author": {"$regex": ew, "$options": "i"}},
                                {"artist": {"$regex": ew, "$options": "i"}},
                            ]
                        }
                    )
                multi_word_match = {"$and": word_patterns}
                clauses.append({"$or": [full_match, multi_word_match]})
            else:
                clauses.append(full_match)

        # Read status include
        status_include = []
        if read_status:
            status_include.append(read_status)
        if read_statuses:
            status_include.extend(read_statuses)
        status_include = list(set([s for s in status_include if s]))

        if status_include:
            clauses.append({"read_status": {"$in": status_include}})

        if exclude_read_statuses:
            clauses.append({"read_status": {"$nin": exclude_read_statuses}})

        # Filter manual manga vs MangaDex imported manga
        if is_manual is True:
            clauses.append({"$or": [{"mangadex_id": None}, {"mangadex_id": ""}]})
        elif is_manual is False:
            clauses.append({"mangadex_id": {"$nin": [None, ""]}})

        # Tag inclusion and exclusion
        tag_clause = {}
        if tags:
            if tag_mode == "any":
                tag_clause["$in"] = tags
            else:
                tag_clause["$all"] = tags

        if exclude_tags:
            tag_clause["$nin"] = exclude_tags

        if tag_clause:
            clauses.append({"tag_ids": tag_clause})

        # Metadata filters
        if content_ratings:
            clauses.append({"content_rating": {"$in": content_ratings}})

        if demographics:
            clauses.append({"publication_demographic": {"$in": demographics}})

        if statuses:
            clauses.append({"status": {"$in": statuses}})

        if original_languages:
            clauses.append({"original_language": {"$in": original_languages}})

        # Build creator (author / artist) clauses using exact name matching.
        # The author/artist fields store comma-separated names (e.g. "Name1, Name2"),
        # so we match the full name as a complete entry, not as a substring.
        def build_creator_match_clause(field: str, names: List[str]):
            or_clauses = []
            for name in names:
                stripped = name.strip()
                if not stripped:
                    continue
                escaped = re.escape(stripped)
                # Match the exact name as a standalone entry in a comma-separated list:
                #   - ^name$ (only entry)
                #   - ^name\s*, (first entry)
                #   - ,\s*name\s*, (middle entry)
                #   - ,\s*name$ (last entry)
                pattern = f"(^|,\\s*){escaped}(\\s*,|$)"
                or_clauses.append({field: {"$regex": pattern, "$options": "i"}})
            if or_clauses:
                return {"$or": or_clauses}
            return None

        # Authors
        all_authors = []
        if author:
            all_authors.append(author)
        if authors:
            all_authors.extend(authors)
        all_authors = list(set([a.strip() for a in all_authors if a and a.strip()]))

        # Artists
        all_artists = []
        if artist:
            all_artists.append(artist)
        if artists:
            all_artists.extend(artists)
        all_artists = list(set([a.strip() for a in all_artists if a and a.strip()]))

        if creator_id and creator_id.strip():
            clean_cid = creator_id.strip()
            id_match_or: List[Dict[str, Any]] = [
                {"creators.creator_id": clean_cid},
                {"creators.mangadex_id": clean_cid},
            ]
            # Resolve creator name from db.creators if not explicitly passed via author/artist
            fallback_names: List[str] = list(set(all_authors + all_artists))
            try:
                db = get_db()
                creator_doc = await db.creators.find_one(
                    {
                        "$or": [
                            {"creator_id": clean_cid},
                            {"mangadex_id": clean_cid},
                            {"slug": clean_cid.lower()},
                        ]
                    }
                )
                if creator_doc and creator_doc.get("name"):
                    cname = str(creator_doc["name"]).strip()
                    if cname and cname not in fallback_names:
                        fallback_names.append(cname)
                    # Also match deterministic UUID if manga was created before MangaDex sync
                    det_uuid = deterministic_creator_uuid(cname)
                    if det_uuid != clean_cid:
                        # Only match deterministic UUID when no homonym exists in db.creators
                        homonym_count = await db.creators.count_documents(
                            {"name": {"$regex": f"^{re.escape(cname)}$", "$options": "i"}}
                        )
                        if homonym_count <= 1:
                            id_match_or.append({"creators.creator_id": det_uuid})
            except Exception as e:
                logger.warning(f"Failed to lookup creator name for creator_id={clean_cid}: {e}")

            # For legacy mangas that do not yet have a populated `creators` array in DB,
            # allow matching by author/artist name ONLY when `creators` is absent/empty
            # so homonymous creators with different creator_ids are never mixed!
            legacy_name_clauses: List[Dict[str, Any]] = []
            if fallback_names:
                c_auth = build_creator_match_clause("author", fallback_names)
                if c_auth:
                    legacy_name_clauses.append(c_auth)
                c_art = build_creator_match_clause("artist", fallback_names)
                if c_art:
                    legacy_name_clauses.append(c_art)
            if legacy_name_clauses:
                name_cond = legacy_name_clauses[0] if len(legacy_name_clauses) == 1 else {"$or": legacy_name_clauses}
                id_match_or.append(
                    {
                        "$and": [
                            {"$or": [{"creators": {"$exists": False}}, {"creators": {"$size": 0}}]},
                            name_cond,
                        ]
                    }
                )
            clauses.append({"$or": id_match_or})
        else:
            if all_authors:
                clause = build_creator_match_clause("author", all_authors)
                if clause:
                    clauses.append(clause)
            if all_artists:
                clause = build_creator_match_clause("artist", all_artists)
                if clause:
                    clauses.append(clause)

        if rating_min is not None or rating_max is not None:
            rating_query = {}
            if rating_min is not None:
                rating_query["$gte"] = rating_min
            if rating_max is not None:
                rating_query["$lte"] = rating_max
            clauses.append({"personal_rating": rating_query})

        if year and year != "N/A":
            clauses.append({"year": year})
        else:
            year_clause = {}
            if year_start:
                year_clause["$gte"] = year_start
            if year_end:
                year_clause["$lte"] = year_end
            if year_clause:
                year_clause["$regex"] = "^[0-9]{4}$"
                clauses.append({"year": year_clause})

        query = {}
        if clauses:
            if len(clauses) == 1:
                query = clauses[0]
            else:
                query = {"$and": clauses}

        # Sorting & Query Execution
        order = -1 if sort_order == "desc" else 1

        coll = self._get_mangas_collection()
        total = await coll.count_documents(query)

        should_rank_by_relevance = bool(search and search.strip()) and (sort_by in ("relevance", "added_at"))

        if should_rank_by_relevance:
            # When searching with default or relevance sort, fetch all matching documents
            # to apply multi-factor Information Retrieval (IR) scoring in memory.
            # This ensures that exact/prefix/phrase matches (e.g. "Sekai Oni") rank at the top,
            # while 100% of all matching records are preserved without narrowing results.
            matched_cursor = coll.find(query)
            all_docs = await matched_cursor.to_list(length=None)
            secondary_field = "added_at" if sort_by in ("relevance", "added_at") else sort_by
            ranked_docs = rank_manga_search_results(
                all_docs,
                search=search,
                sort_by=secondary_field,
                sort_order=sort_order,
            )
            page_docs = ranked_docs[skip : skip + limit]
            items = []
            for doc in page_docs:
                if doc.get("minio_cover_key"):
                    doc["cover_url"] = minio_service.get_presigned_url(doc["minio_cover_key"])
                items.append(serialize_doc(doc))
        else:
            # Native MongoDB indexed query and sort for non-search browsing
            # or explicit user-selected sort columns (e.g. year, personal_rating)
            actual_sort_by = "added_at" if sort_by == "relevance" else sort_by
            sort_query = [(actual_sort_by, order)]
            cursor = coll.find(query).sort(sort_query).skip(skip).limit(limit)
            items = []
            async for doc in cursor:
                if doc.get("minio_cover_key"):
                    doc["cover_url"] = minio_service.get_presigned_url(doc["minio_cover_key"])
                items.append(serialize_doc(doc))

        return {"total": total, "items": items, "skip": skip, "limit": limit}

    async def _try_recover_cover(self, manga_id: str, mangadex_id: str) -> Optional[str]:
        """Attempt to recover a missing cover image from MangaDex.
        Returns a presigned MinIO URL on success, or None on failure."""
        try:
            details = await mangadex_service.get_manga_details(mangadex_id)
            if not details or not details.get("cover_url"):
                return None
            cover_bytes = await mangadex_service.download_cover_with_fallback(details["cover_url"])
            if not cover_bytes:
                return None
            minio_cover_key = f"covers/{manga_id}.jpg"
            minio_service.upload_cover(minio_cover_key, cover_bytes)
            await self._get_mangas_collection().update_one(
                {"_id": ObjectId(manga_id)},
                {"$set": {"minio_cover_key": minio_cover_key, "updated_at": datetime.utcnow()}},
            )
            await delete_cache(f"manga:detail:{manga_id}")
            logger.info(f"Auto-recovered missing cover for manga {manga_id} ({mangadex_id})")
            return minio_service.get_presigned_url(minio_cover_key)
        except Exception as e:
            logger.warning(f"Failed to auto-recover cover for manga {manga_id}: {e}")
            return None

    async def get_manga_by_id(self, manga_id: str) -> Optional[Dict[str, Any]]:
        if not ObjectId.is_valid(manga_id):
            return None

        # Check Redis cache first
        cache_key = f"manga:detail:{manga_id}"
        cached_doc = await get_cache(cache_key)
        if cached_doc is not None:
            return cached_doc

        doc = await self._get_mangas_collection().find_one({"_id": ObjectId(manga_id)})
        if not doc:
            return None
        if doc.get("minio_cover_key"):
            doc["cover_url"] = minio_service.get_presigned_url(doc["minio_cover_key"])
        elif doc.get("mangadex_id"):
            # Auto-recover missing cover: attempt to download in-band so the user
            # sees the cover on this request (or next refresh if it takes too long).
            recovered_url = await self._try_recover_cover(str(doc["_id"]), doc["mangadex_id"])
            if recovered_url:
                doc["cover_url"] = recovered_url
                doc["minio_cover_key"] = f"covers/{doc['_id']}.jpg"

        result = serialize_doc(doc)
        if result:
            await set_cache(cache_key, result, ttl=300)
        return result

    async def get_manga_by_any_id(self, identifier: str) -> Optional[Dict[str, Any]]:
        coll = self._get_mangas_collection()
        doc = None
        if ObjectId.is_valid(identifier):
            doc = await coll.find_one({"_id": ObjectId(identifier)})
        else:
            doc = await coll.find_one({"mangadex_id": identifier})
        if doc and doc.get("minio_cover_key"):
            doc["cover_url"] = minio_service.get_presigned_url(doc["minio_cover_key"])
        return serialize_doc(doc)

    async def add_manga_by_dex(self, dex_data: MangaCreateDex) -> Dict[str, Any]:
        # 1. Fetch metadata from MangaDex (try backend first)
        details = await mangadex_service.get_manga_details(dex_data.mangadex_id)
        if not details and dex_data.fallback_details:
            logger.info(f"Using client fallback details for MangaDex ID {dex_data.mangadex_id}")
            details = dex_data.fallback_details

        if not details:
            raise ValueError(f"Could not find manga details on MangaDex for ID {dex_data.mangadex_id}")

        # Proactively sync creators
        from backend.services.creator_service import creator_service

        for author_meta in details.get("authors_meta", []):
            try:
                await creator_service.sync_creator_by_dex_id(author_meta["id"])
            except Exception as e:
                logger.error(f"Failed to sync creator {author_meta['id']}: {e}")
        for artist_meta in details.get("artists_meta", []):
            try:
                await creator_service.sync_creator_by_dex_id(artist_meta["id"])
            except Exception as e:
                logger.error(f"Failed to sync creator {artist_meta['id']}: {e}")

        # 2. Check if already exists in DB
        existing = await self._get_mangas_collection().find_one({"mangadex_id": dex_data.mangadex_id})
        if existing:
            raise DuplicateMangaException(str(existing["_id"]), existing.get("title", "Unknown"))

        # 3. Resolve and create tags locally
        local_tag_ids = []
        tags_coll = self._get_tags_collection()
        tags_from_details = details.get("tags", [])
        mangadex_ids = [t["mangadex_id"] for t in tags_from_details if t.get("mangadex_id")]

        # Batch fetch all existing tags
        existing_tags = {}
        if mangadex_ids:
            cursor = tags_coll.find({"mangadex_id": {"$in": mangadex_ids}})
            async for doc in cursor:
                existing_tags[doc["mangadex_id"]] = doc

        for t in tags_from_details:
            tag_doc = existing_tags.get(t["mangadex_id"])
            if not tag_doc:
                # Insert tag
                new_tag = {
                    "mangadex_id": t["mangadex_id"],
                    "source": "mangadex",
                    "name": t["name"],
                    "group": t["group"],
                    "description": t["description"],
                    "color": get_tag_default_color(t["name"].get("en", "")),
                    "created_at": datetime.utcnow(),
                }
                res = await tags_coll.insert_one(new_tag)
                local_tag_ids.append(str(res.inserted_id))
            else:
                local_tag_ids.append(str(tag_doc["_id"]))

        # Merge with user tags
        for utid in dex_data.tag_ids:
            if utid not in local_tag_ids:
                local_tag_ids.append(utid)

        # 4. Prepare Document
        manga_id = ObjectId()
        minio_cover_key = f"covers/{manga_id}.jpg"

        # Download and upload cover (support client base64 fallback)
        cover_url = details.get("cover_url")
        cover_bytes = None
        if dex_data.cover_base64:
            try:
                import base64

                cover_bytes = base64.b64decode(dex_data.cover_base64)
            except Exception as b64_err:
                logger.warning(f"Failed decoding client cover_base64: {b64_err}")

        if not cover_bytes and cover_url:
            cover_bytes = await mangadex_service.download_cover_with_fallback(cover_url)

        if cover_bytes:
            minio_service.upload_cover(minio_cover_key, cover_bytes)
        else:
            minio_cover_key = None

        init_status = str(dex_data.read_status).lower()
        if init_status.startswith("readstatus."):
            init_status = init_status.split(".", 1)[1]

        resolved_creators = await self._resolve_manga_creators(
            author_str=details.get("author"),
            artist_str=details.get("artist"),
            authors_meta=details.get("authors_meta"),
            artists_meta=details.get("artists_meta"),
        )

        manga_doc = {
            "_id": manga_id,
            "mangadex_id": dex_data.mangadex_id,
            "title": details["title"],
            "alt_titles": details["alt_titles"],
            "description": details["description"],
            "author": details["author"],
            "artist": details["artist"],
            "creators": resolved_creators,
            "year": details["year"],
            "status": details["status"],
            "minio_cover_key": minio_cover_key,
            "read_status": dex_data.read_status,
            "personal_rating": dex_data.personal_rating,
            "tag_ids": local_tag_ids,
            "links": details.get("links", []),
            "content_rating": details.get("content_rating"),
            "publication_demographic": details.get("publication_demographic"),
            "original_language": details.get("original_language"),
            "published_start_date": None,
            "published_end_date": None,
            "volumes": safe_int(details.get("last_volume")),
            "chapters": safe_int(details.get("last_chapter")),
            "added_at": datetime.utcnow(),
            "updated_at": datetime.utcnow(),
            "unread_at": datetime.utcnow() if init_status == "unread" else None,
            "reading_at": datetime.utcnow() if init_status == "reading" else None,
            "completed_at": datetime.utcnow() if init_status == "completed" else None,
            "dropped_at": datetime.utcnow() if init_status == "dropped" else None,
            "on_hold_at": datetime.utcnow() if init_status == "on_hold" else None,
            "plan_to_read_at": datetime.utcnow() if init_status == "plan_to_read" else None,
            "re_reading_at": datetime.utcnow() if init_status == "re_reading" else None,
        }

        await self._get_mangas_collection().insert_one(manga_doc)

        # Audit Log
        title = details.get("title")
        await self.log_action(str(manga_id), "create", entity_title=title, note="Added from MangaDex UUID")
        if dex_data.read_status != ReadStatus.UNREAD:
            await self.log_action(
                str(manga_id),
                "update_status",
                "read_status",
                ReadStatus.UNREAD,
                dex_data.read_status,
                entity_title=title,
                note=f"Set initial status to {dex_data.read_status}",
            )
        if dex_data.personal_rating is not None:
            await self.log_action(
                str(manga_id),
                "update_rating",
                "personal_rating",
                None,
                str(dex_data.personal_rating),
                entity_title=title,
                note=f"Set initial rating to {dex_data.personal_rating}",
            )

        # Proactively sync cover art gallery and recommendations
        try:
            from backend.services.cover_art_service import cover_art_service

            logger.info(f"Proactively syncing cover arts for newly imported manga {manga_id} ({details['title']})")
            await cover_art_service.sync_covers_for_manga(str(manga_id))
        except Exception as e:
            logger.error(f"Failed to sync covers for newly imported manga {manga_id}: {e}")

        try:
            from backend.services.recommendation_service import recommendation_service

            logger.info(f"Proactively syncing recommendations for newly imported manga {manga_id} ({details['title']})")
            await recommendation_service.sync_recommendations(str(manga_id))
        except Exception as e:
            logger.error(f"Failed to sync recommendations for newly imported manga {manga_id}: {e}")

        # Proactively enrich tracker metadata
        try:
            await self.enrich_manga_tracker_metadata(str(manga_id), force_refresh=True)
            refreshed_manga = await self._get_mangas_collection().find_one({"_id": manga_id})
            if refreshed_manga:
                manga_doc = refreshed_manga
        except Exception as e:
            logger.error(f"Failed to enrich tracker metadata for newly imported manga {manga_id}: {e}")

        if not (manga_doc.get("minio_cover_key") or minio_cover_key):
            try:
                ca = await self._get_mangas_collection().database.cover_arts.find_one({"manga_id": str(manga_id)})
                if ca and ca.get("minio_key"):
                    minio_cover_key = ca["minio_key"]
                    await self._get_mangas_collection().update_one(
                        {"_id": manga_id}, {"$set": {"minio_cover_key": minio_cover_key}}
                    )
                    manga_doc["minio_cover_key"] = minio_cover_key
            except Exception as e:
                logger.warning(f"Failed cover_arts fallback for newly imported manga {manga_id}: {e}")

        await delete_cache_pattern("analytics:*")
        effective_cover_key = manga_doc.get("minio_cover_key") or minio_cover_key
        manga_doc["cover_url"] = minio_service.get_presigned_url(effective_cover_key) if effective_cover_key else None
        return serialize_doc(manga_doc)

    async def import_manga_by_dex_stream(self, dex_data: MangaCreateDex):
        # Step 1: Metadata (try backend first)
        yield {"step": "metadata", "message": "Fetching metadata from MangaDex...", "progress": 10}
        details = await mangadex_service.get_manga_details(dex_data.mangadex_id)
        if not details and dex_data.fallback_details:
            logger.info(f"Using client fallback details for MangaDex ID {dex_data.mangadex_id} in stream import")
            details = dex_data.fallback_details

        if not details:
            raise ValueError(f"Could not find manga details on MangaDex for ID {dex_data.mangadex_id}")

        # Step 2: Sync creators
        yield {"step": "creators", "message": "Syncing authors and artists profiles...", "progress": 30}
        from backend.services.creator_service import creator_service

        for author_meta in details.get("authors_meta", []):
            try:
                await creator_service.sync_creator_by_dex_id(author_meta["id"])
            except Exception as e:
                logger.error(f"Failed to sync creator {author_meta['id']}: {e}")
        for artist_meta in details.get("artists_meta", []):
            try:
                await creator_service.sync_creator_by_dex_id(artist_meta["id"])
            except Exception as e:
                logger.error(f"Failed to sync creator {artist_meta['id']}: {e}")

        # Step 3: Resolve tags
        yield {"step": "tags", "message": "Organizing and mapping genre tags...", "progress": 50}
        existing = await self._get_mangas_collection().find_one({"mangadex_id": dex_data.mangadex_id})
        if existing:
            raise DuplicateMangaException(str(existing["_id"]), existing.get("title", "Unknown"))

        local_tag_ids = []
        tags_coll = self._get_tags_collection()
        tags_from_details = details.get("tags", [])
        mangadex_ids = [t["mangadex_id"] for t in tags_from_details if t.get("mangadex_id")]

        existing_tags = {}
        if mangadex_ids:
            cursor = tags_coll.find({"mangadex_id": {"$in": mangadex_ids}})
            async for doc in cursor:
                existing_tags[doc["mangadex_id"]] = doc

        for t in tags_from_details:
            tag_doc = existing_tags.get(t["mangadex_id"])
            if not tag_doc:
                new_tag = {
                    "mangadex_id": t["mangadex_id"],
                    "source": "mangadex",
                    "name": t["name"],
                    "group": t["group"],
                    "description": t["description"],
                    "color": get_tag_default_color(t["name"].get("en", "")),
                    "created_at": datetime.utcnow(),
                }
                res = await tags_coll.insert_one(new_tag)
                local_tag_ids.append(str(res.inserted_id))
            else:
                local_tag_ids.append(str(tag_doc["_id"]))

        for utid in dex_data.tag_ids:
            if utid not in local_tag_ids:
                local_tag_ids.append(utid)

        # Step 4: Cover
        yield {"step": "cover", "message": "Downloading cover artwork & uploading to storage...", "progress": 70}
        manga_id = ObjectId()
        minio_cover_key = f"covers/{manga_id}.jpg"

        cover_url = details.get("cover_url")
        cover_bytes = None
        if dex_data.cover_base64:
            try:
                import base64

                cover_bytes = base64.b64decode(dex_data.cover_base64)
            except Exception as b64_err:
                logger.warning(f"Failed decoding client cover_base64: {b64_err}")

        if not cover_bytes and cover_url:
            cover_bytes = await mangadex_service.download_cover_with_fallback(cover_url)

        if cover_bytes:
            minio_service.upload_cover(minio_cover_key, cover_bytes)
        else:
            minio_cover_key = None

        # Step 5: Save
        yield {"step": "save", "message": "Saving manga to local database...", "progress": 85}
        init_status = str(dex_data.read_status).lower()
        if init_status.startswith("readstatus."):
            init_status = init_status.split(".", 1)[1]

        resolved_creators = await self._resolve_manga_creators(
            author_str=details.get("author"),
            artist_str=details.get("artist"),
            authors_meta=details.get("authors_meta"),
            artists_meta=details.get("artists_meta"),
        )

        manga_doc = {
            "_id": manga_id,
            "mangadex_id": dex_data.mangadex_id,
            "title": details["title"],
            "alt_titles": details["alt_titles"],
            "description": details["description"],
            "author": details["author"],
            "artist": details["artist"],
            "creators": resolved_creators,
            "year": details["year"],
            "status": details["status"],
            "minio_cover_key": minio_cover_key,
            "read_status": dex_data.read_status,
            "personal_rating": dex_data.personal_rating,
            "tag_ids": local_tag_ids,
            "links": details.get("links", []),
            "content_rating": details.get("content_rating"),
            "publication_demographic": details.get("publication_demographic"),
            "original_language": details.get("original_language"),
            "published_start_date": None,
            "published_end_date": None,
            "volumes": safe_int(details.get("last_volume")),
            "chapters": safe_int(details.get("last_chapter")),
            "added_at": datetime.utcnow(),
            "updated_at": datetime.utcnow(),
            "unread_at": datetime.utcnow() if init_status == "unread" else None,
            "reading_at": datetime.utcnow() if init_status == "reading" else None,
            "completed_at": datetime.utcnow() if init_status == "completed" else None,
            "dropped_at": datetime.utcnow() if init_status == "dropped" else None,
            "on_hold_at": datetime.utcnow() if init_status == "on_hold" else None,
            "plan_to_read_at": datetime.utcnow() if init_status == "plan_to_read" else None,
            "re_reading_at": datetime.utcnow() if init_status == "re_reading" else None,
        }

        await self._get_mangas_collection().insert_one(manga_doc)

        title = dex_data.title if hasattr(dex_data, "title") else details.get("title")
        await self.log_action(str(manga_id), "create", entity_title=title, note="Imported via MangaDex URL/Search")
        if dex_data.read_status != ReadStatus.UNREAD:
            await self.log_action(
                str(manga_id),
                "update_status",
                "read_status",
                ReadStatus.UNREAD,
                dex_data.read_status,
                entity_title=title,
                note=f"Set initial status to {dex_data.read_status}",
            )
        if dex_data.personal_rating is not None:
            await self.log_action(
                str(manga_id),
                "update_rating",
                "personal_rating",
                None,
                str(dex_data.personal_rating),
                entity_title=title,
                note=f"Set initial rating to {dex_data.personal_rating}",
            )

        # Step 6: Sync cover art, recommendations & tracker metadata
        yield {
            "step": "sync_assets",
            "message": "Fetching alternative covers, recommendations & tracker metadata...",
            "progress": 95,
        }
        try:
            from backend.services.cover_art_service import cover_art_service

            await cover_art_service.sync_covers_for_manga(str(manga_id))
        except Exception as e:
            logger.error(f"Failed to sync covers for newly imported manga {manga_id}: {e}")

        try:
            from backend.services.recommendation_service import recommendation_service

            await recommendation_service.sync_recommendations(str(manga_id))
        except Exception as e:
            logger.error(f"Failed to sync recommendations for newly imported manga {manga_id}: {e}")

        try:
            await self.enrich_manga_tracker_metadata(str(manga_id), force_refresh=True)
            refreshed_manga = await self._get_mangas_collection().find_one({"_id": manga_id})
            if refreshed_manga:
                manga_doc = refreshed_manga
        except Exception as e:
            logger.error(f"Failed to enrich tracker metadata for newly imported manga {manga_id}: {e}")

        if not (manga_doc.get("minio_cover_key") or minio_cover_key):
            try:
                ca = await self._get_mangas_collection().database.cover_arts.find_one({"manga_id": str(manga_id)})
                if ca and ca.get("minio_key"):
                    minio_cover_key = ca["minio_key"]
                    await self._get_mangas_collection().update_one(
                        {"_id": manga_id}, {"$set": {"minio_cover_key": minio_cover_key}}
                    )
                    manga_doc["minio_cover_key"] = minio_cover_key
            except Exception as e:
                logger.warning(f"Failed cover_arts fallback for streamed import manga {manga_id}: {e}")

        await delete_cache_pattern("analytics:*")
        effective_cover_key = manga_doc.get("minio_cover_key") or minio_cover_key
        manga_doc["cover_url"] = minio_service.get_presigned_url(effective_cover_key) if effective_cover_key else None

        yield {
            "step": "done",
            "message": f"Successfully imported '{details['title']}'!",
            "progress": 100,
            "manga": serialize_doc(manga_doc),
        }

    async def add_manga_manual(self, manual_data: MangaCreate, cover_file: Optional[bytes] = None) -> Dict[str, Any]:
        manga_id = ObjectId()
        minio_cover_key = None

        if cover_file:
            minio_cover_key = f"covers/{manga_id}.jpg"
            minio_service.upload_cover(minio_cover_key, cover_file)

        init_status = str(manual_data.read_status).lower()
        if init_status.startswith("readstatus."):
            init_status = init_status.split(".", 1)[1]

        resolved_creators = await self._resolve_manga_creators(
            author_str=manual_data.author,
            artist_str=manual_data.artist,
            existing_creators=[c.model_dump() for c in (manual_data.creators or [])],
        )

        manga_doc = {
            "_id": manga_id,
            "mangadex_id": None,
            "title": manual_data.title,
            "alt_titles": manual_data.alt_titles,
            "description": manual_data.description,
            "author": manual_data.author,
            "artist": manual_data.artist,
            "creators": resolved_creators,
            "year": manual_data.year,
            "status": manual_data.status,
            "minio_cover_key": minio_cover_key,
            "read_status": manual_data.read_status,
            "personal_rating": manual_data.personal_rating,
            "tag_ids": manual_data.tag_ids,
            "links": [link.dict() for link in manual_data.links],
            "content_rating": manual_data.content_rating,
            "publication_demographic": manual_data.publication_demographic,
            "original_language": manual_data.original_language,
            "published_start_date": manual_data.published_start_date,
            "published_end_date": manual_data.published_end_date,
            "volumes": manual_data.volumes,
            "chapters": manual_data.chapters,
            "added_at": datetime.utcnow(),
            "updated_at": datetime.utcnow(),
            "unread_at": datetime.utcnow() if init_status == "unread" else None,
            "reading_at": datetime.utcnow() if init_status == "reading" else None,
            "completed_at": datetime.utcnow() if init_status == "completed" else None,
            "dropped_at": datetime.utcnow() if init_status == "dropped" else None,
            "on_hold_at": datetime.utcnow() if init_status == "on_hold" else None,
            "plan_to_read_at": datetime.utcnow() if init_status == "plan_to_read" else None,
            "re_reading_at": datetime.utcnow() if init_status == "re_reading" else None,
        }

        await self._get_mangas_collection().insert_one(manga_doc)

        # Audit Log
        await self.log_action(str(manga_id), "create", entity_title=manual_data.title, note="Added manually")
        if manual_data.read_status != ReadStatus.UNREAD:
            await self.log_action(
                str(manga_id),
                "update_status",
                "read_status",
                ReadStatus.UNREAD,
                manual_data.read_status,
                entity_title=manual_data.title,
                note=f"Set initial status to {manual_data.read_status}",
            )
        if manual_data.personal_rating is not None:
            await self.log_action(
                str(manga_id),
                "update_rating",
                "personal_rating",
                None,
                str(manual_data.personal_rating),
                entity_title=manual_data.title,
                note=f"Set initial rating to {manual_data.personal_rating}",
            )

        manga_doc["cover_url"] = minio_service.get_presigned_url(minio_cover_key) if minio_cover_key else None
        return serialize_doc(manga_doc)

    async def update_manga(
        self, manga_id: str, update_data: MangaUpdate, new_cover_file: Optional[bytes] = None
    ) -> Optional[Dict[str, Any]]:
        if not ObjectId.is_valid(manga_id):
            return None

        coll = self._get_mangas_collection()
        existing = await coll.find_one({"_id": ObjectId(manga_id)})
        if not existing:
            return None

        manga_title = existing.get("title")
        update_dict = {}
        data = update_data.dict(exclude_unset=True)

        # Log fields that are changing
        for field, new_val in data.items():
            old_val = existing.get(field)
            if old_val != new_val:
                update_dict[field] = new_val

                # Create audit log entries for key updates
                if field == "read_status":
                    await self.log_action(
                        manga_id,
                        "update_status",
                        "read_status",
                        str(old_val),
                        str(new_val),
                        entity_title=manga_title,
                        note=f"Changed status from {old_val} to {new_val}",
                    )
                    new_status_str = str(new_val).lower()
                    if new_status_str.startswith("readstatus."):
                        new_status_str = new_status_str.split(".", 1)[1]
                    status_field = f"{new_status_str}_at"
                    update_dict[status_field] = datetime.utcnow()
                elif field == "personal_rating":
                    old_rating_str = str(old_val) if old_val is not None else "Not rated"
                    await self.log_action(
                        manga_id,
                        "update_rating",
                        "personal_rating",
                        str(old_val),
                        str(new_val),
                        entity_title=manga_title,
                        note=f"Changed rating from {old_rating_str} to {new_val}",
                    )
                else:
                    await self.log_action(
                        manga_id,
                        "update_metadata",
                        field,
                        str(old_val),
                        str(new_val),
                        entity_title=manga_title,
                        note=f"Updated {field}",
                    )

        # Handle cover file upload
        if new_cover_file:
            existing_cover_key = existing.get("minio_cover_key")
            if not existing_cover_key or str(existing_cover_key).startswith("cover-arts/"):
                minio_cover_key = f"covers/{manga_id}.jpg"
            else:
                minio_cover_key = existing_cover_key
            minio_service.upload_cover(minio_cover_key, new_cover_file)
            update_dict["minio_cover_key"] = minio_cover_key
            await self.log_action(
                manga_id,
                "update_cover",
                "minio_cover_key",
                existing.get("minio_cover_key"),
                minio_cover_key,
                entity_title=manga_title,
                note="Updated cover art image",
            )

        if not update_dict and not new_cover_file:
            if existing.get("minio_cover_key"):
                existing["cover_url"] = minio_service.get_presigned_url(existing["minio_cover_key"])
            return serialize_doc(existing)

        if "author" in update_dict or "artist" in update_dict:
            if "creators" not in update_dict:
                update_dict["creators"] = await self._resolve_manga_creators(
                    author_str=update_dict.get("author", existing.get("author")),
                    artist_str=update_dict.get("artist", existing.get("artist")),
                    existing_creators=existing.get("creators") or [],
                )

        update_dict["updated_at"] = datetime.utcnow()
        await coll.update_one({"_id": ObjectId(manga_id)}, {"$set": update_dict})
        await delete_cache(f"manga:detail:{manga_id}")
        await delete_cache_pattern("analytics:*")

        updated_doc = await coll.find_one({"_id": ObjectId(manga_id)})
        if updated_doc.get("minio_cover_key"):
            updated_doc["cover_url"] = minio_service.get_presigned_url(updated_doc["minio_cover_key"])
        return serialize_doc(updated_doc)

    async def delete_manga(self, manga_id: str) -> bool:
        if not ObjectId.is_valid(manga_id):
            return False

        coll = self._get_mangas_collection()
        existing = await coll.find_one({"_id": ObjectId(manga_id)})
        if not existing:
            return False

        from backend.services.chapter_service import chapter_service

        db = get_db()
        await cancel_source_jobs(db, {"manga_id": manga_id})
        async for chapter in db.chapters.find({"manga_id": manga_id}, {"_id": 1}):
            await chapter_service.delete_chapter(str(chapter["_id"]))

        # Keep cover metadata until every object deletion succeeds, making retry possible.
        cover_keys = {existing["minio_cover_key"]} if existing.get("minio_cover_key") else set()
        cursor = db.cover_arts.find({"manga_id": manga_id})
        async for doc in cursor:
            if doc.get("minio_key"):
                cover_keys.add(doc["minio_key"])
        for key in sorted(cover_keys):
            if await source_object_is_shared(db, key, manga_id=existing["_id"]):
                continue
            if not await asyncio.to_thread(minio_service.delete_cover, key):
                raise DeletionStorageError("Không xóa được ảnh bìa trong kho lưu trữ; hãy thử lại.")
        await db.cover_arts.delete_many({"manga_id": manga_id})
        await delete_vision_metadata(db, {"manga_id": manga_id})
        from backend.services.semantic.store import cascade as semantic_cascade

        await semantic_cascade.delete_for_manga(db, manga_id)
        await db.reading_progress.delete_many({"manga_id": manga_id})

        # Delete recommendations
        await db.manga_recommendations.delete_many({"manga_id": manga_id})

        # Delete external reviews
        if hasattr(db, "external_reviews"):
            await db.external_reviews.delete_many({"manga_id": manga_id})

        # Delete reviews (or soft delete)
        await get_db().reviews.update_many(
            {"manga_id": manga_id}, {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
        )

        # Record deletion in audit log before removing
        await audit_service.log_event(
            entity_type="manga",
            entity_id=manga_id,
            action="delete",
            entity_title=existing.get("title"),
            note=f"Deleted manga: {existing.get('title')}",
            details={"mangadex_id": existing.get("mangadex_id"), "author": existing.get("author")},
        )

        # Delete manga
        await coll.delete_one({"_id": ObjectId(manga_id)})
        await delete_cache(f"manga:detail:{manga_id}")
        await delete_cache(f"reviews:manga:{manga_id}")
        await delete_cache_pattern("analytics:*")

        # Note: We preserve audit logs so historical operations remain trackable.
        return True

    async def sync_manga_metadata(self, manga_id: str) -> Optional[Dict[str, Any]]:
        if not ObjectId.is_valid(manga_id):
            return None

        coll = self._get_mangas_collection()
        manga = await coll.find_one({"_id": ObjectId(manga_id)})
        if not manga or not manga.get("mangadex_id"):
            return manga  # Can't sync if manual

        details = await mangadex_service.get_manga_details(manga["mangadex_id"])
        if not details:
            logger.warning(f"Could not fetch details from MangaDex for sync: {manga['mangadex_id']}")
            raise MangaDexSyncError(f"Could not fetch details from MangaDex for {manga['mangadex_id']}")

        # Proactively sync creators
        from backend.services.creator_service import creator_service

        for author_meta in details.get("authors_meta", []):
            try:
                await creator_service.sync_creator_by_dex_id(author_meta["id"])
            except Exception as e:
                logger.error(f"Failed to sync creator {author_meta['id']}: {e}")
        for artist_meta in details.get("artists_meta", []):
            try:
                await creator_service.sync_creator_by_dex_id(artist_meta["id"])
            except Exception as e:
                logger.error(f"Failed to sync creator {artist_meta['id']}: {e}")

        # Resolve tags
        local_tag_ids = list(manga.get("tag_ids", []))
        tags_coll = self._get_tags_collection()
        tags_from_details = details.get("tags", [])
        mangadex_ids = [t["mangadex_id"] for t in tags_from_details if t.get("mangadex_id")]

        # Batch fetch all existing tags
        existing_tags = {}
        if mangadex_ids:
            cursor = tags_coll.find({"mangadex_id": {"$in": mangadex_ids}})
            async for doc in cursor:
                existing_tags[doc["mangadex_id"]] = doc

        for t in tags_from_details:
            tag_doc = existing_tags.get(t["mangadex_id"])
            if not tag_doc:
                new_tag = {
                    "mangadex_id": t["mangadex_id"],
                    "source": "mangadex",
                    "name": t["name"],
                    "group": t["group"],
                    "description": t["description"],
                    "color": get_tag_default_color(t["name"].get("en", "")),
                    "created_at": datetime.utcnow(),
                }
                res = await tags_coll.insert_one(new_tag)
                local_tag_ids.append(str(res.inserted_id))
            else:
                tag_id_str = str(tag_doc["_id"])
                if tag_id_str not in local_tag_ids:
                    local_tag_ids.append(tag_id_str)

        locks = manga.get("metadata_locks") or {}
        cover_locked = bool(locks.get("minio_cover_key", False) or locks.get("cover_url", False))

        # Download & update cover (never overwrite an unrelated/old cover-arts/{id}/{cover_id}.jpg asset)
        default_cover_key = f"covers/{manga_id}.jpg"
        existing_cover_key = manga.get("minio_cover_key")
        if cover_locked:
            minio_cover_key = existing_cover_key
        else:
            cover_id = details.get("cover_id")
            if cover_id and manga.get("mangadex_id"):
                target_cover_key = f"cover-arts/{manga['mangadex_id']}/{cover_id}.jpg"
            elif existing_cover_key and not str(existing_cover_key).startswith("cover-arts/"):
                target_cover_key = existing_cover_key
            else:
                target_cover_key = default_cover_key

            cover_url = details.get("cover_url")
            minio_cover_key = existing_cover_key
            if cover_url:
                cover_bytes = await mangadex_service.download_cover_with_fallback(cover_url)
                if cover_bytes:
                    minio_service.upload_cover(target_cover_key, cover_bytes)
                    minio_cover_key = target_cover_key
                elif not existing_cover_key and minio_service.object_exists(default_cover_key):
                    minio_cover_key = default_cover_key
            elif not existing_cover_key and minio_service.object_exists(default_cover_key):
                minio_cover_key = default_cover_key

        existing_alts = manga.get("alt_titles") or []
        new_alts = details.get("alt_titles") or []
        merged_alts = list(existing_alts)
        for alt in new_alts:
            if alt not in merged_alts:
                merged_alts.append(alt)

        provenance = dict(manga.get("metadata_provenance") or {})
        now_iso = datetime.now(timezone.utc).isoformat()

        resolved_creators = await self._resolve_manga_creators(
            author_str=details["author"] if not locks.get("author", False) else manga.get("author"),
            artist_str=details["artist"] if not locks.get("artist", False) else manga.get("artist"),
            authors_meta=details.get("authors_meta") if not locks.get("author", False) else None,
            artists_meta=details.get("artists_meta") if not locks.get("artist", False) else None,
            existing_creators=manga.get("creators") or [],
        )

        candidate_updates = {
            "title": details["title"],
            "alt_titles": merged_alts,
            "description": details["description"],
            "author": details["author"],
            "artist": details["artist"],
            "creators": resolved_creators,
            "year": details["year"],
            "status": details["status"],
            "tag_ids": local_tag_ids,
            "links": details.get("links", []),
            "minio_cover_key": minio_cover_key,
            "content_rating": details.get("content_rating"),
            "publication_demographic": details.get("publication_demographic"),
            "original_language": details.get("original_language"),
            "volumes": safe_int(details.get("last_volume"))
            if safe_int(details.get("last_volume")) is not None
            else manga.get("volumes"),
            "chapters": safe_int(details.get("last_chapter"))
            if safe_int(details.get("last_chapter")) is not None
            else manga.get("chapters"),
        }

        update_fields: Dict[str, Any] = {
            "updated_at": datetime.utcnow(),
            "metadata_revision": manga.get("metadata_revision", 1) + 1,
        }

        for k, v in candidate_updates.items():
            if locks.get(k, False) or (k == "minio_cover_key" and cover_locked):
                # Field is locked by user: keep existing value
                update_fields[k] = manga.get(k)
            else:
                update_fields[k] = v
                provenance[k] = {
                    "source": "mangadex",
                    "source_work_id": manga["mangadex_id"],
                    "updated_at": now_iso,
                }

        update_fields["metadata_provenance"] = provenance

        await coll.update_one({"_id": ObjectId(manga_id)}, {"$set": update_fields})
        await self.log_action(manga_id, "sync_metadata", note="Synced metadata from MangaDex")
        await delete_cache(f"manga:detail:{manga_id}")
        await delete_cache_pattern("analytics:*")

        # Also enrich tracker metadata
        try:
            await self.enrich_manga_tracker_metadata(manga_id, force_refresh=True)
        except Exception as e:
            logger.error(f"Failed to enrich tracker metadata during sync for {manga_id}: {e}")

        synced_manga = await coll.find_one({"_id": ObjectId(manga_id)})

        # Fallback to MangaDex aggregate counts for completed series if volumes/chapters are still missing
        if synced_manga and synced_manga.get("status") == "completed":
            need_vol = synced_manga.get("volumes") is None and not locks.get("volumes", False)
            need_chap = synced_manga.get("chapters") is None and not locks.get("chapters", False)
            if need_vol or need_chap:
                try:
                    agg_vol, agg_chap = await mangadex_service.get_manga_aggregate_counts(manga["mangadex_id"])
                    agg_updates: Dict[str, Any] = {}
                    if need_vol and agg_vol is not None:
                        agg_updates["volumes"] = agg_vol
                    if need_chap and agg_chap is not None:
                        agg_updates["chapters"] = agg_chap
                    if agg_updates:
                        await coll.update_one({"_id": ObjectId(manga_id)}, {"$set": agg_updates})
                        await delete_cache(f"manga:detail:{manga_id}")
                        await delete_cache_pattern("analytics:*")
                        synced_manga = await coll.find_one({"_id": ObjectId(manga_id)})
                except Exception as agg_err:
                    logger.warning(f"Failed aggregate fallback for {manga_id}: {agg_err}")

        if synced_manga.get("minio_cover_key"):
            synced_manga["cover_url"] = minio_service.get_presigned_url(synced_manga["minio_cover_key"])
        elif minio_service.object_exists(default_cover_key):
            synced_manga["minio_cover_key"] = default_cover_key
            await coll.update_one({"_id": ObjectId(manga_id)}, {"$set": {"minio_cover_key": default_cover_key}})
            await delete_cache(f"manga:detail:{manga_id}")
            synced_manga["cover_url"] = minio_service.get_presigned_url(default_cover_key)
        elif synced_manga.get("mangadex_id"):
            recovered_url = await self._try_recover_cover(str(synced_manga["_id"]), synced_manga["mangadex_id"])
            if recovered_url:
                synced_manga["cover_url"] = recovered_url
                synced_manga["minio_cover_key"] = default_cover_key

        if not synced_manga.get("cover_url"):
            # Check if any cover art was already synced for this manga
            ca = await self._get_mangas_collection().database.cover_arts.find_one({"manga_id": manga_id})
            if ca and ca.get("minio_key"):
                synced_manga["minio_cover_key"] = ca["minio_key"]
                await coll.update_one({"_id": ObjectId(manga_id)}, {"$set": {"minio_cover_key": ca["minio_key"]}})
                await delete_cache(f"manga:detail:{manga_id}")
                synced_manga["cover_url"] = minio_service.get_presigned_url(ca["minio_key"])

        return serialize_doc(synced_manga)

    async def enrich_manga_tracker_metadata(
        self, manga_id: str, force_refresh: bool = False
    ) -> Optional[Dict[str, Any]]:
        """
        Fetch external tracker metadata (AniList, MyAnimeList) and enrich manga document.
        Respects 7 days caching unless force_refresh=True.
        Auto fills published_start_date and published_end_date if missing.
        """
        if not ObjectId.is_valid(manga_id):
            return None
        coll = self._get_mangas_collection()
        manga = await coll.find_one({"_id": ObjectId(manga_id)})
        if not manga:
            return None

        # 7-day cache check if not force_refresh
        if not force_refresh and manga.get("tracker_metadata"):
            fetched_at_str = manga["tracker_metadata"].get("fetched_at")
            if fetched_at_str:
                try:
                    fetched_at = datetime.fromisoformat(fetched_at_str.replace("Z", "+00:00"))
                    now = datetime.now(timezone.utc)
                    if (now - fetched_at).days < 7:
                        logger.info(f"Tracker metadata for {manga_id} is fresh (< 7 days old). Skipping fetch.")
                        if manga.get("minio_cover_key"):
                            manga["cover_url"] = minio_service.get_presigned_url(manga["minio_cover_key"])
                        return serialize_doc(manga)
                except Exception as e:
                    logger.warning(f"Error parsing tracker_metadata timestamp: {e}")

        links = manga.get("links", [])
        if not links:
            if manga.get("minio_cover_key"):
                manga["cover_url"] = minio_service.get_presigned_url(manga["minio_cover_key"])
            return serialize_doc(manga)

        try:
            tracker_data = await fetch_tracker_metadata(links)
            if tracker_data:
                combined = tracker_data.get("combined", {})
                update_payload: Dict[str, Any] = {
                    "tracker_metadata": tracker_data,
                    "updated_at": datetime.now(timezone.utc),
                }

                locks = manga.get("metadata_locks") or {}

                # Auto fill start/end dates and volumes/chapters if currently missing (respecting user locks)
                if (
                    not manga.get("published_start_date")
                    and combined.get("published_start_date")
                    and not locks.get("published_start_date")
                ):
                    update_payload["published_start_date"] = combined["published_start_date"]
                if (
                    not manga.get("published_end_date")
                    and combined.get("published_end_date")
                    and not locks.get("published_end_date")
                ):
                    update_payload["published_end_date"] = combined["published_end_date"]

                combined_vols = safe_int(combined.get("volumes"))
                if manga.get("volumes") is None and combined_vols is not None and not locks.get("volumes"):
                    update_payload["volumes"] = combined_vols

                combined_chaps = safe_int(combined.get("chapters"))
                if manga.get("chapters") is None and combined_chaps is not None and not locks.get("chapters"):
                    update_payload["chapters"] = combined_chaps

                # Enrich with extended MAL metadata if MAL ID exists
                mal_id = None
                if tracker_data.get("mal") and isinstance(tracker_data["mal"], dict):
                    mal_id = tracker_data["mal"].get("id")
                if not mal_id:
                    from backend.services.mal_enrichment_service import extract_mal_id

                    mal_id = extract_mal_id(links)

                if mal_id:
                    try:
                        from backend.services.mal_enrichment_service import (
                            apply_extended_mal_metadata_to_manga,
                            fetch_mal_manga_page_html,
                            parse_mal_manga_info_html,
                        )

                        info_html = await fetch_mal_manga_page_html(str(mal_id))
                        if info_html:
                            extended_meta = parse_mal_manga_info_html(info_html, str(mal_id))
                            ext_update = apply_extended_mal_metadata_to_manga(
                                manga, extended_meta, apply_empty_fields=True
                            )
                            for k, v in ext_update.items():
                                if k.startswith("tracker_metadata."):
                                    subkey = k.split(".", 1)[1]
                                    update_payload["tracker_metadata"][subkey] = v
                                else:
                                    update_payload[k] = v
                    except Exception as mal_err:
                        logger.warning(f"Error enriching extended MAL metadata for {manga_id}: {mal_err}")

                await coll.update_one({"_id": ObjectId(manga_id)}, {"$set": update_payload})
                await self.log_action(manga_id, "enrich_trackers", note="Enriched metadata from external trackers")
                await delete_cache(f"manga:detail:{manga_id}")
                await delete_cache_pattern("analytics:*")

                manga = await coll.find_one({"_id": ObjectId(manga_id)})
        except Exception as e:
            logger.error(f"Failed to enrich tracker metadata for manga {manga_id}: {e}")

        if manga and manga.get("minio_cover_key"):
            manga["cover_url"] = minio_service.get_presigned_url(manga["minio_cover_key"])
        return serialize_doc(manga)

    async def get_manga_history(self, manga_id: str) -> List[Dict[str, Any]]:
        return await audit_service.get_entity_history(manga_id)


manga_service = MangaService()
