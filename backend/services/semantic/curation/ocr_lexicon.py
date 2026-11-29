"""Stage `cur.t2_ocr_lexicon`: strictly gated RapidOCR + EN/VI scanlation regex lexicon (04 §5.3, 07A §1)."""

from __future__ import annotations

import asyncio
import time
import unicodedata
from collections.abc import AsyncIterator, Callable
from typing import Any

import cv2
import numpy as np

from backend.services.semantic.bundle.v3_adapter import get_cpu_semaphore
from backend.services.semantic.curation.prompts import LEXICON_PATTERNS, LEXICON_SATURATION
from backend.services.semantic.curation.thresholds import CurationThresholds, load_effective_thresholds
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.vision.ocr.ppocr import ppocr_engine


def _as_thresholds(thresholds: Any | None) -> CurationThresholds:
    if thresholds is None:
        cfg, _ = load_effective_thresholds()
        return cfg
    if isinstance(thresholds, CurationThresholds):
        return thresholds
    if isinstance(thresholds, dict):
        return CurationThresholds.model_validate(thresholds)
    raise TypeError(f"Unsupported thresholds type: {type(thresholds)!r}")


def should_run_ocr_lexicon(
    *,
    page_number: int,
    chapter_page_count: int,
    layout: dict[str, Any] | None,
    dedup: dict[str, Any] | None,
    zeroshot_margin: float | None,
    low_info_fired: bool,
    thresholds: CurationThresholds,
) -> tuple[bool, str]:
    """Return `(should_run, gated_reason)` skipping ~70-80% mid-chapter narrative pages."""
    edge_win = thresholds.ocr_gating.edge_window
    run_ambiguous = thresholds.ocr_gating.run_when_ambiguous

    if edge_win > 0 and (page_number <= edge_win or page_number >= max(1, chapter_page_count) - edge_win + 1):
        return True, "edge_page"

    if low_info_fired:
        return True, "low_info"

    doc_freq = int((dedup or {}).get("cross_chapter_doc_freq", 1) or 1)
    if doc_freq >= 2:
        return True, "repeated_cluster"

    if run_ambiguous:
        if zeroshot_margin is not None and zeroshot_margin < thresholds.zeroshot.margin_ambiguous:
            return True, "ambiguous_zeroshot"
        panel_count = int((layout or {}).get("panel_count", 0) or 0)
        bubble_count = int((layout or {}).get("bubble_count", 0) or 0)
        if bubble_count == 0 and panel_count <= 1:
            return True, "sparse_structure"

    return False, "not_needed"


def match_scanlation_lexicon(text: str) -> tuple[dict[str, float], list[str]]:
    """Normalize (NFKC, preserving diacritics) and score 5 scanlation/promo regex groups in [0, 1]."""
    norm_text = unicodedata.normalize("NFKC", text or "")
    hits: dict[str, float] = {}
    matched_terms: list[str] = []

    for group, pattern in LEXICON_PATTERNS.items():
        matches = [m.group(0) for m in pattern.finditer(norm_text)]
        sat = LEXICON_SATURATION.get(group, 1.0)
        hits[group] = round(min(1.0, len(matches) / max(1.0, sat)), 6)
        for term in matches:
            if term not in matched_terms and len(matched_terms) < 30:
                matched_terms.append(term)

    return hits, matched_terms


def _extract_lines_with_ppocr(img: np.ndarray) -> list[str]:
    res = ppocr_engine.recognize(img)
    return [span.text_raw for span in res.spans if span.text_raw]


