"""AF-08 RED -> GREEN backend contract tests for yolo_layout -> bun.links, manga_ocr, and honest chr.gaze."""

from __future__ import annotations

import io
import tempfile
import unittest
from typing import Any, AsyncIterator

import pytest
from PIL import Image

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit, Readiness, UnitResult


def _png_bytes(w: int = 240, h: int = 320) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (245, 245, 245)).save(buf, format="PNG")
    return buf.getvalue()


class LayoutOcrHandlersContractTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("bun.layout")
    async def test_bun_layout_yolo_contract_populates_faces_bodies_and_unlocks_speaker_links(self) -> None:
        from backend.services.semantic.bundle.layout import BunLayoutStage
        from backend.services.semantic.bundle.links import BunLinksStage

        class _FakeYoloRunner:
            def readiness_sync(self, sem: SemanticSettings) -> Readiness:
                return Readiness(status="ready", mode="model")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                _ = ctx
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={
                            "faces": [
                                {"entity_id": "face_0", "kind": "face", "bbox": [0.15, 0.15, 0.35, 0.35], "conf": 0.92}
                            ],
                            "bodies": [
                                {"entity_id": "body_0", "kind": "body", "bbox": [0.10, 0.15, 0.45, 0.80], "conf": 0.89}
                            ],
                            "frames": [{"bbox": [0.05, 0.05, 0.95, 0.95], "confidence": 0.95}],
                            "texts": [{"bbox": [0.55, 0.15, 0.85, 0.30], "confidence": 0.88}],
                        },
                    )

        stage = BunLayoutStage(layout_runner=_FakeYoloRunner())
        u = ExecutionUnit(
            unit_id="u1",
            page_uid="u1",
            image_bytes=_png_bytes(),
            inputs={
                "cur.t2_layout": {
                    "layout_mode": "heuristic",
                    "regions": {
                        "frames": [{"bbox": [0.05, 0.05, 0.95, 0.95], "confidence": 0.95}],
                        "balloons": [{"bbox": [0.52, 0.12, 0.88, 0.33], "confidence": 0.90}],
                        "texts": [{"bbox": [0.55, 0.15, 0.85, 0.30], "confidence": 0.88}],
                    },
                }
            },
        )
        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        out = [
            r
            async for r in stage.run(
                [u],
                {
                    "sem_settings": sem,
                    "model_records": {"manga109_yolo": {"model_key": "manga109_yolo", "status": "verified"}},
                },
            )
        ][0]
        assert isinstance(out, UnitResult)
        self.assertEqual(out.payload["component_modes"]["faces"], "model")
        self.assertEqual(out.payload["component_modes"]["bodies"], "model")
        self.assertEqual(len(out.payload["faces"]), 1)
        self.assertEqual(len(out.payload["bodies"]), 1)
        self.assertEqual(len(out.payload["entities"]), 2)
        self.assertNotIn("faces", out.payload["missing_components"])

        # Pipe bun.layout -> bun.links: must produce >= 1 character speaker candidate (NOT only OFFPANEL/NARRATION)
        links_stage = BunLinksStage()
        u_links = ExecutionUnit(
            unit_id="u1",
            page_uid="u1",
            inputs={
                "bun.layout": out.payload,
                "bun.order": {
                    "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": out.payload["balloons"],
                },
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t0", "bbox": [0.55, 0.15, 0.85, 0.30], "ocr_raw": "Hello", "normalized": "Hello"}
                    ]
                },
            },
        )
        link_res = [r async for r in links_stage.run([u_links], {})][0]
        assert isinstance(link_res, UnitResult)
        cands = link_res.payload["graph_edges"]["text_to_speaker"][0]["speaker_candidates"]
        self.assertTrue(any(c["target"] in {"face_0", "body_0"} for c in cands))

        # Without installed manga109_yolo weights -> honest unavailable (no silent fake entities)
        plain_stage = BunLayoutStage()
        with tempfile.TemporaryDirectory() as tmp_dir:
            sem_empty = SemanticSettings.from_app_settings(
                Settings(
                    _env_file=None,
                    semantic_enabled=True,
                    semantic_profile="gpu6",
                    semantic_models_dir=tmp_dir,
                )
            )
            no_weights_out = [r async for r in plain_stage.run([u], {"sem_settings": sem_empty, "model_records": {}})][
                0
            ]
            assert isinstance(no_weights_out, UnitResult)
            self.assertEqual(no_weights_out.payload["component_modes"]["faces"], "unavailable")
            self.assertEqual(no_weights_out.payload["component_modes"]["bodies"], "unavailable")
            self.assertEqual(no_weights_out.payload["entities"], [])

    @pytest.mark.stage("txt.ocr")
    async def test_txt_ocr_uses_manga_ocr_handler_with_nbest_and_degrades_when_missing(self) -> None:
        from backend.services.semantic.stages.txt_ocr import TxtOcrStage

        class _FakeJaOcrRunner:
            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                _ = ctx
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={
                            "regions": [
                                {
                                    "bbox": [0.2, 0.2, 0.5, 0.6],
                                    "text": "ドドド",
                                    "conf": 0.91,
                                    "n_best": [{"text": "ドドド", "score": 0.91}, {"text": "ドド", "score": 0.72}],
                                }
                            ]
                        },
                    )

        stage = TxtOcrStage(ja_runner=_FakeJaOcrRunner())
        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        u = ExecutionUnit(
            unit_id="u-ja",
            page_uid="u-ja",
            image_bytes=_png_bytes(),
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}],
                    "balloons": [],
                    "text_regions": [{"text_id": "tr0", "bbox": [0.2, 0.2, 0.5, 0.6]}],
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
        self.assertEqual(res.payload["engines"]["ja"], "manga_ocr_base")
        self.assertTrue(res.payload["n_best_supported"])
        self.assertEqual(res.payload["texts"][0]["ocr_raw"], "ドドド")
        self.assertGreaterEqual(len(res.payload["texts"][0]["n_best"]), 2)

    @pytest.mark.stage("chr.gaze")
    async def test_chr_gaze_reports_honest_not_implemented_gazelle_handler(self) -> None:
        from backend.services.semantic.registry.capabilities import evaluate_stage_readiness
        from backend.services.semantic.stages.chr_stages import ChrGazeStage

        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        st = ChrGazeStage()
        rd_stage = st.readiness_sync(sem)
        self.assertEqual(rd_stage.status, "unavailable")
        self.assertIn("NOT_IMPLEMENTED:gazelle_handler", rd_stage.reasons)

        rd_cap = evaluate_stage_readiness(
            "chr.gaze",
            sem,
            model_records={},
            registered_stages={"chr.gaze"},
            probe={"cuda": True, "vram_mb": 6144},
        )
        self.assertEqual(rd_cap.status, "unavailable")
        self.assertIn("NOT_IMPLEMENTED:gazelle_handler", rd_cap.reasons)

    @pytest.mark.model
    @pytest.mark.stage("bun.layout")
    async def test_bun_layout_real_manga109_yolo(self) -> None:
        from backend.services.semantic.bundle.layout import BunLayoutStage
        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests

        if "manga109_yolo" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: manga109_yolo")

        stage = BunLayoutStage()
        u = ExecutionUnit(unit_id="u-yolo-real", page_uid="u-yolo-real", image_bytes=_png_bytes())
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(res.payload["component_modes"]["faces"], "model")

    @pytest.mark.model
    @pytest.mark.stage("txt.ocr")
    async def test_txt_ocr_real_manga_ocr_base(self) -> None:
        from PIL import ImageDraw

        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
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

        stage = TxtOcrStage()
        u = ExecutionUnit(
            unit_id="u-mocr-real",
            page_uid="u-mocr-real",
            image_bytes=buf.getvalue(),
            inputs={"bun.layout": {"text_regions": [{"bbox": [0.15, 0.15, 0.45, 0.75]}]}},
        )
        res = [r async for r in stage.run([u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(stage.validate(res), [])
        self.assertEqual(res.payload["engines"]["ja"], "manga_ocr_base")

    @pytest.mark.stage("bun.layout", "txt.bubble_type")
    async def test_bun_layout_prefers_yolo_frames_filters_noise_balloons_and_extracts_real_contour(self) -> None:
        from PIL import ImageDraw

        from backend.services.semantic.bundle.layout import BunLayoutStage
        from backend.services.semantic.stages.txt_bubble_sfx import TxtBubbleTypeStage

        w, h = 600, 800
        img = Image.new("RGB", (w, h), (220, 220, 220))
        draw = ImageDraw.Draw(img)
        # Draw 1 real oval speech balloon enclosing the YOLO text region [0.22, 0.14, 0.78, 0.34]
        draw.ellipse([120, 96, 480, 288], fill=(255, 255, 255), outline=(0, 0, 0), width=4)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        page_bytes = buf.getvalue()

        class _FakeYolo3Frames:
            def readiness_sync(self, sem: SemanticSettings) -> Readiness:
                return Readiness(status="ready", mode="model")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                _ = ctx
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={
                            "faces": [],
                            "bodies": [],
                            "frames": [
                                {"bbox": [0.04, 0.04, 0.96, 0.42], "confidence": 0.94},
                                {"bbox": [0.04, 0.45, 0.48, 0.95], "confidence": 0.91},
                                {"bbox": [0.52, 0.45, 0.96, 0.95], "confidence": 0.90},
                            ],
                            "texts": [{"bbox": [0.26, 0.17, 0.74, 0.30], "confidence": 0.92}],
                        },
                    )

        noise_balloons = [
            {
                "bbox": [
                    round(0.05 + (i % 5) * 0.18, 3),
                    round(0.50 + (i // 5) * 0.14, 3),
                    round(0.18 + (i % 5) * 0.18, 3),
                    round(0.60 + (i // 5) * 0.14, 3),
                ],
                "confidence": 0.85,
            }
            for i in range(14)
        ]
        # 1 real balloon matching the oval bbox
        noise_balloons.append({"bbox": [0.20, 0.12, 0.80, 0.36], "confidence": 0.88})

        u = ExecutionUnit(
            unit_id="u-yolo-pref",
            page_uid="u-yolo-pref",
            image_bytes=page_bytes,
            inputs={
                "cur.t2_layout": {
                    "layout_mode": "heuristic",
                    "regions": {
                        "frames": [{"bbox": [0.02, 0.02, 0.98, 0.98], "confidence": 0.75}],
                        "balloons": noise_balloons,
                        "texts": [],
                    },
                }
            },
        )
        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        stage = BunLayoutStage(layout_runner=_FakeYolo3Frames())
        out = [
            r
            async for r in stage.run(
                [u],
                {
                    "sem_settings": sem,
                    "model_records": {"manga109_yolo": {"model_key": "manga109_yolo", "status": "verified"}},
                },
            )
        ][0]
        assert isinstance(out, UnitResult)
        self.assertEqual(out.payload["component_modes"]["layout"], "model")
        self.assertEqual(len(out.payload["panels"]), 3)
        self.assertLessEqual(len(out.payload["balloons"]), 2)
        kept = out.payload["balloons"][0]
        self.assertGreaterEqual(len(kept["polygon"]), 5)

        btype_stage = TxtBubbleTypeStage()
        u_bt = ExecutionUnit(
            unit_id="u-bt-oval",
            page_uid="u-bt-oval",
            image_bytes=page_bytes,
            inputs={"bun.assemble": {"bundle": {"balloons": out.payload["balloons"]}}},
        )
        bt_res = [r async for r in btype_stage.run([u_bt], {})][0]
        assert isinstance(bt_res, UnitResult)
        self.assertEqual(bt_res.payload["balloons"][0]["bubble_class"], "NORMAL")

    @pytest.mark.stage("bun.layout")
    async def test_bun_layout_drops_empty_text_balloons_and_flags_under_segmented(self) -> None:
        from backend.services.semantic.bundle.layout import BunLayoutStage

        class _FakeYoloSilentSinglePanel:
            def readiness_sync(self, sem: SemanticSettings) -> Readiness:
                return Readiness(status="ready", mode="model")

            async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult]:
                _ = ctx
                for u in units:
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="model",
                        payload={
                            "faces": [],
                            "bodies": [],
                            "frames": [{"bbox": [0.05, 0.05, 0.95, 0.95], "confidence": 0.91}],
                            "texts": [],
                        },
                    )

        u = ExecutionUnit(
            unit_id="u-silent",
            page_uid="u-silent",
            image_bytes=_png_bytes(),
            inputs={
                "cur.t2_layout": {
                    "layout_mode": "heuristic",
                    "regions": {
                        "frames": [{"bbox": [0.05, 0.05, 0.95, 0.95], "confidence": 0.75}],
                        "balloons": [{"bbox": [0.1, 0.1, 0.3, 0.3], "confidence": 0.85} for _ in range(25)],
                        "texts": [],
                    },
                }
            },
        )
        sem = SemanticSettings.from_app_settings(
            Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6")
        )
        stage = BunLayoutStage(layout_runner=_FakeYoloSilentSinglePanel())
        out = [
            r
            async for r in stage.run(
                [u],
                {
                    "sem_settings": sem,
                    "model_records": {"manga109_yolo": {"model_key": "manga109_yolo", "status": "verified"}},
                },
            )
        ][0]
        assert isinstance(out, UnitResult)
        self.assertEqual(out.payload["balloons"], [], "Silent page with 0 YOLO texts must emit 0 balloons")
        self.assertIn("UNDER_SEGMENTED", out.quality.get("warnings") or [])
        self.assertEqual(out.payload["layout_source"]["panels"], "manga109_yolo")
