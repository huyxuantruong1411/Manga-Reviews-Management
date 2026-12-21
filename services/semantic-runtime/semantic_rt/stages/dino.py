"""DINOv2 ViT-L/14-reg geometric lineart runtime handler (`07B §1`, SF-302)."""

from __future__ import annotations

import time
from typing import Any, Callable

import numpy as np
from PIL import Image

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import (
    get_cuda_vram_mb,
    get_or_load_session,
    is_cancelled,
    load_rgb_image_safe,
    pad_square_rgb,
    save_npz_vectors,
)
from semantic_rt.stages.siglip2 import encode_images_with_fp32_fallback


class _DinoV2Session:
    def __init__(self, model_dir: str, *, device_pref: str = "auto", precision_pref: str = "auto") -> None:
        import torch  # type: ignore[import-not-found]
        from transformers import AutoImageProcessor, AutoModel  # type: ignore[import-not-found]

        self.torch = torch
        self.device = "cuda" if (device_pref != "cpu" and torch.cuda.is_available()) else "cpu"
        self.preferred_dtype = "fp16" if (self.device == "cuda" and precision_pref != "fp32") else "fp32"
        load_dtype = torch.float16 if self.preferred_dtype == "fp16" else torch.float32
        self.processor = AutoImageProcessor.from_pretrained(model_dir, local_files_only=True)
        self.model = AutoModel.from_pretrained(
            model_dir,
            local_files_only=True,
            torch_dtype=load_dtype,
            low_cpu_mem_usage=True,
        )
        self.model.eval().to(self.device)
        self.dim = int(getattr(self.model.config, "hidden_size", 1024))

    def encode_images(self, images: list[Image.Image], *, batch_size: int = 8) -> tuple[np.ndarray, list[str]]:
        torch = self.torch

        def _run_batch(batch_imgs: list[Image.Image], dtype_name: str) -> np.ndarray:
            inputs = self.processor(
                images=batch_imgs,
                do_resize=False,
                do_center_crop=False,
                return_tensors="pt",
            ).to(self.device)
            use_fp16 = dtype_name == "fp16" and self.device == "cuda"
            t_dtype = torch.float16 if use_fp16 else torch.float32
            self.model.to(dtype=t_dtype)
            if "pixel_values" in inputs:
                inputs["pixel_values"] = inputs["pixel_values"].to(dtype=t_dtype)
            with torch.no_grad():
                out = self.model(**inputs)
                cls_tok = out.last_hidden_state[:, 0, :].float().cpu().numpy()
            return cls_tok

        return encode_images_with_fp32_fallback(
            images=images,
            encode_fn=_run_batch,
            preferred_dtype=self.preferred_dtype,
            batch_size=batch_size,
        )


def _crop_and_pad_518(rgb: np.ndarray, bbox: list[float]) -> Image.Image:
    h, w = rgb.shape[:2]
    x1, y1, x2, y2 = [float(c) for c in (bbox or [0.0, 0.0, 1.0, 1.0])]
    px1 = max(0, min(w - 1, int(round(x1 * w))))
    py1 = max(0, min(h - 1, int(round(y1 * h))))
    px2 = min(w, max(px1 + 1, int(round(x2 * w))))
    py2 = min(h, max(py1 + 1, int(round(y2 * h))))
    padded = pad_square_rgb(rgb[py1:py2, px1:px2], target_size=518, fill=255)
    return Image.fromarray(padded, mode="RGB")


@register_runtime_handler("vis.dino")
def handle_vis_dino(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit(
            {"type": "error", "code": "MODEL_MISSING", "message": "vis.dino requires verified dinov2_vitl14_reg model"}
        )
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("dino", env.models[0].dir, env.device, env.precision),
            lambda: _DinoV2Session(env.models[0].dir, device_pref=env.device, precision_pref=env.precision),
        )
    except ImportError as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"DINOv2 runtime dependency missing: {exc}"})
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

    ok = failed = skipped = 0
    for u in env.units:
        if is_cancelled(env.paths.cancel_token):
            emit({"type": "cancelled", "unit_id": u.unit_id})
            return ok, failed, skipped
        t0 = time.perf_counter()
        emit({"type": "unit_started", "unit_id": u.unit_id})

        warns: list[str] = []
        src_path = u.inputs.get("lineart_path") or u.image_path
        if not u.inputs.get("lineart_path"):
            warns.append("NO_LINEART")
        if not src_path:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "MISSING_IMAGE_PATH",
                    "message": "No image/lineart path",
                    "retryable": False,
                }
            )
            failed += 1
            continue

        try:
            rgb = load_rgb_image_safe(src_path)
            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            panels = bundle.get("panels") or [{"panel_id": "p0", "bbox": [0.0, 0.0, 1.0, 1.0]}]
            imgs = [_crop_and_pad_518(rgb, p.get("bbox") or [0.0, 0.0, 1.0, 1.0]) for p in panels]
            feats, fb_warns = sess.encode_images(imgs, batch_size=env.batch_size)
            warns.extend(fb_warns)

            arrays: dict[str, np.ndarray] = {}
            vector_slots: list[dict[str, Any]] = []
            panel_recs: list[dict[str, Any]] = []
            for idx, p in enumerate(panels):
                k = f"panel_{idx}"
                slot = f"panel:{idx}"
                arrays[k] = feats[idx]
                vector_slots.append({"slot": slot, "key": k, "normalized": True})
                panel_recs.append(
                    {"panel_id": str(p.get("panel_id") or f"p{idx}"), "slot": slot, "dim": int(feats.shape[1])}
                )

            raw_entities = [
                e
                for e in (bundle.get("entities") or [])
                if isinstance(e, dict) and e.get("entity_id") and isinstance(e.get("bbox"), (list, tuple))
            ][:32]
            ent_recs: list[dict[str, Any]] = []
            if raw_entities:
                ent_imgs = [_crop_and_pad_518(rgb, list(e["bbox"][:4])) for e in raw_entities]
                ent_feats, ent_warns = sess.encode_images(ent_imgs, batch_size=env.batch_size)
                warns.extend(w for w in ent_warns if w not in warns)
                for e_idx, ent in enumerate(raw_entities):
                    eid = str(ent["entity_id"])
                    ek = f"ent_{e_idx}"
                    eslot = f"entity:{eid}"
                    arrays[ek] = ent_feats[e_idx]
                    vector_slots.append({"slot": eslot, "key": ek, "normalized": True})
                    ent_recs.append(
                        {
                            "entity_id": eid,
                            "kind": str(ent.get("kind") or ""),
                            "slot": eslot,
                            "dim": int(ent_feats.shape[1]),
                        }
                    )

            vec_path = save_npz_vectors(env.paths.results_dir, u.unit_id, arrays)
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {
                        "panels": panel_recs,
                        "entities": ent_recs,
                        "model": {"model_key": env.models[0].model_key, "dim": int(feats.shape[1])},
                        "preproc": {
                            "size": 518,
                            "source": "lineart" if u.inputs.get("lineart_path") else "page_fallback",
                        },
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
                    "code": "DINO_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped
