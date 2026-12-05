"""Stage `txt.ocr`: V3 reuse, pre-OCR noise rejection, script/lang routing & Top-K (`07B §2`, SF-204)."""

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


def normalize_ocr_text(raw: str) -> str:
    """Cautious NFKC normalization strictly preserving Vietnamese diacritics (`07B §2`)."""
    norm = unicodedata.normalize("NFKC", raw or "")
    norm = re.sub(r"[ \t]+", " ", norm)
    return norm.strip()


def detect_text_lang_and_script(text: str) -> tuple[str, str]:
    if _JA_SCRIPT_RE.search(text):
        return "ja", "cjk"
    if _VI_DIACRITIC_RE.search(text):
        return "vi", "latin"
    return "en", "latin"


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

    # Pure high-frequency random noise has massive Canny edge density (>0.30) and lacks clean paper/dark background
    edges = cv2.Canny(crop_gray, 60, 160)
    canny_density = float(np.mean(edges > 0))
    white_bg = float(np.mean(crop_gray > 215))
    black_bg = float(np.mean(crop_gray < 40))
    if canny_density > 0.30 and white_bg < 0.20 and black_bg < 0.20:
        return False

    return True


def _point_in_bbox(cx: float, cy: float, bbox: list[float]) -> bool:
    return float(bbox[0]) <= cx <= float(bbox[2]) and float(bbox[1]) <= cy <= float(bbox[3])


def _recognize_sync(
    rgb: np.ndarray,
    *,
    panels: list[dict[str, Any]],
    balloons: list[dict[str, Any]],
    text_regions: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], int]:
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    h, w = gray.shape[:2]
    rejected_noise = 0

    # Validate explicit candidate text_regions first
    for tr in text_regions:
        bx1, by1, bx2, by2 = tr["bbox"]
        x1, y1 = max(0, int(bx1 * w)), max(0, int(by1 * h))
        x2, y2 = min(w, int(bx2 * w)), min(h, int(by2 * h))
        crop = gray[y1:y2, x1:x2]
        if not is_valid_text_crop(crop):
            rejected_noise += 1

    # If whole page is pure random noise or blank, reject without calling RapidOCR
    if not is_valid_text_crop(gray):
        return [], max(1, rejected_noise)

    ocr_res = ppocr_engine.recognize(rgb)
    texts: list[dict[str, Any]] = []
    sorted_spans = sorted(
        ocr_res.spans,
        key=lambda sp: (int(round(((float(sp.bbox[1]) + float(sp.bbox[3])) * 0.5) * 20.0)), float(sp.bbox[0])),
    )

    for idx, span in enumerate(sorted_spans):
        bx1, by1, bx2, by2 = [float(c) for c in span.bbox]
        x1, y1 = max(0, int(bx1 * w)), max(0, int(by1 * h))
        x2, y2 = min(w, int(bx2 * w)), min(h, int(by2 * h))
        crop = gray[y1:y2, x1:x2]
        if not is_valid_text_crop(crop):
            rejected_noise += 1
            continue

        raw_str = str(span.text_raw).strip()
        if not raw_str:
            continue
        norm_str = normalize_ocr_text(raw_str)
        lang, script = detect_text_lang_and_script(norm_str)

        cx = (bx1 + bx2) / 2.0
        cy = (by1 + by2) / 2.0
        matched_balloon = next((b["balloon_id"] for b in balloons if _point_in_bbox(cx, cy, b["bbox"])), None)
        matched_panel = next((p["panel_id"] for p in panels if _point_in_bbox(cx, cy, p["bbox"])), None)

        role = "speech" if matched_balloon else ("sfx" if len(norm_str) <= 6 and not matched_balloon else "narration")
        is_essential = role in {"speech", "narration"}
        conf = round(max(0.0, min(1.0, float(span.confidence))), 4)

        texts.append(
            {
                "text_id": f"t{idx}",
                "bbox": [round(bx1, 6), round(by1, 6), round(bx2, 6), round(by2, 6)],
                "panel_id": matched_panel,
                "balloon_id": matched_balloon,
                "role": role,
                "script": script,
                "lang": lang,
                "ocr_raw": raw_str,
                "normalized": norm_str,
                "n_best": [{"text": raw_str, "score": conf}],
                "is_essential_text": is_essential,
                "text_validity": "valid",
                "q": build_quality_block(raw_conf=conf, conf_status="uncalibrated"),
            }
        )

    return texts, rejected_noise


