#!/usr/bin/env python3
"""Create ready-to-fill CSV templates for human Golden Set annotation (`NX-03`).

Usage:
  uv run --project backend python scripts/semantic/make_gold_template.py records.jsonl --out .local/gold-template --sample 25
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import random
from pathlib import Path
from typing import Any

EMOTIONS = "neutral/happy/sad/angry/surprised/scared/disgusted/embarrassed/unclear"


def _load(path: str | Path) -> list[dict[str, Any]]:
    with open(path, encoding="utf-8") as fh:
        return [json.loads(x) for x in fh if x.strip()]


def _bb(b: Any) -> str:
    return ",".join(f"{float(v):.3f}" for v in (b or [])[:4])


def generate_gold_templates(
    records_path: str | Path,
    out_dir: str | Path,
    *,
    sample_n: int = 25,
    pages: int | None = None,
    texts: int | None = None,
    faces: int | None = None,
    speakers: int | None = None,
    seed: int = 42,
) -> dict[str, int]:
    """Generate 4 UTF-8-BOM CSV templates (`gold_pages/texts/faces/speakers.csv`) + README."""
    recs = _load(records_path)
    rng = random.Random(seed)
    out = Path(out_dir)
    os.makedirs(out, exist_ok=True)

    n_pages = pages if pages is not None else sample_n
    n_texts = texts if texts is not None else max(sample_n, 40)
    n_faces = faces if faces is not None else max(sample_n, 60)
    n_speakers = speakers if speakers is not None else max(sample_n, 40)

    sel_pages = rng.sample(recs, min(n_pages, len(recs)))
    sel_pages.sort(key=lambda r: int((r.get("page") or {}).get("page_number") or 0))
    with open(out / "gold_pages.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(["page_number", "page_uid", "predicted_panels", "gold_panels", "notes"])
        for r in sel_pages:
            p = r.get("page") or {}
            w.writerow(
                [p.get("page_number"), p.get("page_uid"), len((r.get("bundle") or {}).get("panels") or []), "", ""]
            )

    all_texts: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for r in recs:
        ocr_payload = ((r.get("features") or {}).get("txt.ocr") or {}).get("payload") or {}
        for t in ocr_payload.get("texts") or []:
            if isinstance(t, dict):
                all_texts.append((r, t))
    sel_texts = sorted(
        rng.sample(all_texts, min(n_texts, len(all_texts))),
        key=lambda x: (int((x[0].get("page") or {}).get("page_number") or 0), str(x[1].get("text_id") or "")),
    )
    with open(out / "gold_texts.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(
            ["page_number", "page_uid", "text_id", "bbox_norm", "predicted_text", "gold_text", "gold_is_not_text(1)"]
        )
        for r, t in sel_texts:
            p = r.get("page") or {}
            w.writerow(
                [
                    p.get("page_number"),
                    p.get("page_uid"),
                    t.get("text_id"),
                    _bb(t.get("bbox")),
                    t.get("normalized") or t.get("ocr_raw") or "",
                    "",
                    "",
                ]
            )

    all_faces: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for r in recs:
        emo_payload = ((r.get("features") or {}).get("chr.emotion_manpu") or {}).get("payload") or {}
        for c in emo_payload.get("characters") or []:
            if isinstance(c, dict):
                all_faces.append((r, c))
    sel_faces = sorted(
        rng.sample(all_faces, min(n_faces, len(all_faces))),
        key=lambda x: (int((x[0].get("page") or {}).get("page_number") or 0), str(x[1].get("entity_id") or "")),
    )
    with open(out / "gold_faces.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(
            [
                "page_number",
                "page_uid",
                "entity_id",
                "bbox_norm",
                "predicted_top_class",
                "predicted_top3",
                f"gold_emotion ({EMOTIONS})",
            ]
        )
        for r, c in sel_faces:
            p = r.get("page") or {}
            e = c.get("emotion") or {}
            pr = e.get("probs") or {}
            top3 = ";".join(f"{k}:{float(v):.2f}" for k, v in sorted(pr.items(), key=lambda kv: -float(kv[1]))[:3])
            bbox = c.get("bbox") or c.get("face_bbox") or []
            w.writerow(
                [
                    p.get("page_number"),
                    p.get("page_uid"),
                    c.get("entity_id"),
                    _bb(bbox),
                    e.get("top_class", ""),
                    top3,
                    "",
                ]
            )

    all_sp: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for r in recs:
        edges = ((r.get("bundle") or {}).get("graph_edges") or {}).get("text_to_speaker") or []
        for s in edges:
            if isinstance(s, dict) and s.get("speaker_candidates"):
                all_sp.append((r, s))
    sel_sp = sorted(
        rng.sample(all_sp, min(n_speakers, len(all_sp))),
        key=lambda x: (int((x[0].get("page") or {}).get("page_number") or 0), str(x[1].get("text_id") or "")),
    )
    with open(out / "gold_speakers.csv", "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(
            [
                "page_number",
                "page_uid",
                "text_id",
                "predicted_top1",
                "candidates_top3",
                "gold_speaker (entity_id | OFFPANEL | NARRATION | UNKNOWN)",
            ]
        )
        for r, s in sel_sp:
            p = r.get("page") or {}
            c = s["speaker_candidates"]
            top_id = str(c[0].get("target") or c[0].get("entity_id") or "")
            cand_str = ";".join(
                f"{k.get('target') or k.get('entity_id')}:{(k.get('score') or k.get('p') or 0):.2f}"
                for k in c[:3]
                if isinstance(k, dict)
            )
            w.writerow([p.get("page_number"), p.get("page_uid"), s.get("text_id"), top_id, cand_str, ""])

    with open(out / "README_gold.txt", "w", encoding="utf-8") as fh:
        fh.write(
            "HƯỚNG DẪN GÁN NHÃN VÀNG (NX-03, ước tính 60–90 phút)\n"
            "- Mở trang trong Semantic Lab > Thư viện theo số trang; bật lớp phủ để xem khung/chữ/mặt.\n"
            "- gold_pages.csv: điền số khung THẬT của trang (tính cả khung nhỏ; trang toàn cảnh = 1).\n"
            "- gold_texts.csv: gõ lại chữ THẬT trong vùng bbox (giữ dấu nháy, bỏ xuống dòng; không phân biệt HOA/thường).\n"
            "  Vùng không phải chữ: điền 1 ở cột gold_is_not_text(1). Để trống nếu không chắc.\n"
            f"- gold_faces.csv: chọn một nhãn: {EMOTIONS}. 'unclear' nếu mặt quá nhỏ/che khuất.\n"
            "- gold_speakers.csv: nhập entity_id đúng người nói, hoặc OFFPANEL / NARRATION / UNKNOWN.\n"
            "- Sau khi điền xong, nhập lại trong Semantic Lab > Review (Tab 6) hoặc chạy scripts/semantic/score_gold.py.\n"
            "- TUYỆT ĐỐI KHÔNG commit các file CSV này (đã bị chặn bởi .gitignore).\n"
        )

    counts = {
        "pages": len(sel_pages),
        "texts": len(sel_texts),
        "faces": len(sel_faces),
        "speakers": len(sel_sp),
    }
    return counts


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Generate CSV templates for Semantic Lab human gold labeling.")
    ap.add_argument("records", help="Path to exported records.jsonl")
    ap.add_argument("--out", default=".local/gold-template", help="Output directory (gitignored)")
    ap.add_argument("--sample", type=int, default=25, help="Default sample size per file")
    ap.add_argument("--pages", type=int, default=None, help="Override page sample count")
    ap.add_argument("--texts", type=int, default=None, help="Override text sample count")
    ap.add_argument("--faces", type=int, default=None, help="Override face emotion sample count")
    ap.add_argument("--speakers", type=int, default=None, help="Override speaker sample count")
    ap.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed")
    args = ap.parse_args(argv)
    counts = generate_gold_templates(
        args.records,
        args.out,
        sample_n=args.sample,
        pages=args.pages,
        texts=args.texts,
        faces=args.faces,
        speakers=args.speakers,
        seed=args.seed,
    )
    print(
        f"Đã tạo mẫu trong {args.out}/: pages={counts['pages']} texts={counts['texts']} "
        f"faces={counts['faces']} speakers={counts['speakers']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
