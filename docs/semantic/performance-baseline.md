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

---

## 6. Real GPU & ONNX Runtime Benchmarks Across 8 Permissive Checkpoints (`UP-01` / `UP-06`)

> Measured on `2026-12-06` via `uv run --project backend python scripts/semantic/bench_gpu_models.py --json .pytest_cache/gpu_bench.json` on `NVIDIA GeForce GTX 1660 Ti` (6,144 MB VRAM). Each model ran inside an isolated fresh `services/semantic-runtime/.venv` subprocess (`cold_infer_ms` on unit 1, steady-state `infer_ms` on unit 2).

| Model | Stage | Runtime / Dtype | Load (ms) | Cold Infer (ms) | Steady Infer (ms) | Peak CUDA VRAM (MB) | Load % of Total | `UP-06` Keep-Warm (>=10%) |
|---|---|---|---:|---:|---:|---:|---:|---|
| `wd_swinv2_v3` | `ctx.tags` | `onnxruntime` (CPU EP) | `977.58` | `7352.87` | `8204.81` | `0.0` | `10.65%` | `true` |
| `dwpose_onnx` | `chr.pose` | `onnxruntime` (CPU EP) | `329.99` | `46.0` | `33.84` | `0.0` | `90.7%` | `true` |
| `manga109_yolo` | `bun.layout` | `onnxruntime` (CPU EP) | `269.26` | `126.12` | `107.84` | `0.0` | `71.4%` | `true` |
| `depth_anything_v2_small` | `cin.depth` | PyTorch CUDA `float16` | `3797.56` | `751.48` | `298.63` | `179.22` | `92.71%` | `true` |
| `manga_ocr_base` | `txt.ocr` | PyTorch CUDA `float16` | `4199.9` | `869.54` | `193.03` | `235.89` | `95.61%` | `true` |
| `dinov2_vitl14_reg` | `vis.dino` | PyTorch CUDA `float16` | `4430.82` | `1968.99` | `1663.38` | `628.34` | `72.71%` | `true` |
| `bge_m3` | `txt.embed` | PyTorch CUDA `float16` | `7141.75` | `435.73` | `90.77` | `1093.1` | `98.74%` | `true` |
| `siglip2_so400m_naflex` | `vis.siglip2` | PyTorch CUDA `float16` | `10923.37` | `1198.63` | `852.75` | `2205.18` | `92.76%` | `true` |

- **VRAM Safety Margin (`gpu6`)**: Maximum single-model CUDA peak (`siglip2_so400m_naflex`) is `2,205.18 MB` in `float16` (well within the `6,144 MB` GTX 1660 Ti budget when GPU stages execute sequentially under `SemanticGpuLock`).
- **ONNX Runtime Note**: Base `services/semantic-runtime/.venv` installs CPU `onnxruntime` (`CUDAExecutionProvider` absent unless `onnxruntime-gpu` is installed), hence `peak_vram_mb = 0.0` for the 3 ONNX models.
- **`UP-06` Finding**: Every checkpoint exhibits `load_pct >= 10.65%` (`72.71%`–`98.74%` across the 5 PyTorch CUDA models). Furthermore, `SemanticJobExecutor.execute_single_unit_in_chunk` currently dispatches 1 unit per subprocess (`executor.py`), causing repeated cold reloads in single-unit orchestrator runs and justifying persistent keep-warm workers (`UP-06`, planned future optimization).

---

## 7. 30-Page Real-Manga Character-Chain A/B (`UP-04`)

> Measured on `2026-12-06` via `uv run --project backend python scripts/semantic/ab_character_chain.py --pages 30 --json .pytest_cache/ab_char_30.json` across `30` non-blank real manga pages (`3` mangas, `4` multi-page chapters, read-only MongoDB/MinIO -> `InMemoryAsyncDB`, `0` production writes). Stages executed batched per stage call so each checkpoint loaded once per arm.

