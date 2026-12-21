"""DWPose 133-keypoint ONNX runtime handler (`07B §3`, SF-305)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np

from semantic_rt.protocol import RuntimeEnvelope
from semantic_rt.runner import register_runtime_handler
from semantic_rt.stages._common import get_cuda_vram_mb, get_or_load_session, is_cancelled, load_rgb_image_safe


def estimate_chibi_probability(
    *,
    body_bbox: list[float] | None,
    face_bbox: list[float] | None,
) -> float:
    """Estimate chibi proportion score in [0, 1] from face/body height ratio (`07B §3`)."""
    if not body_bbox or not face_bbox:
        return 0.0
    bh = max(1e-5, float(body_bbox[3]) - float(body_bbox[1]))
    fh = max(0.0, float(face_bbox[3]) - float(face_bbox[1]))
    ratio = fh / bh
    # Realistic manga proportions typically <= 0.22 head/body; >= 0.36 strongly indicates chibi
    return round(max(0.0, min(1.0, (ratio - 0.20) / 0.22)), 4)


class _DWPoseOnnxSession:
    def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
        import onnxruntime as ort  # type: ignore[import-not-found]

        mdir = Path(model_dir)
        pose_onnx = mdir / "dw-ll_ucoco_384.onnx"
        if not pose_onnx.is_file():
            onnx_cands = [p for p in sorted(mdir.glob("*.onnx")) if "yolo" not in p.name.lower()]
            if not onnx_cands:
                raise FileNotFoundError(f"Missing DWPose pose ONNX in {mdir}")
            pose_onnx = onnx_cands[0]

        providers = ["CPUExecutionProvider"]
        if device_pref != "cpu" and "CUDAExecutionProvider" in ort.get_available_providers():
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        self.sess = ort.InferenceSession(str(pose_onnx), providers=providers)
        inp = self.sess.get_inputs()[0]
        self.input_name = inp.name
        shape = inp.shape
        # Standard DWPose UCOCO-384 SimCC expects NCHW (1, 3, 384, 288) [H=384, W=288]
        self.in_h = int(shape[2]) if len(shape) == 4 and isinstance(shape[2], int) else 384
        self.in_w = int(shape[3]) if len(shape) == 4 and isinstance(shape[3], int) else 288
        self.out_names = [o.name for o in self.sess.get_outputs()]

    def estimate_crop(self, rgb_crop: np.ndarray, bbox: list[float], page_shape: tuple[int, int]) -> list[list[float]]:
        """Run SimCC pose decoder on an entity crop and map 133 keypoints back to normalized [0,1] page coords."""
        ch, cw = rgb_crop.shape[:2]
        resized = cv2.resize(rgb_crop, (self.in_w, self.in_h), interpolation=cv2.INTER_LINEAR)
        # ImageNet / MMPose RGB->BGR mean/std normalization
        bgr = resized[:, :, ::-1].astype(np.float32)
        mean = np.array([103.53, 116.28, 123.675], dtype=np.float32)
        std = np.array([57.375, 57.12, 58.395], dtype=np.float32)
        normed = (bgr - mean) / std
        ten = np.ascontiguousarray(np.transpose(normed, (2, 0, 1))[np.newaxis, ...], dtype=np.float32)

        outs = self.sess.run(self.out_names, {self.input_name: ten})
        simcc_x = np.asarray(outs[0], dtype=np.float32)[0]
        simcc_y = np.asarray(outs[1], dtype=np.float32)[0]

        idx_x = np.argmax(simcc_x, axis=-1)
        idx_y = np.argmax(simcc_y, axis=-1)
        val_x = np.max(simcc_x, axis=-1)
        val_y = np.max(simcc_y, axis=-1)
        raw_scores = 0.5 * (val_x + val_y)
        confs = 1.0 / (1.0 + np.exp(-np.clip(raw_scores, -15.0, 15.0)))

        # SimCC split ratio = 2.0
        split_ratio = max(1.0, float(simcc_x.shape[-1]) / float(self.in_w))
        cx_norm = idx_x.astype(np.float32) / (float(self.in_w) * split_ratio)
        cy_norm = idx_y.astype(np.float32) / (float(self.in_h) * split_ratio)

        x1, y1, x2, y2 = [float(c) for c in bbox]
        bw = max(1e-5, x2 - x1)
        bh = max(1e-5, y2 - y1)

        _ = ch, cw, page_shape
        kpts: list[list[float]] = []
        for k in range(int(simcc_x.shape[0])):
            px = max(0.0, min(1.0, x1 + float(cx_norm[k]) * bw))
            py = max(0.0, min(1.0, y1 + float(cy_norm[k]) * bh))
            kpts.append([round(px, 5), round(py, 5), round(float(confs[k]), 5)])
        return kpts


def _boxes_overlap(a: list[float], b: list[float]) -> bool:
    if len(a) < 4 or len(b) < 4:
        return False
    return not (
        float(a[2]) <= float(b[0])
        or float(b[2]) <= float(a[0])
        or float(a[3]) <= float(b[1])
        or float(b[3]) <= float(a[1])
    )


def evaluate_hand_object_overlap(
    *,
    kpts: list[list[float]],
    body_bbox: list[float],
    object_boxes: list[list[float]],
    min_conf: float = 0.30,
) -> tuple[bool, bool]:
    """Check overlap between confident hand/wrist keypoints and detected object boxes (`BF-04`)."""
    norm_objs: list[list[float]] = []
    for box in object_boxes:
        if isinstance(box, (list, tuple)) and len(box) >= 4:
            norm_objs.append([float(box[0]), float(box[1]), float(box[2]), float(box[3])])
    if not norm_objs:
        return False, False

    bw = max(0.05, float(body_bbox[2]) - float(body_bbox[0])) if len(body_bbox) >= 4 else 0.5
    bh = max(0.05, float(body_bbox[3]) - float(body_bbox[1])) if len(body_bbox) >= 4 else 0.5
    rad = max(0.02, 0.08 * max(bw, bh))

    hand_pts: list[list[float]] = []
    if len(kpts) >= 133:
        hand_pts.extend(kpts[91:133])
    if len(kpts) > 9:
        hand_pts.append(kpts[9])
    if len(kpts) > 10:
        hand_pts.append(kpts[10])

    confident_pts = [pt for pt in hand_pts if len(pt) >= 3 and float(pt[2]) >= float(min_conf)]
    if not confident_pts:
        return False, False

    for pt in confident_pts:
        hx, hy = float(pt[0]), float(pt[1])
        hand_box = [max(0.0, hx - rad), max(0.0, hy - rad), min(1.0, hx + rad), min(1.0, hy + rad)]
        if any(_boxes_overlap(hand_box, ob) for ob in norm_objs):
            return True, True
    return True, False


def compute_character_pose_entry(
    *,
    idx: int,
    entity: dict[str, Any],
    kpts: list[list[float]],
    tau_hand: float = 0.50,
) -> dict[str, Any]:
    """Build normalized `chr.pose` character entry with evidence-backed `hands_free` (`07D §4`, BF-04)."""
    bbox = entity.get("body_bbox") or entity.get("bbox") or [0.0, 0.0, 1.0, 1.0]
    hand_slice = kpts[91:133] if len(kpts) >= 133 else kpts[9:11]
    c_hand_mean = round(sum(float(p[2]) for p in hand_slice) / max(1, len(hand_slice)), 4)
    wrist_left = kpts[9] if len(kpts) > 9 else None
    wrist_right = kpts[10] if len(kpts) > 10 else None
    hands_visible = c_hand_mean >= 0.35 or (
        (wrist_left is not None and wrist_left[2] >= 0.4) or (wrist_right is not None and wrist_right[2] >= 0.4)
    )
    overlap_evaluated = bool(entity.get("hand_object_overlap_evaluated", False))
    holding_overlap = bool(entity.get("holding_object_overlap", False))
    # Emit `hands_free=True` ONLY when hand confidence >= tau_hand AND hand-object overlap was positively evaluated!
    hands_free: bool | None
    if c_hand_mean >= float(tau_hand):
        if holding_overlap:
            hands_free = False
        elif overlap_evaluated:
            hands_free = True
        else:
            hands_free = None
    else:
        hands_free = None
    p_chibi = estimate_chibi_probability(body_bbox=bbox, face_bbox=entity.get("face_bbox"))
    overlap_val: bool | None = holding_overlap if overlap_evaluated else None
    return {
        "entity_id": str(entity.get("entity_id") or f"e{idx}"),
        "panel_id": entity.get("panel_id"),
        "bbox": list(bbox),
        "keypoint_count": len(kpts),
        "keypoints": kpts,
        "c_hand_mean": c_hand_mean,
        "p_chibi": p_chibi,
        "hands_visible": hands_visible,
        "hands_free": hands_free,
        "hand_object_overlap_evaluated": overlap_evaluated,
        "holding_object_overlap": overlap_val,
        "pose_summary": {
            "hands_visible": hands_visible,
            "hands_free": hands_free,
            "hand_object_overlap_evaluated": overlap_evaluated,
            "holding_object_overlap": overlap_val,
            "wrist_left": wrist_left,
            "wrist_right": wrist_right,
            "torso_orientation": "upright",
        },
        "q": {
            "raw_conf": round(sum(float(p[2]) for p in kpts[:17]) / max(1, min(17, len(kpts))), 4),
            "calibrated_conf": None,
            "conf_status": "uncalibrated",
        },
    }


@register_runtime_handler("chr.pose")
def handle_chr_pose(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    if not env.models:
        emit({"type": "error", "code": "MODEL_MISSING", "message": "chr.pose requires verified dwpose_onnx model"})
        return 0, len(env.units), 0

    try:
        sess, cache_hit, load_ms = get_or_load_session(
            ("dwpose", env.models[0].dir, env.device),
            lambda: _DWPoseOnnxSession(env.models[0].dir, device_pref=env.device),
        )
    except Exception as exc:
        emit({"type": "error", "code": "MODEL_MISSING", "message": f"DWPose session error: {exc}"})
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
        layout = u.inputs.get("bun.layout") or {}
        entities = [
            e
            for e in (bundle.get("entities") or [])
            if isinstance(e, dict)
            and not (str(e.get("kind") or "").strip().lower() == "face" and not e.get("body_bbox"))
        ]
        raw_obj_sources = (
            list(bundle.get("object_boxes") or [])
            + list(bundle.get("objects") or [])
            + list(bundle.get("props") or [])
            + list(layout.get("object_boxes") or [])
            + list(layout.get("objects") or [])
            + list(layout.get("props") or [])
        )
        object_boxes: list[list[float]] = []
        for ob in raw_obj_sources:
            if isinstance(ob, dict):
                b = ob.get("bbox") or ob.get("bbox_norm")
                if isinstance(b, (list, tuple)) and len(b) >= 4:
                    object_boxes.append([float(c) for c in b[:4]])
            elif isinstance(ob, (list, tuple)) and len(ob) >= 4:
                object_boxes.append([float(c) for c in ob[:4]])
        if not entities:
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"characters": []},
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
            tau_hand = float((env.config or {}).get("tau_hand", 0.50))
            chars_out: list[dict[str, Any]] = []
            for idx, ent in enumerate(entities):
                bbox = ent.get("body_bbox") or ent.get("bbox") or [0.0, 0.0, 1.0, 1.0]
                x1, y1, x2, y2 = [float(c) for c in bbox]
                px1 = max(0, min(w - 1, int(round(x1 * w))))
                py1 = max(0, min(h - 1, int(round(y1 * h))))
                px2 = min(w, max(px1 + 1, int(round(x2 * w))))
                py2 = min(h, max(py1 + 1, int(round(y2 * h))))
                kpts = sess.estimate_crop(rgb[py1:py2, px1:px2], bbox, (h, w))
                ent_eval = dict(ent)
                if "hand_object_overlap_evaluated" not in ent_eval:
                    ev_done, ev_overlap = evaluate_hand_object_overlap(
                        kpts=kpts,
                        body_bbox=bbox,
                        object_boxes=object_boxes,
                    )
                    if ev_done:
                        ent_eval["hand_object_overlap_evaluated"] = True
                        ent_eval["holding_object_overlap"] = ev_overlap
                chars_out.append(compute_character_pose_entry(idx=idx, entity=ent_eval, kpts=kpts, tau_hand=tau_hand))
            emit(
                {
                    "type": "unit_result",
                    "unit_id": u.unit_id,
                    "payload": {"characters": chars_out, "model": {"model_key": env.models[0].model_key}},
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
                    "code": "DWPOSE_ERROR",
                    "message": str(exc),
                    "retryable": False,
                }
            )
            failed += 1
    return ok, failed, skipped
