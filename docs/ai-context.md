# AI Context & Project Orientation

> **Target Audience**: AI Coding Assistants (Claude, GPT, Gemini, Cursor, Copilot) & External Contributors.  
> **Source Updated**: `2027-01-01` (`main`)  
> **Primary Rule**: Code, manifests, and test fixtures are the authoritative ground truth. This document is an orientation guide.

---

## 1. Project Purpose & Scope

**Manga Reviews Management** is a self-hosted personal manga management and computer vision exploration ecosystem. It provides:
- A MangaDex-synchronized library manager (metadata, covers, chapters, creators, tags).
- A high-speed reader supporting Webtoon, Single-page, and Double-page modes.
- A rich WYSIWYG review editor (TipTap) with interactive manga cards and Gemini AI writing assistance.
- A **Panel Words Detector**: comic panel dialogue extraction and lexical search via OpenCV contour segmentation, RapidOCR (PP-OCRv4), dictionary lemmatization (spaCy), and MangaOCR cleanups.
- An **OCR Async Worker** (`ARQ + Redis`) and **Redis Cache Layer**.
- **Multi-Source Ingestion & Chapter Slots**: Unified MangaDex + MangaFire reader/downloader with field-locked metadata merges.
- **Translation Studio** (UI/orchestration present; real ML inference unavailable — synthetic harness only): in-reader compare slider, canvas re-render, font glyph validation, subprocess isolation.
- **Data Lake Pool & Connector**: `manga-reader-package:2.0` served via [`backend/connector_app.py`](../backend/connector_app.py) (`:8001`, `/api/connector/v1/*`) with HMAC-SHA256 webhooks.
- **Medallion OLAP & Insight Studio** ([`analytics/`](../analytics/)): Bronze Parquet, DuckDB/dbt 23 Silver & 13 Gold Arrow IPC marts (`v2.0`) -> `/insights` (10 views incl. lazy Perspective WASM `/insights?view=explorer`, zero-CLI UI pipeline runner & custom X-axis cohort slicing).
- **Semantic Feature Extraction Lab** (`/semantic-lab`, default `SEMANTIC_ENABLED=false`): 8-tab GUI, 41 stages (AST I/O + 15-check DQ gate [`data-quality-baseline.md`](./semantic/data-quality-baseline.md)), Page Bundle v1, ARQ Auto-Pipeline, bulk AI audit PDF/ZIP exports with live `operation_id` progress, LanceDB RRF, MNKG, QA/HITL & tour ([`adr-002`](semantic/adr-002-semantic-feature-extraction.md)).
- **Stream-Safe Covers** (`/api/stream-mode`, `/api/covers/safe`): Server-side `CoverGuardMiddleware` with irreversible `0–100%` grid-first cover abstraction, safe tierlist PNG export, and safe lightbox zoom.
- **Keyboard-First Shell & 5-Palette Appearance** ([`adr-003`](./adr-003-app-shell-v2.md)): `ShortcutProvider` (`singleKeyShortcuts` opt-in `false` default, locked in `ReviewEditor`, `?` help, `g <key>` chords), `appearance.v1` (5 palettes, 4 display layouts `classic`/`mangadex`/`cinematic`/`compact` + Stream-Safe `HeroBackdrop`, WCAG AA `tagContrast.ts`), Data Router (`?review=` breadcrumb sync, 3-choice unsaved-exit guard + `useDraft`), centered WCAG AA AlertDialogs, 3-mode ChapterStorageManager (Grid/List/Gọn), and `<RatingPicker />` (0–10 half-step).

---

## 2. Technology Stack & Manifest Truth

Always refer to project manifests and lockfiles rather than assumptions:

| Component | Manifest Source | Pinned / Declared Stack | Role |
|---|---|---|---|
| **Backend** | [`backend/pyproject.toml`](../backend/pyproject.toml) | Python `>=3.10` (CI: 3.12), FastAPI `>=0.100.0`, Motor `>=3.2.0`, Pydantic `>=2.0.0`, Uvicorn | Async REST API, DB abstraction, background coordination |
| **Vision & NLP** | [`backend/pyproject.toml`](../backend/pyproject.toml) | OpenCV (headless), RapidOCR-ONNX, spaCy (`en_core_web_sm`), wordninja, manga-ocr | Panel segmentation, text detection, lemmatization |
| **Caching & Queue** | [`backend/pyproject.toml`](../backend/pyproject.toml) | Redis-py `>=5.0.0`, ARQ `>=0.26.0` | In-memory key-value cache, async background OCR queue |
| **Frontend** | [`frontend/package.json`](../frontend/package.json) | React `^19.2.6`, Vite `^8.0.12`, TypeScript `~6.0.2`, Tailwind CSS `^4.3.0`, shadcn/ui (`radix-nova`), TipTap `^3.23.5`, `@perspective-dev/*` `5.10.0`, React Router v7 (Data Router), `@axe-core/playwright` | SPA reader, review editor, search UI, OLAP tab |
| **Medallion OLAP** | [`analytics/pyproject.toml`](../analytics/pyproject.toml) | DuckDB `>=1.2`, `dbt-duckdb`, PyArrow, PyYAML, PyMongo | Offline Bronze Parquet, Silver/Gold models, Arrow IPC |
| **Datastores** | External / [`backend/docker-compose.yml`](../backend/docker-compose.yml) | MongoDB 6.0+ (standalone), MinIO S3 (pages/covers), Redis 7+ Alpine | Persistent metadata, S3 media storage, transient caching/jobs |

---

## 3. System Entry Points

- **Backend API**: [`backend/main.py`](../backend/main.py) (`uv run --project backend uvicorn backend.main:app --reload --port 8000 --timeout-graceful-shutdown 5`) — MongoDB, MinIO, Redis cache, ARQ, `/api/analytics-lab/*` Arrow delivery.
- **ARQ Workers**: [`backend/tasks/worker.py`](../backend/tasks/worker.py) (`ocr`), [`backend/tasks/translation_worker.py`](../backend/tasks/translation_worker.py) (`arq:translation` -> subprocess runner).
- **Frontend SPA**: [`frontend/src/main.tsx`](../frontend/src/main.tsx) & [`frontend/src/App.tsx`](../frontend/src/App.tsx) (`pnpm --dir frontend dev`, proxies `/api` to `:8000`).
- **Medallion OLAP Pipeline**: [`analytics/scripts/run_pipeline.py`](../analytics/scripts/run_pipeline.py) (triggered in-UI via [`analytics_pipeline_service.py`](../backend/services/analytics_pipeline_service.py) or CLI `--allow-existing-uri`) -> `.local/analytics/releases/`.
- **External Source Connector API**: [`backend/connector_app.py`](../backend/connector_app.py) (`uv run --project backend uvicorn backend.connector_app:app --host 127.0.0.1 --port 8001`).

---

## 4. Asynchronous Processing Mechanisms

**Translation readiness caveat:** the bundled runner is a synthetic test harness (`ready_for_inference=false`; `/api/translation/jobs` returns 503). Dedicated `arq:translation` owns execution; real engine integration remains open.

1. **In-Process Scanner (`PanelScannerService`)**: [`backend/services/panel_scanner_service.py`](../backend/services/panel_scanner_service.py) (`POST /api/vision/scan/{manga|library}`, SSE `/api/vision/scan-progress`) -> `asyncio.create_task` RapidOCR + MangaOCR + spaCy -> `manga_panels`.
2. **OCR Queue (`ARQ - ocr`)**: [`backend/tasks/ocr.py`](../backend/tasks/ocr.py) & [`backend/tasks/worker.py`](../backend/tasks/worker.py) (`POST /tasks/ocr`, poll `GET /tasks/{task_id}`).
3. **Translation (`ARQ + Subprocess`)**: [`backend/tasks/translation.py`](../backend/tasks/translation.py) & [`backend/tasks/translation_worker.py`](../backend/tasks/translation_worker.py) -> [`services/translator-runtime/adapter/runner.py`](../services/translator-runtime/adapter/runner.py).
4. **Semantic Pipeline (`arq:semantic`)**: [`backend/tasks/semantic_worker.py`](../backend/tasks/semantic_worker.py) (`gpu6` `max_jobs=1`, daily GC cron) -> [`services/semantic-runtime`](../services/semantic-runtime/README.md). Details in [`operational-runbook.md`](./semantic/operational-runbook.md).

---

## 5. Storage & Caching Layer

- **MongoDB Collections**:
  - `mangas`: Core manga metadata, reading statuses, MangaDex mappings.
  - `chapters`: Chapter numbers, volume mappings, page counts, storage metadata.
  - `manga_panels`: Extracted panels, normalized bounding boxes, OCR text, dialogue tokens, linguistic lemmas.
  - `reviews`: Rich reviews stored in TipTap JSON format (`content_json`).
  - `reading_progress`: User last-read chapter and page positions.
  - `tags`, `creators`, `audit_logs`, `settings` (`_id: "stream_mode"`), optional `cover_safety`: Auxiliary categorization, logs, and stream-mode policy.
  - `translation_profiles`, `translation_providers`, `translation_font_packs`, `translation_assets`, `translation_jobs`, `translation_job_pages`, `translation_results`, `translation_page_bindings`: Translation Studio entities.
  - *Note*: Relationships are application-level logical references, not SQL foreign keys.
