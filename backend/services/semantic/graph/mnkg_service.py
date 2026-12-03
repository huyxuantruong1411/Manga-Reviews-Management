"""MNKG graph store & k-hop narrative neighbor query service (`07C`, `SF-503`)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from backend.services.semantic.store.artifact_store import get_collection


class MnkgService:
    """Stores and queries chapter/character narrative graphs in `sf_graph_nodes` & `sf_graph_edges`."""

    def __init__(self, *, db: Any) -> None:
        self.db = db

    async def upsert_chapter_graph(
        self,
        *,
        manga_id: str,
        chapter_id: str,
        nodes: list[dict[str, Any]],
        edges: list[dict[str, Any]],
    ) -> dict[str, int]:
        nodes_col = get_collection(self.db, "sf_graph_nodes")
        edges_col = get_collection(self.db, "sf_graph_edges")
        now = datetime.now(timezone.utc)

        if nodes_col is not None:
            await nodes_col.delete_many({"chapter_id": chapter_id})
            for nd in nodes:
                await nodes_col.insert_one({**nd, "manga_id": manga_id, "chapter_id": chapter_id, "updated_at": now})

        if edges_col is not None:
            await edges_col.delete_many({"chapter_id": chapter_id})
            for ed in edges:
                await edges_col.insert_one({**ed, "manga_id": manga_id, "chapter_id": chapter_id, "updated_at": now})

        return {"nodes": len(nodes), "edges": len(edges)}

    async def list_characters(
        self,
        *,
        manga_id: str | None = None,
        chapter_id: str | None = None,
        limit: int = 100,
    ) -> dict[str, Any]:
        nodes_col = get_collection(self.db, "sf_graph_nodes")
        if nodes_col is None:
            return {"items": [], "total": 0}
        filt: dict[str, Any] = {"node_type": "character"}
        if manga_id:
            filt["manga_id"] = manga_id
        if chapter_id:
            filt["chapter_id"] = chapter_id
        docs = await nodes_col.find(filt).to_list(limit)
        items = []
        for d in docs:
            row = dict(d)
            row.pop("_id", None)
            if isinstance(row.get("updated_at"), datetime):
                row["updated_at"] = row["updated_at"].isoformat()
            items.append(row)
        return {"items": items, "total": len(items)}

    async def get_neighbors(self, node_id: str, *, hops: int = 1, limit: int = 200) -> dict[str, Any]:
        nodes_col = get_collection(self.db, "sf_graph_nodes")
        edges_col = get_collection(self.db, "sf_graph_edges")
        if nodes_col is None or edges_col is None:
            return {"center": node_id, "hops": hops, "nodes": [], "edges": []}

        k_hops = max(1, min(3, int(hops)))
        visited_nodes: set[str] = {node_id}
        frontier: set[str] = {node_id}
        collected_edges: dict[str, dict[str, Any]] = {}

        for _ in range(k_hops):
            if not frontier:
                break
            nxt: set[str] = set()
            f_list = sorted(frontier)
            cur_edges = await edges_col.find(
                {"$or": [{"src_id": {"$in": f_list}}, {"dst_id": {"$in": f_list}}]}
            ).to_list(limit)
            for ed in cur_edges:
                eid = str(ed.get("edge_id") or ed.get("_id"))
                clean_ed = dict(ed)
                clean_ed.pop("_id", None)
                if isinstance(clean_ed.get("updated_at"), datetime):
                    clean_ed["updated_at"] = clean_ed["updated_at"].isoformat()
                collected_edges[eid] = clean_ed
                src = str(ed.get("src_id") or "")
                dst = str(ed.get("dst_id") or "")
                for cand in (src, dst):
                    if cand and cand not in visited_nodes:
                        visited_nodes.add(cand)
                        nxt.add(cand)
            frontier = nxt

        node_docs = await nodes_col.find({"node_id": {"$in": sorted(visited_nodes)}}).to_list(limit)
        clean_nodes = []
        for nd in node_docs:
            clean = dict(nd)
            clean.pop("_id", None)
            if isinstance(clean.get("updated_at"), datetime):
                clean["updated_at"] = clean["updated_at"].isoformat()
            clean_nodes.append(clean)

        edges_out = sorted(
            collected_edges.values(), key=lambda e: (int(e.get("order_index", 0)), str(e.get("edge_id", "")))
        )
        return {
            "center": node_id,
            "hops": k_hops,
            "nodes": clean_nodes,
            "edges": edges_out,
        }
