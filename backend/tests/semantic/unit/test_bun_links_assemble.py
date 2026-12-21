"""Unit & invariant validator tests for `bun.links` and `bun.assemble` (`06 §2.5, §2.6, §3, §6`, SF-206)."""

from __future__ import annotations

import copy
import unittest

import pytest

from backend.services.semantic.stages.base import ExecutionUnit
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class BunLinksAndAssembleTests(unittest.IsolatedAsyncioTestCase):
    @pytest.mark.stage("bun.links")
    async def test_bun_links_unassigned_text_protection_tail_tip_and_no_entities_honesty(self) -> None:
        from backend.services.semantic.bundle.links import BunLinksStage

        # b0 has a sharp protruding tail spike at (0.72, 0.36); b1 is a smooth rectangle (no tail)
        b0_poly = [
            [0.60, 0.08],
            [0.82, 0.08],
            [0.82, 0.24],
            [0.74, 0.24],
            [0.72, 0.36],  # sharp tail tip pointing down
            [0.69, 0.24],
            [0.60, 0.24],
        ]
        b1_poly = [
            [0.12, 0.10],
            [0.36, 0.10],
            [0.36, 0.24],
            [0.12, 0.24],
        ]

        stage = BunLinksStage()
        unit = ExecutionUnit(
            unit_id="u-links-1",
            page_uid="u-links-1",
            content_sha256="5" * 64,
            inputs={
                "bun.layout": {
                    "panels": [
                        {"panel_id": "p0", "bbox": [0.52, 0.05, 0.96, 0.85]},
                        {"panel_id": "p1", "bbox": [0.05, 0.05, 0.48, 0.85]},
                    ],
                    "balloons": [
                        {"balloon_id": "b0", "bbox": [0.60, 0.08, 0.82, 0.36], "polygon": b0_poly},
                        {"balloon_id": "b1", "bbox": [0.12, 0.10, 0.36, 0.24], "polygon": b1_poly},
                    ],
                    "faces": [],
                    "bodies": [],
                    "component_modes": {"layout": "heuristic", "faces": "unavailable", "bodies": "unavailable"},
                },
                "bun.order": {
                    "reading_direction": "rtl",
                    "panels": [
                        {"panel_id": "p0", "order": 0, "bbox": [0.52, 0.05, 0.96, 0.85]},
                        {"panel_id": "p1", "order": 1, "bbox": [0.05, 0.05, 0.48, 0.85]},
                    ],
                    "balloons": [
                        {
                            "balloon_id": "b0",
                            "panel_id": "p0",
                            "intra_order": 0,
                            "bbox": [0.60, 0.08, 0.82, 0.36],
                            "polygon": b0_poly,
                        },
                        {
                            "balloon_id": "b1",
                            "panel_id": "p1",
                            "intra_order": 0,
                            "bbox": [0.12, 0.10, 0.36, 0.24],
                            "polygon": b1_poly,
                        },
                    ],
                },
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "bbox": [0.63, 0.11, 0.79, 0.20],
                            "role": "speech",
                            "normalized": "Watch out!",
                            "is_essential_text": True,
                        },
                        {
                            "text_id": "t_margin",
                            "bbox": [0.10, 0.91, 0.40, 0.97],
                            "role": "narration",
                            "normalized": "Next issue preview",
                            "is_essential_text": False,
                        },
                    ]
                },
            },
        )

        res = [r async for r in stage.run([unit], {})][0]
        self.assertEqual(stage.validate(res), [])

        # Unassigned text outside all panels MUST retain panel_id=None (`06 §3` #2)
        by_tid = {t["text_id"]: t for t in res.payload["text_elements"]}
        self.assertEqual(by_tid["t0"]["panel_id"], "p0")
        self.assertEqual(by_tid["t0"]["balloon_id"], "b0")
        self.assertIsNone(by_tid["t_margin"]["panel_id"])
        self.assertIsNone(by_tid["t_margin"]["balloon_id"])

        # Tail tip found on spiky b0, None on smooth rectangular b1
        by_bid = {b["balloon_id"]: b for b in res.payload["balloons"]}
        self.assertIsNotNone(by_bid["b0"]["tail_tip"])
        self.assertAlmostEqual(by_bid["b0"]["tail_tip"][0], 0.72, delta=0.03)
        self.assertAlmostEqual(by_bid["b0"]["tail_tip"][1], 0.36, delta=0.03)
        self.assertIsNone(by_bid["b1"]["tail_tip"])

        # Honest empty speaker links when entities are unavailable
        sp = {s["text_id"]: s for s in res.payload["graph_edges"]["text_to_speaker"]}
        self.assertEqual(sp["t0"]["method"], "unavailable_no_entities")
        self.assertEqual(sp["t0"]["speaker_candidates"], [])

    @pytest.mark.stage("bun.links")
    async def test_bun_links_top3_speaker_candidates_with_entities(self) -> None:
        from backend.services.semantic.bundle.links import BunLinksStage

        b0_poly = [
            [0.60, 0.08],
            [0.82, 0.08],
            [0.82, 0.22],
            [0.74, 0.22],
            [0.76, 0.35],  # tail pointing toward e_hero at right-bottom of p0
            [0.69, 0.22],
            [0.60, 0.22],
        ]
        stage = BunLinksStage()
        unit = ExecutionUnit(
            unit_id="u-links-spk",
            page_uid="u-links-spk",
            content_sha256="6" * 64,
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": [{"balloon_id": "b0", "bbox": [0.60, 0.08, 0.82, 0.35], "polygon": b0_poly}],
                    "faces": [
                        {"entity_id": "e_hero", "panel_id": "p0", "bbox": [0.70, 0.42, 0.88, 0.65]},
                        {"entity_id": "e_side", "panel_id": "p0", "bbox": [0.10, 0.45, 0.28, 0.68]},
                    ],
                    "bodies": [],
                    "component_modes": {"layout": "model", "faces": "model", "bodies": "unavailable"},
                },
                "bun.order": {
                    "reading_direction": "rtl",
                    "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": [
                        {
                            "balloon_id": "b0",
                            "panel_id": "p0",
                            "intra_order": 0,
                            "bbox": [0.60, 0.08, 0.82, 0.35],
                            "polygon": b0_poly,
                        }
                    ],
                },
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "bbox": [0.63, 0.10, 0.79, 0.20],
                            "role": "speech",
                            "normalized": "Let us go!",
                            "is_essential_text": True,
                        }
                    ]
                },
            },
        )

        res = [r async for r in stage.run([unit], {})][0]
        sp_entry = res.payload["graph_edges"]["text_to_speaker"][0]
        self.assertEqual(sp_entry["method"], "tail_geometry_v1")
        self.assertEqual(sp_entry["speaker_id"], "e_hero")
        self.assertEqual(len(sp_entry["speaker_candidates"]), 3)
        self.assertEqual(sp_entry["speaker_candidates"][0]["target"], "e_hero")
        self.assertFalse(sp_entry["ambiguous"])

    @pytest.mark.stage("bun.links")
    async def test_bun_links_honest_proximity_method_when_tails_unavailable_and_ambiguity_flag(self) -> None:
        from backend.services.semantic.bundle.links import BunLinksStage

        stage = BunLinksStage()
        # Smooth 4-point rectangle balloon (no tail!) -> method MUST be proximity_v1, NEVER tail_geometry_v1!
        unit = ExecutionUnit(
            unit_id="u-links-prox",
            page_uid="u-links-prox",
            content_sha256="a" * 64,
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": [{"balloon_id": "b0", "bbox": [0.40, 0.10, 0.60, 0.25]}],
                    "faces": [
                        {"entity_id": "f_near", "panel_id": "p0", "bbox": [0.45, 0.28, 0.58, 0.42]},
                        {"entity_id": "f_far", "panel_id": "p0", "bbox": [0.06, 0.70, 0.18, 0.85]},
                    ],
                    "bodies": [],
                    "component_modes": {"layout": "model", "faces": "model", "bodies": "unavailable"},
                },
                "bun.order": {
                    "reading_direction": "rtl",
                    "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": [
                        {"balloon_id": "b0", "panel_id": "p0", "intra_order": 0, "bbox": [0.40, 0.10, 0.60, 0.25]}
                    ],
                },
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t0", "bbox": [0.42, 0.12, 0.58, 0.22], "role": "speech", "normalized": "Hey!"}
                    ]
                },
            },
        )
        res = [r async for r in stage.run([unit], {})][0]
        sp = res.payload["graph_edges"]["text_to_speaker"][0]
        self.assertEqual(sp["method"], "proximity_v1")
        self.assertEqual(sp["speaker_id"], "f_near")
        self.assertFalse(sp["ambiguous"])
        self.assertGreater(sp["speaker_candidates"][0]["score"] - sp["speaker_candidates"][1]["score"], 0.05)

        # Symmetrical equidistant faces -> ambiguous=True and speaker_id=None
        unit_tie = ExecutionUnit(
            unit_id="u-links-tie",
            page_uid="u-links-tie",
            content_sha256="b" * 64,
            inputs={
                "bun.layout": {
                    "panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": [{"balloon_id": "b0", "bbox": [0.40, 0.10, 0.60, 0.25]}],
                    "faces": [
                        {"entity_id": "f_a", "panel_id": "p0", "bbox": [0.45, 0.35, 0.55, 0.45]},
                        {"entity_id": "f_b", "panel_id": "p0", "bbox": [0.45, 0.35, 0.55, 0.45]},
                    ],
                    "bodies": [],
                },
                "bun.order": {
                    "reading_direction": "rtl",
                    "panels": [{"panel_id": "p0", "order": 0, "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "balloons": [
                        {"balloon_id": "b0", "panel_id": "p0", "intra_order": 0, "bbox": [0.40, 0.10, 0.60, 0.25]}
                    ],
                },
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t0", "bbox": [0.42, 0.12, 0.58, 0.22], "role": "speech", "normalized": "Who?"}
                    ]
                },
            },
        )
        res_tie = [r async for r in stage.run([unit_tie], {})][0]
        sp_tie = res_tie.payload["graph_edges"]["text_to_speaker"][0]
        self.assertTrue(sp_tie["ambiguous"])
        self.assertIsNone(sp_tie["speaker_id"])

    @pytest.mark.stage("bun.assemble")
    async def test_bun_assemble_persists_bundle_and_enforces_all_5_invariants(self) -> None:
        from backend.services.semantic.bundle.assemble import BunAssembleStage
        from backend.services.semantic.bundle.links import BunLinksStage
        from backend.services.semantic.bundle.validator import validate_page_bundle

        db = InMemoryAsyncDB()
        links_stage = BunLinksStage()
        links_unit = ExecutionUnit(
            unit_id="page-b1",
            page_uid="page-b1",
            content_sha256="7" * 64,
            inputs={
                "bun.layout": {
                    "panels": [
                        {"panel_id": "p0", "bbox": [0.52, 0.04, 0.96, 0.45]},
                        {"panel_id": "p1", "bbox": [0.04, 0.04, 0.48, 0.45]},
                    ],
                    "balloons": [{"balloon_id": "b0", "bbox": [0.60, 0.08, 0.82, 0.22]}],
                    "faces": [],
                    "bodies": [],
                    "component_modes": {"layout": "heuristic", "faces": "unavailable", "bodies": "unavailable"},
                },
                "bun.order": {
                    "reading_direction": "rtl",
                    "panels": [
                        {"panel_id": "p0", "order": 0, "bbox": [0.52, 0.04, 0.96, 0.45]},
                        {"panel_id": "p1", "order": 1, "bbox": [0.04, 0.04, 0.48, 0.45]},
                    ],
                    "balloons": [
                        {"balloon_id": "b0", "panel_id": "p0", "intra_order": 0, "bbox": [0.60, 0.08, 0.82, 0.22]}
                    ],
                },
                "txt.ocr": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "bbox": [0.62, 0.10, 0.80, 0.20],
                            "role": "speech",
                            "normalized": "Hello!",
                            "is_essential_text": True,
                        }
                    ]
                },
            },
        )
        links_res = [r async for r in links_stage.run([links_unit], {})][0]

        assemble_stage = BunAssembleStage()
        asm_unit = ExecutionUnit(
            unit_id="page-b1",
            page_uid="page-b1",
            content_sha256="7" * 64,
            idempotency_key="8" * 64,
            inputs={
                "bun.layers": {
                    "reading_direction": "rtl",
                    "is_double_spread": False,
                    "geometry": {
                        "orig_w": 1120,
                        "orig_h": 1600,
                        "canonical_target": [1024, 1024],
                        "affine_letterbox": {"scale": 0.64, "pad_x": 153.6, "pad_y": 0.0, "pad_gray": 255},
                        "histogram_calibration": {"p_low": 20.0, "p_high": 240.0, "applied": False},
                        "median_stroke_width_px": 2.1,
                    },
                    "assets": {
                        "text_mask": {"key": "semantic/layers/77/tm.png", "sha256": "a" * 64},
                        "clean_art_lite": {"key": "semantic/layers/77/ca.webp", "sha256": "b" * 64},
                        "lineart": {"key": "semantic/layers/77/la.webp", "sha256": "c" * 64},
                        "screentone_map": {"key": "semantic/layers/77/sm.png", "sha256": "d" * 64},
                    },
                    "panel_artistic_signals": {
                        "p0": {
                            "dark_ink_ratio": 0.05,
                            "screentone_coverage_ratio": 0.12,
                            "screentone_mean_density": 0.25,
                            "line_complexity_density": 0.07,
                            "white_space_ratio": 0.72,
                        },
                        "p1": {
                            "dark_ink_ratio": 0.02,
                            "screentone_coverage_ratio": 0.03,
                            "screentone_mean_density": 0.18,
                            "line_complexity_density": 0.05,
                            "white_space_ratio": 0.83,
                        },
                    },
                },
                "bun.links": links_res.payload,
            },
        )
        asm_res = [r async for r in assemble_stage.run([asm_unit], {"db": db})][0]
        self.assertEqual(assemble_stage.validate(asm_res), [])

        saved_bundle = await db.sf_page_bundles.find_one({"idempotency_key": "8" * 64})
        self.assertIsNotNone(saved_bundle)
        self.assertEqual(saved_bundle["schema"], "sf-page-bundle/1")
        self.assertEqual(validate_page_bundle(saved_bundle), [])

        # Invariant 1: Invalid bbox coordinates
        bad1 = copy.deepcopy(saved_bundle)
        bad1["panels"][0]["bbox"] = [-0.1, 0.1, 0.5, 0.5]
        self.assertTrue(any(i.code == "BUNDLE_INVALID_BBOX" for i in validate_page_bundle(bad1)))

        # Invariant 2: Non-permutation panel order / dangling text panel_id
        bad2 = copy.deepcopy(saved_bundle)
        bad2["panels"][1]["order"] = 5
        bad2["text_elements"][0]["panel_id"] = "p_ghost"
        codes2 = {i.code for i in validate_page_bundle(bad2)}
        self.assertIn("BUNDLE_PANEL_ORDER_NOT_PERMUTATION", codes2)
        self.assertIn("BUNDLE_TEXT_DANGLING_PANEL", codes2)

        # Invariant 3: Over-segmentation guard (> 20 panels -> downgrades layout mode to heuristic + warning)
        many_panels_links = copy.deepcopy(links_res.payload)
        many_panels_links["component_modes"]["layout"] = "model"
        many_panels_links["panels"] = [
            {"panel_id": f"p{k}", "order": k, "bbox": [0.01, k * 0.03, 0.99, k * 0.03 + 0.02]} for k in range(24)
        ]
        many_unit = copy.deepcopy(asm_unit)
        many_unit.idempotency_key = "9" * 64
        many_unit.inputs["bun.links"] = many_panels_links
        many_res = [r async for r in assemble_stage.run([many_unit], {"db": db})][0]
        self.assertIn("OVER_SEGMENTED", many_res.quality.get("warnings", []))
        self.assertEqual(many_res.payload["bundle"]["component_modes"]["layout"], "heuristic")

        # Invariant 4: Incomplete component_modes / missing_components mismatch
        bad4 = copy.deepcopy(saved_bundle)
        del bad4["component_modes"]["faces"]
        self.assertTrue(any(i.code == "BUNDLE_COMPONENT_MODES_INCOMPLETE" for i in validate_page_bundle(bad4)))

        # Invariant 5: Dangling entity_id in text_to_speaker
        bad5 = copy.deepcopy(saved_bundle)
        bad5["graph_edges"]["text_to_speaker"] = [
            {
                "text_id": "t0",
                "speaker_id": "ghost_entity",
                "speaker_candidates": [{"target": "ghost_entity", "score": 0.9}],
                "method": "tail_geometry_v1",
            }
        ]
        self.assertTrue(any(i.code == "BUNDLE_SPEAKER_DANGLING_ENTITY" for i in validate_page_bundle(bad5)))
