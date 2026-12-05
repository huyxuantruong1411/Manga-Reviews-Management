"""Unit tests for `bun.normalize`, `bun.layout`, and `bun.order` (`06 §2.1–2.3`, SF-203)."""

from __future__ import annotations

import unittest

import pytest

from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.synthetic_pages import make_page


def _bbox_iou(a: list[float], b: list[float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = (ix2 - ix1) * (iy2 - iy1)
    area_a = max(1e-9, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1e-9, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (area_a + area_b - inter)


class BunLayoutAndOrderTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("bun.normalize", "bun.layout")
    async def test_bun_layout_normalize_and_honest_component_modes(self) -> None:
        from backend.services.semantic.bundle.layout import BunLayoutStage
        from backend.services.semantic.bundle.normalize import BunNormalizeStage
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats
        from backend.services.semantic.curation.tier2_layout import compute_tier2_layout

        _, raw_bytes, gt = make_page("story_5panel", seed=12)
        t1 = compute_tier1_stats(raw_bytes)
        t2 = await compute_tier2_layout(raw_bytes, page_number=2)

        norm_stage = BunNormalizeStage()
        u_norm = ExecutionUnit(
            unit_id="u-1",
            page_uid="u-1",
            image_bytes=raw_bytes,
            inputs={"cur.t1_stats": t1},
            context={"reading_direction": "rtl"},
        )
        norm_res = [r async for r in norm_stage.run([u_norm], {})][0]
        geom = norm_res.payload["geometry"]
        self.assertEqual(geom["canonical_target"], [1024, 1024])
        self.assertGreater(geom["affine_letterbox"]["scale"], 0.0)
        self.assertGreater(geom["median_stroke_width_px"], 0.5)
        self.assertFalse(norm_res.payload["is_double_spread"])

        # Spread page sets is_double_spread=True without splitting
        _, spread_bytes, _ = make_page("spread", seed=12)
        t1_sp = compute_tier1_stats(spread_bytes)
        u_sp = ExecutionUnit(unit_id="u-sp", page_uid="u-sp", image_bytes=spread_bytes, inputs={"cur.t1_stats": t1_sp})
        sp_res = [r async for r in norm_stage.run([u_sp], {})][0]
        self.assertTrue(sp_res.payload["is_double_spread"])

        # bun.layout reuses cur.t2_layout.regions without re-running detector and marks faces/bodies unavailable
        lay_stage = BunLayoutStage()
        u_lay = ExecutionUnit(
            unit_id="u-1",
            page_uid="u-1",
            image_bytes=None,  # Proves reuse: no image_bytes needed when cur.t2_layout.regions is present!
            inputs={"cur.t2_layout": t2, "bun.normalize": norm_res.payload},
            context={"reading_direction": "rtl"},
        )
        lay_res = [r async for r in lay_stage.run([u_lay], {})][0]
        panels = lay_res.payload["panels"]
        self.assertEqual(len(panels), len(gt.panels))

        # IoU >= 0.8 with GT for >= 90% of panels on synthetic fixture (`06 §6`)
        matched = 0
        for gt_p in gt.panels:
            best = max(_bbox_iou(list(gt_p["bbox"]), p["bbox"]) for p in panels)
            if best >= 0.80:
                matched += 1
        self.assertGreaterEqual(matched / len(gt.panels), 0.90)

        self.assertEqual(lay_res.payload["component_modes"]["faces"], "unavailable")
        self.assertEqual(lay_res.payload["component_modes"]["bodies"], "unavailable")
        self.assertIn("faces", lay_res.payload["missing_components"])
        self.assertIn("bodies", lay_res.payload["missing_components"])

    @pytest.mark.stage("bun.order")
    async def test_bun_order_rtl_ltr_and_ambiguous_topk_alternatives(self) -> None:
        from backend.services.semantic.bundle.order import BunOrderStage

        # Clear 2x2 grid: top-right (p_tr), top-left (p_tl), bottom-right (p_br), bottom-left (p_bl)
        clear_layout = {
            "panels": [
                {"panel_id": "p_tl", "bbox": [0.05, 0.05, 0.46, 0.46], "polygon": None, "flags": {}},
                {"panel_id": "p_tr", "bbox": [0.54, 0.05, 0.95, 0.46], "polygon": None, "flags": {}},
                {"panel_id": "p_bl", "bbox": [0.05, 0.54, 0.46, 0.95], "polygon": None, "flags": {}},
                {"panel_id": "p_br", "bbox": [0.54, 0.54, 0.95, 0.95], "polygon": None, "flags": {}},
            ],
            "balloons": [
                {"balloon_id": "b_left", "bbox": [0.58, 0.12, 0.72, 0.25], "polygon": None},
                {"balloon_id": "b_right", "bbox": [0.76, 0.10, 0.90, 0.24], "polygon": None},
            ],
        }
        order_stage = BunOrderStage()

        # RTL reading order: p_tr -> p_tl -> p_br -> p_bl; balloons inside top-right: b_right -> b_left
        u_rtl = ExecutionUnit(
            unit_id="u-rtl",
            page_uid="u-rtl",
            inputs={"bun.layout": clear_layout},
            context={"reading_direction": "rtl"},
        )
        res_rtl = [r async for r in order_stage.run([u_rtl], {})][0]
        ordered_ids_rtl = [p["panel_id"] for p in sorted(res_rtl.payload["panels"], key=lambda x: x["order"])]
        self.assertEqual(ordered_ids_rtl, ["p_tr", "p_tl", "p_br", "p_bl"])
        self.assertIsNone(res_rtl.alternatives)
        b_orders = {b["balloon_id"]: b["intra_order"] for b in res_rtl.payload["balloons"]}
        self.assertLess(b_orders["b_right"], b_orders["b_left"])

        # LTR reading order: p_tl -> p_tr -> p_bl -> p_br
        u_ltr = ExecutionUnit(
            unit_id="u-ltr",
            page_uid="u-ltr",
            inputs={"bun.layout": clear_layout},
            context={"reading_direction": "ltr"},
        )
        res_ltr = [r async for r in order_stage.run([u_ltr], {})][0]
        ordered_ids_ltr = [p["panel_id"] for p in sorted(res_ltr.payload["panels"], key=lambda x: x["order"])]
        self.assertEqual(ordered_ids_ltr, ["p_tl", "p_tr", "p_bl", "p_br"])

        # Ambiguous overlapping layout -> emits Top-K=2 alternatives (`06 §2.3`, `07D §3`)
        ambig_layout = {
            "panels": [
                {"panel_id": "p0", "bbox": [0.45, 0.10, 0.92, 0.58], "polygon": None, "flags": {"frame_broken": True}},
                {"panel_id": "p1", "bbox": [0.08, 0.14, 0.55, 0.56], "polygon": None, "flags": {"frame_broken": True}},
            ],
            "balloons": [],
        }
        u_ambig = ExecutionUnit(
            unit_id="u-ambig",
            page_uid="u-ambig",
            inputs={"bun.layout": ambig_layout},
            context={"reading_direction": "rtl"},
        )
        res_ambig = [r async for r in order_stage.run([u_ambig], {})][0]
        self.assertIsNotNone(res_ambig.alternatives)
        alts = res_ambig.alternatives["panel_orders"]
        self.assertEqual(len(alts), 2)
        self.assertNotEqual(alts[0], alts[1])