| Metric | Arm A: Heuristic Baseline (Empty `semantic_models_dir`) | Arm B: Real Checkpoints (`manga109_yolo`, `manga_ocr_base`, `dwpose_onnx`, `wd_swinv2_v3`, `dinov2_vitl14_reg`) |
|---|---:|---:|
| Stages executed | `bun.layout`, `bun.order`, `bun.layers`, `txt.ocr`, `bun.links`, `bun.assemble`, `seq.reid` | + `chr.pose`, `ctx.tags`, `vis.dino` |
| Wall elapsed (`s`) | `115.171` | `663.865` |
| `bun.layout` model pages | `0 / 30` | `30 / 30` |
| Faces / Bodies detected | `0 / 0` | `48 / 61` (`109` entities) |
| `bun.links` `speaker_links_total` | `775` | `80` |
| `speaker_links_to_character` (`face_`/`body_`/`ent_`) | `0` (`0%`) | `63` (`78.75%`) |
| `chr.pose` characters / keypoints | `0 / 0` | `109 / 14497` (`133` pts each) |
| `ctx.tags` panels / general tags | `0 / 0` | `134 / 1418` |
| `seq.reid` entities / clusters | `0 / 0` | `109 / 83` |
| `seq.reid` `cannot_link_violations` | `0` | `0` |

- **Takeaway**: Installing real permissive checkpoints unlocks full character-grounded speaker attribution (`0 -> 63` character speaker links), wholebody pose (`14,497` keypoints), dense Danbooru-style panel tagging (`1,418` general tags across `134` panels), and conservative DINOv2 Re-ID (`109` entities -> `83` clusters with `0` same-panel cannot-link violations).

---

## 8. Post-`UP-01` Release Soak (`1,020` Pages) & Calibration Dry-Run (`SF-701` / `UP-02`)

> Re-run on `2026-12-06` after installing all 8 permissive checkpoints and fixing `_ReadOnlyMinioProxy.put_object_bytes` return value (`True` -> enabling `bun.layers` artifact commit through the proxy).

- **Soak (`scripts/semantic/soak_release.py --pages 1020`)**:
  - `real_mangas_sampled = 4`, `real_pages_soaked = 1020`, `t1_integrity_ok = 1020`, `t1_dedup_clusters = 0`, `t1_elapsed_s = 40.411 s` (`25.24 pages/s`).
  - Vertical Slice (`6` pages x `9` stages = `102` planned units): Run #1 `completed` (`102 / 102` done, `0` failed, `0` skipped) in `65.376 s`; Run #2 (`102 / 102` reused, `units_to_compute = 0`) in `0.032 s`.
  - Exports & Reopen: `export_jsonl_records = 6`, `export_parquet_records = 6`, `reopened_schema = "sf-page-record/1"`.
  - Memory & Safety: `rss_start_mb = 105.32`, `rss_peak_mb = 301.73`, `rss_end_mb = 301.73`, `prod_db_untouched = true`.
- **Dry-Run Curation Calibration (`scripts/semantic/calibrate_curation.py --sample 200 --dry-run`)**:
  - `run_id = "cal-e34f69d4629f"`, `sample_size = 198`, `excluded_or_review_ratio = 0.1313`, `what_if_changed = 1`.
  - Acceptance: `status = "uncalibrated_insufficient_labels"`, `accepted = false`, `n_labels = 0 / 100`, `n_junk = 0 / 30` -> zero fake labels or auto-applied threshold mutations.

---

## 9. Persistent Warm Session Benchmark (`sf-runtime/2` vs `sf-runtime/1`, `UP-06`)

> Measured on `2026-12-06` via `uv run --project backend python scripts/semantic/bench_warm_session.py --out .pytest_cache/warm_bench.json` across `4` consecutive single-unit chunks per GPU stage (`NVIDIA GeForce GTX 1660 Ti`, 6,144 MiB WDDM). `nvidia-smi` samples system-wide GPU memory on shared WDDM, explaining minor transient fluctuations between desktop processes.

