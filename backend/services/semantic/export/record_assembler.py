"""Page Record assembler, coordinate converter, stale detector & JSONL exporter (`03 §7, §10`, `09 §6-7`, SF-210)."""

from __future__ import annotations

import asyncio
import copy
import io
import json
import subprocess
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Any, Literal
from uuid import uuid4

from bson import ObjectId
from PIL import Image, ImageDraw

from backend.config import settings
from backend.models.semantic import CoordMode, FeatureHeadDTO
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db
from backend.services.semantic.registry.model_registry import load_model_records
from backend.services.semantic.registry.stage_registry import StageRegistry, get_stage_registry
from backend.services.semantic.stages.base import MAX_INLINE_PAYLOAD_BYTES
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.idempotency import compute_sha256_bytes

ALLOWED_LAYER_KINDS = {"text_mask", "clean_art_lite", "lineart", "screentone_map"}
COMPACT_OMITTED_STAGES = frozenset({"bun.normalize", "bun.layout", "bun.order", "bun.links", "bun.assemble"})


class SemanticRecordNotFoundError(LookupError):
    """Raised when a requested page, bundle, feature, or export does not exist."""


class ExportValidationError(ValueError):
    """Raised on invalid export arguments or path-traversal attempts."""

    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


@lru_cache(maxsize=1)
def _resolve_git_commit() -> str:
    try:
        res = subprocess.run(
            ["git", "rev-parse", "--short=12", "HEAD"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()
    except Exception:
        pass
    return "unknown"


def _clean_bson(obj: Any) -> Any:
    if isinstance(obj, ObjectId):
        return str(obj)
    if isinstance(obj, datetime):
        if obj.tzinfo is None:
            obj = obj.replace(tzinfo=timezone.utc)
        return obj.isoformat().replace("+00:00", "Z")
    if isinstance(obj, dict):
        return {str(k): _clean_bson(v) for k, v in obj.items() if k != "_id"}
    if isinstance(obj, list):
        return [_clean_bson(v) for v in obj]
    return obj


def transform_coordinates(data: Any, *, coords: CoordMode, width: int, height: int) -> Any:
    """Recursively convert `[0, 1]` coordinates into `normalized`, `pixel`, or `lmm_1000` (`03 §10`)."""
    if coords == "normalized":
        return data
    sx = float(width) if coords == "pixel" else 1000.0
    sy = float(height) if coords == "pixel" else 1000.0

    def _walk(node: Any) -> Any:
        if isinstance(node, dict):
            out: dict[str, Any] = {}
            for k, v in node.items():
                if (
                    k == "bbox"
                    and isinstance(v, (list, tuple))
                    and len(v) == 4
                    and all(isinstance(x, (int, float)) for x in v)
                ):
                    out[k] = [
                        round(float(v[0]) * sx, 2),
                        round(float(v[1]) * sy, 2),
                        round(float(v[2]) * sx, 2),
                        round(float(v[3]) * sy, 2),
                    ]
                elif (
                    k == "polygon"
                    and isinstance(v, list)
                    and all(isinstance(pt, (list, tuple)) and len(pt) >= 2 for pt in v)
                ):
                    out[k] = [[round(float(pt[0]) * sx, 2), round(float(pt[1]) * sy, 2)] for pt in v]
                elif (
                    k in {"tail_tip", "focus_center", "target_xy"}
                    and isinstance(v, (list, tuple))
                    and len(v) == 2
                    and all(isinstance(x, (int, float)) for x in v)
                ):
                    out[k] = [round(float(v[0]) * sx, 2), round(float(v[1]) * sy, 2)]
                else:
                    out[k] = _walk(v)
            return out
        if isinstance(node, list):
            return [_walk(x) for x in node]
        return node

    return _walk(copy.deepcopy(data))


def sanitize_bundle_for_client(
    bundle_doc: dict[str, Any],
    *,
    page_uid: str,
    coords: CoordMode = "normalized",
    width: int = 1000,
    height: int = 1400,
) -> dict[str, Any]:
    """Strip internal MinIO `assets.*.key` and attach safe streaming `layer_urls`."""
    cleaned = _clean_bson(bundle_doc)
    raw_assets = cleaned.get("assets") or {}
    safe_assets: dict[str, dict[str, Any]] = {}
    layer_urls: dict[str, str] = {}
    for kind, meta in raw_assets.items():
        if isinstance(meta, dict):
            safe_assets[kind] = {"sha256": meta.get("sha256", "")}
            if kind in ALLOWED_LAYER_KINDS:
                layer_urls[kind] = f"/api/semantic/pages/{page_uid}/layers/{kind}"
    cleaned["assets"] = safe_assets
    cleaned["layer_urls"] = layer_urls
    return transform_coordinates(cleaned, coords=coords, width=width, height=height)


def _chapter_sort_key(chapter_number: str) -> tuple[int, float, str]:
    raw = (chapter_number or "").strip()
    try:
        return (0, float(raw), raw)
    except ValueError:
        return (1, 0.0, raw.lower())


def _validate_safe_export_filename(file_name: str) -> str:
    cleaned = (file_name or "").strip()
    if (
        not cleaned
        or ".." in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or ":" in cleaned
        or "\x00" in cleaned
        or "%" in cleaned
    ):
        raise ExportValidationError(
            "INVALID_EXPORT_PATH",
            f"Tên tệp tải xuống không hợp lệ: '{file_name}'.",
            status_code=400,
        )
    return cleaned


class PageRecordAndExportService:
    """Domain service for Page Records, Feature Heads, Bundles, Stale Invalidation & Exports (`SF-210`)."""

    def __init__(
        self,
        db: Any,
        minio_svc: Any,
        *,
        registry: StageRegistry | None = None,
        sem_settings: SemanticSettings | None = None,
    ) -> None:
        self.db = db
        self.minio = minio_svc
        self.reg = registry or get_stage_registry()
        self.sem = sem_settings or SemanticSettings.from_app_settings(settings)

    async def _find_chapter_page_meta(self, page_uid: str) -> dict[str, Any] | None:
        curation_col = get_collection(self.db, "sf_page_curation")
        cdoc = await curation_col.find_one({"page_uid": page_uid}) if curation_col is not None else None

        chapters_col = get_collection(self.db, "chapters")
        found_ch: dict[str, Any] | None = None
        found_p: dict[str, Any] | None = None

        if chapters_col is not None:
            if cdoc and cdoc.get("chapter_id"):
                cid = str(cdoc["chapter_id"])
                q_id = ObjectId(cid) if ObjectId.is_valid(cid) else cid
                ch = await chapters_col.find_one({"_id": q_id})
                if ch is not None:
                    for p in ch.get("pages") or []:
                        if isinstance(p, dict):
                            puid = str(p.get("page_uid") or f"{cid}:{p.get('page_number')}")
                            if puid == page_uid:
                                found_ch = ch
                                found_p = p
                                break
            if found_p is None:
                async for ch in chapters_col.find({}):
                    cid = str(ch["_id"])
                    for p in ch.get("pages") or []:
                        if isinstance(p, dict):
                            puid = str(p.get("page_uid") or f"{cid}:{p.get('page_number')}")
                            if puid == page_uid:
                                found_ch = ch
                                found_p = p
                                break
                    if found_p is not None:
                        break

        if found_p is None and cdoc is None:
            return None

        cid_str = str(found_ch["_id"]) if found_ch is not None else str((cdoc or {}).get("chapter_id", ""))
        mid_str = str((found_ch or {}).get("manga_id") or (cdoc or {}).get("manga_id", ""))
        pnum = int((found_p or {}).get("page_number") or (cdoc or {}).get("page_number") or 1)
        sha = str((found_p or {}).get("sha256") or (cdoc or {}).get("content_sha256") or "")
        t1_img = (((cdoc or {}).get("tier1") or {}).get("image")) or {}
        width = int((found_p or {}).get("width") or t1_img.get("width") or 1000)
        height = int((found_p or {}).get("height") or t1_img.get("height") or 1400)
        obj_key = (found_p or {}).get("object_key") or (cdoc or {}).get(
            "object_key"
        )  # Internal only — NEVER return to API callers!

        return {
            "page_uid": page_uid,
            "manga_id": mid_str,
            "chapter_id": cid_str,
            "chapter_number": str((found_ch or {}).get("chapter_number", "")),
            "page_number": pnum,
            "content_sha256": sha,
            "width": width,
            "height": height,
            "_internal_object_key": obj_key,
            "curation_doc": cdoc,
        }

    async def _load_heads_with_staleness(
        self,
        page_uid: str,
        *,
        current_sha: str,
        chapter_id: str | None = None,
    ) -> list[tuple[dict[str, Any], dict[str, Any], bool, str | None]]:
        """Load `(head_doc, feature_doc, is_stale, stale_reason)` for all published page (+ sequence) heads in topo order."""
        heads_col = get_collection(self.db, "sf_feature_heads")
        features_col = get_collection(self.db, "sf_features")
        bundles_col = get_collection(self.db, "sf_page_bundles")
        if heads_col is None or features_col is None:
            return []

        raw_page_heads = await heads_col.find({"subject_type": "page", "subject_id": page_uid}).to_list(length=200)
        raw_seq_heads = (
            await heads_col.find({"subject_type": "sequence", "subject_id": chapter_id}).to_list(length=100)
            if chapter_id
            else []
        )
        if not raw_page_heads and not raw_seq_heads:
            return []

        model_records = await load_model_records(self.db)
        head_by_stage: dict[str, dict[str, Any]] = {}
        feat_by_stage: dict[str, dict[str, Any]] = {}

        all_specs = {s.key: s for s in self.reg.list_stages()}

        for h in raw_page_heads:
            sk = str(h.get("stage_key", ""))
            fid = h.get("feature_id")
            if not sk or fid is None:
                continue
            fdoc = await features_col.find_one({"_id": fid})
            if fdoc is None:
                continue
            head_by_stage[sk] = h
            feat_by_stage[sk] = fdoc

        # Merge chapter-level sequence heads; prefer sequence head over stale per-page head for `scope == "sequence"`
        for h in raw_seq_heads:
            sk = str(h.get("stage_key", ""))
            fid = h.get("feature_id")
            if not sk or fid is None:
                continue
            spec = all_specs.get(sk)
            if sk in head_by_stage and (spec is None or spec.scope != "sequence"):
                continue
            fdoc = await features_col.find_one({"_id": fid})
            if fdoc is None:
                continue
            head_by_stage[sk] = h
            feat_by_stage[sk] = fdoc

        # Also check latest bundle idempotency key if `bun.assemble` isn't in `sf_feature_heads`
        latest_bundle_idem: str | None = None
        if bundles_col is not None:
            bdocs = await bundles_col.find({"page_uid": page_uid}).sort("produced_at", -1).limit(1).to_list(length=1)
            if bdocs:
                latest_bundle_idem = str(bdocs[0].get("idempotency_key", ""))

        # Evaluate direct & transitive staleness in topological stage order (`03 §7`)
        ordered_keys = sorted(
            head_by_stage.keys(),
            key=lambda k: (all_specs[k].phase if k in all_specs else 99, k),
        )
        # Multi-pass relaxation handles arbitrary DAG depth among present heads
        stale_map: dict[str, tuple[bool, str | None]] = {}
        for _ in range(3):
            for sk in ordered_keys:
                h = head_by_stage[sk]
                fdoc = feat_by_stage[sk]
                spec = all_specs.get(sk)

                if bool(h.get("is_stale", False)) or bool(fdoc.get("is_stale", False)):
                    reason = str(h.get("stale_reason") or fdoc.get("stale_reason") or "manual_invalidated")
                    stale_map[sk] = (True, reason)
                    continue

                if spec is not None and str(fdoc.get("stage_version", "")) != spec.version:
                    stale_map[sk] = (True, f"stage_version_changed:{fdoc.get('stage_version')}->{spec.version}")
                    continue

                is_seq_head = h.get("subject_type") == "sequence"
                if (
                    not is_seq_head
                    and current_sha
                    and fdoc.get("subject_digest")
                    and str(fdoc["subject_digest"]) != current_sha
                ):
                    stale_map[sk] = (True, "content_sha256_changed")
                    continue

                if spec is not None and spec.model_keys:
                    cur_weights = sorted(
                        str(model_records.get(mk, {}).get("weights_sha256", ""))
                        for mk in spec.model_keys
                        if model_records.get(mk, {}).get("weights_sha256")
                    )
                    recorded_weights = sorted(
                        str(w) for w in ((fdoc.get("provenance") or {}).get("weights_sha256") or []) if w
                    )
                    if not recorded_weights and fdoc.get("models"):
                        recorded_weights = sorted(
                            str(m.get("weights_sha256", ""))
                            for m in (fdoc.get("models") or [])
                            if isinstance(m, dict) and m.get("weights_sha256")
                        )
                    if cur_weights != recorded_weights:
                        stale_map[sk] = (True, "model_weights_changed")
                        continue

                up_used = fdoc.get("upstream") or {}
                up_stale: str | None = None
                for up_sk, used_idem in up_used.items():
                    if up_sk in head_by_stage:
                        if not (is_seq_head and head_by_stage[up_sk].get("subject_type") != "sequence"):
                            cur_up_idem = str(head_by_stage[up_sk].get("idempotency_key", ""))
                            if cur_up_idem != str(used_idem):
                                up_stale = f"upstream_changed:{up_sk}"
                                break
                        if stale_map.get(up_sk, (False, None))[0]:
                            up_stale = f"upstream_stale:{up_sk}"
                            break
                    elif up_sk == "bun.assemble" and latest_bundle_idem and latest_bundle_idem != str(used_idem):
                        up_stale = "upstream_changed:bun.assemble"
                        break

                if up_stale is not None:
                    stale_map[sk] = (True, up_stale)
                else:
                    stale_map[sk] = (False, None)

        return [(head_by_stage[sk], feat_by_stage[sk], *stale_map[sk]) for sk in ordered_keys]

    async def list_extracted_pages(
        self,
        *,
        manga_id: str | None = None,
        chapter_id: str | None = None,
        stage_key: str | None = None,
        has_bundle: bool | None = None,
        is_stale: bool | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        heads_col = get_collection(self.db, "sf_feature_heads")
        bundles_col = get_collection(self.db, "sf_page_bundles")
        mangas_col = get_collection(self.db, "mangas")

        page_stages: dict[str, list[str]] = {}
        page_updated: dict[str, datetime] = {}

        if heads_col is not None:
            async for h in heads_col.find({"subject_type": "page"}):
                uid = str(h.get("subject_id", ""))
                sk = str(h.get("stage_key", ""))
                if not uid:
                    continue
                page_stages.setdefault(uid, []).append(sk)
                upd = h.get("updated_at")
                if isinstance(upd, datetime):
                    prev = page_updated.get(uid)
                    if prev is None or upd > prev:
                        page_updated[uid] = upd

        bundled_uids: set[str] = set()
        if bundles_col is not None:
            async for b in bundles_col.find({}):
                buid = str(b.get("page_uid", ""))
                if buid:
                    bundled_uids.add(buid)
                    page_stages.setdefault(buid, [])
                    prod = b.get("produced_at")
                    if isinstance(prod, datetime):
                        prev = page_updated.get(buid)
                        if prev is None or prod > prev:
                            page_updated[buid] = prod

        manga_titles: dict[str, str] = {}
        if mangas_col is not None:
            async for m in mangas_col.find({}):
                manga_titles[str(m["_id"])] = str(m.get("title", ""))

        rows: list[dict[str, Any]] = []
        for uid in sorted(page_stages.keys()):
            meta = await self._find_chapter_page_meta(uid)
            if meta is None:
                continue
            if manga_id and meta["manga_id"] != manga_id:
                continue
            if chapter_id and meta["chapter_id"] != chapter_id:
                continue
            skeys = sorted(set(page_stages.get(uid, [])))
            if stage_key and stage_key not in skeys:
                continue
            b_flag = uid in bundled_uids or ("bun.assemble" in skeys)
            if has_bundle is not None and b_flag != has_bundle:
                continue

            evaluated = await self._load_heads_with_staleness(
                uid,
                current_sha=meta["content_sha256"],
                chapter_id=meta["chapter_id"] or None,
            )
            stale_flag = any(st for _, _, st, _ in evaluated)
            if is_stale is not None and stale_flag != is_stale:
                continue

            cid = meta["chapter_id"]
            pnum = meta["page_number"]
            thumb_url = f"/api/semantic/pages/{uid}/image" if (meta.get("_internal_object_key") or cid) else None
            upd_dt = page_updated.get(uid) or datetime.now(timezone.utc)
            if upd_dt.tzinfo is None:
                upd_dt = upd_dt.replace(tzinfo=timezone.utc)

            rows.append(
                {
                    "page_uid": uid,
                    "manga_id": meta["manga_id"],
                    "manga_title": manga_titles.get(meta["manga_id"], ""),
                    "chapter_id": cid,
                    "chapter_number": meta["chapter_number"],
                    "page_number": pnum,
                    "width": meta["width"],
                    "height": meta["height"],
                    "thumb_url": thumb_url,
                    "stage_keys": skeys,
                    "stage_count": len(skeys),
                    "has_bundle": b_flag,
                    "is_stale": stale_flag,
                    "updated_at": upd_dt.isoformat().replace("+00:00", "Z"),
                }
            )

        rows.sort(key=lambda r: r["updated_at"], reverse=True)
        total = len(rows)
        sliced = rows[offset : offset + limit]
        return {"items": sliced, "total": total, "limit": limit, "offset": offset}

    async def list_extracted_mangas_summary(self) -> dict[str, Any]:
        """Group all extracted/bundled pages by manga and chapter in natural reading order."""
        heads_col = get_collection(self.db, "sf_feature_heads")
        bundles_col = get_collection(self.db, "sf_page_bundles")
        mangas_col = get_collection(self.db, "mangas")

        page_updated: dict[str, datetime] = {}
        stale_uids: set[str] = set()
        if heads_col is not None:
            async for h in heads_col.find({"subject_type": "page"}):
                uid = str(h.get("subject_id", ""))
                if not uid:
                    continue
                if bool(h.get("is_stale", False)):
                    stale_uids.add(uid)
                upd = h.get("updated_at")
                if isinstance(upd, datetime):
                    if upd.tzinfo is None:
                        upd = upd.replace(tzinfo=timezone.utc)
                    prev = page_updated.get(uid)
                    if prev is None or upd > prev:
                        page_updated[uid] = upd

        if bundles_col is not None:
            async for b in bundles_col.find({}):
                buid = str(b.get("page_uid", ""))
                if not buid:
                    continue
                page_updated.setdefault(buid, datetime.now(timezone.utc))
                prod = b.get("produced_at")
                if isinstance(prod, datetime):
                    if prod.tzinfo is None:
                        prod = prod.replace(tzinfo=timezone.utc)
                    prev = page_updated.get(buid)
                    if prev is None or prod > prev:
                        page_updated[buid] = prod

        manga_titles: dict[str, str] = {}
        if mangas_col is not None:
            async for m in mangas_col.find({}, {"title": 1}):
                manga_titles[str(m["_id"])] = str(m.get("title") or "")

        by_manga: dict[str, dict[str, Any]] = {}
        for uid in sorted(page_updated.keys()):
            meta = await self._find_chapter_page_meta(uid)
            if meta is None:
                continue
            mid = str(meta["manga_id"] or "")
            cid = str(meta["chapter_id"] or "")
            if not mid:
                continue
            upd_dt = page_updated[uid]
            m_entry = by_manga.setdefault(
                mid,
                {
                    "manga_id": mid,
                    "manga_title": manga_titles.get(mid) or mid,
                    "updated_at": upd_dt,
                    "chapters": {},
                },
            )
            if upd_dt > m_entry["updated_at"]:
                m_entry["updated_at"] = upd_dt
            ch_entry = m_entry["chapters"].setdefault(
                cid,
                {
                    "chapter_id": cid,
                    "chapter_number": str(meta["chapter_number"] or ""),
                    "pages": [],
                },
            )
            ch_entry["pages"].append((int(meta["page_number"]), uid, uid in stale_uids))

        items: list[dict[str, Any]] = []
        total_pages_all = 0
        for m_entry in by_manga.values():
            ch_list: list[dict[str, Any]] = []
            manga_stale = 0
            manga_total = 0
            for ch_entry in m_entry["chapters"].values():
                sorted_pages = sorted(ch_entry["pages"], key=lambda x: (x[0], x[1]))
                ch_stale = sum(1 for _, _, st in sorted_pages if st)
                ch_uids = [u for _, u, _ in sorted_pages]
                manga_stale += ch_stale
                manga_total += len(ch_uids)
                ch_list.append(
                    {
                        "chapter_id": ch_entry["chapter_id"],
                        "chapter_number": ch_entry["chapter_number"],
                        "page_count": len(ch_uids),
                        "stale_pages": ch_stale,
                        "page_uids": ch_uids,
                    }
                )
            ch_list.sort(key=lambda c: _chapter_sort_key(c["chapter_number"]))
            total_pages_all += manga_total
            items.append(
                {
                    "manga_id": m_entry["manga_id"],
                    "manga_title": m_entry["manga_title"],
                    "total_pages": manga_total,
                    "stale_pages": manga_stale,
                    "updated_at": m_entry["updated_at"].isoformat().replace("+00:00", "Z"),
                    "chapters": ch_list,
                }
            )

        items.sort(key=lambda x: x["updated_at"], reverse=True)
        return {"items": items, "total_mangas": len(items), "total_pages": total_pages_all}

    async def get_page_feature_heads(self, page_uid: str) -> list[FeatureHeadDTO]:
        meta = await self._find_chapter_page_meta(page_uid)
        if meta is None:
            raise SemanticRecordNotFoundError(f"Page '{page_uid}' not found")

        evaluated = await self._load_heads_with_staleness(
            page_uid,
            current_sha=meta["content_sha256"],
            chapter_id=meta["chapter_id"] or None,
        )
        out: list[FeatureHeadDTO] = []
        for _h, fdoc, is_st, st_reason in evaluated:
            q = fdoc.get("quality") or {}
            q_summary = {
                "conf_status": q.get("conf_status", "uncalibrated"),
                "qa_gate_tier": q.get("qa_gate_tier", "T0_UNCALIBRATED"),
                "raw_conf": q.get("raw_conf"),
            }
            prod = fdoc.get("produced_at") or datetime.now(timezone.utc)
            if isinstance(prod, datetime) and prod.tzinfo is None:
                prod = prod.replace(tzinfo=timezone.utc)
            out.append(
                FeatureHeadDTO(
                    stage_key=str(fdoc["stage_key"]),
                    feature_id=str(fdoc["_id"]),
                    mode=str(fdoc.get("mode", "exact")),
                    stage_version=str(fdoc.get("stage_version", "1.0.0")),
                    is_stale=is_st,
                    stale_reason=st_reason,
                    q_summary=q_summary,
                    produced_at=prod,
                )
            )
        return out

    async def get_feature_detail(self, feature_id: str) -> dict[str, Any]:
        features_col = get_collection(self.db, "sf_features")
        if features_col is None or not ObjectId.is_valid(feature_id):
            raise SemanticRecordNotFoundError(f"Feature '{feature_id}' not found")
        fdoc = await features_col.find_one({"_id": ObjectId(feature_id)})
        if fdoc is None:
            raise SemanticRecordNotFoundError(f"Feature '{feature_id}' not found")

        cleaned = _clean_bson(fdoc)
        cleaned["feature_id"] = str(fdoc["_id"])
        # Strip any internal MinIO keys from `artifact_refs`
        safe_arts = []
        for aref in cleaned.get("artifact_refs") or []:
            if isinstance(aref, dict):
                safe_arts.append({"kind": aref.get("kind"), "sha256": aref.get("sha256"), "bytes": aref.get("bytes")})
        cleaned["artifact_refs"] = safe_arts

        raw_payload_bytes = len(json.dumps(cleaned.get("payload") or {}, ensure_ascii=False).encode("utf-8"))
        if raw_payload_bytes > MAX_INLINE_PAYLOAD_BYTES:
            cleaned["payload"] = None
            cleaned["payload_omitted_reason"] = "exceeds_1mb"
        return cleaned

    async def get_page_bundle(self, page_uid: str, *, coords: CoordMode = "normalized") -> dict[str, Any]:
        meta = await self._find_chapter_page_meta(page_uid)
        if meta is None:
            raise SemanticRecordNotFoundError(f"Page '{page_uid}' not found")

        bundles_col = get_collection(self.db, "sf_page_bundles")
        bdoc: dict[str, Any] | None = None
        if bundles_col is not None:
            bdocs = await bundles_col.find({"page_uid": page_uid}).sort("produced_at", -1).limit(1).to_list(length=1)
            if bdocs:
                bdoc = bdocs[0]

        if bdoc is None:
            # Check `bun.assemble` head payload fallback
            evaluated = await self._load_heads_with_staleness(page_uid, current_sha=meta["content_sha256"])
            for _h, fdoc, _, _ in evaluated:
                if fdoc.get("stage_key") == "bun.assemble" and isinstance(
                    (fdoc.get("payload") or {}).get("bundle"), dict
                ):
                    bdoc = fdoc["payload"]["bundle"]
                    break

        if bdoc is None:
            raise SemanticRecordNotFoundError(f"Bundle for page '{page_uid}' not found")

        return sanitize_bundle_for_client(
            bdoc,
            page_uid=page_uid,
            coords=coords,
            width=meta["width"],
            height=meta["height"],
        )

    async def get_page_image_bytes(self, page_uid: str) -> tuple[bytes, str]:
        """Stream original page image from MinIO by `page_uid` without exposing raw `object_key`."""
        meta = await self._find_chapter_page_meta(page_uid)
        if meta is None:
            raise SemanticRecordNotFoundError(f"Page '{page_uid}' not found")
        obj_key = meta.get("_internal_object_key")
        if not obj_key or self.minio is None:
            raise SemanticRecordNotFoundError(f"Image not available for page '{page_uid}'")
        try:
            data, content_type = await asyncio.to_thread(self.minio.get_object_stream, str(obj_key))
            return data, content_type or "image/jpeg"
        except Exception as exc:
            raise SemanticRecordNotFoundError(f"Page image not found in storage for '{page_uid}'") from exc

    async def get_page_layer_bytes(self, page_uid: str, layer_kind: str) -> tuple[bytes, str]:
        if layer_kind not in ALLOWED_LAYER_KINDS:
            raise ExportValidationError("INVALID_LAYER_KIND", f"Layer '{layer_kind}' không hợp lệ.", status_code=400)

        bundles_col = get_collection(self.db, "sf_page_bundles")
        bdoc = None
        if bundles_col is not None:
            bdocs = await bundles_col.find({"page_uid": page_uid}).sort("produced_at", -1).limit(1).to_list(length=1)
            if bdocs:
                bdoc = bdocs[0]
        if bdoc is None:
            raise SemanticRecordNotFoundError(f"Bundle for page '{page_uid}' not found")

        asset_entry = (bdoc.get("assets") or {}).get(layer_kind)
        if not isinstance(asset_entry, dict) or not asset_entry.get("key"):
            raise SemanticRecordNotFoundError(f"Layer '{layer_kind}' not available on page '{page_uid}'")

        key = str(asset_entry["key"])
        try:
            data, content_type = await asyncio.to_thread(self.minio.get_object_stream, key)
            return data, content_type
        except Exception as exc:
            raise SemanticRecordNotFoundError(f"Layer artifact not found in storage: {layer_kind}") from exc

    async def render_overlay_png(self, page_uid: str, *, layers: set[str] | None = None) -> bytes:
        meta = await self._find_chapter_page_meta(page_uid)
        if meta is None:
            raise SemanticRecordNotFoundError(f"Page '{page_uid}' not found")

        enabled_layers = layers or {"panels", "balloons", "text", "entities"}
        obj_key = meta.get("_internal_object_key")
        im: Image.Image | None = None
        if obj_key and self.minio is not None:
            try:
                raw_bytes, _ = await asyncio.to_thread(self.minio.get_object_stream, str(obj_key))
                im = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
            except Exception:
                im = None
        if im is None:
            im = Image.new("RGB", (max(64, meta["width"]), max(64, meta["height"])), color=(250, 250, 250))

        w, h = im.size
        try:
            bundle = await self.get_page_bundle(page_uid, coords="normalized")
        except SemanticRecordNotFoundError:
            bundle = {}

        draw = ImageDraw.Draw(im)
        if "panels" in enabled_layers:
            for p in bundle.get("panels") or []:
                bx1, by1, bx2, by2 = [float(c) for c in (p.get("bbox") or [0, 0, 0, 0])]
                draw.rectangle([bx1 * w, by1 * h, bx2 * w, by2 * h], outline=(249, 115, 22), width=3)
        if "balloons" in enabled_layers:
            for b in bundle.get("balloons") or []:
                bx1, by1, bx2, by2 = [float(c) for c in (b.get("bbox") or [0, 0, 0, 0])]
                draw.rectangle([bx1 * w, by1 * h, bx2 * w, by2 * h], outline=(14, 165, 233), width=2)
        if "text" in enabled_layers:
            for t in bundle.get("text_elements") or []:
                bx1, by1, bx2, by2 = [float(c) for c in (t.get("bbox") or [0, 0, 0, 0])]
                draw.rectangle([bx1 * w, by1 * h, bx2 * w, by2 * h], outline=(34, 197, 94), width=2)
        if "entities" in enabled_layers:
            for e in bundle.get("entities") or []:
                bx1, by1, bx2, by2 = [float(c) for c in (e.get("bbox") or [0, 0, 0, 0])]
                draw.rectangle([bx1 * w, by1 * h, bx2 * w, by2 * h], outline=(168, 85, 247), width=2)

        buf = io.BytesIO()
        im.save(buf, format="PNG")
        return buf.getvalue()

    async def assemble_page_record(
        self,
        page_uid: str,
        *,
        stages: list[str] | None = None,
        include_payload: bool = True,
        coords: CoordMode = "normalized",
        compact: bool = False,
    ) -> dict[str, Any]:
        """Assemble canonical `sf-page-record/1` JSON (`03 §10`, `schemas/semantic_page_record_v1.example.json`)."""
        meta = await self._find_chapter_page_meta(page_uid)
        if meta is None:
            raise SemanticRecordNotFoundError(f"Page '{page_uid}' not found")

        w, h = meta["width"], meta["height"]
        cdoc = meta.get("curation_doc") or {}
        cid = meta["chapter_id"]
        pnum = meta["page_number"]

        curation_block = {
            "status": cdoc.get("status", "PENDING"),
            "effective_status": cdoc.get("effective_status", cdoc.get("status", "PENDING")),
            "eligibility_source": cdoc.get("eligibility_source", "computed"),
            "flags": list(cdoc.get("flags") or []),
            "reasons": _clean_bson(list(cdoc.get("reasons") or [])),
        }

        try:
            bundle_block: dict[str, Any] | None = await self.get_page_bundle(page_uid, coords=coords)
        except SemanticRecordNotFoundError:
            bundle_block = None

        if isinstance(bundle_block, dict):
            geom = bundle_block.get("geometry") or {}
            if isinstance(geom, dict) and geom.get("orig_w") and geom.get("orig_h"):
                w = int(geom["orig_w"])
                h = int(geom["orig_h"])

        evaluated = await self._load_heads_with_staleness(
            page_uid,
            current_sha=meta["content_sha256"],
            chapter_id=cid or None,
        )
        wanted_set = set(stages) if stages else None

        features_out: dict[str, Any] = {}
        vectors_out: dict[str, list[dict[str, Any]]] = {}
        seen_models: dict[str, dict[str, Any]] = {}
        seen_jobs: set[str] = set()
        stage_versions: dict[str, str] = {}
        config_hashes: dict[str, str] = {}
        prompt_hashes: dict[str, str] = {}
        model_records = await load_model_records(self.db)
        all_specs = {s.key: s for s in self.reg.list_stages()}
        page_entity_ids = {
            str(e.get("entity_id"))
            for e in ((bundle_block or {}).get("entities") or [])
            if isinstance(e, dict) and e.get("entity_id")
        }

        def _compact_payload(stage_k: str, raw_p: dict[str, Any]) -> dict[str, Any]:
            if not compact:
                return raw_p
            if stage_k == "chr.pose":
                chars_cmp: list[dict[str, Any]] = []
                for ch in raw_p.get("characters") or []:
                    if not isinstance(ch, dict):
                        continue
                    kpts = ch.get("keypoints") or []
                    vis_cnt = sum(
                        1 for kp in kpts if isinstance(kp, (list, tuple)) and len(kp) >= 3 and float(kp[2]) >= 0.30
                    )
                    c_out = {k: v for k, v in ch.items() if k != "keypoints"}
                    c_out["pose_summary"] = {
                        "keypoint_count": len(kpts),
                        "visible_keypoints": vis_cnt,
                        "c_hand_mean": ch.get("c_hand_mean"),
                        "hands_free": ch.get("hands_free"),
                        "hand_object_overlap_evaluated": ch.get("hand_object_overlap_evaluated"),
                        "chibi_prob": ch.get("chibi_prob"),
                    }
                    chars_cmp.append(c_out)
                return {**raw_p, "characters": chars_cmp, "compact_keypoints_omitted": True}
            if stage_k == "seq.mnkg":
                all_nodes = raw_p.get("nodes") or []
                all_edges = raw_p.get("edges") or []
                kept_nodes = [
                    nd
                    for nd in all_nodes
                    if isinstance(nd, dict)
                    and (
                        str(nd.get("page_uid") or "") == page_uid
                        or page_uid in (nd.get("page_uids") or [])
                        or str(nd.get("entity_id") or "") in page_entity_ids
                    )
                ]
                kept_ids = {str(nd.get("id")) for nd in kept_nodes if nd.get("id")}
                kept_edges = [
                    ed
                    for ed in all_edges
                    if isinstance(ed, dict)
                    and (
                        str(ed.get("page_uid") or "") == page_uid
                        or str(ed.get("source") or "") in kept_ids
                        or str(ed.get("target") or "") in kept_ids
                    )
                ]
                return {
                    "chapter_id": raw_p.get("chapter_id"),
                    "scoped_to_page_uid": page_uid,
                    "chapter_node_count": int(raw_p.get("node_count", len(all_nodes))),
                    "chapter_edge_count": int(raw_p.get("edge_count", len(all_edges))),
                    "node_count": len(kept_nodes),
                    "edge_count": len(kept_edges),
                    "nodes": kept_nodes,
                    "edges": kept_edges,
                }
            if stage_k == "seq.reid":
                all_clusters = raw_p.get("clusters") or []
                kept_clusters = [
                    cl for cl in all_clusters if isinstance(cl, dict) and page_uid in (cl.get("page_uids") or [])
                ]
                raw_e2c = raw_p.get("entity_to_cluster") or {}
                uid_prefix = f"{page_uid}:"
                kept_e2c = (
                    {
                        str(k): v
                        for k, v in raw_e2c.items()
                        if str(k).startswith(uid_prefix) or (":" not in str(k) and str(k) in page_entity_ids)
                    }
                    if isinstance(raw_e2c, dict)
                    else {}
                )
                return {
                    **raw_p,
                    "scoped_to_page_uid": page_uid,
                    "chapter_cluster_count": int(raw_p.get("cluster_count", len(all_clusters))),
                    "chapter_entity_count": int(
                        raw_p.get("entity_count", len(raw_e2c) if isinstance(raw_e2c, dict) else 0)
                    ),
                    "clusters": kept_clusters,
                    "entity_to_cluster": kept_e2c,
                }
            if stage_k == "cur.t2_layout":
                return {k: v for k, v in raw_p.items() if k != "regions"}
            if stage_k == "vis.tone_motion":
                panels_cmp = [
                    {k: v for k, v in p.items() if k != "feat64"}
                    for p in (raw_p.get("panels") or [])
                    if isinstance(p, dict)
                ]
                return {**raw_p, "panels": panels_cmp, "compact_vectors_omitted": True}
            if stage_k == "seq.scene":
                all_scenes = raw_p.get("scenes") or []
                kept_scenes = [
                    sc for sc in all_scenes if isinstance(sc, dict) and page_uid in (sc.get("page_uids") or [])
                ]
                return {
                    **raw_p,
                    "scoped_to_page_uid": page_uid,
                    "chapter_scene_count": int(raw_p.get("scene_count", len(all_scenes))),
                    "scenes": kept_scenes,
                }
            return raw_p

        for _h, fdoc, is_st, st_reason in evaluated:
            sk = str(fdoc["stage_key"])
            sver = str(fdoc.get("stage_version", "1.0.0"))
            stage_versions[sk] = sver
            cfg_h = str(fdoc.get("config_hash") or "")
            if cfg_h:
                config_hashes[sk] = cfg_h
            raw_payload = fdoc.get("payload") or {}
            if isinstance(raw_payload, dict) and raw_payload.get("prompt_hash"):
                prompt_hashes[sk] = str(raw_payload["prompt_hash"])

            # Always collect model provenance from all stages that ran on this page (even if compact omits intermediate bun.*)
            found_models_on_doc = False
            for m in fdoc.get("models") or []:
                if isinstance(m, dict) and m.get("model_key"):
                    found_models_on_doc = True
                    seen_models[str(m["model_key"])] = {
                        "model_key": m["model_key"],
                        "weights_sha256": m.get("weights_sha256", ""),
                        "license_class": m.get("license_class", "permissive"),
                    }
            if not found_models_on_doc:
                spec_m = all_specs.get(sk)
                for mk in spec_m.model_keys if spec_m else []:
                    mrec = model_records.get(mk)
                    if isinstance(mrec, dict) and mrec.get("status") == "verified":
                        seen_models[mk] = {
                            "model_key": mk,
                            "weights_sha256": str(mrec.get("weights_sha256") or ""),
                            "license_class": str(mrec.get("license_class") or "permissive"),
                        }
            jid = (fdoc.get("run") or {}).get("job_id")
            if jid:
                seen_jobs.add(str(jid))

            if wanted_set is not None:
                if sk not in wanted_set:
                    continue
            elif compact and sk in COMPACT_OMITTED_STAGES:
                continue

            q = fdoc.get("quality") or {}
            entry: dict[str, Any] = {
                "feature_id": str(fdoc["_id"]),
                "mode": str(fdoc.get("mode", "exact")),
                "stage_version": sver,
                "is_stale": is_st,
                "stale_reason": st_reason,
                "q_summary": {
                    "conf_status": q.get("conf_status", "uncalibrated"),
                    "qa_gate_tier": q.get("qa_gate_tier", "T0_UNCALIBRATED"),
                },
            }
            if include_payload:
                clean_p = _clean_bson(raw_payload)
                compact_p = _compact_payload(sk, clean_p) if isinstance(clean_p, dict) else clean_p
                entry["payload"] = transform_coordinates(
                    compact_p,
                    coords=coords,
                    width=w,
                    height=h,
                )
            features_out[sk] = entry

            vrefs = fdoc.get("vector_refs") or []
            if vrefs:
                vectors_out[sk] = [
                    {
                        "slot": vr.get("slot"),
                        "table": vr.get("table"),
                        "vector_id": vr.get("vector_id"),
                        "dim": vr.get("dim"),
                    }
                    for vr in vrefs
                    if isinstance(vr, dict)
                ]

        # Report truthful capability status for explicitly requested stages that have no head on this page
        if wanted_set:
            missing_requested = [sk for sk in (stages or []) if sk not in features_out]
            if missing_requested:
                caps = await evaluate_capabilities_from_db(self.db, sem_settings=self.sem)
                cap_by_key = {c.key: c for c in caps.stages}
                for m_sk in missing_requested:
                    c_info = cap_by_key.get(m_sk)
                    if c_info is not None and c_info.status in {"unavailable", "disabled_by_policy", "not_implemented"}:
                        features_out[m_sk] = {"status": c_info.status, "reasons": list(c_info.reasons)}
                    else:
                        features_out[m_sk] = {"status": "not_computed", "reasons": ["HEAD_NOT_FOUND"]}

        now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        return {
            "schema": "sf-page-record/1",
            "coords": coords,
            "page": {
                "page_uid": page_uid,
                "manga_id": meta["manga_id"],
                "chapter_id": cid,
                "page_number": pnum,
                "content_sha256": meta["content_sha256"],
                "width": w,
                "height": h,
                "image_url": f"/api/semantic/pages/{page_uid}/image"
                if (meta.get("_internal_object_key") or cid)
                else None,
            },
            "curation": curation_block,
            "bundle": bundle_block,
            "features": features_out,
            "vectors": vectors_out,
            "provenance": {
                "models": sorted(seen_models.values(), key=lambda m: str(m.get("model_key") or "")),
                "stage_versions": stage_versions,
                "config_hashes": config_hashes,
                "prompt_hashes": prompt_hashes,
                "jobs": sorted(seen_jobs),
                "generated_at": now_iso,
                "git_commit": _resolve_git_commit(),
            },
        }

    async def invalidate_features(
        self,
        *,
        page_uids: list[str] | None,
        set_id: str | None,
        stage_keys: list[str],
        reason: str,
    ) -> dict[str, Any]:
        """Mark matching `sf_feature_heads` stale without deleting `sf_features` (`09 §6`)."""
        target_uids: set[str] = set(page_uids or [])
        if set_id:
            items_col = get_collection(self.db, "sf_page_set_items")
            if items_col is not None:
                async for it in items_col.find({"set_id": set_id}):
                    if it.get("page_uid"):
                        target_uids.add(str(it["page_uid"]))

        if not target_uids:
            raise ExportValidationError(
                "EMPTY_INVALIDATION_TARGETS",
                "Cần cung cấp `page_uids` hoặc `set_id` có chứa trang để đánh dấu cũ.",
                status_code=400,
            )

        heads_col = get_collection(self.db, "sf_feature_heads")
        now = datetime.now(timezone.utc)
        modified = 0
        if heads_col is not None:
            for uid in sorted(target_uids):
                for sk in stage_keys:
                    res = await heads_col.update_many(
                        {"subject_type": "page", "subject_id": uid, "stage_key": sk},
                        {"$set": {"is_stale": True, "stale_reason": reason, "invalidated_at": now}},
                    )
                    modified += int(getattr(res, "modified_count", 0))

        # Best-effort audit record (`09 §11`)
        audit_col = get_collection(self.db, "audit_logs")
        if audit_col is not None:
            await audit_col.insert_one(
                {
                    "entity_type": "semantic_features",
                    "entity_id": set_id or (sorted(target_uids)[0] if len(target_uids) == 1 else "batch"),
                    "action": "semantic.features.invalidated",
                    "actor": "local_user",
                    "new_value": {
                        "page_count": len(target_uids),
                        "stage_keys": list(stage_keys),
                        "reason": reason,
                        "invalidated_heads": modified,
                    },
                    "timestamp": now,
                }
            )

        return {
            "ok": True,
            "page_count": len(target_uids),
            "stage_keys": list(stage_keys),
            "invalidated_heads": modified,
            "reason": reason,
        }

    @staticmethod
    def _normalize_export_note(note: str | None) -> str | None:
        cleaned = (note or "").strip()[:500]
        return cleaned or None

    @staticmethod
    def _derive_source_label(source_meta: Any) -> str | None:
        if not isinstance(source_meta, dict):
            return None
        name = source_meta.get("name")
        if isinstance(name, str) and name.strip():
            return name.strip()
        for key in ("set_id", "job_id"):
            val = source_meta.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        return None

    @staticmethod
    def _extract_source_manga_ids(source_meta: Any) -> list[str]:
        if not isinstance(source_meta, dict):
            return []
        found: list[str] = []
        seen: set[str] = set()

        def _add(val: Any) -> None:
            if isinstance(val, str):
                s = val.strip()
                if s and s not in seen:
                    seen.add(s)
                    found.append(s)

        spec = source_meta.get("spec")
        if isinstance(spec, dict):
            includes = spec.get("includes")
            if isinstance(includes, list):
                for inc in includes:
                    if isinstance(inc, dict) and isinstance(inc.get("manga_ids"), list):
                        for mid in inc["manga_ids"]:
                            _add(mid)
        snapshot = source_meta.get("selection_snapshot")
        if isinstance(snapshot, dict) and isinstance(snapshot.get("manga_ids"), list):
            for mid in snapshot["manga_ids"]:
                _add(mid)
        _add(source_meta.get("manga_id"))
        return found

    @staticmethod
    def _parse_utc_datetime(value: Any) -> datetime | None:
        if isinstance(value, datetime):
            return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        if isinstance(value, str) and value.strip():
            try:
                dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
                return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
            except ValueError:
                return None
        return None

    async def _resolve_manga_titles(self, manga_ids: set[str]) -> dict[str, str]:
        if not manga_ids:
            return {}
        mangas_col = get_collection(self.db, "mangas")
        if mangas_col is None:
            return {}
        query_ids: list[Any] = []
        for mid in manga_ids:
            query_ids.append(mid)
            if ObjectId.is_valid(mid):
                query_ids.append(ObjectId(mid))
        titles: dict[str, str] = {}
        try:
            docs = await mangas_col.find({"_id": {"$in": query_ids}}, {"title": 1}).to_list(length=len(query_ids) + 10)
            for doc in docs:
                title = doc.get("title")
                if isinstance(title, str) and title.strip():
                    titles[str(doc["_id"])] = title.strip()
        except Exception:
            return titles
        return titles

    async def _enrich_export_docs(self, docs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not docs:
            return []
        now = datetime.now(timezone.utc)
        cleaned_docs = [_clean_bson(d) for d in docs]

        missing_manga_ids: set[str] = set()
        for doc in cleaned_docs:
            existing_titles = doc.get("manga_titles")
            if not isinstance(existing_titles, list) or not existing_titles:
                for mid in self._extract_source_manga_ids(doc.get("source")):
                    missing_manga_ids.add(mid)
        title_map = await self._resolve_manga_titles(missing_manga_ids) if missing_manga_ids else {}

        enriched: list[dict[str, Any]] = []
        for doc in cleaned_docs:
            files = doc.get("files") if isinstance(doc.get("files"), list) else []
            raw_total = doc.get("total_bytes")
            if isinstance(raw_total, int) and raw_total >= 0:
                total_bytes = raw_total
            else:
                total_bytes = sum(int(f.get("bytes") or 0) for f in files if isinstance(f, dict))

            exp_dt = self._parse_utc_datetime(doc.get("expires_at"))
            is_expired = exp_dt is not None and exp_dt < now
            raw_state = doc.get("state")
            state = raw_state if isinstance(raw_state, str) and raw_state.strip() else "completed"
            effective_state = "expired" if is_expired and state in {"completed", "partial"} else state

            raw_source_label = doc.get("source_label")
            source_label = (
                raw_source_label.strip()
                if isinstance(raw_source_label, str) and raw_source_label.strip()
                else self._derive_source_label(doc.get("source"))
            )

            existing_titles = doc.get("manga_titles")
            if isinstance(existing_titles, list) and existing_titles:
                manga_titles = [t for t in existing_titles if isinstance(t, str) and t.strip()]
            else:
                manga_titles = []
                seen_titles: set[str] = set()
                for mid in self._extract_source_manga_ids(doc.get("source")):
                    t = title_map.get(mid)
                    if t and t not in seen_titles:
                        seen_titles.add(t)
                        manga_titles.append(t)

            rec_count = doc.get("record_count")
            record_count = rec_count if isinstance(rec_count, int) else 0
            req_raw = doc.get("requested_count")
            requested_count = req_raw if isinstance(req_raw, int) else record_count
            miss_raw = doc.get("missing_count")
            missing_count = miss_raw if isinstance(miss_raw, int) else 0

            doc["total_bytes"] = total_bytes
            doc["is_expired"] = is_expired
            doc["effective_state"] = effective_state
            doc["source_label"] = source_label
            doc["manga_titles"] = manga_titles
            doc["note"] = doc.get("note") if isinstance(doc.get("note"), str) else None
            doc["error"] = doc.get("error") if isinstance(doc.get("error"), str) else None
            doc["requested_count"] = requested_count
            doc["missing_count"] = missing_count
            doc["compact"] = bool(doc.get("compact", False))
            doc["dq_report"] = _clean_bson(doc.get("dq_report")) if isinstance(doc.get("dq_report"), dict) else None
            enriched.append(doc)

        return enriched

    async def _find_baseline_dq_report(
        self,
        export_id: str,
        source: dict[str, Any] | None,
    ) -> tuple[dict[str, Any] | None, str | None]:
        exports_col = get_collection(self.db, "sf_exports")
        if exports_col is None:
            return None, None
        src = source if isinstance(source, dict) else {}
        base_query: dict[str, Any] = {
            "export_id": {"$ne": export_id},
            "dq_report.results": {"$exists": True, "$ne": []},
        }
        if src.get("set_id"):
            base_query["source.set_id"] = src["set_id"]
        elif src.get("job_id"):
            base_query["source.job_id"] = src["job_id"]
        elif src.get("manga_id"):
            base_query["source.manga_id"] = src["manga_id"]
        else:
            return None, None
        prev_docs = await exports_col.find(base_query).sort("created_at", -1).limit(1).to_list(length=1)
        prev_doc = prev_docs[0] if prev_docs else None
        if isinstance(prev_doc, dict) and isinstance(prev_doc.get("dq_report"), dict):
            return prev_doc["dq_report"], (str(prev_doc.get("export_id") or "") or None)
        return None, None

    async def _read_export_records(self, export_id: str, doc: dict[str, Any]) -> list[dict[str, Any]]:
        from backend.services.semantic.export.dq_report import parse_jsonl_records

        files = [f for f in (doc.get("files") or []) if isinstance(f, dict) and f.get("name")]
        file_names = {str(f["name"]) for f in files}
        if "records.jsonl" in file_names:
            raw_bytes, _, _ = await self.download_export_file(export_id, "records.jsonl")
            return parse_jsonl_records(raw_bytes)
        if "records.parquet" in file_names:
            raw_bytes, _, _ = await self.download_export_file(export_id, "records.parquet")
            try:
                import pyarrow.parquet as pq  # type: ignore[import-not-found]

                table = pq.read_table(io.BytesIO(raw_bytes))
                records: list[dict[str, Any]] = []
                for row in table.to_pylist():
                    raw_rec = row.get("record_json") if isinstance(row, dict) else None
                    if isinstance(raw_rec, str) and raw_rec.strip():
                        records.append(json.loads(raw_rec))
                return records
            except Exception as exc:
                raise ExportValidationError(
                    "DQ_PARQUET_UNSUPPORTED",
                    f"Không thể đọc bản ghi từ records.parquet: {exc}",
                    status_code=422,
                ) from exc
        raise ExportValidationError(
            "DQ_MISSING_RECORDS_FILE",
            "Gói xuất bản không có tệp records.jsonl để kiểm định chất lượng dữ liệu.",
            status_code=422,
        )

    async def create_export(
        self,
        *,
        set_id: str | None = None,
        job_id: str | None = None,
        manga_id: str | None = None,
        chapter_ids: list[str] | None = None,
        page_uids_filter: list[str] | None = None,
        export_format: str = "jsonl",
        stages: list[str] | None = None,
        coords: CoordMode = "normalized",
        include_vectors: bool = False,
        compact: bool = True,
        note: str | None = None,
        include_layers: bool = True,
        include_original: bool = True,
        include_page_images: bool = True,
        include_pdf: bool = True,
        overlay_layers: list[str] | None = None,
        pdf_max_pages: int = 120,
        pdf_render_engine: Literal["auto", "playwright", "pillow"] = "auto",
        operation_id: str | None = None,
    ) -> dict[str, Any]:
        """Build JSONL (+ optional NPY/Parquet/Audit PDF + bulk images ZIP) package & `manifest.json`."""
        from backend.services.semantic.export.progress import get_export_progress_registry

        if not set_id and not job_id and not manga_id and not page_uids_filter:
            raise ExportValidationError(
                "MISSING_EXPORT_SOURCE",
                "Cần chọn `set_id`, `job_id`, `manga_id`, hoặc `page_uids` để xuất dữ liệu.",
                status_code=400,
            )
        if export_format not in {"jsonl", "jsonl+npy", "parquet", "audit_pdf"}:
            raise ExportValidationError(
                "UNSUPPORTED_EXPORT_FORMAT",
                f"Định dạng xuất không hỗ trợ: '{export_format}'.",
                status_code=422,
            )

        clean_note = self._normalize_export_note(note)
        tracker = get_export_progress_registry().start_operation(
            operation_id=operation_id,
            kind="dataset_export",
            title=clean_note or f"Xuất dữ liệu ({export_format})",
            total=0,
            unit="trang",
        )
        try:
            await tracker.update(
                phase="resolve",
                step_label="Đang xác định danh sách trang nguồn",
                progress_pct=2,
            )
            page_uids: list[str] = []
            source_meta: dict[str, Any] = {}
            if set_id:
                sets_col = get_collection(self.db, "sf_page_sets")
                sdoc = await sets_col.find_one({"set_id": set_id}) if sets_col is not None else None
                if sdoc is None:
                    raise SemanticRecordNotFoundError(f"Page set '{set_id}' not found")
                source_meta = {
                    "type": "page_set",
                    "set_id": set_id,
                    "name": sdoc.get("name", ""),
                    "spec": sdoc.get("spec"),
                }
                items_col = get_collection(self.db, "sf_page_set_items")
                if items_col is not None:
                    items = await items_col.find({"set_id": set_id}).sort("order", 1).to_list(length=50000)
                    page_uids = [str(it["page_uid"]) for it in items if it.get("page_uid")]
            elif job_id:
                jobs_col = get_collection(self.db, "sf_jobs")
                jdoc = await jobs_col.find_one({"job_id": job_id}) if jobs_col is not None else None
                if jdoc is None:
                    raise SemanticRecordNotFoundError(f"Job '{job_id}' not found")
                source_meta = {
                    "type": "job",
                    "job_id": job_id,
                    "name": jdoc.get("name", ""),
                    "selection_snapshot": _clean_bson(jdoc.get("selection_snapshot") or {}),
                }
                jp_col = get_collection(self.db, "sf_job_pages")
                if jp_col is not None:
                    jpages = await jp_col.find({"job_id": job_id}).to_list(length=50000)
                    page_uids = sorted(
                        str(jp["page_uid"])
                        for jp in jpages
                        if jp.get("page_uid") and jp.get("role", "selected") == "selected"
                    )
            elif page_uids_filter:
                seen_u: set[str] = set()
                ordered_rows: list[tuple[tuple[int, float, str], int, str]] = []
                for raw_uid in page_uids_filter:
                    u = str(raw_uid).strip()
                    if not u or u in seen_u:
                        continue
                    seen_u.add(u)
                    meta = await self._find_chapter_page_meta(u)
                    if meta is not None:
                        ordered_rows.append(
                            (_chapter_sort_key(str(meta["chapter_number"])), int(meta["page_number"]), u)
                        )
                    else:
                        ordered_rows.append(((2, 0.0, ""), 999999, u))
                ordered_rows.sort(key=lambda r: (r[0], r[1], r[2]))
                page_uids = [u for _, _, u in ordered_rows]
                source_meta = {
                    "type": "pages",
                    "name": f"{len(page_uids)} trang tùy chọn",
                    "page_count": len(page_uids),
                }
            elif manga_id:
                summary = await self.list_extracted_mangas_summary()
                target = next((it for it in summary["items"] if it["manga_id"] == manga_id), None)
                if target is None:
                    raise SemanticRecordNotFoundError(f"No extracted pages found for manga '{manga_id}'")
                wanted_ch = {str(c).strip() for c in (chapter_ids or []) if str(c).strip()}
                selected_cids: list[str] = []
                selected_cnums: list[str] = []
                for ch in target["chapters"]:
                    if wanted_ch and ch["chapter_id"] not in wanted_ch:
                        continue
                    selected_cids.append(ch["chapter_id"])
                    selected_cnums.append(ch["chapter_number"])
                    page_uids.extend(ch["page_uids"])
                m_title = str(target["manga_title"] or manga_id)
                if wanted_ch and selected_cnums:
                    ch_label = ", ".join(f"Ch.{cn}" for cn in selected_cnums[:4])
                    if len(selected_cnums) > 4:
                        ch_label += f" +{len(selected_cnums) - 4}"
                    src_name = f"{m_title} · {ch_label}"
                else:
                    src_name = f"{m_title} · Tất cả chương ({len(page_uids)} trang)"
                source_meta = {
                    "type": "manga",
                    "manga_id": manga_id,
                    "name": src_name,
                    "chapter_ids": selected_cids,
                    "chapter_numbers": selected_cnums,
                }

            export_id = f"exp-{uuid4().hex[:12]}"
            now = datetime.now(timezone.utc)
            expires_at = now + timedelta(days=self.sem.export_ttl_days)
            prefix = f"{self.sem.artifact_prefix.rstrip('/')}/exports/{export_id}"
            total_src = len(page_uids)
            records_end_pct = 22 if export_format == "audit_pdf" else 75
            emit_every = 1 if total_src <= 10 else max(1, total_src // 12)

            await tracker.update(
                phase="records",
                step_label="Đang tổng hợp hồ sơ đặc trưng (Page Record)",
                progress_pct=5,
                current=0,
                total=total_src,
                export_id=export_id,
                detail=f"0/{total_src} trang",
            )

            records: list[dict[str, Any]] = []
            jsonl_lines: list[str] = []
            record_manga_ids: list[str] = []
            seen_rec_mids: set[str] = set()
            for idx, uid in enumerate(page_uids, 1):
                try:
                    rec = await self.assemble_page_record(
                        uid,
                        stages=stages,
                        include_payload=True,
                        coords=coords,
                        compact=compact,
                    )
                    records.append(rec)
                    jsonl_lines.append(json.dumps(rec, ensure_ascii=False, separators=(",", ":")))
                    mid = (rec.get("page") or {}).get("manga_id")
                    if isinstance(mid, str) and mid.strip() and mid not in seen_rec_mids:
                        seen_rec_mids.add(mid)
                        record_manga_ids.append(mid)
                except SemanticRecordNotFoundError:
                    pass
                if idx == 1 or idx == total_src or idx % emit_every == 0:
                    pct = 5 + ((records_end_pct - 5) * idx / max(1, total_src))
                    await tracker.update(
                        phase="records",
                        step_label="Đang tổng hợp hồ sơ đặc trưng (Page Record)",
                        progress_pct=pct,
                        current=idx,
                        total=total_src,
                        export_id=export_id,
                        detail=f"{idx}/{total_src} trang",
                    )

            requested_count = len(page_uids)
            missing_count = max(0, requested_count - len(jsonl_lines))
            if len(jsonl_lines) == 0:
                export_state = "failed"
                export_error: str | None = "Nguồn xuất không có trang hợp lệ nào để đóng gói."
            elif missing_count > 0:
                export_state = "partial"
                export_error = f"Thiếu {missing_count}/{requested_count} trang khi đóng gói dữ liệu."
            else:
                export_state = "completed"
                export_error = None

            manga_id_candidates = set(record_manga_ids) or set(self._extract_source_manga_ids(source_meta))
            title_map = await self._resolve_manga_titles(manga_id_candidates)
            ordered_mids = record_manga_ids or self._extract_source_manga_ids(source_meta)
            manga_titles: list[str] = []
            seen_titles: set[str] = set()
            for mid in ordered_mids:
                title = title_map.get(mid)
                if title and title not in seen_titles:
                    seen_titles.add(title)
                    manga_titles.append(title)
            source_label = self._derive_source_label(source_meta)

            files_meta: list[dict[str, Any]] = []
            dq_report: dict[str, Any] | None = None
            audit_pdf_meta: dict[str, Any] | None = None
            pending_audit_files: dict[str, tuple[bytes, str]] = {}
            records_bytes_for_zip: bytes | None = None

            if export_format == "parquet":
                import pyarrow as pa
                import pyarrow.parquet as pq

                await tracker.update(
                    phase="package",
                    step_label="Đang ghi tệp records.parquet & tải lên MinIO",
                    progress_pct=82,
                    export_id=export_id,
                )
                table = pa.Table.from_pydict(
                    {
                        "page_uid": [str((r.get("page") or {}).get("page_uid") or "") for r in records],
                        "manga_id": [str((r.get("page") or {}).get("manga_id") or "") for r in records],
                        "chapter_id": [str((r.get("page") or {}).get("chapter_id") or "") for r in records],
                        "page_number": [int((r.get("page") or {}).get("page_number") or 0) for r in records],
                        "content_sha256": [str((r.get("page") or {}).get("content_sha256") or "") for r in records],
                        "record_json": jsonl_lines,
                    }
                )
                buf = io.BytesIO()
                pq.write_table(table, buf, compression="snappy")
                pq_bytes = buf.getvalue()
                pq_sha = compute_sha256_bytes(pq_bytes)
                files_meta.append(
                    {
                        "name": "records.parquet",
                        "sha256": pq_sha,
                        "bytes": len(pq_bytes),
                        "content_type": "application/vnd.apache.parquet",
                    }
                )
                await asyncio.to_thread(
                    self.minio.put_object_bytes,
                    f"{prefix}/records.parquet",
                    pq_bytes,
                    "application/vnd.apache.parquet",
                )
            else:
                records_bytes = ("\n".join(jsonl_lines) + ("\n" if jsonl_lines else "")).encode("utf-8")
                records_bytes_for_zip = records_bytes
                records_sha = compute_sha256_bytes(records_bytes)
                files_meta.append(
                    {
                        "name": "records.jsonl",
                        "sha256": records_sha,
                        "bytes": len(records_bytes),
                        "content_type": "application/x-ndjson",
                    }
                )
                await asyncio.to_thread(
                    self.minio.put_object_bytes,
                    f"{prefix}/records.jsonl",
                    records_bytes,
                    "application/x-ndjson",
                )

            if export_format == "audit_pdf" and records:
                from backend.services.semantic.export.audit_pdf import (
                    DEFAULT_OVERLAY_LAYERS,
                    AuditPdfOptions,
                    SemanticAuditPdfService,
                )
                from backend.services.semantic.export.dq_report import evaluate_export_dq

                await tracker.update(
                    phase="dq",
                    step_label="Đang chạy kiểm định chất lượng tự động (DQ-01…20)",
                    progress_pct=24,
                    current=len(records),
                    total=len(records),
                    export_id=export_id,
                )
                baseline_report, baseline_export_id = await self._find_baseline_dq_report(export_id, source_meta)
                dq_report = evaluate_export_dq(
                    records,
                    manifest={"record_count": len(records)},
                    baseline_report=baseline_report,
                    baseline_export_id=baseline_export_id,
                )
                dq_report["export_id"] = export_id
                dq_summ = dq_report.get("summary") or {}
                await tracker.update(
                    phase="dq",
                    step_label="Hoàn tất kiểm định DQ-01…20",
                    progress_pct=28,
                    current=len(records),
                    total=len(records),
                    export_id=export_id,
                    detail=f"{dq_summ.get('pass', 0)} PASS · {dq_summ.get('warn', 0)} WARN · {dq_summ.get('fail', 0)} FAIL",
                )

                allowed_layers = (
                    frozenset(x for x in overlay_layers if x in DEFAULT_OVERLAY_LAYERS)
                    if overlay_layers is not None
                    else DEFAULT_OVERLAY_LAYERS
                )
                audit_svc = SemanticAuditPdfService(self.db, self)
                bundle_res = await audit_svc.build_dataset_audit_artifacts(
                    records,
                    export_id=export_id,
                    source_label=source_label,
                    manga_titles=manga_titles,
                    coords=coords,
                    compact=compact,
                    dq_report=dq_report,
                    options=AuditPdfOptions(
                        layers=allowed_layers,
                        include_layer_strips=include_layers,
                        include_original=include_original,
                        include_page_images=include_page_images,
                        include_pdf=include_pdf,
                        max_pages=pdf_max_pages,
                        render_engine=pdf_render_engine,
                    ),
                    progress_tracker=tracker,
                    progress_range=(28, 86),
                )
                audit_pdf_meta = {
                    "engine": bundle_res.engine_used,
                    "rendered_pages": bundle_res.rendered_pages,
                    "total_pages": bundle_res.total_pages,
                    "include_layers": include_layers,
                    "include_original": include_original,
                    "include_page_images": include_page_images,
                    "include_pdf": include_pdf,
                    "image_files_count": bundle_res.image_files_count,
                    "overlay_layers": sorted(allowed_layers),
                }
                pending_audit_files = {
                    "dq_report.json": (bundle_res.dq_json_bytes, "application/json"),
                    "ai_audit_prompt.md": (bundle_res.prompt_md_bytes, "text/markdown; charset=utf-8"),
                }
                if bundle_res.pdf_bytes is not None:
                    pending_audit_files["audit_report.pdf"] = (bundle_res.pdf_bytes, "application/pdf")
                await tracker.update(
                    phase="package",
                    step_label="Đang tải tệp báo cáo & prompt lên MinIO",
                    progress_pct=88,
                    export_id=export_id,
                )
                for fname, (fbytes, ctype) in pending_audit_files.items():
                    await asyncio.to_thread(self.minio.put_object_bytes, f"{prefix}/{fname}", fbytes, ctype)
                    files_meta.append(
                        {
                            "name": fname,
                            "sha256": compute_sha256_bytes(fbytes),
                            "bytes": len(fbytes),
                            "content_type": ctype,
                        }
                    )
                extra_zip_for_bundle = bundle_res.extra_zip_files
            else:
                extra_zip_for_bundle = {}

            model_records = await load_model_records(self.db)
            manifest = {
                "schema": "sf-export-manifest/1",
                "export_id": export_id,
                "format": export_format,
                "coords": coords,
                "compact": compact,
                "stages_filter": stages,
                "record_count": len(jsonl_lines),
                "requested_count": requested_count,
                "missing_count": missing_count,
                "note": clean_note,
                "manga_titles": manga_titles,
                "source": source_meta,
                "files": list(files_meta),
                "model_registry_snapshot": _clean_bson(model_records),
                "git_commit": _resolve_git_commit(),
                "created_at": now.isoformat().replace("+00:00", "Z"),
                "expires_at": expires_at.isoformat().replace("+00:00", "Z"),
            }
            if audit_pdf_meta is not None:
                manifest["audit_pdf_meta"] = audit_pdf_meta
            manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
            manifest_sha = compute_sha256_bytes(manifest_bytes)
            await asyncio.to_thread(
                self.minio.put_object_bytes,
                f"{prefix}/manifest.json",
                manifest_bytes,
                "application/json",
            )

            stored_files = [
                *files_meta,
                {
                    "name": "manifest.json",
                    "sha256": manifest_sha,
                    "bytes": len(manifest_bytes),
                    "content_type": "application/json",
                },
            ]

            if pending_audit_files and records_bytes_for_zip is not None:
                from backend.services.semantic.export.audit_pdf import build_audit_zip_bytes

                zip_payload = {
                    "records.jsonl": records_bytes_for_zip,
                    "dq_report.json": pending_audit_files["dq_report.json"][0],
                    "ai_audit_prompt.md": pending_audit_files["ai_audit_prompt.md"][0],
                    "manifest.json": manifest_bytes,
                    **extra_zip_for_bundle,
                }
                if "audit_report.pdf" in pending_audit_files:
                    zip_payload["audit_report.pdf"] = pending_audit_files["audit_report.pdf"][0]
                await tracker.update(
                    phase="package",
                    step_label="Đang nén tệp audit_bundle.zip",
                    progress_pct=92,
                    export_id=export_id,
                    detail=f"{len(zip_payload)} tệp bên trong ZIP",
                )
                zip_bytes = await asyncio.to_thread(build_audit_zip_bytes, zip_payload)
                zip_mb = len(zip_bytes) / (1024 * 1024)
                await tracker.update(
                    phase="package",
                    step_label="Đang tải audit_bundle.zip lên MinIO",
                    progress_pct=96,
                    export_id=export_id,
                    detail=f"{zip_mb:.1f} MB",
                )
                await asyncio.to_thread(
                    self.minio.put_object_bytes,
                    f"{prefix}/audit_bundle.zip",
                    zip_bytes,
                    "application/zip",
                )
                stored_files.append(
                    {
                        "name": "audit_bundle.zip",
                        "sha256": compute_sha256_bytes(zip_bytes),
                        "bytes": len(zip_bytes),
                        "content_type": "application/zip",
                    }
                )

            total_bytes = sum(int(f.get("bytes") or 0) for f in stored_files)

            export_doc = {
                "export_id": export_id,
                "source": source_meta,
                "source_label": source_label,
                "manga_titles": manga_titles,
                "format": export_format,
                "coords": coords,
                "compact": compact,
                "record_count": len(jsonl_lines),
                "requested_count": requested_count,
                "missing_count": missing_count,
                "files": stored_files,
                "total_bytes": total_bytes,
                "manifest": manifest,
                "dq_report": dq_report,
                "note": clean_note,
                "error": export_error,
                "state": export_state,
                "created_at": now,
                "updated_at": now,
                "expires_at": expires_at,
            }
            exports_col = get_collection(self.db, "sf_exports")
            if exports_col is not None:
                await exports_col.insert_one(dict(export_doc))

            enriched = (await self._enrich_export_docs([export_doc]))[0]
            await tracker.complete(
                message=f"Hoàn tất đóng gói {export_id} ({len(jsonl_lines)} trang)",
                export_id=export_id,
                detail=f"{total_bytes / (1024 * 1024):.1f} MB · {len(stored_files)} tệp",
                total_bytes=total_bytes,
            )
            return enriched
        except Exception as exc:
            await tracker.fail(
                message="Đóng gói dữ liệu thất bại",
                error=str(exc),
            )
            raise

    async def list_exports(self, *, limit: int = 50) -> dict[str, Any]:
        exports_col = get_collection(self.db, "sf_exports")
        if exports_col is None:
            return {"items": [], "total": 0}
        docs = await exports_col.find({}).sort("created_at", -1).limit(limit).to_list(length=limit)
        enriched = await self._enrich_export_docs(docs)
        return {"items": enriched, "total": len(enriched)}

    async def get_export(self, export_id: str) -> dict[str, Any]:
        exports_col = get_collection(self.db, "sf_exports")
        doc = await exports_col.find_one({"export_id": export_id}) if exports_col is not None else None
        if doc is None:
            raise SemanticRecordNotFoundError(f"Export '{export_id}' not found")
        return (await self._enrich_export_docs([doc]))[0]

    async def update_export_note(self, export_id: str, *, note: str | None) -> dict[str, Any]:
        exports_col = get_collection(self.db, "sf_exports")
        doc = await exports_col.find_one({"export_id": export_id}) if exports_col is not None else None
        if doc is None or exports_col is None:
            raise SemanticRecordNotFoundError(f"Export '{export_id}' not found")
        clean_note = self._normalize_export_note(note)
        now = datetime.now(timezone.utc)
        await exports_col.update_one(
            {"export_id": export_id},
            {"$set": {"note": clean_note, "updated_at": now}},
        )
        updated = dict(doc)
        updated["note"] = clean_note
        updated["updated_at"] = now
        return (await self._enrich_export_docs([updated]))[0]

    async def compute_export_dq_report(
        self,
        export_id: str,
        *,
        force: bool = True,
    ) -> dict[str, Any]:
        """Compute and persist real-data DQ gate report (`sf_exports.dq_report`, `RD-11`)."""
        from backend.services.semantic.export.dq_report import evaluate_export_dq

        exports_col = get_collection(self.db, "sf_exports")
        doc = await exports_col.find_one({"export_id": export_id}) if exports_col is not None else None
        if doc is None:
            raise SemanticRecordNotFoundError(f"Export '{export_id}' not found")

        existing = doc.get("dq_report")
        if not force and isinstance(existing, dict) and existing.get("results"):
            return _clean_bson(existing)

        records = await self._read_export_records(export_id, doc)
        if not records:
            raise ExportValidationError(
                "DQ_EMPTY_EXPORT",
                "Gói xuất bản không chứa bản ghi nào để đánh giá chất lượng dữ liệu.",
                status_code=422,
            )

        baseline_report, baseline_export_id = await self._find_baseline_dq_report(export_id, doc.get("source"))
        manifest = doc.get("manifest") if isinstance(doc.get("manifest"), dict) else None
        report = evaluate_export_dq(
            records,
            manifest=manifest,
            baseline_report=baseline_report,
            baseline_export_id=baseline_export_id,
        )
        report["export_id"] = export_id
        now = datetime.now(timezone.utc)
        if exports_col is not None:
            await exports_col.update_one(
                {"export_id": export_id},
                {"$set": {"dq_report": report, "updated_at": now}},
            )
        return report

    async def generate_audit_pdf_for_export(
        self,
        export_id: str,
        *,
        include_layers: bool = True,
        include_original: bool = True,
        include_page_images: bool = True,
        include_pdf: bool = True,
        overlay_layers: list[str] | None = None,
        pdf_max_pages: int = 120,
        force: bool = False,
        pdf_render_engine: Literal["auto", "playwright", "pillow"] = "auto",
        operation_id: str | None = None,
    ) -> dict[str, Any]:
        """Generate or refresh `audit_report.pdf` + `audit_bundle.zip` attached to an existing export."""
        from backend.services.semantic.export.audit_pdf import (
            DEFAULT_OVERLAY_LAYERS,
            AuditPdfOptions,
            SemanticAuditPdfService,
            build_audit_zip_bytes,
        )
        from backend.services.semantic.export.progress import get_export_progress_registry

        exports_col = get_collection(self.db, "sf_exports")
        doc = await exports_col.find_one({"export_id": export_id}) if exports_col is not None else None
        if doc is None or exports_col is None:
            raise SemanticRecordNotFoundError(f"Export '{export_id}' not found")

        existing_files = [f for f in (doc.get("files") or []) if isinstance(f, dict) and f.get("name")]
        existing_names = {str(f["name"]) for f in existing_files}
        if (
            not force
            and "audit_bundle.zip" in existing_names
            and (not include_pdf or "audit_report.pdf" in existing_names)
        ):
            return (await self._enrich_export_docs([doc]))[0]

        tracker = get_export_progress_registry().start_operation(
            operation_id=operation_id,
            kind="audit_pdf_attach",
            title=f"Bổ sung PDF kiểm định ({export_id})",
            total=int(doc.get("record_count") or 0),
            unit="trang",
            export_id=export_id,
        )
        try:
            await tracker.update(
                phase="resolve",
                step_label="Đang đọc siêu dữ liệu gói xuất bản",
                progress_pct=4,
                export_id=export_id,
            )
            records = await self._read_export_records(export_id, doc)
            if not records:
                raise ExportValidationError(
                    "AUDIT_PDF_EMPTY_EXPORT",
                    "Gói xuất bản không chứa bản ghi nào để tạo báo cáo PDF kiểm định.",
                    status_code=422,
                )
            await tracker.update(
                phase="records",
                step_label="Đã tải hồ sơ Page Record từ gói xuất",
                progress_pct=12,
                current=len(records),
                total=len(records),
                export_id=export_id,
                detail=f"{len(records)} trang",
            )

            dq_report = doc.get("dq_report")
            if not isinstance(dq_report, dict) or not dq_report.get("results"):
                await tracker.update(
                    phase="dq",
                    step_label="Đang chạy kiểm định chất lượng tự động (DQ-01…20)",
                    progress_pct=20,
                    current=len(records),
                    total=len(records),
                    export_id=export_id,
                )
                dq_report = await self.compute_export_dq_report(export_id, force=True)

            coords_raw = str(doc.get("coords") or "normalized")
            coords: CoordMode = (
                coords_raw  # type: ignore[assignment]
                if coords_raw in {"normalized", "pixel", "lmm_1000"}
                else "normalized"
            )
            compact = bool(doc.get("compact", False))
            source_label = doc.get("source_label") or self._derive_source_label(doc.get("source"))
            manga_titles = list(doc.get("manga_titles") or [])
            allowed_layers = (
                frozenset(x for x in overlay_layers if x in DEFAULT_OVERLAY_LAYERS)
                if overlay_layers is not None
                else DEFAULT_OVERLAY_LAYERS
            )

            audit_svc = SemanticAuditPdfService(self.db, self)
            bundle_res = await audit_svc.build_dataset_audit_artifacts(
                records,
                export_id=export_id,
                source_label=source_label,
                manga_titles=manga_titles,
                coords=coords,
                compact=compact,
                dq_report=dq_report,
                options=AuditPdfOptions(
                    layers=allowed_layers,
                    include_layer_strips=include_layers,
                    include_original=include_original,
                    include_page_images=include_page_images,
                    include_pdf=include_pdf,
                    max_pages=pdf_max_pages,
                    render_engine=pdf_render_engine,
                ),
                progress_tracker=tracker,
                progress_range=(24, 85),
            )

            prefix = f"{self.sem.artifact_prefix.rstrip('/')}/exports/{export_id}"
            new_files_map: dict[str, dict[str, Any]] = {}
            uploads: list[tuple[str, bytes, str]] = [
                ("dq_report.json", bundle_res.dq_json_bytes, "application/json"),
                ("ai_audit_prompt.md", bundle_res.prompt_md_bytes, "text/markdown; charset=utf-8"),
            ]
            if bundle_res.pdf_bytes is not None:
                uploads.insert(0, ("audit_report.pdf", bundle_res.pdf_bytes, "application/pdf"))
            await tracker.update(
                phase="package",
                step_label="Đang tải tệp báo cáo PDF lên MinIO",
                progress_pct=88,
                export_id=export_id,
            )
            for fname, fbytes, ctype in uploads:
                await asyncio.to_thread(self.minio.put_object_bytes, f"{prefix}/{fname}", fbytes, ctype)
                new_files_map[fname] = {
                    "name": fname,
                    "sha256": compute_sha256_bytes(fbytes),
                    "bytes": len(fbytes),
                    "content_type": ctype,
                }

            manifest = dict(doc.get("manifest") or {}) if isinstance(doc.get("manifest"), dict) else {}
            manifest["audit_pdf_meta"] = {
                "engine": bundle_res.engine_used,
                "rendered_pages": bundle_res.rendered_pages,
                "total_pages": bundle_res.total_pages,
                "include_layers": include_layers,
                "include_original": include_original,
                "include_page_images": include_page_images,
                "include_pdf": include_pdf,
                "image_files_count": bundle_res.image_files_count,
                "overlay_layers": sorted(allowed_layers),
            }
            manifest_bytes = json.dumps(_clean_bson(manifest), ensure_ascii=False, indent=2).encode("utf-8")
            await asyncio.to_thread(
                self.minio.put_object_bytes,
                f"{prefix}/manifest.json",
                manifest_bytes,
                "application/json",
            )
            new_files_map["manifest.json"] = {
                "name": "manifest.json",
                "sha256": compute_sha256_bytes(manifest_bytes),
                "bytes": len(manifest_bytes),
                "content_type": "application/json",
            }

            zip_entries: dict[str, bytes] = {
                "dq_report.json": bundle_res.dq_json_bytes,
                "ai_audit_prompt.md": bundle_res.prompt_md_bytes,
                "manifest.json": manifest_bytes,
                **bundle_res.extra_zip_files,
            }
            if bundle_res.pdf_bytes is not None:
                zip_entries["audit_report.pdf"] = bundle_res.pdf_bytes
            if "records.jsonl" in existing_names:
                rec_bytes, _, _ = await self.download_export_file(export_id, "records.jsonl")
                zip_entries["records.jsonl"] = rec_bytes
            elif "records.parquet" in existing_names:
                rec_bytes, _, _ = await self.download_export_file(export_id, "records.parquet")
                zip_entries["records.parquet"] = rec_bytes

            await tracker.update(
                phase="package",
                step_label="Đang nén tệp audit_bundle.zip",
                progress_pct=93,
                export_id=export_id,
                detail=f"{len(zip_entries)} tệp",
            )
            zip_bytes = await asyncio.to_thread(build_audit_zip_bytes, zip_entries)
            await tracker.update(
                phase="package",
                step_label="Đang tải audit_bundle.zip lên MinIO",
                progress_pct=97,
                export_id=export_id,
                detail=f"{len(zip_bytes) / (1024 * 1024):.1f} MB",
            )
            await asyncio.to_thread(
                self.minio.put_object_bytes,
                f"{prefix}/audit_bundle.zip",
                zip_bytes,
                "application/zip",
            )
            new_files_map["audit_bundle.zip"] = {
                "name": "audit_bundle.zip",
                "sha256": compute_sha256_bytes(zip_bytes),
                "bytes": len(zip_bytes),
                "content_type": "application/zip",
            }

            merged_files = [f for f in existing_files if str(f["name"]) not in new_files_map]
            merged_files.extend(new_files_map.values())
            total_bytes = sum(int(f.get("bytes") or 0) for f in merged_files)
            now = datetime.now(timezone.utc)
            await exports_col.update_one(
                {"export_id": export_id},
                {
                    "$set": {
                        "files": merged_files,
                        "total_bytes": total_bytes,
                        "manifest": manifest,
                        "dq_report": dq_report,
                        "updated_at": now,
                    }
                },
            )
            updated_doc = dict(doc)
            updated_doc["files"] = merged_files
            updated_doc["total_bytes"] = total_bytes
            updated_doc["manifest"] = manifest
            updated_doc["dq_report"] = dq_report
            updated_doc["updated_at"] = now
            enriched = (await self._enrich_export_docs([updated_doc]))[0]
            await tracker.complete(
                message=f"Đã tạo gói kiểm định AI cho {export_id}",
                export_id=export_id,
                detail=f"{total_bytes / (1024 * 1024):.1f} MB",
                total_bytes=total_bytes,
            )
            return enriched
        except Exception as exc:
            await tracker.fail(message="Tạo PDF kiểm định thất bại", error=str(exc))
            raise

    async def generate_single_page_audit_pdf(
        self,
        page_uid: str,
        *,
        coords: CoordMode = "normalized",
        layers: set[str] | None = None,
        include_layers: bool = True,
        include_original: bool = True,
        compact: bool = False,
        pdf_render_engine: Literal["auto", "playwright", "pillow"] = "auto",
        operation_id: str | None = None,
    ) -> bytes:
        from backend.services.semantic.export.audit_pdf import (
            DEFAULT_OVERLAY_LAYERS,
            AuditPdfOptions,
            SemanticAuditPdfService,
        )
        from backend.services.semantic.export.progress import get_export_progress_registry

        allowed = frozenset(layers & DEFAULT_OVERLAY_LAYERS) if layers is not None else DEFAULT_OVERLAY_LAYERS
        tracker = get_export_progress_registry().start_operation(
            operation_id=operation_id,
            kind="single_page_pdf",
            title=f"PDF kiểm định trang {page_uid[:8]}",
            total=1,
            unit="trang",
        )
        try:
            audit_svc = SemanticAuditPdfService(self.db, self)
            pdf_bytes, engine_used, _rec = await audit_svc.build_single_page_audit_pdf(
                page_uid,
                coords=coords,
                compact=compact,
                options=AuditPdfOptions(
                    layers=allowed,
                    include_layer_strips=include_layers,
                    include_original=include_original,
                    render_engine=pdf_render_engine,
                ),
                progress_tracker=tracker,
            )
            await tracker.complete(
                message=f"Sẵn sàng tải PDF kiểm định ({page_uid[:8]})",
                detail=f"{len(pdf_bytes) / 1024:.0f} KB · engine={engine_used}",
                total_bytes=len(pdf_bytes),
            )
            return pdf_bytes
        except Exception as exc:
            await tracker.fail(message="Tạo PDF kiểm định trang thất bại", error=str(exc))
            raise

    async def generate_single_page_audit_bundle_zip(
        self,
        page_uid: str,
        *,
        coords: CoordMode = "normalized",
        layers: set[str] | None = None,
        include_layers: bool = True,
        include_original: bool = True,
        compact: bool = False,
        pdf_render_engine: Literal["auto", "playwright", "pillow"] = "auto",
        operation_id: str | None = None,
    ) -> bytes:
        from backend.services.semantic.export.audit_pdf import (
            DEFAULT_OVERLAY_LAYERS,
            AuditPdfOptions,
            SemanticAuditPdfService,
        )
        from backend.services.semantic.export.progress import get_export_progress_registry

        allowed = frozenset(layers & DEFAULT_OVERLAY_LAYERS) if layers is not None else DEFAULT_OVERLAY_LAYERS
        tracker = get_export_progress_registry().start_operation(
            operation_id=operation_id,
            kind="single_page_bundle",
            title=f"Gói AI kiểm định trang {page_uid[:8]}",
            total=1,
            unit="trang",
        )
        try:
            audit_svc = SemanticAuditPdfService(self.db, self)
            zip_bytes, engine_used = await audit_svc.build_single_page_audit_zip(
                page_uid,
                coords=coords,
                compact=compact,
                options=AuditPdfOptions(
                    layers=allowed,
                    include_layer_strips=include_layers,
                    include_original=include_original,
                    render_engine=pdf_render_engine,
                ),
                progress_tracker=tracker,
            )
            await tracker.complete(
                message=f"Sẵn sàng tải gói AI (.zip) cho {page_uid[:8]}",
                detail=f"{len(zip_bytes) / 1024:.0f} KB · engine={engine_used}",
                total_bytes=len(zip_bytes),
            )
            return zip_bytes
        except Exception as exc:
            await tracker.fail(message="Tạo gói AI kiểm định trang thất bại", error=str(exc))
            raise

    async def download_export_file(self, export_id: str, file_name: str) -> tuple[bytes, str, str]:
        safe_name = _validate_safe_export_filename(file_name)
        exports_col = get_collection(self.db, "sf_exports")
        doc = await exports_col.find_one({"export_id": export_id}) if exports_col is not None else None
        if doc is None:
            raise SemanticRecordNotFoundError(f"Export '{export_id}' not found")

        allowed_files = {str(f["name"]): f for f in (doc.get("files") or []) if isinstance(f, dict) and f.get("name")}
        if safe_name not in allowed_files:
            raise SemanticRecordNotFoundError(f"File '{safe_name}' not found in export '{export_id}'")

        key = f"{self.sem.artifact_prefix.rstrip('/')}/exports/{export_id}/{safe_name}"
        try:
            data, ctype = await asyncio.to_thread(self.minio.get_object_stream, key)
            return data, (allowed_files[safe_name].get("content_type") or ctype), safe_name
        except Exception as exc:
            raise SemanticRecordNotFoundError(f"Export object missing in storage: {safe_name}") from exc

    async def gc_expired_exports(
        self,
        *,
        now: datetime | None = None,
        dry_run: bool = True,
    ) -> dict[str, Any]:
        """Identify and delete expired `sf_exports` records and their MinIO package objects (`P-06`)."""
        exports_col = get_collection(self.db, "sf_exports")
        if exports_col is None:
            return {
                "dry_run": dry_run,
                "expired_exports_found": 0,
                "deleted_exports": 0,
                "deleted_objects": 0,
            }

        ref_now = now or datetime.now(timezone.utc)
        if ref_now.tzinfo is None:
            ref_now = ref_now.replace(tzinfo=timezone.utc)

        all_docs = await exports_col.find({}).to_list(length=5000)
        expired_docs: list[dict[str, Any]] = []
        for doc in all_docs:
            exp_val = doc.get("expires_at")
            if isinstance(exp_val, str):
                try:
                    exp_val = datetime.fromisoformat(exp_val.replace("Z", "+00:00"))
                except ValueError:
                    continue
            if not isinstance(exp_val, datetime):
                continue
            if exp_val.tzinfo is None:
                exp_val = exp_val.replace(tzinfo=timezone.utc)
            if exp_val < ref_now:
                expired_docs.append(doc)

        deleted_exports = 0
        deleted_objects = 0
        delete_fn = getattr(self.minio, "delete_cover", None) if self.minio is not None else None

        if not dry_run:
            prefix_root = self.sem.artifact_prefix.rstrip("/")
            for doc in expired_docs:
                export_id = str(doc.get("export_id") or "")
                if export_id and callable(delete_fn):
                    for fmeta in doc.get("files") or []:
                        fname = str(fmeta.get("name") or "") if isinstance(fmeta, dict) else ""
                        if not fname:
                            continue
                        obj_key = f"{prefix_root}/exports/{export_id}/{fname}"
                        try:
                            if await asyncio.to_thread(delete_fn, obj_key):
                                deleted_objects += 1
                        except Exception:
                            pass
                res = await exports_col.delete_one({"export_id": export_id})
                deleted_exports += int(getattr(res, "deleted_count", 1))

        return {
            "dry_run": dry_run,
            "expired_exports_found": len(expired_docs),
            "deleted_exports": deleted_exports,
            "deleted_objects": deleted_objects,
        }
