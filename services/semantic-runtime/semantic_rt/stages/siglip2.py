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

    emotion_prompts = {
        cls_name: [
            f"anime manga character face looking {cls_name}",
            f"close-up manga portrait with {cls_name} expression",
        ]
        for cls_name in EMOTION_CLASSES_8
    }
    text_vecs, logit_scale, logit_bias = sess.encode_texts_grouped(emotion_prompts)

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
        bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
        entities = bundle.get("entities") or []
        if not entities:
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"characters": [], "note": "zero_shot_requires_entities"},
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

        crops = [
            _crop_bbox(rgb, e.get("face_bbox") or e.get("bbox") or [0.0, 0.0, 1.0, 1.0], expand=1.25) for e in entities
        ]
        feats, warns = sess.encode_images(crops, batch_size=env.batch_size, max_num_patches=128)
        chars_out = []
        for idx, ent in enumerate(entities):
            z = feats[idx]
            raw_logits = [logit_scale * float(np.dot(z, text_vecs[c])) + logit_bias for c in EMOTION_CLASSES_8]
            m_val = max(raw_logits)
            exps = [math.exp(x - m_val) for x in raw_logits]
            z_sum = max(1e-9, sum(exps))
            probs = {c: round(exps[i] / z_sum, 6) for i, c in enumerate(EMOTION_CLASSES_8)}
            val = sum(probs[c] * EMOTION_TO_VA[c][0] for c in EMOTION_CLASSES_8)
            aro = sum(probs[c] * EMOTION_TO_VA[c][1] for c in EMOTION_CLASSES_8)
            top_c = max(probs, key=lambda k: probs[k])
            chars_out.append(
                {
                    "entity_id": str(ent.get("entity_id") or f"e{idx}"),
                    "emotion": {
                        "top_class": top_c,
                        "probs": probs,
                        "valence": round(max(-1.0, min(1.0, val)), 4),
                        "arousal": round(max(0.0, min(1.0, aro)), 4),
                    },
                    "manpu": [],
                    "q": {
                        "raw_conf": probs[top_c],
                        "calibrated_conf": None,
                        "conf_status": "uncalibrated",
                    },
                }
            )
        emit(
            {
                "type": "unit_result",
                "unit_id": u.unit_id,
                "payload": {"characters": chars_out},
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
