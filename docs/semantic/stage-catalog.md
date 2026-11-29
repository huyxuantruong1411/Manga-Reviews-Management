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
| `txt.affect` | 3 | `page` | `inline` | `cpu` | `none` | `txt.bubble_type` |
| `ctx.tags` | 3 | `panel` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `chr.pose` | 3 | `character` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `chr.gaze` | 3 | `character` | `subprocess` | `gpu6` | `verify` | `bun.assemble` |
| `chr.emotion_manpu` | 3 | `character` | `subprocess` | `gpu6` | `permissive` | `bun.assemble` |
| `rag.page_doc` | 4 | `page` | `inline` | `cpu` | `none` | `txt.embed`, `ctx.tags` |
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
