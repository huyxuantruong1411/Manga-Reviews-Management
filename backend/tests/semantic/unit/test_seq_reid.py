"""RED->GREEN unit tests for SF-501 `seq.reid` (experimental, cannot-link, conservative Bank gate)."""

from __future__ import annotations

import io
import math
import unittest

import pytest
from PIL import Image, ImageDraw

from backend.services.semantic.evaluation.metrics import compute_bcubed
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult


def _norm(vec: list[float]) -> list[float]:
    n = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / n for v in vec]


class TestSeqReid(unittest.IsolatedAsyncioTestCase):
    async def test_cannot_link_hard_invariant_and_conservative_bank_gate(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.reid")
        self.assertIsNotNone(runner)

        # Page 1 Panel 1 has TWO characters with almost IDENTICAL vectors (co-occurring in same panel -> CANNOT LINK!)
        # Page 2 Panel 1 has Character A again (matches ent-a via Bank gate)
        # Page 2 Panel 2 has Character B (ambiguous margin between A & B or closer to B -> must respect cannot-link & gate)
        # Page 3 Panel 1 has ambiguous newcomer with low sim 0.50 -> MUST NOT merge (conservative gate)
        v_hero = _norm([1.0, 0.2, 0.0, 0.0])
        v_rival = _norm([0.99, 0.21, 0.0, 0.0])  # very close, but in SAME panel on Page 1!
        v_newcomer = _norm([0.0, 0.0, 1.0, 0.0])

        unit = ExecutionUnit(
            unit_id="chap-reid-1",
            chapter_id="chap-reid-1",
            inputs={
                "bun.assemble": {
                    "p1": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "p1-ent-a", "panel_id": "p1-pan-1", "embedding": v_hero},
                                {"entity_id": "p1-ent-b", "panel_id": "p1-pan-1", "embedding": v_rival},
                            ]
                        }
                    },
                    "p2": {
                        "bundle": {
                            "entities": [
                                {
                                    "entity_id": "p2-ent-a",
                                    "panel_id": "p2-pan-1",
                                    "embedding": _norm([0.995, 0.19, 0.0, 0.0]),
                                },
                                {
                                    "entity_id": "p2-ent-b",
                                    "panel_id": "p2-pan-2",
                                    "embedding": _norm([0.985, 0.22, 0.0, 0.0]),
                                },
                            ]
                        }
                    },
                    "p3": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "p3-ent-new", "panel_id": "p3-pan-1", "embedding": v_newcomer},
                            ]
                        }
                    },
                }
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}, {"page_uid": "p3"}]},
        )

        res = None
        async for item in runner.run([unit], {"config": {"merge_threshold": 0.80, "margin_threshold": 0.01}}):
            res = item
        self.assertIsNotNone(res)
        self.assertEqual(res.mode, "experimental")
        self.assertEqual(res.payload["cannot_link_violations"], 0)
        e2c = res.payload["entity_to_cluster"]
        # Hard same-panel cannot-link MUST hold
        self.assertNotEqual(e2c["p1-ent-a"], e2c["p1-ent-b"])
        # Newcomer stays separate
        self.assertNotEqual(e2c["p3-ent-new"], e2c["p1-ent-a"])
        self.assertNotEqual(e2c["p3-ent-new"], e2c["p1-ent-b"])

        # Synthetic clean cast across 3 pages achieves high BCubed F1 >= 0.85
        v_c1 = _norm([1.0, 0.0, 0.0, 0.0])
        v_c2 = _norm([0.0, 1.0, 0.0, 0.0])
        clean_unit = ExecutionUnit(
            unit_id="chap-clean",
            chapter_id="chap-clean",
            inputs={
                "bun.assemble": {
                    "p1": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "e1", "panel_id": "pa1", "embedding": v_c1},
                                {"entity_id": "e2", "panel_id": "pa1", "embedding": v_c2},
                            ]
                        }
                    },
                    "p2": {"bundle": {"entities": [{"entity_id": "e3", "panel_id": "pb1", "embedding": v_c1}]}},
                    "p3": {"bundle": {"entities": [{"entity_id": "e4", "panel_id": "pc1", "embedding": v_c2}]}},
                }
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}, {"page_uid": "p3"}]},
        )
        res_clean = None
        async for item in runner.run([clean_unit], {}):
            res_clean = item
        gt = {"e1": "A", "e2": "B", "e3": "A", "e4": "B"}
        assert isinstance(res_clean, UnitResult)
        bc = compute_bcubed(gt, res_clean.payload["entity_to_cluster"])
        self.assertGreaterEqual(bc["f1"], 0.95)

    async def test_ambiguous_and_outlier_exemplars_do_not_poison_cluster_centroids(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        runner = get_stage_runner("seq.reid")
        self.assertIsNotNone(runner)

        v_a = _norm([1.0, 0.0, 0.0, 0.0])
        v_b = _norm([0.0, 1.0, 0.0, 0.0])
        # Margin = 0.72 - 0.694 < margin_threshold (0.10) -> must NOT merge or poison A/B centroids
        v_ambig = _norm([0.72, 0.694, 0.0, 0.0])
        v_outlier = _norm([0.0, 0.0, 1.0, 0.0])
        v_a_clean_followup = _norm([0.99, 0.0, 0.0, 0.05])

        unit = ExecutionUnit(
            unit_id="chap-antipoison",
            chapter_id="chap-antipoison",
            inputs={
                "bun.assemble": {
                    "p1": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "a1", "panel_id": "pan1", "embedding": v_a},
                                {"entity_id": "b1", "panel_id": "pan1", "embedding": v_b},
                            ]
                        }
                    },
                    "p2": {"bundle": {"entities": [{"entity_id": "ambig1", "panel_id": "pan2", "embedding": v_ambig}]}},
                    "p3": {"bundle": {"entities": [{"entity_id": "out1", "panel_id": "pan3", "embedding": v_outlier}]}},
                    "p4": {
                        "bundle": {
                            "entities": [{"entity_id": "a2", "panel_id": "pan4", "embedding": v_a_clean_followup}]
                        }
                    },
                }
            },
            context={
                "sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}, {"page_uid": "p3"}, {"page_uid": "p4"}]
            },
        )

        res = [r async for r in runner.run([unit], {"config": {"merge_threshold": 0.65, "margin_threshold": 0.10}})][0]
        e2c = res.payload["entity_to_cluster"]
        self.assertEqual(e2c["a1"], e2c["a2"])
        self.assertNotIn(e2c["ambig1"], {e2c["a1"], e2c["b1"]})
        self.assertNotIn(e2c["out1"], {e2c["a1"], e2c["b1"], e2c["ambig1"]})
        self.assertEqual(res.payload["cannot_link_violations"], 0)

    @pytest.mark.model
    @pytest.mark.stage("seq.reid")
    async def test_seq_reid_with_real_dinov2_embeddings(self) -> None:
        from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests
        from backend.services.semantic.stages.seq_reid import SeqReidStage
        from backend.services.semantic.stages.vis_encoders import VisDinoStage

        if "dinov2_vitl14_reg" not in inspect_local_verified_manifests():
            pytest.skip("MODEL_NOT_INSTALLED: dinov2_vitl14_reg")

        im = Image.new("RGB", (320, 420), (242, 242, 242))
        draw = ImageDraw.Draw(im)
        draw.rectangle((30, 30, 290, 390), outline=(10, 10, 10), width=4)
        draw.ellipse((115, 90, 205, 180), fill=(60, 60, 60))
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        img_bytes = buf.getvalue()

        dino = VisDinoStage()
        u_d1 = ExecutionUnit(
            unit_id="u-reid-d1",
            page_uid="p1",
            image_bytes=img_bytes,
            inputs={"bun.assemble": {"bundle": {"panels": [{"panel_id": "pan1", "bbox": [0.1, 0.1, 0.9, 0.9]}]}}},
        )
        u_d2 = ExecutionUnit(
            unit_id="u-reid-d2",
            page_uid="p2",
            image_bytes=img_bytes,
            inputs={"bun.assemble": {"bundle": {"panels": [{"panel_id": "pan2", "bbox": [0.1, 0.1, 0.9, 0.9]}]}}},
        )
        dino_out = [r async for r in dino.run([u_d1, u_d2], {})]
        assert len(dino_out) == 2
        assert isinstance(dino_out[0], UnitResult) and isinstance(dino_out[1], UnitResult)
        v1 = next(v.data for v in dino_out[0].vectors if v.slot == "panel:0")
        v2 = next(v.data for v in dino_out[1].vectors if v.slot == "panel:0")

        reid = SeqReidStage()
        seq_u = ExecutionUnit(
            unit_id="chap-reid-real",
            chapter_id="chap-reid-real",
            inputs={
                "bun.assemble": {
                    "p1": {"bundle": {"entities": [{"entity_id": "e1", "panel_id": "pan1", "embedding": v1}]}},
                    "p2": {"bundle": {"entities": [{"entity_id": "e2", "panel_id": "pan2", "embedding": v2}]}},
                }
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}]},
        )
        res = [r async for r in reid.run([seq_u], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(reid.validate(res), [])
        self.assertEqual(res.payload["cannot_link_violations"], 0)
        self.assertEqual(res.payload["entity_count"], 2)
        self.assertEqual(res.payload["entity_to_cluster"]["e1"], res.payload["entity_to_cluster"]["e2"])

    async def test_sequence_stages_handle_single_page_executor_payloads(self) -> None:
        """All 5 seq.* stages must accept single-page SemanticJobExecutor input payloads without crashing."""
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import get_stage_runner

        ensure_builtin_stages_registered()
        puid = "page-uid-single-1"
        single_bundle = {
            "bundle_id": "b1",
            "panel_count": 1,
            "balloon_count": 1,
            "text_count": 1,
            "bundle": {
                "panels": [{"panel_id": "p0", "bbox": [0.1, 0.1, 0.9, 0.9]}],
                "entities": [{"entity_id": "ent-1", "panel_id": "p0", "bbox": [0.2, 0.2, 0.5, 0.6]}],
            },
        }
        single_dino = {"panels": [{"panel_id": "p0", "dim": 1024}], "model": {"model_key": "dinov2"}}
        single_tags = {
            "panels": [{"panel_id": "p0", "general": [{"tag": "solo", "p": 0.9}]}],
            "tag_vocab_version": "v1",
        }
        single_ocr = {"texts": [{"text_id": "t0", "normalized": "I remember back when we trained."}]}
        single_tone = {"gutter_darkness": 0.72, "dark_ink_ratio": 0.68}
        single_vlm = {
            "summary": "Hero remembers an old flashback.",
            "claims": [{"claim_id": "c1", "subject_id": "ent-1", "predicate": "stands_in", "object": "dojo"}],
            "speaker_links": [{"bubble_id": "b1", "speaker_entity_id": "PRO_DROP"}],
        }

        u_reid = ExecutionUnit(
            unit_id=puid,
            page_uid=puid,
            manga_id="m1",
            chapter_id="c1",
            inputs={"bun.assemble": single_bundle, "vis.dino": single_dino, "vis.siglip2": {"panels": []}},
        )
        reid_runner = get_stage_runner("seq.reid")
        assert reid_runner is not None
        reid_res = [r async for r in reid_runner.run([u_reid], {})][0]
        assert isinstance(reid_res, UnitResult)
        self.assertEqual(reid_runner.validate(reid_res), [])
        self.assertEqual(reid_res.payload["entity_count"], 1)

        u_scene = ExecutionUnit(
            unit_id=puid,
            page_uid=puid,
            manga_id="m1",
            chapter_id="c1",
            inputs={"ctx.tags": single_tags, "seq.reid": reid_res.payload, "txt.ocr": single_ocr},
        )
        scene_runner = get_stage_runner("seq.scene")
        assert scene_runner is not None
        scene_res = [r async for r in scene_runner.run([u_scene], {})][0]
        assert isinstance(scene_res, UnitResult)
        self.assertEqual(scene_runner.validate(scene_res), [])
        self.assertGreaterEqual(scene_res.payload["scene_count"], 1)

        u_fb = ExecutionUnit(
            unit_id=puid,
            page_uid=puid,
            manga_id="m1",
            chapter_id="c1",
            inputs={
                "seq.scene": scene_res.payload,
                "vis.tone_motion": single_tone,
                "txt.ocr": single_ocr,
                "vlm.page": single_vlm,
            },
        )
        fb_runner = get_stage_runner("seq.flashback")
        assert fb_runner is not None
        fb_res = [r async for r in fb_runner.run([u_fb], {})][0]
        assert isinstance(fb_res, UnitResult)
        self.assertEqual(fb_runner.validate(fb_res), [])
        self.assertEqual(fb_res.payload["flashback_count"], 1)

        u_mnkg = ExecutionUnit(
            unit_id=puid,
            page_uid=puid,
            manga_id="m1",
            chapter_id="c1",
            inputs={"seq.reid": reid_res.payload, "seq.scene": scene_res.payload, "vlm.page": single_vlm},
        )
        mnkg_runner = get_stage_runner("seq.mnkg")
        assert mnkg_runner is not None
        mnkg_res = [r async for r in mnkg_runner.run([u_mnkg], {})][0]
        assert isinstance(mnkg_res, UnitResult)
        self.assertEqual(mnkg_runner.validate(mnkg_res), [])
        self.assertGreaterEqual(mnkg_res.payload["node_count"], 1)

        u_coref = ExecutionUnit(
            unit_id=puid,
            page_uid=puid,
            manga_id="m1",
            chapter_id="c1",
            inputs={"vlm.page": single_vlm, "seq.reid": reid_res.payload, "chr.gaze": {"entities": []}},
        )
        coref_runner = get_stage_runner("seq.coref")
        assert coref_runner is not None
        coref_res = [r async for r in coref_runner.run([u_coref], {})][0]
        assert isinstance(coref_res, UnitResult)
        self.assertEqual(coref_runner.validate(coref_res), [])
        self.assertGreaterEqual(coref_res.payload["resolved_count"], 1)

    async def test_seq_reid_loads_dino_entity_vectors_and_keeps_face_body_separate(self) -> None:
        from backend.services.semantic.stages.seq_reid import SeqReidStage
        from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow

        vstore = InMemoryVectorStore()
        v_char_a = _norm([1.0, 0.0, 0.0, 0.0])
        v_char_a2 = _norm([0.99, 0.05, 0.0, 0.0])
        await vstore.upsert(
            "sf_vec__vis_dino__v1",
            [
                VectorRow(
                    vector_id="vid-d1-f",
                    subject_type="page",
                    page_uid="p1",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="entity:f1",
                    idempotency_key="ik1",
                    vector=v_char_a,
                ),
                VectorRow(
                    vector_id="vid-d1-b",
                    subject_type="page",
                    page_uid="p1",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="entity:b1",
                    idempotency_key="ik1",
                    vector=v_char_a,
                ),
                VectorRow(
                    vector_id="vid-d2-f",
                    subject_type="page",
                    page_uid="p2",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="b" * 64,
                    slot="entity:f2",
                    idempotency_key="ik2",
                    vector=v_char_a2,
                ),
            ],
        )

        unit = ExecutionUnit(
            unit_id="chap-dino-reid",
            chapter_id="chap-dino-reid",
            inputs={
                "bun.assemble": {
                    "p1": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "f1", "kind": "face", "panel_id": "pan1", "bbox": [0.1, 0.1, 0.3, 0.3]},
                                {"entity_id": "b1", "kind": "body", "panel_id": "pan2", "bbox": [0.1, 0.4, 0.5, 0.9]},
                            ]
                        }
                    },
                    "p2": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "f2", "kind": "face", "panel_id": "pan3", "bbox": [0.6, 0.1, 0.8, 0.3]},
                            ]
                        }
                    },
                },
                "vis.dino": {
                    "p1": {
                        "_vector_refs": [
                            {"table": "sf_vec__vis_dino__v1", "vector_id": "vid-d1-f", "slot": "entity:f1"},
                            {"table": "sf_vec__vis_dino__v1", "vector_id": "vid-d1-b", "slot": "entity:b1"},
                        ]
                    },
                    "p2": {
                        "_vector_refs": [
                            {"table": "sf_vec__vis_dino__v1", "vector_id": "vid-d2-f", "slot": "entity:f2"},
                        ]
                    },
                },
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}]},
        )
        res = [r async for r in SeqReidStage().run([unit], {"vector_store": vstore})][0]
        assert isinstance(res, UnitResult)
        e2c = res.payload["entity_to_cluster"]
        self.assertEqual(e2c["f1"], e2c["f2"])
        self.assertNotEqual(e2c["f1"], e2c["b1"])
        merged_cluster = next(c for c in res.payload["clusters"] if c["cluster_id"] == e2c["f1"])
        self.assertEqual(len(merged_cluster["page_uids"]), 2)

    async def test_seq_reid_disambiguates_duplicate_local_entity_ids_across_pages_with_zero_violations(self) -> None:
        from backend.services.semantic.stages.seq_reid import SeqReidStage

        v_a = _norm([1.0, 0.0, 0.0, 0.0])
        v_b = _norm([0.0, 1.0, 0.0, 0.0])
        # Realistic bun.layout IDs: BOTH page p1 and page p2 emit `face_0` and `face_1`!
        unit = ExecutionUnit(
            unit_id="chap-dup-local-ids",
            chapter_id="chap-dup-local-ids",
            inputs={
                "bun.assemble": {
                    "p1": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "face_0", "kind": "face", "panel_id": "p0", "embedding": v_a},
                                {"entity_id": "face_1", "kind": "face", "panel_id": "p0", "embedding": v_b},
                            ]
                        }
                    },
                    "p2": {
                        "bundle": {
                            "entities": [
                                {"entity_id": "face_0", "kind": "face", "panel_id": "p0", "embedding": v_b},
                                {"entity_id": "face_1", "kind": "face", "panel_id": "p0", "embedding": v_a},
                            ]
                        }
                    },
                }
            },
            context={"sequence_pages": [{"page_uid": "p1"}, {"page_uid": "p2"}]},
        )
        reid = SeqReidStage()
        res = [r async for r in reid.run([unit], {})][0]
        assert isinstance(res, UnitResult)
        self.assertEqual(res.payload["cannot_link_violations"], 0)
        self.assertEqual(reid.validate(res), [])
        e2c = res.payload["entity_to_cluster"]
        self.assertEqual(e2c["p1:face_0"], e2c["p2:face_1"])
        self.assertEqual(e2c["p1:face_1"], e2c["p2:face_0"])
        self.assertNotEqual(e2c["p1:face_0"], e2c["p1:face_1"])
