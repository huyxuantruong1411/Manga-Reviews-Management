"""Unit & 512x512 ground-truth simulation oracle tests for `bun.layers` (`06 §2.4, §6`, SF-205)."""

from __future__ import annotations

import io
import unittest

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from backend.services.semantic.stages.base import ExecutionUnit


def _build_512_ground_truth_page() -> tuple[bytes, np.ndarray, np.ndarray, np.ndarray]:
    """Construct the exact 512x512 simulation from `06 §2.4`:
    - 3px panel border around the page
    - 120x120 solid black ink block -> 14,400 / 262,144 = 5.493% (`~5.49%`)
    - 200x200 4x4 periodic screentone block at 25% dot density (2x2 dot per 4x4 tile) -> 40,000 / 262,144 = 15.259% (`~15.26%`)
    - Speech text region at bottom-right so `text_mask` coverage >= 95% can be verified.
    """
    h, w = 512, 512
    canvas = np.full((h, w), 255, dtype=np.uint8)

    # 1. 3px border + a thin diagonal character stroke (lineart)
    canvas[0:3, :] = 0
    canvas[h - 3 : h, :] = 0
    canvas[:, 0:3] = 0
    canvas[:, w - 3 : w] = 0
    for k in range(60):
        y = 360 + k
        x = 60 + k
        canvas[y : y + 2, x : x + 2] = 0

    # 2. 120x120 solid black ink block at [30:150, 30:150] -> 5.493%
    gt_solid = np.zeros((h, w), dtype=bool)
    gt_solid[30:150, 30:150] = True
    canvas[gt_solid] = 0

    # 3. 200x200 screentone block at [40:240, 260:460] -> 15.259% area, 4x4 pitch, 25% density (2x2 dot)
    gt_tone_region = np.zeros((h, w), dtype=bool)
    gt_tone_region[40:240, 260:460] = True
    yy, xx = np.meshgrid(np.arange(200), np.arange(200), indexing="ij")
    dots = ((yy % 4) < 2) & ((xx % 4) < 2)  # 4 / 16 = 25.0% density
    canvas[40:240, 260:460][dots] = 0

    # 4. Crisp text glyphs at [340:410, 260:460]
    pil_im = Image.fromarray(canvas, mode="L").convert("RGB")
    before_text = np.asarray(pil_im.convert("L")).copy()
    draw = ImageDraw.Draw(pil_im)
    font = ImageFont.load_default(size=24)
    draw.text((275, 360), "DARK NIGHT", fill=(0, 0, 0), font=font)
    after_text = np.asarray(pil_im.convert("L"))
    gt_text_pixels = after_text < before_text

    buf = io.BytesIO()
    pil_im.save(buf, format="PNG")
    return buf.getvalue(), gt_solid, gt_tone_region, gt_text_pixels


class BunLayersTests(unittest.IsolatedAsyncioTestCase):
    async def test_512_simulation_oracle_ink_screentone_and_text_mask(self) -> None:
        from backend.services.semantic.bundle.layers import BunLayersStage

        png_bytes, _gt_solid, gt_tone_region, gt_text_pixels = _build_512_ground_truth_page()
        stage = BunLayersStage()
        sha = "3" * 64
        unit = ExecutionUnit(
            unit_id="u-lay-512",
            page_uid="u-lay-512",
            content_sha256=sha,
            image_bytes=png_bytes,
            inputs={
                "bun.normalize": {
                    "reading_direction": "rtl",
                    "is_double_spread": False,
                    "geometry": {
                        "orig_w": 512,
                        "orig_h": 512,
                        "median_stroke_width_px": 2.5,
                    },
                },
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                    "balloons": [],
                    "text_regions": [{"text_id": "t0", "bbox": [260 / 512, 340 / 512, 460 / 512, 410 / 512]}],
                },
            },
        )

        res = [r async for r in stage.run([unit], {})][0]
        self.assertEqual(stage.validate(res), [])
        self.assertEqual(res.mode, "lite")

        # Verify all 4 content-addressed layer keys and artifacts
        assets = res.payload["assets"]
        for expected_kind in ("text_mask", "clean_art_lite", "lineart", "screentone_map"):
            self.assertIn(expected_kind, assets)
            self.assertIn(f"/layers/{sha[:2]}/{sha}/{expected_kind}.", assets[expected_kind]["key"])
            self.assertEqual(len(assets[expected_kind]["sha256"]), 64)

        art_by_kind = {a.kind: a.data for a in res.artifacts}
        self.assertEqual(set(art_by_kind.keys()), {"text_mask", "clean_art_lite", "lineart", "screentone_map"})

        # Verify per-panel artistic signals against 512x512 ground truth (`06 §2.4, §6`)
        sig = res.payload["panel_artistic_signals"]["p0"]
        # GT solid ink = 14400 / 262144 = 0.05493; must NOT be inflated by screentone or 3px border!
        self.assertAlmostEqual(sig["dark_ink_ratio"], 14400 / (512 * 512), delta=0.01)
        self.assertAlmostEqual(sig["screentone_coverage_ratio"], 40000 / (512 * 512), delta=0.02)
        self.assertAlmostEqual(sig["screentone_mean_density"], 0.25, delta=0.06)
        self.assertGreater(sig["line_complexity_density"], 0.0)
        self.assertGreater(sig["white_space_ratio"], 0.65)

        # Decode screentone_map PNG and check pixel-level region IoU >= 0.90
        with Image.open(io.BytesIO(art_by_kind["screentone_map"])) as tm_im:
            pred_tone = np.asarray(tm_im.convert("L")) > 0
        inter = int(np.logical_and(pred_tone, gt_tone_region).sum())
        union = int(np.logical_or(pred_tone, gt_tone_region).sum())
        iou_tone = inter / max(1, union)
        self.assertGreaterEqual(iou_tone, 0.90)

        # Decode text_mask PNG and check coverage of GT text pixels >= 0.95
        with Image.open(io.BytesIO(art_by_kind["text_mask"])) as xm_im:
            pred_tmask = np.asarray(xm_im.convert("L")) > 0
        covered = int(np.logical_and(pred_tmask, gt_text_pixels).sum())
        gt_total = int(gt_text_pixels.sum())
        self.assertGreaterEqual(covered / max(1, gt_total), 0.95)

    async def test_color_page_sets_screentone_null_with_warning(self) -> None:
        from backend.services.semantic.bundle.layers import BunLayersStage

        # High-saturation color page
        rgb = np.zeros((256, 256, 3), dtype=np.uint8)
        rgb[:, :, 0] = 230
        rgb[:, :, 1] = 60
        rgb[:, :, 2] = 30
        buf = io.BytesIO()
        Image.fromarray(rgb, mode="RGB").save(buf, format="PNG")

        stage = BunLayersStage()
        unit = ExecutionUnit(
            unit_id="u-color",
            page_uid="u-color",
            content_sha256="4" * 64,
            image_bytes=buf.getvalue(),
            inputs={
                "cur.t1_stats": {"flags": ["COLOR_PAGE"]},
                "bun.normalize": {"geometry": {"orig_w": 256, "orig_h": 256, "median_stroke_width_px": 2.0}},
                "bun.layout": {"panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}]},
            },
        )
        res = [r async for r in stage.run([unit], {})][0]
        sig = res.payload["panel_artistic_signals"]["p0"]
        self.assertIsNone(sig["screentone_coverage_ratio"])
        self.assertIsNone(sig["screentone_mean_density"])
        self.assertIn("COLOR_PAGE_SCREENTONE_SKIPPED", res.quality.get("warnings", []))
