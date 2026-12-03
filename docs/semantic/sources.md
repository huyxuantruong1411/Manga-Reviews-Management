# Semantic Feature Extraction — Verified Model & Tooling Sources

> Verified on `2026-11-30` (`SF-002`) and re-verified with pinned Hugging Face commit SHAs on `2026-12-01` (`SF-300`). Every model checkpoint used by the subsystem must have a verified upstream source, pinned 40-char commit revision at installation time (`manifest.json`), and an explicit `license_class` (`permissive | verify | noncommercial | excluded`).

---

## 1. Verified Models

| `model_key` | Upstream ID | Pinned Revision (Verified `2026-12-01`) | Verified License | `license_class` | Source | Notes |
|---|---|---|---|---|---|---|
| `siglip2_so400m_naflex` | `google/siglip2-so400m-patch16-naflex` | `cc24074f717b612951c2dead130904ab9b65a81e` | Apache-2.0 | `permissive` | https://huggingface.co/google/siglip2-so400m-patch16-naflex | Resolves Part 1 vs Part 3 naming mismatch (`patch16-naflex` confirmed on Hugging Face) |
| `siglip2_base_naflex` | `google/siglip2-base-patch16-naflex` | `b53b807d3a2d5e2b3911292f2d69e5341cdc064c` | Apache-2.0 | `permissive` | https://huggingface.co/google/siglip2-base-patch16-naflex | Lightweight fallback for CPU-slow / tight VRAM |
| `dinov2_vitl14_reg` | `facebook/dinov2-with-registers-large` | `e4c89a4e05589de9b3e188688a303d0f3c04d0f3` | Apache-2.0 | `permissive` | https://huggingface.co/facebook/dinov2-with-registers-large | Register-token ViT-L/14, 518x518 input |
| `bge_m3` | `BAAI/bge-m3` | `5617a9f61b028005a4858fdac845db406aefb181` | MIT | `permissive` | https://huggingface.co/BAAI/bge-m3 | Multilingual dense 1024-d + sparse lexical |
| `wd_swinv2_v3` | `SmilingWolf/wd-swinv2-tagger-v3` | `627aef95638667ddcaa3ac8ae625e88ea5b02f51` | Apache-2.0 | `permissive` | https://huggingface.co/SmilingWolf/wd-swinv2-tagger-v3 | ONNX model (`model.onnx` + `selected_tags.csv`); trained on Danbooru community tags |
| `manga109_yolo` | `deepghs/manga109_yolo` | `6b5730a9f1f34581b87468f2c609e3269a9faccf` | Apache-2.0 | `permissive` | https://huggingface.co/deepghs/manga109_yolo | Executed via ONNXRuntime (avoids AGPL `ultralytics`); Manga109 dataset origin noted |
| `bubble_yolov8m` | `ogkalu/comic-speech-bubble-detector-yolov8m` | `main` (resolved on install) | Apache-2.0 | `permissive` | https://huggingface.co/ogkalu/comic-speech-bubble-detector-yolov8m | Speech bubble detector fallback |
| `manga_ocr_base` | `kha-white/manga-ocr-base` | `aa6573bd10b0d446cbf622e29c3e084914df9741` | Apache-2.0 | `permissive` | https://huggingface.co/kha-white/manga-ocr-base | Japanese vertical / SFX OCR |
| `dwpose_onnx` | `yzd-v/DWPose` | `1a7144101628d69ee7a3768d1ee3a094070dc388` | Apache-2.0 | `permissive` | https://huggingface.co/yzd-v/DWPose | Wholebody 133-keypoint ONNX (`dw-ll_ucoco_384.onnx` + `yolox_l.onnx`) |
| `gazelle` | `fkryan/gazelle` | N/A (GitHub-only; no public HF repo) | MIT | `permissive` | https://github.com/fkryan/gazelle | No public HF checkpoint repo -> `chr.gaze` reports `unavailable` unless manually staged |
| `depth_anything_v2_small` | `depth-anything/Depth-Anything-V2-Small-hf` | `5426e4f0f36572d16453bbda7a8389317b1bef99` | Apache-2.0 | `permissive` | https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf | Small checkpoint ONLY is Apache-2.0 |
| `depth_anything_v2_large` | `depth-anything/Depth-Anything-V2-Large-hf` | Blocked by policy | CC-BY-NC-4.0 | `noncommercial` | https://huggingface.co/depth-anything/Depth-Anything-V2-Large-hf | Blocked unless `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=true` + `--i-understand-license` |
| `magi_v2` | `ragavsachdeva/magiv2` | Blocked by policy | Non-Commercial | `noncommercial` | https://huggingface.co/ragavsachdeva/magiv2 | Blocked by default |
| `emonet` | `face-analysis/emonet` | Excluded | CC-BY-NC-ND-4.0 | `excluded` | https://github.com/face-analysis/emonet | Permanently excluded; replaced by SigLIP2 zero-shot + WD tags |

## 2. Core Python Libraries (Backend & Runtime)

| Package | License | Purpose |
|---|---|---|
| `lancedb` / `pyarrow` | Apache-2.0 | Embedded vector store & columnar storage |
| `scipy` / `numpy` | BSD-3-Clause | Calibration optimization, Hungarian matching, signal math |
| `pyyaml` / `jsonschema` | MIT | Schema-validated configuration & DSL contracts |
| `hypothesis` (test-only) | MPL-2.0 | Property-based testing |
| `imagehash` / `Pillow` | BSD-2-Clause / HPND | Perceptual hashing & safe image decoding |
