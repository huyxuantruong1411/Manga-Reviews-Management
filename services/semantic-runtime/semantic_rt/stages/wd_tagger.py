"""WD-Tagger v3 (`SmilingWolf/wd-swinv2-tagger-v3`) ONNX runtime handler & preprocessing contract (`07B §3`, SF-304)."""

from __future__ import annotations

import csv
import hashlib
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np
from PIL import Image

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import (
    MAX_SAFE_IMAGE_PIXELS,
    get_cuda_vram_mb,
    get_or_load_session,
    guard_finite_array,
    is_cancelled,
)

_INDOOR_TAGS = {
    "indoors",
    "interior",
    "room",
    "bedroom",
    "classroom",
    "hallway",
    "kitchen",
    "office",
    "library",
    "shop",
}
_OUTDOOR_TAGS = {
    "outdoors",
    "sky",
    "cloud",
    "street",
    "city",
    "forest",
    "mountain",
    "beach",
    "ocean",
    "rooftop",
    "park",
}
_NIGHT_TAGS = {"night", "night_sky", "moonlight", "moon", "dark", "starry_sky"}
_SUNSET_TAGS = {"sunset", "twilight", "dusk", "orange_sky"}
_DAY_TAGS = {"day", "blue_sky", "sunlight"}
_RAIN_TAGS = {"rain", "raining", "raindrops", "umbrella"}
_SNOW_TAGS = {"snow", "snowing", "snowflakes"}


def derive_scene_from_tags(general_tags: list[dict[str, Any]]) -> dict[str, str]:
    """Derive coarse static scene labels (`indoor_outdoor`, `time_of_day`, `weather`) from general tags (`07B §3`)."""
    names = {str(t.get("tag", "")).lower().replace(" ", "_") for t in general_tags if float(t.get("p", 0.0)) >= 0.35}
    indoor_outdoor = "unknown"
    if names & _INDOOR_TAGS and not (names & _OUTDOOR_TAGS):
        indoor_outdoor = "indoors"
    elif names & _OUTDOOR_TAGS and not (names & _INDOOR_TAGS):
        indoor_outdoor = "outdoors"

    time_of_day = "unknown"
    if names & _NIGHT_TAGS:
        time_of_day = "night"
    elif names & _SUNSET_TAGS:
        time_of_day = "sunset"
    elif names & _DAY_TAGS:
        time_of_day = "day"

    weather = "unknown"
    if names & _RAIN_TAGS:
        weather = "rain"
    elif names & _SNOW_TAGS:
        weather = "snow"
    return {"indoor_outdoor": indoor_outdoor, "time_of_day": time_of_day, "weather": weather}


