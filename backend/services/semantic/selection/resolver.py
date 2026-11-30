"""Deterministic multi-mode Selection DSL resolver (05 §1–9, 09 §4)."""

from __future__ import annotations

import math
import random
from collections import defaultdict
from typing import Any

from bson import ObjectId

from backend.core.redis import get_cache, set_cache
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.selection.context_policy import expand_sequence_context_pages, summarize_context_counts
from backend.services.semantic.selection.eligibility import partition_page_eligibility
from backend.services.semantic.selection.spec import SpecValidationError, normalize_and_hash_spec
from backend.services.semantic.store.artifact_store import get_collection


class SelectionError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        hint: str = "",
        data: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.hint = hint
        self.data = data or {}


def _chapter_matches_selector(chap: dict[str, Any], sel: dict[str, Any]) -> bool:
    mode = sel.get("mode", "all")
    if mode == "all":
        return True
    if mode == "ids":
        ids = {str(x) for x in sel.get("ids", [])}
        return str(chap["_id"]) in ids
    if mode == "range":
        cnum = chap.get("chapter_numeric")
        if cnum is None:
            return False
        return float(sel["from"]) <= float(cnum) <= float(sel["to"])
    if mode == "numbers":
        vals = {str(x) for x in sel.get("values", [])}
        return str(chap.get("chapter_number", "")) in vals
    if mode == "volumes":
        vals = {str(x) for x in sel.get("values", [])}
        return str(chap.get("volume", "")) in vals
    if mode == "language":
        vals = {str(x).lower() for x in sel.get("values", [])}
        return str(chap.get("language", "")).lower() in vals
    if mode == "group":
        vals = {str(x).lower() for x in sel.get("values", [])}
        return str(chap.get("scanlation_group", "")).lower() in vals
    return False


def _select_pages_in_chapter(
    ordered_pages: list[dict[str, Any]],
    sel: dict[str, Any],
    *,
    chapter_id: str,
) -> list[dict[str, Any]]:
    mode = sel.get("mode", "all")
    if mode == "all":
        return ordered_pages
    if mode == "numbers":
        vals = {int(x) for x in sel.get("values", [])}
        return [p for p in ordered_pages if int(p.get("page_number", 0) or 0) in vals]
    if mode == "ranges":
        ranges = sel.get("values", [])
        return [
            p for p in ordered_pages if any(int(r[0]) <= int(p.get("page_number", 0) or 0) <= int(r[1]) for r in ranges)
        ]
    if mode == "first_n":
        return ordered_pages[: int(sel["n"])]
    if mode == "last_n":
        n = int(sel["n"])
        return ordered_pages[-n:] if n > 0 else []
    if mode == "every_nth":
        step = max(1, int(sel["n"]))
        offset = max(0, int(sel.get("offset", 0)))
        return [p for idx, p in enumerate(ordered_pages) if (idx - offset) >= 0 and (idx - offset) % step == 0]
    if mode == "random":
        n = min(len(ordered_pages), max(0, int(sel["n"])))
        seed = int(sel.get("seed", 42))
        rng = random.Random(f"{seed}:{chapter_id}")
        picked_idxs = sorted(rng.sample(range(len(ordered_pages)), k=n)) if n > 0 else []
        return [ordered_pages[i] for i in picked_idxs]
    return ordered_pages


