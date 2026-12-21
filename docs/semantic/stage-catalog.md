# Semantic Feature Extraction — Stage Catalog (41 Stages)

> Authoritative runtime definitions reside in `backend/services/semantic/schemas/stage_registry.seed.yaml`.

| Stage | Phase | Scope | Runtime | Min Profile | License Class | Requires |
|---|---|---|---|---|---|---|
| `cur.t1_stats` | 1 | `page` | `inline` | `cpu` | `none` | — |
| `cur.t1_dedup` | 1 | `library` | `inline` | `cpu` | `none` | `cur.t1_stats` |
| `cur.t2_layout` | 1 | `page` | `inline` | `cpu` | `verify` | `cur.t1_stats` |
| `cur.t2_ocr_lexicon` | 1 | `page` | `inline` | `cpu` | `permissive` | `cur.t1_stats`, `cur.t2_layout` |
| `cur.t2_zeroshot` | 1 | `page` | `subprocess` | `gpu6` | `permissive` | `cur.t1_stats` |
| `cur.t3_fusion` | 1 | `page` | `inline` | `cpu` | `none` | `cur.t1_stats`, `cur.t1_dedup`, `cur.t2_layout` |
| `cur.t4_spread` | 2 | `page` | `inline` | `cpu` | `none` | `cur.t1_stats` |
| `bun.normalize` | 2 | `page` | `inline` | `cpu` | `none` | `cur.t1_stats` |
| `bun.layout` | 2 | `page` | `subprocess` | `cpu` | `verify` | `cur.t2_layout`, `bun.normalize` |
| `bun.order` | 2 | `page` | `inline` | `cpu` | `none` | `bun.layout` |
| `bun.layers` | 2 | `page` | `inline` | `cpu` | `permissive` | `bun.layout`, `bun.normalize` |
| `txt.ocr` | 2 | `page` | `subprocess` | `cpu` | `permissive` | `bun.layout`, `bun.order` |
| `bun.links` | 2 | `page` | `inline` | `cpu` | `none` | `bun.layout`, `bun.order`, `txt.ocr` |
| `bun.assemble` | 2 | `page` | `inline` | `cpu` | `none` | `bun.layers`, `bun.links` |
| `vis.tone_motion` | 2 | `panel` | `inline` | `cpu` | `none` | `bun.assemble` |
| `txt.bubble_type` | 2 | `page` | `inline` | `cpu` | `none` | `bun.assemble` |
| `txt.sfx` | 2 | `page` | `subprocess` | `cpu` | `verify` | `bun.assemble`, `txt.ocr` |
| `cin.action_lines` | 2 | `panel` | `inline` | `cpu` | `none` | `bun.assemble` |
| `cin.pacing` | 2 | `page` | `inline` | `cpu` | `none` | `bun.assemble`, `txt.ocr` |
| `cin.shot_angle` | 2 | `panel` | `subprocess` | `cpu` | `permissive` | `bun.assemble` |
| `vis.siglip2` | 3 | `panel` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `vis.dino` | 3 | `panel` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `vis.fused` | 3 | `panel` | `inline` | `cpu` | `none` | `vis.siglip2`, `vis.dino`, `vis.tone_motion` |
| `txt.embed` | 3 | `page` | `subprocess` | `gpu6` | `permissive` | `txt.ocr`, `txt.bubble_type` |
| `txt.affect` | 3 | `page` | `inline` | `cpu` | `none` | `txt.ocr`, `txt.bubble_type` |
| `ctx.tags` | 3 | `panel` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `chr.pose` | 3 | `character` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `chr.gaze` | 3 | `character` | `subprocess` | `gpu6` | `verify` | `bun.assemble` |
| `chr.emotion_manpu` | 3 | `character` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `rag.page_doc` | 4 | `page` | `inline` | `cpu` | `none` | `txt.embed`, `ctx.tags`, `txt.ocr` |
| `vlm.page` | 4 | `page` | `remote` | `external_or_gpu24` | `verify` | `bun.assemble`, `txt.ocr`, `txt.bubble_type` |
| `qa.vlm_consistency` | 4 | `page` | `inline` | `cpu` | `none` | `vlm.page`, `ctx.tags` |
| `seq.reid` | 5 | `sequence` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `seq.scene` | 5 | `sequence` | `inline` | `cpu` | `none` | `ctx.tags`, `seq.reid`, `txt.ocr` |
| `seq.mnkg` | 5 | `sequence` | `inline` | `cpu` | `none` | `seq.reid` |
| `seq.coref` | 5 | `sequence` | `remote` | `external_or_gpu24` | `verify` | `vlm.page` |
| `seq.flashback` | 6 | `sequence` | `inline` | `cpu` | `none` | `seq.scene`, `seq.reid` |
| `cin.depth` | 6 | `panel` | `subprocess` | `gpu6` | `verify` | `bun.assemble` |
| `cin.transition` | 6 | `panel_pair` | `inline` | `cpu` | `none` | `bun.assemble` |
| `qa.grounding` | 6 | `page` | `subprocess` | `gpu6` | `verify` | `vlm.page`, `vis.siglip2` |
| `seq.memory` | 6 | `sequence` | `remote` | `external_or_gpu24` | `verify` | `seq.scene`, `seq.coref` |

