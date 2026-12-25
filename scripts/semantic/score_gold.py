#!/usr/bin/env python3
"""Score Semantic Lab exports against human-annotated Golden Set CSVs (`NX-03`).

Usage:
  uv run --project backend python scripts/semantic/score_gold.py records.jsonl .local/gold-template/ [--json out.json]
"""

from __future__ import annotations

import argparse
import collections
import csv
import json
import math
import os
import re
import statistics as st
from typing import Any


def _rows(path: str) -> list[dict[str, str]]:
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def _levenshtein(a: Any, b: Any) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _norm(s: str | None, *, loose: bool = False) -> str:
    val = (s or "").upper().replace("\u2019", "'")
    val = re.sub(r"\s+", " ", val).strip()
    if loose:
        val = re.sub(r"[^A-Z0-9]", "", val)
    return val


def cer(gold: str, pred: str, *, loose: bool = False) -> float:
    """Character Error Rate (edit distance / max(1, len(norm(gold))))."""
    g = _norm(gold, loose=loose)
    p = _norm(pred, loose=loose)
    return _levenshtein(g, p) / max(1, len(g))


def wer(gold: str, pred: str) -> float:
    """Word Error Rate (token edit distance / max(1, len(norm(gold).split())))."""
    gw = _norm(gold, loose=False).split()
    pw = _norm(pred, loose=False).split()
    return _levenshtein(gw, pw) / max(1, len(gw))


def wilson_ci95(successes: int | float, n: int, *, z: float = 1.959963984540054) -> tuple[float, float]:
    """95% Wilson score confidence interval for a binomial proportion."""
    if n <= 0:
        return (0.0, 0.0)
    p = max(0.0, min(1.0, float(successes) / float(n)))
    denom = 1.0 + (z * z) / n
    center = (p + (z * z) / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * n)) / n)) / denom
    return (round(max(0.0, center - half), 6), round(min(1.0, center + half), 6))


def score_panels(
    rows: list[dict[str, Any]], pred_by_page: dict[str, dict[str, Any]] | None = None
) -> dict[str, Any] | None:
    """Score panel counts (`exact` match rate, Wilson CI95, MAE, under/over counts)."""
    valid: list[tuple[int, int]] = []
    for r in rows:
        raw_g = str(r.get("gold_panels") if r.get("gold_panels") is not None else "").strip()
        if not raw_g.isdigit():
            continue
        g = int(raw_g)
        if pred_by_page and r.get("page_uid") in pred_by_page:
            p = len((pred_by_page[str(r["page_uid"])].get("bundle") or {}).get("panels") or [])
        else:
            raw_p = str(r.get("predicted_panels") if r.get("predicted_panels") is not None else "").strip()
            if not raw_p.isdigit():
                continue
            p = int(raw_p)
        valid.append((g, p))
    if not valid:
        return None
    errs = [g - p for g, p in valid]
    exact_hits = sum(1 for e in errs if e == 0)
    lo, hi = wilson_ci95(exact_hits, len(valid))
    return {
        "n": len(valid),
        "exact": round(exact_hits / len(valid), 6),
        "ci95": [lo, hi],
        "mae": round(st.mean(abs(e) for e in errs), 6),
        "under": sum(1 for e in errs if e > 0),
        "over": sum(1 for e in errs if e < 0),
    }


