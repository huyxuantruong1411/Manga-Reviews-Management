"""SigLIP 2 NaFlex runtime stage handlers for `cur.t2_zeroshot`, `vis.siglip2`, and `chr.emotion_manpu` (`04 §5.2`, `07B §1,3`)."""

from __future__ import annotations

import math
import time
from typing import Any, Callable

import numpy as np
from PIL import Image

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import (
    get_cuda_vram_mb,
    get_or_load_session,
    guard_finite_array,
    is_cancelled,
    l2_normalize_np,
    load_rgb_image_safe,
    save_npz_vectors,
)

EMOTION_CLASSES_8: tuple[str, ...] = (
    "neutral",
    "happy",
    "sad",
    "angry",
    "surprised",
    "scared",
    "disgusted",
    "embarrassed",
)

EMOTION_TO_VA: dict[str, tuple[float, float]] = {
    "neutral": (0.0, 0.15),
    "happy": (0.80, 0.65),
    "sad": (-0.75, 0.30),
    "angry": (-0.75, 0.85),
    "surprised": (0.20, 0.85),
    "scared": (-0.80, 0.90),
    "disgusted": (-0.70, 0.60),
    "embarrassed": (-0.15, 0.65),
}

TAG_TO_MANPU_MAP: dict[str, str] = {
    "anger_vein": "popping_vein",
    "vein": "popping_vein",
    "sweatdrop": "sweat_drop",
    "sweat": "sweat_drop",
    "teardrop": "sweat_drop",
    "heart": "heart",
    "flower": "flower_bg",
    "sparkles": "sparkles",
    "blush_stickers": "blush_lines",
    "shock": "shock_lines",
    "gloom_(expression)": "gloom_lines",
    "exclamation_mark": "exclamation",
    "question_mark": "question",
    "musical_note": "music_note",
    "steam": "steam",
}

TAG_EMOTION_POLARITY: dict[str, str] = {
    "smile": "happy",
    "happy": "happy",
    "laughing": "happy",
    "grin": "happy",
    "crying": "sad",
    "tears": "sad",
    "sad": "sad",
    "angry": "angry",
    "glaring": "angry",
    "surprised": "surprised",
    "scared": "scared",
    "disgusted": "disgusted",
    "blush": "embarrassed",
    "embarrassed": "embarrassed",
    "expressionless": "neutral",
}
POSITIVE_EMOTIONS = frozenset({"happy"})
NEGATIVE_EMOTIONS = frozenset({"sad", "angry", "scared", "disgusted"})

EMOTION_PROMPTS_8: dict[str, list[str]] = {
    "neutral": [
        "calm neutral expressionless black and white manga face",
        "ordinary relaxed anime character face with neutral mouth",
    ],
    "happy": [
        "smiling happy cheerful manga character face",
        "bright grinning anime portrait with joyful eyes",
    ],
    "sad": [
        "sad crying melancholic manga character face",
        "tearful gloomy anime portrait looking downcast",
    ],
    "angry": [
        "angry furious shouting manga character face",
        "scowling glaring anime portrait with furrowed brows",
    ],
    "surprised": [
        "surprised shocked wide-eyed manga character face",
        "astonished anime portrait with open mouth in surprise",
    ],
    "scared": [
        "scared frightened terrified manga character face",
        "panicked trembling anime portrait in fear",
    ],
    "disgusted": [
        "disgusted repulsed sneering manga character face",
        "unimpressed grimacing anime portrait with disdain",
    ],
    "embarrassed": [
        "embarrassed blushing shy flustered manga character face",
        "bashful awkward anime portrait blushing nervously",
    ],
}

