"""Stage `cur.t1_stats`: Tier 1a image integrity, normalized statistics, perceptual hash & bimodal rules."""

from __future__ import annotations

import hashlib
import io
import math
import time
from collections.abc import AsyncIterator
from functools import lru_cache
from typing import Any

import cv2
import imagehash
import numpy as np
import yaml
from PIL import Image

from backend.services.semantic.config import SCHEMAS_DIR
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)

try:
    import pdqhash as _pdqhash  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - optional C++ extension
    _pdqhash = None


@lru_cache(maxsize=1)
def _default_thresholds_dict() -> dict[str, Any]:
    return yaml.safe_load((SCHEMAS_DIR / "curation_thresholds.default.yaml").read_text(encoding="utf-8"))


def _as_dict(thresholds: Any | None) -> dict[str, Any]:
    if thresholds is None:
        return _default_thresholds_dict()
    if hasattr(thresholds, "model_dump"):
        return thresholds.model_dump()
    if isinstance(thresholds, dict):
        return thresholds
    raise TypeError(f"Unsupported thresholds object: {type(thresholds)!r}")


def _corrupt_result(sha256_hex: str, md5_hex: str, reason: str) -> dict[str, Any]:
    return {
        "integrity": {"ok": False, "decoder": "pillow+opencv", "error": reason},
        "image": None,
        "hash": {
            "sha256": sha256_hex,
            "md5": md5_hex,
            "phash64": None,
            "pdq_hex": None,
            "pdq_quality": None,
        },
        "stats": None,
        "flags": [],
        "rule_hits": [{"rule": "R_CORRUPT", "fired": True}],
        "mode": "exact",
    }


def _shannon_entropy_bits(gray: np.ndarray) -> float:
    hist = np.bincount(gray.ravel(), minlength=256).astype(np.float64)
    total = float(hist.sum())
    if total <= 0.0:
        return 0.0
    probs = hist[hist > 0.0] / total
    entropy = float(-np.sum(probs * np.log2(probs)))
    return max(0.0, min(8.0, round(entropy, 6)))


def _colorfulness_hasler(bgr: np.ndarray) -> float:
    b = bgr[:, :, 0].astype(np.float32)
    g = bgr[:, :, 1].astype(np.float32)
    r = bgr[:, :, 2].astype(np.float32)
    rg = r - g
    yb = 0.5 * (r + g) - b
    std_root = math.sqrt(float(np.var(rg)) + float(np.var(yb)))
    mean_root = math.sqrt(float(np.mean(rg)) ** 2 + float(np.mean(yb)) ** 2)
    return round(std_root + 0.3 * mean_root, 6)