## Fixed 64-d `vis.tone_motion` Vector Layout

Each panel vector (`slot = "panel:{idx}"`, `dim = 64`, `normalized = false`) uses fixed `[0, 1]` group scaling:

| Indices | Dim | Group | Components |
|---|---|---|---|
| `0..3` | 4 | Ink & Screentone | `tone_coverage`, `tone_mean_density`, `solid_ink_ratio`, `white_space_ratio` |
| `4..13` | 10 | 2D Hann FFT Summary | `H_ang / ln(36)`, `top16_ratio`, `radial_energy[0..7]` |
| `14..49` | 36 | Angular Power Profile | 36 conjugate-symmetric `5 deg` sector shares on `[0, 180) deg` |
| `50..53` | 4 | Action-Line Geometry | `RCI`, `parallelism`, `0.5*(sin(2*dom_ang)+1)`, `0.5*(cos(2*dom_ang)+1)` |
| `54..63` | 10 | Luminance & Contrast | `lum_hist[0..7]`, `edge_density`, `local_contrast_p95` |

## Sequence Re-ID Clustering Contract (`seq.reid`, `AF-13`)

- **Status / Mode**: `experimental` (no canonical AnimeReID checkpoint; uses DINO/SigLIP entity vectors or bbox fallback).
- **Algorithm**: **greedy cosine + hard same-panel cannot-link** (differs from the originally proposed `HDBSCAN`; remains `experimental` until human `L3` evaluation).
- **Bank Anti-Poisoning Gate**: An exemplar joins an existing cluster centroid only when no same-panel co-occurrence conflicts, `best_sim >= merge_threshold`, and `best_sim - second_sim >= margin_threshold`. Ambiguous or outlier exemplars stay separated so cluster centroids are never corrupted.
- **Cross-Page Entity Disambiguation (`v1.1.0`)**: Page-local entity IDs (e.g. `face_0` colliding across multiple pages in a chapter) are disambiguated internally as `{page_uid}:{raw_entity_id}` so cannot-link audits track exact per-page entity instances without false violations.

## Pose `hands_free` Evidence Contract (`chr.pose` ↔ `qa.vlm_consistency`, `BF-04`)

- `chr.pose` computes `holding_object_overlap` via `evaluate_hand_object_overlap()` using normalized wrist/hand keypoint regions (`kpts[9]`, `kpts[10]`, `kpts[91:133]`) against object/prop bounding boxes when present (`bun.assemble` / `bun.layout` `object_boxes`/`objects`/`props`).
- If no object box detector source ran (`hand_object_overlap_evaluated=False`), `chr.pose` sets `hands_free = None` (unknown) rather than guessing `True`.
- `qa.vlm_consistency` NEVER issues a pose-based `EMPTY_HANDS_WEAPON_CONTRADICTION` unless `hand_object_overlap_evaluated is True`, `hands_free is True`, and `p_chibi < 0.5`; otherwise it flags `POSE_EVIDENCE_MISSING` without hard veto.

## Machine-Checked Stage I/O Contracts & Real-Data Quality Gate (`RD-10`, `RD-11`)

- **I/O Contracts (`backend/services/semantic/stages/io_contracts.py`)**: Declares `STAGE_OUTPUT_SCHEMAS` and `STAGE_INPUT_READS` for all 41 stages and runs an AST scan (`test_stage_io_contracts.py`) verifying every `u.inputs.get("<upstream>")` read is declared in `requires`/`uses` and exists in the producer's schema.
- **Scrubbed Real-Shape Fixtures**: 30 copyright-scrubbed stage payload fixtures in `backend/tests/fixtures/semantic/real_shapes/` (extracted via `scripts/semantic/extract_real_shapes.py` with `<20`-char leak assertions).
- **Real-Data DQ Gate (`DQ-01..DQ-15`)**: Enforced via `scripts/semantic/data_quality_report.py`, `POST/GET /api/semantic/exports/{export_id}/dq-report`, and `ExportDqReportPanel.tsx`; baseline measurements recorded in [`data-quality-baseline.md`](data-quality-baseline.md).
