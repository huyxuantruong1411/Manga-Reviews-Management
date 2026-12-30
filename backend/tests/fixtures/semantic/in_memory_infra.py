"""High-fidelity in-memory async MongoDB & MinIO test harness for hermetic CI tests."""

from __future__ import annotations

import copy
import re
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError


def _get_nested(doc: dict[str, Any], path: str) -> tuple[bool, Any]:
    cur: Any = doc
    for part in path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        elif isinstance(cur, list):
            # Support dotted match into list of subdocuments (Mongo behavior)
            vals = []
            found = False
            for item in cur:
                if isinstance(item, dict) and part in item:
                    vals.append(item[part])
                    found = True
            return (found, vals) if found else (False, None)
        else:
            return False, None
    return True, cur


def _set_nested(doc: dict[str, Any], path: str, value: Any) -> None:
    parts = path.split(".")
    cur = doc
    for part in parts[:-1]:
        if part not in cur or not isinstance(cur[part], dict):
            cur[part] = {}
        cur = cur[part]
    cur[parts[-1]] = copy.deepcopy(value)


def _unset_nested(doc: dict[str, Any], path: str) -> None:
    parts = path.split(".")
    cur = doc
    for part in parts[:-1]:
        if part not in cur or not isinstance(cur[part], dict):
            return
        cur = cur[part]
    cur.pop(parts[-1], None)


def _norm_cmp(value: Any) -> Any:
    """Normalize aware/naive UTC datetimes to naive UTC for BSON-like comparisons."""
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value
    return value


def _matches_condition(exists: bool, val: Any, cond: Any) -> bool:
    if not isinstance(cond, dict):
        if isinstance(val, list):
            if cond == []:
                return exists and val == []
            return cond in val
        if not exists:
            return False
        if isinstance(val, datetime) or isinstance(cond, datetime):
            return _norm_cmp(val) == _norm_cmp(cond)
        return val == cond
    for op, expected in cond.items():
        if op == "$size":
            if not exists or not isinstance(val, list) or len(val) != expected:
                return False
        elif op == "$all":
            if not exists or not isinstance(val, list):
                return False
            if not all(item in val for item in expected):
                return False
        elif op == "$in":
            if isinstance(val, list):
                if not any(x in expected for x in val):
                    return False
            elif not exists:
                return False
            elif isinstance(val, datetime):
                nv = _norm_cmp(val)
                if not any(isinstance(e, datetime) and _norm_cmp(e) == nv for e in expected):
                    return False
            elif val not in expected:
                return False
        elif op == "$nin":
            if isinstance(val, list):
                if any(x in expected for x in val):
                    return False
            elif exists:
                if isinstance(val, datetime):
                    nv = _norm_cmp(val)
                    if any(isinstance(e, datetime) and _norm_cmp(e) == nv for e in expected):
                        return False
                elif val in expected:
                    return False
        elif op == "$ne":
            if exists:
                if isinstance(val, datetime) or isinstance(expected, datetime):
                    if _norm_cmp(val) == _norm_cmp(expected):
                        return False
                elif val == expected:
                    return False
        elif op == "$lt":
            if not exists or val is None:
                return False
            if isinstance(val, datetime) or isinstance(expected, datetime):
                if not (_norm_cmp(val) < _norm_cmp(expected)):
                    return False
            elif not (val < expected):
                return False
        elif op == "$lte":
            if not exists or val is None:
                return False
            if isinstance(val, datetime) or isinstance(expected, datetime):
                if not (_norm_cmp(val) <= _norm_cmp(expected)):
                    return False
            elif not (val <= expected):
                return False
        elif op == "$gt":
            if not exists or val is None:
                return False
            if isinstance(val, datetime) or isinstance(expected, datetime):
                if not (_norm_cmp(val) > _norm_cmp(expected)):
                    return False
            elif not (val > expected):
                return False
        elif op == "$gte":
            if not exists or val is None:
                return False
            if isinstance(val, datetime) or isinstance(expected, datetime):
                if not (_norm_cmp(val) >= _norm_cmp(expected)):
                    return False
            elif not (val >= expected):
                return False
        elif op == "$exists":
            if bool(expected) != exists:
                return False
        elif op == "$not":
            if _matches_condition(exists, val, expected):
                return False
        elif op == "$regex":
            if not exists:
                return False
            flags = re.IGNORECASE if "i" in str(cond.get("$options", "")) else 0
            if isinstance(val, list):
                if not any(isinstance(elem, str) and re.search(str(expected), elem, flags) is not None for elem in val):
                    return False
            elif not isinstance(val, str) or re.search(str(expected), val, flags) is None:
                return False
        elif op == "$options":
            continue
        else:
            raise ValueError(f"Unsupported query operator in InMemoryAsyncDB: {op}")
    return True


