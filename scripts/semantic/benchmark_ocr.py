#!/usr/bin/env python3
"""OCR engine & preprocessing benchmark harness (`RD-04` #4).

Compares raw RapidOCR vs RapidOCR + 2x Lanczos/CLAHE + wordninja splitting + plausibility gating
on a local labeled JSONL file (kept under `.local/`, NEVER committed to git).

Example JSONL row:
  {"image_path": ".local/ocr_sample/crop_01.png", "reference": "WE HAVE TO GO NOW"}
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.services.semantic.stages.txt_ocr import (  # noqa: E402
    _preprocess_small_text_crop,
    detect_text_lang_and_script,
    evaluate_text_validity,
    normalize_ocr_text,
    split_glued_latin_text,
)
from backend.services.vision.ocr.ppocr import ppocr_engine  # noqa: E402


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = curr
    return prev[-1]


def _cer(pred: str, ref: str) -> float:
    return 0.0 if not ref and not pred else (_levenshtein(pred.lower(), ref.lower()) / max(1, len(ref)))


def run_benchmark(manifest_path: Path) -> dict[str, float]:
    rows = [json.loads(line) for line in manifest_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    raw_cers: list[float] = []
    enh_cers: list[float] = []
    plaus_scores: list[float] = []
    for row in rows:
        bgr = cv2.imread(row["image_path"])
        if bgr is None:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        ref = str(row.get("reference") or "").strip()

        res_raw = ppocr_engine.recognize(rgb)
        raw_txt = " ".join(sp.text_raw.strip() for sp in res_raw.spans if sp.text_raw.strip())
        raw_cers.append(_cer(raw_txt, ref))

        prep = _preprocess_small_text_crop(rgb)
        res_enh = ppocr_engine.recognize(prep)
        enh_raw = " ".join(sp.text_raw.strip() for sp in res_enh.spans if sp.text_raw.strip())
        norm = normalize_ocr_text(enh_raw)
        lang, script = detect_text_lang_and_script(norm)
        if script == "latin":
            norm = split_glued_latin_text(norm)
        plaus, _ = evaluate_text_validity(norm, ocr_raw=enh_raw, lang=lang, script=script)
        enh_cers.append(_cer(norm, ref))
        plaus_scores.append(plaus)

    n = max(1, len(raw_cers))
    return {
        "samples": len(raw_cers),
        "raw_mean_cer": round(sum(raw_cers) / n, 4),
        "enhanced_mean_cer": round(sum(enh_cers) / n, 4),
        "mean_plausibility": round(sum(plaus_scores) / n, 4),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Benchmark RapidOCR raw vs RD-04 enhanced pipeline")
    ap.add_argument("samples_jsonl", help="Path to local labeled crops JSONL (under .local/)")
    args = ap.parse_args(argv)
    summary = run_benchmark(Path(args.samples_jsonl))
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
