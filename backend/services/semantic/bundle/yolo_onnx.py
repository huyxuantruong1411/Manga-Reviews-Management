"""Local CPU ONNXRuntime inference for `deepghs/manga109_yolo` (zero Ultralytics/AGPL, `RD-01`/`RD-12`)."""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from backend.services.semantic.config import SemanticSettings, get_semantic_settings

logger = logging.getLogger("semantic_yolo_onnx")

MANGA109_CLASS_NAMES: tuple[str, ...] = ("body", "face", "frame", "text")

_SESSION_LOCK = threading.Lock()
_SESSION_CACHE: dict[str, "_LocalManga109Onnx"] = {}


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


def decode_manga109_preds(
    preds: np.ndarray,
    *,
    orig_size: tuple[int, int],
    ratio: float = 1.0,
    pad: tuple[float, float] = (0.0, 0.0),
    conf_thresh: float = 0.30,
    iou_thresh: float = 0.45,
) -> dict[str, list[dict[str, Any]]]:
    """Decode raw YOLO ONNX tensor into normalized `faces`, `bodies`, `frames`, `texts`."""
    arr = np.asarray(preds, dtype=np.float32)
    if arr.ndim == 3:
        arr = arr[0]
    if arr.ndim != 2:
        return {"faces": [], "bodies": [], "frames": [], "texts": []}
    if (arr.shape[0] in (6, 8) and arr.shape[1] not in (6, 8)) or (arr.shape[0] < arr.shape[1] and arr.shape[0] <= 16):
        arr = arr.T

    orig_w, orig_h = max(1, int(orig_size[0])), max(1, int(orig_size[1]))
    pad_w, pad_h = float(pad[0]), float(pad[1])
    per_class: dict[int, list[tuple[list[float], float]]] = {}

    if arr.shape[1] == 6:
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
                out["frames"].append(
                    {"id": f"frame_{k_ord}", "kind": "frame", "bbox": bx, "polygon": None, "confidence": sc}
                )
            elif cname == "text":
                out["texts"].append(
                    {"id": f"text_{k_ord}", "kind": "text", "bbox": bx, "polygon": None, "confidence": sc}
                )
    return out


class _LocalManga109Onnx:
    def __init__(self, onnx_path: Path) -> None:
        import onnxruntime as ort  # type: ignore[import-not-found]

        self.sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
        inp = self.sess.get_inputs()[0]
        self.input_name = inp.name
        shape = inp.shape
        self.imgsz = int(shape[2]) if len(shape) == 4 and isinstance(shape[2], int) else 640
        self.out_names = [o.name for o in self.sess.get_outputs()]

    def predict_rgb(self, rgb: np.ndarray, *, conf_thresh: float = 0.30) -> dict[str, list[dict[str, Any]]]:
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
        return decode_manga109_preds(
            np.asarray(outs[0]),
            orig_size=(orig_w, orig_h),
            ratio=ratio,
            pad=(left, top),
            conf_thresh=conf_thresh,
        )


def resolve_local_manga109_onnx(sem_settings: SemanticSettings | None = None) -> Path | None:
    """Locate verified local `manga109_yolo` ONNX file inside `models_dir`, or return None."""
    sem = sem_settings or get_semantic_settings()
    mdir = Path(sem.models_dir) / "manga109_yolo"
    if not mdir.is_dir():
        return None
    manifest_file = mdir / "manifest.json"
    if not manifest_file.is_file():
        return None
    cands = sorted(mdir.rglob("*.onnx"))
    return cands[0] if cands else None


def detect_manga109_yolo_onnx_sync(
    image_bytes: bytes,
    *,
    sem_settings: SemanticSettings | None = None,
    conf_thresh: float = 0.30,
) -> dict[str, list[dict[str, Any]]] | None:
    """Run local CPU `manga109_yolo` ONNX if installed; returns None if unavailable or decode fails."""
    onnx_path = resolve_local_manga109_onnx(sem_settings)
    if onnx_path is None:
        return None
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        return None
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    cache_key = str(onnx_path.resolve())
    with _SESSION_LOCK:
        sess = _SESSION_CACHE.get(cache_key)
        if sess is None:
            try:
                sess = _LocalManga109Onnx(onnx_path)
            except Exception as exc:
                logger.warning("Local manga109_yolo ONNX load failed (%s): %s", onnx_path, exc)
                return None
            _SESSION_CACHE[cache_key] = sess
    try:
        return sess.predict_rgb(rgb, conf_thresh=conf_thresh)
    except Exception as exc:
        logger.warning("Local manga109_yolo ONNX inference failed: %s", exc)
        return None