def compute_tier1_stats(
    image_bytes: bytes,
    *,
    thresholds: Any | None = None,
    expected_sha256: str | None = None,
) -> dict[str, Any]:
    """Compute exact Tier 1a pixel statistics, integrity, hashes, flags, and rule hits."""
    cfg = _as_dict(thresholds)
    img_cfg = cfg["image"]
    aspect_cfg = img_cfg["aspect"]
    blank_cfg = cfg["blank"]
    low_cfg = cfg["low_information"]
    blur_cfg = cfg["blur"]
    color_cfg = cfg["colorfulness"]
    ref_h = int(cfg.get("reference_height", 1024))
    max_pixels = int(img_cfg.get("max_pixels", 120_000_000))

    sha256_hex = hashlib.sha256(image_bytes).hexdigest()
    md5_hex = hashlib.md5(image_bytes).hexdigest()

    if not image_bytes:
        return _corrupt_result(sha256_hex, md5_hex, "EMPTY_BYTES")

    prev_limit = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = max_pixels
    pil_format = "UNKNOWN"
    try:
        with Image.open(io.BytesIO(image_bytes)) as hdr_img:
            pil_format = str(hdr_img.format or "UNKNOWN")
            w_hdr, h_hdr = hdr_img.size
            if w_hdr <= 0 or h_hdr <= 0 or (w_hdr * h_hdr) > max_pixels:
                return _corrupt_result(sha256_hex, md5_hex, f"DECOMPRESSION_BOMB:{w_hdr}x{h_hdr}")
            hdr_img.verify()

        with Image.open(io.BytesIO(image_bytes)) as img_obj:
            img_obj.load()
            width, height = img_obj.size
            if (width * height) > max_pixels:
                return _corrupt_result(sha256_hex, md5_hex, f"DECOMPRESSION_BOMB:{width}x{height}")
            phash64 = str(imagehash.phash(img_obj)).lower().zfill(16)
    except (Image.DecompressionBombError, OSError, SyntaxError, ValueError, RuntimeError) as exc:
        return _corrupt_result(sha256_hex, md5_hex, f"PIL_DECODE_FAILED:{exc}")
    finally:
        Image.MAX_IMAGE_PIXELS = prev_limit

    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    cv_img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if cv_img is None or cv_img.size == 0:
        return _corrupt_result(sha256_hex, md5_hex, "OPENCV_DECODE_FAILED")

    if cv_img.ndim == 2:
        channels = 1
        gray = cv_img
        colorfulness = 0.0
        color_mode = "GRAY"
        rgb_for_pdq = None
    else:
        raw_channels = int(cv_img.shape[2])
        if raw_channels == 4:
            bgr = cv2.cvtColor(cv_img, cv2.COLOR_BGRA2BGR)
        elif raw_channels >= 3:
            bgr = cv_img[:, :, :3]
        else:
            bgr = cv2.cvtColor(cv_img[:, :, 0], cv2.COLOR_GRAY2BGR)
        channels = 3
        colorfulness = _colorfulness_hasler(bgr)
        color_mode = "RGB" if colorfulness > 1.0 else "GRAY"
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        rgb_for_pdq = bgr[:, :, ::-1]

    pdq_hex: str | None = None
    pdq_quality: int | None = None
    if _pdqhash is not None:
        try:
            rgb_input = rgb_for_pdq if rgb_for_pdq is not None else cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)
            vec, qual = _pdqhash.compute(rgb_input)
            bits = "".join("1" if int(b) else "0" for b in vec)
            pdq_hex = f"{int(bits, 2):064x}"
            pdq_quality = int(qual)
        except Exception:
            pdq_hex = None
            pdq_quality = None

    interp = cv2.INTER_AREA if height >= ref_h else cv2.INTER_LINEAR
    w_ref = max(1, round(width * (ref_h / max(1, height))))
    gray_1024 = cv2.resize(gray, (w_ref, ref_h), interpolation=interp)

    entropy = _shannon_entropy_bits(gray_1024)
    lum_mean = round(float(gray_1024.mean()), 6)
    lum_std = round(float(gray_1024.std()), 6)
    white_level = int(blank_cfg.get("white_level", 245))
    black_level = int(blank_cfg.get("black_level", 10))
    white_ratio = round(float((gray_1024 >= white_level).mean()), 6)
    black_ratio = round(float((gray_1024 <= black_level).mean()), 6)
    lap_var_1024 = round(float(cv2.Laplacian(gray_1024, cv2.CV_64F, ksize=3).var()), 6)

    otsu_val, _ = cv2.threshold(gray_1024, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    t_high = max(10.0, float(otsu_val))
    t_low = 0.5 * t_high
    edges = cv2.Canny(gray_1024, t_low, t_high)
    canny_density = round(float((edges > 0).mean()), 6)
    ink_ratio = round(float((gray_1024 <= 64).mean()), 6)

    aspect = round(width / max(1, height), 6)
    short_side = min(width, height)

    flags: list[str] = []
    if expected_sha256 and expected_sha256.lower() != sha256_hex.lower():
        flags.append("HASH_MISMATCH")
    if colorfulness > float(color_cfg.get("color_page_min", 25.0)):
        flags.append("COLOR_PAGE")

    hard_min = int(img_cfg.get("hard_min_short_side", 400))
    soft_min = int(img_cfg.get("soft_min_short_side", 600))
    if hard_min <= short_side < soft_min:
        flags.append("LOW_RES")

    strip_max = float(aspect_cfg.get("strip_max", 0.25))
    banner_min = float(aspect_cfg.get("banner_min", 2.6))
    spread_lo, spread_hi = [float(x) for x in aspect_cfg.get("spread_range", [1.05, 2.2])]
    if aspect < strip_max:
        flags.append("LONG_STRIP")
    elif spread_lo <= aspect <= spread_hi:
        flags.append("NATIVE_SPREAD")

    r_too_small = short_side < hard_min
    r_blank = lum_std < float(blank_cfg.get("lum_std_max", 8.0)) and (
        white_ratio >= float(blank_cfg.get("tail_ratio_min", 0.985))
        or black_ratio >= float(blank_cfg.get("tail_ratio_min", 0.985))
    )
    r_low_info = (not r_blank) and (
        ink_ratio < float(low_cfg.get("ink_ratio_max", 0.003))
        and canny_density < float(low_cfg.get("canny_density_max", 0.002))
    )
    r_blurry = (not r_blank) and (
        lap_var_1024 < float(blur_cfg.get("lap_var_1024_max", 15.0))
        and canny_density < float(blur_cfg.get("canny_density_max", 0.004))
    )
    if r_blurry:
        flags.append("BLURRY")

    r_aspect = aspect < strip_max or aspect > banner_min

    rule_hits = [
        {"rule": "R_CORRUPT", "fired": False},
        {"rule": "R_TOO_SMALL", "fired": r_too_small},
        {"rule": "R_BLANK", "fired": r_blank},
        {"rule": "R_LOW_INFO", "fired": r_low_info},
        {"rule": "R_BLURRY", "fired": r_blurry},
        {"rule": "R_ASPECT", "fired": r_aspect},
    ]

    return {
        "integrity": {"ok": True, "decoder": "pillow+opencv"},
        "image": {
            "width": int(width),
            "height": int(height),
            "aspect": aspect,
            "file_size": len(image_bytes),
            "format": pil_format,
            "color_mode": color_mode,
            "channels": channels,
        },
        "hash": {
            "sha256": sha256_hex,
            "md5": md5_hex,
            "phash64": phash64,
            "pdq_hex": pdq_hex,
            "pdq_quality": pdq_quality,
        },
        "stats": {
            "entropy": entropy,
            "lum_mean": lum_mean,
            "lum_std": lum_std,
            "white_ratio": white_ratio,
            "black_ratio": black_ratio,
            "lap_var_1024": lap_var_1024,
            "canny_density": canny_density,
            "ink_ratio": ink_ratio,
            "colorfulness": colorfulness,
        },
        "flags": flags,
        "rule_hits": rule_hits,
        "mode": "exact",
    }


@register_stage("cur.t1_stats")
class Tier1StatsStage:
    """StageRunner implementation for `cur.t1_stats`."""

    stage_key = "cur.t1_stats"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        thresholds = ctx.get("thresholds") if isinstance(ctx, dict) else getattr(ctx, "thresholds", None)
        for unit in units:
            if unit.image_bytes is None:
                yield UnitFailure(
                    unit_id=unit.unit_id,
                    code="MISSING_IMAGE_BYTES",
                    message="ExecutionUnit missing image_bytes for cur.t1_stats",
                    retryable=True,
                )
                continue
            t0 = time.perf_counter()
            payload = compute_tier1_stats(
                unit.image_bytes,
                thresholds=thresholds,
                expected_sha256=unit.content_sha256,
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            yield UnitResult(
                payload=payload,
                mode="exact",
                quality={
                    "confidence": 1.0,
                    "warnings": [],
                    "flags": list(payload.get("flags", [])),
                },
                timings={"total_ms": elapsed_ms},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        p = result.payload
        integrity = p.get("integrity") or {}
        h = p.get("hash") or {}
        sha = h.get("sha256")
        if not isinstance(sha, str) or len(sha) != 64:
            issues.append(
                ValidationIssue(code="INVALID_SHA256", message="sha256 must be 64 hex chars", path="hash.sha256")
            )
        if not integrity.get("ok"):
            if p.get("image") is not None or p.get("stats") is not None:
                issues.append(
                    ValidationIssue(
                        code="CORRUPT_NON_NULL_FIELDS",
                        message="image and stats must be null when integrity.ok is False",
                        path="payload",
                    )
                )
            return issues

        stats = p.get("stats") or {}
        for rk in ("white_ratio", "black_ratio", "canny_density", "ink_ratio"):
            val = stats.get(rk)
            if val is None or not (0.0 <= float(val) <= 1.0):
                issues.append(
                    ValidationIssue(code="RATIO_OUT_OF_RANGE", message=f"{rk}={val} out of [0,1]", path=f"stats.{rk}")
                )
        ent = stats.get("entropy")
        if ent is None or not (0.0 <= float(ent) <= 8.0):
            issues.append(
                ValidationIssue(
                    code="ENTROPY_OUT_OF_RANGE", message=f"entropy={ent} out of [0,8]", path="stats.entropy"
                )
            )
        return issues
