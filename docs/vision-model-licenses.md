# Vision Pipeline V3 Model Licenses & Vendor Audit

> **Purpose**: Governance record of model licenses, dependencies, and redistribution constraints for vision models considered or used in Manga Reviews Management V3.

---

## 1. Layout Segmentation Models

| Candidate Model | License | Training Data / Upstream | Architectural Notes |
|---|---|---|---|
| `ShadowB/Manga109-panel-balloon-text-yolov26-segmentation` | Open research / Apache 2.0 compatible | Manga109 dataset (Research use only) | Predicts `frame`, `text`, `balloon` with instance masks. |
| `deepghs/manga109_yolo` | Apache 2.0 | Manga109 dataset | Predicts `body`, `face`, `frame`, `text`. |
| `leoxs22/manga-panel-detector-yolo26n` | MIT / Apache 2.0 | Manga109-derived | Lightweight CPU/edge candidate. |
| OpenCV Fallback (`RETR_CCOMP` + morphological operations) | Apache 2.0 (OpenCV) | None (Pure heuristic algorithm) | Built-in zero-dependency fallback. |

---

## 2. OCR Engines

| Engine | License | Supported Scripts | Notes |
|---|---|---|---|
| RapidOCR (`PP-OCRv4` / `PP-OCRv6` ONNX) | Apache 2.0 | Multilingual (Latin, CJK, etc.) | Default production OCR engine. Run on text crops. |
| MangaOCR (`kha-white/manga-ocr`) | Apache 2.0 | Japanese | Fallback for low-confidence Japanese text crops. Generative attention model. |

---

## 3. NLP Processors

| Component | License | Notes |
|---|---|---|
| spaCy `en_core_web_sm` | MIT | English tokenization, lemmatization, and POS tagging. Used only for validated English text. |
| Wordninja | MIT | Limited, conservative stuck-word recovery. Disabled for protected proper names and non-English scripts. |
| Vietnamese regex + accent normalizer | MIT / Proprietary codebase | Safe tokenization with diacritic strip fallback. |

---

## 4. Semantic Feature Extraction Models

> Managed by `backend/services/semantic/registry/model_manager.py` (`scripts/semantic/install_models.py`) and gated by `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS` (default `false`) plus explicit `--i-understand-license` confirmation. Every installed checkpoint records its pinned 40-char commit revision and per-file SHA-256 digests in `SEMANTIC_MODELS_DIR/<model_key>/manifest.json` (gitignored).

| Model Key | Upstream Checkpoint | Pinned Commit (`2026-12-01`) | License | Policy Class | Notes |
|---|---|---|---|---|---|
| `siglip2_so400m_naflex` | `google/siglip2-so400m-patch16-naflex` | `cc24074f717b` | Apache 2.0 | `permissive` | Zero-shot curation, panel/page semantic embeddings, emotion zero-shot |
| `siglip2_base_naflex` | `google/siglip2-base-patch16-naflex` | `b53b807d3a2d` | Apache 2.0 | `permissive` | Lightweight fallback for tight VRAM / `cpu_slow` |
| `dinov2_vitl14_reg` | `facebook/dinov2-with-registers-large` | `e4c89a4e0558` | Apache 2.0 | `permissive` | Lineart geometric embeddings & Re-ID backbone |
| `bge_m3` | `BAAI/bge-m3` | `5617a9f61b02` | MIT | `permissive` | Multilingual dense 1024-d + sparse lexical dialogue embeddings |
| `wd_swinv2_v3` | `SmilingWolf/wd-swinv2-tagger-v3` | `627aef956386` | Apache 2.0 | `permissive` | ONNX tagger (`model.onnx` + `selected_tags.csv`); Danbooru community tags |
| `dwpose_onnx` | `yzd-v/DWPose` | `1a7144101628` | Apache 2.0 | `permissive` | Wholebody 133-keypoint pose (`dw-ll_ucoco_384.onnx` + `yolox_l.onnx`) via ONNXRuntime |
| `gazelle` | `fkryan/gazelle` | GitHub-only | MIT | `permissive` | No public HF repo (`UPSTREAM_REPO_UNAVAILABLE`); `chr.gaze` reports `unavailable` unless manually staged |
| `depth_anything_v2_small` | `depth-anything/Depth-Anything-V2-Small-hf` | `5426e4f0f365` | Apache 2.0 | `permissive` | Small variant only; Base/Large are CC-BY-NC-4.0 (`noncommercial`) |
| `depth_anything_v2_large` | `depth-anything/Depth-Anything-V2-Large-hf` | Blocked | CC-BY-NC-4.0 | `noncommercial` | Blocked unless `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=true` + `--i-understand-license` |
| `magi_v2` | `ragavsachdeva/magiv2` | Blocked | Non-Commercial | `noncommercial` | Disabled by default (`SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false`) |
| `emonet` | `face-analysis/emonet` | Excluded | CC-BY-NC-ND-4.0 | `excluded` | Permanently excluded; replaced by SigLIP 2 + WD tags |
