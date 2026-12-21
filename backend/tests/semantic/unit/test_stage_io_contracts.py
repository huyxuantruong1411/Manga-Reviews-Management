"""Machine-checked inter-stage I/O contract tests & real-shape fixture validation (`RD-10`)."""

from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path

from backend.services.semantic.registry.stage_registry import load_stage_registry
from backend.services.semantic.stages import ensure_builtin_stages_registered
from backend.services.semantic.stages.base import _STAGE_RUNNERS, ExecutionUnit, UnitResult
from backend.services.semantic.stages.io_contracts import (
    STAGE_INPUT_READS,
    STAGE_OUTPUT_SCHEMAS,
    schema_has_path,
    validate_stage_io_contracts,
)

REAL_SHAPES_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "semantic" / "real_shapes"


class StageIoContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        ensure_builtin_stages_registered(force_reload=True)

    def test_all_41_stages_have_valid_io_contracts_and_no_undeclared_ast_reads(self) -> None:
        reg = load_stage_registry()
        self.assertEqual(len(reg.list_stages()), 41)
        # Registry DAG must remain acyclic
        reg.topological_sort([s.key for s in reg.list_stages()], include_uses=False)

        errors = validate_stage_io_contracts(stage_registry=reg, runners=_STAGE_RUNNERS)
        self.assertEqual(errors, [], "Inter-stage I/O contract violations:\n" + "\n".join(errors))

        # Verify every registered runner exposes OUTPUT_SCHEMA and INPUT_READS attributes
        for spec in reg.list_stages():
            runner = _STAGE_RUNNERS[spec.key]
            self.assertIsInstance(getattr(runner, "OUTPUT_SCHEMA", None), dict, f"{spec.key} missing OUTPUT_SCHEMA")
            self.assertIsInstance(getattr(runner, "INPUT_READS", None), dict, f"{spec.key} missing INPUT_READS")

    def test_renaming_producer_key_breaks_consumer_contract(self) -> None:
        reg = load_stage_registry()

        # Deliberately rename `texts` in `txt.ocr` -> consumer stages (`rag.page_doc`, `txt.embed`, ...) MUST fail
        mutated_schemas = copy.deepcopy(STAGE_OUTPUT_SCHEMAS)
        mutated_schemas["txt.ocr"]["renamed_texts"] = mutated_schemas["txt.ocr"].pop("texts")
        errors = validate_stage_io_contracts(
            stage_registry=reg,
            runners=_STAGE_RUNNERS,
            output_schemas=mutated_schemas,
            input_reads=STAGE_INPUT_READS,
        )
        self.assertTrue(
            any("[rag.page_doc]" in e and "txt.ocr.texts" in e for e in errors),
            f"Expected rag.page_doc failure when txt.ocr.texts renamed, got: {errors}",
        )

        # Deliberately rename `hands_free` in `chr.pose` -> `qa.vlm_consistency` MUST fail
        mutated_pose = copy.deepcopy(STAGE_OUTPUT_SCHEMAS)
        mutated_pose["chr.pose"]["characters"]["[]"].pop("hands_free")
        pose_errors = validate_stage_io_contracts(
            stage_registry=reg,
            runners=_STAGE_RUNNERS,
            output_schemas=mutated_pose,
            input_reads=STAGE_INPUT_READS,
        )
        self.assertTrue(
            any("[qa.vlm_consistency]" in e and "hands_free" in e for e in pose_errors),
            f"Expected qa.vlm_consistency failure when chr.pose hands_free removed, got: {pose_errors}",
        )

    def test_real_shape_fixtures_match_producer_schemas_and_contain_no_raw_paths(self) -> None:
        fixtures = sorted(REAL_SHAPES_DIR.glob("*.json"))
        self.assertGreaterEqual(len(fixtures), 20, "Expected scrubbed real-shape fixtures from extract_real_shapes.py")
        for fpath in fixtures:
            stage_key = fpath.stem
            self.assertIn(stage_key, STAGE_OUTPUT_SCHEMAS, f"Unexpected real-shape fixture {stage_key}")
            payload = json.loads(fpath.read_text(encoding="utf-8"))
            self.assertIsInstance(payload, dict)
            schema = STAGE_OUTPUT_SCHEMAS[stage_key]
            for top_key in payload:
                self.assertTrue(
                    schema_has_path(schema, top_key),
                    f"Real-shape fixture {stage_key}.json has key '{top_key}' missing from OUTPUT_SCHEMA",
                )
            raw_txt = fpath.read_text(encoding="utf-8")
            self.assertNotIn("6aa56bcc357b828efcc01d9e", raw_txt, "Private manga_id leaked into fixture")
            self.assertNotIn("6abe554c566df292d1ae7563", raw_txt, "Private chapter_id leaked into fixture")


class DownstreamStagesWithRealShapeFixturesTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        ensure_builtin_stages_registered(force_reload=True)

    def _load(self, stage_key: str) -> dict:
        return json.loads((REAL_SHAPES_DIR / f"{stage_key}.json").read_text(encoding="utf-8"))

    async def test_rag_page_doc_and_txt_affect_and_cin_shot_angle_consume_real_shape_fixtures(self) -> None:
        from backend.services.semantic.stages.base import get_stage_runner

        rag_runner = get_stage_runner("rag.page_doc")
        assert rag_runner is not None
        rag_unit = ExecutionUnit(
            unit_id="rs-1",
            page_uid="00000000-0000-0000-0000-000000000001",
            inputs={
                "txt.ocr": self._load("txt.ocr"),
                "txt.embed": self._load("txt.embed"),
                "bun.order": self._load("bun.order"),
                "bun.links": self._load("bun.links"),
                "ctx.tags": self._load("ctx.tags"),
                "txt.sfx": self._load("txt.sfx"),
            },
        )
        rag_res = [r async for r in rag_runner.run([rag_unit], {})][0]
        self.assertIsInstance(rag_res, UnitResult)
        assert isinstance(rag_res, UnitResult)
        self.assertTrue(rag_res.payload["doc_text"].strip())

        affect_runner = get_stage_runner("txt.affect")
        assert affect_runner is not None
        aff_unit = ExecutionUnit(
            unit_id="rs-2",
            page_uid="00000000-0000-0000-0000-000000000001",
            inputs={
                "txt.ocr": self._load("txt.ocr"),
                "txt.bubble_type": self._load("txt.bubble_type"),
                "chr.emotion_manpu": self._load("chr.emotion_manpu"),
                "bun.assemble": self._load("bun.assemble"),
            },
        )
        aff_res = [r async for r in affect_runner.run([aff_unit], {})][0]
        self.assertIsInstance(aff_res, UnitResult)
        assert isinstance(aff_res, UnitResult)
        self.assertGreater(len(aff_res.payload["utterances"]), 0)

        shot_runner = get_stage_runner("cin.shot_angle")
        assert shot_runner is not None
        shot_unit = ExecutionUnit(
            unit_id="rs-3",
            page_uid="00000000-0000-0000-0000-000000000001",
            inputs={
                "bun.assemble": self._load("bun.assemble"),
                "ctx.tags": self._load("ctx.tags"),
            },
        )
        shot_res = [r async for r in shot_runner.run([shot_unit], {})][0]
        self.assertIsInstance(shot_res, UnitResult)
        assert isinstance(shot_res, UnitResult)
        self.assertGreater(len(shot_res.payload["panels"]), 0)


if __name__ == "__main__":
    unittest.main()
