"""Stage `bun.links`: geometric text->balloon->panel links, tail-tip spike & Top-K=3 speaker links (`06 §2.5`, SF-206)."""

from __future__ import annotations

import itertools
import math
import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)


def _bbox_area(b: list[float]) -> float:
    return max(0.0, float(b[2]) - float(b[0])) * max(0.0, float(b[3]) - float(b[1]))


def _bbox_intersection(a: list[float], b: list[float]) -> float:
    ix1 = max(float(a[0]), float(b[0]))
    iy1 = max(float(a[1]), float(b[1]))
    ix2 = min(float(a[2]), float(b[2]))
    iy2 = min(float(a[3]), float(b[3]))
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    return (ix2 - ix1) * (iy2 - iy1)


def _containment_and_iou(inner: list[float], outer: list[float]) -> tuple[float, float]:
    inter = _bbox_intersection(inner, outer)
    if inter <= 0.0:
        return 0.0, 0.0
    a_in = _bbox_area(inner)
    a_out = _bbox_area(outer)
    contain = inter / max(1e-8, a_in)
    iou = inter / max(1e-8, a_in + a_out - inter)
    return contain, iou


def _bbox_gap(a: list[float], b: list[float]) -> float:
    dx = max(0.0, float(a[0]) - float(b[2]), float(b[0]) - float(a[2]))
    dy = max(0.0, float(a[1]) - float(b[3]), float(b[1]) - float(a[3]))
    return math.hypot(dx, dy)


def _bbox_center(b: list[float]) -> tuple[float, float]:
    return (float(b[0]) + float(b[2])) * 0.5, (float(b[1]) + float(b[3])) * 0.5


def detect_balloon_tail_tip(balloon: dict[str, Any]) -> list[float] | None:
    """Detect sharp protruding tail tip on a speech balloon polygon (`06 §2.5` #2).

    Returns `[x, y]` only when polygon has >= 5 vertices and a clear acute spike;
    otherwise returns `None` (never guesses on smooth 4-point rectangles/ellipses).
    """
    existing = balloon.get("tail_tip")
    if isinstance(existing, (list, tuple)) and len(existing) == 2:
        tx, ty = float(existing[0]), float(existing[1])
        if 0.0 <= tx <= 1.0 and 0.0 <= ty <= 1.0:
            return [round(tx, 6), round(ty, 6)]

    poly = balloon.get("polygon")
    if not isinstance(poly, list) or len(poly) < 5:
        return None

    pts = [(float(p[0]), float(p[1])) for p in poly if isinstance(p, (list, tuple)) and len(p) >= 2]
    n = len(pts)
    if n < 5:
        return None

    # Centroid of polygon vertices (excluding the single furthest vertex so tail doesn't pull centroid too far)
    mx = sum(p[0] for p in pts) / n
    my = sum(p[1] for p in pts) / n
    dists = [math.hypot(p[0] - mx, p[1] - my) for p in pts]
    med_dist = sorted(dists)[n // 2]
    if med_dist <= 1e-6:
        return None

    best_idx = -1
    best_score = 0.0
    for i in range(n):
        prev_pt = pts[(i - 1) % n]
        curr_pt = pts[i]
        next_pt = pts[(i + 1) % n]

        v1 = (prev_pt[0] - curr_pt[0], prev_pt[1] - curr_pt[1])
        v2 = (next_pt[0] - curr_pt[0], next_pt[1] - curr_pt[1])
        len1 = math.hypot(*v1)
        len2 = math.hypot(*v2)
        if len1 <= 1e-6 or len2 <= 1e-6:
            continue

        cos_ang = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (len1 * len2)))
        angle_deg = math.degrees(math.acos(cos_ang))

        # Check outward protrusion: midpoint of neighbors should be closer to centroid than curr_pt
        mid_nb = ((prev_pt[0] + next_pt[0]) * 0.5, (prev_pt[1] + next_pt[1]) * 0.5)
        d_curr = dists[i]
        d_mid = math.hypot(mid_nb[0] - mx, mid_nb[1] - my)
        protrusion = d_curr - d_mid

        if angle_deg <= 82.0 and protrusion > 0.015 and (d_curr / med_dist) >= 1.08:
            sharpness = (90.0 - angle_deg) / 90.0 * (d_curr / med_dist)
            if sharpness > best_score:
                best_score = sharpness
                best_idx = i

    if best_idx < 0:
        return None
    bx, by = pts[best_idx]
    if not (0.0 <= bx <= 1.0 and 0.0 <= by <= 1.0):
        return None
    return [round(bx, 6), round(by, 6)]


