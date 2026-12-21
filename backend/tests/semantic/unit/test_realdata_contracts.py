"""RD-02 / RD-03 — Real-data contract tests derived from real export shapes (`semantic-audit-v3`)."""

from __future__ import annotations

import unittest
from pathlib import Path

import yaml

# ---- payload mẫu đúng hình dạng thật (rút gọn, không chứa nội dung bản quyền) ------------------------
REAL_TXT_OCR = {
    "texts": [
        {
            "text_id": "t0",
            "lang": "en",
            "script": "latin",
            "role": "speech",
            "ocr_raw": "WE HAVE TO GO NOW",
            "normalized": "WE HAVE TO GO NOW",
            "text_validity": "valid",
        },
        {
            "text_id": "t1",
            "lang": "en",
            "script": "latin",
            "role": "speech",
            "ocr_raw": "I KNOW",
            "normalized": "I KNOW",
            "text_validity": "valid",
        },
    ],
    "engines": {"latin_vi": "rapidocr_ppocr", "ja": "manga_ocr_base"},
}
REAL_TXT_EMBED = {  # KHÔNG có page_text / text
    "utterances": [{"text_id": "t0", "slot": "utt:0", "sparse_top64": {"12": 0.4}}],
    "page": {"slot": "page", "sparse_top64": {"12": 0.4}, "dim": 1024},
    "model": {"model_key": "bge_m3"},
}
REAL_CTX_TAGS = {  # KHÔNG có top_tags / tags
    "panels": [
        {
            "panel_id": "p0",
            "general": [{"tag": "monochrome", "p": 0.97}, {"tag": "greyscale", "p": 0.95}],
            "scene": {"indoor_outdoor": "indoor", "time_of_day": "day"},
            "rating": "general",
        }
    ],
    "characters": [],
    "tag_vocab_version": "v3",
}
REAL_TXT_SFX = {
    "sfx": [{"text_id": "s0", "text": "ドン", "normalized": "ドン", "intensity": 0.8}],
    "dictionary_loaded": False,
}


class RagPageDocConsumesRealUpstreamTests(unittest.TestCase):
    def _compose(self):
        from backend.services.semantic.stages.rag_page_doc import compose_rag_page_document

        return compose_rag_page_document(
            {
                "txt.ocr": REAL_TXT_OCR,
                "txt.embed": REAL_TXT_EMBED,
                "ctx.tags": REAL_CTX_TAGS,
                "txt.sfx": REAL_TXT_SFX,
            }
        )

    def test_dialogue_comes_from_ocr_texts_in_reading_order(self) -> None:
        out = self._compose()
        self.assertIn(
            "WE HAVE TO GO NOW",
            out["doc_text"],
            "doc_text rỗng dù có OCR (đọc khóa mồ côi txt.embed.page_text)",
        )
        self.assertLess(out["doc_text"].index("WE HAVE TO GO NOW"), out["doc_text"].index("I KNOW"))

    def test_scene_tags_are_included(self) -> None:
        out = self._compose()
        self.assertIn(
            "monochrome",
            out["doc_text"],
            "thẻ cảnh không vào tài liệu (đọc ctx.tags.top_tags/tags không tồn tại)",
        )

    def test_sfx_are_included(self) -> None:
        out = self._compose()
        self.assertIn("ドン", out["doc_text"], "SFX không vào tài liệu (đọc txt.sfx.items; producer ghi 'sfx')")

    def test_registry_declares_txt_ocr_as_input_of_rag_page_doc(self) -> None:
        """Stage đọc txt.ocr thì registry phải khai báo phụ thuộc (requires/uses) để planner cấp dữ liệu."""
        reg = yaml.safe_load(
            (
                Path(__file__).resolve().parents[3] / "services" / "semantic" / "schemas" / "stage_registry.seed.yaml"
            ).read_text(encoding="utf-8")
        )["stages"]
        s = next(x for x in reg if x["key"] == "rag.page_doc")
        self.assertIn("txt.ocr", list(s["requires"]))
        self.assertIn("bun.order", list(s["uses"]))
        self.assertIn("bun.links", list(s["uses"]))

    def test_rag_page_doc_orders_by_bun_links_includes_speaker_scene_and_skips_low_plausibility(self) -> None:
        from backend.services.semantic.registry.stage_registry import load_stage_registry
        from backend.services.semantic.stages.rag_page_doc import compose_rag_page_document

        # Planner / dependency closure check: requesting rag.page_doc pulls txt.ocr automatically
        reg = load_stage_registry()
        topo = reg.topological_sort(["rag.page_doc"], include_uses=False)
        self.assertIn("txt.ocr", topo)
        self.assertLess(topo.index("txt.ocr"), topo.index("rag.page_doc"))

        out = compose_rag_page_document(
            {
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "normalized": "SECOND LINE",
                            "ocr_raw": "SECOND LINE",
                            "text_validity": "valid",
                        },
                        {
                            "text_id": "t1",
                            "normalized": "FIRST LINE",
                            "ocr_raw": "FIRST LINE",
                            "text_validity": "valid",
                        },
                        {
                            "text_id": "t2",
                            "normalized": "GARBAGEZXQWK",
                            "ocr_raw": "GARBAGEZXQWK",
                            "text_validity": "low_plausibility",
                        },
                    ]
                },
                "bun.links": {
                    "text_elements": [
                        {"text_id": "t1", "global_reading_order": 0},
                        {"text_id": "t0", "global_reading_order": 1},
                    ],
                    "graph_edges": {
                        "text_to_speaker": [
                            {"text_id": "t1", "speaker_id": "face_0", "ambiguous": False},
                            {"text_id": "t0", "speaker_id": "face_1", "ambiguous": True},
                        ]
                    },
                },
                "ctx.tags": REAL_CTX_TAGS,
                "txt.sfx": REAL_TXT_SFX,
            }
        )
        doc_text = out["doc_text"]
        self.assertIn("[face_0] FIRST LINE", doc_text)
        self.assertIn("SECOND LINE", doc_text)
        self.assertNotIn("[face_1]", doc_text)
        self.assertNotIn("GARBAGEZXQWK", doc_text)
        self.assertLess(doc_text.index("FIRST LINE"), doc_text.index("SECOND LINE"))
        self.assertIn("indoor", doc_text)
        self.assertIn("day", doc_text)


class OcrLanguageRoutingTests(unittest.TestCase):
    def test_one_stray_kana_in_latin_gibberish_is_not_japanese(self) -> None:
        from backend.services.semantic.stages.txt_ocr import detect_text_lang_and_script

        lang, script = detect_text_lang_and_script("ayENTAFANSNOFTPOSCOSOROは、DSOORUTTSFORHESKEOFOHEONDOURYOUNE")
        self.assertEqual((lang, script), ("en", "latin"), "1 ký tự kana không được biến cả chuỗi Latin thành 'ja'")

    def test_real_japanese_is_japanese(self) -> None:
        from backend.services.semantic.stages.txt_ocr import detect_text_lang_and_script

        self.assertEqual(detect_text_lang_and_script("そんなことなんだよな…!?")[0], "ja")


if __name__ == "__main__":
    unittest.main()
