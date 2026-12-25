"""Unit tests for the real-data quality gate (`scripts/semantic/data_quality_report.py`, `RD-11`)."""

from __future__ import annotations

import copy
import json
import tempfile
import unittest
from pathlib import Path
from typing import Any

from scripts.semantic.data_quality_report import build_dq_report_payload, compare_dq_reports, main, run


def _make_healthy_record(idx: int) -> dict[str, Any]:
    """Construct a real-shaped synthetic page record passing DQ-01..DQ-15."""
    emotions = ["neutral", "happy", "angry", "surprised"]
    bubbles = ["NORMAL", "NORMAL", "SHOUT", "THOUGHT"]
    angles = ["eye_level", "high", "low"]
    emo = emotions[idx % len(emotions)]
    bub = bubbles[idx % len(bubbles)]
    ang = angles[idx % len(angles)]

    panels = [
        {"panel_id": f"p{k}", "order": k, "bbox": [0.05, 0.05 + k * 0.22, 0.95, 0.25 + k * 0.22]} for k in range(4)
    ]
    balloons = [
        {"balloon_id": "b0", "panel_id": "p0", "bbox": [0.1, 0.07, 0.4, 0.18]},
        {"balloon_id": "b1", "panel_id": "p1", "bbox": [0.5, 0.29, 0.85, 0.40]},
    ]
    texts = [
        {
            "text_id": "t0",
            "panel_id": "p0",
            "balloon_id": "b0",
            "lang": "en",
            "script": "latin",
            "ocr_raw": "WE HAVE TO LEAVE THIS PLACE RIGHT NOW",
            "normalized": "WE HAVE TO LEAVE THIS PLACE RIGHT NOW",
            "text_validity": "valid",
        },
        {
            "text_id": "t1",
            "panel_id": "p1",
            "balloon_id": "b1",
            "lang": "ja",
            "script": "cjk",
            "ocr_raw": "今すぐ行こう",
            "normalized": "今すぐ行こう",
            "text_validity": "valid",
        },
    ]
    return {
        "schema": "sf-page-record/1",
        "coords": "normalized",
        "page": {"page_uid": f"uid-{idx}", "page_number": idx + 1},
        "curation": {"status": "ELIGIBLE", "flags": []},
        "bundle": {
            "panels": panels,
            "balloons": balloons,
            "text_elements": texts,
            "entities": [{"entity_id": "face_0", "kind": "face", "panel_id": "p0", "bbox": [0.2, 0.1, 0.3, 0.2]}],
            "component_modes": {"layout": "model", "faces": "model", "bodies": "model", "tails": "unavailable"},
            "graph_edges": {
                "text_to_speaker": [
                    {
                        "text_id": "t0",
                        "speaker_id": "face_0",
                        "speaker_candidates": [
                            {"target": "face_0", "score": 0.78},
                            {"target": "OFFPANEL", "score": 0.14},
                        ],
                        "method": "proximity_v1",
                    }
                ]
            },
        },
        "features": {
            "cur.t2_layout": {"is_stale": False, "payload": {"layout_backend": "manga109_yolo"}},
            "txt.ocr": {"is_stale": False, "payload": {"texts": texts}},
            "rag.page_doc": {"is_stale": False, "payload": {"doc_text": "[DIALOGUE]\nWE HAVE TO LEAVE"}},
            "chr.emotion_manpu": {
                "is_stale": False,
                "payload": {
                    "characters": [{"entity_id": "face_0", "emotion": {"top_class": emo, "probs": {emo: 0.7}}}]
                },
            },
            "txt.bubble_type": {
                "is_stale": False,
                "payload": {"balloons": [{"balloon_id": "b0", "bubble_class": bub}]},
            },
            "cin.shot_angle": {
                "is_stale": False,
                "payload": {"panels": [{"panel_id": "p0", "shot_scale": "MS", "camera_angle": ang}]},
            },
        },
        "provenance": {
            "models": [{"model_key": "manga109_yolo", "weights_sha256": "abc", "license_class": "permissive"}]
        },
    }