def preprocess_wd14(image: Image.Image | np.ndarray, size: int = 448) -> np.ndarray:
    """Mandatory WD-Tagger v3 preprocessing contract (`07B §3`, `5C §1.2`):

    1. Composite RGBA/LA/PA transparency onto pure white `(255, 255, 255)` RGB.
    2. Symmetric square white padding (`(255, 255, 255)`) to `max(H, W) x max(H, W)`.
    3. Bicubic resize to `448 x 448`.
    4. Convert RGB channel order to BGR.
    5. Output contiguous NHWC `float32` tensor of shape `(1, 448, 448, 3)` in `[0.0, 255.0]`.
    """
    if isinstance(image, np.ndarray):
        arr = image
        if arr.ndim == 2:
            pil_img = Image.fromarray(arr.astype(np.uint8), mode="L").convert("RGB")
        elif arr.shape[2] == 4:
            pil_img = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
        else:
            pil_img = Image.fromarray(arr[:, :, :3].astype(np.uint8), mode="RGB")
    else:
        pil_img = image

    if pil_img.mode in ("RGBA", "LA") or (pil_img.mode == "P" and "transparency" in pil_img.info):
        rgba = pil_img.convert("RGBA")
        canvas_bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        canvas_bg.alpha_composite(rgba)
        rgb_img = canvas_bg.convert("RGB")
    else:
        rgb_img = pil_img.convert("RGB")

    w, h = rgb_img.size
    side = max(w, h, 1)
    padded = Image.new("RGB", (side, side), (255, 255, 255))
    padded.paste(rgb_img, ((side - w) // 2, (side - h) // 2))

    if padded.size != (size, size):
        resized = padded.resize((size, size), Image.Resampling.BICUBIC)
    else:
        resized = padded

    rgb_arr = np.asarray(resized, dtype=np.uint8)
    bgr_arr = np.ascontiguousarray(rgb_arr[:, :, ::-1], dtype=np.float32)
    return bgr_arr[np.newaxis, :, :, :]


def selftest_wd14_preproc() -> None:
    """Startup self-test asserting shape `(1, 448, 448, 3)`, `float32`, white pad, alpha->white & RGB->BGR (`07B §3`)."""
    probe = np.zeros((20, 10, 4), dtype=np.uint8)
    probe[:10, :, :] = [255, 0, 0, 255]  # opaque red
    probe[10:, :, :] = [0, 0, 0, 0]  # transparent -> white
    ten = preprocess_wd14(probe, size=448)
    if ten.shape != (1, 448, 448, 3) or ten.dtype != np.float32:
        raise AssertionError(f"Invalid WD14 tensor shape/dtype: {ten.shape} {ten.dtype}")
    if not np.allclose(ten[0, 10, 10], [255.0, 255.0, 255.0], atol=1.5):
        raise AssertionError(f"WD14 white padding self-test failed: {ten[0, 10, 10]}")
    if not np.allclose(ten[0, 112, 224], [0.0, 0.0, 255.0], atol=2.5):
        raise AssertionError(f"WD14 RGB->BGR self-test failed: {ten[0, 112, 224]}")
    if not np.allclose(ten[0, 336, 224], [255.0, 255.0, 255.0], atol=1.5):
        raise AssertionError(f"WD14 alpha->white self-test failed: {ten[0, 336, 224]}")


def _crop_pil_box(rgb_pil: Image.Image, bbox: list[float], *, expand: float = 1.0) -> Image.Image:
    w, h = rgb_pil.size
    x1, y1, x2, y2 = [float(c) for c in (bbox or [0.0, 0.0, 1.0, 1.0])]
    if expand != 1.0:
        cx, cy = (x1 + x2) * 0.5, (y1 + y2) * 0.5
        bw, bh = (x2 - x1) * expand, (y2 - y1) * expand
        x1, x2 = max(0.0, cx - bw * 0.5), min(1.0, cx + bw * 0.5)
        y1, y2 = max(0.0, cy - bh * 0.5), min(1.0, cy + bh * 0.5)
    px1 = max(0, min(w - 1, int(round(x1 * w))))
    py1 = max(0, min(h - 1, int(round(y1 * h))))
    px2 = min(w, max(px1 + 1, int(round(x2 * w))))
    py2 = min(h, max(py1 + 1, int(round(y2 * h))))
    return rgb_pil.crop((px1, py1, px2, py2))


class _WDTaggerSession:
    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        import onnxruntime as ort  # type: ignore[import-not-found]

        selftest_wd14_preproc()
        mdir = Path(model_dir)
        onnx_path = mdir / "model.onnx"
        tags_path = mdir / "selected_tags.csv"
        if not onnx_path.is_file() or not tags_path.is_file():
            raise FileNotFoundError(f"Missing model.onnx or selected_tags.csv in {mdir}")

        csv_bytes = tags_path.read_bytes()
        self.tag_vocab_version = hashlib.sha256(csv_bytes).hexdigest()[:12]
        self.tags: list[tuple[str, str]] = []
        with tags_path.open("r", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                self.tags.append((str(row["name"]), str(row["category"])))

        providers = ["CPUExecutionProvider"]
        avail = ort.get_available_providers()
        if device_pref != "cpu" and "CUDAExecutionProvider" in avail:
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]

        self.session = ort.InferenceSession(str(onnx_path), providers=providers)
        self.input_name = self.session.get_inputs()[0].name
        self.output_name = self.session.get_outputs()[0].name
        in_shape = self.session.get_inputs()[0].shape
        self.input_size = int(in_shape[1]) if len(in_shape) >= 3 and isinstance(in_shape[1], int) else 448

    def predict_batch(
        self,
        crops: list[Image.Image],
        *,
        general_threshold: float = 0.35,
        character_threshold: float = 0.85,
        top_k: int = 64,
    ) -> list[dict[str, Any]]:
        if not crops:
            return []
        tensors = [preprocess_wd14(c, size=self.input_size) for c in crops]
        batch = np.concatenate(tensors, axis=0)
        probs_batch = np.asarray(self.session.run([self.output_name], {self.input_name: batch})[0], dtype=np.float32)
        guard_finite_array(probs_batch)

        out: list[dict[str, Any]] = []
        for row_idx in range(len(crops)):
            probs = probs_batch[row_idx]
            ratings: list[tuple[str, float]] = []
            general: list[dict[str, Any]] = []
            character: list[dict[str, Any]] = []
            for idx, (tag_name, cat) in enumerate(self.tags):
                p = max(0.0, min(1.0, float(probs[idx])))
                if cat == "9":
                    ratings.append((tag_name, p))
                elif cat == "0" and p >= general_threshold:
                    general.append({"tag": tag_name, "p": round(p, 6)})
                elif cat == "4" and p >= character_threshold:
                    character.append({"tag": tag_name, "p": round(p, 6)})

            general.sort(key=lambda d: d["p"], reverse=True)
            general = general[:top_k]
            character.sort(key=lambda d: d["p"], reverse=True)
            character = character[:16]
            rating_name = max(ratings, key=lambda kv: kv[1])[0] if ratings else "general"
            rating_conf = max(ratings, key=lambda kv: kv[1])[1] if ratings else 0.5

            out.append(
                {
                    "general": general,
                    "character_tags": character,
                    "rating": rating_name,
                    "rating_conf": round(rating_conf, 6),
                    "scene": derive_scene_from_tags(general),
                }
            )
        return out


@register_runtime_handler("ctx.tags")
def handle_ctx_tags(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "ctx.tags requires verified wd_swinv2_v3 model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("wd_tagger", env.models[0].dir, env.device),
            lambda: _WDTaggerSession(env.models[0].dir, device_pref=env.device),
        )
    except Exception as exc:
        emit(
            {"type": "error", "code": "MODEL_MISSING", "message": f"Failed initializing WD-Tagger ONNX session: {exc}"}
        )
        return 0, len(env.units), 0

    emit(
        {
            "type": "model_loaded",
            "model_key": env.models[0].model_key,
            "cache_hit": cache_hit,
            "load_ms": load_ms,
            "vram_mb": get_cuda_vram_mb(),
        }
    )

    gen_thr = float(env.config.get("general_threshold", 0.35))
    char_thr = float(env.config.get("character_threshold", 0.85))
    top_k = int(env.config.get("top_k", 64))

    ok = failed = skipped = 0
    for u in env.units:
        if is_cancelled(env.paths.cancel_token):
            emit({"type": "cancelled", "unit_id": u.unit_id})
            return ok, failed, skipped
        t0 = time.perf_counter()
        emit({"type": "unit_started", "unit_id": u.unit_id})
        if not u.image_path:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "MISSING_IMAGE_PATH",
                    "message": "image_path missing",
                    "retryable": False,
                }
            )
            failed += 1
            continue
        try:
            prev_max = Image.MAX_IMAGE_PIXELS
            Image.MAX_IMAGE_PIXELS = MAX_SAFE_IMAGE_PIXELS
            try:
                with Image.open(u.image_path) as im:
                    pil_rgb = im.convert("RGB")
            finally:
                Image.MAX_IMAGE_PIXELS = prev_max

            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            panels = bundle.get("panels") or [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}]
            entities = bundle.get("entities") or []

            panel_crops = [_crop_pil_box(pil_rgb, p.get("bbox") or [0.0, 0.0, 1.0, 1.0], expand=1.0) for p in panels]
            entity_crops = [
                _crop_pil_box(pil_rgb, e.get("body_bbox") or e.get("bbox") or [0.0, 0.0, 1.0, 1.0], expand=1.25)
                for e in entities
            ]

            all_preds = sess.predict_batch(
                [*panel_crops, *entity_crops],
                general_threshold=gen_thr,
                character_threshold=char_thr,
                top_k=top_k,
            )
            panel_preds = all_preds[: len(panels)]
            ent_preds = all_preds[len(panels) :]

            panels_out = [
                {
                    "panel_id": str(panels[i].get("panel_id") or f"p{i}"),
                    "general": panel_preds[i]["general"],
                    "character_tags": panel_preds[i]["character_tags"],
                    "scene": panel_preds[i]["scene"],
                    "rating": panel_preds[i]["rating"],
                    "q": {
                        "raw_conf": panel_preds[i]["rating_conf"],
                        "calibrated_conf": None,
                        "conf_status": "uncalibrated",
                    },
                }
                for i in range(len(panels))
            ]
            chars_out = [
                {
                    "entity_id": str(entities[i].get("entity_id") or f"e{i}"),
                    "panel_id": entities[i].get("panel_id"),
                    "tags": ent_preds[i]["general"],
                    "character_tags": ent_preds[i]["character_tags"],
                    "rating": ent_preds[i]["rating"],
                    "crop_expand": 1.25,
                    "q": {
                        "raw_conf": ent_preds[i]["rating_conf"],
                        "calibrated_conf": None,
                        "conf_status": "uncalibrated",
                    },
                }
                for i in range(len(entities))
            ]

            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {
                        "panels": panels_out,
                        "characters": chars_out,
                        "tag_vocab_version": sess.tag_vocab_version,
                        "thresholds": {"general": gen_thr, "character": char_thr, "top_k": top_k},
                    },
                    "mode": "model",
                    "quality": {"raw_conf": 0.9, "conf_status": "uncalibrated", "warnings": []},
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
        except Exception as exc:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "WD_TAGGER_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped
