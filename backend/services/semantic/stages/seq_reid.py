"""`seq.reid` sequence stage runner (`07C`, `SF-501`): experimental greedy cosine + hard cannot-link Bank (not HDBSCAN)."""

from __future__ import annotations

import math
from typing import Any, AsyncIterator

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    normalize_stage_page_map,
    register_stage,
)
from backend.services.semantic.stages.vis_encoders import _load_vectors_by_slot


def _l2_normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        return [0.0 for _ in vec]
    return [v / norm for v in vec]


def _cosine(a: list[float], b: list[float]) -> float:
    if not a or len(a) != len(b):
        return 0.0
    return sum(x * y for x, y in zip(a, b, strict=True))


def _fallback_descriptor(ent: dict[str, Any]) -> list[float]:
    bbox = ent.get("bbox_norm") or ent.get("bbox") or [0.0, 0.0, 1.0, 1.0]
    x1, y1, x2, y2 = [float(bbox[i]) for i in range(4)]
    w = max(1e-4, x2 - x1)
    h = max(1e-4, y2 - y1)
    return _l2_normalize([(x1 + x2) * 0.5, (y1 + y2) * 0.5, w, h, w / h])


@register_stage("seq.reid")
class SeqReidStage:
    """Chapter-level conservative character clusterer (`experimental`, `SF-501`)."""

    stage_key = "seq.reid"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="degraded", mode="experimental", reasons=["NO_CANONICAL_ANIME_REID_CHECKPOINT"])

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        cfg = dict((ctx or {}).get("config") or {})
        vector_store = (ctx or {}).get("vector_store")
        merge_threshold = float(cfg.get("merge_threshold", 0.80))
        margin_threshold = float(cfg.get("margin_threshold", 0.05))

        for unit in units:
            fallback_uid = unit.page_uid or unit.unit_id
            bundles = normalize_stage_page_map(
                unit.inputs.get("bun.assemble"),
                fallback_uid,
                ("bundle", "entities", "characters", "panels", "bundle_id", "panel_count"),
            )
            dino_map = normalize_stage_page_map(
                unit.inputs.get("vis.dino"),
                fallback_uid,
                ("entity_vectors", "panels", "model", "preproc"),
            )
            siglip_map = normalize_stage_page_map(
                unit.inputs.get("vis.siglip2"),
                fallback_uid,
                ("entity_vectors", "panels", "model", "preproc"),
            )
            seq_pages = list((unit.context or {}).get("sequence_pages") or [])
            ordered_uids = [str(p["page_uid"]) for p in seq_pages] if seq_pages else sorted(bundles.keys())

            entities: list[dict[str, Any]] = []
            raw_eid_counts: dict[str, int] = {}
            for p_idx, uid in enumerate(ordered_uids):
                raw_b = bundles.get(uid)
                raw_b = raw_b if isinstance(raw_b, dict) else {}
                nested_b = raw_b.get("bundle")
                b = nested_b if isinstance(nested_b, dict) else raw_b
                dino_doc = dino_map.get(uid)
                sig_doc = siglip_map.get(uid)
                dino_ents = dict(dino_doc.get("entity_vectors") or {}) if isinstance(dino_doc, dict) else {}
                sig_ents = dict(sig_doc.get("entity_vectors") or {}) if isinstance(sig_doc, dict) else {}
                dino_slots = await _load_vectors_by_slot(dino_doc, vector_store) if isinstance(dino_doc, dict) else {}
                sig_slots = await _load_vectors_by_slot(sig_doc, vector_store) if isinstance(sig_doc, dict) else {}

                for ent in b.get("entities") or b.get("characters") or []:
                    if not isinstance(ent, dict):
                        continue
                    eid = str(ent.get("entity_id") or ent.get("id") or "")
                    pid = str(ent.get("panel_id") or "")
                    ekind = str(ent.get("kind") or "").strip().lower()
                    if not eid:
                        continue
                    raw_eid_counts[eid] = raw_eid_counts.get(eid, 0) + 1
                    vec_raw = (
                        ent.get("embedding")
                        or dino_ents.get(eid)
                        or dino_slots.get(f"entity:{eid}")
                        or sig_ents.get(eid)
                        or sig_slots.get(f"entity:{eid}")
                    )
                    vec = (
                        _l2_normalize([float(x) for x in vec_raw])
                        if isinstance(vec_raw, list) and vec_raw
                        else _fallback_descriptor(ent)
                    )
                    entities.append(
                        {
                            "raw_entity_id": eid,
                            "entity_id": eid,
                            "kind": ekind,
                            "page_uid": uid,
                            "page_order": p_idx,
                            "panel_id": pid,
                            "panel_key": f"{uid}::{pid}" if pid else f"{uid}::{eid}",
                            "vec": vec,
                        }
                    )

            # Disambiguate per-page local entity IDs (e.g., `face_0` appearing on multiple pages)
            for ent in entities:
                raw_eid = str(ent["raw_entity_id"])
                if raw_eid_counts.get(raw_eid, 0) > 1:
                    ent["entity_id"] = f"{ent['page_uid']}:{raw_eid}"

            clusters: list[dict[str, Any]] = []
            entity_to_cluster: dict[str, str] = {}

            for ent in entities:
                pkey = ent["panel_key"]
                ekind = str(ent.get("kind") or "")
                evec = ent["vec"]
                candidates: list[tuple[float, int]] = []
                for idx, cl in enumerate(clusters):
                    if pkey in cl["panel_keys"]:
                        continue  # Hard same-panel cannot-link guard
                    if ekind and cl.get("kind") and cl["kind"] != ekind:
                        continue  # Keep face and body clusters separate
                    sim = _cosine(evec, cl["centroid"])
                    candidates.append((sim, idx))
                candidates.sort(key=lambda t: t[0], reverse=True)

                assigned_idx: int | None = None
                if candidates and candidates[0][0] >= merge_threshold:
                    best_sim, best_idx = candidates[0]
                    second_sim = candidates[1][0] if len(candidates) >= 2 else -1.0
                    if len(candidates) < 2 or (best_sim - second_sim) >= margin_threshold:
                        assigned_idx = best_idx

                if assigned_idx is None:
                    cid = f"char_{len(clusters) + 1}"
                    clusters.append(
                        {
                            "cluster_id": cid,
                            "kind": ekind,
                            "members": [ent["entity_id"]],
                            "panel_keys": {pkey},
                            "page_uids": [ent["page_uid"]],
                            "centroid": list(evec),
                        }
                    )
                    entity_to_cluster[ent["entity_id"]] = cid
                    ent["assigned_cluster"] = cid
                else:
                    cl = clusters[assigned_idx]
                    cl["members"].append(ent["entity_id"])
                    cl["panel_keys"].add(pkey)
                    if ent["page_uid"] not in cl["page_uids"]:
                        cl["page_uids"].append(ent["page_uid"])
                    n_m = float(len(cl["members"]))
                    if len(cl["centroid"]) == len(evec):
                        blended = [((cl["centroid"][i] * (n_m - 1.0)) + evec[i]) / n_m for i in range(len(evec))]
                        cl["centroid"] = _l2_normalize(blended)
                    entity_to_cluster[ent["entity_id"]] = cl["cluster_id"]
                    ent["assigned_cluster"] = cl["cluster_id"]

            # Audit cannot-link invariant per entity instance (must strictly equal 0)
            by_panel: dict[str, list[str]] = {}
            for ent in entities:
                by_panel.setdefault(ent["panel_key"], []).append(str(ent["assigned_cluster"]))
            violations = sum(len(cids) - len(set(cids)) for cids in by_panel.values())

            public_clusters = [
                {
                    "cluster_id": c["cluster_id"],
                    "kind": c.get("kind") or "",
                    "members": list(c["members"]),
                    "page_uids": list(c["page_uids"]),
                    "size": len(c["members"]),
                }
                for c in clusters
            ]

            yield UnitResult(
                unit_id=unit.unit_id,
                mode="experimental",
                payload={
                    "clusters": public_clusters,
                    "entity_to_cluster": entity_to_cluster,
                    "entity_count": len(entities),
                    "cluster_count": len(public_clusters),
                    "cannot_link_violations": violations,
                    "gate_params": {"merge_threshold": merge_threshold, "margin_threshold": margin_threshold},
                    "experimental_notice": "Experimental feature-bank Re-ID (no canonical AnimeReID checkpoint).",
                },
                quality=build_quality_block(raw_conf=0.72, conf_status="uncalibrated", qa_gate_tier="T0_UNCALIBRATED"),
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if int(result.payload.get("cannot_link_violations", 0)) != 0:
            return [
                ValidationIssue(
                    code="REID_CANNOT_LINK_VIOLATION",
                    message="Same-panel characters were illegally merged",
                    path="payload.cannot_link_violations",
                )
            ]
        return []
