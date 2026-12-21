"""Stage `txt.ocr`: V3 reuse, pre-OCR noise rejection, per-region routing, word splitting & plausibility (`RD-03`/`RD-04`)."""

from __future__ import annotations

import asyncio
import io
import re
import time
import unicodedata
from collections.abc import AsyncIterator
from typing import Any

import cv2
import numpy as np
import wordninja
from PIL import Image

from backend.services.semantic.bundle.v3_adapter import find_existing_v3, get_cpu_semaphore
from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner
from backend.services.vision.ocr.ppocr import ppocr_engine

_VI_DIACRITIC_RE = re.compile(r"[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]")
_JA_SCRIPT_RE = re.compile(r"[\u3040-\u30ff\u4e00-\u9faf]")
_LATIN_CHAR_RE = re.compile(r"[A-Za-z]")
_ALPHA_RUN_RE = re.compile(r"[A-Za-z]+")
_LATIN_LANG_PREFIXES = frozenset({"en", "vi", "fr", "es", "de", "pt", "it", "id", "pl", "tr"})
_JA_LANG_PREFIXES = frozenset({"ja", "jp"})
_COMMON_SHORT_EN = frozenset(
    {
        "a",
        "i",
        "am",
        "an",
        "as",
        "at",
        "be",
        "by",
        "do",
        "go",
        "he",
        "hi",
        "if",
        "in",
        "is",
        "it",
        "me",
        "my",
        "no",
        "of",
        "oh",
        "ok",
        "on",
        "or",
        "so",
        "to",
        "up",
        "us",
        "we",
        "ya",
        "yo",
    }
)
_WORDCOST: dict[str, float] = getattr(wordninja.DEFAULT_LANGUAGE_MODEL, "_wordcost", {})
PLAUSIBILITY_VALID_THRESHOLD = 0.45


