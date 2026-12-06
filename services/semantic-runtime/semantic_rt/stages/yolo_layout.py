"""ONNX Runtime `manga109_yolo` layout handler (`bun.layout`) — zero Ultralytics/AGPL dependency (`06 §2.2`, AF-08)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import get_cuda_vram_mb, get_or_load_session, is_cancelled, load_rgb_image_safe

MANGA109_CLASS_NAMES: tuple[str, ...] = ("body", "face", "frame", "text")


def _nms_boxes(boxes: np.ndarray, scores: np.ndarray, iou_thresh: float = 0.45) -> list[int]:
    if boxes.shape[0] == 0:
        return []
    order = np.argsort(-scores)
    keep: list[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(boxes[i, 0], boxes[rest, 0])
        yy1 = np.maximum(boxes[i, 1], boxes[rest, 1])
        xx2 = np.minimum(boxes[i, 2], boxes[rest, 2])
        yy2 = np.minimum(boxes[i, 3], boxes[rest, 3])
        inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
        area_i = max(1e-6, float((boxes[i, 2] - boxes[i, 0]) * (boxes[i, 3] - boxes[i, 1])))
        area_r = np.maximum(1e-6, (boxes[rest, 2] - boxes[rest, 0]) * (boxes[rest, 3] - boxes[rest, 1]))
        iou = inter / (area_i + area_r - inter)
        order = rest[iou <= iou_thresh]
    return keep


def decode_yolo_onnx_detections(
    preds: np.ndarray,
    *,
    orig_size: tuple[int, int],
    ratio: float = 1.0,
    pad: tuple[float, float] = (0.0, 0.0),
    conf_thresh: float = 0.30,
    iou_thresh: float = 0.45,
) -> dict[str, list[dict[str, Any]]]:
    """Decode raw YOLO ONNX tensor into normalized `faces`, `bodies`, `frames`, `texts` (`AF-08`)."""
    arr = np.asarray(preds, dtype=np.float32)
    if arr.ndim == 3:
        arr = arr[0]
    if arr.ndim != 2:
        return {"faces": [], "bodies": [], "frames": [], "texts": []}
    # Transpose channel-first `(4+C, N)` -> `(N, 4+C)` cleanly for both tiny tests and 8400 anchors
    if (arr.shape[0] in (6, 8) and arr.shape[1] not in (6, 8)) or (arr.shape[0] < arr.shape[1] and arr.shape[0] <= 16):
        arr = arr.T

    orig_w, orig_h = max(1, int(orig_size[0])), max(1, int(orig_size[1]))
    pad_w, pad_h = float(pad[0]), float(pad[1])

    per_class: dict[int, list[tuple[list[float], float]]] = {}
    if arr.shape[1] == 6:
        # Post-NMS ONNX format `[x1, y1, x2, y2, score, cls]`
        for row in arr:
            sc = float(row[4])
            cls_id = int(round(float(row[5])))
            if sc < conf_thresh or cls_id not in (0, 1, 2, 3):
                continue
            x1 = (float(row[0]) - pad_w) / max(1e-6, ratio) / orig_w
            y1 = (float(row[1]) - pad_h) / max(1e-6, ratio) / orig_h
            x2 = (float(row[2]) - pad_w) / max(1e-6, ratio) / orig_w
            y2 = (float(row[3]) - pad_h) / max(1e-6, ratio) / orig_h
            per_class.setdefault(cls_id, []).append(([x1, y1, x2, y2], sc))
    elif arr.shape[1] >= 8:
        cls_scores = arr[:, 4:8]
        cls_ids = np.argmax(cls_scores, axis=1)
        max_scores = cls_scores[np.arange(arr.shape[0]), cls_ids]
        mask = max_scores >= conf_thresh
        for row, cid, sc in zip(arr[mask], cls_ids[mask], max_scores[mask], strict=True):
            cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
            x1 = ((cx - bw * 0.5) - pad_w) / max(1e-6, ratio) / orig_w
            y1 = ((cy - bh * 0.5) - pad_h) / max(1e-6, ratio) / orig_h
            x2 = ((cx + bw * 0.5) - pad_w) / max(1e-6, ratio) / orig_w
            y2 = ((cy + bh * 0.5) - pad_h) / max(1e-6, ratio) / orig_h
            per_class.setdefault(int(cid), []).append(([x1, y1, x2, y2], float(sc)))

    out: dict[str, list[dict[str, Any]]] = {"faces": [], "bodies": [], "frames": [], "texts": []}
    for cls_id, items in per_class.items():
        if not items:
            continue
        b_arr = np.asarray([it[0] for it in items], dtype=np.float32)
        s_arr = np.asarray([it[1] for it in items], dtype=np.float32)
        keep_idx = _nms_boxes(b_arr, s_arr, iou_thresh=iou_thresh) if arr.shape[1] != 6 else list(range(len(items)))
        cname = MANGA109_CLASS_NAMES[cls_id]
        for k_ord, idx in enumerate(keep_idx):
            bx = [round(max(0.0, min(1.0, float(v))), 6) for v in b_arr[idx]]
            if bx[2] <= bx[0] or bx[3] <= bx[1]:
                continue
            sc = round(float(s_arr[idx]), 4)
            if cname == "face":
                out["faces"].append({"entity_id": f"face_{k_ord}", "kind": "face", "bbox": bx, "conf": sc})
            elif cname == "body":
                out["bodies"].append({"entity_id": f"body_{k_ord}", "kind": "body", "bbox": bx, "conf": sc})
            elif cname == "frame":
                out["frames"].append({"bbox": bx, "confidence": sc})
            elif cname == "text":
                out["texts"].append({"bbox": bx, "confidence": sc})
    return out


class _Manga109OnnxSession:
    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        import onnxruntime as ort  # type: ignore[import-not-found]

        mdir = Path(model_dir)
        onnx_cands = sorted(mdir.rglob("*.onnx"))
        if not onnx_cands:
            raise FileNotFoundError(f"Missing manga109_yolo ONNX model inside {mdir}")

        providers = ["CPUExecutionProvider"]
        if device_pref != "cpu" and "CUDAExecutionProvider" in ort.get_available_providers():
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        self.sess = ort.InferenceSession(str(onnx_cands[0]), providers=providers)
        inp = self.sess.get_inputs()[0]
        self.input_name = inp.name
        shape = inp.shape
        self.imgsz = int(shape[2]) if len(shape) == 4 and isinstance(shape[2], int) else 640
        self.out_names = [o.name for o in self.sess.get_outputs()]

    def predict(self, rgb: np.ndarray, *, conf_thresh: float = 0.30) -> dict[str, list[dict[str, Any]]]:
        orig_h, orig_w = rgb.shape[:2]
        ratio = min(self.imgsz / max(1, orig_w), self.imgsz / max(1, orig_h))
        nw, nh = max(1, int(round(orig_w * ratio))), max(1, int(round(orig_h * ratio)))
        resized = cv2.resize(rgb, (nw, nh), interpolation=cv2.INTER_LINEAR)
        pad_w = (self.imgsz - nw) * 0.5
        pad_h = (self.imgsz - nh) * 0.5
        canvas = np.full((self.imgsz, self.imgsz, 3), 114, dtype=np.uint8)
        top, left = int(round(pad_h)), int(round(pad_w))
        canvas[top : top + nh, left : left + nw] = resized
        ten = np.ascontiguousarray(np.transpose(canvas.astype(np.float32) / 255.0, (2, 0, 1))[np.newaxis, ...])
        outs = self.sess.run(self.out_names, {self.input_name: ten})
        return decode_yolo_onnx_detections(
            np.asarray(outs[0]),
            orig_size=(orig_w, orig_h),
            ratio=ratio,
            pad=(left, top),
            conf_thresh=conf_thresh,
        )


@register_runtime_handler("bun.layout")
def handle_bun_layout(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    """Execute ONNX `deepghs/manga109_yolo` layout detection on each unit image."""
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "bun.layout requires verified manga109_yolo model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("yolo_layout", env.models[0].dir, env.device),
            lambda: _Manga109OnnxSession(env.models[0].dir, device_pref=env.device),
        )
    except Exception as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"manga109_yolo session error: {exc}"})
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

    conf_thresh = float((env.config or {}).get("conf_thresh", 0.30))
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
            grouped = sess.predict(rgb, conf_thresh=conf_thresh)
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {**grouped, "model": {"model_key": env.models[0].model_key}},
                    "mode": "model",
                    "quality": {"raw_conf": 0.85, "conf_status": "uncalibrated", "warnings": []},
                    "timings": {"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
                }
            )
            ok += 1
        except Exception as exc:
            emit(
                {
                    "type": "unit_failed",
                    "unit_id": u.unit_id,
                    "code": "YOLO_LAYOUT_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped
