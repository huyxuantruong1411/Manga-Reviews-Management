# Semantic Feature Extraction — Operational Runbook

> **Status**: Release Candidate (`SF-700`, Phases 0–7 + GUI Control Plane verified locally). Covers zero-CLI GUI setup & operations, model setup, workers, stuck jobs/DLQ recovery, GC/reconcile/backfill, and backup/restore (`11 §12` item 8).

---

## 0. GUI-First Quick Start (Zero CLI Required)

End users can launch, enable, configure, operate, and maintain **Phòng đặc trưng** (`/semantic-lab`) strictly through the browser GUI:

1. **One-Click Local Stack Launcher**:
   - Start Docker infrastructure (Redis/MinIO), Backend FastAPI (`http://127.0.0.1:8000`), and Frontend (`http://localhost:5173`) together:
     - Windows PowerShell: `pnpm run app:start` (`scripts/start_app.ps1`; pass `-AutoStartWorker` for `arq:semantic`, uses `--timeout-graceful-shutdown 5` and launches Vite directly via `node` on Windows) and `pnpm run app:stop` (`scripts/stop_app.ps1`).
     - Linux / macOS / WSL2 (`P-07`): `scripts/start_app.sh` (uses `--timeout-graceful-shutdown 5`, supports `--auto-start-worker`, `--backend-port`, `--frontend-port`, `--force`) and `scripts/stop_app.sh`. Note: optional `vllm` serving requires Linux or WSL2 and is not supported natively on Windows.
2. **One-Click Activation**:
   - Toggle **Phòng đặc trưng ngữ nghĩa (Semantic Lab)** inside the header **Global Settings** modal, OR click **"Bật Phòng đặc trưng ngay"** on `/semantic-lab` when disabled (`503 SEMANTIC_DISABLED` stays enforced until enabled).
   - Both persist to MongoDB (`settings._id = "semantic_config"`), apply live across routers/workers, and optionally sync to `backend/.env` without manual file edits.
3. **Tab 8 — `8. Cài đặt & Vận hành` (`/semantic-lab?tab=settings`)**:
   - **`Cài đặt hệ thống` (`?sub=config`)**: Full GUI editor for all `SEMANTIC_*` runtime, directory, privacy (`vlm_backend`, `vlm_allow_external_upload`, `allow_noncommercial_models`), quota, lease, custom config path, and masked API key fields (`GEMINI_API_KEY`, `SEMANTIC_VLM_OPENAI_API_KEY` — stored solely in `backend/.env`/environment variables per [adr-secret-storage.md](adr-secret-storage.md), never stored in plaintext inside MongoDB `settings` or BSON backups, and write-only in API responses/`audit_logs`), plus safe-default reset.
   - **`Worker & Model AI` (`?sub=runtime`)**: Live MongoDB/Redis/MinIO/CUDA health badges, `arq:semantic` Start/Stop/Restart controls + log tail, and the full 14-model catalog with dry-run VRAM/license planner, SHA-256 install/verify, NC license modal confirmation, and uninstall.
   - **`Chính sách QA` (`?sub=qa`)**: Typed editor for `QaPolicyConfig` (`config_hash` badge, Save to `semantic_qa_policy.local.yaml`, and Reset to repo defaults).
   - **`Bảo trì & Chẩn đoán` (`?sub=ops`)**: GC dry-run/live, MongoDB <-> LanceDB vector reconcile, single-stage Backfill -> 1-click fill into Tab 3, BSON backup & restore drill (enforced outside repo root), plus allowlisted async diagnostics (`probe_env`, `check_consistency`, `report_readiness`, `bench_warm_session`, `pilot_vlm`) and ops task history.
4. **Tab 6 — `6. Duyệt chất lượng` (`/semantic-lab?tab=review`)**:
   - Three isolated sub-tabs (`Duyệt HITL`, `Gán nhãn Tinh tuyển`, `Bộ vàng (Golden Set)`) eliminating `K` key shortcut conflicts; **`QaOverview`** exposes 1-click **`Khớp hiệu chuẩn`** and **`Kiểm Drift`**. **`Bộ vàng`** provides stratified dry-run/build split preview, page-by-page L1/L2/L3 visual annotation, `eval_canary`/`eval_release` checks, and `train_linear_heads` (`n / 300` progress bar & gate).
5. **In-App Toggleable Contextual Help & Guided Tour** (`/semantic-lab`):
   - Header controls **`Gợi ý`** (`HelpPin` arrow popovers + 1–8 mini workflow banner) and **`Tour hướng dẫn`** (14-step interactive arrow tour with free Back/Next/Jump/Esc, non-blocking spotlight, `localStorage` persistence, scrollable `<ScrollArea>` step body, and Global Settings toggle) — disabled by default so regular users are never interrupted.