def score_text(
    rows: list[dict[str, Any]], pred_by_text: dict[tuple[str, str], str] | None = None
) -> dict[str, Any] | None:
    """Score OCR text (`CER`, `WER`, `CER_no_space_punct`, Wilson-free corpus rates, worst 5)."""
    valid: list[dict[str, Any]] = []
    for r in rows:
        gold = str(r.get("gold_text") or "").strip()
        not_text = str(r.get("gold_is_not_text(1)") or r.get("gold_is_not_text") or "").strip()
        if not gold or not_text in {"1", "true", "True", "yes"}:
            continue
        uid = str(r.get("page_uid") or "")
        tid = str(r.get("text_id") or "")
        if pred_by_text and (uid, tid) in pred_by_text:
            pred = pred_by_text[(uid, tid)]
        else:
            pred = str(r.get("predicted_text") or "")
        valid.append({"page": r.get("page_number"), "page_uid": uid, "text_id": tid, "gold": gold, "pred": pred})
    if not valid:
        return None

    c_err = c_len = w_err = w_len = cl_err = cl_len = 0
    for item in valid:
        g_norm = _norm(item["gold"], loose=False)
        p_norm = _norm(item["pred"], loose=False)
        c_err += _levenshtein(g_norm, p_norm)
        c_len += max(1, len(g_norm))
        gw, pw = g_norm.split(), p_norm.split()
        w_err += _levenshtein(gw, pw)
        w_len += max(1, len(gw))

        gl = _norm(item["gold"], loose=True)
        pl = _norm(item["pred"], loose=True)
        cl_err += _levenshtein(gl, pl)
        cl_len += max(1, len(gl))

    bad = sorted(valid, key=lambda x: -_levenshtein(_norm(x["gold"], loose=True), _norm(x["pred"], loose=True)))[:5]
    return {
        "n": len(valid),
        "cer": round(c_err / max(1, c_len), 6),
        "wer": round(w_err / max(1, w_len), 6),
        "cer_no_space_punct": round(cl_err / max(1, cl_len), 6),
        "worst": [
            {"page": x["page"], "text_id": x["text_id"], "gold": x["gold"][:80], "pred": x["pred"][:80]} for x in bad
        ],
    }


def score_emotion(
    rows: list[dict[str, Any]],
    pred_by_entity: dict[tuple[str, str], str] | None = None,
) -> dict[str, Any] | None:
    """Score emotion predictions vs gold labels including `majority_class_baseline` & `delta_over_baseline`."""
    labeled: list[tuple[str, str]] = []
    unclear = 0
    for r in rows:
        gold = str(r.get("gold_emotion") or "").strip().lower()
        if not gold:
            for k, v in r.items():
                if k.startswith("gold_emotion"):
                    gold = str(v or "").strip().lower()
                    break
        if not gold:
            continue
        if gold == "unclear":
            unclear += 1
            continue
        uid = str(r.get("page_uid") or "")
        eid = str(r.get("entity_id") or "")
        if pred_by_entity and (uid, eid) in pred_by_entity:
            pred = pred_by_entity[(uid, eid)].strip().lower()
        else:
            pred = str(r.get("predicted_top_class") or "").strip().lower()
        labeled.append((pred, gold))
    if not labeled:
        return None

    known = [(p, g) for p, g in labeled if p and p != "unknown"]
    correct_known = sum(1 for p, g in known if p == g)
    acc_known = (correct_known / len(known)) if known else None
    ci_known = list(wilson_ci95(correct_known, len(known))) if known else None

    gold_counts = collections.Counter(g for _, g in labeled)
    maj_cls, maj_cnt = gold_counts.most_common(1)[0]
    maj_baseline = maj_cnt / len(labeled)
    delta = (acc_known - maj_baseline) if acc_known is not None else None
    pred_dist = dict(sorted(collections.Counter(p or "unknown" for p, _ in labeled).items()))
    return {
        "n_labeled": len(labeled),
        "unclear_gold": unclear,
        "model_unknown_rate": round(1.0 - (len(known) / len(labeled)), 6),
        "accuracy_on_non_unknown": round(acc_known, 6) if acc_known is not None else None,
        "ci95": ci_known,
        "majority_class": maj_cls,
        "majority_class_baseline": round(maj_baseline, 6),
        "delta_over_baseline": round(delta, 6) if delta is not None else None,
        "pred_distribution": pred_dist,
    }


def score_speaker(
    rows: list[dict[str, Any]],
    pred_by_text: dict[tuple[str, str], tuple[str, list[str]]] | None = None,
) -> dict[str, Any] | None:
    """Score speaker attribution Top-1 and Top-3 accuracy with Wilson CI95."""
    valid: list[tuple[bool, bool]] = []
    for r in rows:
        gold = str(r.get("gold_speaker") or "").strip()
        if not gold:
            for k, v in r.items():
                if k.startswith("gold_speaker"):
                    gold = str(v or "").strip()
                    break
        if not gold or gold.upper() == "UNKNOWN":
            continue
        uid = str(r.get("page_uid") or "")
        tid = str(r.get("text_id") or "")
        if pred_by_text and (uid, tid) in pred_by_text:
            top1, top3 = pred_by_text[(uid, tid)]
        else:
            top1 = str(r.get("predicted_top1") or "").strip()
            raw_cands = str(r.get("candidates_top3") or "")
            top3 = [x.rsplit(":", 1)[0].strip() for x in raw_cands.split(";") if x.strip()]
        valid.append((top1 == gold, gold in top3))
    if not valid:
        return None
    t1_hits = sum(1 for a, _ in valid if a)
    t3_hits = sum(1 for _, b in valid if b)
    lo, hi = wilson_ci95(t1_hits, len(valid))
    return {
        "n": len(valid),
        "top1": round(t1_hits / len(valid), 6),
        "top1_ci95": [lo, hi],
        "top3": round(t3_hits / len(valid), 6),
    }


