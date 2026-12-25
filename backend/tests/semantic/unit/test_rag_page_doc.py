"""RED->GREEN unit tests for SF-405 `rag.page_doc` (deterministic composition & contradicts/held exclusion)."""

from __future__ import annotations

import unittest

from backend.services.semantic.stages.base import ExecutionUnit, UnitResult


class TestRagPageDoc(unittest.IsolatedAsyncioTestCase):
    async def test_rag_page_doc_is_deterministic_and_excludes_held_or_contradicted_vlm_claims(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("rag.page_doc")
        self.assertIsNotNone(runner)

        unit_clean = ExecutionUnit(
            unit_id="p-rag-1",
            page_uid="p-rag-1",
            manga_id="m1",
            chapter_id="c1",
            inputs={
                "txt.embed": {"page_text": "Watch out behind you!", "sparse_top": {"watch": 0.9}},
                "ctx.tags": {"top_tags": [{"tag": "katana", "score": 0.95}, {"tag": "corridor", "score": 0.80}]},
                "txt.sfx": {"items": [{"raw": "GOOO", "gloss": "rumble"}]},
                "vlm.page": {
                    "_publish_state": "published",
                    "summary": "Warrior draws a katana in a dark corridor.",
                    "claims": [
                        {
                            "claim_id": "c1",
                            "subject_mark": "C1",
                            "predicate": "holding",
                            "object": "katana",
                            "status": "verified",
                        },
                        {
                            "claim_id": "c2",
                            "subject_mark": "C1",
                            "predicate": "wearing",
                            "object": "fake_crown",
                            "status": "contradicted",
                        },
                    ],
                    "speaker_links": [{"bubble_id": "b1", "speaker_entity_id": "C1", "confidence": 0.9}],
                },
            },
        )

        out1 = None
        async for item in runner.run([unit_clean], {}):
            out1 = item
        out2 = None
        async for item in runner.run([unit_clean], {}):
            out2 = item

        assert isinstance(out1, UnitResult) and isinstance(out2, UnitResult)
        self.assertEqual(out1.payload["doc_hash"], out2.payload["doc_hash"])
        self.assertEqual(out1.payload["doc_text"], out2.payload["doc_text"])
        self.assertIn("katana", out1.payload["doc_text"])
        self.assertIn("Watch out behind you!", out1.payload["doc_text"])
        self.assertNotIn("fake_crown", out1.payload["doc_text"])
        self.assertEqual(len(out1.payload["included_claims"]), 1)
        self.assertEqual(out1.payload["excluded_claim_count"], 1)

        # Held vlm.page MUST exclude ALL vlm summary/claims even if somehow passed in unit.inputs
        unit_held = ExecutionUnit(
            unit_id="p-rag-2",
            page_uid="p-rag-2",
            manga_id="m1",
            chapter_id="c1",
            inputs={
                "txt.embed": {"page_text": "Hello", "sparse_top": {}},
                "ctx.tags": {"top_tags": [{"tag": "standing", "score": 0.9}]},
                "vlm.page": {
                    "_publish_state": "held",
                    "summary": "SECRET HELD SUMMARY MUST NOT LEAK",
                    "claims": [
                        {"claim_id": "c-held", "predicate": "holding", "object": "secret_sword", "status": "verified"}
                    ],
                },
            },
        )
        out_held = None
        async for item in runner.run([unit_held], {}):
            out_held = item
        assert isinstance(out_held, UnitResult)
        self.assertNotIn("SECRET HELD SUMMARY", out_held.payload["doc_text"])
        self.assertNotIn("secret_sword", out_held.payload["doc_text"])
        self.assertEqual(out_held.payload["included_claims"], [])

    async def test_rag_page_doc_reads_real_pipeline_schemas_from_ocr_tags_and_sfx(self) -> None:
        from backend.services.semantic.stages.rag_page_doc import compose_rag_page_document

        doc = compose_rag_page_document(
            {
                "txt.ocr": {"texts": [{"text_id": "t0", "normalized": "Look out!", "ocr_raw": "Look out!"}]},
                "txt.embed": {"utterances": [{"text_id": "t0", "slot": "utterance:0"}]},
                "ctx.tags": {
                    "panels": [
                        {
                            "panel_id": "p0",
                            "general": [
                                {"tag": "monochrome", "p": 0.95},
                                {"tag": "school_uniform", "p": 0.72},
                                {"tag": "tiny_noise", "p": 0.10},
                            ],
                        }
                    ]
                },
                "txt.sfx": {"sfx": [{"text_id": "t1", "text": "BOOM", "normalized": "BOOM", "gloss": None}]},
            }
        )
        self.assertTrue(doc["doc_text"])
        self.assertEqual(doc["sections"]["dialogue"], "Look out!")
        self.assertIn("monochrome", doc["sections"]["tags"])
        self.assertIn("school_uniform", doc["sections"]["tags"])
        self.assertNotIn("tiny_noise", doc["sections"]["tags"])
        self.assertIn("BOOM", doc["sections"]["sfx"])
        self.assertIn("Look out!", doc["doc_text"])
        self.assertIn("BOOM", doc["doc_text"])

    async def test_rag_page_doc_routes_valid_sfx_to_sfx_section_not_dialogue(self) -> None:
        from backend.services.semantic.stages.rag_page_doc import compose_rag_page_document

        doc = compose_rag_page_document(
            {
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "role": "speech",
                            "text_validity": "valid",
                            "normalized": "DON'T YOU MOVE!",
                        },
                        {
                            "text_id": "t1",
                            "role": "sfx",
                            "text_validity": "valid_sfx",
                            "normalized": "HAA... HAA...",
                        },
                        {
                            "text_id": "t2",
                            "role": "speech",
                            "text_validity": "valid_sfx",
                            "normalized": "WAA AAAH!",
                        },
                    ]
                },
                "txt.sfx": {"sfx": [{"text_id": "t1", "normalized": "HAA... HAA...", "gloss": None}]},
            }
        )
        self.assertIn("DON'T YOU MOVE!", doc["sections"]["dialogue"])
        self.assertNotIn("HAA... HAA...", doc["sections"]["dialogue"])
        self.assertNotIn("WAA AAAH!", doc["sections"]["dialogue"])
        self.assertIn("HAA... HAA...", doc["sections"]["sfx"])
        self.assertIn("WAA AAAH!", doc["sections"]["sfx"])
        self.assertEqual(doc["sections"]["sfx"].count("HAA... HAA..."), 1)

    async def test_rag_page_doc_sfx_only_page_does_not_fallback_to_embed_page_text(self) -> None:
        from backend.services.semantic.stages.rag_page_doc import compose_rag_page_document

        doc = compose_rag_page_document(
            {
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t0", "role": "sfx", "text_validity": "valid_sfx", "normalized": "HAA..."},
                        {"text_id": "t1", "role": "sfx", "text_validity": "valid_sfx", "normalized": "WAA AAAH!"},
                    ]
                },
                "txt.embed": {"page_text": "HAA...\nWAA AAAH!"},
            }
        )
        self.assertEqual(doc["sections"]["dialogue"], "")
        self.assertNotIn("[DIALOGUE]", doc["doc_text"])
        self.assertIn("HAA...", doc["sections"]["sfx"])
        self.assertIn("WAA AAAH!", doc["sections"]["sfx"])
