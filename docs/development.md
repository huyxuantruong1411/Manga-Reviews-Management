# Development Setup & Verification Guide

> **Source Reference**: [`docs/ai-context.md`](./ai-context.md)  
> **Source Commit Verified**: `2026-12-27` (`main`)

---

## 1. Prerequisites

- **Python**: `>=3.12` (managed via [`uv`](https://docs.astral.sh/uv/))
- **Node.js**: `>=20.x` & **pnpm**: `>=10.x`
- **Docker & Docker Compose**: For MinIO S3 and Redis services
- **MongoDB**: Standalone local instance or dedicated container running MongoDB 6.0+ on port `27017`

---

## 2. Infrastructure Setup

### Step 1: Configure Environment Variables
Copy the template to your local `.env`:
```bash
cp backend/.env.example backend/.env
```
Key configuration parameters:
- `MONGODB_URI`: `mongodb://localhost:27017`
- `MINIO_ENDPOINT`: `localhost:9000` (Access: `admin`, Secret: `password`, Bucket: `manga-library`)
- `REDIS_URL`: `redis://127.0.0.1:6379/0`
- `DOWNLOAD_DIR`: `./downloads`
- `SEMANTIC_ENABLED`: Set `true` (and restart `uvicorn`) to expose the **Phòng đặc trưng** (`/semantic-lab`) navigation tab (default `false`).

### Step 2: Start MinIO and Redis Containers
MinIO and Redis are defined in [`backend/docker-compose.yml`](../backend/docker-compose.yml):
```bash
docker compose --env-file backend/.env -f backend/docker-compose.yml up -d minio redis
```
*Note*: MongoDB is not part of this Compose file. Ensure your local MongoDB daemon is running on `127.0.0.1:27017`.

### Step 3: Install Dependencies
```bash
# Backend dependencies (managed via uv)
uv sync --project backend

# Optional Medallion OLAP Analytics dependencies (DuckDB / dbt / PyArrow)
uv sync --project analytics

# Frontend dependencies (managed via pnpm)
pnpm --dir frontend install
```

### Step 4: Optional Browser Binaries (for Playwright MangaDex / Visual Testing)
```bash
uv run --project backend python -m playwright install chromium
```

---

## 3. Running the Services

Open separate terminal windows or process managers for each component:

### 1. Backend REST API
Run from the workspace root:
```bash
uv run --project backend uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000 --timeout-graceful-shutdown 5
```
Swagger UI will be available at `http://localhost:8000/docs`. Passing `--timeout-graceful-shutdown 5` (alongside [`backend/core/shutdown.py`](../backend/core/shutdown.py)) prevents `--reload` deadlocks caused by open SSE streams; on Windows, `scripts/start_app.ps1` launches Vite directly via `node` rather than the `pnpm` shell shim.

### 2. Asynchronous Task Worker (ARQ)
Run from the workspace root:
```bash
# Vision OCR worker
uv run --project backend arq backend.tasks.worker.WorkerSettings

# Translation Studio worker
uv run --project backend arq backend.tasks.translation_worker.WorkerSettings

# Semantic Feature Extraction worker (do not run GPU stages concurrently with Translation GPU jobs)
uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
```

### 3. Frontend Development Server
Run from the workspace root:
```bash
pnpm --dir frontend dev
```
The application will be accessible at `http://localhost:5173` (Observability at `/audit-logs`).

### 4. Standalone ELK Observability Stack (Optional)
Run from the workspace root:
```bash
python scripts/elk/bootstrap_env.py
docker compose -f infra/elk/docker-compose.elk.yml --env-file infra/elk/.env up -d
```
Kibana dashboard will be available at `http://localhost:5601` or via `/audit-logs?tab=kibana`. See [`docs/logging.md`](./logging.md).

### 5. External Source Connector & ngrok Gateway (Optional)
Expose published Data Lake Pool packages (`manga-reader-package:2.0`) over the isolated connector gateway on port `8001`:
```powershell
# Automated launcher (Connector :8001 + ngrok HTTPS tunnel)
.\scripts\start_connector_ngrok.ps1 -InitSecrets
```
Or start the connector ASGI server manually:
```bash
uv run --project backend uvicorn backend.connector_app:app --host 127.0.0.1 --port 8001
```
See [`docs/contracts/external-source-connector.md`](./contracts/external-source-connector.md) for API key, HMAC webhook, and ngrok tunnel details.

---

## 4. Test Suites & Verification

### A. Backend Unit & Regression Tests
Execute the comprehensive test suite across backend and translator runtime:
```bash
# Run all backend and translator runtime tests
uv run --project backend python -m pytest backend/tests services/translator-runtime/tests
```

Or execute targeted tests:
```bash
# Redis cache pool, invalidation & ARQ worker tests
uv run --project backend python -m pytest backend/tests/test_redis_cache_and_worker.py

# Manga panel segmentation & OCR pipeline regressions
uv run --project backend python -m pytest backend/tests/test_panel_regressions.py

# System-level regressions (SSRF, cascades, storage)
uv run --project backend python -m pytest backend/tests/test_system_regressions.py

# Chapter export (PDF, ZIP, CBZ, Folder)
uv run --project backend python -m pytest backend/tests/test_chapter_export.py

# MangaOCR text cleaner unit tests
uv run --project backend python -m pytest backend/tests/test_manga_ocr_service.py

# Translation Studio: jobs, profiles, fonts, revisions & envelope tests
uv run --project backend python -m pytest backend/tests/test_translation_jobs.py backend/tests/test_translation_profiles.py backend/tests/test_translation_assets.py backend/tests/test_translation_revisions.py
uv run --project backend python -m pytest services/translator-runtime/tests/

# Structured Logging, Redaction, ES Sync & Observability APIs
uv run --project backend python -m pytest backend/tests/test_log_*.py backend/tests/test_logging_config.py backend/tests/test_request_logging.py backend/tests/test_elk_scripts.py backend/tests/test_system_logs_api.py backend/tests/test_audit_es_sync.py

# Medallion OLAP Analytics (Arrow delivery router + offline pipeline tests)
uv run --project backend python -m pytest backend/tests/test_analytics_lab.py
uv run --project analytics python -m pytest analytics/tests/

# Semantic Feature Extraction Lab (consistency guard, unit/integration/soak + isolated runtime + real-data DQ gate)
uv run --project backend python scripts/semantic/check_consistency.py
uv run --project backend python -m pytest backend/tests/semantic services/semantic-runtime/tests
uv run --project backend python -m pytest backend/tests/semantic -m real_mongo -q
uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> --manifest <manifest.json>

# Stream-Safe Covers (abstraction invariants, ASGI guard, safe-cover cache, API & offline preview CLI)
uv run --project backend python -m pytest backend/tests/test_cover_abstraction.py backend/tests/test_cover_guard.py backend/tests/test_cover_guard_wiring.py backend/tests/test_safe_cover_service.py backend/tests/test_stream_mode_api.py
uv run --project backend python scripts/preview_covers.py <covers_dir> <out.png> --hide-original
```

Semantic GPU Lock (`semantic:gpu_lock`): all GPU subprocess stages (`min_profile >= gpu6`) acquire `semantic:gpu_lock` via `SemanticGpuLock.hold` with heartbeat (`lease_seconds_gpu / 3`), honoring `SEMANTIC_GPU_CONCURRENCY`, `SEMANTIC_GPU_LOCK_TIMEOUT_S`, and `SEMANTIC_RESPECT_TRANSLATION_GPU` (active `translation_jobs` trigger `GPU_BUSY`); CPU stages skip the lock.

Runbook & release soak: [`docs/semantic/operational-runbook.md`](./semantic/operational-runbook.md) (`scripts/semantic/soak_release.py`).

To refresh offline Medallion Parquet/DuckDB/Arrow snapshots locally, trigger it right from the **Insight Studio** UI (`/insights` → **Cập nhật dữ liệu ngay**) or see [`analytics/RUNBOOK.md`](../analytics/RUNBOOK.md).

### B. Frontend TypeScript, Linting & Production Build
```bash
# Biome lint & format check + UI debt ratchet guard
pnpm --dir frontend run check
python scripts/ci/check_ui_debt.py

# Typecheck
pnpm --dir frontend run typecheck

# Production bundle build
pnpm --dir frontend run build

# Playwright E2E suite (full 14-spec regression + Stream-Safe Covers + geometry audit)
pnpm --dir frontend run test:e2e

# Stream-Safe Covers E2E (Settings Studio, safe zoom + Escape, PNG export, BroadcastChannel reload)
pnpm --dir frontend exec playwright test tests/stream-safe-covers.spec.ts --workers=4

# Targeted UX/UI geometry invariants & Semantic Lab stress audit
pnpm --dir frontend run test:ux-audit
```

### C. Visual Responsive Inspection (Playwright)
Capture multi-viewport screenshots (`375px` mobile, `768px` tablet, `1024px` compact desktop, `1280px` desktop, `1440px` / `1920px` wide) and generate HTML/JSON overflow + broken-image reports:
```bash
python scripts/visual_responsive_check.py --routes / manga/1 panel-words-detector
python scripts/visual_responsive_check.py --all-routes --html-report
```

### D. Accessibility Audit (axe-core)
With the frontend dev server running on `http://localhost:5173`:
```bash
pnpm --dir frontend test:a11y
```

---

## 5. Troubleshooting & Common Issues

- **Redis Offline**: If Redis is offline, the API operates in fallback mode (direct DB reads). Background OCR enqueue calls (`POST /tasks/ocr`) will return HTTP 503.
- **Elasticsearch Offline**: If Elasticsearch is offline, the backend falls back to MongoDB for audit log queries and streams local NDJSON files (`logs/manga-*.ndjson`) for application logs without raising errors.
- **Port Conflicts**: Ensure ports `8000` (FastAPI), `8001` (External Source Connector), `5173` (Vite), `9000/9001` (MinIO API/Console), `6379` (Redis), `9200` (Elasticsearch), `5601` (Kibana), and `27017` (MongoDB) are available.
- **MangaDex Rate Limits (429)**: The backend automatically falls back to headless Playwright browser emulation when MangaDex enforces Cloudflare rate limiting.
