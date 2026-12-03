# Semantic Feature Extraction — Performance & Readiness Baseline

> Measured on `2026-12-01` (`SF-215` Phase 2 Gate) against the local hardware profile `gpu6` (`NVIDIA GeForce GTX 1660 Ti`, `6144 MB` VRAM) and real local MongoDB/MinIO manga pages (`scripts/semantic/smoke_phase2.py --pages-per-manga 3`).

---

## 1. Stage Readiness Summary (End of Phase 2)

| Readiness Status | Count (of 41) | Notes |
|---|---:|---|
| `ready` | 15 | Tier-1/3/4 curation, `bun.normalize`, `bun.order`, `bun.layers`, `bun.links`, `bun.assemble`, `vis.tone_motion`, `txt.bubble_type`, `cin.action_lines`, `cin.pacing`, `cur.t2_ocr_lexicon` |
| `degraded` | 4 | `cur.t2_layout`, `bun.layout` (heuristic V3 fallback without `manga109_yolo`), `txt.ocr` & `txt.sfx` (RapidOCR active; `manga_ocr_base` pending Phase 3), `cin.shot_angle` (heuristic without `dinov2_vitl14_reg`) |
| `not_implemented` | 22 | Phase 3–6 GPU encoders, VLM, QA consistency, and sequence stages |

---

## 2. Real-Library Multi-Stage CPU Smoke & Idempotent Reuse

- **Scope**: 2 real mangas, 6 `ELIGIBLE` high-resolution pages, 16 planned DAG stages (`96` stage-page units).
- **Run #1 (`sfjob-c3e7757bab7a`)**: `96 / 96` units succeeded (`0` failed, `0` DLQ) in `107.285 s`.
- **Run #2 (`sfjob-5841a28ac9e1`)**: `96 / 96` units reused (`units_to_compute = 0`, `reuse_ratio = 1.0000`) in **`0.045 s`**.
- **Hermetic 205-Page Soak (`test_phase2_soak.py`)**: `205` `ELIGIBLE` pages (`5` `EXCLUDED_JUNK_CREDIT` skipped) completed with `0` failures, `100%` reuse on second run, and `205` valid `sf-page-record/1` JSONL lines exported.

---

## 3. Measured Stage Latencies (`ms / page` on Real High-Res Pages)

| Stage | Runs | Failure Rate | `p50_ms` | `p95_ms` |
|---|---:|---:|---:|---:|
| `cur.t1_stats` | 6 | `0.0%` | `166.39` | `447.05` |
| `cur.t2_layout` | 6 | `0.0%` | `151.06` | `186.96` |
| `cur.t4_spread` | 6 | `0.0%` | `30.48` | `50.07` |
| `bun.normalize` | 6 | `0.0%` | `65.87` | `122.19` |
| `bun.layout` (reusing `cur.t2_layout`) | 6 | `0.0%` | `0.76` | `1.61` |
| `bun.order` | 6 | `0.0%` | `8.67` | `11.06` |
| `bun.layers` (4 lossless layers + FFT) | 6 | `0.0%` | `2646.19` | `5515.37` |
| `txt.ocr` (full-page RapidOCR CPU) | 6 | `0.0%` | `10337.15` | `13483.77` |
| `bun.links` | 6 | `0.0%` | `0.66` | `1.81` |
| `bun.assemble` | 6 | `0.0%` | `7.31` | `9.35` |
| `vis.tone_motion` (all panels / page) | 6 | `0.0%` | `208.19` | `500.45` |
| `txt.bubble_type` | 6 | `0.0%` | `156.35` | `272.13` |
| `txt.sfx` | 6 | `0.0%` | `29.43` | `57.20` |
| `cin.action_lines` | 6 | `0.0%` | `169.50` | `354.56` |
| `cin.pacing` | 6 | `0.0%` | `0.12` | `0.30` |
| `cin.shot_angle` | 6 | `0.0%` | `54.07` | `86.92` |

---

## 4. Phase 3 Readiness, Real ONNX Smoke & Search Baseline (`SF-308`)

- **Real Local Verified Checkpoints**: `wd_swinv2_v3` (`rev=627aef956386`, `num_tags=10861`, ONNXRuntime), `dwpose_onnx` (`rev=1a7144101628`, 133 COCO-Wholebody keypoints, ONNXRuntime).
- **Readiness Report**: Generated in [`readiness-report.md`](readiness-report.md) covering all 41 stages honestly (`ctx.tags` & `chr.pose` -> `ready/model`; `chr.emotion_manpu` -> `degraded/tag_mapped`; `vis.siglip2`, `vis.dino`, `txt.embed`, `cur.t2_zeroshot`, `chr.gaze` -> `unavailable` until optional weights are installed).
- **Real-Library Phase 3 Smoke (`scripts/semantic/smoke_phase3.py`)**:
  - Scope: `2` real mangas, `4` eligible high-res pages, `15` DAG stages (`60` stage-page units including real `ctx.tags`, `chr.pose`, `chr.emotion_manpu`, `txt.affect`, `vis.tone_motion`).
  - **Run #1 (`sfjob-bb99a494eaa4`)**: `completed` in `153.647 s` (`ctx.tags` CPU ONNX EP latency on 1st cold vs warm high-res panels: `[418.46, 936.26, 15912.97, 36015.86] ms/page`).
  - **Run #2 (`sfjob-70b136076ebf`)**: `60 / 60` units reused (`units_to_compute = 0`) in **`0.0461 s`**.
  - **Search Verified**: `vector_similar` (`sf_vec__vis_tone_motion__v1`) returned `3` hits; `tags(["monochrome"])` returned `2` hits.

---

## 5. Phase 7 Release Soak (`>= 1,000` Real Pages) & Multi-Manga Vertical Slice (`SF-701`)

> Measured on `2026-12-03` via `uv run --project backend python scripts/semantic/soak_release.py --pages 1020` (isolated `InMemoryAsyncDB` + read-only MinIO proxy + temporary `LanceVectorStore`, asserting `prod_db_untouched = true`).

- **Part A (`>= 1,000`-Page Real-Library Soak)**:
  - **Sample**: `1,020` real MinIO pages across `4` mangas (`t1_integrity_ok = 1020 / 1020`).
  - **Throughput & Memory**: Completed in `76.359 s` (`13.36 pages/s`, 4 CPU threads) with peak working-set RSS **`274.75 MB`** (`rss_start = 105.57 MB`, `rss_end = 274.75 MB`, well under `< 1.5 GB`).
- **Part B (Multi-Manga Vertical Slice & 100% Idempotent Reuse)**:
  - **Selection & DAG**: `6` real `ELIGIBLE` pages across multiple mangas spanning `9` requested stages (`17` planned DAG stages, `102` total stage-page units).
  - **Run #1**: `completed` (`102 / 102` done, `0` failed, `0` skipped) in `114.875 s`.
  - **Run #2 (Reuse Check)**: `completed` (**`102 / 102` reused**, `units_to_compute = 0`, reuse ratio `1.0000`) in **`0.078 s`**.
  - **Export & Reopen**: Both `records.jsonl` (`6` records) and Snappy `records.parquet` (`6` records) exported cleanly; `assemble_page_record` reopened valid `sf-page-record/1`; production `mangas`/`chapters`/`pages/*` completely untouched.
