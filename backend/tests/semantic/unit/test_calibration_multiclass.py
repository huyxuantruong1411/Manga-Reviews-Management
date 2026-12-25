"""Unit tests for multiclass temperature+prior calibration, promotion gate & manpu parity (`NX-04`/`NX-10`)."""

from __future__ import annotations

import unittest
from typing import Any

import numpy as np

from backend.services.semantic.qa.calibration import (
    compute_ece,
    compute_nll,
)
from backend.services.semantic.qa.qa_service import QaService


class _FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = list(docs)

    def sort(self, field: str, direction: int) -> "_FakeCursor":
        self._docs.sort(key=lambda d: str(d.get(field) or ""), reverse=(direction < 0))
        return self

    def limit(self, n: int) -> "_FakeCursor":
        self._docs = self._docs[:n]
        return self

    async def to_list(self, length: int = 1000) -> list[dict[str, Any]]:
        return [dict(d) for d in self._docs[:length]]


class _FakeCol:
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

    def find(self, filt: dict[str, Any] | None = None) -> _FakeCursor:
        filt = filt or {}
        return _FakeCursor([d for d in self.docs if self._matches(d, filt)])

    async def count_documents(self, filt: dict[str, Any]) -> int:
        return sum(1 for d in self.docs if self._matches(d, filt))

    async def insert_one(self, doc: dict[str, Any]) -> None:
        self.docs.append(dict(doc))

    async def update_many(self, filt: dict[str, Any], update: dict[str, Any]) -> None:
        for i, d in enumerate(self.docs):
            if self._matches(d, filt):
                nxt = dict(d)
                nxt.update(update.get("$set") or {})
                self.docs[i] = nxt


class _FakeDb:
    def __init__(self) -> None:
        self.cols: dict[str, _FakeCol] = {
            "sf_labels": _FakeCol(),
            "sf_features": _FakeCol(),
            "sf_calibration_tables": _FakeCol(),
        }

    def __getitem__(self, name: str) -> _FakeCol:
        return self.cols.setdefault(name, _FakeCol())


