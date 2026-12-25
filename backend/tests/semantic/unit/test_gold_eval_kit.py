"""Unit and API tests for Golden Set CSV templates, scoring metrics & `sf_eval_runs` (`NX-03`)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.routers.semantic import router as semantic_router
from backend.services.semantic.evaluation.gold_csv_service import GoldCsvService
from scripts.semantic.make_gold_template import generate_gold_templates
from scripts.semantic.score_gold import (
    cer,
    score_emotion,
    score_gold_datasets,
    score_panels,
    score_speaker,
    score_text,
    wer,
    wilson_ci95,
)


class _InMemoryCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = list(docs)

    def sort(self, field: str, direction: int) -> "_InMemoryCursor":
        self._docs.sort(key=lambda d: str(d.get(field) or ""), reverse=(direction < 0))
        return self

    def limit(self, n: int) -> "_InMemoryCursor":
        self._docs = self._docs[:n]
        return self

    async def to_list(self, length: int = 1000) -> list[dict[str, Any]]:
        return [dict(d) for d in self._docs[:length]]


class _InMemoryCollection:
    def __init__(self) -> None:
        self.docs: list[dict[str, Any]] = []

    def _matches(self, doc: dict[str, Any], filt: dict[str, Any]) -> bool:
        for k, v in filt.items():
            if isinstance(v, dict) and "$in" in v:
                if doc.get(k) not in v["$in"]:
                    return False
            elif doc.get(k) != v:
                return False
        return True

    async def find_one(self, filt: dict[str, Any]) -> dict[str, Any] | None:
        for d in self.docs:
            if self._matches(d, filt):
                return dict(d)
        return None

    def find(self, filt: dict[str, Any] | None = None) -> _InMemoryCursor:
        filt = filt or {}
        return _InMemoryCursor([d for d in self.docs if self._matches(d, filt)])

    async def insert_one(self, doc: dict[str, Any]) -> None:
        self.docs.append(dict(doc))

    async def update_one(self, filt: dict[str, Any], update: dict[str, Any]) -> None:
        for i, d in enumerate(self.docs):
            if self._matches(d, filt):
                nxt = dict(d)
                nxt.update(update.get("$set") or {})
                self.docs[i] = nxt
                return

    async def count_documents(self, filt: dict[str, Any]) -> int:
        return sum(1 for d in self.docs if self._matches(d, filt))


class _InMemoryDb:
    def __init__(self) -> None:
        self.cols: dict[str, _InMemoryCollection] = {
            "sf_labels": _InMemoryCollection(),
            "sf_eval_runs": _InMemoryCollection(),
            "sf_exports": _InMemoryCollection(),
        }

    def __getitem__(self, name: str) -> _InMemoryCollection:
        return self.cols.setdefault(name, _InMemoryCollection())


def _sample_records() -> list[dict[str, Any]]:
    return [
        {
            "page": {"page_uid": "uid-1", "page_number": 1},
            "bundle": {
                "panels": [{"panel_id": "p0"}, {"panel_id": "p1"}, {"panel_id": "p2"}, {"panel_id": "p3"}],
                "graph_edges": {
                    "text_to_speaker": [
                        {
                            "text_id": "t0",
                            "speaker_id": "face_0",
                            "speaker_candidates": [
                                {"target": "face_0", "score": 0.8},
                                {"target": "face_1", "score": 0.15},
                                {"target": "OFFPANEL", "score": 0.05},
                            ],
                        }
                    ]
                },
            },
            "features": {
                "txt.ocr": {
                    "payload": {
                        "texts": [
                            {
                                "text_id": "t0",
                                "bbox": [0.1, 0.1, 0.3, 0.2],
                                "normalized": "HELLO WORID",
                            }
                        ]
                    }
                },
                "chr.emotion_manpu": {
                    "payload": {
                        "characters": [
                            {
                                "entity_id": "face_0",
                                "bbox": [0.2, 0.2, 0.4, 0.4],
                                "emotion": {"top_class": "happy", "probs": {"happy": 0.7, "neutral": 0.2}},
                            },
                            {
                                "entity_id": "face_1",
                                "bbox": [0.5, 0.2, 0.7, 0.4],
                                "emotion": {"top_class": "unknown", "probs": {"neutral": 0.3}},
                            },
                        ]
                    }
                },
            },
        }
    ]


class GoldEvalKitTests(unittest.TestCase):
    def test_exact_hand_calculated_metrics(self) -> None:
        # "HELLO WORLD" (11 chars) vs "HELLO WORID" (1 sub) -> 1/11
        self.assertAlmostEqual(cer("HELLO WORLD", "HELLO WORID"), 1.0 / 11.0, places=6)
        # Loose strips spaces & punct -> "HELLOWORLD" (10 chars) vs "HELLOWORID" -> 1/10
        self.assertAlmostEqual(cer("HELLO, WORLD!", "HELLO WORID", loose=True), 1.0 / 10.0, places=6)
        # WER: 2 words, 1 replaced -> 0.5
        self.assertAlmostEqual(wer("HELLO WORLD", "HELLO WORID"), 0.5, places=6)
        # Wilson CI95 bounds for 8/10
        lo, hi = wilson_ci95(8, 10)
        self.assertAlmostEqual(lo, 0.490163, places=4)
        self.assertAlmostEqual(hi, 0.943318, places=4)

        p_res = score_panels(
            [
                {"page_uid": "u1", "predicted_panels": "4", "gold_panels": "4"},
                {"page_uid": "u2", "predicted_panels": "5", "gold_panels": "3"},
            ]
        )
        assert p_res is not None
        self.assertEqual(p_res["n"], 2)
        self.assertEqual(p_res["exact"], 0.5)
        self.assertEqual(p_res["mae"], 1.0)
        self.assertEqual(p_res["over"], 1)

        t_res = score_text(
            [
                {
                    "page_number": "1",
                    "page_uid": "u1",
                    "text_id": "t0",
                    "predicted_text": "HELLO WORID",
                    "gold_text": "HELLO WORLD",
                },
                {
                    "page_number": "1",
                    "page_uid": "u1",
                    "text_id": "t1",
                    "predicted_text": "NOISE",
                    "gold_text": "NOISE",
                    "gold_is_not_text(1)": "1",
                },
            ]
        )
        assert t_res is not None
        self.assertEqual(t_res["n"], 1)
        self.assertAlmostEqual(t_res["cer"], 1.0 / 11.0, places=5)
        self.assertAlmostEqual(t_res["wer"], 0.5, places=5)

        e_res = score_emotion(
            [
                {"page_uid": "u1", "entity_id": "f0", "predicted_top_class": "happy", "gold_emotion": "happy"},
                {"page_uid": "u1", "entity_id": "f1", "predicted_top_class": "angry", "gold_emotion": "happy"},
                {"page_uid": "u1", "entity_id": "f2", "predicted_top_class": "unknown", "gold_emotion": "sad"},
                {"page_uid": "u1", "entity_id": "f3", "predicted_top_class": "happy", "gold_emotion": "unclear"},
            ]
        )
        assert e_res is not None
        self.assertEqual(e_res["n_labeled"], 3)
        self.assertEqual(e_res["unclear_gold"], 1)
        self.assertAlmostEqual(e_res["accuracy_on_non_unknown"], 0.5, places=6)
        self.assertAlmostEqual(e_res["majority_class_baseline"], 2.0 / 3.0, places=6)
        self.assertAlmostEqual(e_res["delta_over_baseline"], 0.5 - (2.0 / 3.0), places=6)

        s_res = score_speaker(
            [
                {
                    "page_uid": "u1",
                    "text_id": "t0",
                    "predicted_top1": "face_0",
                    "candidates_top3": "face_0:0.80;face_1:0.20",
                    "gold_speaker": "face_1",
                },
                {
                    "page_uid": "u1",
                    "text_id": "t1",
                    "predicted_top1": "face_0",
                    "candidates_top3": "face_0:0.90",
                    "gold_speaker": "UNKNOWN",
                },
            ]
        )
        assert s_res is not None
        self.assertEqual(s_res["n"], 1)
        self.assertEqual(s_res["top1"], 0.0)
        self.assertEqual(s_res["top3"], 1.0)

    def test_generate_gold_templates_creates_all_csvs(self) -> None:
        recs = _sample_records()
        with tempfile.TemporaryDirectory() as td:
            rec_path = Path(td) / "records.jsonl"
            out_dir = Path(td) / "gold"
            rec_path.write_text("\n".join(json.dumps(r) for r in recs), encoding="utf-8")
            counts = generate_gold_templates(rec_path, out_dir, sample_n=5, seed=42)
            self.assertEqual(counts["pages"], 1)
            for fname in (
                "gold_pages.csv",
                "gold_texts.csv",
                "gold_faces.csv",
                "gold_speakers.csv",
                "README_gold.txt",
            ):
                self.assertTrue((out_dir / fname).is_file(), f"Missing {fname}")


class GoldCsvServiceAndApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_import_upsert_split_isolation_and_score_persistence(self) -> None:
        db = _InMemoryDb()
        svc = GoldCsvService(db=db)
        csv_text = (
            "page_number,page_uid,predicted_panels,gold_panels,notes\n1,uid-1,4,4,exact\n2,uid-2,3,,blank should skip\n"
        )
        r1 = await svc.import_csv(label_type="gold_panels", csv_text=csv_text, split="evaluation", annotator="u1")
        self.assertEqual(r1["imported"], 1)
        self.assertEqual(r1["updated"], 0)
        self.assertEqual(r1["skipped_empty"], 1)

        # Re-importing updates idempotently without duplicating
        r2 = await svc.import_csv(
            label_type="gold_panels",
            csv_text="page_number,page_uid,predicted_panels,gold_panels,notes\n1,uid-1,4,5,revised\n",
            split="evaluation",
        )
        self.assertEqual(r2["imported"], 0)
        self.assertEqual(r2["updated"], 1)
        self.assertEqual(r2["total_for_type"], 1)

        # Calibration split is isolated from evaluation scoring
        await svc.import_csv(
            label_type="gold_panels",
            csv_text="page_number,page_uid,predicted_panels,gold_panels,notes\n1,uid-1,4,99,cal\n",
            split="calibration",
        )
        ev = await svc.score_export(export_id="exp-test", split="evaluation", records=_sample_records())
        self.assertTrue(ev["eval_id"].startswith("eval-"))
        self.assertEqual(ev["metrics"]["panels"]["mae"], 1.0)
        runs = await svc.list_eval_runs(export_id="exp-test")
        self.assertEqual(len(runs), 1)

        # Pure dataset helper matches directly
        direct = score_gold_datasets(_sample_records(), {"gold_panels": [{"page_uid": "uid-1", "gold_panels": "4"}]})
        self.assertEqual(direct["panels"]["exact"], 1.0)

    def test_router_validation_and_endpoints(self) -> None:
        db = _InMemoryDb()
        app = FastAPI()
        app.include_router(semantic_router)
        with (
            patch("backend.routers.semantic.get_db_safe", return_value=db),
            patch("backend.routers.semantic.settings.semantic_enabled", True),
        ):
            client = TestClient(app)
            bad = client.post(
                "/api/semantic/qa/gold/import-csv",
                json={"label_type": "invalid_type", "csv_text": "a,b\n1,2"},
            )
            self.assertEqual(bad.status_code, 422)

            bad_hdr = client.post(
                "/api/semantic/qa/gold/import-csv",
                json={"label_type": "gold_panels", "csv_text": "foo,bar\n1,2"},
            )
            self.assertEqual(bad_hdr.status_code, 422)

            ok_imp = client.post(
                "/api/semantic/qa/gold/import-csv",
                json={
                    "label_type": "gold_panels",
                    "csv_text": "page_number,page_uid,predicted_panels,gold_panels\n1,uid-1,4,4\n",
                },
            )
            self.assertEqual(ok_imp.status_code, 200)
            self.assertEqual(ok_imp.json()["imported"], 1)

            runs = client.get("/api/semantic/qa/gold/eval-runs")
            self.assertEqual(runs.status_code, 200)
            self.assertEqual(runs.json()["total"], 0)
