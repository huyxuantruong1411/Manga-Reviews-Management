"""Stage `cur.t1_dedup`: exact SHA & BK-tree near-duplicate clustering across chapters (04 §4, 07A §1)."""

from __future__ import annotations

import time
from collections import defaultdict
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any

import yaml

from backend.services.semantic.config import SCHEMAS_DIR
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.store.artifact_store import get_collection


def hamming_int(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def hamming_hex64(a: str, b: str) -> int:
    return (int(a, 16) ^ int(b, 16)).bit_count()


@dataclass
class _BKNode:
    pivot: int
    items: list[Any] = field(default_factory=list)
    children: dict[int, "_BKNode"] = field(default_factory=dict)


class BKTree:
    """Metric Burkhard–Keller tree over 64-bit integer perceptual hashes."""

    def __init__(self) -> None:
        self._root: _BKNode | None = None

    def insert(self, hash_int: int, item_id: Any) -> None:
        if self._root is None:
            self._root = _BKNode(pivot=hash_int, items=[item_id])
            return
        cur = self._root
        while True:
            dist = (hash_int ^ cur.pivot).bit_count()
            if dist == 0:
                cur.items.append(item_id)
                return
            nxt = cur.children.get(dist)
            if nxt is None:
                cur.children[dist] = _BKNode(pivot=hash_int, items=[item_id])
                return
            cur = nxt

    def search(self, query_int: int, radius: int) -> list[tuple[Any, int]]:
        if self._root is None:
            return []
        results: list[tuple[Any, int]] = []
        stack: list[_BKNode] = [self._root]
        while stack:
            node = stack.pop()
            dist = (query_int ^ node.pivot).bit_count()
            if dist <= radius:
                for item in node.items:
                    results.append((item, dist))
            lo = dist - radius
            hi = dist + radius
            for child_d, child in node.children.items():
                if lo <= child_d <= hi:
                    stack.append(child)
        return results


@lru_cache(maxsize=1)
def _default_thresholds_dict() -> dict[str, Any]:
    return yaml.safe_load((SCHEMAS_DIR / "curation_thresholds.default.yaml").read_text(encoding="utf-8"))


def _as_dict(thresholds: Any | None) -> dict[str, Any]:
    if thresholds is None:
        return _default_thresholds_dict()
    if hasattr(thresholds, "model_dump"):
        return thresholds.model_dump()
    if isinstance(thresholds, dict):
        return thresholds
    raise TypeError(f"Unsupported thresholds type: {type(thresholds)!r}")


def _extract_sha(entry: dict[str, Any]) -> str | None:
    if entry.get("sha256"):
        return str(entry["sha256"])
    if entry.get("content_sha256"):
        return str(entry["content_sha256"])
    h = (entry.get("tier1") or {}).get("hash") or entry.get("hash") or {}
    return str(h["sha256"]) if h.get("sha256") else None


def _extract_phash(entry: dict[str, Any]) -> str | None:
    if entry.get("phash64"):
        return str(entry["phash64"])
    h = (entry.get("tier1") or {}).get("hash") or entry.get("hash") or {}
    return str(h["phash64"]) if h.get("phash64") else None


def build_manga_dedup_clusters(
    manga_id: str,
    pages: list[dict[str, Any]],
    *,
    thresholds: Any | None = None,
) -> dict[str, Any]:
    """Compute exact & near-duplicate clusters plus credit/in-chapter rules for one manga."""
    cfg = _as_dict(thresholds)["dedup"]
    near_radius = int(cfg.get("phash_hamming_near", 8))
    credit_min_chapters = int(cfg.get("credit_min_chapters", 3))
    credit_edge_ratio_min = float(cfg.get("credit_edge_ratio_min", 0.70))
    edge_window = int(cfg.get("edge_window", 2))

    # Dedup input rows by page_uid deterministically
    dedup_rows: dict[str, dict[str, Any]] = {}
    for row in pages:
        uid = str(row["page_uid"])
        dedup_rows[uid] = row
    ordered = sorted(
        dedup_rows.values(),
        key=lambda r: (str(r.get("chapter_id", "")), int(r.get("page_number", 0)), str(r["page_uid"])),
    )

    if not ordered:
        return {
            "manga_id": manga_id,
            "clusters": [],
            "rules": {"credit_candidates": [], "dup_in_chapter": []},
            "mode": "exact",
        }

    # Precompute hashes
    phash_ints: list[int | None] = []
    shas: list[str | None] = []
    for row in ordered:
        shas.append(_extract_sha(row))
        ph = _extract_phash(row)
        try:
            phash_ints.append(int(ph, 16) if ph else None)
        except ValueError:
            phash_ints.append(None)

    # Disjoint-set per exact hash first, then radius-bounded BK-tree merge
    parent = list(range(len(ordered)))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            if ra < rb:
                parent[rb] = ra
            else:
                parent[ra] = rb

    sha_groups: dict[str, list[int]] = defaultdict(list)
    for idx, sha in enumerate(shas):
        if sha:
            sha_groups[sha].append(idx)
    for idxs in sha_groups.values():
        first = idxs[0]
        for other in idxs[1:]:
            union(first, other)

    # Index unique pHashes in BK-tree and attach to radius-bounded clusters
    tree = BKTree()
    ph_to_indices: dict[int, list[int]] = defaultdict(list)
    for idx, ph_int in enumerate(phash_ints):
        if ph_int is not None:
            ph_to_indices[ph_int].append(idx)

    for ph_int in sorted(ph_to_indices.keys()):
        tree.insert(ph_int, ph_int)

    visited_ph: set[int] = set()
    for anchor_ph in sorted(ph_to_indices.keys()):
        if anchor_ph in visited_ph:
            continue
        neighbors = tree.search(anchor_ph, near_radius)
        anchor_idxs = ph_to_indices[anchor_ph]
        rep = anchor_idxs[0]
        visited_ph.add(anchor_ph)
        for nb_ph, _dist in neighbors:
            if nb_ph in visited_ph:
                continue
            # Ensure every already-linked anchor in target group stays within near_radius when feasible
            for idx in ph_to_indices[nb_ph]:
                union(rep, idx)
            visited_ph.add(nb_ph)

    components: dict[int, list[int]] = defaultdict(list)
    for idx in range(len(ordered)):
        components[find(idx)].append(idx)

    # Filter size >= 2 and sort deterministically
    multi_comps = [comp for comp in components.values() if len(comp) >= 2]
    multi_comps.sort(key=lambda c: min(str(ordered[i]["page_uid"]) for i in c))

    clusters: list[dict[str, Any]] = []
    credit_candidates: list[str] = []
    dup_in_chapter: list[str] = []

    for c_idx, comp in enumerate(multi_comps, start=1):
        cluster_id = f"c-{c_idx:04d}"
        comp_shas = {shas[i] for i in comp if shas[i]}
        kind = "exact" if len(comp_shas) <= 1 else "near"

        comp_phs = [phash_ints[i] for i in comp if phash_ints[i] is not None]
        if len(comp_phs) >= 2:
            anchor = comp_phs[0]
            hamming_max = max(hamming_int(anchor, x) for x in comp_phs)
        else:
            hamming_max = 0

        members_raw = [ordered[i] for i in comp]
        members_raw.sort(key=lambda m: (str(m.get("chapter_id", "")), int(m.get("page_number", 0)), str(m["page_uid"])))
        members = [
            {
                "page_uid": str(m["page_uid"]),
                "chapter_id": str(m["chapter_id"]),
                "index": int(m["page_number"]),
                "of": max(1, int(m.get("chapter_page_count") or m["page_number"])),
            }
            for m in members_raw
        ]

        distinct_chapters = {m["chapter_id"] for m in members}
        doc_freq = len(distinct_chapters)
        edge_hits = sum(
            1 for m in members if m["index"] <= edge_window or m["index"] >= max(1, m["of"]) - edge_window + 1
        )
        edge_ratio = round(edge_hits / len(members), 6)

        if doc_freq >= credit_min_chapters and edge_ratio >= credit_edge_ratio_min:
            credit_candidates.append(cluster_id)

        # Check intra-chapter duplicates
        by_chap: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for m in members:
            by_chap[m["chapter_id"]].append(m)
        for ch_members in by_chap.values():
            if len(ch_members) >= 2:
                ch_members.sort(key=lambda m: (m["index"], m["page_uid"]))
                for dup in ch_members[1:]:
                    dup_in_chapter.append(dup["page_uid"])

        clusters.append(
            {
                "cluster_id": cluster_id,
                "kind": kind,
                "members": members,
                "doc_freq": doc_freq,
                "edge_position_ratio": edge_ratio,
                "hamming_max": int(hamming_max),
            }
        )

    return {
        "manga_id": str(manga_id),
        "clusters": clusters,
        "rules": {
            "credit_candidates": sorted(set(credit_candidates)),
            "dup_in_chapter": sorted(set(dup_in_chapter)),
        },
        "mode": "exact",
    }


def extract_page_dedup_map(dedup_result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Expand library-level dedup clusters into per-page `sf_page_curation.dedup` summaries."""
    credit_cids = set(dedup_result.get("rules", {}).get("credit_candidates", []))
    dup_uids = set(dedup_result.get("rules", {}).get("dup_in_chapter", []))
    out: dict[str, dict[str, Any]] = {}
    for cluster in dedup_result.get("clusters", []):
        cid = cluster["cluster_id"]
        is_credit = cid in credit_cids
        members = cluster["members"]
        size = len(members)
        for m in members:
            uid = m["page_uid"]
            out[uid] = {
                "exact_cluster_id": cid if cluster["kind"] == "exact" else None,
                "near_cluster_id": cid,
                "cluster_size": size,
                "cross_chapter_doc_freq": int(cluster["doc_freq"]),
                "edge_position_ratio": float(cluster["edge_position_ratio"]),
                "is_credit_candidate": is_credit,
                "is_dup_in_chapter": uid in dup_uids,
            }
    return out


async def update_manga_dedup_incremental(
    db: Any,
    manga_id: str,
    *,
    thresholds: Any | None = None,
) -> dict[str, Any]:
    """Recompute dedup clusters for `manga_id`, update `sf_page_curation.dedup`, and mark affected pages stale."""
    curation_col = get_collection(db, "sf_page_curation")
    chapters_col = get_collection(db, "chapters")
    if curation_col is None:
        return build_manga_dedup_clusters(manga_id, [], thresholds=thresholds)

    chap_page_counts: dict[str, int] = {}
    if chapters_col is not None:
        chap_docs = await chapters_col.find({"manga_id": manga_id}, {"_id": 1, "page_count": 1, "pages": 1}).to_list(
            length=10000
        )
        for cdoc in chap_docs:
            cid = str(cdoc["_id"])
            chap_page_counts[cid] = int(cdoc.get("page_count") or len(cdoc.get("pages") or []) or 1)

    docs = await curation_col.find({"manga_id": manga_id}).to_list(length=50000)
    page_inputs: list[dict[str, Any]] = []
    for doc in docs:
        t1 = doc.get("tier1") or {}
        if not (t1.get("integrity") or {}).get("ok", True):
            continue
        cid = str(doc.get("chapter_id", ""))
        page_inputs.append(
            {
                "page_uid": doc["page_uid"],
                "manga_id": manga_id,
                "chapter_id": cid,
                "page_number": int(doc.get("page_number", 1)),
                "chapter_page_count": chap_page_counts.get(cid, int(doc.get("page_number", 1))),
                "sha256": doc.get("content_sha256") or (t1.get("hash") or {}).get("sha256"),
                "phash64": (t1.get("hash") or {}).get("phash64"),
            }
        )

    result = build_manga_dedup_clusters(manga_id, page_inputs, thresholds=thresholds)
    page_map = extract_page_dedup_map(result)
    now = datetime.now(timezone.utc)

    for doc in docs:
        uid = doc["page_uid"]
        new_dedup = page_map.get(
            uid,
            {
                "exact_cluster_id": None,
                "near_cluster_id": None,
                "cluster_size": 1,
                "cross_chapter_doc_freq": 1,
                "edge_position_ratio": 0.0,
                "is_credit_candidate": False,
                "is_dup_in_chapter": False,
            },
        )
        old_dedup = doc.get("dedup") or {}
        changed = (
            old_dedup.get("near_cluster_id") != new_dedup["near_cluster_id"]
            or int(old_dedup.get("cross_chapter_doc_freq", 1)) != int(new_dedup["cross_chapter_doc_freq"])
            or bool(old_dedup.get("is_credit_candidate", False)) != bool(new_dedup["is_credit_candidate"])
            or bool(old_dedup.get("is_dup_in_chapter", False)) != bool(new_dedup["is_dup_in_chapter"])
        )
        upd: dict[str, Any] = {"dedup": new_dedup, "updated_at": now}
        if changed:
            upd["is_stale"] = True
            upd["stale_reason"] = "dedup_cluster_changed"
        await curation_col.update_one({"page_uid": uid}, {"$set": upd})

    return result


@register_stage("cur.t1_dedup")
class Tier1DedupStage:
    """StageRunner implementation for `cur.t1_dedup` (library scope)."""

    stage_key = "cur.t1_dedup"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        thresholds = ctx.get("thresholds") if isinstance(ctx, dict) else getattr(ctx, "thresholds", None)
        for unit in units:
            t0 = time.perf_counter()
            manga_id = unit.manga_id or unit.unit_id
            pages = list(unit.inputs.get("pages", []))
            payload = build_manga_dedup_clusters(manga_id, pages, thresholds=thresholds)
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            yield UnitResult(
                payload=payload,
                mode="exact",
                quality={"confidence": 1.0, "warnings": [], "flags": []},
                timings={"total_ms": elapsed_ms},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        seen_uids: set[str] = set()
        for idx, cl in enumerate(result.payload.get("clusters", [])):
            members = cl.get("members") or []
            if not members:
                issues.append(
                    ValidationIssue(
                        code="EMPTY_CLUSTER", message="Cluster members must be non-empty", path=f"clusters[{idx}]"
                    )
                )
            for m in members:
                uid = str(m.get("page_uid", ""))
                if uid in seen_uids:
                    issues.append(
                        ValidationIssue(
                            code="DUPLICATE_MEMBERSHIP",
                            message=f"page_uid {uid} in multiple clusters",
                            path=f"clusters[{idx}]",
                        )
                    )
                seen_uids.add(uid)
        return issues