def _softmax_temperature(scores: list[float], temperature: float = 0.14) -> list[float]:
    if not scores:
        return []
    t = max(1e-4, float(temperature))
    scaled = [s / t for s in scores]
    m = max(scaled)
    exps = [math.exp(x - m) for x in scaled]
    z = max(1e-9, sum(exps))
    return [e / z for e in exps]


def _assign_panel_speakers(
    panel_texts: list[dict[str, Any]],
    panel_entities: list[dict[str, Any]],
    balloons_by_id: dict[str, dict[str, Any]],
    *,
    reading_direction: str = "rtl",
    max_speeches_per_entity: int = 2,
    score_tau: float = 0.42,
) -> dict[str, dict[str, Any]]:
    """Score `(text, entity)` pairs with temperature-calibrated softmax, honest method & ambiguity flag (`RD-05`)."""
    out: dict[str, dict[str, Any]] = {}
    if not panel_texts:
        return out

    # Precompute pair raw scores & whether each text's balloon has a detected tail
    pair_scores: dict[tuple[str, str], float] = {}
    text_has_tail: dict[str, bool] = {}
    for t in panel_texts:
        tid = str(t["text_id"])
        bid = t.get("balloon_id")
        balloon = balloons_by_id.get(str(bid)) if bid else None
        bcx, bcy = _bbox_center(balloon["bbox"] if balloon else t["bbox"])
        tail = balloon.get("tail_tip") if balloon else None
        has_tail = isinstance(tail, list) and len(tail) == 2
        text_has_tail[tid] = has_tail

        for ent in panel_entities:
            eid = str(ent["entity_id"])
            ecx, ecy = _bbox_center(ent["bbox"])
            kind_bonus = 0.06 if str(ent.get("kind") or "").lower() == "face" else 0.0

            if has_tail and isinstance(tail, list):
                vt = (float(tail[0]) - bcx, float(tail[1]) - bcy)
                ve = (ecx - bcx, ecy - bcy)
                lt = math.hypot(*vt)
                le = math.hypot(*ve)
                cos_dir = max(0.0, (vt[0] * ve[0] + vt[1] * ve[1]) / (lt * le)) if lt > 1e-6 and le > 1e-6 else 0.5
                anchor = (float(tail[0]), float(tail[1]))
                dist = math.hypot(ecx - anchor[0], ecy - anchor[1])
                dist_term = math.exp(-dist / 0.28)
                align = (
                    0.85
                    if (
                        (reading_direction == "rtl" and ecx >= bcx - 0.15)
                        or (reading_direction == "ltr" and ecx <= bcx + 0.15)
                    )
                    else 0.65
                )
                sc = 0.50 * cos_dir + 0.35 * dist_term + 0.15 * align + kind_bonus
            else:
                anchor = (bcx, bcy)
                dist = math.hypot(ecx - anchor[0], ecy - anchor[1])
                dist_term = math.exp(-dist / 0.24)
                align = (
                    0.85
                    if (
                        (reading_direction == "rtl" and ecx >= bcx - 0.12)
                        or (reading_direction == "ltr" and ecx <= bcx + 0.12)
                    )
                    else 0.55
                )
                sc = 0.72 * dist_term + 0.28 * align + kind_bonus
            pair_scores[(tid, eid)] = round(float(sc), 4)

    # Exact optimal assignment with capacity <= max_speeches_per_entity per entity
    slots: list[str | None] = []
    for ent in panel_entities:
        for _ in range(max_speeches_per_entity):
            slots.append(str(ent["entity_id"]))
    for _ in panel_texts:
        slots.append(None)

    assigned_entity: dict[str, str | None] = {}
    if len(panel_texts) <= 6 and len(slots) <= 10:
        best_total = -1.0
        best_map: dict[str, str | None] = {}
        tids = [str(t["text_id"]) for t in panel_texts]
        for perm in itertools.permutations(range(len(slots)), len(tids)):
            tot = 0.0
            cur_map: dict[str, str | None] = {}
            for ti, si in enumerate(perm):
                tid = tids[ti]
                eid = slots[si]
                val = pair_scores.get((tid, eid), 0.0) if eid is not None else score_tau * 0.95
                tot += val
                cur_map[tid] = eid if (eid is not None and val >= score_tau) else None
            if tot > best_total:
                best_total = tot
                best_map = cur_map
        assigned_entity = best_map
    else:
        used_counts: dict[str, int] = {}
        ranked = sorted(pair_scores.items(), key=lambda kv: kv[1], reverse=True)
        for (tid, eid), sc in ranked:
            if tid in assigned_entity or sc < score_tau:
                continue
            if used_counts.get(eid, 0) >= max_speeches_per_entity:
                continue
            assigned_entity[tid] = eid
            used_counts[eid] = used_counts.get(eid, 0) + 1

    for t in panel_texts:
        tid = str(t["text_id"])
        bid = t.get("balloon_id")
        layer_type = str(t.get("layer_type", "speech_balloon"))
        has_tail = text_has_tail.get(tid, False)
        narration_raw = 0.84 if (bid is None or layer_type == "narration_box") else 0.14
        offpanel_raw = 0.34 if panel_entities else 0.78

        raw_targets: list[tuple[str, float]] = [
            (str(ent["entity_id"]), pair_scores[(tid, str(ent["entity_id"]))]) for ent in panel_entities
        ]
        raw_targets.append(("OFFPANEL", offpanel_raw))
        raw_targets.append(("NARRATION", narration_raw))

        probs = _softmax_temperature([sc for _, sc in raw_targets], temperature=0.14)
        cands = [{"target": tgt, "score": round(prob, 4)} for (tgt, _), prob in zip(raw_targets, probs, strict=True)]
        cands.sort(key=lambda c: float(c["score"]), reverse=True)
        top3 = cands[:3]

        margin = float(top3[0]["score"]) - float(top3[1]["score"]) if len(top3) >= 2 else 1.0
        ambiguous = margin < 0.05

        winner = assigned_entity.get(tid)
        if layer_type == "narration_box" and bid is None:
            winner = None
        if ambiguous:
            winner = None

        method = "tail_geometry_v1" if has_tail else "proximity_v1"
        out[tid] = {
            "text_id": tid,
            "speaker_id": winner,
            "speaker_candidates": top3,
            "method": method,
            "ambiguous": ambiguous,
        }
    return out


