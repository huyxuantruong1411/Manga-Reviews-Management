"""Unit & CER oracle tests for `txt.ocr` (`07B §2`, SF-204)."""

from __future__ import annotations

import io
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def _cer(pred: str, ref: str) -> float:
    if not ref:
        return 0.0 if not pred else 1.0
    return _levenshtein(pred, ref) / len(ref)


def _render_clean_speech_page(lines: list[str]) -> bytes:
    img = Image.new("RGB", (800, 600), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    # Draw panel frame + speech balloon outline
    draw.rectangle([40, 40, 760, 560], outline=(0, 0, 0), width=4)
    draw.rounded_rectangle([100, 140, 700, 380], radius=32, fill=(255, 255, 255), outline=(0, 0, 0), width=3)
    font = ImageFont.load_default(size=30)
    for i, line in enumerate(lines):
        draw.text((140, 195 + i * 60), line, fill=(0, 0, 0), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.stage("txt.ocr")
class TxtOcrStageTests(unittest.IsolatedAsyncioTestCase):
    async def test_txt_ocr_clean_cer_and_vietnamese_diacritics_preservation(self) -> None:
        from backend.services.semantic.stages.txt_ocr import TxtOcrStage, normalize_ocr_text

        # Vietnamese diacritics normalization check (NFKC preserves all tones & hooked vowels)
        vi_sample = "Đừng sợ bóng tối — hãy tiến lên phía trước!"
        self.assertEqual(normalize_ocr_text(vi_sample), vi_sample)

        speech_lines = ["Never give up on your", "dreams, keep moving!"]
        ref_en = " ".join(speech_lines)
        png_bytes = _render_clean_speech_page(speech_lines)
        stage = TxtOcrStage()
        unit = ExecutionUnit(
            unit_id="u-ocr-1",
            page_uid="u-ocr-1",
            content_sha256="1" * 64,
            image_bytes=png_bytes,
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.05, 0.067, 0.95, 0.933]}],
                    "balloons": [{"balloon_id": "b0", "bbox": [0.125, 0.233, 0.875, 0.633]}],
                    "text_regions": [],
                },
                "bun.order": {
                    "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.05, 0.067, 0.95, 0.933]}],
                    "balloons": [{"balloon_id": "b0", "intra_order": 0, "bbox": [0.125, 0.233, 0.875, 0.633]}],
                },
            },
        )
        with tempfile.TemporaryDirectory() as tmp_dir:
            sem_empty = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_models_dir=tmp_dir)
            )
            res = [r async for r in stage.run([unit], {"sem_settings": sem_empty})][0]
        texts = res.payload["texts"]
        self.assertGreaterEqual(len(texts), 1)
        joined = " ".join(t["normalized"] for t in texts)
        self.assertLessEqual(_cer(joined, ref_en), 0.05)
        self.assertEqual(texts[0]["n_best"][0]["text"], texts[0]["ocr_raw"])
        self.assertFalse(res.payload["n_best_supported"])
        self.assertEqual(stage.validate(res), [])

    async def test_txt_ocr_rejects_pure_noise_and_reuses_v3_without_duplicate_ocr(self) -> None:
        from backend.services.semantic.stages.txt_ocr import TxtOcrStage
        from backend.services.vision.ocr.ppocr import ppocr_engine

        # 1. Pure uniform noise image -> rejected_noise, zero hallucinated texts!
        rng = np.random.default_rng(99)
        noise_arr = rng.integers(0, 256, size=(400, 400, 3), dtype=np.uint8)
        buf = io.BytesIO()
        Image.fromarray(noise_arr).save(buf, format="PNG")
        noise_bytes = buf.getvalue()

        stage = TxtOcrStage()
        u_noise = ExecutionUnit(
            unit_id="u-noise",
            page_uid="u-noise",
            content_sha256="2" * 64,
            image_bytes=noise_bytes,
            inputs={
                "bun.layout": {
                    "panels": [],
                    "balloons": [],
                    "text_regions": [{"text_id": "t0", "bbox": [0.1, 0.1, 0.9, 0.9]}],
                },
                "bun.order": {"panels": [], "balloons": []},
            },
        )
        with tempfile.TemporaryDirectory() as tmp_dir:
            sem_empty = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_models_dir=tmp_dir)
            )
            res_noise = [r async for r in stage.run([u_noise], {"sem_settings": sem_empty})][0]
        self.assertEqual(res_noise.payload["texts"], [])
        self.assertGreaterEqual(res_noise.payload["rejected_noise_count"], 1)

        # 2. V3 reuse: matching 64-hex SHA256 in `vision_page_analyses` -> 0 calls to ppocr_engine.recognize!
        db = InMemoryAsyncDB()
        sha_v3 = "a" * 64
        await db.vision_page_analyses.insert_one(
            {
                "page_hash": sha_v3,
                "analysis_version": 3,
                "texts": [
                    {
                        "id": "v3-t0",
                        "bbox": [0.2, 0.2, 0.6, 0.3],
                        "ocr_raw": "Xin chào các bạn!",
                        "ocr_normalized": "Xin chào các bạn!",
                        "confidence": 0.96,
                        "role": "speech",
                        "lang": "vi",
                    }
                ],
            }
        )
        u_v3 = ExecutionUnit(
            unit_id="u-v3",
            page_uid="u-v3",
            content_sha256=sha_v3,
            image_bytes=noise_bytes,
            inputs={"bun.layout": {"panels": [], "balloons": []}, "bun.order": {"panels": [], "balloons": []}},
        )
        with patch.object(ppocr_engine, "recognize") as spy_rec:
            res_v3 = [r async for r in stage.run([u_v3], {"db": db})][0]
            self.assertEqual(spy_rec.call_count, 0)

        self.assertTrue(res_v3.payload["reused_v3"])
        self.assertEqual(len(res_v3.payload["texts"]), 1)
        self.assertEqual(res_v3.payload["texts"][0]["normalized"], "Xin chào các bạn!")