def _normalize_lang_code(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    if not s:
        return ""
    return s.replace("_", "-").split("-", 1)[0]


def _script_char_counts(text: str) -> tuple[int, int, int]:
    """Return `(cjk_count, latin_count, vi_diacritic_count)` across alphabetic characters."""
    cjk = len(_JA_SCRIPT_RE.findall(text))
    vi = len(_VI_DIACRITIC_RE.findall(text))
    lat = len(_LATIN_CHAR_RE.findall(text)) + vi
    return cjk, lat, vi


def cjk_char_ratio(text: str) -> float:
    """Fraction of alphabetic/CJK characters that are Japanese kana or CJK ideographs."""
    cjk, lat, _ = _script_char_counts(text)
    total = cjk + lat
    return (cjk / total) if total > 0 else 0.0


def normalize_ocr_text(raw: str) -> str:
    """Cautious NFKC normalization strictly preserving Vietnamese diacritics (`07B §2`)."""
    norm = unicodedata.normalize("NFKC", raw or "")
    norm = re.sub(r"[ \t]+", " ", norm)
    return norm.strip()


def detect_text_lang_and_script(text: str) -> tuple[str, str]:
    """Ratio-based language/script detection (`RD-03`): requires >= 30% CJK ratio for `ja`."""
    cjk, lat, vi = _script_char_counts(text)
    total = cjk + lat
    if cjk > 0 and total > 0 and (cjk / total) >= 0.30:
        return "ja", "cjk"
    if vi > 0:
        return "vi", "latin"
    return "en", "latin"


def _restore_case(parts: list[str], original: str) -> str:
    if original.isupper():
        return " ".join(p.upper() for p in parts)
    if original[:1].isupper() and original[1:].islower():
        if parts:
            return " ".join([parts[0].capitalize(), *parts[1:]])
    return " ".join(parts)


def split_glued_latin_text(text: str) -> str:
    """Split glued space-less Latin tokens with `wordninja` while leaving `ocr_raw` untouched (`RD-04`)."""
    if not text or _VI_DIACRITIC_RE.search(text) or cjk_char_ratio(text) >= 0.30:
        return text

    whole_spaceless_long = len(text) > 12 and " " not in text

    def _split_match(m: re.Match[str]) -> str:
        tok = m.group(0)
        low = tok.lower()
        # Keep genuine dictionary words unless forced by >15-char glued token
        if len(tok) <= 15 and low in _WORDCOST and _WORDCOST[low] < 13.5:
            return tok
        if len(tok) > 15 or (whole_spaceless_long and len(tok) >= 5):
            parts = wordninja.split(low)
            if len(parts) > 1:
                return _restore_case(parts, tok)
            return tok
        if len(tok) >= 5 and low not in _WORDCOST:
            parts = wordninja.split(low)
            if 2 <= len(parts) <= 4:
                # Accept split when every piece is a common/known English token
                all_known = all(
                    (p in _COMMON_SHORT_EN) or (len(p) >= 2 and p in _WORDCOST and _WORDCOST[p] < 12.2) for p in parts
                )
                # Avoid splitting into noisy 1-letter fragments like "w n o"
                single_letters = sum(1 for p in parts if len(p) == 1)
                if all_known and single_letters <= 1:
                    return _restore_case(parts, tok)
        return tok

    out = _ALPHA_RUN_RE.sub(_split_match, text)
    out = re.sub(r"[ \t]+", " ", out).strip()
    return out


def compute_ocr_plausibility(text: str, *, lang: str = "en", script: str = "latin") -> float:
    """Compute linguistic plausibility in `[0, 1]` independent of OCR `raw_conf` (`RD-04`)."""
    cleaned = (text or "").strip()
    if not cleaned:
        return 0.0

    cjk, lat, vi = _script_char_counts(cleaned)
    digits = sum(1 for ch in cleaned if ch.isdigit())
    alnum = cjk + lat + digits
    if alnum == 0:
        return 0.0

    non_space = [ch for ch in cleaned if not ch.isspace()]
    symbol_ratio = (len(non_space) - alnum) / max(1, len(non_space))

    if script == "cjk" or lang == "ja":
        cjk_share = cjk / max(1, alnum)
        max_run = 1
        cur = 1
        for i in range(1, len(cleaned)):
            if cleaned[i] == cleaned[i - 1]:
                cur += 1
                max_run = max(max_run, cur)
            else:
                cur = 1
        rep_pen = 0.25 if max_run >= 6 else 0.0
        sym_pen = max(0.0, symbol_ratio - 0.35) * 0.8
        score = min(1.0, 0.35 + 0.65 * cjk_share) - rep_pen - sym_pen
        return round(max(0.0, min(1.0, score)), 4)

    # Pure numeric/code labels like "2", "727", "[2014]", "#650yen"
    if lat == 0 and digits > 0:
        return round(max(0.0, min(1.0, 0.85 - max(0.0, symbol_ratio - 0.45))), 4)

    if lang == "vi" or vi > 0:
        tokens = re.findall(r"[A-Za-zÀ-ỹ]+", cleaned)
        long_pen = 0.35 if any(len(t) > 15 for t in tokens) else 0.0
        sym_pen = max(0.0, symbol_ratio - 0.30) * 0.8
        return round(max(0.0, min(1.0, 0.88 - long_pen - sym_pen)), 4)

    # Latin/English plausibility
    raw_tokens = re.findall(r"[A-Za-z]+", cleaned)
    if not raw_tokens:
        return 0.2

    known_weight = 0.0
    total_weight = 0.0
    for tok in raw_tokens:
        low = tok.lower()
        w = float(len(low))
        total_weight += w
        if len(low) == 1:
            known_weight += w * (0.75 if low in {"a", "i"} else 0.15)
        elif low in _WORDCOST:
            cost = _WORDCOST[low]
            if cost < 10.5:
                known_weight += w * 1.0
            elif cost < 12.8:
                known_weight += w * 0.72
            else:
                known_weight += w * 0.35
        else:
            known_weight += 0.0
    dict_ratio = known_weight / max(1.0, total_weight)

    # Penalty for unsplit ultra-long tokens or tiny single-letter noise fragmentation
    max_tok_len = max(len(t) for t in raw_tokens)
    mean_tok_len = sum(len(t) for t in raw_tokens) / len(raw_tokens)
    one_char_ratio = sum(1 for t in raw_tokens if len(t) == 1 and t.lower() not in {"a", "i"}) / len(raw_tokens)
    if max_tok_len > 15:
        len_score = 0.15
    elif mean_tok_len < 1.7 and len(raw_tokens) >= 4:
        len_score = 0.25
    elif mean_tok_len > 11.0:
        len_score = 0.45
    else:
        len_score = 1.0

    # Vowel share among Latin letters (healthy English ~ 0.28..0.55)
    alpha_all = "".join(raw_tokens).lower()
    vowels = sum(1 for ch in alpha_all if ch in "aeiouy")
    v_ratio = vowels / max(1, len(alpha_all))
    if 0.22 <= v_ratio <= 0.62:
        vowel_score = 1.0
    elif 0.12 <= v_ratio <= 0.75:
        vowel_score = 0.55
    else:
        vowel_score = 0.15

    # Penalize gibberish split into many tiny 2-3 char fragments of low-cost noise
    short_frag_pen = 0.0
    if len(raw_tokens) >= 6:
        avg_len_all = len(alpha_all) / len(raw_tokens)
        oov_share = sum(1 for t in raw_tokens if len(t) >= 3 and t.lower() not in _WORDCOST) / len(raw_tokens)
        if oov_share >= 0.30:
            short_frag_pen += 0.30 * oov_share
        if avg_len_all < 2.6:
            short_frag_pen += 0.20

    # Excessive repeated character run (e.g. "ZZZZZZ")
    max_run = 1
    cur = 1
    for i in range(1, len(alpha_all)):
        if alpha_all[i] == alpha_all[i - 1]:
            cur += 1
            max_run = max(max_run, cur)
        else:
            cur = 1
    rep_pen = 0.25 if max_run >= 5 else 0.0
    sym_pen = max(0.0, symbol_ratio - 0.30) * 0.7
    frag_pen = one_char_ratio * 0.35

    score = 0.58 * dict_ratio + 0.22 * len_score + 0.20 * vowel_score - rep_pen - sym_pen - frag_pen - short_frag_pen
    # If original input had zero spaces and >18 letters and >35% of split chunks are weak/short, cap plausibility
    return round(max(0.0, min(1.0, score)), 4)


def evaluate_text_validity(
    normalized: str,
    *,
    ocr_raw: str = "",
    lang: str = "en",
    script: str = "latin",
) -> tuple[float, str]:
    """Return `(plausibility, text_validity)` where low-plausibility OCR is flagged for exclusion from RAG/embed."""
    plaus = compute_ocr_plausibility(normalized, lang=lang, script=script)
    # Additional degradation penalty if raw was a giant spaceless garbage string (>20 chars, no spaces)
    raw_stripped = (ocr_raw or "").strip()
    if script == "latin" and len(raw_stripped) >= 20 and " " not in raw_stripped:
        raw_alpha = _LATIN_CHAR_RE.findall(raw_stripped)
        if len(raw_alpha) >= 20:
            # Check how clean the wordninja segmentation actually was (average word length & top-dict coverage)
            toks = re.findall(r"[A-Za-z]+", normalized)
            if toks:
                common_hits = sum(
                    1 for t in toks if len(t) >= 2 and t.lower() in _WORDCOST and _WORDCOST[t.lower()] < 9.5
                )
                common_ratio = common_hits / len(toks)
                if common_ratio < 0.65:
                    plaus = round(min(plaus, 0.38 * common_ratio + 0.12), 4)

    cjk, lat, _ = _script_char_counts(normalized)
    digits = sum(1 for ch in normalized if ch.isdigit())
    if (cjk + lat + digits) == 0:
        return 0.0, "low_plausibility"
    if (cjk + lat) >= 6 and plaus < PLAUSIBILITY_VALID_THRESHOLD:
        return plaus, "low_plausibility"
    return plaus, "valid"


def is_valid_text_crop(crop_gray: np.ndarray) -> bool:
    """Reject blank or pure uniform/Gaussian noise regions BEFORE invoking OCR (`5C §2.2`)."""
    if crop_gray.size < 64:
        return False
    std_val = float(np.std(crop_gray))
    if std_val < 6.0:
        return False

    ink_ratio = float(np.mean(crop_gray < 170))
    if ink_ratio < 0.004 or ink_ratio > 0.96:
        return False

    edges = cv2.Canny(crop_gray, 60, 160)
    canny_density = float(np.mean(edges > 0))
    white_bg = float(np.mean(crop_gray > 215))
    black_bg = float(np.mean(crop_gray < 40))
    if canny_density > 0.30 and white_bg < 0.20 and black_bg < 0.20:
        return False

    return True


def _preprocess_small_text_crop(rgb_crop: np.ndarray) -> np.ndarray:
    """Upscale 2x (Lanczos) + gentle CLAHE local contrast for small text crops (< 24px lines, `RD-04`)."""
    ch, cw = rgb_crop.shape[:2]
    if ch <= 0 or cw <= 0:
        return rgb_crop
    needs_upscale = min(ch, cw) < 110 or ch < 140
    out = rgb_crop
    if needs_upscale and max(ch, cw) <= 720:
        out = cv2.resize(out, (cw * 2, ch * 2), interpolation=cv2.INTER_LANCZOS4)
        lab = cv2.cvtColor(out, cv2.COLOR_RGB2LAB)
        clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(4, 4))
        lab[:, :, 0] = clahe.apply(lab[:, :, 0])
        out = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
    return out


