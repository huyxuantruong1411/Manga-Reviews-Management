"""Unit tests for flag-only `cur.t4_spread` stage (`04 §6`, `07A §1`, SF-214)."""

from __future__ import annotations

import io
import unittest

import numpy as np
from PIL import Image

from backend.services.semantic.stages.base import ExecutionUnit


def _png_bytes(w: int, h: int, bleed_left: bool = False) -> bytes:
    arr = np.full((h, w), 255, dtype=np.uint8)
    if bleed_left:
        # Draw full-bleed dark artwork right to the left margin (x=0..8) as in a split spread half
        arr[20 : h - 20, 0:12] = 35
    else:
        arr[20 : h - 20, 20 : w - 20] = 240
    buf = io.BytesIO()
    Image.fromarray(arr, mode="L").convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


class Tier4SpreadTests(unittest.IsolatedAsyncioTestCase):
    async def test_spread_flags_native_spread_split_pair_candidate_and_none_without_mutating_image(self) -> None:
        from backend.services.semantic.curation.tier4_spread import CurTier4SpreadStage

        stage = CurTier4SpreadStage()

        # 1. Wide landscape page (1600x1120) -> NATIVE_SPREAD
        u_wide = ExecutionUnit(
            unit_id="u-wide",
            image_bytes=_png_bytes(320, 220),
            inputs={"cur.t1_stats": {"image": {"width": 1600, "height": 1120}, "flags": ["NATIVE_SPREAD"]}},
        )
        res_wide = [r async for r in stage.run([u_wide], {})][0]
        self.assertEqual(stage.validate(res_wide), [])
        self.assertEqual(res_wide.payload["spread_status"], "NATIVE_SPREAD")
        self.assertEqual(res_wide.artifacts, [])

        # 2. Portrait page with full inner-margin ink bleed + adjacent neighbor hint -> SPLIT_PAIR_CANDIDATE
        u_split = ExecutionUnit(
            unit_id="u-split",
            image_bytes=_png_bytes(220, 320, bleed_left=True),
            inputs={"cur.t1_stats": {"image": {"width": 220, "height": 320}, "flags": []}},
            context={"adjacent_inner_bleed_match": True},
        )
        res_split = [r async for r in stage.run([u_split], {})][0]
        self.assertEqual(res_split.payload["spread_status"], "SPLIT_PAIR_CANDIDATE")

        # 3. Standard single portrait page with clean white margins -> NONE
        u_norm = ExecutionUnit(
            unit_id="u-norm",
            image_bytes=_png_bytes(220, 320, bleed_left=False),
            inputs={"cur.t1_stats": {"image": {"width": 220, "height": 320}, "flags": []}},
        )
        res_norm = [r async for r in stage.run([u_norm], {})][0]
        self.assertEqual(res_norm.payload["spread_status"], "NONE")