- **MinIO S3 (`manga-library` bucket)**:
  - Page keys: `pages/{manga_id}/{chapter_id}/{filename}` (Immutable raw images)
  - Cover keys: `covers/{manga_id}/{filename}`, `cover-arts/`, `safe-covers/v3/...` (abstracted WebP cache)
  - Translation keys: `translation/outputs/` (composites), `translation/clean/` (inpainted), `translation/demo_inputs/`, `translation/fonts/`
  - The API streams cropped panel bytes in-memory or generates presigned URLs for client viewing.
- **Redis Caching**:
  - Pool abstraction: [`backend/core/redis.py`](../backend/core/redis.py) (gracefully falls back to direct DB if Redis is offline).
  - Cache Keys & TTLs:
    - Manga Details: `manga:detail:{manga_id}` (TTL: 300s)
    - Manga Reviews: `reviews:manga:{manga_id}` (TTL: 180s)
    - Analytics: `analytics:{endpoint}:{hash}` & `analytics:review-corpus:summary` (TTL: 180s)
    - OCR Task in-progress: `task:ocr:{task_id}` (TTL: 3,600s)
    - OCR Task completed: `task:ocr:{task_id}` (TTL: 86,400s)
  - Invalidation: Called on updates/deletions in [`backend/services/manga_service.py`](../backend/services/manga_service.py), [`backend/services/audit_service.py`](../backend/services/audit_service.py), [`backend/routers/reviews.py`](../backend/routers/reviews.py), and [`backend/routers/tags.py`](../backend/routers/tags.py).
- **Logging & Observability**:
  - Structured ECS logs written to `logs/manga-*.ndjson` with automatic redaction of presigned URLs, Google AI keys, and tokens.
  - Elasticsearch (`manga-logs-*`, `manga-audit-*`) queried via [`backend/routers/system_logs.py`](../backend/routers/system_logs.py) and [`backend/services/audit_search_service.py`](../backend/services/audit_search_service.py).
  - Graceful fallback to MongoDB for audit searches and local NDJSON for application logs if Elasticsearch is offline. Detailed in [`docs/logging.md`](./logging.md).

---

## 6. Current Implementation Realities & Caveats

When reasoning about the codebase, take note of these verified facts:
1. **Docker Compose Scope**: [`backend/docker-compose.yml`](../backend/docker-compose.yml) configures MinIO and Redis. MongoDB is **not** inside Docker Compose; it runs as a standalone local/remote service (`MONGODB_URI=mongodb://localhost:27017`).
2. **Layer Boundary Exceptions**: While our design policy dictates `Router -> Service -> DB`, some existing routers query MongoDB directly (e.g. [`backend/routers/reviews.py`](../backend/routers/reviews.py) has no separate `review_service.py`). New features must adhere to Service encapsulation, but do not assume legacy code is completely refactored.
3. **Optional Model Dependencies**: [`backend/services/narrator_service.py`](../backend/services/narrator_service.py) checks dynamically for `torch` / `transformers`. If unavailable, it gracefully disables local speech transcription.
4. **External API Fallbacks**: [`backend/services/mangadex_service.py`](../backend/services/mangadex_service.py) uses Playwright headless browser emulation as a fallback when MangaDex Cloudflare rate-limits standard HTTP requests.

---

## 7. Fast Navigation: Where to Go Next

- To see module dependencies and call flows $\rightarrow$ [`docs/architecture.md`](./architecture.md)
- To map a user request or bug to exact files $\rightarrow$ [`docs/code-map.md`](./code-map.md)
- To set up local environment and run tests $\rightarrow$ [`docs/development.md`](./development.md)
- To inspect coding and contribution rules $\rightarrow$ [`AGENTS.md`](../AGENTS.md)
- To review security and data boundaries $\rightarrow$ [`SECURITY.md`](../SECURITY.md)
- To inspect logging, secret redaction, and ELK observability $\rightarrow$ [`docs/logging.md`](./logging.md)
- To configure the External Source Connector & ngrok gateway $\rightarrow$ [`docs/contracts/external-source-connector.md`](./contracts/external-source-connector.md)
- To trace project evolution and version history $\rightarrow$ [`docs/CHANGELOG.md`](./CHANGELOG.md)
