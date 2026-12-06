# Semantic Feature Extraction — Operational Runbook

> **Status**: Release Candidate (`SF-700`, Phases 0–7 verified locally). Covers model setup, workers, stuck jobs/DLQ recovery, GC/reconcile/backfill, and backup/restore (`11 §12` item 8).

---

## 1. Prerequisites & Installing Models

- Ensure MongoDB (`27017`), Redis (`6379`), and MinIO (`9000`) are running (`docker compose -f backend/docker-compose.yml up -d redis minio`).
- Semantic Lab is **disabled by default** (`SEMANTIC_ENABLED=false`). To enable locally in `backend/.env`:
  ```env
  SEMANTIC_ENABLED=true
  SEMANTIC_PROFILE=auto
  SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false
  SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD=false
  ```
- Inspect & install permissive (Apache-2.0 / MIT) local checkpoints pinned to 40-char commit revisions (`manifest.json` written to `SEMANTIC_MODELS_DIR`):
  ```bash
  uv run --project backend python scripts/semantic/install_models.py --list
  uv run --project backend python scripts/semantic/install_models.py --models wd_swinv2_v3,dwpose_onnx
  ```
- Non-commercial models (`depth_anything_v2_base`, `depth_anything_v2_large`, `magi_v2`) remain blocked by default unless both `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=true` and `--i-understand-license` are explicitly supplied. `emonet` is permanently excluded.
- **Handler Coverage Note (`AF-08`)**: Isolated ONNX `yolo_layout` (`manga109_yolo` -> `faces`/`bodies`/`frames`/`text`) and offline `manga_ocr` (`manga_ocr_base` -> JA vertical + SFX beam `n_best`) handlers are wired cleanly (falling back honestly when checkpoints are not installed). `chr.gaze` (`gazelle`) intentionally reports `NOT_IMPLEMENTED:gazelle_handler` until an ONNX/HF handler is added.

## 2. Starting the Semantic ARQ Worker

```bash
uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
```

- **GPU Mutual Exclusion & Distributed Lock (`semantic:gpu_lock`)**: All GPU subprocess stages (`min_profile >= gpu6`) automatically acquire `semantic:gpu_lock` before spawning the runtime subprocess, renew it every `lease_seconds_gpu / 3`, and release it in `finally`. Configure concurrency (`SEMANTIC_GPU_CONCURRENCY=1`), acquire wait timeout (`SEMANTIC_GPU_LOCK_TIMEOUT_S=30`), and translation priority (`SEMANTIC_RESPECT_TRANSLATION_GPU=true` delays/returns `GPU_BUSY` while any `translation_jobs` document is `running`). CPU stages do not acquire the GPU lock.
- Verify runtime readiness & honest stage statuses (`ready | degraded | unavailable`):
  ```bash
  uv run --project backend python scripts/semantic/report_readiness.py
  ```

## 3. Handling Stuck Jobs, Cancel & DLQ Recovery

- **Cancel a running/queued job** cooperatively (sets cancel token checked between chunks & subprocess units):
  - API: `POST /api/semantic/jobs/{job_id}/cancel`
  - UI: Semantic Lab -> Tab 4 (`Runs`) -> `Hủy job`
- **Lease Expiration & Orphaned Chunks**: Chunks hold CAS leases (`lease_seconds_cpu=90`, `lease_seconds_gpu=180`). If a worker crashes mid-batch, re-running queued/resumed jobs reclaims expired leases idempotently without duplicating `sf_features` rows (content-addressed via `idempotency_key`).
- **DLQ & Failed Units**: Inspect failed page units and error codes (`MODEL_NOT_INSTALLED`, `NC_MODEL_POLICY_BLOCKED`, `VLM_PRIVACY_OPT_IN_REQUIRED`) via `GET /api/semantic/jobs/{job_id}` and DLQ endpoints; resolve missing weights or opt-in policy, then create a resume/re-run job (completed units reuse at 100%).
- **PSI Publish Lock & HITL Review**: When population drift triggers `PSI >= 0.25`, `vlm.page` promotions pause until calibration refit (`POST /api/semantic/qa/calibration/fit`) or explicit audited operator override via `"Xuất bản dù sao"` (`POST /api/semantic/qa/publish-hold`). Pending claims and held items reside in `sf_hitl_items` (`/semantic-lab?tab=review`).
- **Orphan `held` / Queue Overflow Audit**: Every `held` feature (unless `queue_overflow=True` due to `SEMANTIC_HITL_MAX_OPEN` cap) automatically creates an idempotent `sf_hitl_items` document keyed by `hold_feature_id`. Check queue overflow via `GET /api/semantic/qa/hitl` (`queue_overflow_count`) or verify zero orphan holds in Mongo (`sf_features` with `publish_state="held"` and `queue_overflow != true` missing from `sf_hitl_items`). Use `POST /api/semantic/qa/hitl/{item_id}/undo` (or shortcut `U` in Tab 6) to revert mistaken gold overrides back to `open` and restore `sf_feature_heads`.
- **Operational Alert Matrix (`/metrics/stages` & Tab 4 Runs UI)**:
  - `psi_drift` (`max_psi >= 0.15` warning / `>= 0.25` critical): Inspect `/semantic-lab?tab=review` drift panel; refit calibration tables after collecting labels or issue audited `"Xuất bản dù sao"` override only after spot-checking recent outputs.
  - `hitl_queue_full` (`open >= 0.85 * max_open` warning / overflow critical): Clear pending `open` items in `/semantic-lab?tab=review` using `A/E/R/J/K` shortcuts before queuing large VLM runs.
  - `gpu_busy` (info): `semantic:gpu_lock` is held or an active translation job owns the GPU; semantic GPU stages wait cleanly up to `SEMANTIC_GPU_LOCK_TIMEOUT_S`.
  - **Warm Worker Pool (`sf-runtime/2`, `UP-06`)**: Managed automatically (`SEMANTIC_RUNTIME_KEEP_WARM=true`, `max_sessions=1`, `SEMANTIC_RUNTIME_IDLE_TTL_S=120`) to eliminate repeat model loads without stacking VRAM; idle or stale workers terminate cleanly on fence failure, OOM, stage switch, or TTL expiry.