def _matches_query(doc: dict[str, Any], query: dict[str, Any] | None) -> bool:
    if not query:
        return True
    for k, v in query.items():
        if k == "$and":
            if not all(_matches_query(doc, sub) for sub in v):
                return False
        elif k == "$or":
            if not any(_matches_query(doc, sub) for sub in v):
                return False
        else:
            exists, val = _get_nested(doc, k)
            if not _matches_condition(exists, val, v):
                return False
    return True


def _project_doc(doc: dict[str, Any], projection: dict[str, int] | None) -> dict[str, Any]:
    out = copy.deepcopy(doc)
    if not projection:
        return out
    includes = [k for k, v in projection.items() if v and k != "_id"]
    excludes = [k for k, v in projection.items() if not v]
    if includes:
        res: dict[str, Any] = {}
        if projection.get("_id", 1):
            res["_id"] = out.get("_id")
        for k in includes:
            if "." in k:
                top, rest = k.split(".", 1)
                if isinstance(out.get(top), list):
                    res[top] = [{rest: item[rest]} for item in out[top] if isinstance(item, dict) and rest in item]
                    continue
            exists, val = _get_nested(out, k)
            if exists:
                _set_nested(res, k, val)
        return res
    for k in excludes:
        _unset_nested(out, k)
    return out


class InMemoryCursor:
    def __init__(self, docs: list[dict[str, Any]], projection: dict[str, int] | None = None) -> None:
        self._docs = docs
        self._projection = projection
        self._sort_spec: list[tuple[str, int]] = []
        self._skip = 0
        self._limit: int | None = None

    def sort(self, key_or_list: str | list[tuple[str, int]], direction: int = 1) -> "InMemoryCursor":
        if isinstance(key_or_list, str):
            self._sort_spec = [(key_or_list, direction)]
        else:
            self._sort_spec = list(key_or_list)
        return self

    def skip(self, n: int) -> "InMemoryCursor":
        self._skip = max(0, n)
        return self

    def limit(self, n: int) -> "InMemoryCursor":
        self._limit = max(0, n)
        return self

    def _materialized(self) -> list[dict[str, Any]]:
        items = list(self._docs)
        for field_name, direction in reversed(self._sort_spec):
            items.sort(
                key=lambda d, fn=field_name: (
                    _get_nested(d, fn)[1] is None,
                    _get_nested(d, fn)[1] if _get_nested(d, fn)[1] is not None else "",
                ),
                reverse=(direction < 0),
            )
        if self._skip:
            items = items[self._skip :]
        if self._limit is not None:
            items = items[: self._limit]
        return [_project_doc(d, self._projection) for d in items]

    def __aiter__(self):
        self._iter = iter(self._materialized())
        return self

    async def __anext__(self) -> dict[str, Any]:
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration

    async def to_list(self, length: int | None = None) -> list[dict[str, Any]]:
        items = self._materialized()
        if length is not None:
            return items[:length]
        return items