def _index_predictions(
    records: list[dict[str, Any]],
) -> tuple[
    dict[str, dict[str, Any]],
    dict[tuple[str, str], str],
    dict[tuple[str, str], str],
    dict[tuple[str, str], tuple[str, list[str]]],
]:
    by_page: dict[str, dict[str, Any]] = {}
    by_text: dict[tuple[str, str], str] = {}
    by_entity: dict[tuple[str, str], str] = {}
    by_speaker: dict[tuple[str, str], tuple[str, list[str]]] = {}
    for r in records:
        uid = str((r.get("page") or {}).get("page_uid") or "")
        if not uid:
            continue
        by_page[uid] = r
        ocr_payload = ((r.get("features") or {}).get("txt.ocr") or {}).get("payload") or {}
        for t in ocr_payload.get("texts") or []:
            if isinstance(t, dict) and t.get("text_id") is not None:
                by_text[(uid, str(t["text_id"]))] = str(t.get("normalized") or t.get("ocr_raw") or "")
        emo_payload = ((r.get("features") or {}).get("chr.emotion_manpu") or {}).get("payload") or {}
        for c in emo_payload.get("characters") or []:
            if isinstance(c, dict) and c.get("entity_id") is not None:
                top_cls = str(((c.get("emotion") or {}).get("top_class")) or "unknown")
                by_entity[(uid, str(c["entity_id"]))] = top_cls
        edges = ((r.get("bundle") or {}).get("graph_edges") or {}).get("text_to_speaker") or []
        for s in edges:
            if isinstance(s, dict) and s.get("text_id") is not None:
                cands = s.get("speaker_candidates") or []
                names = [str(k.get("target") or k.get("entity_id") or "") for k in cands[:3] if isinstance(k, dict)]
                top1 = str(s.get("speaker_id") or (names[0] if names else ""))
                by_speaker[(uid, str(s["text_id"]))] = (top1, names)
    return by_page, by_text, by_entity, by_speaker


def score_gold_datasets(
    records: list[dict[str, Any]],
    gold_tables: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    """Evaluate exported page records against normalized gold tables (`gold_panels/text/emotion/speaker`)."""
    by_page, by_text, by_entity, by_speaker = _index_predictions(records)
    out: dict[str, Any] = {}
    p_res = score_panels(gold_tables.get("gold_panels") or [], by_page)
    if p_res:
        out["panels"] = p_res
    t_res = score_text(gold_tables.get("gold_text") or [], by_text)
    if t_res:
        out["ocr"] = t_res
    e_res = score_emotion(gold_tables.get("gold_emotion") or [], by_entity)
    if e_res:
        out["emotion"] = e_res
    s_res = score_speaker(gold_tables.get("gold_speaker") or [], by_speaker)
    if s_res:
        out["speaker"] = s_res
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Score Semantic Lab export records against filled gold CSVs.")
    ap.add_argument("records", help="Path to records.jsonl")
    ap.add_argument("gold", help="Directory containing gold_*.csv files")
    ap.add_argument("--json", dest="json_out", help="Optional output JSON report path")
    args = ap.parse_args(argv)

    with open(args.records, encoding="utf-8") as fh:
        recs = [json.loads(x) for x in fh if x.strip()]

    gold_tables = {
        "gold_panels": _rows(os.path.join(args.gold, "gold_pages.csv")),
        "gold_text": _rows(os.path.join(args.gold, "gold_texts.csv")),
        "gold_emotion": _rows(os.path.join(args.gold, "gold_faces.csv")),
        "gold_speaker": _rows(os.path.join(args.gold, "gold_speakers.csv")),
    }
    out = score_gold_datasets(recs, gold_tables)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump(out, fh, ensure_ascii=False, indent=2)
    if not out:
        print("Chưa có dòng nhãn nào được điền.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