def _apply_filters_in_batch(
    uids: list[str],
    cur_map: dict[str, dict[str, Any]],
    head_map: dict[tuple[str, str], dict[str, Any]],
    page_meta_map: dict[str, dict[str, Any]],
    filters: dict[str, Any],
) -> list[str]:
    if not filters:
        return uids

    out: list[str] = []
    status_in = set(filters.get("status_in") or [])
    status_not_in = set(filters.get("status_not_in") or [])
    flags_any = set(filters.get("flags_any") or [])
    flags_none = set(filters.get("flags_none") or [])
    has_text = filters.get("has_text")
    panel_between = filters.get("panel_count_between")
    lang_in = {x.lower() for x in (filters.get("language_in") or [])}
    min_short = filters.get("min_short_side")
    extracted = filters.get("extracted")
    excl_dups = filters.get("exclude_duplicates")

    for uid in uids:
        meta = page_meta_map.get(uid, {})
        doc = cur_map.get(uid) or {}
        eff_st = str(doc.get("effective_status", doc.get("status", "PENDING")))
        if status_in and eff_st not in status_in:
            continue
        if status_not_in and eff_st in status_not_in:
            continue
        flags = set(doc.get("flags") or [])
        if flags_any and not (flags & flags_any):
            continue
        if flags_none and (flags & flags_none):
            continue
        if lang_in and str(meta.get("language", "")).lower() not in lang_in:
            continue
        if min_short is not None:
            img = doc.get("image") or {}
            w = int(img.get("width") or meta.get("width") or 0)
            h = int(img.get("height") or meta.get("height") or 0)
            if min(w, h) < int(min_short):
                continue
        if has_text is not None:
            tier2 = doc.get("tier2") or {}
            char_cnt = int((tier2.get("ocr_lexicon") or {}).get("char_count", 0) or 0)
            has_ocr_head = ("txt.ocr" if (uid, "txt.ocr") in head_map else None) is not None
            actual_has_text = char_cnt > 0 or has_ocr_head
            if bool(has_text) != actual_has_text:
                continue
        if panel_between is not None:
            pcnt = ((doc.get("tier2") or {}).get("layout") or {}).get("panel_count")
            if pcnt is None or not (int(panel_between[0]) <= int(pcnt) <= int(panel_between[1])):
                continue
        if excl_dups and (doc.get("dedup") or {}).get("is_dup_in_chapter"):
            continue
        if isinstance(extracted, dict):
            s_key = str(extracted["stage_key"])
            want = str(extracted["state"])
            head = head_map.get((uid, s_key))
            actual_state = "missing" if head is None else ("stale" if head.get("is_stale") else "has_current")
            if actual_state != want:
                continue
        out.append(uid)
    return out


