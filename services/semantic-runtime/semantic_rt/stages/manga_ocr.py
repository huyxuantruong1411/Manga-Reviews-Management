"""Japanese vertical + SFX OCR runtime handler (`manga_ocr_base`) with beam `n_best` (`07B §2`, AF-08)."""

from __future__ import annotations

import math
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np
from PIL import Image

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import get_cuda_vram_mb, get_or_load_session, is_cancelled, load_rgb_image_safe


def is_valid_ocr_crop(rgb_crop: np.ndarray) -> bool:
    """Reject empty or uniform background crops before invoking Japanese OCR."""
    if rgb_crop.size < 64:
        return False
    gray = np.mean(rgb_crop.astype(np.float32), axis=2) if rgb_crop.ndim == 3 else rgb_crop.astype(np.float32)
    if float(np.std(gray)) < 6.0:
        return False
    return True


class _LocalMangaOcrSession:
    """Offline HuggingFace VisionEncoderDecoderModel loader (`local_files_only=True` ONLY)."""

    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        mdir = Path(model_dir)
        if not mdir.is_dir():
            raise FileNotFoundError(f"Missing manga_ocr_base directory: {mdir}")
        has_weights = any(mdir.glob("*.safetensors")) or any(mdir.glob("*.bin")) or any(mdir.glob("*.onnx"))
        if not has_weights:
            raise FileNotFoundError(f"No verified weights inside manga_ocr_base dir: {mdir}")

        import torch
        from transformers import AutoTokenizer, VisionEncoderDecoderModel, ViTImageProcessor

        use_cuda = device_pref != "cpu" and torch.cuda.is_available()
        self.device = torch.device("cuda" if use_cuda else "cpu")
        self.dtype = torch.float16 if use_cuda else torch.float32
        self.processor = ViTImageProcessor.from_pretrained(str(mdir), local_files_only=True)
        self.tokenizer = AutoTokenizer.from_pretrained(str(mdir), local_files_only=True)
        self.model = VisionEncoderDecoderModel.from_pretrained(
            str(mdir),
            local_files_only=True,
            torch_dtype=self.dtype,
            low_cpu_mem_usage=True,
        )
        self.model.to(self.device)
        self.model.eval()
        self.torch = torch

    def recognize_crop(self, rgb_crop: np.ndarray, *, num_beams: int = 3) -> list[dict[str, Any]]:
        """Run beam search decoding over a valid text crop and return Top-K `n_best` hypotheses."""
        pil = Image.fromarray(rgb_crop).convert("RGB")
        # Normalize very tall vertical strips into readable square canvas without losing stroke continuity
        cw, ch = pil.size
        if ch > cw * 1.15 and max(cw, ch) < 224:
            scale = 224.0 / float(max(1, ch))
            pil = pil.resize((max(16, int(round(cw * scale))), 224), Image.Resampling.BICUBIC)
        pixel_values = self.processor(pil, return_tensors="pt").pixel_values.to(device=self.device, dtype=self.dtype)
        beams = max(2, int(num_beams))
        with self.torch.inference_mode():
            out = self.model.generate(
                pixel_values,
                max_length=64,
                num_beams=beams,
                num_return_sequences=beams,
                return_dict_in_generate=True,
                output_scores=True,
            )
        seqs = out.sequences
        seq_scores = getattr(out, "sequences_scores", None)
        candidates: list[dict[str, Any]] = []
        seen_txt: set[str] = set()
        for idx in range(seqs.shape[0]):
            txt = str(self.tokenizer.decode(seqs[idx], skip_special_tokens=True)).replace(" ", "").strip()
            if not txt or txt in seen_txt:
                continue
            seen_txt.add(txt)
            if seq_scores is not None:
                raw_lp = float(seq_scores[idx].item())
                score = round(max(0.05, min(0.99, math.exp(raw_lp))), 4)
            else:
                score = round(max(0.1, 0.90 - 0.12 * idx), 4)
            # Avoid emitting overconfident ~0.99 score on punctuation-only/1-char degenerate hallucinations (`RD-03`)
            has_alnum = any(ch.isalnum() or ("\u3040" <= ch <= "\u9faf") for ch in txt)
            if not has_alnum:
                score = min(score, 0.35)
            candidates.append({"text": txt, "score": score})

        # Drop degenerate uniform-score duplicates (`RD-03` #4): keep diverse beams only
        if len(candidates) > 1:
            scores = [c["score"] for c in candidates]
            if max(scores) - min(scores) < 1e-4:
                candidates = [candidates[0]]
        return candidates


@register_runtime_handler("txt.ocr")
def handle_txt_ocr_ja(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    """Recognize Japanese / SFX crops using local verified `manga_ocr_base` with beam `n_best`."""
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "txt.ocr requires verified manga_ocr_base model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("manga_ocr", env.models[0].dir, env.device),
            lambda: _LocalMangaOcrSession(env.models[0].dir, device_pref=env.device),
        )
    except Exception as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"manga_ocr_base error: {exc}"})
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

    beams = int((env.config or {}).get("num_beams", 3))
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
            h, w = rgb.shape[:2]
            raw_regions = (u.inputs or {}).get("regions") or (u.inputs or {}).get("text_regions") or []
            if not raw_regions:
                raw_regions = [{"bbox": [0.0, 0.0, 1.0, 1.0]}]
            regions_out: list[dict[str, Any]] = []
            for reg in raw_regions:
                bx = reg.get("bbox") or [0.0, 0.0, 1.0, 1.0]
                x1, y1 = max(0, int(round(float(bx[0]) * w))), max(0, int(round(float(bx[1]) * h)))
                x2, y2 = (
                    min(w, max(x1 + 1, int(round(float(bx[2]) * w)))),
                    min(h, max(y1 + 1, int(round(float(bx[3]) * h)))),
                )
                crop = rgb[y1:y2, x1:x2]
                if not is_valid_ocr_crop(crop):
                    continue
                cands = sess.recognize_crop(crop, num_beams=beams)
                if not cands:
                    continue
                regions_out.append(
                    {
                        "text_id": reg.get("text_id"),
                        "bbox": [round(float(v), 6) for v in bx[:4]],
                        "text": cands[0]["text"],
                        "conf": cands[0]["score"],
                        "n_best": cands,
                    }
                )
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"regions": regions_out, "model": {"model_key": env.models[0].model_key}},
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
                    "code": "MANGA_OCR_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped
