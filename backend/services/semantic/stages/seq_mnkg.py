"""`seq.mnkg` stage runner (`07C`, `SF-503`): Manga Narrative Knowledge Graph builder."""

from __future__ import annotations

from typing import Any, AsyncIterator

from backend.services.semantic.graph.mnkg_service import MnkgService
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


@register_stage("seq.mnkg")
class SeqMnkgStage:
    """Constructs ordered directed narrative knowledge graph nodes & edges (`SF-503`)."""

    stage_key = "seq.mnkg"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="graph")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        db = (ctx or {}).get("db")
        for unit in units:
            chap_id = str(unit.chapter_id or unit.unit_id)
            manga_id = str(unit.manga_id or "")
            fallback_uid = str(unit.page_uid or unit.unit_id)
            reid_payload = dict(unit.inputs.get("seq.reid") or {})
            scene_payload = dict(unit.inputs.get("seq.scene") or {})
            vlm_map = normalize_stage_page_map(
                unit.inputs.get("vlm.page"),
                fallback_uid,
                ("summary", "claims", "speaker_links", "_publish_state"),
            )
            seq_pages = list((unit.context or {}).get("sequence_pages") or [])
            ordered_uids = [str(p["page_uid"]) for p in seq_pages] if seq_pages else sorted(vlm_map.keys())
            page_rank = {u: idx for idx, u in enumerate(ordered_uids)}

            nodes: dict[str, dict[str, Any]] = {}
            edges: list[dict[str, Any]] = []

            # Map entity_id -> canonical character node_id
            ent_to_node: dict[str, str] = {}
            for cl in reid_payload.get("clusters") or []:
                if not isinstance(cl, dict):
                    continue
                cid = str(cl.get("cluster_id") or "")
                if not cid:
                    continue
                nid = f"char:{chap_id}:{cid}"
                members = list(cl.get("members") or [])
                p_uids = list(cl.get("page_uids") or [])
                nodes[nid] = {
                    "node_id": nid,
                    "node_type": "character",
                    "label": cid,
                    "chapter_id": chap_id,
                    "manga_id": manga_id,
                    "page_uid": p_uids[0] if p_uids else "",
                    "page_uids": p_uids,
                    "members": members,
                }
                for m in members:
                    ent_to_node[str(m)] = nid

            # Page & Scene nodes + sequential reading edges
            prev_scene_id: str | None = None
            for sc in scene_payload.get("scenes") or []:
                if not isinstance(sc, dict):
                    continue
                sid = f"scene:{sc.get('scene_id') or len(nodes)}"
                p_uids = list(sc.get("page_uids") or [])
                first_uid = p_uids[0] if p_uids else ""
                nodes[sid] = {
                    "node_id": sid,
                    "node_type": "scene",
                    "label": str(sc.get("scene_id") or sid),
                    "chapter_id": chap_id,
                    "manga_id": manga_id,
                    "page_uid": first_uid,
                    "page_uids": p_uids,
                }
                if prev_scene_id is not None:
                    edges.append(
                        {
                            "edge_id": f"{chap_id}:next:{prev_scene_id}->{sid}",
                            "src_id": prev_scene_id,
                            "dst_id": sid,
                            "relation": "next_scene",
                            "page_uid": first_uid,
                            "order_index": page_rank.get(first_uid, 0),
                        }
                    )
                prev_scene_id = sid
                for c_cid in sc.get("character_clusters") or []:
                    cnid = f"char:{chap_id}:{c_cid}"
                    if cnid in nodes:
                        edges.append(
                            {
                                "edge_id": f"{chap_id}:in:{cnid}->{sid}",
                                "src_id": cnid,
                                "dst_id": sid,
                                "relation": "appears_in",
                                "page_uid": first_uid,
                                "order_index": page_rank.get(first_uid, 0),
                            }
                        )

            # VLM claims & MANGO-lite speaker_links in reading order
            for uid in ordered_uids:
                vdoc = vlm_map.get(uid)
                if not isinstance(vdoc, dict):
                    continue
                if vdoc.get("_publish_state") == "held":
                    continue
                p_order = page_rank.get(uid, 0)
                for cl in vdoc.get("claims") or []:
                    if not isinstance(cl, dict) or cl.get("status") == "contradicted":
                        continue
                    subj_raw = str(cl.get("subject_id") or cl.get("subject_mark") or "PAGE")
                    src_node = ent_to_node.get(subj_raw, f"entity:{chap_id}:{subj_raw}")
                    if src_node not in nodes:
                        nodes[src_node] = {
                            "node_id": src_node,
                            "node_type": "entity",
                            "label": subj_raw,
                            "chapter_id": chap_id,
                            "manga_id": manga_id,
                            "page_uid": uid,
                        }
                    obj_raw = str(cl.get("object") or "").strip()
                    if not obj_raw:
                        continue
                    dst_node = f"concept:{obj_raw.lower()}"
                    if dst_node not in nodes:
                        nodes[dst_node] = {
                            "node_id": dst_node,
                            "node_type": "concept",
                            "label": obj_raw,
                            "chapter_id": chap_id,
                            "manga_id": manga_id,
                            "page_uid": uid,
                        }
                    edges.append(
                        {
                            "edge_id": f"{chap_id}:{uid}:cl:{cl.get('claim_id')}:{src_node}->{dst_node}",
                            "src_id": src_node,
                            "dst_id": dst_node,
                            "relation": str(cl.get("predicate") or "relates_to"),
                            "page_uid": uid,
                            "order_index": p_order,
                        }
                    )

                for idx, link in enumerate(vdoc.get("speaker_links") or []):
                    if not isinstance(link, dict):
                        continue
                    sp_raw = str(link.get("speaker_entity_id") or link.get("speaker_mark") or "")
                    ad_raw = str(link.get("addressee_id") or link.get("addressee_mark") or "")
                    if not sp_raw or not ad_raw:
                        continue
                    src_node = ent_to_node.get(sp_raw)
                    dst_node = ent_to_node.get(ad_raw)
                    if src_node and dst_node and src_node != dst_node:
                        edges.append(
                            {
                                "edge_id": f"{chap_id}:{uid}:spk:{idx}:{src_node}->{dst_node}",
                                "src_id": src_node,
                                "dst_id": dst_node,
                                "relation": "speaks_to",
                                "page_uid": uid,
                                "order_index": p_order,
                            }
                        )

            node_list = list(nodes.values())
            if db is not None:
                await MnkgService(db=db).upsert_chapter_graph(
                    manga_id=manga_id,
                    chapter_id=chap_id,
                    nodes=node_list,
                    edges=edges,
                )

            yield UnitResult(
                unit_id=unit.unit_id,
                mode="graph",
                payload={
                    "nodes": node_list,
                    "edges": edges,
                    "node_count": len(node_list),
                    "edge_count": len(edges),
                    "chapter_id": chap_id,
                },
                quality=build_quality_block(raw_conf=0.85, conf_status="heuristic", qa_gate_tier="T0_UNCALIBRATED"),
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if not isinstance(result.payload.get("nodes"), list) or not isinstance(result.payload.get("edges"), list):
            return [ValidationIssue(code="MNKG_INVALID_GRAPH", message="nodes and edges must be lists", path="payload")]
        return []