def compute_bundle_links(
    *,
    layout_doc: dict[str, Any],
    order_doc: dict[str, Any],
    ocr_doc: dict[str, Any],
) -> dict[str, Any]:
    rdir = str(order_doc.get("reading_direction") or layout_doc.get("reading_direction") or "rtl")
    raw_panels = order_doc.get("panels") or layout_doc.get("panels") or []
    panels = sorted(
        [dict(p) for p in raw_panels],
        key=lambda p: int(p.get("order", 0)),
    )
    for idx, p in enumerate(panels):
        p["order"] = idx
        p.setdefault("panel_id", f"p{idx}")

    raw_balloons = order_doc.get("balloons") or layout_doc.get("balloons") or []
    balloons: list[dict[str, Any]] = []
    balloons_by_id: dict[str, dict[str, Any]] = {}
    for idx, b in enumerate(raw_balloons):
        bc = dict(b)
        bid = str(bc.get("balloon_id") or f"b{idx}")
        bc["balloon_id"] = bid
        # Associate balloon -> panel if missing
        if not bc.get("panel_id"):
            best_pid = None
            best_c = 0.0
            for p in panels:
                c, _ = _containment_and_iou(bc["bbox"], p["bbox"])
                if c > best_c and c >= 0.40:
                    best_c = c
                    best_pid = str(p["panel_id"])
            bc["panel_id"] = best_pid
        bc["tail_tip"] = detect_balloon_tail_tip(bc)
        bc.setdefault("bubble_class", None)
        balloons.append(bc)
        balloons_by_id[bid] = bc

    # Entities (`faces` + `bodies`)
    entities: list[dict[str, Any]] = []
    for kind_key, kind_label in (("faces", "face"), ("bodies", "body")):
        for idx, ent in enumerate(layout_doc.get(kind_key) or []):
            ec = dict(ent)
            eid = str(ec.get("entity_id") or f"{kind_label}_{idx}")
            ec["entity_id"] = eid
            ec["kind"] = kind_label
            if not ec.get("panel_id"):
                best_pid = None
                best_c = 0.0
                for p in panels:
                    c, _ = _containment_and_iou(ec["bbox"], p["bbox"])
                    if c > best_c and c >= 0.35:
                        best_c = c
                        best_pid = str(p["panel_id"])
                ec["panel_id"] = best_pid
            entities.append(ec)

    # Associate texts -> balloons -> panels (`06 §2.5` #1 + Unassigned Text Protection `06 §3` #2)
    ocr_texts = ocr_doc.get("texts") or []
    text_elements_unsorted: list[dict[str, Any]] = []
    text_to_panel: list[dict[str, Any]] = []
    text_to_balloon: list[dict[str, Any]] = []
    text_to_tail: list[dict[str, Any]] = []

    panel_order_lookup = {str(p["panel_id"]): int(p["order"]) for p in panels}
    balloon_intra_lookup = {str(b["balloon_id"]): int(b.get("intra_order", 0) or 0) for b in balloons}

    for idx, t in enumerate(ocr_texts):
        tid = str(t.get("text_id") or f"t{idx}")
        tbbox = [float(x) for x in t["bbox"]]

        best_bid: str | None = None
        best_b_score = 0.0
        for b in balloons:
            contain, iou = _containment_and_iou(tbbox, b["bbox"])
            sc = max(contain, iou)
            if contain >= 0.45 and sc > best_b_score:
                best_b_score = sc
                best_bid = str(b["balloon_id"])

        best_pid: str | None = None
        best_p_score = 0.0
        if best_bid is not None and balloons_by_id[best_bid].get("panel_id"):
            cand_pid = str(balloons_by_id[best_bid]["panel_id"])
            p_obj = next((p for p in panels if str(p["panel_id"]) == cand_pid), None)
            if p_obj is not None:
                c_p, iou_p = _containment_and_iou(tbbox, p_obj["bbox"])
                best_pid = cand_pid
                best_p_score = max(0.85, c_p, iou_p)

        if best_pid is None:
            for p in panels:
                contain, iou = _containment_and_iou(tbbox, p["bbox"])
                sc = max(contain, iou)
                # Strict Unassigned Text Protection: margin/bleed text outside panels stays `panel_id=None`!
                if contain >= 0.40 and sc > best_p_score:
                    best_p_score = sc
                    best_pid = str(p["panel_id"])

        role = str(t.get("role") or ("speech" if best_bid else "narration"))
        layer_type = (
            "speech_balloon"
            if best_bid
            else ("sfx" if role == "sfx" else ("narration_box" if best_pid else "margin_note"))
        )
        is_ess = bool(t.get("is_essential_text", layer_type in {"speech_balloon", "narration_box"}))
        ess_conf = round(float((t.get("q") or {}).get("raw_conf", 0.9)), 4)

        text_elements_unsorted.append(
            {
                "text_id": tid,
                "panel_id": best_pid,
                "balloon_id": best_bid,
                "bbox": [round(c, 6) for c in tbbox],
                "layer_type": layer_type,
                "is_essential_text": is_ess,
                "essential_conf": ess_conf,
                "ocr_raw": t.get("ocr_raw", ""),
                "normalized": t.get("normalized", ""),
                "lang": t.get("lang", "en"),
                "script": t.get("script", "latin"),
            }
        )

        if best_pid is not None:
            text_to_panel.append({"text_id": tid, "panel_id": best_pid, "score": round(best_p_score, 4)})
        if best_bid is not None:
            text_to_balloon.append({"text_id": tid, "balloon_id": best_bid, "score": round(best_b_score, 4)})
            tip = balloons_by_id[best_bid].get("tail_tip")
            if tip is not None:
                text_to_tail.append({"text_id": tid, "tail_tip": tip})

    # Reading-order sort of `text_elements` (`06 §2.3`)
    def _text_sort_key(te: dict[str, Any]) -> tuple[int, int, float, float]:
        pid = te["panel_id"]
        p_ord = panel_order_lookup.get(str(pid), 9999) if pid is not None else 9999
        bid = te["balloon_id"]
        b_ord = balloon_intra_lookup.get(str(bid), 9999) if bid is not None else 9999
        cx, cy = _bbox_center(te["bbox"])
        x_key = -cx if rdir == "rtl" else cx
        return (p_ord, b_ord, round(cy, 3), x_key)

    text_elements_unsorted.sort(key=_text_sort_key)
    intra_counters: dict[str, int] = {}
    text_elements: list[dict[str, Any]] = []
    for g_idx, te in enumerate(text_elements_unsorted):
        pkey = str(te["panel_id"] or "__unassigned__")
        i_ord = intra_counters.get(pkey, 0)
        intra_counters[pkey] = i_ord + 1
        te["global_reading_order"] = g_idx
        te["intra_panel_order"] = i_ord
        text_elements.append(te)

    # Speaker linking (`06 §2.5` #3)
    text_to_speaker: list[dict[str, Any]] = []
    if not entities:
        for te in text_elements:
            text_to_speaker.append(
                {
                    "text_id": te["text_id"],
                    "speaker_id": None,
                    "speaker_candidates": [],
                    "method": "unavailable_no_entities",
                    "ambiguous": False,
                }
            )
    else:
        by_panel_texts: dict[str, list[dict[str, Any]]] = {}
        for te in text_elements:
            by_panel_texts.setdefault(str(te["panel_id"] or "__unassigned__"), []).append(te)
        by_panel_ents: dict[str, list[dict[str, Any]]] = {}
        for ent in entities:
            by_panel_ents.setdefault(str(ent.get("panel_id") or "__unassigned__"), []).append(ent)

        spk_map: dict[str, dict[str, Any]] = {}
        for pkey, p_texts in by_panel_texts.items():
            p_ents = by_panel_ents.get(pkey, [])
            spk_map.update(
                _assign_panel_speakers(
                    p_texts,
                    p_ents,
                    balloons_by_id,
                    reading_direction=rdir,
                )
            )
        for te in text_elements:
            text_to_speaker.append(spk_map[str(te["text_id"])])

    # `panel_dag` (`06 §2.5` #5)
    panel_dag: list[dict[str, Any]] = []
    for i in range(len(panels) - 1):
        p_curr = panels[i]
        p_next = panels[i + 1]
        panel_dag.append(
            {
                "from": str(p_curr["panel_id"]),
                "to": str(p_next["panel_id"]),
                "dist_norm": round(_bbox_gap(p_curr["bbox"], p_next["bbox"]), 6),
            }
        )

    comp_modes = dict(layout_doc.get("component_modes") or {})
    comp_modes.setdefault("layout", "heuristic")
    comp_modes.setdefault("faces", "model" if any(e["kind"] == "face" for e in entities) else "unavailable")
    comp_modes.setdefault("bodies", "model" if any(e["kind"] == "body" for e in entities) else "unavailable")
    comp_modes["tails"] = "heuristic" if any(b.get("tail_tip") is not None for b in balloons) else "unavailable"

    return {
        "reading_direction": rdir,
        "panels": panels,
        "balloons": balloons,
        "text_elements": text_elements,
        "entities": entities,
        "graph_edges": {
            "panel_dag": panel_dag,
            "text_to_panel": text_to_panel,
            "text_to_balloon": text_to_balloon,
            "text_to_tail": text_to_tail,
            "text_to_speaker": text_to_speaker,
        },
        "component_modes": comp_modes,
    }