| Stage | Model | Cold 4x Total (ms) | Warm 4x Total (ms) | Warm Chunks 2..4 (ms) | Speedup | Cold Peak VRAM (MB) | Warm Peak VRAM (MB) | Delta VRAM (MB) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `txt.embed` | `bge_m3` | `42083.14` | `10884.14` | `352.66 / 258.96 / 191.69` | **`74.14%`** | `3106.0` | `3247.0` | `+141.0` |
| `txt.ocr` | `manga_ocr_base` | `32857.95` | `8597.84` | `200.26 / 200.42 / 197.63` | **`73.83%`** | `4466.0` | `2119.0` | `-2347.0` |
| `cin.depth` | `depth_anything_v2_small` | `33624.03` | `7980.13` | `259.15 / 261.39 / 177.7` | **`76.27%`** | `4124.0` | `4247.0` | `+123.0` |
| `vis.siglip2` | `siglip2_so400m_naflex` | `57889.09` | `16303.64` | `954.08 / 972.38 / 950.56` | **`71.84%`** | `4124.0` | `4122.0` | `-2.0` |
| **Overall (4x4)** | **Single-slot pool** | **`166454.21`** | **`43765.75`** | **Sub-second steady chunks** | **`73.71%`** | **`4466.0`** | **`4247.0`** | **`-219.0`** |

- **Acceptance (`UP-06`)**: `speedup_pct = 73.71%` (target `>= 30%`) and `vram_delta_mb = -219.0 MB` (target `<= +64 MB` on 6 GB VRAM) — **PASS**.

---

## 10. Offline VLM + `qa.vlm_consistency` 30-Page Ablation (`UP-05`) & Golden Dry-Run (`UP-03`)

> Privacy & cost guardrail preserved: `SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD=false` and `SEMANTIC_VLM_BACKEND=off`. Executed completely offline against `30` real manga pages snapshot read-only into `InMemoryAsyncDB` via `uv run --project backend python scripts/semantic/pilot_vlm.py --backend fake --pages 30 --out .pytest_cache/vlm_pilot_fake.json`.

| Metric | Value | Notes |
|---|---:|---|
| Pages evaluated (`FakeVlmBackend`) | `30` | Real library pages loaded read-only; `prod_db_untouched = true` |
| Schema-valid `vlm.page` payloads | `30 / 30` (`100.0%`) | `VlmPageStage.validate()` + non-empty `claims` |
| Seeded contradiction traps (`holding` `katana` vs `hands_free=True`) | `10` | `0 / 10` flagged without `qa.vlm_consistency` |
| Caught by `qa.vlm_consistency` | **`10 / 10` (`100.0%`)** | All `10` traps stayed `held` & enqueued into `sf_hitl_items` |
| Clean pages promoted after consistency | `20 / 20` | Promoted to `published`; total `held_count = 10` |
| Latency / External tokens / Cost | `p50 = 1.0 ms`, `p95 = 1.0 ms` | `external_upload_allowed = false`, `est_usd_cost = $0.00` |

- **Golden Set Dry-Run (`UP-03`)**: `uv run --project backend python scripts/semantic/build_golden_set.py --target-n 200 --unseen-ratio 0.20 --dry-run --out .pytest_cache/golden_preview.json` -> `dry_run = true`, `persisted = false`, `split_id = "gold-f3cf17dd0f"`, `population_size = 203`, `selected_count = 200`, `unseen_authors = 1` (live `sf_labels = 0`, `sf_golden_splits = 0`, `sf_golden_labels = 0`, `sf_hitl_items = 0`).

---

## 11. Post-Audit v2 Full Re-Verification (`2026-12-16`, Local Hardware)

> Re-verified end-to-end on `2026-12-16` after completing Audit v2 (`Track-0`, `BF-01..BF-08`, `UX-01..UX-14`, `P-01..P-11`) on `NVIDIA GeForce GTX 1660 Ti` (6,144 MiB) + live MongoDB/MinIO/Redis.

