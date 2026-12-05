"""AF-08 RED -> GREEN unit tests for semantic-runtime ONNX `yolo_layout` and `manga_ocr` handlers."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

_RT_ROOT = str(Path(__file__).resolve().parents[1])
if _RT_ROOT not in sys.path:
    sys.path.insert(0, _RT_ROOT)


class YoloLayoutAndMangaOcrHandlerTests(unittest.TestCase):
    def test_builtin_handlers_register_bun_layout_and_txt_ocr(self) -> None:
        from semantic_rt.runner import _RUNTIME_HANDLERS
        from semantic_rt.stages import _HANDLER_MODULES, load_builtin_handlers

        self.assertIn("semantic_rt.stages.yolo_layout", _HANDLER_MODULES)
        self.assertIn("semantic_rt.stages.manga_ocr", _HANDLER_MODULES)
        load_builtin_handlers()
        self.assertIn("bun.layout", _RUNTIME_HANDLERS)
        self.assertIn("txt.ocr", _RUNTIME_HANDLERS)

    def test_yolo_postprocess_nms_normalizes_faces_bodies_frames_text(self) -> None:
        from semantic_rt.stages.yolo_layout import decode_yolo_onnx_detections

        # Synthetic YOLO output tensor [1, 8, 2] -> (cx, cy, w, h, cls0=body, cls1=face, cls2=frame, cls3=text) on 640x640
        preds = np.zeros((1, 8, 3), dtype=np.float32)
        # Detection 0: face at center (320, 160), w=128, h=128 -> normalized [0.4, 0.15, 0.6, 0.35]
        preds[0, 0:4, 0] = [320.0, 160.0, 128.0, 128.0]
        preds[0, 5, 0] = 0.91  # class 1 = face
        # Detection 1: overlapping lower-conf face (suppressed by NMS)
        preds[0, 0:4, 1] = [322.0, 162.0, 126.0, 126.0]
        preds[0, 5, 1] = 0.55
        # Detection 2: body box
        preds[0, 0:4, 2] = [320.0, 320.0, 256.0, 384.0]
        preds[0, 4, 2] = 0.87  # class 0 = body

        grouped = decode_yolo_onnx_detections(
            preds,
            orig_size=(640, 640),
            ratio=1.0,
            pad=(0.0, 0.0),
            conf_thresh=0.30,
            iou_thresh=0.45,
        )
        self.assertEqual(len(grouped["faces"]), 1)
        self.assertEqual(len(grouped["bodies"]), 1)
        fbox = grouped["faces"][0]["bbox"]
        self.assertAlmostEqual(fbox[0], 0.4, places=2)
        self.assertAlmostEqual(fbox[1], 0.15, places=2)
        self.assertGreater(grouped["faces"][0]["conf"], 0.90)

    def test_yolo_and_manga_ocr_missing_weights_fail_cleanly_and_blank_crop_guarded(self) -> None:
        from semantic_rt.protocol import RuntimeEnvelope
        from semantic_rt.stages.manga_ocr import is_valid_ocr_crop
        from semantic_rt.stages.yolo_layout import handle_bun_layout

        # Blank crop rejected before OCR inference
        blank = np.full((64, 64, 3), 255, dtype=np.uint8)
        self.assertFalse(is_valid_ocr_crop(blank))

        noisy = np.zeros((64, 64, 3), dtype=np.uint8)
        noisy[16:48, 28:36] = 240
        self.assertTrue(is_valid_ocr_crop(noisy))

        with tempfile.TemporaryDirectory() as tmp:
            img_p = Path(tmp) / "p.png"
            Image.new("RGB", (64, 64), (255, 255, 255)).save(img_p)
            env = RuntimeEnvelope.from_dict(
                {
                    "protocol": "sf-runtime/1",
                    "stage_key": "bun.layout",
                    "stage_version": "1.0.0",
                    "mode": "model",
                    "batch_size": 1,
                    "config": {},
                    "paths": {
                        "workdir": tmp,
                        "models_dir": tmp,
                        "cancel_token": str(Path(tmp) / "c"),
                        "results_dir": tmp,
                    },
                    "models": [
                        {
                            "model_key": "manga109_yolo",
                            "dir": str(Path(tmp) / "missing_dir"),
                            "weights_sha256": "0" * 64,
                        }
                    ],
                    "units": [{"unit_id": "u1", "image_path": str(img_p), "inputs": {}}],
                }
            )
            emitted: list[dict[str, Any]] = []
            ok, failed, _ = handle_bun_layout(env, emitted.append)
            self.assertEqual(ok, 0)
            self.assertEqual(failed, 1)
            self.assertEqual(emitted[-1]["code"], "MODEL_MISSING")
            _ = json
