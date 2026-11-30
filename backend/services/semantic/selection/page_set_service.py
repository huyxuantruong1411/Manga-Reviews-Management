"""Page Sets management service: static/dynamic sets, freeze, set algebra & export (SF-111, 05 §5)."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.curation.service import _safe_audit
from backend.services.semantic.selection.resolver import SelectionError, SelectionResolver
from backend.services.semantic.store.artifact_store import get_collection


class PageSetError(Exception):
    def __init__(self, status_code: int, code: str, message: str, *, hint: str = "") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.hint = hint


def _serialize_set_doc(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        "set_id": str(doc["set_id"]),
        "name": str(doc["name"]),
        "description": str(doc.get("description") or ""),
        "kind": str(doc.get("kind", "static")),
        "frozen": bool(doc.get("frozen", False)),
        "counts": dict(doc.get("counts") or {}),
        "spec": doc.get("spec"),
        "tags": list(doc.get("tags") or []),
        "created_at": doc["created_at"],
        "updated_at": doc["updated_at"],
    }


class PageSetService:
    """CRUD, freeze, algebra & export for `sf_page_sets` and `sf_page_set_items`."""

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

    def _resolver(self) -> SelectionResolver:
        return SelectionResolver(db=self.db, minio_svc=self.minio, sem_settings=self.sem)

    async def create_set(
        self,
        *,
        name: str,
        description: str = "",
        kind: str = "static",
        spec: dict[str, Any] | None = None,
        page_uids: list[str] | None = None,
        freeze: bool = False,
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        if spec is None and page_uids is None:
            raise PageSetError(400, "INVALID_SPEC", "Cần cung cấp `spec` hoặc `page_uids` để tạo tập trang.")

        raw_spec = (
            spec
            if spec is not None
            else {"version": 1, "includes": [{"type": "page_uids", "ids": list(page_uids or [])}]}
        )
        resolver = self._resolver()
        try:
            preview = await resolver.preview(raw_spec, use_cache=False)
        except SelectionError as exc:
            raise PageSetError(exc.status_code, exc.code, exc.message, hint=exc.hint) from exc

        selected_uids: list[str] = list(preview["selectable_page_uids"])
        if len(selected_uids) > self.sem.max_pages_per_set:
            raise PageSetError(
                422,
                "SELECTION_TOO_LARGE",
                f"Số trang ({len(selected_uids)}) vượt giới hạn tập ({self.sem.max_pages_per_set}).",
            )

        now = datetime.now(timezone.utc)
        set_id = f"set-{uuid4().hex[:12]}"
        totals = preview["totals"]
        counts = {
            "total": len(selected_uids),
            "eligible": len(selected_uids),
            "review": int(totals.get("review", 0)),
            "blocked": int(totals.get("blocked", 0)),
            "not_curated": int(totals.get("not_curated", 0)),
        }

        sets_col = get_collection(self.db, "sf_page_sets")
        items_col = get_collection(self.db, "sf_page_set_items")
        doc = {
            "set_id": set_id,
            "name": name,
            "description": description,
            "kind": kind,
            "spec": preview["spec_normalized"],
            "frozen": bool(freeze),
            "counts": counts,
            "tags": list(tags or []),
            "created_at": now,
            "updated_at": now,
        }
        if sets_col is not None:
            await sets_col.insert_one(doc)

        if kind == "static" and items_col is not None and selected_uids:
            item_meta = {it["page_uid"]: it for it in preview.get("matched_items", [])}
            added_by = "manual" if (page_uids is not None and spec is None) else "spec"
            rows = []
            for idx, uid in enumerate(selected_uids):
                m = item_meta.get(uid, {})
                rows.append(
                    {
                        "set_id": set_id,
                        "order": idx,
                        "page_uid": uid,
                        "chapter_id": str(m.get("chapter_id", "")),
                        "manga_id": str(m.get("manga_id", "")),
                        "page_number": int(m.get("page_number", 1)),
                        "added_by": added_by,
                    }
                )
            await items_col.insert_many(rows)

        await _safe_audit(
            entity_id=set_id,
            action="semantic.page_set.created",
            new_value=name,
            details={"kind": kind, "total": counts["total"], "frozen": bool(freeze)},
        )
        return _serialize_set_doc(doc)

    async def list_sets(
        self, *, kind: str | None = None, tag: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        sets_col = get_collection(self.db, "sf_page_sets")
        if sets_col is None:
            return []
        q: dict[str, Any] = {}
        if kind:
            q["kind"] = kind
        if tag:
            q["tags"] = tag
        docs = await sets_col.find(q).sort([("updated_at", -1)]).limit(limit).to_list(length=limit)
        return [_serialize_set_doc(d) for d in docs]

    async def get_set(self, set_id: str) -> dict[str, Any]:
        sets_col = get_collection(self.db, "sf_page_sets")
        doc = await sets_col.find_one({"set_id": set_id}) if sets_col is not None else None
        if not doc:
            raise PageSetError(404, "NOT_FOUND", f"Không tìm thấy tập trang {set_id}.")
        return _serialize_set_doc(doc)

    async def _resolve_set_item_rows(self, sdoc: dict[str, Any]) -> list[dict[str, Any]]:
        if sdoc.get("kind") == "dynamic" and sdoc.get("spec"):
            preview = await self._resolver().preview(sdoc["spec"], use_cache=False)
            meta_map = {it["page_uid"]: it for it in preview.get("matched_items", [])}
            return [
                {
                    "set_id": sdoc["set_id"],
                    "order": idx,
                    "page_uid": uid,
                    "chapter_id": str((meta_map.get(uid) or {}).get("chapter_id", "")),
                    "manga_id": str((meta_map.get(uid) or {}).get("manga_id", "")),
                    "page_number": int((meta_map.get(uid) or {}).get("page_number", 1)),
                    "added_by": "spec",
                }
                for idx, uid in enumerate(preview["selectable_page_uids"])
            ]
        items_col = get_collection(self.db, "sf_page_set_items")
        if items_col is None:
            return []
        return (
            await items_col.find({"set_id": sdoc["set_id"]})
            .sort([("order", 1)])
            .to_list(length=self.sem.max_pages_per_set)
        )

    async def list_items(self, set_id: str, *, limit: int = 100, cursor: str | None = None) -> dict[str, Any]:
        sdoc = await self.get_set(set_id)
        rows = await self._resolve_set_item_rows(sdoc)
        total = len(rows)
        skip = int(cursor) if (cursor and cursor.isdigit()) else 0
        page_slice = rows[skip : skip + limit]
        uids = [str(r["page_uid"]) for r in page_slice]

        resolver = self._resolver()
        hydrated = await resolver._hydrate_page_uids(uids, {})
        cur_map, _ = await resolver._batch_fetch_curation_and_heads(uids)
        obj_keys = [hydrated[u]["object_key"] for u in uids if u in hydrated and hydrated[u].get("object_key")]
        urls = self.minio.get_batch_presigned_urls(obj_keys) if (self.minio is not None and obj_keys) else {}

        items = []
        for r in page_slice:
            uid = str(r["page_uid"])
            h = hydrated.get(uid, {})
            cdoc = cur_map.get(uid) or {}
            items.append(
                {
                    "page_uid": uid,
                    "order": int(r.get("order", 0)),
                    "manga_id": str(r.get("manga_id") or h.get("manga_id", "")),
                    "chapter_id": str(r.get("chapter_id") or h.get("chapter_id", "")),
                    "page_number": int(r.get("page_number") or h.get("page_number", 1)),
                    "effective_status": cdoc.get("effective_status", "PENDING"),
                    "flags": cdoc.get("flags") or [],
                    "thumb_url": urls.get(h.get("object_key", "")),
                    "added_by": r.get("added_by", "spec"),
                }
            )
        next_cursor = str(skip + len(items)) if (skip + len(items)) < total else None
        return {"items": items, "total": total, "next_cursor": next_cursor}

    async def update_set(
        self,
        set_id: str,
        *,
        name: str | None = None,
        description: str | None = None,
        add_page_uids: list[str] | None = None,
        remove_page_uids: list[str] | None = None,
    ) -> dict[str, Any]:
        sets_col = get_collection(self.db, "sf_page_sets")
        items_col = get_collection(self.db, "sf_page_set_items")
        doc = await sets_col.find_one({"set_id": set_id}) if sets_col is not None else None
        if not doc:
            raise PageSetError(404, "NOT_FOUND", f"Không tìm thấy tập trang {set_id}.")
        if doc.get("frozen"):
            raise PageSetError(409, "SET_FROZEN", f"Tập trang {set_id} đã đóng băng, không thể sửa đổi.")

        now = datetime.now(timezone.utc)
        upd: dict[str, Any] = {"updated_at": now}
        if name is not None:
            upd["name"] = name
        if description is not None:
            upd["description"] = description

        if doc.get("kind") == "static" and items_col is not None:
            if remove_page_uids:
                await items_col.delete_many({"set_id": set_id, "page_uid": {"$in": list(remove_page_uids)}})

            existing_items = (
                await items_col.find({"set_id": set_id}).sort([("order", 1)]).to_list(length=self.sem.max_pages_per_set)
            )
            existing_uids = {str(it["page_uid"]) for it in existing_items}
            next_order = (max((int(it.get("order", 0)) for it in existing_items), default=-1)) + 1

            if add_page_uids:
                to_add = [u for u in dict.fromkeys(add_page_uids) if u not in existing_uids]
                if len(existing_uids) + len(to_add) > self.sem.max_pages_per_set:
                    raise PageSetError(422, "SELECTION_TOO_LARGE", "Vượt giới hạn số trang trong một tập.")
                if to_add:
                    resolver = self._resolver()
                    hydrated = await resolver._hydrate_page_uids(to_add, {})
                    cur_map, _ = await resolver._batch_fetch_curation_and_heads(to_add)
                    new_rows = []
                    for uid in to_add:
                        cdoc = cur_map.get(uid)
                        if not cdoc or cdoc.get("effective_status") != "ELIGIBLE":
                            continue
                        h = hydrated.get(uid, {})
                        new_rows.append(
                            {
                                "set_id": set_id,
                                "order": next_order,
                                "page_uid": uid,
                                "chapter_id": str(h.get("chapter_id", "")),
                                "manga_id": str(h.get("manga_id", "")),
                                "page_number": int(h.get("page_number", 1)),
                                "added_by": "manual",
                            }
                        )
                        next_order += 1
                    if new_rows:
                        await items_col.insert_many(new_rows)

            final_cnt = await items_col.count_documents({"set_id": set_id})
            counts = dict(doc.get("counts") or {})
            counts["total"] = int(final_cnt)
            counts["eligible"] = int(final_cnt)
            upd["counts"] = counts

        await sets_col.update_one({"set_id": set_id}, {"$set": upd})
        updated = await sets_col.find_one({"set_id": set_id})
        return _serialize_set_doc(updated)

    async def freeze_set(self, set_id: str) -> dict[str, Any]:
        sets_col = get_collection(self.db, "sf_page_sets")
        doc = await sets_col.find_one({"set_id": set_id}) if sets_col is not None else None
        if not doc:
            raise PageSetError(404, "NOT_FOUND", f"Không tìm thấy tập trang {set_id}.")
        now = datetime.now(timezone.utc)
        await sets_col.update_one({"set_id": set_id}, {"$set": {"frozen": True, "updated_at": now}})
        await _safe_audit(entity_id=set_id, action="semantic.page_set.frozen", new_value=True)
        updated = await sets_col.find_one({"set_id": set_id})
        return _serialize_set_doc(updated)

    async def duplicate_set(self, set_id: str, *, name: str | None = None) -> dict[str, Any]:
        src = await self.get_set(set_id)
        rows = await self._resolve_set_item_rows(src)
        copy_name = name or f"{src['name']} (bản sao)"
        uids = [str(r["page_uid"]) for r in rows]
        return await self.create_set(
            name=copy_name,
            description=src.get("description", ""),
            kind=src.get("kind", "static"),
            spec=src.get("spec") if src.get("kind") == "dynamic" else None,
            page_uids=uids if src.get("kind") == "static" else None,
            freeze=False,
            tags=list(src.get("tags") or []),
        )

    async def combine_sets(self, set_id: str, *, op: str, other_set_id: str, name: str) -> dict[str, Any]:
        s1 = await self.get_set(set_id)
        s2 = await self.get_set(other_set_id)
        r1 = await self._resolve_set_item_rows(s1)
        r2 = await self._resolve_set_item_rows(s2)

        uids1 = [str(r["page_uid"]) for r in r1]
        uids2 = [str(r["page_uid"]) for r in r2]
        set2 = set(uids2)

        if op == "union":
            combined = list(dict.fromkeys(uids1 + uids2))
        elif op == "intersect":
            combined = [u for u in uids1 if u in set2]
        elif op == "diff":
            combined = [u for u in uids1 if u not in set2]
        else:
            raise PageSetError(400, "INVALID_OP", f"Phép toán tập trang không hợp lệ: {op}")

        return await self.create_set(
            name=name,
            description=f"{op}({s1['name']}, {s2['name']})",
            kind="static",
            page_uids=combined,
            freeze=False,
        )

    async def delete_set(self, set_id: str) -> dict[str, Any]:
        sets_col = get_collection(self.db, "sf_page_sets")
        items_col = get_collection(self.db, "sf_page_set_items")
        doc = await sets_col.find_one({"set_id": set_id}) if sets_col is not None else None
        if not doc:
            raise PageSetError(404, "NOT_FOUND", f"Không tìm thấy tập trang {set_id}.")
        if items_col is not None:
            await items_col.delete_many({"set_id": set_id})
        await sets_col.delete_one({"set_id": set_id})
        await _safe_audit(entity_id=set_id, action="semantic.page_set.deleted", old_value=doc.get("name"))
        return {"deleted": True, "set_id": set_id}

    async def export_set(self, set_id: str, *, fmt: str = "json") -> tuple[str, Any]:
        sdoc = await self.get_set(set_id)
        rows = await self._resolve_set_item_rows(sdoc)
        if fmt == "csv":
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["page_uid", "manga_id", "chapter_id", "page_number"])
            for r in rows:
                writer.writerow(
                    [r["page_uid"], r.get("manga_id", ""), r.get("chapter_id", ""), r.get("page_number", 1)]
                )
            return "text/csv", buf.getvalue()
        return "application/json", {
            "set_id": sdoc["set_id"],
            "name": sdoc["name"],
            "frozen": sdoc["frozen"],
            "page_uids": [str(r["page_uid"]) for r in rows],
            "count": len(rows),
        }