6. **End-to-End Auto-Pipeline (`Chạy tự động toàn pipeline`)**:
   - Searchable `MangaSearchPicker` (search or paste MongoDB ID across full library) and 1-click entry shortcut from `MangaDetailPage` (`/manga/:id`). `AutoPipelineDialog` launches a 4-phase background ARQ orchestration run (`Curation -> Page Selection -> Feature Extraction -> Export`, tracked in `sf_pipeline_runs`, 22 `sf_*` collections total) with selectable presets/custom stage search, live per-phase logs & stepper in `PipelineRunsPanel` (Tab 4 `Runs`), cancel support, and optional `REVIEW` curation pause/resume gate.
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

- **Worker Concurrency (`P-01`)**: `WorkerSettings.max_jobs` resolves dynamically via `resolve_worker_max_jobs()` (`max_jobs = 1` on `gpu6`/`cpu` or `gpu_concurrency <= 1`, `2` on higher profiles; override with `SEMANTIC_WORKER_MAX_JOBS`).
- **Windows Clean Stop**: When stopping a GUI-managed worker on Windows, `SemanticWorkerManager.stop()` terminates the full process tree (`taskkill /PID <pid> /T /F`) so child `arq` workers spawned behind `uv` shims are never orphaned.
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
- **Orphan `held` / Queue Overflow & Bulk Resolution (`P-03`)**: Every `held` feature (unless `queue_overflow=True` due to `SEMANTIC_HITL_MAX_OPEN` cap) automatically creates an idempotent `sf_hitl_items` document keyed by `hold_feature_id`. `GET /api/semantic/qa/hitl` reports `queue_overflow_count` and `stale_held_count` (`> 30` days). Use `POST /api/semantic/qa/hitl/bulk-resolve` (or the reason bulk actions in Tab 6 `Duyệt HITL`) to approve/reject open items by reason and automatically drain queued overflow items into freed slots; use `POST /api/semantic/qa/hitl/{item_id}/undo` (shortcut `U`) to revert overrides.
- **API Key Rotation & Log Redaction (`P-05`)**: Updated `GEMINI_API_KEY` or `SEMANTIC_VLM_OPENAI_API_KEY` values take effect immediately on the next `create_vlm_backend()` call; `backend/core/log_redaction.py` and `redact_runtime_log()` scrub `AIza...`, `sk-...`/`sk-proj-...`, query-param `?key=`, `Bearer` headers, and `"vlm_openai_api_key"` fields while preserving valid JSON.
- **Operational Alert Matrix (`/metrics/stages` & Tab 4 Runs UI)**:
  - `psi_drift` (`max_psi >= 0.15` warning / `>= 0.25` critical): Inspect `/semantic-lab?tab=review` drift panel; refit calibration tables after collecting labels or issue audited `"Xuất bản dù sao"` override only after spot-checking recent outputs.
  - `hitl_queue_full` (`open >= 0.85 * max_open` warning / overflow critical): Clear pending `open` items in `/semantic-lab?tab=review` using `A/E/R/J/K` shortcuts or bulk-resolve before queuing large VLM runs.
  - `gpu_busy` (info): `semantic:gpu_lock` is held or an active translation job owns the GPU; semantic GPU stages wait cleanly up to `SEMANTIC_GPU_LOCK_TIMEOUT_S`.
  - **Warm Worker Pool (`sf-runtime/2`, `UP-06`, `P-09`)**: Managed automatically (`SEMANTIC_RUNTIME_KEEP_WARM=true`, `max_sessions=1`, `SEMANTIC_RUNTIME_IDLE_TTL_S=120`). `session_key` includes `(py_exe, model_group, (models_dir, allow_noncommercial_models, profile))` so GUI config changes cleanly recycle the warm worker instead of serving stale config.
  - **Stage Payload & Numerical Hardening (`seq.*`, `cin.depth`)**: Sequence stages (`seq.reid`, `seq.scene`, `seq.flashback`, `seq.mnkg`, `seq.coref`) normalize single-page `SemanticJobExecutor` payloads alongside multi-page maps via `normalize_stage_page_map()`. `cin.depth` (`depth_anything_v2_small`) automatically retries in FP32 when FP16 produces `NaN`/`Inf` overflow and sanitizes non-finite values with `np.isfinite` in depth-tier scoring.

## 4. GC, Reconcile & Backfill Operations

