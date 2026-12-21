#!/usr/bin/env python3
"""DQ gate — kiểm tra chất lượng DỮ LIỆU THẬT từ export Semantic Lab (records.jsonl).

Chỉ dùng thư viện chuẩn.
  python scripts/semantic/data_quality_report.py records.jsonl [--manifest manifest.json] [--json out.json] [--strict]

Mục đích: bắt các lỗi mà test tổng hợp không thấy (layout sai, OCR rác, khóa mồ côi giữa stage, mô hình lệch...).
Mã thoát: 0 = không FAIL; 1 = có FAIL (với --strict: WARN cũng tính là lỗi).
Ngưỡng là KHỞI ĐIỂM — chỉnh trong THRESHOLDS theo thư viện thật rồi ghi vào docs/semantic/data-quality-baseline.md.
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import statistics as st
import sys
from typing import Any

THRESHOLDS: dict[str, float] = {
    "panels_median_min": 3.0,  # trang truyện thường 4–7 khung
    "balloons_p95_max": 25,
    "balloons_to_text_median_max": 3.0,
    "splash_rate_max": 0.10,
    "en_space_ratio_min": 0.80,  # tỉ lệ văn bản EN dài (>12 ký tự) có ít nhất 1 khoảng trắng
    "ja_latin_dominant_max": 0.05,  # văn bản gắn ja nhưng >=50% ký tự Latin
    "long_token_ratio_max": 0.15,  # văn bản có token dài >15 ký tự (không tách từ / rác)
    "rag_nonempty_min": 0.90,
    "emotion_top_share_max": 0.50,
    "bubble_top_share_max": 0.60,
    "none_shot_ratio_max": 0.10,
    "record_kb_median_max": 120.0,
}

REMEDIATIONS: dict[str, str] = {
    "DQ-00": "Xuất lại gói export để đảm bảo manifest.record_count khớp đúng số dòng trong records.jsonl.",
    "DQ-01": "Kiểm tra model manga109_yolo đã verified và chạy lại cur.t2_layout + bun.layout (ưu tiên YOLO thay vì OpenCV).",
    "DQ-02": "Lọc bóng thoại dương tính giả: chỉ giữ bóng thoại có chồng lấp vùng chữ hoặc mở rộng từ YOLO text.",
    "DQ-03": "Tỉ lệ bóng thoại/chữ quá cao — bật xác thực bóng thoại theo vùng chữ ở bun.layout (RD-01).",
    "DQ-04": "Chạy lại cur.t2_layout với YOLO và hiệu chuẩn ngưỡng curation để tránh gộp khung thành SPLASH_PAGE (RD-12).",
    "DQ-05": "Bật tách từ wordninja + phóng 2x vùng chữ nhỏ ở txt.ocr và chạy lại stage txt.ocr (RD-04).",
    "DQ-06": "Kiểm tra định tuyến ngôn ngữ theo vùng và ngưỡng tỉ lệ CJK >= 30% trong detect_text_lang_and_script (RD-03).",
    "DQ-07": "Bật tính điểm plausibility + tách từ để gắn cờ low_plausibility và loại OCR rác khỏi RAG/embedding (RD-04).",
    "DQ-08": "Kiểm tra phụ thuộc txt.ocr trong stage_registry cho rag.page_doc và đồng bộ khóa upstream (RD-02).",
    "DQ-09": "Áp hiệu chỉnh prior ngữ cảnh, ngưỡng biên/kích thước mặt và đối chiếu thẻ WD ở chr.emotion_manpu (RD-07).",
    "DQ-10": "Chỉ phân loại txt.bubble_type trên bóng thoại đã kiểm chứng có chữ (RD-06).",
    "DQ-11": "Đảm bảo ctx.tags nằm trong uses của cin.shot_angle và trả None thay vì mặc định eye_level (RD-08).",
    "DQ-12": "Bật tùy chọn xuất gọn (compact=true) để bỏ trùng lặp bundle, keypoints thô và đồ thị toàn chương (RD-09).",
    "DQ-13": "Bổ sung models/stage_versions vào provenance của PageRecordAndExportService và executor (RD-09).",
    "DQ-14": "Chạy lại các stage bị stale (hoặc kiểm tra provenance.weights_sha256 của sequence stages) rồi xuất lại.",
    "DQ-15": "Dùng nhãn method trung thực (proximity_v1 khi thiếu đuôi thoại), softmax có nhiệt độ và gắn cờ ambiguous (RD-05).",
}


def _load(path: str) -> list[dict[str, Any]]:
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def _load_manifest(path: str) -> dict[str, Any]:
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, dict) else {}


def _is_latin(c: str) -> bool:
    return ("A" <= c <= "Z") or ("a" <= c <= "z")


def _extract_kept_ocr_texts(recs: list[dict[str, Any]]) -> tuple[list[str], list[str], int]:
    en: list[str] = []
    ja: list[str] = []
    excluded_low_plaus = 0
    for r in recs:
        ocr_payload = ((r.get("features") or {}).get("txt.ocr") or {}).get("payload") or {}
        for t in ocr_payload.get("texts") or []:
            if not isinstance(t, dict):
                continue
            validity = str(t.get("text_validity") or "valid")
            if validity in {"low_plausibility", "rejected_noise"}:
                excluded_low_plaus += 1
                continue
            txt = str(t.get("normalized") or t.get("ocr_raw") or "")
            if t.get("lang") == "ja":
                ja.append(txt)
            else:
                en.append(txt)
    return en, ja, excluded_low_plaus


def run(recs: list[dict[str, Any]], *, manifest: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    res: list[dict[str, Any]] = []

    def add(code: str, title: str, value: Any, ok: bool, warn_only: bool = False, detail: str = "") -> None:
        status = "PASS" if ok else ("WARN" if warn_only else "FAIL")
        res.append(
            {
                "code": code,
                "title": title,
                "value": value,
                "status": status,
                "detail": detail,
                "remediation": "" if ok else REMEDIATIONS.get(code, ""),
            }
        )

    n = len(recs)
    if manifest is not None and "record_count" in manifest:
        expected_n = manifest.get("record_count")
        if expected_n != n:
            add(
                "DQ-00",
                "Khớp manifest.record_count",
                f"manifest={expected_n}, actual={n}",
                False,
                detail="Số bản ghi trong records.jsonl không khớp manifest.json",
            )

    panels = [len((r.get("bundle") or {}).get("panels") or []) for r in recs]
    balloons = [len((r.get("bundle") or {}).get("balloons") or []) for r in recs]
    texts = [len((r.get("bundle") or {}).get("text_elements") or []) for r in recs]
    backends = sorted(
        {
            str(((r.get("features") or {}).get("cur.t2_layout") or {}).get("payload", {}).get("layout_backend"))
            for r in recs
        }
    )
    add(
        "DQ-01",
        "Số khung/trang (median)",
        st.median(panels) if panels else 0,
        (st.median(panels) if panels else 0) >= THRESHOLDS["panels_median_min"],
        detail=f"min={min(panels) if panels else 0} max={max(panels) if panels else 0}; layout_backend={backends}",
    )

    p95 = sorted(balloons)[max(0, int(0.95 * n) - 1)] if balloons else 0
    add(
        "DQ-02",
        "Số bóng thoại/trang (p95)",
        p95,
        p95 <= THRESHOLDS["balloons_p95_max"],
        detail=f"median={st.median(balloons) if balloons else 0}",
    )

    ratios = [b / t for b, t in zip(balloons, texts, strict=True) if t]
    rm = st.median(ratios) if ratios else 0.0
    add(
        "DQ-03",
        "Bóng thoại / chữ (median)",
        round(rm, 2),
        rm <= THRESHOLDS["balloons_to_text_median_max"],
        detail="tỉ lệ cao => phát hiện bóng thoại dương tính giả (OpenCV)",
    )

    splash = sum(1 for r in recs if "SPLASH_PAGE" in ((r.get("curation") or {}).get("flags") or [])) / max(1, n)
    add(
        "DQ-04",
        "Tỉ lệ trang SPLASH",
        round(splash, 2),
        splash <= THRESHOLDS["splash_rate_max"],
        warn_only=True,
        detail="splash thật thường <10%; cao => số khung bị gộp",
    )

    en, ja, excluded_low_plaus = _extract_kept_ocr_texts(recs)
    long_en = [s for s in en if len(s) > 12]
    sp = (sum(1 for s in long_en if " " in s) / len(long_en)) if long_en else 1.0
    add(
        "DQ-05",
        "Văn bản EN dài có khoảng trắng",
        round(sp, 2),
        sp >= THRESHOLDS["en_space_ratio_min"],
        detail=f"{len(long_en)} mục hợp lệ (loại low_plausibility={excluded_low_plaus}); thiếu khoảng trắng => OCR không tách từ",
    )

    ja_lat = [s for s in ja if s and sum(_is_latin(c) for c in s) / len(s) >= 0.5]
    jr = len(ja_lat) / len(ja) if ja else 0.0
    add(
        "DQ-06",
        "Văn bản gắn 'ja' nhưng chủ yếu chữ Latin",
        round(jr, 2),
        jr <= THRESHOLDS["ja_latin_dominant_max"],
        detail=f"{len(ja_lat)}/{len(ja)} => định tuyến ngôn ngữ sai (manga-ocr bị gọi cho chữ Latin)",
    )

    alls = en + ja
    longtok = [s for s in alls if any(len(tok) > 15 for tok in s.split())]
    lr = len(longtok) / len(alls) if alls else 0.0
    add(
        "DQ-07",
        "Văn bản có token > 15 ký tự",
        round(lr, 2),
        lr <= THRESHOLDS["long_token_ratio_max"],
        detail=f"{len(longtok)}/{len(alls)} mục giữ lại (đã loại low_plausibility={excluded_low_plaus})",
    )

    has_ocr = [
        r
        for r in recs
        if any(
            str(t.get("text_validity") or "valid") not in {"low_plausibility", "rejected_noise"}
            and str(t.get("normalized") or t.get("ocr_raw") or "").strip()
            for t in ((((r.get("features") or {}).get("txt.ocr") or {}).get("payload") or {}).get("texts") or [])
            if isinstance(t, dict)
        )
    ]
    ne = sum(
        1
        for r in has_ocr
        if (((r.get("features") or {}).get("rag.page_doc") or {}).get("payload") or {}).get("doc_text")
    )
    rr = ne / len(has_ocr) if has_ocr else 1.0
    add(
        "DQ-08",
        "rag.page_doc có nội dung khi trang có OCR",
        round(rr, 2),
        rr >= THRESHOLDS["rag_nonempty_min"],
        detail=f"{ne}/{len(has_ocr)} => lỗi nối dữ liệu giữa stage (khóa mồ côi)?",
    )

    em: collections.Counter[str] = collections.Counter()
    for r in recs:
        for c in (((r.get("features") or {}).get("chr.emotion_manpu") or {}).get("payload") or {}).get(
            "characters"
        ) or []:
            if not isinstance(c, dict):
                continue
            emo = c.get("emotion") or {}
            top_cls = emo.get("top_class")
            if not top_cls:
                pr = emo.get("probs") or {}
                top_cls = max(pr, key=pr.get) if pr else "unknown"
            em[str(top_cls)] += 1
    if em:
        total_em = sum(em.values())
        unk_share = em.get("unknown", 0) / total_em
        known_em = collections.Counter({k: v for k, v in em.items() if k != "unknown"})
        if unk_share >= 0.50:
            top, cnt = "unknown", em["unknown"]
            sh = unk_share
            em_ok = True
        elif known_em:
            top, cnt = known_em.most_common(1)[0]
            sh = cnt / sum(known_em.values())
            em_ok = sh <= THRESHOLDS["emotion_top_share_max"]
        else:
            top, cnt, sh, em_ok = "unknown", total_em, 1.0, True
        add(
            "DQ-09",
            "Cảm xúc: lớp chiếm ưu thế",
            f"{top}={sh:.2f}",
            em_ok,
            detail=f"phân bố={dict(em)} => zero-shot lệch nếu chưa hiệu chỉnh nền",
        )

    bc: collections.Counter[str] = collections.Counter()
    for r in recs:
        for b in (((r.get("features") or {}).get("txt.bubble_type") or {}).get("payload") or {}).get("balloons") or []:
            if isinstance(b, dict) and b.get("bubble_class"):
                bc[str(b.get("bubble_class"))] += 1
    if bc:
        top, cnt = bc.most_common(1)[0]
        sh = cnt / sum(bc.values())
        add(
            "DQ-10",
            "Bong bóng: lớp chiếm ưu thế",
            f"{top}={sh:.2f}",
            sh <= THRESHOLDS["bubble_top_share_max"],
            detail=f"phân bố={dict(bc)}; thiếu NORMAL/SHOUT/THOUGHT => bóng thoại sai đầu vào",
        )

    shots = [
        p
        for r in recs
        for p in ((((r.get("features") or {}).get("cin.shot_angle") or {}).get("payload") or {}).get("panels") or [])
        if isinstance(p, dict)
    ]
    nn = sum(1 for p in shots if p.get("shot_scale") is None) / len(shots) if shots else 0.0
    angs = {str(p.get("camera_angle")) for p in shots if p.get("camera_angle")}
    add(
        "DQ-11",
        "Cỡ cảnh/góc máy",
        f"None={nn:.2f}, góc={sorted(angs)}",
        nn <= THRESHOLDS["none_shot_ratio_max"] and len(angs) >= 2,
        warn_only=True,
        detail="chỉ 1 loại góc => heuristic góc máy chưa phân biệt",
    )

    kb = [len(json.dumps(r, ensure_ascii=False)) / 1024.0 for r in recs]
    med_kb = round(st.median(kb), 1) if kb else 0.0
    add(
        "DQ-12",
        "Kích thước bản ghi (KB, median)",
        med_kb,
        med_kb <= THRESHOLDS["record_kb_median_max"],
        warn_only=True,
        detail="trùng dữ liệu bundle trong nhiều stage; dùng tùy chọn export compact",
    )

    nom = sum(1 for r in recs if not (r.get("provenance") or {}).get("models"))
    add("DQ-13", "Bản ghi thiếu provenance.models", f"{nom}/{n}", nom == 0, warn_only=True)

    stale = sum(
        1 for r in recs for v in (r.get("features") or {}).values() if isinstance(v, dict) and v.get("is_stale")
    )
    add("DQ-14", "Đặc trưng stale trong export", stale, stale == 0, warn_only=True)

    flat = 0
    tot = 0
    meth: collections.Counter[str] = collections.Counter()
    tails_unavail = all(
        ((r.get("bundle") or {}).get("component_modes") or {}).get("tails") == "unavailable" for r in recs
    )
    for r in recs:
        edges = ((r.get("bundle") or {}).get("graph_edges") or {}).get("text_to_speaker") or []
        for s in edges:
            if not isinstance(s, dict):
                continue
            c = s.get("speaker_candidates") or []
            meth[str(s.get("method"))] += 1
            if len(c) >= 2:
                tot += 1
                if abs(float(c[0].get("score", 0)) - float(c[1].get("score", 0))) < 0.05:
                    flat += 1
    fr = flat / tot if tot else 0.0
    mis = tails_unavail and "tail_geometry_v1" in meth
    add(
        "DQ-15",
        "Người nói: Top1≈Top2 (chênh <0.05)",
        round(fr, 2),
        fr <= 0.5 and not mis,
        warn_only=True,
        detail=(
            f"method={dict(meth)}; tails unavailable nhưng nhãn 'tail_geometry_v1' => nhãn phương pháp sai"
            if mis
            else f"method={dict(meth)}"
        ),
    )
    return res


def build_dq_report_payload(
    recs: list[dict[str, Any]],
    *,
    manifest: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build structured JSON-serializable DQ report for CLI & API persistence (`sf_exports.dq_report`)."""
    results = run(recs, manifest=manifest)
    fails = sum(1 for r in results if r["status"] == "FAIL")
    warns = sum(1 for r in results if r["status"] == "WARN")
    passes = len(results) - fails - warns
    return {
        "schema": "sf-dq-report/1",
        "record_count": len(recs),
        "manifest_record_count": manifest.get("record_count") if isinstance(manifest, dict) else None,
        "summary": {
            "pass": passes,
            "warn": warns,
            "fail": fails,
            "total": len(results),
            "overall_status": "FAIL" if fails > 0 else ("WARN" if warns > 0 else "PASS"),
        },
        "thresholds": dict(THRESHOLDS),
        "results": results,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Real-data quality gate for Semantic Lab exports.")
    ap.add_argument("records", help="Path to records.jsonl")
    ap.add_argument("--manifest", help="Optional path to manifest.json to validate record_count")
    ap.add_argument("--json", dest="json_out", help="Optional output path for JSON report")
    ap.add_argument("--strict", action="store_true", help="Exit non-zero on WARN as well as FAIL")
    args = ap.parse_args(argv)

    recs = _load(args.records)
    if not recs:
        print("Không có bản ghi")
        return 1
    manifest = _load_manifest(args.manifest) if args.manifest else None
    report = build_dq_report_payload(recs, manifest=manifest)
    results = report["results"]
    w = max(len(r["title"]) for r in results)
    print(f"Bản ghi: {len(recs)}")
    for r in results:
        print(f"[{r['status']:4s}] {r['code']} {r['title']:{w}s} = {r['value']}   {r['detail']}")
    s = report["summary"]
    print(f"\nTổng: FAIL={s['fail']} WARN={s['warn']} PASS={s['pass']}")
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=2)
    return 1 if s["fail"] > 0 or (args.strict and s["warn"] > 0) else 0


if __name__ == "__main__":
    sys.exit(main())
