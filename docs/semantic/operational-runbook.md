# Semantic Feature Extraction — Operational Runbook

> **Status**: Release Candidate (`SF-700`, Phases 0–7 + GUI Control Plane verified locally). Covers zero-CLI GUI setup & operations, model setup, workers, stuck jobs/DLQ recovery, GC/reconcile/backfill, and backup/restore (`11 §12` item 8).

---

## 0. GUI-First Quick Start (Zero CLI Required)

End users can launch, enable, configure, operate, and maintain **Phòng đặc trưng** (`/semantic-lab`) strictly through the browser GUI:

1. **One-Click Local Stack Launcher**:
   - Start Docker infrastructure (Redis/MinIO), Backend FastAPI (`http://127.0.0.1:8000`), and Frontend (`http://localhost:5173`) together:
     - `pnpm run app:start` (runs `scripts/start_app.ps1`; pass `-AutoStartWorker` to also start `arq:semantic`)
     - Stop managed local processes: `pnpm run app:stop` (`scripts/stop_app.ps1`)
2. **One-Click Activation**:
   - Toggle **Phòng đặc trưng ngữ nghĩa (Semantic Lab)** inside the header **Global Settings** modal, OR click **"Bật Phòng đặc trưng ngay"** on `/semantic-lab` when disabled (`503 SEMANTIC_DISABLED` stays enforced until enabled).
   - Both persist to MongoDB (`settings._id = "semantic_config"`), apply live across routers/workers, and optionally sync to `backend/.env` without manual file edits.
3. **Tab 8 — `8. Cài đặt & Vận hành` (`/semantic-lab?tab=settings`)**:
   - **`Cài đặt hệ thống` (`?sub=config`)**: Full GUI editor for all `SEMANTIC_*` runtime, directory, privacy (`vlm_backend`, `vlm_allow_external_upload`, `allow_noncommercial_models`), quota, lease, custom config path, and masked API key fields (`GEMINI_API_KEY`, `SEMANTIC_VLM_OPENAI_API_KEY` — keys are write-only, never echoed in plaintext in API responses or `audit_logs`), plus safe-default reset.
   - **`Worker & Model AI` (`?sub=runtime`)**: Live MongoDB/Redis/MinIO/CUDA health badges, `arq:semantic` Start/Stop/Restart controls + log tail, and the full 14-model catalog with dry-run VRAM/license planner, SHA-256 install/verify, NC license modal confirmation, and uninstall.
   - **`Chính sách QA` (`?sub=qa`)**: Typed editor for `QaPolicyConfig` (`config_hash` badge, Save to `semantic_qa_policy.local.yaml`, and Reset to repo defaults).
   - **`Bảo trì & Chẩn đoán` (`?sub=ops`)**: GC dry-run/live, MongoDB <-> LanceDB vector reconcile, single-stage Backfill -> 1-click fill into Tab 3, BSON backup & restore drill (enforced outside repo root), plus allowlisted async diagnostics (`probe_env`, `check_consistency`, `report_readiness`, `bench_warm_session`, `pilot_vlm`) and ops task history.
4. **Tab 6 — `6. Duyệt chất lượng` (`/semantic-lab?tab=review`)**:
   - Three isolated sub-tabs (`Duyệt HITL`, `Gán nhãn Tinh tuyển`, `Bộ vàng (Golden Set)`) eliminating `K` key shortcut conflicts; **`QaOverview`** exposes 1-click **`Khớp hiệu chuẩn`** and **`Kiểm Drift`**. **`Bộ vàng`** provides stratified dry-run/build split preview, page-by-page L1/L2/L3 visual annotation, `eval_canary`/`eval_release` checks, and `train_linear_heads` (`n / 300` progress bar & gate).
5. **In-App Toggleable Contextual Help & Guided Tour** (`/semantic-lab`):
   - Header controls **`Gợi ý`** (`HelpPin` arrow popovers + 1–8 mini workflow banner) and **`Tour hướng dẫn`** (14-step interactive arrow tour with free Back/Next/Jump/Esc, non-blocking spotlight, `localStorage` persistence, scrollable `<ScrollArea>` step body, and Global Settings toggle) — disabled by default so regular users are never interrupted.
6. **End-to-End Auto-Pipeline (`Chạy tự động toàn pipeline`)**:
   - Searchable `MangaSearchPicker` (search or paste MongoDB ID across full library) and 1-click entry shortcut from `MangaDetailPage` (`/manga/:id`). `AutoPipelineDialog` launches a 4-phase background ARQ orchestration run (`Curation -> Page Selection -> Feature Extraction -> Export`, tracked in `sf_pipeline_runs`, 21 `sf_*` collections total) with selectable presets/custom stage search, live per-phase logs & stepper in `PipelineRunsPanel` (Tab 4 `Runs`), cancel support, and optional `REVIEW` curation pause/resume gate.
7. **Ergonomic Workspace Controls & Selection UX**:
   - Collapsible desktop navigation sidebar (`localStorage` key `manga_sidebar_collapsed`), collapsible left/right panels in Tab 2 (`Select`) with responsive bottom-docked `SelectionBasket` below `xl`, dynamic column density (`To`/`Vừa`/`Gọn`), status filter pills (`Tất cả`, `Hợp lệ`, `Cần duyệt`, `Chờ quét`, `Đã loại`, `Đã chọn`), contextual quick-scan banner when pages are `PENDING`, and keyboard-navigable Zoom dialogs (`CurationList` & `PageGrid` Left/Right arrows).

*(The CLI commands in Sections 1–6 remain available as optional fallbacks for headless automation and CI.)*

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

- Always include user-created and orchestration semantic collections (`sf_labels`, `sf_page_sets`, `sf_page_set_items`, `sf_page_curation` manual overrides, `sf_calibration_tables`, `sf_hitl_items`, `sf_pipeline_runs`) in metadata backups:
  ```bash
  uv run --project backend python scripts/backup_metadata.py backup D:/backups/manga-meta
  uv run --project backend python scripts/backup_metadata.py verify D:/backups/manga-meta
  ```
- **Restoring Human Work**: Restore `sf_labels`, `sf_page_sets`, and `sf_page_curation` (`override` fields) first via `mongorestore` before re-running automated curation/extraction so operator decisions remain intact.

## 7. Release Tag & Commit History References (`AF-15`)

- **Semantic Implementation Range**: Commits `dedc05c..126a133` on `main` (prior structural phases `0..7` followed by audit remediation `AF-01..AF-17`).
- **Release Phase Tags**: `sf-baseline` (`dedc05c`), `sf-phase-0-verified` through `sf-phase-5-verified`, and `sf-phase-7-release-candidate` (`126a133`), synchronized with `origin` (`git ls-remote --tags origin "sf-*"`).