class InMemoryAsyncCollection:
    def __init__(self, name: str) -> None:
        self.name = name
        self._docs: list[dict[str, Any]] = []
        self._indexes: dict[str, dict[str, Any]] = {"_id_": {"key": [("_id", 1)], "unique": True}}

    def _check_unique(self, candidate: dict[str, Any], ignore_id: Any = None) -> None:
        for idx_name, meta in self._indexes.items():
            if not meta.get("unique") or idx_name == "_id_":
                continue
            keys = meta["key"]
            cand_tuple = tuple(_get_nested(candidate, k)[1] for k, _ in keys)
            if meta.get("sparse") and all(v is None for v in cand_tuple):
                continue
            for existing in self._docs:
                if ignore_id is not None and existing.get("_id") == ignore_id:
                    continue
                exist_tuple = tuple(_get_nested(existing, k)[1] for k, _ in keys)
                if cand_tuple == exist_tuple:
                    raise DuplicateKeyError(f"E11000 duplicate key error on {self.name}.{idx_name}: {cand_tuple}")

    def _apply_update(self, doc: dict[str, Any], update: dict[str, Any], *, is_insert: bool = False) -> None:
        for op, payload in update.items():
            if op == "$set":
                for k, v in payload.items():
                    _set_nested(doc, k, v)
            elif op == "$setOnInsert":
                if is_insert:
                    for k, v in payload.items():
                        _set_nested(doc, k, v)
            elif op == "$unset":
                for k in payload:
                    _unset_nested(doc, k)
            elif op == "$rename":
                for old_path, new_path in payload.items():
                    exists, cur = _get_nested(doc, old_path)
                    if exists:
                        _unset_nested(doc, old_path)
                        _set_nested(doc, new_path, cur)
            elif op == "$inc":
                for k, delta in payload.items():
                    exists, cur = _get_nested(doc, k)
                    _set_nested(doc, k, (cur if exists and cur is not None else 0) + delta)
            elif op == "$push":
                for k, val in payload.items():
                    exists, cur = _get_nested(doc, k)
                    arr = list(cur) if exists and isinstance(cur, list) else []
                    arr.append(copy.deepcopy(val))
                    _set_nested(doc, k, arr)
            elif op == "$addToSet":
                for k, val in payload.items():
                    exists, cur = _get_nested(doc, k)
                    arr = list(cur) if exists and isinstance(cur, list) else []
                    if val not in arr:
                        arr.append(copy.deepcopy(val))
                    _set_nested(doc, k, arr)
            elif op == "$pull":
                for k, target in payload.items():
                    if ".$[]." in k:
                        arr_path, sub_field = k.split(".$[].", 1)
                        exists, arr_val = _get_nested(doc, arr_path)
                        if exists and isinstance(arr_val, list):
                            for elem in arr_val:
                                if not isinstance(elem, dict):
                                    continue
                                sub_exists, sub_cur = _get_nested(elem, sub_field)
                                if sub_exists and isinstance(sub_cur, list):
                                    if isinstance(target, dict):
                                        filtered = [
                                            x
                                            for x in sub_cur
                                            if not (isinstance(x, dict) and _matches_query(x, target))
                                        ]
                                    else:
                                        filtered = [x for x in sub_cur if x != target]
                                    _set_nested(elem, sub_field, filtered)
                        continue
                    exists, cur = _get_nested(doc, k)
                    if exists and isinstance(cur, list):
                        if isinstance(target, dict):
                            arr = [x for x in cur if not (isinstance(x, dict) and _matches_query(x, target))]
                        else:
                            arr = [x for x in cur if x != target]
                        _set_nested(doc, k, arr)
            else:
                raise ValueError(f"Unsupported update operator: {op}")

    async def index_information(self) -> dict[str, dict[str, Any]]:
        return copy.deepcopy(self._indexes)

    async def create_index(self, keys, name: str | None = None, **kwargs):
        norm_keys = [(keys, 1)] if isinstance(keys, str) else list(keys)
        idx_name = name or "_".join(f"{k}_{v}" for k, v in norm_keys)
        self._indexes[idx_name] = {"key": norm_keys, **kwargs}
        return idx_name

    async def drop_index(self, name: str):
        if name != "_id_":
            self._indexes.pop(name, None)

    async def insert_one(self, doc: dict[str, Any]):
        new_doc = copy.deepcopy(doc)
        if "_id" not in new_doc:
            new_doc["_id"] = ObjectId()
        self._check_unique(new_doc)
        self._docs.append(new_doc)
        return SimpleNamespace(inserted_id=new_doc["_id"])

    async def insert_many(self, docs: list[dict[str, Any]]):
        inserted_ids = []
        for doc in docs:
            res = await self.insert_one(doc)
            inserted_ids.append(res.inserted_id)
        return SimpleNamespace(inserted_ids=inserted_ids)

    async def find_one(self, filter_query: dict[str, Any] | None = None, projection: dict[str, int] | None = None):
        for d in self._docs:
            if _matches_query(d, filter_query):
                return _project_doc(d, projection)
        return None

    def find(
        self, filter_query: dict[str, Any] | None = None, projection: dict[str, int] | None = None
    ) -> InMemoryCursor:
        matched = [d for d in self._docs if _matches_query(d, filter_query)]
        return InMemoryCursor(matched, projection=projection)

    async def count_documents(self, filter_query: dict[str, Any] | None = None) -> int:
        return sum(1 for d in self._docs if _matches_query(d, filter_query))

    async def distinct(self, field: str, filter_query: dict[str, Any] | None = None) -> list[Any]:
        seen: list[Any] = []
        for d in self._docs:
            if _matches_query(d, filter_query):
                exists, val = _get_nested(d, field)
                if exists and val not in seen:
                    seen.append(val)
        return seen

    async def update_one(self, filter_query: dict[str, Any], update: dict[str, Any], upsert: bool = False):
        for d in self._docs:
            if _matches_query(d, filter_query):
                candidate = copy.deepcopy(d)
                self._apply_update(candidate, update)
                self._check_unique(candidate, ignore_id=d["_id"])
                d.clear()
                d.update(candidate)
                return SimpleNamespace(matched_count=1, modified_count=1, upserted_id=None)
        if upsert:
            base: dict[str, Any] = {}
            for k, v in filter_query.items():
                if not k.startswith("$") and not isinstance(v, dict):
                    _set_nested(base, k, v)
            self._apply_update(base, update, is_insert=True)
            res = await self.insert_one(base)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=res.inserted_id)
        return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=None)

    async def update_many(self, filter_query: dict[str, Any], update: dict[str, Any]):
        matched = 0
        for d in self._docs:
            if _matches_query(d, filter_query):
                candidate = copy.deepcopy(d)
                self._apply_update(candidate, update)
                self._check_unique(candidate, ignore_id=d["_id"])
                d.clear()
                d.update(candidate)
                matched += 1
        return SimpleNamespace(matched_count=matched, modified_count=matched)

    async def find_one_and_update(
        self,
        filter_query: dict[str, Any],
        update: dict[str, Any],
        *,
        upsert: bool = False,
        return_document: bool | ReturnDocument = ReturnDocument.BEFORE,
    ):
        for d in self._docs:
            if _matches_query(d, filter_query):
                before = copy.deepcopy(d)
                candidate = copy.deepcopy(d)
                self._apply_update(candidate, update)
                self._check_unique(candidate, ignore_id=d["_id"])
                d.clear()
                d.update(candidate)
                return copy.deepcopy(d) if return_document == ReturnDocument.AFTER else before
        if upsert:
            base: dict[str, Any] = {}
            for k, v in filter_query.items():
                if not k.startswith("$") and not isinstance(v, dict):
                    _set_nested(base, k, v)
            self._apply_update(base, update, is_insert=True)
            await self.insert_one(base)
            return copy.deepcopy(base) if return_document == ReturnDocument.AFTER else None
        return None

    async def delete_one(self, filter_query: dict[str, Any]):
        for idx, d in enumerate(self._docs):
            if _matches_query(d, filter_query):
                self._docs.pop(idx)
                return SimpleNamespace(deleted_count=1)
        return SimpleNamespace(deleted_count=0)

    async def delete_many(self, filter_query: dict[str, Any]):
        before = len(self._docs)
        self._docs = [d for d in self._docs if not _matches_query(d, filter_query)]
        return SimpleNamespace(deleted_count=before - len(self._docs))


