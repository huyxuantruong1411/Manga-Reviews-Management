"""Integration & matrix tests for `cur.t3_fusion`, `CurationService`, overrides & auto-curate hook (SF-105)."""

from __future__ import annotations

import hashlib
import unittest
from unittest.mock import AsyncMock, patch

from backend.services.semantic.curation.thresholds import load_effective_thresholds
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_library, make_page


class FusionAndCurationServiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_fusion_rule_matrix_positive_negative_and_splash_protection(self) -> None:
        from backend.services.semantic.curation.fusion import fuse_curation_signals
        from backend.services.semantic.curation.ocr_lexicon import compute_ocr_lexicon
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats
        from backend.services.semantic.curation.tier2_layout import compute_tier2_layout

        cfg, _ = load_effective_thresholds()

        # Test all canonical page kinds through real cur.t1_stats -> cur.t2_layout -> cur.t2_ocr_lexicon -> cur.t3_fusion
        cases = [
            ("blank_white", 5, 20, {}, "EXCLUDED_BLANK"),
            ("blank_black", 5, 20, {}, "EXCLUDED_BLANK"),
            ("near_blank_noise", 5, 20, {}, "REVIEW"),
            ("tiny_page", 5, 20, {}, "EXCLUDED_TOO_SMALL"),
            ("long_strip", 5, 20, {}, "EXCLUDED_UNSUPPORTED_FORMAT"),
            ("banner", 5, 20, {}, "EXCLUDED_UNSUPPORTED_FORMAT"),
            ("corrupt_bytes", 5, 20, {}, "EXCLUDED_CORRUPT"),
            ("story_5panel", 10, 20, {}, "ELIGIBLE"),
            ("story_splash", 10, 20, {}, "ELIGIBLE"),
            ("spread", 8, 20, {}, "ELIGIBLE"),
            (
                "credit_page",
                20,
                20,
                {"is_credit_candidate": True, "cross_chapter_doc_freq": 5, "edge_position_ratio": 1.0},
                "EXCLUDED_JUNK_CREDIT",
            ),
            ("tl_note_page", 2, 20, {}, "EXCLUDED_JUNK_TL_NOTE"),
            ("cover_like", 1, 20, {}, "EXCLUDED_NON_NARRATIVE_COVER"),
            ("fanart_like", 20, 20, {}, "EXCLUDED_FANART_MEME"),
        ]

        for kind, page_num, total_pages, dedup_info, expected in cases:
            _, raw, _ = make_page(kind, seed=42)
            t1 = compute_tier1_stats(raw, thresholds=cfg)
            if t1["integrity"]["ok"]:
                t2_layout = await compute_tier2_layout(raw, page_number=page_num)
                r_low = any(r["rule"] == "R_LOW_INFO" and r["fired"] for r in t1["rule_hits"])
                t2_ocr = await compute_ocr_lexicon(
                    raw,
                    page_number=page_num,
                    chapter_page_count=total_pages,
                    layout=t2_layout,
                    dedup=dedup_info,
                    low_info_fired=r_low,
                    thresholds=cfg,
                )
            else:
                t2_layout = {}
                t2_ocr = {}

            fused = fuse_curation_signals(
                page_uid=f"p-{kind}",
                page_number=page_num,
                chapter_page_count=total_pages,
                tier1=t1,
                dedup=dedup_info,
                layout=t2_layout,
                ocr_lexicon=t2_ocr,
                zeroshot=None,
                thresholds=cfg,
            )
            self.assertEqual(
                fused["status"],
                expected,
                f"Kind={kind} got {fused['status']} (score={fused['fusion']['score']}, reasons={fused['reasons']})",
            )
            self.assertTrue(len(fused["reasons"]) >= 1)
            if kind == "story_splash":
                self.assertIn("SPLASH_PAGE", fused["flags"])
            if t1["integrity"]["ok"]:
                self.assertIn("zeroshot", fused["fusion"]["signals_missing"])

    async def test_service_scan_override_corrupt_block_sha_invalidation_and_what_if(self) -> None:
        from backend.services.semantic.curation.service import CurationConflictError, CurationService

        lib = make_library(n_manga=1, chapters=4, pages=6, seed=42)
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        await db.mangas.insert_many(lib["mangas"])
        await db.chapters.insert_many(lib["chapters"])
        for p in lib["pages"]:
            minio.put_object_bytes(p["object_key"], p["bytes"], "image/png")

        # Inject one corrupt page inside chapter 1 page 3
        _, corrupt_raw, _ = make_page("corrupt_bytes")
        ch1 = await db.chapters.find_one({"_id": "c-syn-1-1"})
        corrupt_uid = ch1["pages"][2]["page_uid"]
        minio.put_object_bytes(ch1["pages"][2]["object_key"], corrupt_raw, "image/jpeg")

        svc = CurationService(db=db, minio_svc=minio)
        res = await svc.scan_scope({"manga_ids": ["m-syn-1"]})
        self.assertEqual(res["processed"], 24)

        corrupt_doc = await db.sf_page_curation.find_one({"page_uid": corrupt_uid})
        self.assertEqual(corrupt_doc["status"], "EXCLUDED_CORRUPT")

        # force_include on EXCLUDED_CORRUPT must raise conflict (409)
        with self.assertRaises(CurationConflictError):
            await svc.apply_override(corrupt_uid, mode="force_include", note="try bypass")

        # Repeated credit at end of chapter 1 should be EXCLUDED_JUNK_CREDIT, and overrideable
        credit_uid = ch1["pages"][-1]["page_uid"]
        credit_doc = await db.sf_page_curation.find_one({"page_uid": credit_uid})
        self.assertEqual(credit_doc["status"], "EXCLUDED_JUNK_CREDIT")

        overridden = await svc.apply_override(credit_uid, mode="force_include", note="actually story")
        self.assertEqual(overridden["effective_status"], "ELIGIBLE")
        self.assertTrue(overridden["effective_eligible"])
        self.assertEqual(overridden["eligibility_source"], "override")

        # Verify label written to sf_labels
        lbl = await db.sf_labels.find_one({"page_uid": credit_uid, "label_type": "eligibility"})
        self.assertIsNotNone(lbl)
        self.assertEqual(lbl["value"]["label"], "keep")

        # Re-scanning with identical bytes preserves override AND skips unchanged pages
        res2 = await svc.scan_scope({"manga_ids": ["m-syn-1"]})
        self.assertEqual(res2["skipped_unchanged"], 24)
        kept = await db.sf_page_curation.find_one({"page_uid": credit_uid})
        self.assertEqual(kept["effective_status"], "ELIGIBLE")

        # Changing the underlying image bytes (content_sha256) invalidates the override!
        _, new_credit_raw, _ = make_page("credit_page", seed=999)
        self.assertNotEqual(hashlib.sha256(new_credit_raw).hexdigest(), kept["content_sha256"])
        minio.put_object_bytes(ch1["pages"][-1]["object_key"], new_credit_raw, "image/png")

        await svc.scan_scope({"page_uids": [credit_uid]}, force=True)
        invalidated = await db.sf_page_curation.find_one({"page_uid": credit_uid})
        self.assertIsNone((invalidated.get("override") or {}).get("mode"))
        self.assertEqual(invalidated["eligibility_source"], "computed")

        # Summary hides raw object_key in list_pages & returns presigned thumb_url
        listed = await svc.list_pages(manga_id="m-syn-1", limit=5)
        self.assertEqual(len(listed["items"]), 5)
        self.assertTrue(listed["items"][0]["thumb_url"].startswith("http"))
        self.assertNotIn("object_key", listed["items"][0])

    async def test_auto_curate_on_import_hook_respects_flag(self) -> None:
        from backend.services.chapter_service import ChapterService

        svc = ChapterService()
        with (
            patch("backend.services.chapter_service.settings") as mock_settings,
            patch("backend.services.chapter_service.enqueue_auto_curation", new=AsyncMock()) as mock_enq,
        ):
            mock_settings.semantic_enabled = False
            mock_settings.semantic_auto_curate_on_import = False
            await svc._maybe_trigger_auto_curation("ch-1")
            self.assertEqual(mock_enq.await_count, 0)

            mock_settings.semantic_enabled = True
            mock_settings.semantic_auto_curate_on_import = False
            await svc._maybe_trigger_auto_curation("ch-1")
            self.assertEqual(mock_enq.await_count, 0)

            mock_settings.semantic_auto_curate_on_import = True
            await svc._maybe_trigger_auto_curation("ch-1")
            mock_enq.assert_awaited_once_with("ch-1")