class MulticlassCalibrationTests(unittest.IsolatedAsyncioTestCase):
    def test_multiclass_temperature_prior_improves_biased_logits(self) -> None:
        from backend.services.semantic.qa.calibration import (
            MulticlassTemperaturePriorScaler,
            should_promote_calibration_tier,
        )

        rng = np.random.default_rng(7)
        n = 240
        y = rng.integers(0, 4, size=n)
        # Overconfident + strongly biased toward class 3 (simulating disgusted bias)
        logits = rng.normal(0.0, 0.5, size=(n, 4))
        logits[np.arange(n), y] += 2.2
        logits[:, 3] += 2.8
        logits *= 2.0

        def _softmax(z: np.ndarray) -> np.ndarray:
            sh = z - np.max(z, axis=1, keepdims=True)
            ex = np.exp(sh)
            return ex / np.sum(ex, axis=1, keepdims=True)

        p_before = _softmax(logits)
        nll_before = compute_nll(p_before, y)
        ece_before = compute_ece(p_before, y)

        scaler = MulticlassTemperaturePriorScaler().fit(logits[:160], y[:160])
        p_after = scaler.transform(logits[160:])
        self.assertTrue(np.allclose(np.sum(p_after, axis=1), 1.0, atol=1e-5))
        self.assertLess(compute_nll(p_after, y[160:]), nll_before)
        self.assertLess(compute_ece(p_after, y[160:]), ece_before)
        self.assertGreater(scaler.temperature, 0.0)
        self.assertEqual(len(scaler.bias), 4)

        # Tier promotion gate requires n_heldout >= 30 and ece_after <= 0.05
        self.assertEqual(should_promote_calibration_tier(0.04, 30), ("T0", "calibrated"))
        self.assertEqual(should_promote_calibration_tier(0.04, 15), ("T0_UNCALIBRATED", "uncalibrated"))
        self.assertEqual(should_promote_calibration_tier(0.08, 60), ("T0_UNCALIBRATED", "uncalibrated"))

    async def test_fit_calibration_from_gold_labels_enforces_min_samples_and_split(self) -> None:
        db = _FakeDb()
        svc = QaService(db=db)

        # Fewer than 20 samples must raise honestly
        with self.assertRaises(ValueError):
            await svc.fit_calibration_from_gold_labels(stage_key="txt.bubble_type")

        # Populate 30 calibration + 30 evaluation synthetic labels (in test only, never live DB!)
        for i in range(60):
            split = "calibration" if i < 30 else "evaluation"
            correct = i % 3 != 0
            uid = f"p-{i}"
            db["sf_labels"].docs.append(
                {
                    "label_type": "gold_panels",
                    "split": split,
                    "page_uid": uid,
                    "item_key": "page",
                    "payload": {"gold_panels": "4" if correct else "5"},
                }
            )
            db["sf_features"].docs.append(
                {
                    "page_uid": uid,
                    "stage_key": "bun.layout",
                    "publish_state": "published",
                    "quality": {"raw_conf": 0.9 if correct else 0.75},
                    "payload": {"panels": [{"panel_id": f"k{j}"} for j in range(4)]},
                }
            )

        res = await svc.fit_calibration_from_gold_labels(
            stage_key="bun.layout",
            label_type="gold_panels",
            method="temperature",
        )
        self.assertEqual(res["eval_split_source"], "evaluation")
        self.assertEqual(res["n_samples"], 30)
        self.assertEqual(res["n_heldout"], 30)
        self.assertIn("promoted_tier", res)
        self.assertEqual(len(db["sf_calibration_tables"].docs), 1)

    def test_tag_to_manpu_map_parity(self) -> None:
        import sys
        from pathlib import Path

        from backend.services.semantic.stages.chr_stages import TAG_TO_MANPU_MAP as BACKEND_MAP

        rt_root = str(Path(__file__).resolve().parents[4] / "services" / "semantic-runtime")
        if rt_root not in sys.path:
            sys.path.insert(0, rt_root)
        from semantic_rt.stages.siglip2 import TAG_TO_MANPU_MAP as RT_MAP

        self.assertEqual(BACKEND_MAP, RT_MAP)
        self.assertGreaterEqual(len(BACKEND_MAP), 15)

    async def test_fit_calibration_emotion_and_speaker_branches(self) -> None:
        db = _FakeDb()
        svc = QaService(db=db)
        classes = ("neutral", "happy", "sad", "angry", "surprised", "scared", "disgusted", "embarrassed")
        for i in range(40):
            split = "calibration" if i < 25 else "evaluation"
            uid = f"emo-{i}"
            target = classes[i % 4]
            probs = {c: (0.65 if c == "disgusted" else 0.05) for c in classes}
            probs[target] = 0.25 if target != "disgusted" else 0.65
            tot = sum(probs.values())
            probs = {c: v / tot for c, v in probs.items()}
            db["sf_labels"].docs.append(
                {
                    "label_type": "gold_emotion",
                    "split": split,
                    "page_uid": uid,
                    "item_key": "face_0",
                    "payload": {"gold_emotion": target, "entity_id": "face_0"},
                }
            )
            db["sf_features"].docs.append(
                {
                    "page_uid": uid,
                    "stage_key": "chr.emotion_manpu",
                    "publish_state": "published",
                    "payload": {"characters": [{"entity_id": "face_0", "emotion": {"probs": probs}}]},
                }
            )
            spk_uid = f"spk-{i}"
            pred_spk = "face_0" if i % 2 == 0 else "face_1"
            db["sf_labels"].docs.append(
                {
                    "label_type": "gold_speaker",
                    "split": split,
                    "page_uid": spk_uid,
                    "item_key": "t0",
                    "payload": {"gold_speaker": "face_0", "text_id": "t0"},
                }
            )
            db["sf_features"].docs.append(
                {
                    "page_uid": spk_uid,
                    "stage_key": "bun.links",
                    "publish_state": "published",
                    "payload": {
                        "graph_edges": {
                            "text_to_speaker": [
                                {
                                    "text_id": "t0",
                                    "speaker_id": pred_spk,
                                    "speaker_candidates": [{"target": pred_spk, "score": 0.82}],
                                }
                            ]
                        }
                    },
                }
            )

        res_emo = await svc.fit_calibration_from_gold_labels(
            stage_key="chr.emotion_manpu",
            label_type="gold_emotion",
            dry_run=True,
        )
        self.assertEqual(res_emo["method"], "temperature_prior")
        self.assertEqual(res_emo["eval_split_source"], "evaluation")
        self.assertIn("majority_class_baseline", res_emo)
        self.assertIn("accuracy_after", res_emo)

        res_spk = await svc.fit_calibration_from_gold_labels(
            stage_key="bun.links",
            label_type="gold_speaker",
            method="platt",
            dry_run=True,
        )
        self.assertEqual(res_spk["eval_split_source"], "evaluation")
        self.assertEqual(res_spk["method"], "platt")
        self.assertEqual(res_spk["n_samples"], 25)
        self.assertEqual(res_spk["n_heldout"], 15)
