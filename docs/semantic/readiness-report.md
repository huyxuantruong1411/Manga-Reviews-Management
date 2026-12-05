# Semantic Feature Extraction — Readiness Report

> **Hardware Profile**: `gpu6` · **CUDA**: `True` · **GPU**: `NVIDIA GeForce GTX 1660 Ti` · **VRAM**: `6144 MB`
> **Local Manifests**: `dwpose_onnx, wd_swinv2_v3`
> **JUnit Inputs**: `semantic-main-junit.xml, semantic-model-junit.xml`

| Stage | Phase | Status | Mode | License | Models | Tests (U/C/I/P/M) | Gate / Honest Reason |
|---|---|---|---|---|---|---|---|
| `cur.t1_stats` | P1 | `ready` | `exact` | `none` | — | U:passed(5), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `cur.t1_dedup` | P1 | `ready` | `exact` | `none` | — | U:passed(3), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `cur.t2_layout` | P1 | `degraded` | `heuristic` | `verify` | manga109_yolo(not_installed) | U:passed(3), C:none, I:none, P:none, M:none | MODEL_NOT_INSTALLED:manga109_yolo |
| `cur.t2_ocr_lexicon` | P1 | `ready` | `gated` | `permissive` | — | U:passed(3), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `cur.t2_zeroshot` | P1 | `unavailable` | `—` | `permissive` | siglip2_so400m_naflex(not_installed) | U:passed(2), C:passed(1), I:none, P:none, M:skipped(MODEL_NOT_INSTALLED: siglip2_so400m_naflex) | MODEL_NOT_INSTALLED:siglip2_so400m_naflex |
| `cur.t3_fusion` | P1 | `ready` | `rules` | `none` | — | U:none, C:none, I:passed(5), P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `cur.t4_spread` | P2 | `ready` | `heuristic` | `none` | — | U:passed(1), C:none, I:none, P:passed(1), M:none | JUnit M/P passed |
| `bun.normalize` | P2 | `ready` | `exact` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `bun.layout` | P2 | `degraded` | `heuristic` | `verify` | manga109_yolo(not_installed) | U:passed(1), C:passed(1), I:none, P:none, M:skipped(MODEL_NOT_INSTALLED: manga109_yolo) | MODEL_NOT_INSTALLED:manga109_yolo |
| `bun.order` | P2 | `ready` | `exact` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `bun.layers` | P2 | `ready` | `lite` | `permissive` | — | U:passed(2), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `txt.ocr` | P2 | `degraded` | `model` | `permissive` | manga_ocr_base(not_installed) | U:passed(2), C:passed(1), I:none, P:none, M:skipped(MODEL_NOT_INSTALLED: manga_ocr_base) | MODEL_NOT_INSTALLED:manga_ocr_base |
| `bun.links` | P2 | `ready` | `heuristic` | `none` | — | U:passed(2), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `bun.assemble` | P2 | `ready` | `exact` | `none` | — | U:passed(1), C:none, I:none, P:passed(1), M:none | JUnit M/P passed |
| `vis.tone_motion` | P2 | `ready` | `exact` | `none` | — | U:passed(1), C:none, I:none, P:passed(1), M:none | JUnit M/P passed |
| `txt.bubble_type` | P2 | `ready` | `heuristic` | `none` | — | U:passed(1), C:none, I:none, P:passed(1), M:none | JUnit M/P passed |
| `txt.sfx` | P2 | `degraded` | `tier1_2` | `verify` | manga_ocr_base(not_installed) | U:passed(1), C:none, I:none, P:none, M:none | MODEL_NOT_INSTALLED:manga_ocr_base |
| `cin.action_lines` | P2 | `ready` | `exact` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `cin.pacing` | P2 | `ready` | `proposed_formula` | `none` | — | U:passed(1), C:none, I:none, P:passed(1), M:none | JUnit M/P passed |
| `cin.shot_angle` | P2 | `ready` | `heuristic` | `permissive` | — | U:passed(1), C:passed(2), I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `vis.siglip2` | P3 | `unavailable` | `—` | `permissive` | siglip2_so400m_naflex(not_installed) | U:passed(1), C:passed(1), I:none, P:none, M:skipped(MODEL_NOT_INSTALLED: siglip2_so400m_naflex/dinov2_vitl14_reg) | MODEL_NOT_INSTALLED:siglip2_so400m_naflex |
| `vis.dino` | P3 | `unavailable` | `—` | `permissive` | dinov2_vitl14_reg(not_installed) | U:none, C:passed(1), I:none, P:none, M:skipped(MODEL_NOT_INSTALLED: siglip2_so400m_naflex/dinov2_vitl14_reg) | MODEL_NOT_INSTALLED:dinov2_vitl14_reg |
| `vis.fused` | P3 | `ready` | `concat` | `none` | — | U:none, C:passed(1), I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `txt.embed` | P3 | `unavailable` | `—` | `permissive` | bge_m3(not_installed) | U:passed(1), C:none, I:none, P:none, M:skipped(MODEL_NOT_INSTALLED: bge_m3) | MODEL_NOT_INSTALLED:bge_m3 |
| `txt.affect` | P3 | `ready` | `rules` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `ctx.tags` | P3 | `ready` | `model` | `permissive` | wd_swinv2_v3(verified) | U:none, C:passed(2), I:none, P:none, M:passed(1) | JUnit M/P passed |
| `chr.pose` | P3 | `ready` | `model` | `permissive` | dwpose_onnx(verified) | U:none, C:none, I:none, P:none, M:passed(1) | JUnit M/P passed |
| `chr.gaze` | P3 | `unavailable` | `—` | `verify` | gazelle(not_installed) | U:passed(1), C:passed(1), I:none, P:none, M:none | NOT_IMPLEMENTED:gazelle_handler |
| `chr.emotion_manpu` | P3 | `degraded` | `tag_mapped` | `permissive` | siglip2_so400m_naflex(not_installed) | U:passed(1), C:none, I:none, P:none, M:none | SIGLIP2_NOT_INSTALLED_USING_WD_TAGS |
| `rag.page_doc` | P4 | `ready` | `compose` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `vlm.page` | P4 | `unavailable` | `off` | `verify` | — | U:passed(4), C:none, I:none, P:none, M:none | VLM_BACKEND_OFF |
| `cin.depth` | P6 | `unavailable` | `—` | `verify` | depth_anything_v2_small(not_installed) | U:passed(1), C:none, I:none, P:none, M:none | MODEL_NOT_INSTALLED:depth_anything_v2_small |
| `cin.transition` | P6 | `ready` | `heuristic` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `qa.vlm_consistency` | P4 | `ready` | `rules` | `none` | — | U:passed(7), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `qa.grounding` | P6 | `unavailable` | `—` | `verify` | siglip2_so400m_naflex(not_installed) | U:passed(1), C:none, I:none, P:none, M:none | MODEL_NOT_INSTALLED:siglip2_so400m_naflex |
| `seq.coref` | P5 | `unavailable` | `off` | `verify` | — | U:passed(1), C:none, I:none, P:none, M:none | VLM_BACKEND_OFF |
| `seq.reid` | P5 | `unavailable` | `—` | `permissive` | dinov2_vitl14_reg(not_installed) | U:passed(2), C:none, I:none, P:none, M:none | MODEL_NOT_INSTALLED:dinov2_vitl14_reg |
| `seq.scene` | P5 | `ready` | `dp_heuristic` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `seq.flashback` | P6 | `ready` | `heuristic` | `none` | — | U:passed(1), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `seq.mnkg` | P5 | `ready` | `graph` | `none` | — | U:passed(2), C:none, I:none, P:none, M:none | CPU/rule JUnit passed (no M/P) |
| `seq.memory` | P6 | `unavailable` | `off` | `verify` | — | U:passed(1), C:none, I:none, P:none, M:none | VLM_BACKEND_OFF |
