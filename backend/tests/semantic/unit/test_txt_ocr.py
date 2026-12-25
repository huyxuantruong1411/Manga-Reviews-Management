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
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult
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
        assert isinstance(res, UnitResult)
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
        assert isinstance(res_noise, UnitResult)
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

        assert isinstance(res_v3, UnitResult)
        self.assertTrue(res_v3.payload["reused_v3"])
        self.assertEqual(len(res_v3.payload["texts"]), 1)
        self.assertEqual(res_v3.payload["texts"][0]["normalized"], "Xin chào các bạn!")

    async def test_txt_ocr_routes_english_chapter_to_rapidocr_even_when_manga_ocr_is_ready(self) -> None:
        from backend.services.semantic.stages.txt_ocr import TxtOcrStage

        ja_calls = 0

        class _SpyJaOcrRunner:
            def readiness_sync(self, sem: SemanticSettings):
                from backend.services.semantic.stages.base import Readiness

                return Readiness(status="ready", mode="model")

            async def run(self, units: list[ExecutionUnit], ctx):
                nonlocal ja_calls
                ja_calls += 1
                from backend.services.semantic.stages.base import UnitResult

                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={"regions": [{"bbox": [0.1, 0.2, 0.9, 0.6], "text": "これはテストです", "conf": 0.9}]},
                    )

        speech_lines = ["WHAT ARE YOU RECORDING,", "MR. PACIFIST?"]
        ref_en = " ".join(speech_lines)
        png_bytes = _render_clean_speech_page(speech_lines)
        stage = TxtOcrStage(ja_runner=_SpyJaOcrRunner())
        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        u_en = ExecutionUnit(
            unit_id="u-ocr-en",
            page_uid="u-ocr-en",
            content_sha256="3" * 64,
            image_bytes=png_bytes,
            context={"chapter_language": "en"},
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.05, 0.067, 0.95, 0.933]}],
                    "balloons": [{"balloon_id": "b0", "bbox": [0.125, 0.233, 0.875, 0.633]}],
                    "text_regions": [{"text_id": "t0", "bbox": [0.125, 0.233, 0.875, 0.633]}],
                },
                "bun.order": {
                    "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.05, 0.067, 0.95, 0.933]}],
                    "balloons": [{"balloon_id": "b0", "intra_order": 0, "bbox": [0.125, 0.233, 0.875, 0.633]}],
                },
            },
        )
        res_en = [
            r
            async for r in stage.run(
                [u_en],
                {
                    "sem_settings": sem,
                    "model_records": {"manga_ocr_base": {"model_key": "manga_ocr_base", "status": "verified"}},
                },
            )
        ][0]
        assert isinstance(res_en, UnitResult)
        self.assertEqual(ja_calls, 0)
        self.assertEqual(res_en.payload["routed_language"], "en")
        texts_en = res_en.payload["texts"]
        self.assertGreaterEqual(len(texts_en), 1)
        joined_en = " ".join(t["normalized"] for t in texts_en)
        self.assertLessEqual(_cer(joined_en.upper(), ref_en.upper()), 0.15)
        self.assertTrue(all(t.get("engine") == "rapidocr_ppocr" for t in texts_en))

        # Explicit Japanese chapter must still invoke MangaOCR runner
        u_ja = ExecutionUnit(
            unit_id="u-ocr-ja",
            page_uid="u-ocr-ja",
            content_sha256="4" * 64,
            image_bytes=png_bytes,
            context={"chapter_language": "ja"},
            inputs=u_en.inputs,
        )
        res_ja = [
            r
            async for r in stage.run(
                [u_ja],
                {
                    "sem_settings": sem,
                    "model_records": {"manga_ocr_base": {"model_key": "manga_ocr_base", "status": "verified"}},
                },
            )
        ][0]
        assert isinstance(res_ja, UnitResult)
        self.assertEqual(ja_calls, 1)
        self.assertEqual(res_ja.payload["routed_language"], "ja")
        self.assertEqual(res_ja.payload["texts"][0]["engine"], "manga_ocr_base")

    async def test_word_splitting_plausibility_monotonicity_and_low_plausibility_gating(self) -> None:
        from backend.services.semantic.stages.txt_ocr import (
            compute_ocr_plausibility,
            evaluate_text_validity,
            split_glued_latin_text,
        )

        # RD-04: glued garbage gets split AND flagged low_plausibility
        garbage_raw = "WEROUSTWEBEACTEDDSTRACINGWITHTHIONEOFPHOURS"
        garbage_split = split_glued_latin_text(garbage_raw)
        self.assertIn(" ", garbage_split)
        p_garb, val_garb = evaluate_text_validity(garbage_split, ocr_raw=garbage_raw, lang="en", script="latin")
        self.assertLess(p_garb, 0.45)
        self.assertEqual(val_garb, "low_plausibility")

        # Real glued English dialogue splits cleanly and stays valid
        glued_real = "WHY WOULDI LETSUCH ADECISIVE MOMENT SLIPAWAY?"
        split_real = split_glued_latin_text(glued_real)
        self.assertIn("WOULD I", split_real)
        self.assertIn("SLIP AWAY", split_real)
        p_real, val_real = evaluate_text_validity(split_real, ocr_raw=glued_real, lang="en", script="latin")
        self.assertGreaterEqual(p_real, 0.70)
        self.assertEqual(val_real, "valid")

        # Monotonicity: clean > mildly corrupted > severely corrupted
        p_clean = compute_ocr_plausibility("WE HAVE TO LEAVE THIS PLACE RIGHT NOW", lang="en", script="latin")
        p_mild = compute_ocr_plausibility("WE HVAE TO LAVE THSI PLCE RGHT NOW", lang="en", script="latin")
        p_bad = compute_ocr_plausibility("XZQWKJ PLMNRT BVCXZK JHGFFD", lang="en", script="latin")
        self.assertGreater(p_clean, p_mild)
        self.assertGreater(p_mild, p_bad)

    async def test_per_region_routing_keeps_vertical_latin_on_rapidocr_and_never_duplicates(self) -> None:
        from backend.services.semantic.stages.txt_ocr import TxtOcrStage

        ja_routed_regions: list[dict] = []

        class _SpyPerRegionJaRunner:
            def readiness_sync(self, sem: SemanticSettings):
                from backend.services.semantic.stages.base import Readiness

                return Readiness(status="ready", mode="model")

            async def run(self, units: list[ExecutionUnit], ctx):
                from backend.services.semantic.stages.base import UnitResult

                for u in units:
                    regs = (u.inputs or {}).get("regions") or []
                    ja_routed_regions.extend(regs)
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={
                            "regions": [
                                {
                                    "text_id": r.get("text_id"),
                                    "bbox": r["bbox"],
                                    "text": "そんなことなんだよな",
                                    "conf": 0.91,
                                }
                                for r in regs
                            ]
                        },
                    )

        # Render vertical English bubble (tall bbox h > w) so RapidOCR reads clean English
        img = Image.new("RGB", (600, 800), (255, 255, 255))
        draw = ImageDraw.Draw(img)
        font = ImageFont.load_default(size=28)
        for i, word in enumerate(["WE", "MUST", "GO", "NOW", "FAST"]):
            draw.text((120, 120 + i * 50), word, fill=(0, 0, 0), font=font)
        buf = io.BytesIO()
        img.save(buf, format="PNG")

        stage = TxtOcrStage(ja_runner=_SpyPerRegionJaRunner())
        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        u = ExecutionUnit(
            unit_id="u-vert-en",
            page_uid="u-vert-en",
            image_bytes=buf.getvalue(),
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                    "balloons": [],
                    # Vertical aspect ratio (w=0.28, h=0.50 -> h/w = 1.78) containing English text!
                    "text_regions": [{"text_id": "tr0", "bbox": [0.15, 0.12, 0.43, 0.62]}],
                },
                "bun.order": {"panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}], "balloons": []},
            },
        )
        res = [
            r
            async for r in stage.run(
                [u],
                {
                    "sem_settings": sem,
                    "model_records": {"manga_ocr_base": {"model_key": "manga_ocr_base", "status": "verified"}},
                },
            )
        ][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(len(ja_routed_regions), 0, "Confident vertical Latin region must NOT be routed to manga-ocr")
        self.assertEqual(len(res.payload["texts"]), 1, "Strict 1 region -> 1 text output invariant")
        self.assertEqual(res.payload["texts"][0]["engine"], "rapidocr_ppocr")
        self.assertEqual(res.payload["texts"][0]["lang"], "en")

    async def test_nx01_contraction_splitting_comic_font_rules_and_vi_protection(self) -> None:
        from backend.services.semantic.stages.txt_ocr import (
            apply_comic_font_rules,
            get_comic_ocr_config_hash,
            postprocess_latin_ocr,
        )

        self.assertEqual(len(get_comic_ocr_config_hash()), 16)

        # Contraction + glued uppercase splitting
        cases = {
            "DON'TYOU": "DON'T YOU",
            "IT'SFOR": "IT'S FOR",
            "YOU'REREALLY": "YOU'RE REALLY",
            "HE'SGONE": "HE'S GONE",
            "CAN'TBELIEVE": "CAN'T BELIEVE",
            "THEPATHETIC": "THE PATHETIC",
            "FLAILAROUND": "FLAIL AROUND",
            "DON'TJUSTSTANDTHERE": "DON'T JUST STAND THERE",
            "T'MNOT": "I'M NOT",
            "T'LLGO": "I'LL GO",
        }
        for raw, expected in cases.items():
            out, steps = postprocess_latin_ocr(raw, lang="en")
            self.assertEqual(out, expected, f"{raw!r} -> {out!r} (expected {expected!r}, steps={steps})")
            self.assertTrue(len(steps) >= 1)

        # Valid words & contractions must NOT be broken
        for unchanged in (
            "EVERYTHING",
            "SOMETHING",
            "UNDERSTAND",
            "MUSHROOM",
            "BAMBOO",
            "BEAUTIFUL",
            "WHAT'S",
            "DON'T",
            "CAN'T",
            "THEY'RE",
        ):
            out, _ = postprocess_latin_ocr(unchanged, lang="en")
            self.assertEqual(out, unchanged, f"Valid word broken: {unchanged!r} -> {out!r}")

        # Comic-font I->T & contextual 0/1 rules without harming numbers
        rules_cases = {
            "T'M SURE": "I'M SURE",
            "T'LL GO": "I'LL GO",
            "T'D KNOW": "I'D KNOW",
            "T'VE SEEN": "I'VE SEEN",
            "T'MA FOOL": "I'M A FOOL",
            "ICAN'T": "I CAN'T",
            "IDON'T": "I DON'T",
            "ST0P TH1S": "STOP THIS",
        }
        for raw, expected in rules_cases.items():
            out, steps = apply_comic_font_rules(raw, lang="en")
            self.assertEqual(out, expected, f"{raw!r} -> {out!r} (expected {expected!r}, steps={steps})")

        for num_tok in ("100%", "2026", "CH.1", "1ST", "3RD", "001", "2000 YEN"):
            out, _ = apply_comic_font_rules(num_tok, lang="en")
            self.assertEqual(out, num_tok, f"Numeric token corrupted: {num_tok!r} -> {out!r}")

        # Vietnamese text NEVER touched by English splitter or confusion rules
        for vi_txt in ("KHÔNG THỂ NÀO", "ĐỪNG ĐỂ", "NGƯỜI ĐÓ", "KHONG PHAI"):
            out, steps = postprocess_latin_ocr(vi_txt, lang="vi")
            self.assertEqual(out, vi_txt)
            self.assertEqual(steps, [])

    async def test_nx01_balloon_grouped_ordering_and_orientation_retry(self) -> None:
        from backend.services.semantic.stages.txt_ocr import (
            _order_ocr_lines_within_region,
            _retry_low_plausibility_orientation_sync,
        )

        # Two overlapping vertical bands for LTR vs vertical RTL JA
        ja_spans = [
            ([0.10, 0.10, 0.30, 0.80], "二列目", 0.9),
            ([0.60, 0.10, 0.80, 0.80], "一列目", 0.9),
        ]
        ordered_ja = _order_ocr_lines_within_region(ja_spans, lang="ja", region_bbox=[0.0, 0.0, 0.3, 0.8])
        self.assertEqual([s[1] for s in ordered_ja], ["一列目", "二列目"])

        ltr_spans = [
            ([0.50, 0.60, 0.90, 0.75], "SECOND LINE", 0.9),
            ([0.10, 0.10, 0.80, 0.25], "FIRST LINE", 0.9),
        ]
        ordered_ltr = _order_ocr_lines_within_region(ltr_spans, lang="en", region_bbox=[0.0, 0.0, 0.6, 0.3])
        self.assertEqual([s[1] for s in ordered_ltr], ["FIRST LINE", "SECOND LINE"])

        # Orientation / flip retry only triggers when initial 0-deg is low_plausibility
        def _fake_recognize(img_arr: np.ndarray, mode: str) -> tuple[str, float]:
            if mode == "flip_h":
                return "MISSION COMPLETE", 0.92
            return "'NOISSIW", 0.40

        dummy_crop = np.full((60, 140, 3), 255, dtype=np.uint8)
        best_text, best_conf, rot = _retry_low_plausibility_orientation_sync(
            dummy_crop,
            orig_text="'NOISSIW",
            orig_plaus=0.10,
            lang="en",
            recognize_fn=_fake_recognize,
        )
        self.assertEqual(best_text, "MISSION COMPLETE")
        self.assertEqual(rot, "flip_h")
        self.assertAlmostEqual(best_conf, 0.92, places=2)

    async def test_nx02_expressive_exclamations_classified_as_valid_sfx(self) -> None:
        from backend.services.semantic.stages.txt_ocr import (
            _build_text_record,
            evaluate_text_validity,
            is_expressive_exclamation_or_sfx,
        )

        for sfx in (
            "HAA... HAA...",
            "WAA AAAH!",
            "GAAAH!!",
            "UGHHH...",
            "AARGH!",
            "KYYAAA!",
            "NOOOO!!",
            "BAM!",
            "CRASH!!",
            "WHOOSH",
            "THUMP",
            "SPLAT",
        ):
            self.assertTrue(is_expressive_exclamation_or_sfx(sfx, lang="en"), f"Missed SFX: {sfx!r}")
            plaus, val = evaluate_text_validity(sfx, ocr_raw=sfx, lang="en", script="latin")
            self.assertEqual(val, "valid_sfx", f"{sfx!r} got {val} (plaus={plaus})")
            rec = _build_text_record(
                text_id="t0",
                bbox=[0.1, 0.1, 0.3, 0.2],
                raw_str=sfx,
                conf=0.85,
                engine="rapidocr_ppocr",
                panels=[],
                balloons=[],
            )
            self.assertEqual(rec["role"], "sfx")
            self.assertEqual(rec["text_validity"], "valid_sfx")
            self.assertIn("rotation_applied", rec)
            self.assertIn("normalization_steps", rec)

        # True consonant-soup gibberish must remain low_plausibility
        for bad in ("XZQJKW PQLM", "QWRTYPLMNBV"):
            self.assertFalse(is_expressive_exclamation_or_sfx(bad, lang="en"))
            _, val = evaluate_text_validity(bad, ocr_raw=bad, lang="en", script="latin")
            self.assertEqual(val, "low_plausibility")
