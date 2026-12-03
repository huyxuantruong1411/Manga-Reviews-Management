"""Vector, tag, text, and hybrid RRF semantic search service (`09 §6`, SF-306, SF-604)."""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from bson import ObjectId

from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.lance_store import LanceVectorStore
from backend.services.semantic.store.vector_store import VectorStore

DEFAULT_SIMILARITY_TABLES: tuple[str, ...] = (
    "sf_vec__vis_fused__v1",
    "sf_vec__vis_siglip2__v1",
    "sf_vec__vis_tone_motion__v1",
    "sf_vec__vis_dino__v1",
    "sf_vec__txt_embed__v1",
)

_TOKEN_RE = re.compile(r"[^\w]+", re.UNICODE)


def _norm_tokens(text: str) -> list[str]:
    clean = unicodedata.normalize("NFKC", text or "").lower()
    return [tok for tok in _TOKEN_RE.split(clean) if tok]


class SearchValidationError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class SemanticSearchService:
    """Multi-modal semantic search across LanceDB vectors, `ctx.tags`, and OCR/RAG text heads."""

    def __init__(
        self,
        db: Any,
        *,
        minio_svc: Any | None = None,
        vector_store: VectorStore | None = None,
    ) -> None:
        self.db = db
        self.minio = minio_svc
        self.vector_store = vector_store or LanceVectorStore()

    async def _hydrate_page_meta_and_urls(self, page_uids: list[str]) -> dict[str, dict[str, Any]]:
        if not page_uids or self.db is None:
            return {}
        cur_col = get_collection(self.db, "sf_page_curation")
        chap_col = get_collection(self.db, "chapters")
        manga_col = get_collection(self.db, "mangas")

        cur_docs = (
            await cur_col.find({"page_uid": {"$in": page_uids}}).to_list(length=len(page_uids) + 10)
            if cur_col is not None
            else []
        )
        cur_by_uid = {str(d["page_uid"]): d for d in cur_docs if d.get("page_uid")}

        chap_ids = sorted({str(d.get("chapter_id")) for d in cur_docs if d.get("chapter_id")})
        manga_ids = sorted({str(d.get("manga_id")) for d in cur_docs if d.get("manga_id")})

        chap_map: dict[str, dict[str, Any]] = {}
        if chap_col is not None and chap_ids:
            q_cids = [ObjectId(cid) if ObjectId.is_valid(cid) else cid for cid in chap_ids]
            async for ch in chap_col.find({"_id": {"$in": q_cids}}):
                chap_map[str(ch["_id"])] = ch

        manga_map: dict[str, dict[str, Any]] = {}
        if manga_col is not None and manga_ids:
            q_mids = [ObjectId(mid) if ObjectId.is_valid(mid) else mid for mid in manga_ids]
            async for m in manga_col.find({"_id": {"$in": q_mids}}, {"_id": 1, "title": 1}):
                manga_map[str(m["_id"])] = m

        object_keys: list[str] = []
        raw_meta: dict[str, dict[str, Any]] = {}
        for uid in page_uids:
            c = cur_by_uid.get(uid) or {}
            cid = str(c.get("chapter_id") or "")
            mid = str(c.get("manga_id") or "")
            ch = chap_map.get(cid) or {}
            m = manga_map.get(mid) or {}
            obj_key = ""
            for p in ch.get("pages") or []:
                if isinstance(p, dict) and p.get("page_uid") == uid:
                    obj_key = str(p.get("object_key") or "")
                    break
            if obj_key:
                object_keys.append(obj_key)
            raw_meta[uid] = {
                "page_uid": uid,
                "manga_id": mid,
                "manga_title": str(m.get("title") or ""),
                "chapter_id": cid,
                "chapter_number": str(ch.get("chapter_number") or ""),
                "page_number": int(c.get("page_number") or 0),
                "_object_key": obj_key,
            }

        url_map: dict[str, str] = {}
        if self.minio is not None and object_keys:
            try:
                url_map = self.minio.get_batch_presigned_urls(sorted(set(object_keys)))
            except Exception:
                url_map = {}

        out: dict[str, dict[str, Any]] = {}
        for uid, info in raw_meta.items():
            key = info.pop("_object_key", "")
            info["thumb_url"] = url_map.get(key) if key else None
            out[uid] = info
        return out

    async def _search_vector_similar(
        self,
        *,
        page_uid: str,
        slot: str | None,
        vector_stage: str | None,
        scope: dict[str, Any],
        k: int,
    ) -> tuple[list[dict[str, Any]], str | None]:
        tables = await self.vector_store.list_tables()
        if vector_stage:
            target_tbl = f"sf_vec__{vector_stage.replace('.', '_')}__v1"
            candidates = [target_tbl] if target_tbl in tables else []
        else:
            candidates = [t for t in DEFAULT_SIMILARITY_TABLES if t in tables]

        chosen_table: str | None = None
        source_vec: list[float] | None = None
        for tbl in candidates:
            all_rows = await self.vector_store.all_rows(tbl)
            matching = [r for r in all_rows if r.page_uid == page_uid]
            if not matching:
                continue
            if slot:
                by_slot = [r for r in matching if r.slot == slot]
                chosen_row = by_slot[0] if by_slot else matching[0]
            else:
                panel_rows = sorted([r for r in matching if r.slot.startswith("panel:")], key=lambda r: r.slot)
                chosen_row = panel_rows[0] if panel_rows else matching[0]
            source_vec = list(chosen_row.vector)
            chosen_table = tbl
            break

        if source_vec is None or chosen_table is None:
            return [], None

        flt: dict[str, Any] = {}
        if scope.get("manga_ids"):
            flt["manga_id"] = list(scope["manga_ids"])
        if scope.get("chapter_ids"):
            flt["chapter_id"] = list(scope["chapter_ids"])

        raw_hits = await self.vector_store.query(chosen_table, source_vec, k=max(k * 4, k + 10), flt=flt or None)
        seen_pages: set[str] = set()
        results: list[dict[str, Any]] = []
        for h in raw_hits:
            if h.page_uid == page_uid or h.page_uid in seen_pages:
                continue
            seen_pages.add(h.page_uid)
            results.append(
                {
                    "page_uid": h.page_uid,
                    "panel": h.slot if h.slot.startswith("panel:") else None,
                    "score": round(float(h.score), 6),
                    "why": [f"Tương đồng cosine ({chosen_table}, {h.slot}) = {h.score:.3f}"],
                    "matched_tags": [],
                    "snippet": None,
                }
            )
            if len(results) >= k:
                break
        return results, chosen_table

    async def _search_tags(
        self,
        *,
        tags: list[str],
        scope: dict[str, Any],
        k: int,
    ) -> list[dict[str, Any]]:
        if self.db is None or not tags:
            return []
        want = {t.strip().lower().replace(" ", "_") for t in tags if t.strip()}
        if not want:
            return []

        heads_col = get_collection(self.db, "sf_feature_heads")
        feat_col = get_collection(self.db, "sf_features")
        if heads_col is None or feat_col is None:
            return []

        q_heads: dict[str, Any] = {"subject_type": "page", "stage_key": "ctx.tags"}
        head_docs = await heads_col.find(q_heads).to_list(length=5000)
        fids = [h["feature_id"] for h in head_docs if h.get("feature_id") is not None]
        if not fids:
            return []

        q_feat: dict[str, Any] = {"_id": {"$in": fids}, "publish_state": "published"}
        if scope.get("manga_ids"):
            q_feat["manga_id"] = {"$in": list(scope["manga_ids"])}
        if scope.get("chapter_ids"):
            q_feat["chapter_id"] = {"$in": list(scope["chapter_ids"])}

        docs = await feat_col.find(q_feat).to_list(length=5000)
        scored: list[dict[str, Any]] = []
        for d in docs:
            payload = d.get("payload") or {}
            best_score = 0.0
            best_panel: str | None = None
            best_matched: list[str] = []
            for idx, p in enumerate(payload.get("panels") or []):
                tag_probs: dict[str, float] = {}
                for tg in p.get("general") or []:
                    key = str(tg.get("tag", "")).lower().replace(" ", "_")
                    tag_probs[key] = max(tag_probs.get(key, 0.0), float(tg.get("p", 0.0)))
                scene = p.get("scene") or {}
                for sv in scene.values():
                    if isinstance(sv, str) and sv != "unknown":
                        tag_probs.setdefault(sv.lower(), 0.6)
                matched = sorted(want & set(tag_probs.keys()))
                if not matched:
                    continue
                sc = sum(tag_probs[m] for m in matched) / max(1, len(want))
                if sc > best_score:
                    best_score = sc
                    best_panel = str(p.get("panel_id") or f"panel:{idx}")
                    best_matched = matched
            if best_score > 0.0:
                scored.append(
                    {
                        "page_uid": str(d.get("page_uid") or ""),
                        "panel": best_panel,
                        "score": round(best_score, 6),
                        "why": [f"Khớp {len(best_matched)}/{len(want)} thẻ: {', '.join(best_matched)}"],
                        "matched_tags": best_matched,
                        "snippet": None,
                    }
                )
        scored.sort(key=lambda r: r["score"], reverse=True)
        return scored[:k]

    async def _search_text(
        self,
        *,
        text: str,
        scope: dict[str, Any],
        k: int,
    ) -> list[dict[str, Any]]:
        if self.db is None or not text.strip():
            return []
        q_tokens = _norm_tokens(text)
        if not q_tokens:
            return []
        q_set = set(q_tokens)

        heads_col = get_collection(self.db, "sf_feature_heads")
        feat_col = get_collection(self.db, "sf_features")
        if heads_col is None or feat_col is None:
            return []

        head_docs = await heads_col.find(
            {"subject_type": "page", "stage_key": {"$in": ["txt.ocr", "txt.sfx", "rag.page_doc"]}}
        ).to_list(length=10000)
        fids = [h["feature_id"] for h in head_docs if h.get("feature_id") is not None]
        if not fids:
            return []

        q_feat: dict[str, Any] = {"_id": {"$in": fids}, "publish_state": "published"}
        if scope.get("manga_ids"):
            q_feat["manga_id"] = {"$in": list(scope["manga_ids"])}
        if scope.get("chapter_ids"):
            q_feat["chapter_id"] = {"$in": list(scope["chapter_ids"])}

        docs = await feat_col.find(q_feat).to_list(length=10000)
        by_page: dict[str, dict[str, Any]] = {}
        for d in docs:
            uid = str(d.get("page_uid") or "")
            if not uid:
                continue
            payload = d.get("payload") or {}
            st = str(d.get("stage_key") or "")
            lines: list[str] = []
            if st == "rag.page_doc" and payload.get("search_text"):
                lines.append(str(payload["search_text"]))
            elif st == "txt.ocr":
                for it in payload.get("texts") or []:
                    txt_val = str(it.get("normalized") or it.get("ocr_raw") or "").strip()
                    if txt_val:
                        lines.append(txt_val)
            elif st == "txt.sfx":
                for it in payload.get("sfx") or []:
                    txt_val = str(it.get("normalized") or it.get("text") or "").strip()
                    if txt_val:
                        lines.append(txt_val)

            full_text = " ".join(lines)
            doc_tokens = set(_norm_tokens(full_text))
            overlap = sorted(q_set & doc_tokens)
            if not overlap:
                continue
            # Coverage + exact substring bonus
            cov = len(overlap) / len(q_set)
            sub_bonus = 0.25 if text.strip().lower() in full_text.lower() else 0.0
            score = round(min(1.0, cov * 0.75 + sub_bonus), 6)
            prev = by_page.get(uid)
            if prev is None or score > prev["score"]:
                by_page[uid] = {
                    "page_uid": uid,
                    "panel": None,
                    "score": score,
                    "why": [f"Khớp văn bản ({st}): {', '.join(overlap)}"],
                    "matched_tags": [],
                    "snippet": full_text[:180],
                }
        out = sorted(by_page.values(), key=lambda r: r["score"], reverse=True)
        return out[:k]

    async def _search_mnkg_graph(
        self,
        *,
        page_uid: str | None,
        text: str | None,
        tags: list[str] | None,
        scope: dict[str, Any],
        k: int,
    ) -> list[dict[str, Any]]:
        """Score pages connected in MNKG (`sf_graph_nodes` / `sf_graph_edges`) for hybrid RRF."""
        if self.db is None:
            return []
        nodes_col = get_collection(self.db, "sf_graph_nodes")
        edges_col = get_collection(self.db, "sf_graph_edges")
        if nodes_col is None and edges_col is None:
            return []

        query_terms: set[str] = set()
        if text:
            query_terms.update(_norm_tokens(text))
        if tags:
            for t in tags:
                query_terms.update(_norm_tokens(t))

        base_filter: dict[str, Any] = {}
        if scope.get("manga_ids"):
            base_filter["manga_id"] = {"$in": list(scope["manga_ids"])}

        page_scores: dict[str, float] = {}
        page_reasons: dict[str, set[str]] = {}
        seed_node_ids: set[str] = set()

        if nodes_col is not None:
            nodes = await nodes_col.find(base_filter).to_list(length=2000)
            for nd in nodes:
                puids = [str(p) for p in (nd.get("page_uids") or []) if p]
                nid = str(nd.get("node_id") or "")
                label = str(nd.get("label") or nid)
                tokens = set(_norm_tokens(label))
                for al in nd.get("aliases") or []:
                    tokens.update(_norm_tokens(str(al)))
                has_seed_page = bool(page_uid and page_uid in puids)
                term_hits = query_terms & tokens if query_terms else set()
                if not has_seed_page and not term_hits:
                    continue
                if nid:
                    seed_node_ids.add(nid)
                boost = (1.5 if has_seed_page else 0.0) + 0.8 * len(term_hits)
                for p in puids:
                    if page_uid and p == page_uid:
                        continue
                    page_scores[p] = page_scores.get(p, 0.0) + boost
                    page_reasons.setdefault(p, set()).add(label)

        if edges_col is not None:
            edges = await edges_col.find(base_filter).to_list(length=4000)
            for ed in edges:
                puids = [str(p) for p in (ed.get("page_uids") or []) if p]
                src = str(ed.get("src_id") or "")
                dst = str(ed.get("dst_id") or "")
                rel = str(ed.get("relation") or "")
                edge_tokens = set(_norm_tokens(src)) | set(_norm_tokens(dst)) | set(_norm_tokens(rel))
                term_hits = query_terms & edge_tokens if query_terms else set()
                connected = (src in seed_node_ids) or (dst in seed_node_ids) or bool(page_uid and page_uid in puids)
                if not connected and not term_hits:
                    continue
                weight = float(ed.get("weight", 1.0) or 1.0)
                boost = weight * ((1.2 if connected else 0.0) + 0.6 * len(term_hits))
                for p in puids:
                    if page_uid and p == page_uid:
                        continue
                    page_scores[p] = page_scores.get(p, 0.0) + boost
                    page_reasons.setdefault(p, set()).add(f"{src}->{dst}")

        ranked = [
            {
                "page_uid": uid,
                "panel": None,
                "score": round(sc, 6),
                "why": [f"MNKG graph co-occurrence ({', '.join(sorted(page_reasons.get(uid) or [])[:3])})"],
                "matched_tags": [],
                "snippet": None,
            }
            for uid, sc in sorted(page_scores.items(), key=lambda kv: kv[1], reverse=True)
            if sc > 0.0
        ]
        return ranked[:k]

    async def search(
        self,
        *,
        mode: str,
        page_uid: str | None = None,
        slot: str | None = None,
        vector_stage: str | None = None,
        text: str | None = None,
        tags: list[str] | None = None,
        scope: dict[str, Any] | None = None,
        k: int = 12,
        filters: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        _ = filters
        sc = dict(scope or {})
        used_table: str | None = None

        if mode == "vector_similar":
            if not page_uid:
                raise SearchValidationError(422, "MISSING_PAGE_UID", "Chế độ vector_similar cần `page_uid`.")
            hits, used_table = await self._search_vector_similar(
                page_uid=page_uid, slot=slot, vector_stage=vector_stage, scope=sc, k=k
            )
        elif mode == "tags":
            if not tags:
                raise SearchValidationError(422, "MISSING_TAGS", "Chế độ tags cần danh sách `tags`.")
            hits = await self._search_tags(tags=tags, scope=sc, k=k)
        elif mode == "text":
            if not text or not text.strip():
                raise SearchValidationError(422, "MISSING_TEXT", "Chế độ text cần chuỗi `text`.")
            hits = await self._search_text(text=text, scope=sc, k=k)
        elif mode == "hybrid":
            lists: list[list[dict[str, Any]]] = []
            if page_uid:
                vh, used_table = await self._search_vector_similar(
                    page_uid=page_uid, slot=slot, vector_stage=vector_stage, scope=sc, k=max(k * 2, 20)
                )
                if vh:
                    lists.append(vh)
            if tags:
                th = await self._search_tags(tags=tags, scope=sc, k=max(k * 2, 20))
                if th:
                    lists.append(th)
            if text and text.strip():
                xh = await self._search_text(text=text, scope=sc, k=max(k * 2, 20))
                if xh:
                    lists.append(xh)
            gh = await self._search_mnkg_graph(
                page_uid=page_uid,
                text=text,
                tags=tags,
                scope=sc,
                k=max(k * 2, 20),
            )
            if gh:
                lists.append(gh)
            # Reciprocal Rank Fusion (k_rrf = 60)
            rrf: dict[str, dict[str, Any]] = {}
            for ranked in lists:
                for rank_idx, item in enumerate(ranked, start=1):
                    uid = item["page_uid"]
                    cur = rrf.setdefault(
                        uid,
                        {
                            "page_uid": uid,
                            "panel": item.get("panel"),
                            "score": 0.0,
                            "why": [],
                            "matched_tags": list(item.get("matched_tags") or []),
                            "snippet": item.get("snippet"),
                        },
                    )
                    cur["score"] += 1.0 / (60.0 + rank_idx)
                    cur["why"].extend(item.get("why") or [])
                    for t in item.get("matched_tags") or []:
                        if t not in cur["matched_tags"]:
                            cur["matched_tags"].append(t)
                    if not cur["snippet"] and item.get("snippet"):
                        cur["snippet"] = item["snippet"]
            hits = sorted(rrf.values(), key=lambda x: x["score"], reverse=True)[:k]
            for h in hits:
                h["score"] = round(float(h["score"]), 6)
        else:
            raise SearchValidationError(422, "INVALID_SEARCH_MODE", f"Không hỗ trợ mode '{mode}'.")

        meta_by_uid = await self._hydrate_page_meta_and_urls([h["page_uid"] for h in hits])
        enriched: list[dict[str, Any]] = []
        for h in hits:
            m = meta_by_uid.get(h["page_uid"]) or {}
            enriched.append(
                {
                    "page_uid": h["page_uid"],
                    "manga_id": m.get("manga_id", ""),
                    "manga_title": m.get("manga_title", ""),
                    "chapter_id": m.get("chapter_id", ""),
                    "chapter_number": m.get("chapter_number", ""),
                    "page_number": m.get("page_number", 0),
                    "panel": h.get("panel"),
                    "score": h["score"],
                    "why": h["why"],
                    "matched_tags": h.get("matched_tags") or [],
                    "snippet": h.get("snippet"),
                    "thumb_url": m.get("thumb_url"),
                }
            )
        return {
            "mode": mode,
            "vector_table": used_table,
            "total": len(enriched),
            "hits": enriched,
        }