@register_stage("txt.ocr")
class TxtOcrStage:
    stage_key = "txt.ocr"

    def __init__(self, *, ja_runner: Any | None = None) -> None:
        self._custom_ja_runner = ja_runner is not None
        self._ja_runner = ja_runner or SubprocessStageRunner(
            stage_key="txt.ocr",
            stage_version="1.0.0",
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
                        norm_str = normalize_ocr_text(str(vt.get("ocr_normalized") or raw_str))
                        lang, script = detect_text_lang_and_script(norm_str)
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
                                "lang": str(vt.get("lang") or lang),
                                "ocr_raw": raw_str,
                                "normalized": norm_str,
                                "n_best": [{"text": raw_str, "score": conf}],
                                "is_essential_text": role in {"speech", "narration"},
                                "text_validity": "valid",
                                "q": build_quality_block(raw_conf=conf, conf_status="uncalibrated"),
                            }
                        )
                    ms = round((time.perf_counter() - t0) * 1000.0, 3)
                    yield UnitResult(
                        unit_id=u.unit_id,
                        payload={
                            "texts": reused_texts,
                            "engines": {"primary": "v3_reused"},
                            "reused_v3": True,
                            "n_best_supported": False,
                            "rejected_noise_count": 0,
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

                texts: list[dict[str, Any]] = []
                rejected_cnt = 0
                ja_engine_label = "unavailable"
                nbest_supported = False

                if ja_ready:
                    try:
                        ja_unit = ExecutionUnit(
                            unit_id=u.unit_id,
                            page_uid=u.page_uid,
                            image_bytes=u.image_bytes,
                            image_path=u.image_path,
                            inputs={"regions": text_regions},
                        )
                        async for ja_item in self._ja_runner.run([ja_unit], ctx_dict):
                            if isinstance(ja_item, UnitResult):
                                for idx, reg in enumerate(ja_item.payload.get("regions") or []):
                                    raw_str = str(reg.get("text") or "").strip()
                                    if not raw_str:
                                        continue
                                    norm_str = normalize_ocr_text(raw_str)
                                    lang, script = detect_text_lang_and_script(norm_str)
                                    bbox = [round(float(c), 6) for c in (reg.get("bbox") or [0.0, 0.0, 0.1, 0.1])]
                                    cx, cy = (bbox[0] + bbox[2]) * 0.5, (bbox[1] + bbox[3]) * 0.5
                                    matched_balloon = next(
                                        (b["balloon_id"] for b in balloons if _point_in_bbox(cx, cy, b["bbox"])),
                                        None,
                                    )
                                    matched_panel = next(
                                        (p["panel_id"] for p in panels if _point_in_bbox(cx, cy, p["bbox"])),
                                        None,
                                    )
                                    conf = round(max(0.0, min(1.0, float(reg.get("conf", 0.85)))), 4)
                                    cands = [dict(c) for c in (reg.get("n_best") or [{"text": raw_str, "score": conf}])]
                                    if not cands or cands[0].get("text") != raw_str:
                                        cands.insert(0, {"text": raw_str, "score": conf})
                                    role = (
                                        "speech" if matched_balloon else ("sfx" if len(norm_str) <= 6 else "narration")
                                    )
                                    texts.append(
                                        {
                                            "text_id": f"t{idx}",
                                            "bbox": bbox,
                                            "panel_id": matched_panel,
                                            "balloon_id": matched_balloon,
                                            "role": role,
                                            "script": script,
                                            "lang": lang,
                                            "ocr_raw": raw_str,
                                            "normalized": norm_str,
                                            "n_best": cands,
                                            "is_essential_text": role in {"speech", "narration"},
                                            "text_validity": "valid",
                                            "q": build_quality_block(raw_conf=conf, conf_status="uncalibrated"),
                                        }
                                    )
                                ja_engine_label = "manga_ocr_base"
                                nbest_supported = any(len(t.get("n_best") or []) > 1 for t in texts) or bool(texts)
                            break
                    except (MissingRuntimeModelError, Exception):
                        ja_engine_label = "unavailable"

                if not texts:
                    sem = get_cpu_semaphore()
                    async with sem:
                        texts, rejected_cnt = await asyncio.to_thread(
                            _recognize_sync,
                            rgb,
                            panels=panels,
                            balloons=balloons,
                            text_regions=text_regions,
                        )

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={
                        "texts": texts,
                        "engines": {"latin_vi": "rapidocr_ppocr", "ja": ja_engine_label},
                        "reused_v3": False,
                        "n_best_supported": nbest_supported,
                        "rejected_noise_count": rejected_cnt,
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
