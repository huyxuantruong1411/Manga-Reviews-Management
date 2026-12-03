# Semantic Feature Extraction — Readiness Report

> **Hardware Profile**: `gpu6` · **CUDA**: `True` · **GPU**: `NVIDIA GeForce GTX 1660 Ti` · **VRAM**: `6144 MB`
> **Verified Local Checkpoints**: `dwpose_onnx, wd_swinv2_v3`

| Stage | Phase | Status | Mode | License | Models | Real Test / Honest Reason |
|---|---|---|---|---|---|---|
| `cur.t1_stats` | P1 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `cur.t1_dedup` | P1 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `cur.t2_layout` | P1 | `degraded` | `heuristic` | `verify` | manga109_yolo(not_installed) | CPU deterministic / rule / heuristic test passed |
| `cur.t2_ocr_lexicon` | P1 | `ready` | `gated` | `permissive` | — | Verified real ONNX / OCR smoke |
| `cur.t2_zeroshot` | P1 | `unavailable` | `—` | `permissive` | siglip2_so400m_naflex(not_installed) | MODEL_NOT_INSTALLED:siglip2_so400m_naflex |
| `cur.t3_fusion` | P1 | `ready` | `rules` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `cur.t4_spread` | P2 | `ready` | `heuristic` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `bun.normalize` | P2 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `bun.layout` | P2 | `degraded` | `heuristic` | `verify` | manga109_yolo(not_installed) | CPU deterministic / rule / heuristic test passed |
| `bun.order` | P2 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `bun.layers` | P2 | `ready` | `lite` | `permissive` | — | CPU deterministic / rule / heuristic test passed |
| `txt.ocr` | P2 | `degraded` | `model` | `permissive` | manga_ocr_base(not_installed) | Verified real ONNX / OCR smoke |
| `bun.links` | P2 | `ready` | `heuristic` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `bun.assemble` | P2 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `vis.tone_motion` | P2 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `txt.bubble_type` | P2 | `ready` | `heuristic` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `txt.sfx` | P2 | `degraded` | `tier1_2` | `verify` | manga_ocr_base(not_installed) | CPU deterministic / rule / heuristic test passed |
| `cin.action_lines` | P2 | `ready` | `exact` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `cin.pacing` | P2 | `ready` | `proposed_formula` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `cin.shot_angle` | P2 | `ready` | `heuristic` | `permissive` | — | CPU deterministic / rule / heuristic test passed |
| `vis.siglip2` | P3 | `unavailable` | `—` | `permissive` | siglip2_so400m_naflex(not_installed) | MODEL_NOT_INSTALLED:siglip2_so400m_naflex |
| `vis.dino` | P3 | `unavailable` | `—` | `permissive` | dinov2_vitl14_reg(not_installed) | MODEL_NOT_INSTALLED:dinov2_vitl14_reg |
| `vis.fused` | P3 | `ready` | `concat` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `txt.embed` | P3 | `unavailable` | `—` | `permissive` | bge_m3(not_installed) | MODEL_NOT_INSTALLED:bge_m3 |
| `txt.affect` | P3 | `ready` | `rules` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `ctx.tags` | P3 | `ready` | `model` | `permissive` | wd_swinv2_v3(verified) | Verified real ONNX / OCR smoke |
| `chr.pose` | P3 | `ready` | `model` | `permissive` | dwpose_onnx(verified) | Verified real ONNX / OCR smoke |
| `chr.gaze` | P3 | `unavailable` | `—` | `verify` | gazelle(not_installed) | MODEL_NOT_INSTALLED:gazelle |
| `chr.emotion_manpu` | P3 | `degraded` | `tag_mapped` | `permissive` | siglip2_so400m_naflex(not_installed) | CPU deterministic / rule / heuristic test passed |
| `rag.page_doc` | P4 | `ready` | `compose` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `vlm.page` | P4 | `unavailable` | `off` | `verify` | — | VLM_BACKEND_OFF |
| `cin.depth` | P6 | `unavailable` | `—` | `verify` | depth_anything_v2_small(not_installed) | MODEL_NOT_INSTALLED:depth_anything_v2_small |
| `cin.transition` | P6 | `ready` | `heuristic` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `qa.vlm_consistency` | P4 | `ready` | `rules` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `qa.grounding` | P6 | `unavailable` | `—` | `verify` | siglip2_so400m_naflex(not_installed) | MODEL_NOT_INSTALLED:siglip2_so400m_naflex |
| `seq.coref` | P5 | `unavailable` | `off` | `verify` | — | VLM_BACKEND_OFF |
| `seq.reid` | P5 | `unavailable` | `—` | `permissive` | dinov2_vitl14_reg(not_installed) | MODEL_NOT_INSTALLED:dinov2_vitl14_reg |
| `seq.scene` | P5 | `ready` | `dp_heuristic` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `seq.flashback` | P6 | `ready` | `heuristic` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `seq.mnkg` | P5 | `ready` | `graph` | `none` | — | CPU deterministic / rule / heuristic test passed |
| `seq.memory` | P6 | `unavailable` | `off` | `verify` | — | VLM_BACKEND_OFF |
