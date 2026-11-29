# Semantic Feature Extraction — Verified Model & Tooling Sources

> Verified on `2026-11-30` for `SF-002`. Every model checkpoint used by the subsystem must have a verified upstream source, pinned revision at installation time, and an explicit `license_class` (`permissive | verify | noncommercial | excluded`).

---

## 1. Verified Models

| `model_key` | Upstream ID | Verified License | `license_class` | Source | Notes |
|---|---|---|---|---|---|
| `siglip2_so400m_naflex` | `google/siglip2-so400m-patch16-naflex` | Apache-2.0 | `permissive` | https://huggingface.co/google/siglip2-so400m-patch16-naflex | Resolves Part 1 vs Part 3 naming mismatch (`patch16-naflex` confirmed on Hugging Face) |
| `siglip2_base_naflex` | `google/siglip2-base-patch16-naflex` | Apache-2.0 | `permissive` | https://huggingface.co/google/siglip2-base-patch16-naflex | Lightweight fallback for CPU-slow / tight VRAM |
| `dinov2_vitl14_reg` | `facebook/dinov2-with-registers-large` | Apache-2.0 | `permissive` | https://huggingface.co/facebook/dinov2-with-registers-large | Register-token ViT-L/14, 518x518 input |
| `bge_m3` | `BAAI/bge-m3` | MIT | `permissive` | https://huggingface.co/BAAI/bge-m3 | Multilingual dense 1024-d + sparse lexical |
| `wd_swinv2_v3` | `SmilingWolf/wd-swinv2-tagger-v3` | Apache-2.0 | `permissive` | https://huggingface.co/SmilingWolf/wd-swinv2-tagger-v3 | ONNX model; trained on Danbooru community tags |
| `manga109_yolo` | `deepghs/manga109_yolo` | Apache-2.0 | `permissive` | https://huggingface.co/deepghs/manga109_yolo | Executed via ONNXRuntime (avoids AGPL `ultralytics`); Manga109 dataset origin noted |
| `bubble_yolov8m` | `ogkalu/comic-speech-bubble-detector-yolov8m` | Apache-2.0 | `permissive` | https://huggingface.co/ogkalu/comic-speech-bubble-detector-yolov8m | Speech bubble detector fallback |
| `manga_ocr_base` | `kha-white/manga-ocr-base` | Apache-2.0 | `permissive` | https://huggingface.co/kha-white/manga-ocr-base | Japanese vertical / SFX OCR |
| `dwpose_onnx` | `IDEA-Research/DWPose` (`rtmlib`) | Apache-2.0 | `permissive` | https://github.com/IDEA-Research/DWPose | Wholebody 133-keypoint pose estimation |
| `gazelle` | `fkryan/gazelle` | MIT | `permissive` | https://github.com/fkryan/gazelle | DINOv2-based gaze target prediction |
| `depth_anything_v2_small` | `depth-anything/Depth-Anything-V2-Small-hf` | Apache-2.0 | `permissive` | https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf | Small checkpoint ONLY is Apache-2.0 |
| `depth_anything_v2_large` | `depth-anything/Depth-Anything-V2-Large-hf` | CC-BY-NC-4.0 | `noncommercial` | https://huggingface.co/depth-anything/Depth-Anything-V2-Large-hf | Blocked unless `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=true` |
| `magi_v2` | `ragavsachdeva/magiv2` | Non-Commercial | `noncommercial` | https://huggingface.co/ragavsachdeva/magiv2 | Blocked by default |
| `emonet` | `face-analysis/emonet` | CC-BY-NC-ND-4.0 | `excluded` | https://github.com/face-analysis/emonet | Permanently excluded; replaced by SigLIP2 zero-shot + WD tags |

## 2. Core Python Libraries (Backend & Runtime)

| Package | License | Purpose |
|---|---|---|
| `lancedb` / `pyarrow` | Apache-2.0 | Embedded vector store & columnar storage |
| `scipy` / `numpy` | BSD-3-Clause | Calibration optimization, Hungarian matching, signal math |
| `pyyaml` / `jsonschema` | MIT | Schema-validated configuration & DSL contracts |
| `hypothesis` (test-only) | MPL-2.0 | Property-based testing |
| `imagehash` / `Pillow` | BSD-2-Clause / HPND | Perceptual hashing & safe image decoding |
