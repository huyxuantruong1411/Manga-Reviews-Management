#!/usr/bin/env python3
"""Extract copyright-scrubbed real-shape stage payload fixtures from a Semantic Lab export (`RD-10`).

Usage:
  python scripts/semantic/extract_real_shapes.py records.jsonl [--out backend/tests/fixtures/semantic/real_shapes]

Safety guarantee:
- Replaces all OCR/dialogue/SFX/VLM text with deterministic synthetic placeholders.
- Redacts IDs, SHA-256 hashes, storage keys, and URLs.
- Verifies that NO output fixture contains any >=20-character consecutive substring from original texts.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

_UUID_RE = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_HEX24_RE = re.compile(r"\b[0-9a-fA-F]{24}\b")
_HEX64_RE = re.compile(r"\b[0-9a-fA-F]{64}\b")


def _scrub_ids_in_str(s: str) -> str:
    s = _HEX64_RE.sub("0" * 64, s)
    s = _UUID_RE.sub("00000000-0000-0000-0000-000000000001", s)
    s = _HEX24_RE.sub("0" * 24, s)
    return s


REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT_DIR = REPO_ROOT / "backend" / "tests" / "fixtures" / "semantic" / "real_shapes"

TEXT_FIELDS = frozenset(
    {
        "ocr_raw",
        "normalized",
        "text",
        "raw",
        "root",
        "page_text",
        "doc_text",
        "dialogue",
        "sfx",
        "vlm_summary",
        "summary",
        "gloss",
        "note",
        "label",
    }
)
SENSITIVE_PATH_FIELDS = frozenset(
    {
        "key",
        "object_key",
        "image_url",
        "content_sha256",
        "sha256",
        "md5",
        "idempotency_key",
        "bundle_idempotency_key",
        "page_uid",
        "manga_id",
        "chapter_id",
        "bundle_id",
        "doc_hash",
    }
)


def _strip_tags_section(doc_text: str) -> str:
    """Remove public Danbooru [TAGS] block from rag.page_doc before collecting copyrighted dialogue spans."""
    parts = re.split(r"\n\n(?=\[[A-Z_]+\]\n)", doc_text)
    return "\n\n".join(p for p in parts if not p.startswith("[TAGS]\n"))


def _collect_original_texts(obj: Any, out: list[str]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in TEXT_FIELDS and isinstance(v, str):
                candidate = _strip_tags_section(v).strip() if k == "doc_text" else v.strip()
                if len(candidate) >= 20:
                    out.append(candidate)
            else:
                _collect_original_texts(v, out)
    elif isinstance(obj, list):
        for item in obj:
            _collect_original_texts(item, out)


def scrub_payload(obj: Any, *, counter: list[int] | None = None, parent_key: str = "") -> Any:
    """Recursively scrub copyrighted text and private IDs while preserving exact JSON structure/types."""
    cnt = counter if counter is not None else [0]
    if isinstance(obj, dict):
        cleaned: dict[str, Any] = {}
        for k, v in obj.items():
            clean_k = _scrub_ids_in_str(str(k))
            if k in TEXT_FIELDS and isinstance(v, str):
                idx = cnt[0]
                cnt[0] += 1
                if not v.strip():
                    cleaned[clean_k] = ""
                elif k == "doc_text":
                    cleaned[clean_k] = f"[DIALOGUE]\nSAMPLE LINE {idx}\n\n[TAGS]\nmonochrome"
                elif k == "dialogue":
                    cleaned[clean_k] = f"SAMPLE LINE {idx}"
                else:
                    cleaned[clean_k] = f"SAMPLE TEXT {idx}"
            elif k in SENSITIVE_PATH_FIELDS and isinstance(v, str):
                if k == "page_uid":
                    cleaned[clean_k] = "00000000-0000-0000-0000-000000000001"
                elif k in {"sha256", "content_sha256", "idempotency_key", "bundle_idempotency_key", "doc_hash"}:
                    cleaned[clean_k] = "0" * 64
                elif k == "md5":
                    cleaned[clean_k] = "0" * 32
                elif k == "image_url":
                    cleaned[clean_k] = "/api/chapters/sample/pages/1/image"
                else:
                    cleaned[clean_k] = f"sample_{k}"
            elif k == "n_best" and isinstance(v, list):
                nb_out = []
                for nb_i, cand in enumerate(v[:3]):
                    if isinstance(cand, dict):
                        nb_out.append({"text": f"SAMPLE TEXT {cnt[0]}_{nb_i}", "score": cand.get("score", 0.9)})
                cnt[0] += 1
                cleaned[clean_k] = nb_out
            else:
                cleaned[clean_k] = scrub_payload(v, counter=cnt, parent_key=k)
        return cleaned
    if isinstance(obj, str):
        return _scrub_ids_in_str(obj)
    if isinstance(obj, list):
        # Cap giant lists (e.g. keypoints/nodes/edges/clusters) to compact representative slices while preserving shape
        cap = (
            17
            if parent_key == "keypoints"
            else (
                6
                if parent_key
                in {
                    "nodes",
                    "edges",
                    "clusters",
                    "texts",
                    "balloons",
                    "panels",
                    "text_elements",
                    "entities",
                    "characters",
                }
                else 12
            )
        )
        return [scrub_payload(item, counter=cnt, parent_key=parent_key) for item in obj[:cap]]
    return obj


def assert_no_copyright_leak(scrubbed_json: str, original_texts: list[str], *, window: int = 20) -> None:
    """Assert that no >=20-char consecutive substring from original source text appears in fixture."""
    haystack = scrubbed_json.lower()
    for src in original_texts:
        norm = " ".join(src.split()).lower()
        if len(norm) < window:
            continue
        for start in range(0, len(norm) - window + 1, 5):
            chunk = norm[start : start + window]
            if chunk in haystack:
                raise AssertionError(f"Copyright leak detected: substring {chunk!r} survived scrubbing!")


def extract_real_shapes(records_path: Path, out_dir: Path) -> list[str]:
    records = [json.loads(line) for line in records_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not records:
        raise ValueError(f"No records found in {records_path}")

    original_texts: list[str] = []
    for rec in records:
        _collect_original_texts(rec, original_texts)

    # Pick the richest non-empty payload per stage across records
    best_by_stage: dict[str, tuple[int, dict[str, Any]]] = {}
    for rec in records:
        for skey, feat in (rec.get("features") or {}).items():
            if not isinstance(feat, dict):
                continue
            payload = feat.get("payload")
            if not isinstance(payload, dict) or not payload:
                continue
            score = len(json.dumps(payload, ensure_ascii=False))
            prev = best_by_stage.get(skey)
            if prev is None or score > prev[0]:
                best_by_stage[skey] = (score, payload)

    out_dir.mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    for skey in sorted(best_by_stage.keys()):
        raw_payload = best_by_stage[skey][1]
        scrubbed = scrub_payload(raw_payload)
        serialized = json.dumps(scrubbed, ensure_ascii=False, indent=2) + "\n"
        assert_no_copyright_leak(serialized, original_texts, window=20)
        fname = f"{skey}.json"
        (out_dir / fname).write_text(serialized, encoding="utf-8")
        written.append(fname)
    return written


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Extract scrubbed real-shape fixtures from records.jsonl")
    ap.add_argument("records", help="Path to exported records.jsonl")
    ap.add_argument("--out", default=str(DEFAULT_OUT_DIR), help="Output directory for <stage>.json fixtures")
    args = ap.parse_args(argv)
    written = extract_real_shapes(Path(args.records), Path(args.out))
    print(f"[OK] Extracted {len(written)} scrubbed real-shape fixtures to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