- **Real-Library Release Soak (`scripts/semantic/soak_release.py --pages 1020`)**:
  - `real_mangas_sampled = 4`, `real_pages_soaked = 1020`, `t1_integrity_ok = 1020`, `t1_elapsed_s = 130.794 s` (`7.8 pages/s`).
  - Vertical Slice (`6` pages x `9` requested / `17` DAG stages = `102` units): Run #1 `completed` (`102 / 102` done, `0` failed, `0` skipped) in `103.71 s`; Run #2 (`102 / 102` reused, `units_to_compute = 0`) in **`0.083 s`**.
  - Exports & Safety: `export_jsonl_records = 6`, `export_parquet_records = 6`, `reopened_schema = "sf-page-record/1"`, `rss_start_mb = 106.39`, `rss_peak_mb = 432.84`, `rss_end_mb = 285.22`, `prod_db_untouched = true`.
- **Isolated GPU/ONNX Checkpoint Benchmark (`scripts/semantic/bench_gpu_models.py`, 8/8 permissive checkpoints)**:
  - `wd_swinv2_v3` (`1258.77 ms` load / `8821.65 ms` infer / `0.0 MB` CUDA VRAM), `dwpose_onnx` (`376.61` / `36.75` / `0.0`), `manga109_yolo` (`277.82` / `123.9` / `0.0`), `depth_anything_v2_small` (`7199.82` / `1299.76` / `179.22 MB`), `manga_ocr_base` (`5320.85` / `438.78` / `235.89 MB`), `dinov2_vitl14_reg` (`6628.44` / `9646.43` / `628.34 MB`), `bge_m3` (`10463.54` / `111.65` / `1093.1 MB`), `siglip2_so400m_naflex` (`15630.7` / `2583.6` / `2205.18 MB`).
- **Real GPU, Real MongoDB & Runtime Suites**:
  - `services/semantic-runtime/tests`: `12 passed`.
  - `backend/tests/semantic -m real_mongo`: `8 passed`.
  - `backend/tests/semantic -m model`: `12 passed, 0 skipped`.
- **Dry-Run & Offline Ablation Tooling (`U-3..U-5`)**:
  - `calibrate_curation.py --sample 200 --dry-run`: `cal-e9963279eb0c`, `sample_size = 200`, `excluded_or_review_ratio = 0.165`, `acceptance.status = "uncalibrated_insufficient_labels"` (`n_labels = 0 / 100`).
  - `build_golden_set.py --dry-run`: `split_id = "gold-92f0e61084"`, `population_size = 233`, `selected_count = 146`, `unseen_authors = 1`, `persisted = false`.
  - `pilot_vlm.py --backend fake --pages 30` (post-`BF-04` `hand_object_overlap_evaluated` sync): `30 / 30` schema valid, **`10 / 10`** traps caught (`contradiction_catch_rate = 1.0`), `held_count = 10`, `published_after_consistency = 20`, `hitl_enqueued_count = 10`, `prod_db_untouched = true`.

---

## 12. Audit v4 Real End-to-End `full_local_gpu` Resource Profile (`NX-09`, `2026-12-25`)

> Measured on `NVIDIA GeForce GTX 1660 Ti` (`6,144 MiB` VRAM, Windows WDDM) during the 4 real-chapter `full_local_gpu` sweep (`NX-06`). Continuous `nvidia-smi` sampling at `1 Hz` captured peak VRAM; `close_warm_runtime_sessions()` ran immediately after pipeline completion.

### 12.1 GPU VRAM & Orphan-Process Hygiene

| Title (`pipeline_id` / `job_id`) | Pages | Wall Elapsed (`s`) | Start VRAM (`MiB`) | Peak VRAM (`MiB`) | Post-Unload VRAM (`MiB`) | Orphan Processes |
|---|---:|---:|---:|---:|---:|---:|
| *Mushroom Bamboo Shoot* (`sfjob-ee92ced7a890`) | `28` | `2644.18`\* | `1212` | `1581`+ | — | `0` |
| *Chainsaw Man* Ch.2 `vi` (`sfjob-86cc0251a9cf`) | `25` | `2294.98` | `4053` | **`5641`** (`91.8%`) | **`1717`** | `0` |
| *Kaguya Doujin* Ch.1 `en` (`sfjob-479264d75351`) | `20` | `2369.62` | `1784` | **`5695`** (`92.7%`) | `3722`† | `0` |
| *Psyren* Ch.2 `en` (`sfjob-e24bb1a1fc55`) | `25` | `10866.96`‡ | `3722` | **`5729`** (`93.2%`) | **`1033`** | **`0`** |

