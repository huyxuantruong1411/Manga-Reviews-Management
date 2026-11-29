"""Unit & contract tests for gated `cur.t2_ocr_lexicon` (SF-104)."""

from __future__ import annotations

import unittest

from backend.services.semantic.curation.thresholds import load_effective_thresholds
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult, validate_unit_result
from backend.tests.fixtures.semantic.synthetic_pages import make_page


class Tier2OcrLexiconTests(unittest.IsolatedAsyncioTestCase):
    async def test_spy_proves_mid_chapter_narrative_page_never_calls_ocr(self) -> None:
        from backend.services.semantic.curation.ocr_lexicon import compute_ocr_lexicon

        cfg, _ = load_effective_thresholds()
        _, raw, _ = make_page("story_5panel", seed=42)
        ocr_calls = 0

        def spy_ocr(_img):
            nonlocal ocr_calls
            ocr_calls += 1
            return ["SHOULD NOT RUN"]

        res = await compute_ocr_lexicon(
            raw,
            page_number=10,
            chapter_page_count=20,
            layout={"panel_count": 5, "bubble_count": 5},
            dedup={"cross_chapter_doc_freq": 1},
            zeroshot_margin=0.85,
            low_info_fired=False,
            thresholds=cfg,
            ocr_fn=spy_ocr,
        )
        self.assertEqual(ocr_calls, 0, "Mid-chapter narrative page MUST NOT invoke OCR")
        self.assertFalse(res["ran"])
        self.assertEqual(res["gated_reason"], "not_needed")
        self.assertEqual(res["char_count"], 0)
        self.assertEqual(res["hits"], {"credit": 0.0, "recruit": 0.0, "donate": 0.0, "note": 0.0, "cover_promo": 0.0})

    async def test_edge_credit_tl_note_and_vietnamese_regex_matches(self) -> None:
        from backend.services.semantic.curation.ocr_lexicon import compute_ocr_lexicon, match_scanlation_lexicon

        cfg, _ = load_effective_thresholds()
        _, credit_bytes, _ = make_page("credit_page", seed=42)
        res_credit = await compute_ocr_lexicon(
            credit_bytes,
            page_number=20,
            chapter_page_count=20,
            layout={"panel_count": 0, "bubble_count": 0},
            dedup={"cross_chapter_doc_freq": 4},
            thresholds=cfg,
        )
        self.assertTrue(res_credit["ran"])
        self.assertGreater(res_credit["char_count"], 30)
        self.assertGreater(res_credit["hits"]["credit"], 0.0)
        self.assertGreater(res_credit["hits"]["recruit"], 0.0)
        self.assertGreater(res_credit["hits"]["donate"], 0.0)

        _, note_bytes, _ = make_page("tl_note_page", seed=42)
        res_note = await compute_ocr_lexicon(
            note_bytes,
            page_number=2,
            chapter_page_count=20,
            layout={"panel_count": 0, "bubble_count": 0},
            dedup={"cross_chapter_doc_freq": 1},
            thresholds=cfg,
        )
        self.assertTrue(res_note["ran"])
        self.assertGreater(res_note["hits"]["note"], 0.0)

        vi_text = (
            "Nhóm dịch: Truyện Hay\n"
            "Biên dịch: Minh · Trình bày: Hùng · Kiểm tra: Lan\n"
            "Tuyển thành viên — Tham gia nhóm tại discord.gg/truyenhay\n"
            "Ủng hộ nhóm tại ko-fi.com/truyenhay — Lời dịch giả: Tuần sau nghỉ!"
        )
        vi_hits, vi_terms = match_scanlation_lexicon(vi_text)
        self.assertGreater(vi_hits["credit"], 0.0)
        self.assertGreater(vi_hits["recruit"], 0.0)
        self.assertGreater(vi_hits["donate"], 0.0)
        self.assertGreater(vi_hits["note"], 0.0)
        self.assertGreaterEqual(len(vi_terms), 5)

    async def test_stage_runner_interface_with_gating(self) -> None:
        from backend.services.semantic.stages.base import get_stage_runner

        runner = get_stage_runner("cur.t2_ocr_lexicon")
        self.assertIsNotNone(runner)
        _, raw, _ = make_page("story_5panel", seed=9)
        unit = ExecutionUnit(
            unit_id="u-ocr-mid",
            page_uid="p-mid",
            image_bytes=raw,
            inputs={
                "page_number": 9,
                "chapter_page_count": 20,
                "layout": {"panel_count": 5, "bubble_count": 4},
                "dedup": {"cross_chapter_doc_freq": 1},
            },
        )
        outs = [item async for item in runner.run([unit], {})]
        self.assertEqual(len(outs), 1)
        res = outs[0]
        self.assertIsInstance(res, UnitResult)
        self.assertFalse(res.payload["ran"])
        self.assertEqual(validate_unit_result(res), [])
        self.assertEqual(runner.validate(res), [])