DEFAULT_CURATION_PROMPTS: dict[str, list[str]] = {
    "narrative_bw": [
        "a black and white Japanese manga comic page with multiple panels and speech bubbles",
        "monochrome manga storyboard page with ink drawings, screentone shading and dialogue",
        "a sequential narrative manga page showing characters talking inside framed panels",
    ],
    "narrative_color": [
        "a full-color manga comic page with narrative panels and speech balloons",
        "colored comic book story page with sequential action panels",
    ],
    "credit_recruit": [
        "a scanlation group credit page listing translator, cleaner, redrawer and typesetter",
        "a manga fan translation recruitment poster asking to join Discord server",
        "a graphic notice banner with Patreon donation link, QR code and staff credits",
    ],
    "cover_toc_promo": [
        "a Japanese manga magazine cover with bold promotional typography and price tag",
        "a manga volume front cover illustration with title logo and author name",
        "a book table of contents page with chapter list and page numbers",
    ],
    "text_only_tl_note": [
        "a plain white or black text-only page with translator notes and long English paragraphs",
        "an announcement notice screen with pure text and no comic panels",
    ],
    "fanart_meme": [
        "a single standalone anime fanart illustration without comic panels or gutters",
        "an internet meme image or joke edit placed at the end of a manga chapter",
    ],
}


def encode_images_with_fp32_fallback(
    *,
    images: list[Image.Image],
    encode_fn: Callable[[list[Image.Image], str], np.ndarray],
    preferred_dtype: str = "fp16",
    batch_size: int = 8,
) -> tuple[np.ndarray, list[str]]:
    """Batch-encode PIL images with deterministic chunking and automatic FP16->FP32 NaN fallback (`07B §1`)."""
    warnings: list[str] = []
    if not images:
        return np.zeros((0, 0), dtype=np.float32), warnings

    bsz = max(1, int(batch_size))
    dtype_used = preferred_dtype
    chunks: list[np.ndarray] = []

    for start in range(0, len(images), bsz):
        batch = images[start : start + bsz]
        try:
            feats = encode_fn(batch, dtype_used)
            guard_finite_array(feats)
        except ValueError:
            if dtype_used != "fp32":
                dtype_used = "fp32"
                if "FP16_NAN_FALLBACK_FP32" not in warnings:
                    warnings.append("FP16_NAN_FALLBACK_FP32")
                feats = encode_fn(batch, "fp32")
                guard_finite_array(feats)
            else:
                raise
        chunks.append(l2_normalize_np(feats))

    return np.vstack(chunks).astype(np.float32), warnings


def _as_feature_tensor(out: Any) -> Any:
    if hasattr(out, "float"):
        return out
    if hasattr(out, "pooler_output") and out.pooler_output is not None:
        return out.pooler_output
    if hasattr(out, "last_hidden_state"):
        return out.last_hidden_state[:, 0, :]
    if isinstance(out, (tuple, list)) and out:
        return out[0]
    return out