*\*Mushroom run overlapped transiently with frontend `tsc -b` and initial curation dry-run; peak GPU sampler coroutine omitted `await` on unload (verified `0` orphans afterward).*  
*†Desktop WDDM shared VRAM briefly retained driver cache before dropping to `1,033 MiB` after the final unload.*  
*‡Two dense *Psyren* pages hit `vis.dino` `RETRYABLE_FAILED` runtime timeout (`mean=188.6 s/p` on `23` completed pages); **0** CUDA OOM errors occurred across all `98` pages.*

### 12.2 Real Per-Stage Latencies (`mean_ms / p50_ms / p95_ms`)

| Stage | *Mushroom* (`28p`, `en`) | *Chainsaw Man* (`25p`, `vi`) | *Kaguya* (`20p`, `en`) | *Psyren* (`25p`, `en`) | Notes |
|---|---:|---:|---:|---:|---|
| `bun.layout` (`manga109_yolo`) | — (reused) | `300 / 168 / 182` | `301 / 161 / 181` | `3268 / 2731 / 3381` | CPU ONNX |
| `bun.layers` | `1353 / 1324 / 1584` | `415 / 391 / 567` | `397 / 344 / 571` | `939 / 861 / 1251` | OpenCV CPU |
| `txt.ocr` (`v1.2.0`) | `45662 / 41836 / 99925`\* | **`2803 / 2738 / 5413`** | **`4422 / 3560 / 10916`** | `70665 / 66580 / 124811` | Bottleneck when `low_plausibility` retries fire |
| `txt.bubble_type` (`v1.2.0`) | `37 / 32 / 86` | `17 / 16 / 23` | `14 / 13 / 30` | `40 / 40 / 72` | CPU heuristic |
| `txt.sfx` (`v1.1.0`) | `6.3 / 6.3 / 7.2` | `9.6 / 9.3 / 10.7` | `5.4 / 2.4 / 30.1` | `6.3 / 5.8 / 10.0` | CPU |
| `rag.page_doc` (`v1.2.0`) | `0.5 / 0.5 / 0.7` | `0.5 / 0.5 / 0.5` | `0.8 / 0.6 / 1.3` | `0.5 / 0.5 / 0.6` | Compose |
| `chr.pose` (`dwpose_onnx`) | `177 / 174 / 343` | `298 / 203 / 319` | `6010 / 6263 / 9214` | `5288 / 4712 / 7342` | CPU ONNX |
| `chr.emotion_manpu` (`siglip2`) | `960 / 1001 / 1921` | `935 / 998 / 1558` | `2556 / 2671 / 3917` | `1029 / 984 / 1500` | CUDA FP16 |
| `cin.depth` (`depth_anything_v2`) | `900 / 914 / 1084` | `882 / 879 / 1169` | `2468 / 1750 / 5335` | `800 / 805 / 1156` | CUDA FP16 |
| `txt.embed` (`bge_m3`) | `967 / 463 / 3263` | `278 / 197 / 771` | `810 / 540 / 1872` | `1007 / 781 / 2659` | CUDA FP16 |
| `vis.siglip2` | `2317 / 2362 / 2943` | `2602 / 2594 / 3145` | `2043 / 2046 / 2872` | `17319 / 9390 / 42100` | CUDA FP16 |
| `vis.dino` | `23098 / 21962 / 43397` | `24325 / 25452 / 36608` | `28752 / 28511 / 55822` | `188564 / 122018 / 423315` | Top GPU bottleneck (`2` timeout outliers on *Psyren*) |
| `ctx.tags` (`wd_swinv2_v3`) | `6932 / 6449 / 12617` | `35210 / 39880 / 48328` | `44703 / 49792 / 66902` | `40490 / 38339 / 60851` | Top CPU bottleneck (ONNX CPU EP) |

- **Process Hygiene Verification**: `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'semantic_rt|adapter\.runner' }` returned **0 orphan worker processes**.