class DataQualityReportTests(unittest.TestCase):
    def test_healthy_records_pass_all_checks(self) -> None:
        recs = [_make_healthy_record(i) for i in range(12)]
        # Include 2 unknown emotions so DQ-09b tests realistic healthy unknown share (>0 and <=0.60)
        recs[0]["features"]["chr.emotion_manpu"]["payload"]["characters"][0]["emotion"] = {
            "top_class": "unknown",
            "probs": {},
        }
        res = run(recs, manifest={"record_count": 12})
        by_code = {r["code"]: r for r in res}
        self.assertEqual(len(res), 21)
        for code, item in by_code.items():
            self.assertEqual(item["status"], "PASS", f"Expected {code} PASS, got {item}")

    def test_intentional_corruption_triggers_specific_dq_failures(self) -> None:
        base = [_make_healthy_record(i) for i in range(10)]

        # DQ-01: panels collapsed to 1
        r1 = copy.deepcopy(base)
        for r in r1:
            r["bundle"]["panels"] = [r["bundle"]["panels"][0]]
        self.assertEqual({x["code"]: x["status"] for x in run(r1)}["DQ-01"], "FAIL")

        # DQ-02 / DQ-03: 40 fake balloons
        r2 = copy.deepcopy(base)
        for r in r2:
            r["bundle"]["balloons"] = [{"balloon_id": f"b{k}"} for k in range(40)]
        st2 = {x["code"]: x["status"] for x in run(r2)}
        self.assertEqual(st2["DQ-02"], "FAIL")
        self.assertEqual(st2["DQ-03"], "FAIL")

        # DQ-05 / DQ-07: glued spaceless long EN gibberish
        r5 = copy.deepcopy(base)
        for r in r5:
            r["features"]["txt.ocr"]["payload"]["texts"][0]["normalized"] = (
                "WEROUSTWEBEACTEDDSTRACINGWITHTHIONEOFPHOURS"
            )
        st5 = {x["code"]: x["status"] for x in run(r5)}
        self.assertEqual(st5["DQ-05"], "FAIL")
        self.assertEqual(st5["DQ-07"], "FAIL")

        # DQ-06: Latin labeled as ja
        r6 = copy.deepcopy(base)
        for r in r6:
            r["features"]["txt.ocr"]["payload"]["texts"][1]["normalized"] = "ABCDEFGHはIJKLMNOP"
        self.assertEqual({x["code"]: x["status"] for x in run(r6)}["DQ-06"], "FAIL")

        # DQ-08: empty rag.page_doc
        r8 = copy.deepcopy(base)
        for r in r8:
            r["features"]["rag.page_doc"]["payload"]["doc_text"] = ""
        self.assertEqual({x["code"]: x["status"] for x in run(r8)}["DQ-08"], "FAIL")

        # DQ-09: biased single emotion
        r9 = copy.deepcopy(base)
        for r in r9:
            r["features"]["chr.emotion_manpu"]["payload"]["characters"][0]["emotion"] = {
                "top_class": "embarrassed",
                "probs": {"embarrassed": 0.9},
            }
        self.assertEqual({x["code"]: x["status"] for x in run(r9)}["DQ-09"], "FAIL")

        # DQ-10: biased single bubble class
        r10 = copy.deepcopy(base)
        for r in r10:
            r["features"]["txt.bubble_type"]["payload"]["balloons"][0]["bubble_class"] = "NARRATION_BOX"
        self.assertEqual({x["code"]: x["status"] for x in run(r10)}["DQ-10"], "FAIL")

        # DQ-14 & DQ-15: stale feature + mislabeled tail_geometry_v1 without tails
        r14 = copy.deepcopy(base)
        r14[0]["features"]["txt.ocr"]["is_stale"] = True
        r14[0]["bundle"]["graph_edges"]["text_to_speaker"][0]["method"] = "tail_geometry_v1"
        st14 = {x["code"]: x["status"] for x in run(r14)}
        self.assertEqual(st14["DQ-14"], "WARN")
        self.assertEqual(st14["DQ-15"], "WARN")

    def test_low_plausibility_texts_excluded_from_dq07(self) -> None:
        recs = [_make_healthy_record(i) for i in range(6)]
        for r in recs:
            r["features"]["txt.ocr"]["payload"]["texts"].append(
                {
                    "text_id": "t_bad",
                    "lang": "en",
                    "normalized": "SUPERLONGUNREADABLEGARBAGETOKENXYZ",
                    "text_validity": "low_plausibility",
                }
            )
        st = {x["code"]: x["status"] for x in run(recs)}
        self.assertEqual(st["DQ-07"], "PASS")

    def test_manifest_record_count_mismatch_fails_cli(self) -> None:
        recs = [_make_healthy_record(i) for i in range(4)]
        with tempfile.TemporaryDirectory() as td:
            p_rec = Path(td) / "records.jsonl"
            p_man = Path(td) / "manifest.json"
            p_out = Path(td) / "dq.json"
            p_rec.write_text("\n".join(json.dumps(r) for r in recs), encoding="utf-8")
            p_man.write_text(json.dumps({"record_count": 99}), encoding="utf-8")
            rc = main([str(p_rec), "--manifest", str(p_man), "--json", str(p_out)])
            self.assertEqual(rc, 1)
            rep = json.loads(p_out.read_text(encoding="utf-8"))
            self.assertEqual(rep["summary"]["overall_status"], "FAIL")
            self.assertTrue(any(x["code"] == "DQ-00" and x["status"] == "FAIL" for x in rep["results"]))

    def test_build_dq_report_payload_structure(self) -> None:
        recs = [_make_healthy_record(i) for i in range(4)]
        rep = build_dq_report_payload(recs, manifest={"record_count": 4})
        self.assertEqual(rep["schema"], "sf-dq-report/2")
        self.assertEqual(rep["schema_version"], "dq-v2")
        self.assertEqual(rep["summary"]["fail"], 0)
        self.assertEqual(rep["summary"]["overall_status"], "PASS")
        self.assertIsNone(rep["baseline_export_id"])
        self.assertEqual(rep["baseline_diff"], [])

    def test_dq_v2_emotion_excludes_unknown_and_checks_unknown_ratio(self) -> None:
        recs = [_make_healthy_record(i) for i in range(10)]
        # 5 unknown (50%), 3 angry, 2 happy -> angry = 3/5 = 0.60 (> 0.40 FAIL on DQ-09, <=0.60 PASS on DQ-09b)
        for i in range(5):
            recs[i]["features"]["chr.emotion_manpu"]["payload"]["characters"][0]["emotion"] = {
                "top_class": "unknown",
                "probs": {},
            }
        for i in range(5, 8):
            recs[i]["features"]["chr.emotion_manpu"]["payload"]["characters"][0]["emotion"] = {
                "top_class": "angry",
                "probs": {"angry": 0.7},
            }
        for i in range(8, 10):
            recs[i]["features"]["chr.emotion_manpu"]["payload"]["characters"][0]["emotion"] = {
                "top_class": "happy",
                "probs": {"happy": 0.7},
            }
        by_code = {r["code"]: r for r in run(recs)}
        self.assertEqual(by_code["DQ-09"]["status"], "FAIL")
        self.assertIn("angry=0.60", str(by_code["DQ-09"]["value"]))
        self.assertEqual(by_code["DQ-09b"]["status"], "PASS")

        # 7 unknown / 10 (0.70 > 0.60) -> DQ-09b WARN
        for i in range(5, 7):
            recs[i]["features"]["chr.emotion_manpu"]["payload"]["characters"][0]["emotion"] = {
                "top_class": "unknown",
                "probs": {},
            }
        by_code2 = {r["code"]: r for r in run(recs)}
        self.assertEqual(by_code2["DQ-09b"]["status"], "WARN")

    def test_dq_16_to_20_trigger_and_valid_sfx_not_low_plausibility(self) -> None:
        recs = [_make_healthy_record(i) for i in range(10)]
        # DQ-16: strip balloon_id from text_elements
        for r in recs[:3]:
            r["bundle"]["text_elements"][0]["balloon_id"] = None
        # DQ-17: valid_sfx should NOT count toward low_plausibility
        for r in recs:
            r["features"]["txt.ocr"]["payload"]["texts"].append(
                {
                    "text_id": "t_sfx",
                    "lang": "en",
                    "role": "sfx",
                    "normalized": "HAA... HAA...",
                    "text_validity": "valid_sfx",
                }
            )
        # DQ-18: glued contractions in valid en
        recs[0]["features"]["txt.ocr"]["payload"]["texts"][0]["normalized"] = "DON'TYOU KNOW"
        recs[1]["features"]["txt.ocr"]["payload"]["texts"][0]["normalized"] = "IT'SFOR YOU"
        # DQ-19: I->T confusion in valid en
        recs[2]["features"]["txt.ocr"]["payload"]["texts"][0]["normalized"] = "T'M SURE"
        # DQ-20: pages with text and 0 balloons (>25%)
        for r in recs[:3]:
            r["bundle"]["balloons"] = []

        by_code = {r["code"]: r for r in run(recs)}
        self.assertEqual(by_code["DQ-16"]["status"], "WARN")
        self.assertEqual(by_code["DQ-17"]["status"], "PASS")
        self.assertEqual(by_code["DQ-18"]["status"], "WARN")
        self.assertEqual(by_code["DQ-19"]["status"], "WARN")
        self.assertEqual(by_code["DQ-20"]["status"], "WARN")

        # Now add real low_plausibility items to push DQ-17 > 0.10
        for r in recs[:4]:
            r["features"]["txt.ocr"]["payload"]["texts"].append(
                {
                    "text_id": "t_lp",
                    "lang": "en",
                    "normalized": "XZQJKW PQLM",
                    "text_validity": "low_plausibility",
                }
            )
        by_code_lp = {r["code"]: r for r in run(recs)}
        self.assertEqual(by_code_lp["DQ-17"]["status"], "WARN")

    def test_compare_dq_reports_and_cli_baseline(self) -> None:
        base_recs = [_make_healthy_record(i) for i in range(10)]
        base_recs[0]["features"]["txt.ocr"]["payload"]["texts"][0]["normalized"] = "DON'TYOU GO"
        base_recs[1]["features"]["txt.ocr"]["payload"]["texts"][0]["normalized"] = "IT'SFOR ME"
        new_recs = [_make_healthy_record(i) for i in range(10)]

        base_rep = build_dq_report_payload(base_recs)
        new_rep = build_dq_report_payload(new_recs, baseline_report=base_rep, baseline_export_id="exp-old")
        self.assertEqual(new_rep["baseline_export_id"], "exp-old")
        diff_by_code = {d["code"]: d for d in new_rep["baseline_diff"]}
        self.assertEqual(diff_by_code["DQ-18"]["prev_status"], "WARN")
        self.assertEqual(diff_by_code["DQ-18"]["curr_status"], "PASS")
        self.assertTrue(diff_by_code["DQ-18"]["improved"])

        direct = compare_dq_reports(new_rep["results"], base_rep["results"])
        self.assertTrue(any(d["code"] == "DQ-18" and d["delta"] < 0 for d in direct))

        with tempfile.TemporaryDirectory() as td:
            p_base = Path(td) / "base.json"
            p_new = Path(td) / "new.jsonl"
            p_out = Path(td) / "out.json"
            p_base.write_text(json.dumps(base_rep), encoding="utf-8")
            p_new.write_text("\n".join(json.dumps(r) for r in new_recs), encoding="utf-8")
            rc = main([str(p_new), "--baseline", str(p_base), "--json", str(p_out)])
            self.assertEqual(rc, 0)
            rep = json.loads(p_out.read_text(encoding="utf-8"))
            self.assertTrue(any(d["code"] == "DQ-18" and d["curr_status"] == "PASS" for d in rep["baseline_diff"]))


if __name__ == "__main__":
    unittest.main()
