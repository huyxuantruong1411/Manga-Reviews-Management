"""Reusable MongoDB manga query clause builder extracted without behavior change from MangaService.get_mangas."""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional

from backend.database.connection import get_db
from backend.services.creator_service import deterministic_creator_uuid

logger = logging.getLogger(__name__)


def build_creator_match_clause(field: str, names: List[str]) -> Optional[Dict[str, Any]]:
    """Match exact creator names inside comma-separated author/artist fields."""
    or_clauses: List[Dict[str, Any]] = []
    for name in names:
        stripped = name.strip()
        if not stripped:
            continue
        escaped = re.escape(stripped)
        pattern = f"(^|,\\s*){escaped}(\\s*,|$)"
        or_clauses.append({field: {"$regex": pattern, "$options": "i"}})
    if or_clauses:
        return {"$or": or_clauses}
    return None


def build_metadata_filter_clauses(
    *,
    tags: Optional[List[str]] = None,
    exclude_tags: Optional[List[str]] = None,
    tag_mode: str = "all",
    content_ratings: Optional[List[str]] = None,
    demographics: Optional[List[str]] = None,
    statuses: Optional[List[str]] = None,
    original_languages: Optional[List[str]] = None,
    rating_min: Optional[float] = None,
    rating_max: Optional[float] = None,
    year: Optional[str] = None,
    year_start: Optional[str] = None,
    year_end: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Build reusable metadata clauses shared by library filtering and PoolFilterService."""
    clauses: List[Dict[str, Any]] = []

    tag_clause: Dict[str, Any] = {}
    if tags:
        if tag_mode == "any":
            tag_clause["$in"] = tags
        else:
            tag_clause["$all"] = tags
    if exclude_tags:
        tag_clause["$nin"] = exclude_tags
    if tag_clause:
        clauses.append({"tag_ids": tag_clause})

    if content_ratings:
        clauses.append({"content_rating": {"$in": content_ratings}})
    if demographics:
        clauses.append({"publication_demographic": {"$in": demographics}})
    if statuses:
        clauses.append({"status": {"$in": statuses}})
    if original_languages:
        clauses.append({"original_language": {"$in": original_languages}})

    if rating_min is not None or rating_max is not None:
        rating_query: Dict[str, Any] = {}
        if rating_min is not None:
            rating_query["$gte"] = rating_min
        if rating_max is not None:
            rating_query["$lte"] = rating_max
        clauses.append({"personal_rating": rating_query})

    if year and year != "N/A":
        clauses.append({"year": year})
    else:
        year_clause: Dict[str, Any] = {}
        if year_start:
            year_clause["$gte"] = year_start
        if year_end:
            year_clause["$lte"] = year_end
        if year_clause:
            year_clause["$regex"] = "^[0-9]{4}$"
            clauses.append({"year": year_clause})

    return clauses


async def build_library_manga_query(
    *,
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
    db: Any = None,
) -> Dict[str, Any]:
    """Construct the exact MongoDB query dict used by MangaService.get_mangas."""
    clauses: List[Dict[str, Any]] = []

    if search:
        escaped = re.escape(search)
        full_match = {
            "$or": [
                {"title": {"$regex": escaped, "$options": "i"}},
                {"alt_titles": {"$regex": escaped, "$options": "i"}},
                {"author": {"$regex": escaped, "$options": "i"}},
                {"artist": {"$regex": escaped, "$options": "i"}},
            ]
        }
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

    status_include: List[str] = []
    if read_status:
        status_include.append(read_status)
    if read_statuses:
        status_include.extend(read_statuses)
    status_include = list({s for s in status_include if s})

    if status_include:
        clauses.append({"read_status": {"$in": status_include}})
    if exclude_read_statuses:
        clauses.append({"read_status": {"$nin": exclude_read_statuses}})

    if is_manual is True:
        clauses.append({"$or": [{"mangadex_id": None}, {"mangadex_id": ""}]})
    elif is_manual is False:
        clauses.append({"mangadex_id": {"$nin": [None, ""]}})

    clauses.extend(
        build_metadata_filter_clauses(
            tags=tags,
            exclude_tags=exclude_tags,
            tag_mode=tag_mode,
            content_ratings=content_ratings,
            demographics=demographics,
            statuses=statuses,
            original_languages=original_languages,
            rating_min=rating_min,
            rating_max=rating_max,
            year=year,
            year_start=year_start,
            year_end=year_end,
        )
    )

    all_authors: List[str] = []
    if author:
        all_authors.append(author)
    if authors:
        all_authors.extend(authors)
    all_authors = list({a.strip() for a in all_authors if a and a.strip()})

    all_artists: List[str] = []
    if artist:
        all_artists.append(artist)
    if artists:
        all_artists.extend(artists)
    all_artists = list({a.strip() for a in all_artists if a and a.strip()})

    if creator_id and creator_id.strip():
        clean_cid = creator_id.strip()
        id_match_or: List[Dict[str, Any]] = [
            {"creators.creator_id": clean_cid},
            {"creators.mangadex_id": clean_cid},
        ]
        fallback_names: List[str] = list(set(all_authors + all_artists))
        try:
            active_db = db if db is not None else get_db()
            creator_doc = await active_db.creators.find_one(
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
                det_uuid = deterministic_creator_uuid(cname)
                if det_uuid != clean_cid:
                    homonym_count = await active_db.creators.count_documents(
                        {"name": {"$regex": f"^{re.escape(cname)}$", "$options": "i"}}
                    )
                    if homonym_count <= 1:
                        id_match_or.append({"creators.creator_id": det_uuid})
        except Exception as e:
            logger.warning(f"Failed to lookup creator name for creator_id={clean_cid}: {e}")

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

    if not clauses:
        return {}
    if len(clauses) == 1:
        return clauses[0]
    return {"$and": clauses}
