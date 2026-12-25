"""Unit tests for `txt.bubble_type` (6 classes + cognitive constraints) & `txt.sfx` (`07B §2`, SF-208)."""

from __future__ import annotations

import io
import json
import math
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

from backend.services.semantic.stages.base import ExecutionUnit, UnitResult


def _make_ellipse_poly(cx: float, cy: float, rx: float, ry: float, n: int = 48) -> list[list[float]]:
    return [
        [round(cx + rx * math.cos(2.0 * math.pi * i / n), 6), round(cy + ry * math.sin(2.0 * math.pi * i / n), 6)]
        for i in range(n)
    ]


def _make_spiky_shout_poly(cx: float, cy: float, r_in: float, r_out: float, spikes: int = 12) -> list[list[float]]:
    pts: list[list[float]] = []
    total = spikes * 2
    for i in range(total):
        r = r_out if (i % 2 == 0) else r_in
        ang = 2.0 * math.pi * i / total
        pts.append([round(cx + r * math.cos(ang), 6), round(cy + r * math.sin(ang), 6)])
    return pts


def _make_cloud_thought_poly(
    cx: float, cy: float, r_base: float, lobes: int = 8, samples: int = 96
) -> list[list[float]]:
    pts: list[list[float]] = []
    for i in range(samples):
        ang = 2.0 * math.pi * i / samples
        # Smooth rounded outward lobes (`|sin|` scallops, no acute outward spikes)
        r = r_base + 0.022 * abs(math.sin(lobes * ang * 0.5))
        pts.append([round(cx + r * math.cos(ang), 6), round(cy + r * math.sin(ang), 6)])
    return pts


def _bbox_of_poly(poly: list[list[float]]) -> list[float]:
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return [min(xs), min(ys), max(xs), max(ys)]


def _render_bubbles_page(balloons: list[dict]) -> bytes:
    w, h = 800, 800
    canvas = np.full((h, w), 255, dtype=np.uint8)
    for b in balloons:
        pts_px = np.array([[int(round(p[0] * w)), int(round(p[1] * h))] for p in b["polygon"]], dtype=np.int32)
        bid = b["balloon_id"]
        if bid == "b_electronic":
            cv2.fillPoly(canvas, [pts_px], 20)
        elif bid == "b_whisper":
            # Draw dashed ellipse border
            n = len(pts_px)
            for i in range(0, n, 2):
                p1 = tuple(pts_px[i])
                p2 = tuple(pts_px[(i + 1) % n])
                cv2.line(canvas, p1, p2, 0, thickness=2)
        else:
            cv2.polylines(canvas, [pts_px], isClosed=True, color=0, thickness=2)

    buf = io.BytesIO()
    Image.fromarray(canvas, mode="L").convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


class TxtBubbleAndSfxTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("txt.bubble_type")
    async def test_bubble_type_classifies_synthetic_shapes_and_enforces_cognitive_constraints(self) -> None:
        from backend.services.semantic.stages.txt_bubble_sfx import TxtBubbleTypeStage

        poly_normal = _make_ellipse_poly(0.20, 0.20, 0.10, 0.07)
        poly_shout = _make_spiky_shout_poly(0.55, 0.20, 0.05, 0.12, spikes=12)
        poly_thought = _make_cloud_thought_poly(0.82, 0.22, 0.08, lobes=8)
        poly_whisper = _make_ellipse_poly(0.22, 0.58, 0.10, 0.07, n=32)
        poly_narration = [[0.45, 0.50], [0.68, 0.50], [0.68, 0.66], [0.45, 0.66]]
        poly_electronic = [[0.74, 0.50], [0.94, 0.50], [0.94, 0.66], [0.74, 0.66]]

        balloons = [
            {
                "balloon_id": "b_normal",
                "bbox": _bbox_of_poly(poly_normal),
                "polygon": poly_normal,
                "tail_tip": [0.20, 0.29],
            },
            {"balloon_id": "b_shout", "bbox": _bbox_of_poly(poly_shout), "polygon": poly_shout, "tail_tip": None},
            {"balloon_id": "b_thought", "bbox": _bbox_of_poly(poly_thought), "polygon": poly_thought, "tail_tip": None},
            {"balloon_id": "b_whisper", "bbox": _bbox_of_poly(poly_whisper), "polygon": poly_whisper, "tail_tip": None},
            {
                "balloon_id": "b_narration",
                "bbox": _bbox_of_poly(poly_narration),
                "polygon": poly_narration,
                "tail_tip": None,
            },
            {
                "balloon_id": "b_electronic",
                "bbox": _bbox_of_poly(poly_electronic),
                "polygon": poly_electronic,
                "tail_tip": None,
            },
        ]
        img_bytes = _render_bubbles_page(balloons)

        stage = TxtBubbleTypeStage()
        unit = ExecutionUnit(
            unit_id="u-bub-1",
            page_uid="u-bub-1",
            content_sha256="b" * 64,
            image_bytes=img_bytes,
            inputs={"bun.assemble": {"bundle": {"schema": "sf-page-bundle/1", "balloons": balloons}}},
        )
        res = [r async for r in stage.run([unit], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(stage.validate(res), [])

        by_id = {b["balloon_id"]: b for b in res.payload["balloons"]}
        expected = {
            "b_normal": "NORMAL",
            "b_shout": "SHOUT",
            "b_thought": "THOUGHT",
            "b_whisper": "WHISPER",
            "b_narration": "NARRATION_BOX",
            "b_electronic": "ELECTRONIC",
        }
        correct = sum(1 for bid, cls in expected.items() if by_id[bid]["bubble_class"] == cls)
        self.assertGreaterEqual(correct / len(expected), 0.90)

        # Strict cognitive constraints (`07B §2`)
        self.assertFalse(by_id["b_thought"]["audible"])
        self.assertFalse(by_id["b_thought"]["visible_to_other_characters"])
        self.assertEqual(by_id["b_whisper"]["volume"], "low")
        self.assertEqual(by_id["b_shout"]["volume"], "high")
        self.assertFalse(by_id["b_narration"]["audible"])
        self.assertIsNone(by_id["b_narration"]["speaker_override"])

    @pytest.mark.stage("txt.bubble_type")
    async def test_bubble_type_skips_unverified_empty_balloons_when_text_elements_present(self) -> None:
        from backend.services.semantic.stages.txt_bubble_sfx import TxtBubbleTypeStage

        poly_real = _make_ellipse_poly(0.25, 0.25, 0.10, 0.08)
        poly_ghost = _make_ellipse_poly(0.75, 0.75, 0.10, 0.08)
        balloons = [
            {"balloon_id": "b_real", "bbox": _bbox_of_poly(poly_real), "polygon": poly_real},
            {"balloon_id": "b_ghost", "bbox": _bbox_of_poly(poly_ghost), "polygon": poly_ghost},
        ]
        stage = TxtBubbleTypeStage()
        u = ExecutionUnit(
            unit_id="u-bub-verify",
            page_uid="u-bub-verify",
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "balloons": balloons,
                        "text_elements": [{"text_id": "t0", "balloon_id": "b_real", "bbox": [0.20, 0.22, 0.30, 0.28]}],
                        "graph_edges": {"text_to_balloon": [{"text_id": "t0", "balloon_id": "b_real"}]},
                    }
                }
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual([b["balloon_id"] for b in res.payload["balloons"]], ["b_real"])
        self.assertEqual(res.payload["balloons"][0]["source"], "verified_text_balloon")
        self.assertEqual(res.payload["skipped_empty_balloons"], 1)

    @pytest.mark.stage("txt.bubble_type")
    async def test_bubble_type_avoids_false_whisper_and_narrow_normal_shout(self) -> None:
        from backend.services.semantic.stages.txt_bubble_sfx import TxtBubbleTypeStage

        # 1. Coarse 10-vertex polygon approximating a solid oval (chords drift inward from curved border)
        dense_oval = _make_ellipse_poly(0.30, 0.35, 0.16, 0.12, n=64)
        coarse_oval = _make_ellipse_poly(0.30, 0.35, 0.16, 0.12, n=10)
        # 2. Tall narrow smooth vertical manga speech oval (aspect ~1:5.5, high convexity)
        narrow_oval = _make_ellipse_poly(0.75, 0.50, 0.04, 0.22, n=36)

        w, h = 800, 800
        canvas = np.full((h, w), 255, dtype=np.uint8)
        for poly in (dense_oval, narrow_oval):
            pts = np.array([[int(round(p[0] * w)), int(round(p[1] * h))] for p in poly], dtype=np.int32)
            cv2.polylines(canvas, [pts], isClosed=True, color=0, thickness=2)
        buf = io.BytesIO()
        Image.fromarray(canvas, mode="L").convert("RGB").save(buf, format="PNG")

        stage = TxtBubbleTypeStage()
        u = ExecutionUnit(
            unit_id="u-bub-fp",
            page_uid="u-bub-fp",
            image_bytes=buf.getvalue(),
            inputs={
                "bun.assemble": {
                    "bundle": {
                        "balloons": [
                            {"balloon_id": "b_coarse", "bbox": _bbox_of_poly(coarse_oval), "polygon": coarse_oval},
                            {"balloon_id": "b_narrow", "bbox": _bbox_of_poly(narrow_oval), "polygon": narrow_oval},
                        ]
                    }
                }
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        by_id = {b["balloon_id"]: b for b in res.payload["balloons"]}
        self.assertEqual(by_id["b_coarse"]["bubble_class"], "NORMAL")
        self.assertEqual(by_id["b_narrow"]["bubble_class"], "NORMAL")

    @pytest.mark.stage("txt.sfx")
    async def test_sfx_repetition_intensity_and_honest_dictionary_lookup(self) -> None:
        from backend.services.semantic.stages.txt_bubble_sfx import TxtSfxStage

        stage = TxtSfxStage()
        bundle = {
            "schema": "sf-page-bundle/1",
            "text_elements": [
                {"text_id": "t_long", "bbox": [0.10, 0.10, 0.55, 0.28], "layer_type": "sfx"},
                {"text_id": "t_short", "bbox": [0.60, 0.10, 0.72, 0.16], "layer_type": "sfx"},
            ],
        }
        ocr_doc = {
            "texts": [
                {
                    "text_id": "t_long",
                    "bbox": [0.10, 0.10, 0.55, 0.28],
                    "role": "sfx",
                    "ocr_raw": "ドドドド！！",
                    "normalized": "ドドドド!!",
                },
                {
                    "text_id": "t_short",
                    "bbox": [0.60, 0.10, 0.72, 0.16],
                    "role": "sfx",
                    "ocr_raw": "ド",
                    "normalized": "ド",
                },
            ]
        }

        # 1. Without user dictionary -> gloss MUST be None (never fabricated!)
        u1 = ExecutionUnit(
            unit_id="u-sfx-1",
            page_uid="u-sfx-1",
            content_sha256="c" * 64,
            inputs={"bun.assemble": {"bundle": bundle}, "txt.ocr": ocr_doc},
        )
        res1 = [r async for r in stage.run([u1], {})][0]
        assert isinstance(res1, UnitResult)
        self.assertEqual(stage.validate(res1), [])
        by_tid1 = {s["text_id"]: s for s in res1.payload["sfx"]}
        self.assertGreater(by_tid1["t_long"]["intensity"], by_tid1["t_short"]["intensity"])
        self.assertIsNone(by_tid1["t_long"]["gloss"])
        self.assertIsNone(by_tid1["t_short"]["gloss"])

        # 2. With user-supplied `sfx_dictionary.json` -> resolves root `"ド"` gloss & giongo/gitaigo type!
        with tempfile.TemporaryDirectory() as tmpdir:
            dict_path = Path(tmpdir) / "sfx_dictionary.json"
            dict_path.write_text(
                json.dumps({"ド": {"gloss": "menacing rumble / thud", "sfx_type": "giongo"}}, ensure_ascii=False),
                encoding="utf-8",
            )
            res2 = [r async for r in stage.run([u1], {"config": {"sfx_dictionary_path": str(dict_path)}})][0]
            assert isinstance(res2, UnitResult)
            by_tid2 = {s["text_id"]: s for s in res2.payload["sfx"]}
            self.assertEqual(by_tid2["t_long"]["gloss"], "menacing rumble / thud")
            self.assertEqual(by_tid2["t_long"]["sfx_type"], "giongo")

    @pytest.mark.stage("txt.sfx")
    async def test_sfx_filters_punctuation_only_and_full_page_degenerate_bbox(self) -> None:
        from backend.services.semantic.stages.txt_bubble_sfx import TxtSfxStage

        stage = TxtSfxStage()
        u = ExecutionUnit(
            unit_id="u-sfx-filter",
            page_uid="u-sfx-filter",
            content_sha256="d" * 64,
            inputs={
                "bun.assemble": {"bundle": {"schema": "sf-page-bundle/1", "text_elements": []}},
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t_dots", "role": "sfx", "bbox": [0.1, 0.1, 0.2, 0.2], "ocr_raw": "..."},
                        {"text_id": "t_full", "role": "sfx", "bbox": [0.0, 0.0, 1.0, 1.0], "ocr_raw": "また、"},
                        {"text_id": "t_real", "role": "sfx", "bbox": [0.2, 0.2, 0.4, 0.35], "ocr_raw": "BOOM!"},
                    ]
                },
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(stage.validate(res), [])
        tids = [s["text_id"] for s in res.payload["sfx"]]
        self.assertEqual(tids, ["t_real"])
        self.assertIsNone(res.payload["sfx"][0]["gloss"])
        self.assertFalse(res.payload["dictionary_loaded"])

    @pytest.mark.model
    @pytest.mark.stage("txt.sfx")
    async def test_sfx_with_real_manga_ocr_pipeline(self) -> None:
        from PIL import ImageDraw

        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
        from backend.services.semantic.stages.txt_bubble_sfx import TxtSfxStage
        from backend.services.semantic.stages.txt_ocr import TxtOcrStage

        if "manga_ocr_base" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: manga_ocr_base")

        im = Image.new("RGB", (320, 420), (255, 255, 255))
        draw = ImageDraw.Draw(im)
        for y in range(90, 260, 36):
            draw.rectangle((64, y, 124, y + 10), fill=(0, 0, 0))
            draw.rectangle((88, y - 8, 98, y + 26), fill=(0, 0, 0))
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        img_bytes = buf.getvalue()

        ocr_stage = TxtOcrStage()
        ocr_u = ExecutionUnit(
            unit_id="u-sfx-ocr",
            page_uid="p-sfx-ocr",
            image_bytes=img_bytes,
            inputs={"bun.layout": {"text_regions": [{"bbox": [0.15, 0.15, 0.45, 0.75]}]}},
        )
        ocr_res = [r async for r in ocr_stage.run([ocr_u], {})][0]
        assert isinstance(ocr_res, UnitResult)
        assert ocr_res.payload["engines"]["ja"] == "manga_ocr_base"

        texts = list(ocr_res.payload.get("texts") or [])
        if not texts:
            texts = [{"text_id": "t_fb", "bbox": [0.15, 0.15, 0.45, 0.75], "role": "sfx", "normalized": "ドドド"}]

        sfx_stage = TxtSfxStage()
        sfx_u = ExecutionUnit(
            unit_id="u-sfx-real",
            page_uid="p-sfx-ocr",
            image_bytes=img_bytes,
            inputs={"bun.assemble": {"bundle": {"text_elements": []}}, "txt.ocr": {"texts": texts}},
        )
        sfx_res = [r async for r in sfx_stage.run([sfx_u], {})][0]
        assert isinstance(sfx_res, UnitResult)
        self.assertEqual(sfx_stage.validate(sfx_res), [])

    @pytest.mark.stage("txt.sfx")
    async def test_sfx_accepts_valid_sfx_validity_from_txt_ocr(self) -> None:
        from backend.services.semantic.stages.txt_bubble_sfx import TxtSfxStage

        stage = TxtSfxStage()
        u = ExecutionUnit(
            unit_id="u-sfx-valid-sfx",
            page_uid="u-sfx-valid-sfx",
            inputs={
                "bun.assemble": {"bundle": {"schema": "sf-page-bundle/1", "text_elements": []}},
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t_ex",
                            "bbox": [0.1, 0.1, 0.3, 0.2],
                            "role": "speech",
                            "text_validity": "valid_sfx",
                            "ocr_raw": "GAAAH!!",
                            "normalized": "GAAAH!!",
                            "q": {"raw_conf": 0.8},
                        }
                    ]
                },
            },
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(len(res.payload["sfx"]), 1)
        self.assertEqual(res.payload["sfx"][0]["normalized"], "GAAAH!!")
