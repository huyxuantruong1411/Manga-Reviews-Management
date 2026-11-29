"""Embedded LanceDB VectorStore implementation (03 §5)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping

import pyarrow as pa

from backend.services.semantic.config import get_semantic_settings
from backend.services.semantic.store.vector_store import VectorRow, VectorSearchHit


def _quote_sql(val: str) -> str:
    return "'" + str(val).replace("'", "''") + "'"


def _build_where_clause(flt: Mapping[str, Any]) -> str:
    clauses = []
    for k, v in flt.items():
        if isinstance(v, (list, tuple, set)):
            joined = ", ".join(_quote_sql(str(item)) for item in v)
            if joined:
                clauses.append(f"{k} IN ({joined})")
        else:
            clauses.append(f"{k} = {_quote_sql(str(v))}")
    return " AND ".join(clauses)


class LanceVectorStore:
    """Embedded LanceDB vector storage located at `SEMANTIC_LANCE_DIR`."""

    def __init__(self, base_dir: str | Path | None = None) -> None:
        resolved = Path(base_dir) if base_dir is not None else get_semantic_settings().resolved_lance_dir
        self.base_dir = resolved
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self._db = None

    def _connect(self):
        if self._db is None:
            import lancedb

            self._db = lancedb.connect(str(self.base_dir))
        return self._db

    @staticmethod
    def _schema(dim: int) -> pa.Schema:
        return pa.schema(
            [
                pa.field("vector_id", pa.string()),
                pa.field("subject_type", pa.string()),
                pa.field("page_uid", pa.string()),
                pa.field("manga_id", pa.string()),
                pa.field("chapter_id", pa.string()),
                pa.field("content_sha256", pa.string()),
                pa.field("slot", pa.string()),
                pa.field("idempotency_key", pa.string()),
                pa.field("vector", pa.list_(pa.float32(), list_size=dim)),
                pa.field("created_at", pa.string()),
            ]
        )

    def _table_names_sync(self) -> list[str]:
        db = self._connect()
        resp = db.list_tables()
        if hasattr(resp, "tables"):
            return list(resp.tables)
        return list(resp)

    def _ensure_table_sync(self, table: str, dim: int):
        db = self._connect()
        if table in self._table_names_sync():
            return db.open_table(table)
        return db.create_table(table, schema=self._schema(dim))

    async def ensure_table(self, table: str, dim: int) -> None:
        await asyncio.to_thread(self._ensure_table_sync, table, dim)

    async def list_tables(self) -> list[str]:
        return sorted(await asyncio.to_thread(self._table_names_sync))

    def _upsert_sync(self, table: str, rows: list[VectorRow]) -> None:
        if not rows:
            return
        dim = len(rows[0].vector)
        tbl = self._ensure_table_sync(table, dim)
        ids = [r.vector_id for r in rows]
        if ids:
            tbl.delete(_build_where_clause({"vector_id": ids}))
        records = [
            {
                "vector_id": r.vector_id,
                "subject_type": r.subject_type,
                "page_uid": r.page_uid,
                "manga_id": r.manga_id,
                "chapter_id": r.chapter_id,
                "content_sha256": r.content_sha256,
                "slot": r.slot,
                "idempotency_key": r.idempotency_key,
                "vector": [float(x) for x in r.vector],
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
        tbl.add(records)

    async def upsert(self, table: str, rows: list[VectorRow]) -> None:
        await asyncio.to_thread(self._upsert_sync, table, rows)

    def _delete_sync(self, table: str, where: Mapping[str, Any]) -> int:
        if table not in self._table_names_sync() or not where:
            return 0
        tbl = self._connect().open_table(table)
        before = tbl.count_rows()
        tbl.delete(_build_where_clause(where))
        after = tbl.count_rows()
        return max(0, before - after)

    async def delete(self, table: str, where: Mapping[str, Any]) -> int:
        return await asyncio.to_thread(self._delete_sync, table, where)

    def _query_sync(
        self,
        table: str,
        vector: list[float],
        k: int,
        flt: Mapping[str, Any] | None,
    ) -> list[VectorSearchHit]:
        if table not in self._table_names_sync():
            return []
        tbl = self._connect().open_table(table)
        q = tbl.search([float(x) for x in vector]).metric("cosine").limit(k)
        if flt:
            clause = _build_where_clause(flt)
            if clause:
                q = q.where(clause)
        rows = q.to_list()
        hits: list[VectorSearchHit] = []
        for r in rows:
            dist = float(r.get("_distance", 0.0))
            hits.append(
                VectorSearchHit(
                    vector_id=r["vector_id"],
                    score=1.0 - dist,
                    subject_type=r["subject_type"],
                    page_uid=r["page_uid"],
                    manga_id=r["manga_id"],
                    chapter_id=r["chapter_id"],
                    content_sha256=r["content_sha256"],
                    slot=r["slot"],
                    idempotency_key=r["idempotency_key"],
                )
            )
        return hits

    async def query(
        self,
        table: str,
        vector: list[float],
        k: int = 10,
        flt: Mapping[str, Any] | None = None,
    ) -> list[VectorSearchHit]:
        return await asyncio.to_thread(self._query_sync, table, vector, k, flt)

    def _get_sync(self, table: str, vector_id: str) -> VectorRow | None:
        if table not in self._table_names_sync():
            return None
        tbl = self._connect().open_table(table)
        rows = tbl.search().where(_build_where_clause({"vector_id": vector_id})).limit(1).to_list()
        if not rows:
            return None
        r = rows[0]
        return VectorRow(
            vector_id=r["vector_id"],
            subject_type=r["subject_type"],
            page_uid=r["page_uid"],
            manga_id=r["manga_id"],
            chapter_id=r["chapter_id"],
            content_sha256=r["content_sha256"],
            slot=r["slot"],
            idempotency_key=r["idempotency_key"],
            vector=list(r["vector"]),
            created_at=datetime.fromisoformat(r["created_at"]) if r.get("created_at") else datetime.now(timezone.utc),
        )

    async def get(self, table: str, vector_id: str) -> VectorRow | None:
        return await asyncio.to_thread(self._get_sync, table, vector_id)

    def _all_rows_sync(self, table: str) -> list[VectorRow]:
        if table not in self._table_names_sync():
            return []
        tbl = self._connect().open_table(table)
        rows = tbl.to_arrow().to_pylist()
        return [
            VectorRow(
                vector_id=r["vector_id"],
                subject_type=r["subject_type"],
                page_uid=r["page_uid"],
                manga_id=r["manga_id"],
                chapter_id=r["chapter_id"],
                content_sha256=r["content_sha256"],
                slot=r["slot"],
                idempotency_key=r["idempotency_key"],
                vector=list(r["vector"]),
                created_at=datetime.fromisoformat(r["created_at"])
                if r.get("created_at")
                else datetime.now(timezone.utc),
            )
            for r in rows
        ]

    async def all_rows(self, table: str) -> list[VectorRow]:
        return await asyncio.to_thread(self._all_rows_sync, table)

    def _count_sync(self, table: str) -> int:
        if table not in self._table_names_sync():
            return 0
        return self._connect().open_table(table).count_rows()

    async def count(self, table: str) -> int:
        return await asyncio.to_thread(self._count_sync, table)
