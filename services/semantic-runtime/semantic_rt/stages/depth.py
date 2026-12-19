"""Depth Anything V2 Small ONNX runtime handler (`07B`, SF-600)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import get_cuda_vram_mb, get_or_load_session, is_cancelled, load_rgb_image_safe


def _compute_depth_tiers(depth_arr: np.ndarray, *, panel_id: str) -> dict[str, Any]:
    raw = np.asarray(depth_arr, dtype=np.float32)
    arr = raw[np.isfinite(raw)]
    if arr.size == 0:
        return {
            "panel_id": panel_id,
            "foreground_ratio": 0.0,
            "midground_ratio": 1.0,
            "background_ratio": 0.0,
            "mean_depth": 0.5,
            "depth_range": 0.0,
            "layer_separation_score": 0.0,
        }
    dmin = float(np.min(arr))
    dmax = float(np.max(arr))
    span = dmax - dmin
    if not np.isfinite(span):
        span = 0.0
    if span > 1e-6:
        norm = (arr - dmin) / span
    else:
        norm = np.full_like(arr, 0.5, dtype=np.float32)
    fg = float(np.mean(norm >= 0.67))
    bg = float(np.mean(norm < 0.33))
    mid = max(0.0, 1.0 - fg - bg)
    return {
        "panel_id": panel_id,
        "foreground_ratio": round(fg, 4),
        "midground_ratio": round(mid, 4),
        "background_ratio": round(bg, 4),
        "mean_depth": round(float(np.mean(norm)), 4),
        "depth_range": round(span, 4),
        "layer_separation_score": round(min(1.0, float(np.std(norm)) * 2.5), 4),
    }


class _DepthAnythingOnnxSession:
    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        import onnxruntime as ort  # type: ignore[import-not-found]

        mdir = Path(model_dir)
        cands = sorted(mdir.rglob("*.onnx"))
        if not cands:
            raise FileNotFoundError(f"Missing Depth Anything ONNX model in {mdir}")
        preferred = [p for p in cands if "small" in p.name.lower()]
        model_path = preferred[0] if preferred else cands[0]

        providers = ["CPUExecutionProvider"]
        if device_pref != "cpu" and "CUDAExecutionProvider" in ort.get_available_providers():
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        self.sess = ort.InferenceSession(str(model_path), providers=providers)
        inp = self.sess.get_inputs()[0]
        self.input_name = inp.name
        shape = inp.shape
        self.in_h = int(shape[2]) if len(shape) == 4 and isinstance(shape[2], int) else 518
        self.in_w = int(shape[3]) if len(shape) == 4 and isinstance(shape[3], int) else 518
        self.out_name = self.sess.get_outputs()[0].name

    def infer_crop(self, rgb_crop: np.ndarray) -> np.ndarray:
        resized = cv2.resize(rgb_crop, (self.in_w, self.in_h), interpolation=cv2.INTER_CUBIC)
        rgb_f = resized.astype(np.float32) / 255.0
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        normed = (rgb_f - mean) / std
        ten = np.ascontiguousarray(np.transpose(normed, (2, 0, 1))[np.newaxis, ...], dtype=np.float32)
        out = np.asarray(self.sess.run([self.out_name], {self.input_name: ten})[0], dtype=np.float32)
        return np.squeeze(out)


class _DepthAnythingHfSession:
    """Offline HuggingFace AutoModelForDepthEstimation fallback for `.safetensors` checkpoints."""

    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        import torch  # type: ignore[import-not-found]
        from PIL import Image
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation  # type: ignore[import-not-found]

        self.torch = torch
        self.Image = Image
        self.device = "cuda" if (device_pref != "cpu" and torch.cuda.is_available()) else "cpu"
        dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.processor = AutoImageProcessor.from_pretrained(model_dir, local_files_only=True)
        self.model = AutoModelForDepthEstimation.from_pretrained(
            model_dir,
            local_files_only=True,
            torch_dtype=dtype,
            low_cpu_mem_usage=True,
        )
        self.model.eval().to(self.device)
        self.dtype = dtype

    def infer_crop(self, rgb_crop: np.ndarray) -> np.ndarray:
        torch = self.torch
        pil = self.Image.fromarray(rgb_crop).convert("RGB")
        base_inputs = self.processor(images=pil, return_tensors="pt")

        def _forward(run_dtype: Any) -> np.ndarray:
            dev_inputs = base_inputs.to(self.device)
            if "pixel_values" in dev_inputs:
                dev_inputs["pixel_values"] = dev_inputs["pixel_values"].to(dtype=run_dtype)
            with torch.inference_mode():
                out = self.model(**dev_inputs)
                pred = out.predicted_depth
                if pred.ndim == 2:
                    pred = pred.unsqueeze(0)
                return np.squeeze(pred.float().cpu().numpy()).astype(np.float32)

        arr = _forward(self.dtype)
        # FP16 on Turing (GTX 1660 Ti) can overflow to NaN/Inf on extreme-contrast crops; retry in FP32.
        if not np.all(np.isfinite(arr)) and self.dtype == torch.float16:
            try:
                self.model.to(dtype=torch.float32)
                arr = _forward(torch.float32)
            finally:
                self.model.to(dtype=self.dtype)
        if not np.all(np.isfinite(arr)):
            arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
        return arr


def _open_depth_session(model_dir: str, *, device_pref: str = "auto") -> Any:
    mdir = Path(model_dir)
    if list(mdir.rglob("*.onnx")):
        return _DepthAnythingOnnxSession(model_dir, device_pref=device_pref)
    if list(mdir.rglob("*.safetensors")) or list(mdir.rglob("*.bin")):
        return _DepthAnythingHfSession(model_dir, device_pref=device_pref)
    raise FileNotFoundError(f"No ONNX or HuggingFace depth weights found in {mdir}")


@register_runtime_handler("cin.depth")
def handle_cin_depth(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "cin.depth requires depth_anything_v2_small"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("depth", env.models[0].dir, env.device),
            lambda: _open_depth_session(env.models[0].dir, device_pref=env.device),
        )
    except Exception as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"Depth session error: {exc}"})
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

        bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
        panels = bundle.get("panels") or []
        if not panels:
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"panels": []},
                    "mode": "model",
                    "quality": {"raw_conf": 1.0, "conf_status": "uncalibrated", "warnings": []},
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
            continue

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
            panels_out: list[dict[str, Any]] = []
            for idx, pan in enumerate(panels):
                pid = str(pan.get("panel_id") or f"p{idx}")
                bbox = pan.get("bbox") or [0.0, 0.0, 1.0, 1.0]
                x1, y1, x2, y2 = [float(c) for c in bbox]
                px1 = max(0, min(w - 1, int(round(x1 * w))))
                py1 = max(0, min(h - 1, int(round(y1 * h))))
                px2 = min(w, max(px1 + 1, int(round(x2 * w))))
                py2 = min(h, max(py1 + 1, int(round(y2 * h))))
                depth_map = sess.infer_crop(rgb[py1:py2, px1:px2])
                panels_out.append(_compute_depth_tiers(depth_map, panel_id=pid))
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"panels": panels_out},
                    "mode": "model",
                    "quality": {"raw_conf": 0.78, "conf_status": "uncalibrated", "warnings": []},
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
        except Exception as exc:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "INFERENCE_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1

    return ok, failed, skipped