class _Siglip2Session:
    def __init__(self, model_dir: str, *, device_pref: str = "auto", precision_pref: str = "auto") -> None:
        import torch  # type: ignore[import-not-found]
        from transformers import AutoModel, AutoProcessor  # type: ignore[import-not-found]

        self.torch = torch
        self.device = "cuda" if (device_pref != "cpu" and torch.cuda.is_available()) else "cpu"
        self.preferred_dtype = "fp16" if (self.device == "cuda" and precision_pref != "fp32") else "fp32"
        load_dtype = torch.float16 if self.preferred_dtype == "fp16" else torch.float32
        self.processor = AutoProcessor.from_pretrained(model_dir, local_files_only=True)
        self.model = AutoModel.from_pretrained(
            model_dir,
            local_files_only=True,
            torch_dtype=load_dtype,
            low_cpu_mem_usage=True,
        )
        self.model.eval().to(self.device)
        self.dim = int(
            getattr(getattr(self.model.config, "vision_config", None), "hidden_size", 0)
            or getattr(self.model.config, "projection_dim", 1152)
        )

    def encode_texts_grouped(self, groups: dict[str, list[str]]) -> tuple[dict[str, np.ndarray], float, float]:
        torch = self.torch
        group_vecs: dict[str, np.ndarray] = {}
        with torch.no_grad():
            for gname, prompts in groups.items():
                inputs = self.processor(
                    text=prompts,
                    padding="max_length",
                    max_length=64,
                    truncation=True,
                    return_tensors="pt",
                ).to(self.device)
                feats = _as_feature_tensor(self.model.get_text_features(**inputs)).float().cpu().numpy()
                feats = l2_normalize_np(feats)
                centroid = l2_normalize_np(np.mean(feats, axis=0))
                group_vecs[gname] = centroid
        logit_scale = float(getattr(self.model, "logit_scale", torch.tensor(math.log(10.0))).exp().item())
        logit_bias = float(getattr(self.model, "logit_bias", torch.tensor(-10.0)).item())
        return group_vecs, logit_scale, logit_bias

    def encode_images(
        self,
        images: list[Image.Image],
        *,
        batch_size: int = 8,
        max_num_patches: int = 256,
    ) -> tuple[np.ndarray, list[str]]:
        torch = self.torch

        def _run_batch(batch_imgs: list[Image.Image], dtype_name: str) -> np.ndarray:
            inputs = self.processor(
                images=batch_imgs,
                max_num_patches=max_num_patches,
                return_tensors="pt",
            ).to(self.device)
            use_fp16 = dtype_name == "fp16" and self.device == "cuda"
            t_dtype = torch.float16 if use_fp16 else torch.float32
            try:
                self.model.to(dtype=t_dtype)
                if "pixel_values" in inputs:
                    inputs["pixel_values"] = inputs["pixel_values"].to(dtype=t_dtype)
                with torch.no_grad():
                    feats = _as_feature_tensor(self.model.get_image_features(**inputs)).float().cpu().numpy()
                return feats
            except RuntimeError:
                if self.device == "cuda" and not use_fp16:
                    # 6 GB VRAM fallback when FP32 cast exceeds CUDA memory
                    self.device = "cpu"
                    self.model.to(device="cpu", dtype=torch.float32)
                    inputs = inputs.to("cpu")
                    if "pixel_values" in inputs:
                        inputs["pixel_values"] = inputs["pixel_values"].to(dtype=torch.float32)
                    with torch.no_grad():
                        feats = _as_feature_tensor(self.model.get_image_features(**inputs)).float().cpu().numpy()
                    return feats
                raise

        return encode_images_with_fp32_fallback(
            images=images,
            encode_fn=_run_batch,
            preferred_dtype=self.preferred_dtype,
            batch_size=batch_size,
        )


def _crop_bbox(rgb: np.ndarray, bbox: list[float], *, expand: float = 1.0) -> Image.Image:
    h, w = rgb.shape[:2]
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
    return Image.fromarray(rgb[py1:py2, px1:px2], mode="RGB")


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, x))))


