"""VectorStore protocol, DTOs, and InMemoryVectorStore implementation (03 §5)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Mapping, Protocol


@dataclass
class VectorRow:
    vector_id: str
    subject_type: str
    page_uid: str
    manga_id: str
    chapter_id: str
    content_sha256: str
    slot: str
    idempotency_key: str
    vector: list[float]
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


@dataclass
class VectorSearchHit:
    vector_id: str
    score: float
    subject_type: str
    page_uid: str
    manga_id: str
    chapter_id: str
    content_sha256: str
    slot: str
    idempotency_key: str


class VectorStore(Protocol):
    async def ensure_table(self, table: str, dim: int) -> None: ...

    async def list_tables(self) -> list[str]: ...

    async def upsert(self, table: str, rows: list[VectorRow]) -> None: ...

    async def delete(self, table: str, where: Mapping[str, Any]) -> int: ...

    async def query(
        self,
        table: str,
        vector: list[float],
        k: int = 10,
        flt: Mapping[str, Any] | None = None,
    ) -> list[VectorSearchHit]: ...

    async def get(self, table: str, vector_id: str) -> VectorRow | None: ...

    async def all_rows(self, table: str) -> list[VectorRow]: ...

    async def count(self, table: str) -> int: ...


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def _matches_filter(row: VectorRow, flt: Mapping[str, Any] | None) -> bool:
    if not flt:
        return True
    for key, expected in flt.items():
        val = getattr(row, key, None)
        if isinstance(expected, (list, tuple, set)):
            if val not in expected:
                return False
        elif val != expected:
            return False
    return True


class InMemoryVectorStore:
    """Fast deterministic in-memory VectorStore for unit/integration tests."""

    def __init__(self) -> None:
        self._dims: dict[str, int] = {}
        self._tables: dict[str, dict[str, VectorRow]] = {}

    async def ensure_table(self, table: str, dim: int) -> None:
        if table in self._dims and self._dims[table] != dim:
            raise ValueError(f"Dimension mismatch for table {table}: {self._dims[table]} != {dim}")
        self._dims[table] = dim
        self._tables.setdefault(table, {})

    async def list_tables(self) -> list[str]:
        return sorted(self._tables.keys())

    async def upsert(self, table: str, rows: list[VectorRow]) -> None:
        if not rows:
            return
        dim = len(rows[0].vector)
        await self.ensure_table(table, dim)
        tbl = self._tables[table]
        for row in rows:
            if len(row.vector) != self._dims[table]:
                raise ValueError(f"Expected vector dim {self._dims[table]}, got {len(row.vector)}")
            tbl[row.vector_id] = row

    async def delete(self, table: str, where: Mapping[str, Any]) -> int:
        tbl = self._tables.get(table)
        if not tbl:
            return 0
        to_del = [vid for vid, row in tbl.items() if _matches_filter(row, where)]
        for vid in to_del:
            del tbl[vid]
        return len(to_del)

    async def query(
        self,
        table: str,
        vector: list[float],
        k: int = 10,
        flt: Mapping[str, Any] | None = None,
    ) -> list[VectorSearchHit]:
        tbl = self._tables.get(table)
        if not tbl:
            return []
        scored: list[VectorSearchHit] = []
        for row in tbl.values():
            if not _matches_filter(row, flt):
                continue
            sim = _cosine_similarity(vector, row.vector)
            scored.append(
                VectorSearchHit(
                    vector_id=row.vector_id,
                    score=sim,
                    subject_type=row.subject_type,
                    page_uid=row.page_uid,
                    manga_id=row.manga_id,
                    chapter_id=row.chapter_id,
                    content_sha256=row.content_sha256,
                    slot=row.slot,
                    idempotency_key=row.idempotency_key,
                )
            )
        scored.sort(key=lambda h: h.score, reverse=True)
        return scored[:k]

    async def get(self, table: str, vector_id: str) -> VectorRow | None:
        return self._tables.get(table, {}).get(vector_id)

    async def all_rows(self, table: str) -> list[VectorRow]:
        return list(self._tables.get(table, {}).values())

    async def count(self, table: str) -> int:
        return len(self._tables.get(table, {}))