class SelectionResolver:
    """Fast, deterministic resolver translating `selection_spec` v1 into partitioned preview & page lists."""

    def __init__(
        self,
        *,
        db: Any,
        minio_svc: Any | None = None,
        sem_settings: SemanticSettings | None = None,
    ) -> None:
        self.db = db
        self.minio = minio_svc
        self.sem = sem_settings or get_semantic_settings()

    async def _load_manga_titles(self, manga_ids: list[str]) -> tuple[dict[str, str], list[str]]:
        mangas_col = get_collection(self.db, "mangas")
        titles: dict[str, str] = {}
        unknown: list[str] = []
        if mangas_col is None or not manga_ids:
            return titles, list(manga_ids)

        candidates: list[Any] = []
        for mid in manga_ids:
            candidates.append(mid)
            if ObjectId.is_valid(mid):
                candidates.append(ObjectId(mid))
        async for mdoc in mangas_col.find({"_id": {"$in": candidates}}, {"_id": 1, "title": 1}):
            titles[str(mdoc["_id"])] = str(mdoc.get("title") or mdoc["_id"])

        for mid in manga_ids:
            if mid not in titles:
                unknown.append(mid)
        return titles, unknown

    async def _batch_fetch_curation_and_heads(
        self, page_uids: list[str]
    ) -> tuple[dict[str, dict[str, Any]], dict[tuple[str, str], dict[str, Any]]]:
        cur_col = get_collection(self.db, "sf_page_curation")
        heads_col = get_collection(self.db, "sf_feature_heads")
        cur_map: dict[str, dict[str, Any]] = {}
        head_map: dict[tuple[str, str], dict[str, Any]] = {}

        if not page_uids:
            return cur_map, head_map

        for i in range(0, len(page_uids), 1000):
            batch = page_uids[i : i + 1000]
            if cur_col is not None:
                async for doc in cur_col.find(
                    {"page_uid": {"$in": batch}},
                    {
                        "page_uid": 1,
                        "status": 1,
                        "effective_status": 1,
                        "effective_eligible": 1,
                        "eligibility_source": 1,
                        "flags": 1,
                        "reasons": 1,
                        "override": 1,
                        "is_stale": 1,
                        "stale_reason": 1,
                        "image": 1,
                        "dedup": 1,
                        "tier2.layout.panel_count": 1,
                        "tier2.ocr_lexicon.char_count": 1,
                    },
                ):
                    cur_map[str(doc["page_uid"])] = doc
            if heads_col is not None:
                async for hdoc in heads_col.find(
                    {"subject_type": "page", "subject_id": {"$in": batch}},
                    {
                        "subject_id": 1,
                        "stage_key": 1,
                        "feature_id": 1,
                        "idempotency_key": 1,
                        "is_stale": 1,
                        "version": 1,
                    },
                ):
                    head_map[(str(hdoc["subject_id"]), str(hdoc["stage_key"]))] = hdoc

        return cur_map, head_map

    async def _resolve_block(
        self,
        block: dict[str, Any],
        *,
        strict: bool,
        manga_titles_cache: dict[str, str],
        unknown_mangas: set[str],
        visited_sets: set[str],
        missing_uids: set[str] | None = None,
    ) -> dict[str, dict[str, Any]]:
        btype = block.get("type")
        chapters_col = get_collection(self.db, "chapters")
        out: dict[str, dict[str, Any]] = {}

        if btype == "manga":
            req_mids = [str(m) for m in block.get("manga_ids", [])]
            titles, missing_mids = await self._load_manga_titles(req_mids)
            manga_titles_cache.update(titles)
            if missing_mids:
                unknown_mangas.update(missing_mids)
                if strict:
                    raise SelectionError(
                        404,
                        "UNKNOWN_MANGA_IDS",
                        f"Không tìm thấy bộ manga: {', '.join(missing_mids)}",
                        data={"unknown_manga_ids": missing_mids},
                    )
            found_mids = [m for m in req_mids if m not in missing_mids]
            if not found_mids or chapters_col is None:
                return out

            chap_sel = block.get("chapters") or {"mode": "all"}
            page_sel = block.get("pages") or {"mode": "all"}
            filters = block.get("filters") or {}

            chap_query: dict[str, Any] = {"manga_id": {"$in": found_mids}}
            if chap_sel.get("mode") == "range":
                chap_query["chapter_numeric"] = {"$gte": float(chap_sel["from"]), "$lte": float(chap_sel["to"])}
            elif chap_sel.get("mode") == "language":
                chap_query["language"] = {"$in": [str(x) for x in chap_sel.get("values", [])]}

            chap_docs = (
                await chapters_col.find(
                    chap_query,
                    {
                        "_id": 1,
                        "manga_id": 1,
                        "chapter_number": 1,
                        "chapter_numeric": 1,
                        "volume": 1,
                        "language": 1,
                        "scanlation_group": 1,
                        "created_at": 1,
                        "pages": 1,
                    },
                )
                .sort([("manga_id", 1), ("chapter_numeric", 1)])
                .to_list(length=50000)
            )

            candidate_uids: list[str] = []
            page_meta_map: dict[str, dict[str, Any]] = {}
            for ch in chap_docs:
                if not _chapter_matches_selector(ch, chap_sel):
                    continue
                cid = str(ch["_id"])
                mid = str(ch.get("manga_id", ""))
                cnum = float(ch.get("chapter_numeric") if ch.get("chapter_numeric") is not None else 0.0)
                lang = str(ch.get("language") or "")
                created_at = ch.get("created_at")
                raw_pages = [p for p in (ch.get("pages") or []) if isinstance(p, dict)]
                # Dedup malformed duplicate page_uids in legacy data if present
                seen_ch_uids: set[str] = set()
                ordered_pages = []
                for idx, p in enumerate(sorted(raw_pages, key=lambda x: int(x.get("page_number", 0) or 0))):
                    uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}")
                    if uid in seen_ch_uids:
                        continue
                    seen_ch_uids.add(uid)
                    ordered_pages.append(
                        {**p, "page_uid": uid, "page_number": int(p.get("page_number", idx + 1) or (idx + 1))}
                    )

                picked = _select_pages_in_chapter(ordered_pages, page_sel, chapter_id=cid)
                for p in picked:
                    uid = p["page_uid"]
                    if uid not in page_meta_map:
                        candidate_uids.append(uid)
                        page_meta_map[uid] = {
                            "page_uid": uid,
                            "manga_id": mid,
                            "manga_title": manga_titles_cache.get(mid, mid),
                            "chapter_id": cid,
                            "chapter_numeric": cnum,
                            "chapter_number": str(ch.get("chapter_number", "")),
                            "page_number": int(p["page_number"]),
                            "object_key": p.get("object_key", ""),
                            "width": p.get("width"),
                            "height": p.get("height"),
                            "language": lang,
                            "created_at": created_at,
                        }

            if filters and candidate_uids:
                cur_map, head_map = await self._batch_fetch_curation_and_heads(candidate_uids)
                filtered_uids = _apply_filters_in_batch(candidate_uids, cur_map, head_map, page_meta_map, filters)
                return {uid: page_meta_map[uid] for uid in filtered_uids}
            return page_meta_map

        if btype == "page_uids":
            ids = [str(x) for x in block.get("ids", []) if x]
            hydrated = await self._hydrate_page_uids(ids, manga_titles_cache)
            if missing_uids is not None:
                missing_uids.update(u for u in ids if u not in hydrated)
            return hydrated

        if btype == "page_set":
            set_id = str(block["set_id"])
            if set_id in visited_sets:
                raise SelectionError(400, "INVALID_SPEC", f"Phát hiện vòng lặp tham chiếu page_set: {set_id}")
            visited_sets.add(set_id)
            sets_col = get_collection(self.db, "sf_page_sets")
            items_col = get_collection(self.db, "sf_page_set_items")
            sdoc = await sets_col.find_one({"set_id": set_id}) if sets_col is not None else None
            if not sdoc:
                raise SelectionError(404, "NOT_FOUND", f"Không tìm thấy tập trang {set_id}")
            if sdoc.get("kind") == "dynamic" and sdoc.get("spec"):
                dyn_norm, _ = normalize_and_hash_spec(sdoc["spec"], default_max_pages=self.sem.max_pages_per_job)
                merged: dict[str, dict[str, Any]] = {}
                for sub_b in dyn_norm.get("includes", []):
                    merged.update(
                        await self._resolve_block(
                            sub_b,
                            strict=strict,
                            manga_titles_cache=manga_titles_cache,
                            unknown_mangas=unknown_mangas,
                            visited_sets=visited_sets,
                            missing_uids=missing_uids,
                        )
                    )
                for ex_b in dyn_norm.get("excludes", []):
                    ex_map = await self._resolve_block(
                        ex_b,
                        strict=strict,
                        manga_titles_cache=manga_titles_cache,
                        unknown_mangas=unknown_mangas,
                        visited_sets=visited_sets,
                    )
                    for k in ex_map:
                        merged.pop(k, None)
                return merged
            if items_col is None:
                return {}
            item_docs = (
                await items_col.find({"set_id": set_id}).sort([("order", 1)]).to_list(length=self.sem.max_pages_per_set)
            )
            uids = [str(it["page_uid"]) for it in item_docs]
            hydrated = await self._hydrate_page_uids(uids, manga_titles_cache)
            if missing_uids is not None:
                missing_uids.update(u for u in uids if u not in hydrated)
            return hydrated

        if btype == "search_hits":
            uids = [str(x) for x in (block.get("page_uids") or []) if x]
            hydrated = await self._hydrate_page_uids(uids, manga_titles_cache)
            if missing_uids is not None:
                missing_uids.update(u for u in uids if u not in hydrated)
            return hydrated

        if btype == "job":
            job_id = str(block["job_id"])
            which = str(block["which"])
            jp_col = get_collection(self.db, "sf_job_pages")
            if jp_col is None:
                return {}
            jdocs = await jp_col.find({"job_id": job_id}).to_list(length=self.sem.max_pages_per_job)
            picked_uids: list[str] = []
            for jd in jdocs:
                st_map = jd.get("stages") or {}
                if which == "done" and jd.get("state") in {"completed", "done"}:
                    picked_uids.append(str(jd["page_uid"]))
                elif which == "failed" and any(
                    v.get("state") in {"failed", "RETRYABLE_FAILED", "QUARANTINED_DLQ"} for v in st_map.values()
                ):
                    picked_uids.append(str(jd["page_uid"]))
                elif which == "stale":
                    picked_uids.append(str(jd["page_uid"]))
            if which == "stale" and picked_uids:
                cur_map, head_map = await self._batch_fetch_curation_and_heads(picked_uids)
                picked_uids = [
                    uid
                    for uid in picked_uids
                    if (cur_map.get(uid) or {}).get("is_stale")
                    or any(h.get("is_stale") for (h_uid, _), h in head_map.items() if h_uid == uid)
                ]
            return await self._hydrate_page_uids(picked_uids, manga_titles_cache)

        return out

    async def _hydrate_page_uids(
        self, uids: list[str], manga_titles_cache: dict[str, str]
    ) -> dict[str, dict[str, Any]]:
        if not uids:
            return {}
        chapters_col = get_collection(self.db, "chapters")
        if chapters_col is None:
            return {}
        want = set(uids)
        chap_docs: list[dict[str, Any]] = []
        for i in range(0, len(uids), 1000):
            batch = uids[i : i + 1000]
            chap_docs.extend(
                await chapters_col.find(
                    {"pages.page_uid": {"$in": batch}},
                    {
                        "_id": 1,
                        "manga_id": 1,
                        "chapter_number": 1,
                        "chapter_numeric": 1,
                        "language": 1,
                        "created_at": 1,
                        "pages": 1,
                    },
                ).to_list(length=10000)
            )
        mids = list({str(c.get("manga_id", "")) for c in chap_docs if c.get("manga_id")})
        missing_titles = [m for m in mids if m not in manga_titles_cache]
        if missing_titles:
            titles, _ = await self._load_manga_titles(missing_titles)
            manga_titles_cache.update(titles)

        res: dict[str, dict[str, Any]] = {}
        for ch in chap_docs:
            cid = str(ch["_id"])
            mid = str(ch.get("manga_id", ""))
            cnum = float(ch.get("chapter_numeric") if ch.get("chapter_numeric") is not None else 0.0)
            for idx, p in enumerate(ch.get("pages") or []):
                if not isinstance(p, dict):
                    continue
                uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}")
                if uid in want and uid not in res:
                    res[uid] = {
                        "page_uid": uid,
                        "manga_id": mid,
                        "manga_title": manga_titles_cache.get(mid, mid),
                        "chapter_id": cid,
                        "chapter_numeric": cnum,
                        "chapter_number": str(ch.get("chapter_number", "")),
                        "page_number": int(p.get("page_number", idx + 1) or (idx + 1)),
                        "object_key": p.get("object_key", ""),
                        "width": p.get("width"),
                        "height": p.get("height"),
                        "language": str(ch.get("language") or ""),
                        "created_at": ch.get("created_at"),
                    }
        return res

    def _apply_sample(self, items: list[dict[str, Any]], sample_cfg: dict[str, Any] | None) -> list[dict[str, Any]]:
        if not sample_cfg or not items:
            return items
        per = sample_cfg["per"]
        n = int(sample_cfg["n"])
        seed = int(sample_cfg.get("seed", 42))
        stratify = sample_cfg.get("stratify", "none")

        if per == "all":
            groups: dict[str, list[dict[str, Any]]] = {"all": list(items)}
        else:
            key_field = "manga_id" if per == "manga" else "chapter_id"
            groups = defaultdict(list)
            for it in items:
                groups[str(it[key_field])].append(it)

        picked: list[dict[str, Any]] = []
        for g_key in sorted(groups.keys()):
            pool = sorted(groups[g_key], key=lambda x: (x["chapter_numeric"], x["page_number"], x["page_uid"]))
            if len(pool) <= n:
                picked.extend(pool)
                continue
            rng = random.Random(f"{seed}:{g_key}")
            if stratify == "position" and len(pool) >= 3:
                edges = [pool[0], pool[-1]]
                mids = pool[1:-1]
                take_edge = min(len(edges), max(1, math.ceil(n * 0.25)))
                take_mid = min(len(mids), n - take_edge)
                chosen = rng.sample(edges, k=take_edge) + rng.sample(mids, k=take_mid)
                picked.extend(chosen)
            else:
                picked.extend(rng.sample(pool, k=n))
        return picked

    def _sort_items(self, items: list[dict[str, Any]], ordering: list[str]) -> list[dict[str, Any]]:
        def _key(it: dict[str, Any]) -> tuple:
            parts: list[Any] = []
            for field in ordering:
                if field == "manga_title":
                    parts.append(str(it.get("manga_title", "")).lower())
                elif field == "chapter_numeric":
                    parts.append(float(it.get("chapter_numeric", 0.0)))
                elif field == "page_number":
                    parts.append(int(it.get("page_number", 0)))
                elif field == "created_at":
                    ca = it.get("created_at")
                    parts.append(ca.timestamp() if hasattr(ca, "timestamp") else 0.0)
            parts.append(str(it["page_uid"]))
            return tuple(parts)

        return sorted(items, key=_key)

    async def preview(
        self,
        spec: dict[str, Any],
        *,
        stages: list[str] | None = None,
        use_cache: bool = True,
    ) -> dict[str, Any]:
        """Resolve a Selection Spec v1 into normalized spec, totals, eligibility breakdown & reuse estimate."""
        try:
            spec_norm, spec_hash = normalize_and_hash_spec(spec, default_max_pages=self.sem.max_pages_per_job)
        except SpecValidationError as exc:
            raise SelectionError(exc.status_code, exc.code, exc.message) from exc

        req_limit = int(spec_norm["limits"]["max_pages"])
        effective_max = min(req_limit, self.sem.max_pages_per_job)
        if req_limit > self.sem.max_pages_per_job:
            raise SelectionError(
                422,
                "SELECTION_TOO_LARGE",
                f"Giới hạn max_pages ({req_limit}) vượt mức cho phép ({self.sem.max_pages_per_job}).",
                hint="Sử dụng sampling (`sample`) hoặc chia nhỏ tập trang.",
            )

        cache_key = f"semantic:selection_preview:{spec_hash}"
        if use_cache and not stages:
            cached = await get_cache(cache_key)
            if isinstance(cached, dict):
                return cached

        strict = bool(spec_norm.get("strict", False))
        manga_titles: dict[str, str] = {}
        unknown_mangas: set[str] = set()
        visited_sets: set[str] = set()
        missing_uids: set[str] = set()

        included: dict[str, dict[str, Any]] = {}
        for blk in spec_norm["includes"]:
            resolved = await self._resolve_block(
                blk,
                strict=strict,
                manga_titles_cache=manga_titles,
                unknown_mangas=unknown_mangas,
                visited_sets=set(visited_sets),
                missing_uids=missing_uids,
            )
            included.update(resolved)

        for blk in spec_norm.get("excludes") or []:
            ex_resolved = await self._resolve_block(
                blk,
                strict=False,
                manga_titles_cache=manga_titles,
                unknown_mangas=unknown_mangas,
                visited_sets=set(visited_sets),
            )
            for uid in ex_resolved:
                included.pop(uid, None)
            if blk.get("type") == "page_uids":
                for uid in blk.get("ids") or []:
                    missing_uids.discard(str(uid))

        items = self._apply_sample(list(included.values()), spec_norm.get("sample"))
        items = self._sort_items(items, spec_norm["ordering"])

        if len(items) > effective_max:
            raise SelectionError(
                422,
                "SELECTION_TOO_LARGE",
                f"Kết quả khớp {len(items)} trang, vượt giới hạn {effective_max} trang/lượt.",
                hint="Hãy thêm bộ lọc, chọn theo chương, hoặc bật sample theo manga/chương.",
                data={"matched": len(items), "max_pages": effective_max},
            )

        matched_uids = [it["page_uid"] for it in items]
        meta_by_uid = {it["page_uid"]: it for it in items}
        cur_map, head_map = await self._batch_fetch_curation_and_heads(matched_uids)

        elig_cfg = spec_norm["eligibility"]
        part = partition_page_eligibility(
            matched_uids,
            cur_map,
            mode=elig_cfg["mode"],
            honor_overrides=elig_cfg["honor_overrides"],
        )

        # Build by_manga summary
        by_manga_acc: dict[str, dict[str, Any]] = {}
        sel_set = set(part["selectable"])
        rev_set = set(part["review"])
        nc_set = set(part["not_curated"])
        for uid in matched_uids:
            meta = meta_by_uid[uid]
            mid = meta["manga_id"]
            if mid not in by_manga_acc:
                by_manga_acc[mid] = {
                    "manga_id": mid,
                    "title": meta["manga_title"],
                    "matched": 0,
                    "selectable": 0,
                    "review": 0,
                    "blocked": 0,
                    "not_curated": 0,
                }
            row = by_manga_acc[mid]
            row["matched"] += 1
            if uid in sel_set:
                row["selectable"] += 1
            elif uid in rev_set:
                row["review"] += 1
            elif uid in nc_set:
                row["not_curated"] += 1
            else:
                row["blocked"] += 1

        # Presign ONLY sample <= 20 per bucket
        sample_uids: list[str] = (
            part["selectable"][:20]
            + part["review"][:20]
            + [b["page_uid"] for b in part["blocked"][:20]]
            + part["not_curated"][:20]
        )
        obj_keys = [meta_by_uid[u]["object_key"] for u in sample_uids if meta_by_uid[u].get("object_key")]
        urls = self.minio.get_batch_presigned_urls(obj_keys) if (self.minio is not None and obj_keys) else {}

        def _make_sample(u: str, extra: dict[str, Any] | None = None) -> dict[str, Any]:
            m = meta_by_uid[u]
            doc = cur_map.get(u) or {}
            return {
                "page_uid": u,
                "manga_id": m["manga_id"],
                "manga_title": m["manga_title"],
                "chapter_id": m["chapter_id"],
                "page_number": m["page_number"],
                "effective_status": doc.get("effective_status", "PENDING"),
                "flags": doc.get("flags") or [],
                "reasons": doc.get("reasons") or [],
                "thumb_url": urls.get(m.get("object_key", "")),
                **(extra or {}),
            }

        reuse_summary: dict[str, Any] | None = None
        context_summary: dict[str, Any] | None = None
        if stages:
            per_stage: dict[str, dict[str, int]] = {}
            reg = get_stage_registry()
            needs_sequence_ctx = any(
                (reg.has(s) and reg.get(s).scope == "sequence") or s.startswith("seq.") for s in stages
            )
            for s_key in stages:
                has_curr = stale_cnt = missing_cnt = 0
                for uid in part["selectable"]:
                    h = head_map.get((uid, s_key))
                    if h is None:
                        missing_cnt += 1
                    elif h.get("is_stale"):
                        stale_cnt += 1
                    else:
                        has_curr += 1
                per_stage[s_key] = {"has_current": has_curr, "stale": stale_cnt, "missing": missing_cnt}
            reuse_summary = {"per_stage": per_stage}
            if needs_sequence_ctx and part["selectable"]:
                expanded_ctx = await expand_sequence_context_pages(
                    self.db,
                    part["selectable"],
                    policy="window",
                    window=2,
                    include_review=(elig_cfg["mode"] == "include_review"),
                )
                context_summary = summarize_context_counts(expanded_ctx)

        if missing_uids:
            part["by_reason"]["MISSING_PAGE"] = len(missing_uids)

        res = {
            "spec_normalized": spec_norm,
            "spec_hash": spec_hash,
            "totals": {
                "matched": len(matched_uids),
                "selectable": len(part["selectable"]),
                "review": len(part["review"]),
                "blocked": len(part["blocked"]),
                "not_curated": len(part["not_curated"]),
                "missing": len(missing_uids),
            },
            "by_reason": part["by_reason"],
            "by_manga": list(by_manga_acc.values()),
            "samples": {
                "selectable": [_make_sample(u) for u in part["selectable"][:20]],
                "review": [_make_sample(u) for u in part["review"][:20]],
                "blocked": [
                    _make_sample(b["page_uid"], {"reason_code": b["reason_code"]}) for b in part["blocked"][:20]
                ],
                "not_curated": [_make_sample(u) for u in part["not_curated"][:20]],
                "missing": [{"page_uid": u} for u in sorted(missing_uids)[:20]],
            },
            "matched_page_uids": matched_uids,
            "selectable_page_uids": part["selectable"],
            "matched_items": [
                {
                    "page_uid": it["page_uid"],
                    "manga_id": it["manga_id"],
                    "chapter_id": it["chapter_id"],
                    "chapter_numeric": it["chapter_numeric"],
                    "page_number": it["page_number"],
                }
                for it in items
            ],
            "unknown_manga_ids": sorted(unknown_mangas),
            "reuse": reuse_summary,
            "context": context_summary,
            "hint": "Không có trang nào khớp điều kiện chọn." if len(matched_uids) == 0 else None,
        }
        if use_cache and not stages:
            await set_cache(cache_key, res, ttl=60)
        return res

    async def list_grid_pages(
        self,
        *,
        manga_id: str,
        chapter_id: str | None = None,
        limit: int = 200,
        cursor: str | None = None,
    ) -> dict[str, Any]:
        """Paginated page list for the virtualized Selection Grid UI (`GET /api/semantic/selection/pages`)."""
        chapters_col = get_collection(self.db, "chapters")
        if chapters_col is None:
            return {"items": [], "total": 0, "next_cursor": None}

        query: dict[str, Any] = {"manga_id": manga_id}
        if chapter_id:
            query["_id"] = ObjectId(chapter_id) if ObjectId.is_valid(chapter_id) else chapter_id

        chap_docs = (
            await chapters_col.find(
                query,
                {"_id": 1, "manga_id": 1, "chapter_number": 1, "chapter_numeric": 1, "pages": 1},
            )
            .sort([("chapter_numeric", 1)])
            .to_list(length=2000)
        )

        flat_pages: list[dict[str, Any]] = []
        seen_uids: set[str] = set()
        for ch in chap_docs:
            cid = str(ch["_id"])
            cnum = float(ch.get("chapter_numeric") if ch.get("chapter_numeric") is not None else 0.0)
            for idx, p in enumerate(
                sorted(
                    (ch.get("pages") or []),
                    key=lambda x: int(x.get("page_number", 0) or 0) if isinstance(x, dict) else 0,
                )
            ):
                if not isinstance(p, dict):
                    continue
                uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 1)}")
                if uid in seen_uids:
                    continue
                seen_uids.add(uid)
                flat_pages.append(
                    {
                        "page_uid": uid,
                        "manga_id": str(ch.get("manga_id", manga_id)),
                        "chapter_id": cid,
                        "chapter_number": str(ch.get("chapter_number", "")),
                        "chapter_numeric": cnum,
                        "page_number": int(p.get("page_number", idx + 1) or (idx + 1)),
                        "object_key": p.get("object_key", ""),
                    }
                )

        total = len(flat_pages)
        skip = int(cursor) if (cursor and cursor.isdigit()) else 0
        page_slice = flat_pages[skip : skip + limit]
        slice_uids = [p["page_uid"] for p in page_slice]

        cur_map, head_map = await self._batch_fetch_curation_and_heads(slice_uids)
        obj_keys = [p["object_key"] for p in page_slice if p.get("object_key")]
        urls = self.minio.get_batch_presigned_urls(obj_keys) if (self.minio is not None and obj_keys) else {}

        extracted_by_uid: dict[str, dict[str, str]] = defaultdict(dict)
        for (h_uid, s_key), hdoc in head_map.items():
            extracted_by_uid[h_uid][s_key] = "stale" if hdoc.get("is_stale") else "has_current"

        items = []
        for p in page_slice:
            uid = p["page_uid"]
            cdoc = cur_map.get(uid) or {}
            items.append(
                {
                    "page_uid": uid,
                    "manga_id": p["manga_id"],
                    "chapter_id": p["chapter_id"],
                    "chapter_number": p["chapter_number"],
                    "page_number": p["page_number"],
                    "effective_status": cdoc.get("effective_status", "PENDING"),
                    "effective_eligible": bool(cdoc.get("effective_eligible", False)),
                    "eligibility_source": cdoc.get("eligibility_source", "computed"),
                    "flags": cdoc.get("flags") or [],
                    "reasons": cdoc.get("reasons") or [],
                    "is_stale": bool(cdoc.get("is_stale", False)),
                    "thumb_url": urls.get(p.get("object_key", "")),
                    "extracted": extracted_by_uid.get(uid, {}),
                }
            )

        next_cursor = str(skip + len(items)) if (skip + len(items)) < total else None
        return {"items": items, "total": total, "next_cursor": next_cursor}