@register_runtime_handler("cur.t2_zeroshot")
def handle_cur_t2_zeroshot(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "cur.t2_zeroshot requires verified siglip2 model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("siglip2", env.models[0].dir, env.device, env.precision),
            lambda: _Siglip2Session(env.models[0].dir, device_pref=env.device, precision_pref=env.precision),
        )
    except ImportError as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"SigLIP2 runtime dependency missing: {exc}"})
        return 0, len(env.units), 0

    prompts = dict(env.config.get("prompts") or DEFAULT_CURATION_PROMPTS)
    text_vecs, logit_scale, logit_bias = sess.encode_texts_grouped(prompts)
    emit(
        {
            "type": "model_loaded",
            "model_key": env.models[0].model_key,
            "cache_hit": cache_hit,
            "load_ms": load_ms,
            "vram_mb": get_cuda_vram_mb(),
        }
    )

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
            rgb = load_rgb_image_safe(u.image_path)
            max_patches = int(env.config.get("max_num_patches", 256))
            feats, warns = sess.encode_images(
                [Image.fromarray(rgb, mode="RGB")], batch_size=1, max_num_patches=max_patches
            )
            z_img = feats[0]
            probs = {
                gname: round(_sigmoid(logit_scale * float(np.dot(z_img, z_txt)) + logit_bias), 6)
                for gname, z_txt in text_vecs.items()
            }
            keep_max = max(probs.get("narrative_bw", 0.0), probs.get("narrative_color", 0.0))
            junk_max = max(
                probs.get("credit_recruit", 0.0),
                probs.get("cover_toc_promo", 0.0),
                probs.get("text_only_tl_note", 0.0),
                probs.get("fanart_meme", 0.0),
            )
            margin = round(keep_max - junk_max, 6)
            vec_path = save_npz_vectors(env.paths.results_dir, u.unit_id, {"page": z_img})
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {
                        "probs": probs,
                        "margin": margin,
                        "model": {"model_key": env.models[0].model_key, "dim": int(z_img.size)},
                        "q": {
                            "raw_conf": round(max(keep_max, junk_max), 6),
                            "conf_status": "uncalibrated",
                            "calibrated_conf": None,
                            "warnings": warns,
                        },
                    },
                    "vectors_path": vec_path,
                    "vector_slots": [{"slot": "page", "key": "page", "normalized": True}],
                    "mode": "zero_shot",
                    "quality": {
                        "raw_conf": round(max(keep_max, junk_max), 6),
                        "conf_status": "uncalibrated",
                        "warnings": warns,
                    },
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
        except Exception as exc:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "SIGLIP2_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped


@register_runtime_handler("vis.siglip2")
def handle_vis_siglip2(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "vis.siglip2 requires verified siglip2 model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("siglip2", env.models[0].dir, env.device, env.precision),
            lambda: _Siglip2Session(env.models[0].dir, device_pref=env.device, precision_pref=env.precision),
        )
    except ImportError as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"SigLIP2 runtime dependency missing: {exc}"})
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

    max_patches = int(env.config.get("max_num_patches", 256))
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
            rgb = load_rgb_image_safe(u.image_path)
            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            panels = bundle.get("panels") or []
            imgs = [Image.fromarray(rgb, mode="RGB")]
            for p in panels:
                imgs.append(_crop_bbox(rgb, p.get("bbox") or [0.0, 0.0, 1.0, 1.0]))

            feats, warns = sess.encode_images(imgs, batch_size=env.batch_size, max_num_patches=max_patches)
            arrays: dict[str, np.ndarray] = {"page": feats[0]}
            vector_slots = [{"slot": "page", "key": "page", "normalized": True}]
            panel_recs = []
            for idx, p in enumerate(panels):
                k = f"panel_{idx}"
                slot = f"panel:{idx}"
                arrays[k] = feats[idx + 1]
                vector_slots.append({"slot": slot, "key": k, "normalized": True})
                panel_recs.append(
                    {"panel_id": str(p.get("panel_id") or f"p{idx}"), "slot": slot, "dim": int(feats.shape[1])}
                )

            vec_path = save_npz_vectors(env.paths.results_dir, u.unit_id, arrays)
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {
                        "page": {"slot": "page", "dim": int(feats.shape[1])},
                        "panels": panel_recs,
                        "model": {"model_key": env.models[0].model_key, "dim": int(feats.shape[1])},
                        "preproc": {"max_num_patches": max_patches},
                    },
                    "vectors_path": vec_path,
                    "vector_slots": vector_slots,
                    "mode": "model",
                    "quality": {"raw_conf": 1.0, "conf_status": "uncalibrated", "warnings": warns},
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
        except Exception as exc:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "SIGLIP2_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped


@register_runtime_handler("chr.emotion_manpu")
def handle_chr_emotion_zeroshot(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "No SigLIP2 checkpoint verified"})
        return 0, len(env.units), 0
    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("siglip2", env.models[0].dir, env.device, env.precision),
            lambda: _Siglip2Session(env.models[0].dir, device_pref=env.device, precision_pref=env.precision),
        )
    except ImportError as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"SigLIP2 runtime dependency missing: {exc}"})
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

    text_vecs, logit_scale, logit_bias = sess.encode_texts_grouped(EMOTION_PROMPTS_8)

    # Contextual prior calibration (`RD-07`): measure prompt bias on neutral/blank crops
    neutral_blanks = [
        Image.new("RGB", (64, 64), (242, 242, 242)),
        Image.new("RGB", (64, 64), (192, 192, 192)),
        Image.new("RGB", (64, 64), (128, 128, 128)),
    ]
    blank_feats, _ = sess.encode_images(neutral_blanks, batch_size=3, max_num_patches=64)
    blank_logits = np.array(
        [[logit_scale * float(np.dot(bf, text_vecs[c])) + logit_bias for c in EMOTION_CLASSES_8] for bf in blank_feats],
        dtype=np.float32,
    )
    prior_logits = np.mean(blank_logits, axis=0)

    min_face_px = int((env.config or {}).get("min_face_px", 28))
    margin_tau = float((env.config or {}).get("unknown_margin_tau", 0.05))
    cal_table = (env.config or {}).get("calibration_table")
    cal_temp: float | None = None
    cal_bias: np.ndarray | None = None
    cal_active = False
    if isinstance(cal_table, dict) and cal_table.get("promoted_tier") == "T0":
        raw_t = float(cal_table.get("temperature") or 1.0)
        raw_b = cal_table.get("bias")
        if raw_t > 0 and isinstance(raw_b, list) and len(raw_b) == len(EMOTION_CLASSES_8):
            cal_temp = raw_t
            cal_bias = np.array([float(x) for x in raw_b], dtype=np.float32)
            cal_active = True

    ok = failed = skipped = 0
    for u in env.units:
        t0 = time.perf_counter()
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
        rgb = load_rgb_image_safe(u.image_path)
        img_h, img_w = rgb.shape[:2]
        bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
        entities = [
            e
            for e in (bundle.get("entities") or [])
            if isinstance(e, dict)
            and not (str(e.get("kind") or "").strip().lower() == "body" and not e.get("face_bbox"))
        ]
        if not entities:
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"characters": [], "experimental": True, "note": "zero_shot_requires_face_entities"},
                    "mode": "zero_shot",
                    "quality": {
                        "raw_conf": 1.0,
                        "conf_status": "uncalibrated",
                        "warnings": ["ZERO_SHOT_NOT_SPECIALIZED_MODEL"],
                    },
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
            continue

        tags_doc = u.inputs.get("ctx.tags") or {}
        panel_tags_by_id = {
            str(p.get("panel_id")): list(p.get("general") or [])
            for p in (tags_doc.get("panels") or [])
            if isinstance(p, dict) and p.get("panel_id")
        }
        char_tags_by_id = {
            str(c.get("entity_id")): list(c.get("tags") or [])
            for c in (tags_doc.get("characters") or [])
            if isinstance(c, dict) and c.get("entity_id")
        }

        crops = [
            _crop_bbox(rgb, e.get("face_bbox") or e.get("bbox") or [0.0, 0.0, 1.0, 1.0], expand=1.25) for e in entities
        ]
        feats, warns = sess.encode_images(crops, batch_size=env.batch_size, max_num_patches=128)
        raw_matrix = np.array(
            [
                [logit_scale * float(np.dot(feats[i], text_vecs[c])) + logit_bias for c in EMOTION_CLASSES_8]
                for i in range(len(entities))
            ],
            dtype=np.float32,
        )
        # Blend blank-crop prior with within-page batch centering when >= 3 faces exist
        if len(entities) >= 3:
            eff_prior = 0.5 * prior_logits + 0.5 * np.mean(raw_matrix, axis=0)
        else:
            eff_prior = prior_logits
        cal_matrix = raw_matrix - eff_prior[np.newaxis, :]
        if cal_active and cal_temp is not None and cal_bias is not None:
            cal_matrix = (cal_matrix / cal_temp) + cal_bias[np.newaxis, :]

        chars_out = []
        for idx, ent in enumerate(entities):
            cal_logits = [float(x) for x in cal_matrix[idx]]
            m_val = max(cal_logits)
            exps = [math.exp(x - m_val) for x in cal_logits]
            z_sum = max(1e-9, sum(exps))
            probs = {c: round(exps[i] / z_sum, 6) for i, c in enumerate(EMOTION_CLASSES_8)}
            val = sum(probs[c] * EMOTION_TO_VA[c][0] for c in EMOTION_CLASSES_8)
            aro = sum(probs[c] * EMOTION_TO_VA[c][1] for c in EMOTION_CLASSES_8)

            ranked_p = sorted(probs.items(), key=lambda kv: kv[1], reverse=True)
            top_c, top_p = ranked_p[0]
            margin = top_p - (ranked_p[1][1] if len(ranked_p) > 1 else 0.0)

            fb = ent.get("face_bbox") or ent.get("bbox") or [0.0, 0.0, 1.0, 1.0]
            fw_px = abs(float(fb[2]) - float(fb[0])) * img_w
            fh_px = abs(float(fb[3]) - float(fb[1])) * img_h
            reason: str | None = None

            eid = str(ent.get("entity_id") or f"e{idx}")
            pid = ent.get("panel_id")
            ent_tags = list(char_tags_by_id.get(eid) or []) + list(panel_tags_by_id.get(str(pid or "")) or [])
            manpu_list: list[dict[str, Any]] = []
            seen_sym: set[str] = set()
            strong_tag_emo: str | None = None
            strong_tag_p = 0.0
            for tg in ent_tags:
                tname = str(tg.get("tag", "")).lower().replace(" ", "_")
                prob = max(0.0, min(1.0, float(tg.get("p", 0.0))))
                if tname in TAG_TO_MANPU_MAP and prob >= 0.30:
                    sym = TAG_TO_MANPU_MAP[tname]
                    if sym not in seen_sym:
                        seen_sym.add(sym)
                        manpu_list.append({"symbol": sym, "p": round(prob, 4), "source": "tag"})
                if tname in TAG_EMOTION_POLARITY and prob >= 0.55 and prob > strong_tag_p:
                    strong_tag_p = prob
                    strong_tag_emo = TAG_EMOTION_POLARITY[tname]

            if min(fw_px, fh_px) < min_face_px:
                top_c = "unknown"
                reason = "FACE_TOO_SMALL"
            elif margin < margin_tau:
                top_c = "unknown"
                reason = "LOW_MARGIN"
            elif strong_tag_emo is not None and (
                (strong_tag_emo in POSITIVE_EMOTIONS and top_c in NEGATIVE_EMOTIONS)
                or (strong_tag_emo in NEGATIVE_EMOTIONS and top_c in POSITIVE_EMOTIONS)
            ):
                top_c = "unknown"
                reason = f"TAG_CONTRADICTION:{strong_tag_emo}"

            chars_out.append(
                {
                    "entity_id": eid,
                    "panel_id": pid,
                    "experimental": True,
                    "emotion": {
                        "top_class": top_c,
                        "probs": probs,
                        "valence": round(max(-1.0, min(1.0, val)), 4),
                        "arousal": round(max(0.0, min(1.0, aro)), 4),
                        "reason": reason,
                    },
                    "manpu": manpu_list,
                    "q": {
                        "raw_conf": top_p,
                        "calibrated_conf": top_p if cal_active else None,
                        "conf_status": "calibrated" if cal_active else "uncalibrated",
                    },
                }
            )
        emit(
            {
                "type": "unit_result",
                "unit_id": u.unit_id,
                "payload": {"characters": chars_out, "experimental": True},
                "mode": "zero_shot",
                "quality": {
                    "raw_conf": 0.7,
                    "conf_status": "uncalibrated",
                    "warnings": warns + ["ZERO_SHOT_NOT_SPECIALIZED_MODEL"],
                },
                "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
            }
        )
        ok += 1
    return ok, failed, skipped