class InMemoryAsyncDB:
    """Dict-and-attribute accessible in-memory async MongoDB substitute."""

    def __init__(self) -> None:
        self._cols: dict[str, InMemoryAsyncCollection] = {}

    def __getitem__(self, name: str) -> InMemoryAsyncCollection:
        if name not in self._cols:
            self._cols[name] = InMemoryAsyncCollection(name)
        return self._cols[name]

    def __getattr__(self, name: str) -> InMemoryAsyncCollection:
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]


class InMemoryMinioService:
    """In-memory MinIO substitute implementing the methods used by Semantic Lab."""

    def __init__(self) -> None:
        self.bucket = "manga-library-test"
        self.objects: dict[str, tuple[bytes, str, datetime]] = {}

    def put_object_bytes(self, object_name: str, data: bytes, content_type: str = "application/octet-stream") -> bool:
        self.objects[object_name] = (data, content_type, datetime.now(timezone.utc))
        return True

    def get_object_stream(self, object_name: str) -> tuple[bytes, str]:
        if object_name not in self.objects:
            raise KeyError(f"Object not found in InMemoryMinioService: {object_name}")
        data, content_type, _ = self.objects[object_name]
        return data, content_type

    def object_exists(self, object_name: str) -> bool:
        return object_name in self.objects

    def delete_cover(self, object_name: str) -> bool:
        self.objects.pop(object_name, None)
        return True

    def delete_chapter_page(self, object_name: str) -> bool:
        return self.delete_cover(object_name)

    def get_presigned_url(self, object_name: str) -> str:
        return f"http://test-minio.local/{self.bucket}/{object_name}?X-Test-Sig={uuid4().hex[:8]}"

    def get_batch_presigned_urls(self, object_keys: list[str], expires_hours: int = 24) -> dict[str, str]:
        return {k: self.get_presigned_url(k) for k in object_keys if k}
