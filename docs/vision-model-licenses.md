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

> Managed by `backend/services/semantic/registry/model_registry.py` and gated by `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS` (default `false`).

| Model Key | Upstream Checkpoint | License | Policy Class | Notes |
|---|---|---|---|---|
| `siglip2_so400m_naflex` | `google/siglip2-so400m-patch16-naflex` | Apache 2.0 | `permissive` | Zero-shot curation, panel/page semantic embeddings, emotion zero-shot |
| `siglip2_base_naflex` | `google/siglip2-base-patch16-naflex` | Apache 2.0 | `permissive` | Lightweight fallback for tight VRAM / `cpu_slow` |
| `dinov2_vitl14_reg` | `facebook/dinov2-with-registers-large` | Apache 2.0 | `permissive` | Lineart geometric embeddings & Re-ID backbone |
| `bge_m3` | `BAAI/bge-m3` | MIT | `permissive` | Multilingual dense 1024-d + sparse lexical dialogue embeddings |
| `wd_swinv2_v3` | `SmilingWolf/wd-swinv2-tagger-v3` | Apache 2.0 | `permissive` | ONNX tagger; trained on Danbooru community tags |
| `dwpose_onnx` | `IDEA-Research/DWPose` (`rtmlib`) | Apache 2.0 | `permissive` | Wholebody 133-keypoint pose via ONNXRuntime |
| `gazelle` | `fkryan/gazelle` | MIT | `permissive` | Gaze target estimation on DINOv2 features |
| `depth_anything_v2_small` | `depth-anything/Depth-Anything-V2-Small-hf` | Apache 2.0 | `permissive` | Small variant only; Base/Large are CC-BY-NC-4.0 (`noncommercial`) |
| `magi_v2` | `ragavsachdeva/magiv2` | Non-Commercial | `noncommercial` | Disabled by default (`SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false`) |
| `emonet` | `face-analysis/emonet` | CC-BY-NC-ND-4.0 | `excluded` | Permanently excluded; replaced by SigLIP 2 + WD tags |
