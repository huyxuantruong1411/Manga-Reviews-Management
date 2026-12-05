"""AF-06 RED -> GREEN tests for evidence-first 07B vlm.page schema, validation, 25-entity cap, and MANGO-lite."""

from __future__ import annotations

import io
import unittest

from PIL import Image

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit
from backend.services.semantic.vlm.fake_backend import FakeVlmBackend
from backend.services.semantic.vlm.vlm_page import VlmPageStage


def _make_img(w: int = 320, h: int = 440) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (235, 235, 235)).save(buf, format="JPEG")
    return buf.getvalue()


class TestVlmPageSchema07BAndMangoLite(unittest.IsolatedAsyncioTestCase):
    def test_schema_order_evidence_first_and_atomic_claim_fields(self) -> None:
        from backend.services.semantic.vlm.schema import VLM_PAGE_JSON_SCHEMA

        props = list(VLM_PAGE_JSON_SCHEMA["properties"].keys())
        self.assertIn("reasoning_trace", props)
        self.assertIn("panels", props)
        self.assertIn("entities", props)
        self.assertIn("claims", props)
        # Evidence-first: reasoning_trace appears BEFORE panels and claims in both properties and required
        self.assertLess(props.index("reasoning_trace"), props.index("panels"))
        self.assertLess(props.index("reasoning_trace"), props.index("claims"))
        req = VLM_PAGE_JSON_SCHEMA["required"]
        self.assertIn("reasoning_trace", req)
        claim_props = VLM_PAGE_JSON_SCHEMA["properties"]["claims"]["items"]["properties"]
        for key in (
            "id",
            "type",
            "parent_id",
            "subject_ref",
            "predicate",
            "object",
            "panel_id",
            "box_refs",
            "verdict_hint",
        ):
            self.assertIn(key, claim_props)

    def test_validator_rejects_missing_trace_and_fabricated_som_ids_and_caps_25_entities(self) -> None:
        from backend.services.semantic.vlm.schema import (
            filter_claims_by_parent_verdict,
            normalize_and_validate_vlm_payload,
        )

        valid_marks = {"P1", "C1", "B1"}

        # 1. Missing reasoning_trace -> invalid
        no_trace = {
            "summary": "s",
            "panels": [{"panel_id": "P1", "caption": "ok"}],
            "entities": [{"entity_id": "C1", "role": "hero"}],
            "claims": [
                {
                    "id": "cl-1",
                    "type": "action",
                    "subject_ref": "C1",
                    "predicate": "running",
                    "panel_id": "P1",
                    "box_refs": ["C1"],
                }
            ],
            "speaker_links": [],
        }
        issues_no_trace = [i.code for i in normalize_and_validate_vlm_payload(no_trace, valid_marks)[1]]
        self.assertIn("VLM_MISSING_REASONING_TRACE", issues_no_trace)

        # 2. Fabricated SoM ID in evidence_refs or box_refs -> invalid
        fab_som = {
            "reasoning_trace": [{"step": "Saw C999", "evidence_refs": ["P1", "C999"]}],
            "panels": [{"panel_id": "P1", "caption": "ok"}],
            "entities": [{"entity_id": "C1", "role": "hero"}],
            "claims": [
                {
                    "id": "cl-1",
                    "type": "entity",
                    "subject_ref": "C1",
                    "predicate": "holding",
                    "object": "sword",
                    "panel_id": "P1",
                    "box_refs": ["B888"],
                }
            ],
            "speaker_links": [],
        }
        issues_fab = [i.code for i in normalize_and_validate_vlm_payload(fab_som, valid_marks)[1]]
        self.assertIn("VLM_INVALID_SOM_MARK", issues_fab)

        # 3. Unknown verdict_hint allows subject_ref="unknown" cleanly
        unk_ok = {
            "reasoning_trace": [{"step": "Off-panel voice", "evidence_refs": ["B1"]}],
            "panels": [{"panel_id": "P1", "caption": "dialogue"}],
            "entities": [],
            "claims": [
                {
                    "id": "cl-u",
                    "type": "relation",
                    "subject_ref": "unknown",
                    "predicate": "speaking",
                    "object": "B1",
                    "panel_id": "P1",
                    "box_refs": ["B1"],
                    "verdict_hint": "unknown",
                }
            ],
            "speaker_links": [],
        }
        _, issues_unk = normalize_and_validate_vlm_payload(unk_ok, valid_marks)
        self.assertEqual(issues_unk, [])

        # 4. >25 entities capped deterministically to 25 + orphan claims dropped
        many_marks = valid_marks | {f"C{i}" for i in range(1, 35)}
        many_ents = [{"entity_id": f"C{i}", "label": "person", "raw_conf": 1.0 - (i * 0.01)} for i in range(1, 32)]
        many_claims = [
            {
                "id": f"cl-{i}",
                "type": "entity",
                "subject_ref": f"C{i}",
                "predicate": "present",
                "panel_id": "P1",
                "box_refs": [f"C{i}"],
            }
            for i in range(1, 32)
        ]
        norm_many, issues_many = normalize_and_validate_vlm_payload(
            {
                "reasoning_trace": [{"step": "Crowded panel", "evidence_refs": ["P1"]}],
                "panels": [{"panel_id": "P1", "caption": "crowd"}],
                "entities": many_ents,
                "claims": many_claims,
                "speaker_links": [],
            },
            many_marks,
        )
        self.assertEqual(issues_many, [])
        self.assertEqual(len(norm_many["entities"]), 25)
        self.assertEqual(len(norm_many["claims"]), 25)
        self.assertIn("ENTITIES_CAPPED_25", norm_many.get("warnings") or [])

        # 5. Child claim skipped when parent rejected
        active, skipped = filter_claims_by_parent_verdict(
            [
                {"id": "p1", "type": "entity", "subject_ref": "C1", "predicate": "holding", "object": "sword"},
                {
                    "id": "c1",
                    "type": "attribute",
                    "parent_id": "p1",
                    "subject_ref": "C1",
                    "predicate": "color",
                    "object": "red",
                },
                {"id": "c2", "type": "action", "parent_id": "c1", "subject_ref": "C1", "predicate": "swinging"},
                {"id": "ok", "type": "expression", "subject_ref": "C1", "predicate": "angry"},
            ],
            rejected_ids={"p1"},
        )
        # Parent stays evaluable (its verdict is contradicted); descendants c1, c2 are skipped cleanly
        self.assertEqual([c["id"] for c in active], ["p1", "ok"])
        self.assertEqual(sorted(c["id"] for c in skipped), ["c1", "c2"])

    async def test_mango_lite_escalated_runs_per_panel_and_merges_with_global_marks(self) -> None:
        img = _make_img(400, 600)
        bundle = {
            "panels": [
                {"panel_id": "pan-1", "bbox_norm": [0.05, 0.05, 0.95, 0.45]},
                {"panel_id": "pan-2", "bbox_norm": [0.05, 0.50, 0.95, 0.95]},
            ],
            "entities": [
                {"entity_id": "ent-1", "panel_id": "pan-1", "bbox_norm": [0.15, 0.10, 0.45, 0.40]},
                {"entity_id": "ent-2", "panel_id": "pan-2", "bbox_norm": [0.20, 0.55, 0.55, 0.90]},
            ],
            "bubbles": [
                {"bubble_id": "bub-1", "panel_id": "pan-1", "bbox_norm": [0.60, 0.10, 0.90, 0.25]},
                {"bubble_id": "bub-2", "panel_id": "pan-2", "bbox_norm": [0.60, 0.55, 0.90, 0.70]},
            ],
        }

        def _per_panel_responder(req):
            if "pan-2" in req.page_uid:
                return {
                    "reasoning_trace": [{"step": "Panel 2 speaker", "evidence_refs": ["P1", "C1", "B1"]}],
                    "panels": [{"panel_id": "P1", "caption": "Second panel scene"}],
                    "entities": [{"entity_id": "C1", "role": "villain", "raw_conf": 0.9}],
                    "claims": [
                        {
                            "id": "cl-p2",
                            "type": "expression",
                            "subject_ref": "C1",
                            "predicate": "grinning",
                            "panel_id": "P1",
                            "box_refs": ["C1"],
                        }
                    ],
                    "speaker_links": [
                        {"bubble_mark": "B1", "speaker_mark": "C1", "addressee_mark": "PAGE", "raw_conf": 0.85}
                    ],
                }
            return {
                "reasoning_trace": [{"step": "Panel 1 speaker", "evidence_refs": ["P1", "C1", "B1"]}],
                "panels": [{"panel_id": "P1", "caption": "First panel scene"}],
                "entities": [{"entity_id": "C1", "role": "hero", "raw_conf": 0.95}],
                "claims": [
                    {
                        "id": "cl-p1",
                        "type": "action",
                        "subject_ref": "C1",
                        "predicate": "running",
                        "panel_id": "P1",
                        "box_refs": ["C1"],
                    }
                ],
                "speaker_links": [
                    {"bubble_mark": "B1", "speaker_mark": "C1", "addressee_mark": "PAGE", "raw_conf": 0.88}
                ],
            }

        fake_vlm = FakeVlmBackend(responder=_per_panel_responder)
        stage = VlmPageStage()
        unit = ExecutionUnit(
            unit_id="p-mango-1",
            page_uid="p-mango-1",
            image_bytes=img,
            inputs={"bun.assemble": bundle, "txt.ocr": {"lines": []}, "ctx.tags": {"top_tags": []}},
        )
        sem = SemanticSettings(vlm_backend="ollama", vlm_allow_external_upload=False)
        out = None
        async for item in stage.run(
            [unit],
            {"vlm_backend": fake_vlm, "sem_settings": sem, "escalated": True},
        ):
            out = item
        self.assertIsNotNone(out)
        # Backend invoked once per panel (2 panels = 2 calls)!
        self.assertEqual(len(fake_vlm.calls), 2)
        self.assertEqual(out.payload["mango_lite"]["used"], True)
        self.assertEqual(out.payload["mango_lite"]["panel_count"], 2)
        self.assertEqual(len(out.payload["panels"]), 2)
        # Remapped cleanly back to global page entity IDs ent-1 and ent-2
        subj_ids = {c["subject_id"] for c in out.payload["claims"]}
        self.assertEqual(subj_ids, {"ent-1", "ent-2"})
        lnk_speakers = {lk["bubble_id"]: lk["speaker_entity_id"] for lk in out.payload["speaker_links"]}
        self.assertEqual(lnk_speakers, {"bub-1": "ent-1", "bub-2": "ent-2"})
