"""Unit, contract, LanceDB integration & @model tests for `vis.siglip2`, `vis.dino`, `vis.fused` (`07B §1`, SF-302)."""

from __future__ import annotations

import math
import sys
import tempfile
import unittest

import numpy as np
import pytest
from PIL import Image

from backend.config import Settings
from backend.services.semantic.config import REPO_ROOT, SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit, UnitFailure, UnitResult
from backend.services.semantic.store.lance_store import LanceVectorStore
from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow

_RT_DIR = str(REPO_ROOT / "services" / "semantic-runtime")
if _RT_DIR not in sys.path:
    sys.path.insert(0, _RT_DIR)


class VisEncodersTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("vis.siglip2")
    def test_siglip2_batch_invariance_and_fp16_nan_fallback_to_fp32(self) -> None:
        from semantic_rt.stages.siglip2 import encode_images_with_fp32_fallback

        imgs = [Image.new("RGB", (128, 128), color=(i * 25, i * 20, 200)) for i in range(8)]
        rng = np.random.default_rng(7)
        proj = rng.normal(size=(3, 768)).astype(np.float32)

        def _fake_encode(batch: list[Image.Image], dtype_name: str) -> np.ndarray:
            arr = np.stack([np.mean(np.asarray(im, dtype=np.float32), axis=(0, 1)) for im in batch], axis=0)
            out = arr @ proj
            if dtype_name == "fp16":
                # Simulate GTX 16xx FP16 NaN overflow on batch item
                out[0, 0] = np.nan
            return out

        # Batch=1 vs Batch=8 invariance on clean FP32 path
        out_b1, warns1 = encode_images_with_fp32_fallback(
            images=imgs,
            encode_fn=lambda b, _d: (
                np.stack([np.mean(np.asarray(im, dtype=np.float32), axis=(0, 1)) for im in b]) @ proj
            ),
            preferred_dtype="fp32",
            batch_size=1,
        )
        out_b8, warns8 = encode_images_with_fp32_fallback(
            images=imgs,
            encode_fn=lambda b, _d: (
                np.stack([np.mean(np.asarray(im, dtype=np.float32), axis=(0, 1)) for im in b]) @ proj
            ),
            preferred_dtype="fp32",
            batch_size=8,
        )
        self.assertEqual(warns1, [])
        self.assertEqual(warns8, [])
        self.assertLess(float(np.max(np.abs(out_b1 - out_b8))), 1e-3)

        # Forced FP16 NaN automatically falls back to FP32 with warning and finite unit-norm vectors
        out_fb, warns_fb = encode_images_with_fp32_fallback(
            images=imgs,
            encode_fn=_fake_encode,
            preferred_dtype="fp16",
            batch_size=4,
        )
        self.assertIn("FP16_NAN_FALLBACK_FP32", warns_fb)
        self.assertTrue(np.all(np.isfinite(out_fb)))
        norms = np.linalg.norm(out_fb, axis=-1)
        self.assertTrue(np.allclose(norms, 1.0, atol=1e-3))

    @pytest.mark.stage("vis.siglip2", "vis.dino", "vis.fused")
    async def test_vis_fused_contract_missing_input_rejection_and_lancedb_roundtrip(self) -> None:
        from backend.services.semantic.stages.vis_encoders import VisDinoStage, VisFusedStage, VisSiglip2Stage

        # 1. Readiness checks honestly unavailable without local model weights
        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6", semantic_models_dir=tmp)
            )
            self.assertEqual(VisSiglip2Stage().readiness_sync(sem).status, "unavailable")
            self.assertEqual(VisDinoStage().readiness_sync(sem).status, "unavailable")

        # 2. vis.fused exact weighted concatenation with dynamic dimensions (e.g. 768 + 1024 + 64 = 1856)
        vstore = InMemoryVectorStore()
        rng = np.random.default_rng(123)
        raw_sem = rng.normal(size=768).astype(np.float32) * 3.0
        raw_geo = rng.normal(size=1024).astype(np.float32) * 5.0
        raw_tone = rng.uniform(0.0, 1.0, size=64).astype(np.float32)

        await vstore.upsert(
            "sf_vec__vis_siglip2__v1",
            [
                VectorRow(
                    vector_id="vid-sem-0",
                    subject_type="page",
                    page_uid="p-fuse-1",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="panel:0",
                    idempotency_key="ik-sem",
                    vector=(raw_sem / np.linalg.norm(raw_sem)).tolist(),
                )
            ],
        )
        await vstore.upsert(
            "sf_vec__vis_dino__v1",
            [
                VectorRow(
                    vector_id="vid-geo-0",
                    subject_type="page",
                    page_uid="p-fuse-1",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="panel:0",
                    idempotency_key="ik-geo",
                    vector=(raw_geo / np.linalg.norm(raw_geo)).tolist(),
                )
            ],
        )

        fused_stage = VisFusedStage()
        u_ok = ExecutionUnit(
            unit_id="u-fuse-ok",
            page_uid="p-fuse-1",
            inputs={
                "vis.siglip2": {
                    "panels": [{"panel_id": "p0", "slot": "panel:0", "dim": 768}],
                    "_vector_refs": [{"table": "sf_vec__vis_siglip2__v1", "vector_id": "vid-sem-0", "slot": "panel:0"}],
                },
                "vis.dino": {
                    "panels": [{"panel_id": "p0", "slot": "panel:0", "dim": 1024}],
                    "_vector_refs": [{"table": "sf_vec__vis_dino__v1", "vector_id": "vid-geo-0", "slot": "panel:0"}],
                },
                "vis.tone_motion": {
                    "panels": [{"panel_id": "p0", "slot": "panel:0", "feat64": raw_tone.tolist()}],
                },
            },
        )
        res_ok = [r async for r in fused_stage.run([u_ok], {"vector_store": vstore})][0]
        self.assertIsInstance(res_ok, UnitResult)
        assert isinstance(res_ok, UnitResult)
        self.assertEqual(fused_stage.validate(res_ok), [])
        self.assertEqual(len(res_ok.vectors), 1)
        self.assertEqual(res_ok.vectors[0].dim, 768 + 1024 + 64)
        self.assertTrue(res_ok.vectors[0].normalized)
        norm_fused = math.sqrt(sum(x * x for x in res_ok.vectors[0].data))
        self.assertAlmostEqual(norm_fused, 1.0, places=3)

        # Verify split/weighted reconstruction matches manual formula w=(1.0, 1.0, 0.5)
        u_sem = raw_sem / np.linalg.norm(raw_sem)
        u_geo = raw_geo / np.linalg.norm(raw_geo)
        u_tone = raw_tone / np.linalg.norm(raw_tone)
        expected = np.concatenate([u_sem * 1.0, u_geo * 1.0, u_tone * 0.5])
        expected = expected / np.linalg.norm(expected)
        self.assertLess(float(np.max(np.abs(np.asarray(res_ok.vectors[0].data) - expected))), 1e-4)

        # 3. Missing upstream dino vector -> refuses silent zero-padding!
        u_missing = ExecutionUnit(
            unit_id="u-fuse-miss",
            page_uid="p-fuse-1",
            inputs={
                "vis.siglip2": u_ok.inputs["vis.siglip2"],
                "vis.dino": {"panels": []},
                "vis.tone_motion": u_ok.inputs["vis.tone_motion"],
            },
        )
        res_fail = [r async for r in fused_stage.run([u_missing], {"vector_store": vstore})][0]
        self.assertIsInstance(res_fail, UnitFailure)
        assert isinstance(res_fail, UnitFailure)
        self.assertEqual(res_fail.code, "BLOCKED_MISSING_INPUT")

        # 4. Real embedded LanceVectorStore upsert & cosine query roundtrip
        with tempfile.TemporaryDirectory() as ldir:
            lance = LanceVectorStore(base_dir=ldir)
            await lance.upsert(
                "sf_vec__vis_fused__v1",
                [
                    VectorRow(
                        vector_id="vid-fused-0",
                        subject_type="page",
                        page_uid="p-fuse-1",
                        manga_id="m1",
                        chapter_id="c1",
                        content_sha256="a" * 64,
                        slot="panel:0",
                        idempotency_key="ik-fused",
                        vector=res_ok.vectors[0].data,
                    )
                ],
            )
            hits = await lance.query("sf_vec__vis_fused__v1", res_ok.vectors[0].data, k=1)
            self.assertEqual(len(hits), 1)
            self.assertGreater(hits[0].score, 0.99)

    @pytest.mark.model
    @pytest.mark.stage("vis.siglip2", "vis.dino")
    async def test_vis_siglip2_and_dino_real_models(self) -> None:
        import io

        from PIL import ImageDraw

        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
        from backend.services.semantic.stages.vis_encoders import VisDinoStage, VisSiglip2Stage

        verified = inspect_local_verified_manifests()
        if "siglip2_so400m_naflex" not in verified or "dinov2_vitl14_reg" not in verified:
            pytest.skip("MODEL_NOT_INSTALLED: siglip2_so400m_naflex/dinov2_vitl14_reg")

        im = Image.new("RGB", (320, 440), (242, 242, 242))
        draw = ImageDraw.Draw(im)
        draw.rectangle((24, 24, 296, 416), outline=(15, 15, 15), width=4)
        draw.ellipse((110, 100, 210, 200), fill=(70, 70, 70), outline=(10, 10, 10), width=3)
        buf = io.BytesIO()
        im.save(buf, format="PNG")

        unit = ExecutionUnit(
            unit_id="u-vis-real",
            page_uid="p-vis-real",
            image_bytes=buf.getvalue(),
            inputs={"bun.assemble": {"bundle": {"panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}]}}},
        )

        sig_stage = VisSiglip2Stage()
        sig_res = [r async for r in sig_stage.run([unit], {})][0]
        assert isinstance(sig_res, UnitResult)
        self.assertEqual(sig_res.mode, "model")
        self.assertEqual(sig_stage.validate(sig_res), [])
        sig_slots = {v.slot: v for v in sig_res.vectors}
        self.assertIn("page", sig_slots)
        self.assertIn("panel:0", sig_slots)
        self.assertGreater(sig_slots["page"].dim, 0)
        self.assertTrue(np.all(np.isfinite(sig_slots["page"].data)))

        dino_stage = VisDinoStage()
        dino_res = [r async for r in dino_stage.run([unit], {})][0]
        assert isinstance(dino_res, UnitResult)
        self.assertEqual(dino_res.mode, "model")
        self.assertEqual(dino_stage.validate(dino_res), [])
        dino_slots = {v.slot: v for v in dino_res.vectors}
        self.assertIn("panel:0", dino_slots)
        self.assertEqual(dino_slots["panel:0"].dim, 1024)
        self.assertTrue(np.all(np.isfinite(dino_slots["panel:0"].data)))
