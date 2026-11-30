"""Stage `bun.order`: Kovanen recursive XY-Cut (RTL/LTR), intra-panel bubble sort & Top-K=2 alternatives (`06 §2.3`)."""

from __future__ import annotations

import copy
import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.qa.policy import load_effective_qa_policy
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    register_stage,
)


def _find_best_cut(
    panels: list[dict[str, Any]],
    axis: str,
) -> tuple[float | None, float]:
    """Find cleanest axis-aligned cut (`axis='y'` horizontal cut, `axis='x'` vertical cut) & gap margin."""
    if len(panels) <= 1:
        return None, 1.0
    idx_lo = 1 if axis == "y" else 0
    idx_hi = 3 if axis == "y" else 2

    sorted_by_lo = sorted(panels, key=lambda p: (p["bbox"][idx_lo], p["bbox"][idx_hi]))
    prefix_max_hi = float(sorted_by_lo[0]["bbox"][idx_hi])
    best_pos: float | None = None
    best_gap = -1.0

    for i in range(len(sorted_by_lo) - 1):
        prefix_max_hi = max(prefix_max_hi, float(sorted_by_lo[i]["bbox"][idx_hi]))
        next_lo = float(sorted_by_lo[i + 1]["bbox"][idx_lo])
        gap = next_lo - prefix_max_hi
        if gap > best_gap:
            best_gap = gap
            best_pos = (prefix_max_hi + next_lo) / 2.0

    if best_pos is None or best_gap < -0.015:
        return None, 0.0
    # Margin normalized so a >=0.03 gutter gives high confidence (>= 0.30)
    margin = min(1.0, max(0.02, (best_gap + 0.015) * 8.0))
    return best_pos, margin


def _xy_cut_order(
    panels: list[dict[str, Any]],
    *,
    rtl: bool,
    prefer_vertical_first: bool = False,
) -> tuple[list[dict[str, Any]], str, float]:
    """Recursive XY-cut returning `(ordered_panels, method, min_edge_margin)`."""
    if len(panels) <= 1:
        return list(panels), "xy_cut_rtl" if rtl else "xy_cut_ltr", 1.0

    axes = ("x", "y") if prefer_vertical_first else ("y", "x")
    for ax in axes:
        cut_pos, margin = _find_best_cut(panels, ax)
        if cut_pos is not None:
            idx_lo = 1 if ax == "y" else 0
            idx_hi = 3 if ax == "y" else 2
            group_a = [p for p in panels if (p["bbox"][idx_lo] + p["bbox"][idx_hi]) / 2.0 <= cut_pos]
            group_b = [p for p in panels if (p["bbox"][idx_lo] + p["bbox"][idx_hi]) / 2.0 > cut_pos]
            if group_a and group_b:
                if ax == "x" and rtl:
                    first_grp, second_grp = group_b, group_a
                else:
                    first_grp, second_grp = group_a, group_b
                ord_1, m1, marg1 = _xy_cut_order(first_grp, rtl=rtl, prefer_vertical_first=prefer_vertical_first)
                ord_2, m2, marg2 = _xy_cut_order(second_grp, rtl=rtl, prefer_vertical_first=prefer_vertical_first)
                method = "band_fallback" if "band_fallback" in (m1, m2) else ("xy_cut_rtl" if rtl else "xy_cut_ltr")
                return ord_1 + ord_2, method, min(margin, marg1, marg2)

    # Overlapping / non-separable fallback: horizontal row bands, then RTL/LTR X center
    def _band_key(p: dict[str, Any]) -> tuple[int, float]:
        cy = (float(p["bbox"][1]) + float(p["bbox"][3])) / 2.0
        cx = (float(p["bbox"][0]) + float(p["bbox"][2])) / 2.0
        band = int(cy * 5.0)
        return (band, -cx if rtl else cx)

    return sorted(panels, key=_band_key), "band_fallback", 0.08


def compute_reading_order(
    panels: list[dict[str, Any]],
    balloons: list[dict[str, Any]],
    *,
    reading_direction: str = "rtl",
    theta_order: float | None = None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Assign `order` 0..n-1 to `panels`, `intra_order` to `balloons`, and optional Top-K=2 `alternatives`."""
    rtl = reading_direction != "ltr"
    edge_thr = theta_order if theta_order is not None else load_effective_qa_policy()[0].routing.order_edge_margin

    copied_panels = copy.deepcopy(panels)
    ordered, method, min_margin = _xy_cut_order(copied_panels, rtl=rtl, prefer_vertical_first=False)

    any_broken = any((p.get("flags") or {}).get("frame_broken") for p in copied_panels)
    if any_broken:
        min_margin = min(min_margin, 0.10)

    for idx, p in enumerate(ordered):
        p["order"] = idx

    top1_ids = [p["panel_id"] for p in ordered]
    alternatives: dict[str, Any] | None = None

    if len(ordered) >= 2 and min_margin < edge_thr:
        alt_panels, _, _ = _xy_cut_order(copy.deepcopy(panels), rtl=rtl, prefer_vertical_first=True)
        alt_ids = [p["panel_id"] for p in alt_panels]
        if alt_ids == top1_ids:
            # Construct valid adjacent transposition of the two closest-Y overlapping panels
            alt_ids = list(top1_ids)
            alt_ids[0], alt_ids[1] = alt_ids[1], alt_ids[0]
        alternatives = {"panel_orders": [top1_ids, alt_ids]}

    copied_balloons = copy.deepcopy(balloons)

    def _balloon_sort_key(b: dict[str, Any]) -> tuple[int, float]:
        cy = (float(b["bbox"][1]) + float(b["bbox"][3])) / 2.0
        cx = (float(b["bbox"][0]) + float(b["bbox"][2])) / 2.0
        row_band = int(cy * 10.0)
        return (row_band, -cx if rtl else cx)

    sorted_balloons = sorted(copied_balloons, key=_balloon_sort_key)
    for idx, b in enumerate(sorted_balloons):
        b["intra_order"] = idx

    conf = round(min(1.0, max(0.35, 0.55 + 0.45 * min_margin)), 4)
    payload = {
        "reading_direction": "rtl" if rtl else "ltr",
        "order_method": method,
        "order_confidence": conf,
        "order_edge_margin": round(float(min_margin), 4),
        "panels": ordered,
        "balloons": sorted_balloons,
    }
    return payload, alternatives


@register_stage("bun.order")
class BunOrderStage:
    stage_key = "bun.order"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            try:
                lay = u.inputs.get("bun.layout") or {}
                rdir = str(u.context.get("reading_direction", "rtl"))
                payload, alts = compute_reading_order(
                    lay.get("panels") or [],
                    lay.get("balloons") or [],
                    reading_direction=rdir,
                )
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload=payload,
                    alternatives=alts,
                    mode="exact",
                    quality={
                        "raw_conf": payload["order_confidence"],
                        "conf_status": "heuristic",
                        "top1_top2_margin": payload["order_edge_margin"],
                    },
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUN_ORDER_ERROR", message=str(exc), retryable=False)
