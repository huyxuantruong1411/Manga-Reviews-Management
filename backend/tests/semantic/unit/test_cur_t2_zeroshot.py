"""Unit, contract & optional @model tests for `cur.t2_zeroshot` (`04 §5.2`, SF-301)."""

from __future__ import annotations

import tempfile
import unittest
from unittest.mock import patch

import pytest

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.curation.fusion import fuse_curation_signals
from backend.services.semantic.curation.service import CurationService
from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


class CurT2ZeroshotTests(unittest.IsolatedAsyncioTestCase):
    def test_zeroshot_readiness_honestly_unavailable_without_weights(self) -> None:
        from backend.services.semantic.curation.tier2_zeroshot import Tier2ZeroshotStage

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_models_dir=tmp)
            )
            stage = Tier2ZeroshotStage()
            rd = stage.readiness_sync(sem)
            self.assertEqual(rd.status, "unavailable")
            self.assertIn("MODEL_NOT_INSTALLED:siglip2_so400m_naflex", rd.reasons)

    def test_zeroshot_contract_with_fake_model_and_fusion_integration(self) -> None:
        from backend.services.semantic.curation.tier2_zeroshot import (
            Tier2ZeroshotStage,
            compute_zeroshot_margin,
        )

        # Narrative probabilities high -> positive margin -> R_ZS_KEEP
        probs_story = {
            "narrative_bw": 0.92,
            "narrative_color": 0.10,
            "credit_recruit": 0.03,
            "cover_toc_promo": 0.05,
            "text_only_tl_note": 0.04,
            "fanart_meme": 0.06,
        }
        m_story = compute_zeroshot_margin(probs_story)
        self.assertGreater(m_story, 0.80)

        tier1_base = {
            "integrity": {"ok": True},
            "image": {"width": 1120, "height": 1600, "aspect": 0.7},
            "stats": {
                "lum_std": 45.0,
                "white_ratio": 0.55,
                "black_ratio": 0.1,
                "ink_ratio": 0.12,
                "canny_density": 0.05,
            },
            "flags": [],
        }
        fused_story = fuse_curation_signals(
            page_uid="p-zs-story",
            page_number=4,
            chapter_page_count=18,
            tier1=tier1_base,
            layout={"panel_count": 5, "bubble_count": 4, "bubbles_in_panel_ratio": 1.0},
            ocr_lexicon={"ran": False, "hits": {}, "char_count": 0},
            zeroshot={"probs": probs_story, "margin": m_story},
        )
        self.assertEqual(fused_story["status"], "ELIGIBLE")
        self.assertNotIn("zeroshot", fused_story["fusion"]["signals_missing"])
        self.assertTrue(any(r["rule"] == "R_ZS_KEEP" for r in fused_story["fusion"]["rule_hits"]))

        # Credit page high -> negative margin -> R_ZS_JUNK
        probs_credit = {
            "narrative_bw": 0.08,
            "narrative_color": 0.04,
            "credit_recruit": 0.91,
            "cover_toc_promo": 0.12,
            "text_only_tl_note": 0.10,
            "fanart_meme": 0.05,
        }
        m_credit = compute_zeroshot_margin(probs_credit)
        self.assertLess(m_credit, -0.75)

        fused_credit = fuse_curation_signals(
            page_uid="p-zs-credit",
            page_number=1,
            chapter_page_count=18,
            tier1=tier1_base,
            layout={"panel_count": 0, "bubble_count": 0, "bubbles_in_panel_ratio": 0.0},
            ocr_lexicon={"ran": True, "hits": {"credit": 0.8}, "char_count": 110},
            zeroshot={"probs": probs_credit, "margin": m_credit},
        )
        self.assertEqual(fused_credit["status"], "EXCLUDED_JUNK_CREDIT")
        self.assertTrue(any(r["rule"] == "R_ZS_JUNK" for r in fused_credit["fusion"]["rule_hits"]))

        # Validation rejects invalid probability range or mismatched margin
        stage = Tier2ZeroshotStage()
        from backend.services.semantic.stages.base import UnitResult

        bad_res = UnitResult(
            payload={"probs": {"narrative_bw": 1.5}, "margin": 0.0},
            mode="fake",
            quality={"raw_conf": 0.5, "conf_status": "uncalibrated"},
        )
        issues = stage.validate(bad_res)
        self.assertTrue(len(issues) > 0)

    async def test_curation_service_records_missing_zeroshot_when_model_absent(self) -> None:
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        _, png_bytes, _ = make_page("story_5panel", seed=301)
        import hashlib

        sha = hashlib.sha256(png_bytes).hexdigest()
        minio.put_object_bytes("pages/c-zs/1.png", png_bytes, "image/png")
        await db.mangas.insert_one({"_id": "m-zs", "title": "ZS Manga", "original_language": "ja"})
        await db.chapters.insert_one(
            {
                "_id": "c-zs",
                "manga_id": "m-zs",
                "chapter_number": "1",
                "pages": [{"page_uid": "u-zs-1", "page_number": 1, "object_key": "pages/c-zs/1.png", "sha256": sha}],
                "pages_revision": 1,
            }
        )
        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_models_dir=tmp)
            )
            with patch("backend.services.semantic.curation.tier2_zeroshot.get_semantic_settings", return_value=sem):
                svc = CurationService(db=db, minio_svc=minio)
                await svc.scan_scope({"manga_ids": ["m-zs"]})

        doc = await db.sf_page_curation.find_one({"page_uid": "u-zs-1"})
        assert doc is not None
        self.assertIn("zeroshot", (doc.get("fusion") or {}).get("signals_missing", []))

    @pytest.mark.model
    @pytest.mark.stage("cur.t2_zeroshot")
    async def test_cur_t2_zeroshot_real_model(self) -> None:
        from backend.services.semantic.curation.tier2_zeroshot import Tier2ZeroshotStage
        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests

        verified = inspect_local_verified_manifests()
        if "siglip2_so400m_naflex" not in verified and "siglip2_base_naflex" not in verified:
            pytest.skip("MODEL_NOT_INSTALLED: siglip2_so400m_naflex")

        stage = Tier2ZeroshotStage()
        _, png_story, _ = make_page("story_5panel", seed=3011)
        _, png_credit, _ = make_page("credit_page", seed=3012)
        results = [
            r
            async for r in stage.run(
                [
                    ExecutionUnit(unit_id="u-story", page_uid="u-story", image_bytes=png_story),
                    ExecutionUnit(unit_id="u-credit", page_uid="u-credit", image_bytes=png_credit),
                ],
                {},
            )
        ]
        self.assertEqual(len(results), 2)
        for res in results:
            self.assertEqual(stage.validate(res), [])
            self.assertEqual(res.mode, "zero_shot")