@register_stage("bun.links")
class BunLinksStage:
    stage_key = "bun.links"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="heuristic")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                lay_doc = u.inputs.get("bun.layout") or {}
                ord_doc = u.inputs.get("bun.order") or {}
                ocr_doc = u.inputs.get("txt.ocr") or {}

                payload = compute_bundle_links(
                    layout_doc=lay_doc,
                    order_doc=ord_doc,
                    ocr_doc=ocr_doc,
                )
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    mode="heuristic",
                    quality={"raw_conf": 0.88, "conf_status": "heuristic"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUN_LINKS_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        valid_pids = {str(p["panel_id"]) for p in (result.payload.get("panels") or [])}
        valid_eids = {str(e["entity_id"]) for e in (result.payload.get("entities") or [])}
        for idx, te in enumerate(result.payload.get("text_elements") or []):
            pid = te.get("panel_id")
            if pid is not None and str(pid) not in valid_pids:
                issues.append(
                    ValidationIssue(
                        code="DANGLING_PANEL_ID",
                        message=f"text_elements[{idx}].panel_id={pid} not in panels",
                        path=f"text_elements[{idx}].panel_id",
                    )
                )
        seen_spk_texts: set[str] = set()
        for idx, sp in enumerate((result.payload.get("graph_edges") or {}).get("text_to_speaker") or []):
            tid = str(sp.get("text_id", ""))
            if tid in seen_spk_texts:
                issues.append(
                    ValidationIssue(
                        code="DUPLICATE_SPEAKER_LINK",
                        message=f"Duplicate text_id {tid} in text_to_speaker",
                        path=f"graph_edges.text_to_speaker[{idx}]",
                    )
                )
            seen_spk_texts.add(tid)
            sid = sp.get("speaker_id")
            if sid is not None and str(sid) not in valid_eids:
                issues.append(
                    ValidationIssue(
                        code="DANGLING_SPEAKER_ENTITY",
                        message=f"speaker_id={sid} not in entities",
                        path=f"graph_edges.text_to_speaker[{idx}].speaker_id",
                    )
                )
        return issues