async def compute_ocr_lexicon(
    image_bytes: bytes | None,
    *,
    page_number: int,
    chapter_page_count: int,
    layout: dict[str, Any] | None = None,
    dedup: dict[str, Any] | None = None,
    zeroshot_margin: float | None = None,
    low_info_fired: bool = False,
    thresholds: Any | None = None,
    ocr_fn: Callable[[np.ndarray], list[str] | Any] | None = None,
) -> dict[str, Any]:
    """Run gated OCR & lexicon matching on edge/suspicious pages only."""
    cfg = _as_thresholds(thresholds)
    should_run, reason = should_run_ocr_lexicon(
        page_number=page_number,
        chapter_page_count=chapter_page_count,
        layout=layout,
        dedup=dedup,
        zeroshot_margin=zeroshot_margin,
        low_info_fired=low_info_fired,
        thresholds=cfg,
    )
    if not should_run:
        return {
            "ran": False,
            "gated_reason": reason,
            "char_count": 0,
            "text_density": 0.0,
            "line_count": 0,
            "hits": {k: 0.0 for k in LEXICON_PATTERNS},
            "matched_terms": [],
            "engine": "rapidocr",
        }

    if not image_bytes:
        return {
            "ran": False,
            "gated_reason": "missing_bytes",
            "char_count": 0,
            "text_density": 0.0,
            "line_count": 0,
            "hits": {k: 0.0 for k in LEXICON_PATTERNS},
            "matched_terms": [],
            "engine": "rapidocr",
        }

    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        return {
            "ran": False,
            "gated_reason": "decode_failed",
            "char_count": 0,
            "text_density": 0.0,
            "line_count": 0,
            "hits": {k: 0.0 for k in LEXICON_PATTERNS},
            "matched_terms": [],
            "engine": "rapidocr",
        }

    h, w = img.shape[:2]
    fn = ocr_fn or _extract_lines_with_ppocr
    sem = get_cpu_semaphore()
    async with sem:
        raw_lines = await asyncio.to_thread(fn, img)

    if hasattr(raw_lines, "spans"):
        lines = [str(s.text_raw) for s in raw_lines.spans if getattr(s, "text_raw", None)]
    else:
        lines = [str(x) for x in (raw_lines or []) if str(x).strip()]

    joined = "\n".join(lines)
    non_ws_chars = sum(1 for ch in joined if not ch.isspace())
    mp = max(0.01, (w * h) / 1_000_000.0)
    text_density = round(non_ws_chars / (mp * 1000.0), 6)
    hits, matched_terms = match_scanlation_lexicon(joined)

    return {
        "ran": True,
        "gated_reason": reason,
        "char_count": non_ws_chars,
        "text_density": text_density,
        "line_count": len(lines),
        "hits": hits,
        "matched_terms": matched_terms,
        "engine": "rapidocr",
    }


@register_stage("cur.t2_ocr_lexicon")
class Tier2OcrLexiconStage:
    """StageRunner implementation for `cur.t2_ocr_lexicon`."""

    stage_key = "cur.t2_ocr_lexicon"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="gated")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        thresholds = ctx.get("thresholds") if isinstance(ctx, dict) else getattr(ctx, "thresholds", None)
        ocr_fn = ctx.get("ocr_fn") if isinstance(ctx, dict) else getattr(ctx, "ocr_fn", None)
        for unit in units:
            t0 = time.perf_counter()
            inputs = unit.inputs or {}
            payload = await compute_ocr_lexicon(
                unit.image_bytes,
                page_number=int(inputs.get("page_number", 1)),
                chapter_page_count=int(inputs.get("chapter_page_count", 1)),
                layout=inputs.get("layout"),
                dedup=inputs.get("dedup"),
                zeroshot_margin=inputs.get("zeroshot_margin"),
                low_info_fired=bool(inputs.get("low_info_fired", False)),
                thresholds=thresholds,
                ocr_fn=ocr_fn,
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            yield UnitResult(
                payload=payload,
                mode="gated",
                quality={"confidence": 0.9 if payload["ran"] else 1.0, "warnings": [], "flags": []},
                timings={"total_ms": elapsed_ms},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        p = result.payload
        if int(p.get("char_count", -1)) < 0:
            issues.append(
                ValidationIssue(code="NEGATIVE_CHAR_COUNT", message="char_count must be >= 0", path="char_count")
            )
        for k, val in (p.get("hits") or {}).items():
            if not (0.0 <= float(val) <= 1.0):
                issues.append(
                    ValidationIssue(code="HIT_OUT_OF_RANGE", message=f"hits[{k}]={val} out of [0,1]", path=f"hits.{k}")
                )
        return issues