## 4. GC, Reconcile & Backfill Operations

- **Garbage Collection (Expired Exports & Staged Objects)**:
  - `POST /api/semantic/admin/gc` (`dry_run=true` supported) removes expired `sf_exports` packages past `SEMANTIC_EXPORT_TTL_DAYS` (14d default) and unreferenced staged intermediates without touching `pages/*`.
- **MongoDB ↔ LanceDB Vector Reconciliation**:
  ```bash
  uv run --project backend python scripts/semantic/reconcile_vectors.py --dry-run
  ```
  Or via API `POST /api/semantic/admin/reconcile` to detect or prune orphaned `sf_vec__*` rows whose page/feature head was deleted.
- **Stage Backfill / Re-index**:
  - Use `POST /api/semantic/admin/backfill` with target `stage_keys` to mark outdated feature heads stale and enqueue incremental recomputation.
- **Scale Optimization & Exports**:
  - Export page records cleanly in `jsonl`, `jsonl+npy`, or Snappy `parquet` (`records.parquet` + `manifest.json` SHA-256) via `POST /api/semantic/exports` or Tab 7 (`Exports`).
  - Optional linear heads trainer (`scripts/semantic/train_linear_heads.py`) enforces `>= 300` human labels (`INSUFFICIENT_HUMAN_LABELS` below 300).

## 5. Diagnostics, Index Verification & Real-Library Soak

- Hardware / service probe: `uv run --project backend python scripts/semantic/probe_env.py`
- Verify mandatory MongoDB indexes: `uv run --project backend python .antigravity/skills/verify_indexes.py`
- Non-destructive Phase 2 multi-stage reuse check: `uv run --project backend python scripts/semantic/smoke_phase2.py --pages-per-manga 3`
- Non-destructive `>= 1,000`-page release soak: `uv run --project backend python scripts/semantic/soak_release.py`
- Failure-injection test matrix (all 10 scenarios): [Semantic Failure-Injection Matrix](failure-injection-matrix.md)

## 6. Backup & Recovery (`sf_labels`, `sf_page_sets`, Overrides)

- Always include user-created semantic collections (`sf_labels`, `sf_page_sets`, `sf_page_set_items`, `sf_page_curation` manual overrides, `sf_calibration_tables`, `sf_hitl_items`) in metadata backups:
  ```bash
  uv run --project backend python scripts/backup_metadata.py backup D:/backups/manga-meta
  uv run --project backend python scripts/backup_metadata.py verify D:/backups/manga-meta
  ```
- **Restoring Human Work**: Restore `sf_labels`, `sf_page_sets`, and `sf_page_curation` (`override` fields) first via `mongorestore` before re-running automated curation/extraction so operator decisions remain intact.

## 7. Release Tag & Commit History References (`AF-15`)

- **Semantic Implementation Range**: Commits `dedc05c..126a133` on `main` (prior structural phases `0..7` followed by audit remediation `AF-01..AF-17`).
- **Release Phase Tags**: `sf-baseline` (`dedc05c`), `sf-phase-0-verified` through `sf-phase-5-verified`, and `sf-phase-7-release-candidate` (`126a133`), synchronized with `origin` (`git ls-remote --tags origin "sf-*"`).