- **Garbage Collection (Scheduled Cron + Expired Exports & Staged Objects, `P-02`/`P-06`)**:
  - `WorkerSettings.cron_jobs` schedules `run_semantic_gc_scheduled` daily at `03:30 UTC` (`dry_run=False`); manual dry-run/live triggers remain available via `POST /api/semantic/admin/gc` and Tab 8 (`Bảo trì & Chẩn đoán`).
  - `gc_expired_exports()` deletes expired `sf_exports` documents (`expires_at` past `SEMANTIC_EXPORT_TTL_DAYS`, 14d default, indexed via `sf_exports_expires_at`) and their MinIO objects; live GC runs persist `last_run_at` (`settings._id = "semantic_gc_last_run"`), surfaced in `/api/semantic/worker/status` (`last_gc_at`) and Tab 8 Maintenance.
- **MongoDB ↔ LanceDB Vector Reconciliation**:
  ```bash
  uv run --project backend python scripts/semantic/reconcile_vectors.py --dry-run
  ```
  Or via API `POST /api/semantic/admin/reconcile` to detect or prune orphaned `sf_vec__*` rows whose page/feature head was deleted.
- **Stage Backfill / Re-index**:
  - Use `POST /api/semantic/admin/backfill` with target `stage_keys` to mark outdated feature heads stale and enqueue incremental recomputation.
- **Scale Optimization, Compact Exports & Real-Data DQ Gate (`RD-09`, `RD-11`)**:
  - Export page records cleanly in `jsonl`, `jsonl+npy`, or Snappy `parquet` (`records.parquet` + `manifest.json` SHA-256) via `POST /api/semantic/exports` (`compact=true` default, cutting payload size ~72% by omitting redundant `bun.*`/raw keypoints and page-scoping `seq.*` while preserving full `provenance.models/stage_versions/config_hashes`; optional `note`, max 500 chars) or Tab 7 (`Exports`).
  - Run the 15-check real-data quality gate (`DQ-01..DQ-15`) on any export via CLI (`uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> --manifest <manifest.json>`), API (`POST/GET /api/semantic/exports/{export_id}/dq-report`), or Tab 7 (`Báo cáo chất lượng` → `ExportDqReportPanel`); baseline tracked in [Real-Data Quality Baseline](data-quality-baseline.md).
  - Update or clear export notes inline via `PATCH /api/semantic/exports/{export_id}` (`ExportUpdateRequest`); Auto-Pipeline Phase 4 auto-populates descriptive notes (including partial-extraction warnings).
  - Every export record (including legacy `sf_exports` documents) is enriched with truthful status (`completed` / `partial` / `failed` / `expired` via `effective_state` and `is_expired`), `requested_count`/`missing_count`/`error`, human-readable `total_bytes`, `source_label`, `dq_report`, and resolved `manga_titles`. Tab 7 highlights the newest export (`Mới nhất` badge) and provides search, status/format/coords filters, and sorting (newest-first default).
  - Bulk manga/chapter AI audit PDF/ZIP exports are available via `GET /api/semantic/pages/summary-by-manga` and `MangaBulkAuditExportDialog.tsx` (`include_page_images`, `include_pdf`, `overlay_layers`, `pdf_max_pages <= 300`), streaming live `operation_id` progress through `ExportLiveProgressCard.tsx` and tracked browser downloads (`downloadWithProgress.ts`, `Content-Disposition`/`Content-Length` CORS exposed).
  - Optional linear heads trainer (`scripts/semantic/train_linear_heads.py`) enforces `>= 300` human labels (`INSUFFICIENT_HUMAN_LABELS` below 300).

## 5. Diagnostics, Index Verification & Real-Library Soak

- Hardware / service probe: `uv run --project backend python scripts/semantic/probe_env.py`
- Real-data export DQ gate (`DQ-01..DQ-15`): `uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> --manifest <manifest.json>`
- Scrubbed real-shape fixture refresh (`RD-10`): `uv run --project backend python scripts/semantic/extract_real_shapes.py <records_full.jsonl>`
- Local OCR CER/WER benchmark (`RD-04`): `uv run --project backend python scripts/semantic/benchmark_ocr.py --crops <dir> --labels <labels.jsonl>`
- Verify mandatory MongoDB indexes: `uv run --project backend python .antigravity/skills/verify_indexes.py`
- Non-destructive Phase 2 multi-stage reuse check: `uv run --project backend python scripts/semantic/smoke_phase2.py --pages-per-manga 3`
- Non-destructive `>= 1,000`-page release soak: `uv run --project backend python scripts/semantic/soak_release.py`
- Failure-injection test matrix (all 13 scenarios incl. Auto-Pipeline restart/cancel/Redis-offline): [Semantic Failure-Injection Matrix](failure-injection-matrix.md)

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