def _point_in_bbox(cx: float, cy: float, bbox: list[float]) -> bool:
    return bbox[0] <= cx <= bbox[2] and bbox[1] <= cy <= bbox[3]


def _sort_spans_reading_order(spans: list[tuple[list[float], str, float]]) -> list[tuple[list[float], str, float]]:
    """Sort horizontal text lines cleanly top-to-bottom, then left-to-right within the same line."""
    if len(spans) <= 1:
        return spans
    heights = [max(1e-4, sp[0][3] - sp[0][1]) for sp in spans]
    med_h = sorted(heights)[len(heights) // 2]
    line_tol = max(0.008, med_h * 0.55)

    by_y = sorted(spans, key=lambda sp: ((sp[0][1] + sp[0][3]) * 0.5, sp[0][0]))
    lines: list[list[tuple[list[float], str, float]]] = []
    for sp in by_y:
        cy = (sp[0][1] + sp[0][3]) * 0.5
        if not lines:
            lines.append([sp])
            continue
        prev_cy = sum((x[0][1] + x[0][3]) * 0.5 for x in lines[-1]) / len(lines[-1])
        if abs(cy - prev_cy) <= line_tol:
            lines[-1].append(sp)
        else:
            lines.append([sp])

    ordered: list[tuple[list[float], str, float]] = []
    for ln in lines:
        ln.sort(key=lambda sp: sp[0][0])
        ordered.extend(ln)
    return ordered


def _build_text_record(
    *,
    text_id: str,
    bbox: list[float],
    raw_str: str,
    conf: float,
    engine: str,
    panels: list[dict[str, Any]],
    balloons: list[dict[str, Any]],
    n_best: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    base_norm = normalize_ocr_text(raw_str)
    lang, script = detect_text_lang_and_script(base_norm)
    norm_str = split_glued_latin_text(base_norm) if script == "latin" else base_norm
    # Re-verify lang/script after splitting
    lang, script = detect_text_lang_and_script(norm_str)
    plaus, validity = evaluate_text_validity(norm_str, ocr_raw=raw_str, lang=lang, script=script)

    cx = (bbox[0] + bbox[2]) * 0.5
    cy = (bbox[1] + bbox[3]) * 0.5
    matched_balloon = next((b["balloon_id"] for b in balloons if _point_in_bbox(cx, cy, b["bbox"])), None)
    matched_panel = next((p["panel_id"] for p in panels if _point_in_bbox(cx, cy, p["bbox"])), None)
    role = "speech" if matched_balloon else ("sfx" if len(norm_str) <= 6 and not matched_balloon else "narration")
    is_essential = role in {"speech", "narration"} and validity == "valid"

    cands = [dict(c) for c in (n_best or [{"text": raw_str, "score": conf}])]
    if not cands or cands[0].get("text") != raw_str:
        cands.insert(0, {"text": raw_str, "score": conf})

    return {
        "text_id": text_id,
        "bbox": [round(float(c), 6) for c in bbox[:4]],
        "panel_id": matched_panel,
        "balloon_id": matched_balloon,
        "role": role,
        "script": script,
        "lang": lang,
        "engine": engine,
        "ocr_raw": raw_str,
        "normalized": norm_str,
        "n_best": cands,
        "is_essential_text": is_essential,
        "plausibility": plaus,
        "text_validity": validity,
        "q": build_quality_block(raw_conf=conf, conf_status="uncalibrated"),
    }


def _recognize_regions_rapidocr_sync(
    rgb: np.ndarray,
    *,
    text_regions: list[dict[str, Any]],
) -> tuple[dict[int, tuple[list[float], str, float]], int]:
    """Phase-1 per-region RapidOCR with 2x Lanczos/CLAHE upscaling for small text crops (`RD-03`/`RD-04`)."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    h, w = gray.shape[:2]
    rejected_noise = 0
    per_region: dict[int, tuple[list[float], str, float]] = {}

    if not is_valid_text_crop(gray):
        return {}, max(1, len(text_regions))

    for r_idx, tr in enumerate(text_regions):
        rb = tr.get("bbox")
        if not isinstance(rb, (list, tuple)) or len(rb) < 4:
            continue
        bx1, by1, bx2, by2 = [float(c) for c in rb[:4]]
        pad_x = max(4, int(round((bx2 - bx1) * w * 0.06)))
        pad_y = max(4, int(round((by2 - by1) * h * 0.06)))
        x1 = max(0, int(round(bx1 * w)) - pad_x)
        y1 = max(0, int(round(by1 * h)) - pad_y)
        x2 = min(w, int(round(bx2 * w)) + pad_x)
        y2 = min(h, int(round(by2 * h)) + pad_y)
        if x2 - x1 < 8 or y2 - y1 < 8:
            rejected_noise += 1
            continue
        crop_gray = gray[y1:y2, x1:x2]
        if not is_valid_text_crop(crop_gray):
            rejected_noise += 1
            continue

        crop_rgb = rgb[y1:y2, x1:x2]
        prep = _preprocess_small_text_crop(crop_rgb)
        ocr_res = ppocr_engine.recognize(prep)

        spans: list[tuple[list[float], str, float]] = []
        for sp in ocr_res.spans:
            raw = sp.text_raw.strip()
            if not raw:
                continue
            sb = [float(c) for c in sp.bbox]
            conf = round(max(0.0, min(1.0, float(sp.confidence))), 4)
            spans.append((sb, raw, conf))

        if not spans:
            continue
        ordered = _sort_spans_reading_order(spans)
        joined = " ".join(item[1] for item in ordered).strip()
        mean_conf = round(sum(item[2] for item in ordered) / len(ordered), 4)
        per_region[r_idx] = ([bx1, by1, bx2, by2], joined, mean_conf)

    return per_region, rejected_noise


def _recognize_fullpage_rapidocr_sync(
    rgb: np.ndarray,
    *,
    panels: list[dict[str, Any]],
    balloons: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], int]:
    """Fallback whole-page RapidOCR when YOLO `text_regions` are absent."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    h, w = gray.shape[:2]
    rejected_noise = 0
    if not is_valid_text_crop(gray):
        return [], 1

    ocr_res = ppocr_engine.recognize(rgb)
    valid_spans: list[tuple[list[float], str, float]] = []
    for span in ocr_res.spans:
        bx1, by1, bx2, by2 = [float(c) for c in span.bbox]
        x1, y1 = max(0, int(bx1 * w)), max(0, int(by1 * h))
        x2, y2 = min(w, int(bx2 * w)), min(h, int(by2 * h))
        if not is_valid_text_crop(gray[y1:y2, x1:x2]):
            rejected_noise += 1
            continue
        raw_str = span.text_raw.strip()
        if not raw_str:
            continue
        conf = round(max(0.0, min(1.0, float(span.confidence))), 4)
        valid_spans.append(([bx1, by1, bx2, by2], raw_str, conf))

    ordered = _sort_spans_reading_order(valid_spans)
    texts = [
        _build_text_record(
            text_id=f"t{idx}",
            bbox=mb,
            raw_str=raw_str,
            conf=conf,
            engine="rapidocr_ppocr",
            panels=panels,
            balloons=balloons,
        )
        for idx, (mb, raw_str, conf) in enumerate(ordered)
    ]
    return texts, rejected_noise


def _should_route_region_to_manga_ocr(
    *,
    region_bbox: list[float],
    rapid_text: str | None,
    rapid_plaus: float,
    chap_lang: str,
    orig_lang: str,
    custom_ja_runner: bool,
) -> bool:
    """Per-region Phase-2 routing decision (`RD-03` #1)."""
    bw = max(1e-5, float(region_bbox[2]) - float(region_bbox[0]))
    bh = max(1e-5, float(region_bbox[3]) - float(region_bbox[1]))
    is_vertical = (bh / bw) >= 1.25

    if chap_lang in _JA_LANG_PREFIXES:
        return True
    if rapid_text:
        if cjk_char_ratio(rapid_text) >= 0.50:
            return True
        # Strong Latin result on a non-Japanese chapter NEVER goes to manga-ocr (even if vertical!)
        if cjk_char_ratio(rapid_text) < 0.30 and rapid_plaus >= PLAUSIBILITY_VALID_THRESHOLD:
            return False
    # RapidOCR returned nothing or very weak result
    if chap_lang in _LATIN_LANG_PREFIXES:
        # Even in an EN chapter, vertical Japanese cover/SFX blocks with empty RapidOCR may still be JA if original is JA
        return bool(is_vertical and (orig_lang in _JA_LANG_PREFIXES) and not rapid_text)
    if custom_ja_runner and not rapid_text:
        return True
    return bool(is_vertical and (not rapid_text or rapid_plaus < PLAUSIBILITY_VALID_THRESHOLD))


@register_stage("txt.ocr")
class TxtOcrStage:
    stage_key = "txt.ocr"

    def __init__(self, *, ja_runner: Any | None = None) -> None:
        self._custom_ja_runner = ja_runner is not None
        self._ja_runner = ja_runner or SubprocessStageRunner(
            stage_key="txt.ocr",
            stage_version="1.1.0",
            mode="model",
            model_keys=["manga_ocr_base"],
        )

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        rd = (
            self._ja_runner.readiness_sync(sem)
            if hasattr(self._ja_runner, "readiness_sync")
            else Readiness(status="degraded", mode="model", reasons=["MODEL_NOT_INSTALLED:manga_ocr_base"])
        )
        if rd.status == "ready":
            return rd
        return Readiness(
            status="degraded",
            mode="model",
            reasons=["MODEL_NOT_INSTALLED:manga_ocr_base"],
            missing_models=["manga_ocr_base"],
        )

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        db = ctx_dict.get("db")
        sem_cfg: SemanticSettings = ctx_dict.get("sem_settings") or get_semantic_settings()
        ctx_dict.setdefault("sem_settings", sem_cfg)
        model_records = ctx_dict.get("model_records") or {}
        ja_ready = (
            self._custom_ja_runner
            or (model_records.get("manga_ocr_base") or {}).get("status") == "verified"
            or (
                hasattr(self._ja_runner, "readiness_sync") and self._ja_runner.readiness_sync(sem_cfg).status == "ready"
            )
        )

        for u in units:
            t0 = time.perf_counter()
            try:
                lay = u.inputs.get("bun.layout") or {}
                ord_doc = u.inputs.get("bun.order") or {}
                panels = ord_doc.get("panels") or lay.get("panels") or []
                balloons = ord_doc.get("balloons") or lay.get("balloons") or []
                text_regions = lay.get("text_regions") or []

                # 1. Check verified V3 reuse (`06 §4`, `07B §2`)
                existing_v3 = await find_existing_v3(db, u.content_sha256 or "")
                if existing_v3 is not None and isinstance(existing_v3.get("texts"), list):
                    reused_texts: list[dict[str, Any]] = []
                    for idx, vt in enumerate(existing_v3["texts"]):
                        raw_str = str(vt.get("ocr_raw") or vt.get("text") or "").strip()
                        if not raw_str:
                            continue
                        norm_raw = normalize_ocr_text(str(vt.get("ocr_normalized") or raw_str))
                        lang_det, script = detect_text_lang_and_script(norm_raw)
                        lang = str(vt.get("lang") or lang_det)
                        plaus, validity = evaluate_text_validity(norm_raw, ocr_raw=raw_str, lang=lang, script=script)
                        conf = round(float(vt.get("confidence", 0.9)), 4)
                        bbox = [round(float(x), 6) for x in (vt.get("bbox") or [0.0, 0.0, 0.1, 0.1])]
                        cx, cy = (bbox[0] + bbox[2]) / 2.0, (bbox[1] + bbox[3]) / 2.0
                        matched_balloon = vt.get("balloon_id") or next(
                            (b["balloon_id"] for b in balloons if _point_in_bbox(cx, cy, b["bbox"])),
                            None,
                        )
                        matched_panel = vt.get("panel_id") or next(
                            (p["panel_id"] for p in panels if _point_in_bbox(cx, cy, p["bbox"])),
                            None,
                        )
                        role = str(vt.get("role") or ("speech" if matched_balloon else "narration"))
                        reused_texts.append(
                            {
                                "text_id": f"t{idx}",
                                "bbox": bbox,
                                "panel_id": matched_panel,
                                "balloon_id": matched_balloon,
                                "role": role,
                                "script": script,
                                "lang": lang,
                                "engine": "v3_reused",
                                "ocr_raw": raw_str,
                                "normalized": norm_raw,
                                "n_best": [{"text": raw_str, "score": conf}],
                                "is_essential_text": role in {"speech", "narration"} and validity == "valid",
                                "plausibility": plaus,
                                "text_validity": validity,
                                "q": build_quality_block(raw_conf=conf, conf_status="uncalibrated"),
                            }
                        )
                    ms = round((time.perf_counter() - t0) * 1000.0, 3)
                    yield UnitResult(
                        unit_id=u.unit_id,
                        payload={
                            "texts": reused_texts,
                            "engines": {"primary": "v3_reused"},
                            "routed_language": "v3_reused",
                            "reused_v3": True,
                            "n_best_supported": False,
                            "rejected_noise_count": 0,
                            "low_plausibility_count": sum(
                                1 for t in reused_texts if t.get("text_validity") == "low_plausibility"
                            ),
                        },
                        mode="model",
                        quality={"raw_conf": 0.92, "conf_status": "uncalibrated"},
                        timings={"total_ms": ms},
                    )
                    continue

                if u.image_bytes is None:
                    yield UnitFailure(
                        unit_id=u.unit_id,
                        code="MISSING_IMAGE_BYTES",
                        message="txt.ocr requires image_bytes when V3 cache is absent",
                        retryable=False,
                    )
                    continue

                with Image.open(io.BytesIO(u.image_bytes)) as im:
                    rgb = np.asarray(im.convert("RGB"), dtype=np.uint8)

                chap_lang = _normalize_lang_code((u.context or {}).get("chapter_language"))
                orig_lang = _normalize_lang_code((u.context or {}).get("manga_original_language"))
                ja_engine_label = "unavailable"
                nbest_supported = False
                rejected_cnt = 0
                texts: list[dict[str, Any]] = []

                if text_regions:
                    # Two-phase PER-REGION routing (`RD-03`): 1 region -> 1 engine -> 1 result
                    rapid_by_idx: dict[int, dict[str, Any]] = {}
                    if chap_lang not in _JA_LANG_PREFIXES:
                        sem = get_cpu_semaphore()
                        async with sem:
                            raw_rapid, rejected_cnt = await asyncio.to_thread(
                                _recognize_regions_rapidocr_sync,
                                rgb,
                                text_regions=text_regions,
                            )
                        for r_idx, (rbbox, rtxt, rconf) in raw_rapid.items():
                            rapid_by_idx[r_idx] = _build_text_record(
                                text_id=f"t{r_idx}",
                                bbox=rbbox,
                                raw_str=rtxt,
                                conf=rconf,
                                engine="rapidocr_ppocr",
                                panels=panels,
                                balloons=balloons,
                            )

                    # Phase 2: Select ONLY regions that warrant manga-ocr
                    ja_indices: list[int] = []
                    ja_input_regions: list[dict[str, Any]] = []
                    for r_idx, tr in enumerate(text_regions):
                        rb = tr.get("bbox")
                        if not isinstance(rb, (list, tuple)) or len(rb) < 4:
                            continue
                        rapid_rec = rapid_by_idx.get(r_idx)
                        rapid_txt = str(rapid_rec["normalized"]) if rapid_rec else None
                        rapid_plaus = float(rapid_rec["plausibility"]) if rapid_rec else 0.0
                        if _should_route_region_to_manga_ocr(
                            region_bbox=[float(c) for c in rb[:4]],
                            rapid_text=rapid_txt,
                            rapid_plaus=rapid_plaus,
                            chap_lang=chap_lang,
                            orig_lang=orig_lang,
                            custom_ja_runner=self._custom_ja_runner,
                        ):
                            ja_indices.append(r_idx)
                            ja_input_regions.append(
                                {
                                    "text_id": f"r{r_idx}",
                                    "bbox": [round(float(c), 6) for c in rb[:4]],
                                }
                            )

                    ja_by_idx: dict[int, dict[str, Any]] = {}
                    if ja_input_regions and ja_ready:
                        try:
                            ja_unit = ExecutionUnit(
                                unit_id=u.unit_id,
                                page_uid=u.page_uid,
                                image_bytes=u.image_bytes,
                                image_path=u.image_path,
                                inputs={"regions": ja_input_regions},
                            )
                            async for ja_item in self._ja_runner.run([ja_unit], ctx_dict):
                                if isinstance(ja_item, UnitResult):
                                    ja_engine_label = "manga_ocr_base"
                                    returned = ja_item.payload.get("regions") or []
                                    for pos, reg in enumerate(returned):
                                        raw_str = str(reg.get("text") or "").strip()
                                        if not raw_str:
                                            continue
                                        # Map back to region index via `text_id="r{idx}"` or positional fallback
                                        rid = str(reg.get("text_id") or "")
                                        if rid.startswith("r") and rid[1:].isdigit():
                                            target_idx = int(rid[1:])
                                        elif pos < len(ja_indices):
                                            target_idx = ja_indices[pos]
                                        else:
                                            continue
                                        bbox = [
                                            round(float(c), 6)
                                            for c in (reg.get("bbox") or text_regions[target_idx]["bbox"])[:4]
                                        ]
                                        conf = round(max(0.0, min(1.0, float(reg.get("conf", 0.85)))), 4)
                                        ja_by_idx[target_idx] = _build_text_record(
                                            text_id=f"t{target_idx}",
                                            bbox=bbox,
                                            raw_str=raw_str,
                                            conf=conf,
                                            engine="manga_ocr_base",
                                            panels=panels,
                                            balloons=balloons,
                                            n_best=reg.get("n_best"),
                                        )
                                break
                        except (MissingRuntimeModelError, Exception):
                            ja_engine_label = "unavailable"

                    # If Japanese chapter failed manga-ocr, fallback cleanly to RapidOCR per region
                    if chap_lang in _JA_LANG_PREFIXES and not ja_by_idx:
                        sem = get_cpu_semaphore()
                        async with sem:
                            raw_rapid, rejected_cnt = await asyncio.to_thread(
                                _recognize_regions_rapidocr_sync,
                                rgb,
                                text_regions=text_regions,
                            )
                        for r_idx, (rbbox, rtxt, rconf) in raw_rapid.items():
                            rapid_by_idx[r_idx] = _build_text_record(
                                text_id=f"t{r_idx}",
                                bbox=rbbox,
                                raw_str=rtxt,
                                conf=rconf,
                                engine="rapidocr_ppocr",
                                panels=panels,
                                balloons=balloons,
                            )

                    # Reconcile: STRICTLY at most 1 final result per text_region
                    final_records: list[dict[str, Any]] = []
                    for r_idx in range(len(text_regions)):
                        r_rec = rapid_by_idx.get(r_idx)
                        j_rec = ja_by_idx.get(r_idx)
                        chosen: dict[str, Any] | None = None
                        if r_rec and j_rec:
                            # Prefer manga-ocr for genuine Japanese (>=50% CJK), else higher plausibility
                            if (
                                cjk_char_ratio(j_rec["normalized"]) >= 0.50
                                and cjk_char_ratio(r_rec["normalized"]) >= 0.30
                            ):
                                chosen = j_rec
                            elif float(j_rec["plausibility"]) > float(r_rec["plausibility"]) + 0.05:
                                chosen = j_rec
                            else:
                                chosen = r_rec
                        elif j_rec is not None:
                            chosen = j_rec
                        elif r_rec is not None:
                            chosen = r_rec
                        if chosen is not None:
                            final_records.append(chosen)

                    # Deterministic sequential text_ids
                    for out_i, rec in enumerate(final_records):
                        rec["text_id"] = f"t{out_i}"
                    texts = final_records
                    nbest_supported = any(
                        t.get("engine") == "manga_ocr_base" and len(t.get("n_best") or []) > 1 for t in texts
                    )
                else:
                    # No YOLO text_regions available -> fallback full-page RapidOCR
                    sem = get_cpu_semaphore()
                    async with sem:
                        texts, rejected_cnt = await asyncio.to_thread(
                            _recognize_fullpage_rapidocr_sync,
                            rgb,
                            panels=panels,
                            balloons=balloons,
                        )

                used_engines = {str(t.get("engine") or "") for t in texts}
                if chap_lang:
                    routed_lang = chap_lang
                elif "manga_ocr_base" in used_engines and "rapidocr_ppocr" in used_engines:
                    routed_lang = "mixed"
                elif "manga_ocr_base" in used_engines:
                    routed_lang = "ja"
                else:
                    routed_lang = "latin_auto"

                low_plaus_cnt = sum(1 for t in texts if t.get("text_validity") == "low_plausibility")
                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={
                        "texts": texts,
                        "engines": {"latin_vi": "rapidocr_ppocr", "ja": ja_engine_label},
                        "routed_language": routed_lang,
                        "reused_v3": False,
                        "n_best_supported": nbest_supported,
                        "rejected_noise_count": rejected_cnt,
                        "low_plausibility_count": low_plaus_cnt,
                    },
                    mode="model",
                    quality={"raw_conf": 0.9, "conf_status": "uncalibrated"},
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="TXT_OCR_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        seen_ids: set[str] = set()
        for idx, t in enumerate(result.payload.get("texts") or []):
            tid = str(t.get("text_id", ""))
            if tid in seen_ids:
                issues.append(ValidationIssue(code="DUPLICATE_TEXT_ID", message=tid, path=f"texts[{idx}]"))
            seen_ids.add(tid)
            if t.get("text_validity") == "rejected_noise":
                issues.append(
                    ValidationIssue(
                        code="NOISE_TEXT_EMITTED",
                        message="Rejected noise must not be emitted in texts[]",
                        path=f"texts[{idx}]",
                    )
                )
            nbest = t.get("n_best") or []
            if not nbest or nbest[0].get("text") != t.get("ocr_raw"):
                issues.append(
                    ValidationIssue(
                        code="NBEST_MISMATCH",
                        message="n_best[0].text must equal ocr_raw",
                        path=f"texts[{idx}].n_best",
                    )
                )
        return issues
