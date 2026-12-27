# System Architecture & Technical Flow

> **Source Reference**: [`docs/ai-context.md`](./ai-context.md)  
> **Source Updated**: `2026-12-27` (`main` release candidate)

---

## 1. System Topology & Component Interactions

The system follows a modular architecture separating presentation (React 19 SPA), application coordination (FastAPI), persistent datastores (MongoDB & MinIO S3), caching and asynchronous processing (Redis & ARQ), and external integrations:

```mermaid
flowchart TD
    UI["Frontend (React 19 + TypeScript + Tailwind v4)"] -->|REST API & SSE| API["Backend API (FastAPI)"]
    API --> DB[("MongoDB (6.0+ Standalone)\nMetadata, Panels, Reviews & Translation")]
    API --> S3[("MinIO S3 (manga-library)\nPages, Covers & Translation Artifacts")]
    UI -->|Direct Presigned URLs| S3
    
    API -->|Cache Read/Write| Redis[("Redis (Alpine)\nCache & Job Queues")]
    API -->|Enqueue OCR Job| Redis
    API -->|Enqueue Translation Job| Redis
    Redis -->|arq:queue| Worker["ARQ Worker (WorkerSettings)\nprocess_manga_panel_ocr"]
    Redis -->|arq:translation| TransWorker["Translation ARQ Worker\nexecute_translation_job_page"]
    Worker -->|OCR Results| DB
    Worker -->|Read Page Media| S3
    TransWorker -->|JSONL Envelope| Subproc["Isolated Translator Runtime\n(services/translator-runtime)"]
    Subproc -->|Output Manifest| TransWorker
    TransWorker -->|Save Results & Bindings| DB
    TransWorker -->|Upload Translated/Clean Pages| S3

    API -->|In-Process Scan (asyncio)| Scanner["PanelScannerService\n(OpenCV + RapidOCR + spaCy)"]
    Scanner -->|Read Page Images| S3
    Scanner -->|Write Extracted Panels| DB
    
    API -->|Sync & Metadata| DexAPI["External MangaDex APIv5"]
    API -->|Assistance & Scene Analysis| GeminiAPI["Google Gemini API"]
```

### Architectural Responsibilities:
- **FastAPI Layer** ([`backend/main.py`](../backend/main.py)): Exposes REST endpoints, validates input payloads via Pydantic v2, and manages connection pools in its lifespan context.
- **In-Process Scanner** ([`backend/services/panel_scanner_service.py`](../backend/services/panel_scanner_service.py)): Manages interactive page slicing and dialogue extraction using `asyncio.create_task`, streaming realtime progress to the frontend via Server-Sent Events (SSE).
- **Background Worker (OCR)** ([`backend/tasks/worker.py`](../backend/tasks/worker.py)): Separate worker process running ARQ to execute heavy computer vision tasks asynchronously off the HTTP loop.
- **Translation Worker** ([`backend/tasks/translation_worker.py`](../backend/tasks/translation_worker.py)): ARQ worker for `arq:translation` queue, claims page slots with fencing tokens, and manages isolated subprocess lifecycle.
- **Subprocess Translator Runtime** ([`services/translator-runtime/`](../services/translator-runtime/)): Isolated execution plane exchanging JSONL envelopes to avoid loading heavy ML dependencies inside FastAPI.
- **Cache Layer** ([`backend/core/redis.py`](../backend/core/redis.py)): Thread-safe Redis connection pool with automatic fallback to database reads if Redis is offline.
- **External Source Connector Gateway** ([`backend/connector_app.py`](../backend/connector_app.py) & [`backend/routers/connector.py`](../backend/routers/connector.py)): Isolated ASGI surface exposing published `manga_datalake_pool` packages (`manga-reader-package:2.0`), Zero-Copy MinIO media streams, and HMAC-SHA256 CDC events to external downstream readers (details in [`docs/contracts/external-source-connector.md`](./contracts/external-source-connector.md) and [`docs/contracts/reader-contract-v2.md`](./contracts/reader-contract-v2.md)).
- **Stream-Safe Cover Guard** ([`backend/services/cover_guard.py`](../backend/services/cover_guard.py), [`backend/services/cover_abstraction.py`](../backend/services/cover_abstraction.py), [`backend/services/safe_cover_service.py`](../backend/services/safe_cover_service.py)): Pure ASGI `CoverGuardMiddleware` placed innermost before `CORSMiddleware` so every JSON/SSE response (including Redis-cached payloads) fails closed with `Cache-Control: no-store`, rewriting sensitive/unknown cover URLs to irreversible `0–100%` grid-first WebP variants served from `/api/covers/safe` and enforcing the same policy on direct byte endpoints (`cover-image`, `cover-proxy`).

---

## 2. Asynchronous Processing Mechanisms

The codebase contains **three distinct** asynchronous mechanisms designed for different operational modes:

### Mechanism A: In-Process Manga Scanner (Interactive UI Flow)
Used by the frontend [`frontend/src/pages/PanelWordsDetectorPage.tsx`](../frontend/src/pages/PanelWordsDetectorPage.tsx) to scan manga chapters with real-time feedback:

```mermaid
sequenceDiagram
    autonumber
    participant UI as Frontend Scan UI
    participant API as FastAPI Vision Router
    participant Scanner as PanelScannerService
    participant S3 as MinIO S3
    participant DB as MongoDB

    UI->>API: POST /api/vision/scan/manga/{id}
    API->>Scanner: trigger_scan(manga_id)
    Scanner-->>API: Task scheduled via asyncio.create_task
    API-->>UI: 200 OK (Scan triggered)
    
    UI->>API: GET /api/vision/scan-progress (SSE stream)
    loop Every Page Processed
        Scanner->>S3: Read raw page image bytes
        Scanner->>Scanner: RapidOCR page detection -> BBox contouring -> MangaOCR cleaning -> spaCy lemmas
        Scanner->>DB: Bulk insert/update manga_panels
        Scanner-->>UI: Yield progress event (current, total, status)
    end
    Scanner-->>UI: Yield terminal state (completed / error)
```

### Mechanism B: Distributed ARQ Task Worker (Background Queue Flow)
Used for queue-based task offloading and external API clients:

```mermaid
sequenceDiagram
    autonumber
    participant Client as API Client
    participant API as FastAPI Tasks Router
    participant Redis as Redis Queue
    participant Worker as ARQ Worker Process
    participant Storage as MinIO / Local FS
    participant DB as MongoDB

    Client->>API: POST /tasks/ocr (panel_id, image_path, language)
    API->>Redis: enqueue_job('process_manga_panel_ocr', ...)
    alt Redis Connected
        API-->>Client: 202 Accepted (task_id, status: queued)
    else Redis Offline
        API-->>Client: 503 Service Unavailable (Task queue offline)
    end

    Worker->>Redis: Poll and claim job
    Worker->>Storage: Retrieve image bytes
    Worker->>Worker: RapidOCR text detection & cleaning
    Worker->>DB: Update panel text & metadata
    Worker->>Redis: Store completed result (TTL: 86400s)

    Client->>API: GET /tasks/{task_id}
    API->>Redis: Retrieve cached status or query job
    API-->>Client: 200 OK (status: completed, result: {...})
```

### Mechanism C: Isolated Translation Subprocess Envelope (Translation ARQ Worker Flow)
The diagram below is the intended flow after real engine integration. Currently the
API rejects create/retry before persistence with `TRANSLATION_ENGINE_UNAVAILABLE`;
the bundled adapter only runs an explicitly labelled synthetic protocol harness.
Neither GPU detection nor a configured API key enables inference. The dedicated
ARQ worker is the sole execution owner; no inline API worker is launched.


```mermaid
sequenceDiagram
    autonumber
    participant UI as Reader / Studio UI
    participant API as FastAPI Translation Router
    participant Redis as Redis Queue
    participant Worker as Translation ARQ Worker
    participant Runtime as Isolated Subprocess Runner
    participant Storage as MinIO S3 (manga-library)
    participant DB as MongoDB

    UI->>API: POST /api/translation/jobs (manga_id, chapter_id, pages, profile)
    API->>DB: Create translation_job (status: pending)
    API->>Redis: enqueue_job('execute_translation_job_page', job_id, page_identity)
    API-->>UI: 202 Accepted (job_id, status: pending)

    Worker->>Redis: Claim translation job
    Worker->>DB: Set job status to running
    loop For each page in chapter
        Worker->>Storage: Fetch source page image
        Worker->>Runtime: Exec subprocess CLI stdin (JSON envelope)
        Runtime->>Runtime: Isolated provider translation / OCR / inpainting
        Runtime-->>Worker: Stdout JSON response envelope
        Worker->>Storage: Upload rendered page, mask, and translation JSON
        Worker->>DB: Upsert translation_page_bindings & record audit log
    end
    Worker->>DB: Set job status to completed
    Worker->>Redis: Cache job progress / status
    UI->>API: GET /api/translation/jobs/{job_id}
    API-->>UI: 200 OK (status: completed, pages: [...])
```

---

## 3. Data Relationships (Logical Reference Model)

Relationships in MongoDB are maintained at the application layer using standard string/ObjectId references:

```mermaid
erDiagram
    mangas ||--o{ chapters : "contains (manga_id)"
    mangas ||--o{ reviews : "reviewed_by (manga_id)"
    mangas ||--o{ reading_progress : "tracked_for (manga_id)"
    chapters ||--o{ manga_panels : "yields (chapter_id)"
    chapters ||--o{ translation_jobs : "translates (chapter_id)"
    chapters ||--o{ translation_page_bindings : "binds (chapter_id)"
    translation_jobs ||--o{ translation_page_bindings : "produces (job_id)"
    
    mangas {
        string _id PK
        string title
        string mangadex_id
        string read_status
        array tag_ids
        float personal_rating
        datetime added_at
    }

    chapters {
        string _id PK
        string manga_id FK
        float chapter_number
        string volume
        int page_count
        string storage_status
    }

    manga_panels {
        string _id PK
        string manga_id FK
        string chapter_id FK
        int page_number
        int panel_index
        string page_minio_key
        array bounding_box
        string text_raw
        string text_cleaned
        array dialogue_tokens
        array lemmas
    }

    reviews {
        string _id PK
        string manga_id FK
        json content_json
        float score
        datetime created_at
        datetime updated_at
    }

    translation_jobs {
        string _id PK
        string manga_id FK
        string chapter_id FK
        string status
        string target_lang
        json profile_override
        int total_pages
        int processed_pages
        datetime created_at
        datetime updated_at
    }

    translation_page_bindings {
        string _id PK
        string manga_id FK
        string chapter_id FK
        int page_number
        string page_uid
        string status
        string target_lang
        string rendered_storage_key
        string mask_storage_key
        string translation_storage_key
        string active_job_id FK
        datetime created_at
        datetime updated_at
    }
```

---

## 4. Caching & Task State Policies

| Key Template | Store | TTL | Invalidation Trigger | Fallback on Failure |
|---|---|---|---|---|
| `manga:detail:{manga_id}` | Redis | 300s (5 min) | Manga update, chapter add/delete, rating edit | Direct read from MongoDB `mangas` |
| `reviews:manga:{manga_id}` | Redis | 180s (3 min) | Review create, update, or delete | Direct read from MongoDB `reviews` |
| `analytics:{endpoint}:{hash}`<br>`analytics:review-corpus:summary` | Redis | 180s (3 min) | Manga/review/tag mutations, metadata merge, source binding (`delete_cache_pattern("analytics:*")`) | Consolidated MongoDB `$facet` + `asyncio.gather()` pipelines |
| `task:ocr:{task_id}` | Redis | 3,600s (queued/running)<br>86,400s (finished) | Natural TTL expiration | Returns ARQ job status or 404 |
| `trans:job:{job_id}` | Redis | 86,400s (24h) | Job completion or cancellation | Direct read from MongoDB `translation_jobs` |
| `safe-covers/v{ALGO_VERSION}/{sha1(ref)}/{tag}-{style}-{l\|s}[-s].webp` | MinIO S3 | Persistent (exempt from orphan GC) | Source ETag change or `ALGO_VERSION` bump | Regenerated on demand via `cover_abstraction.py` (neutral placeholder with `no-store` on error) |

---

## 5. Architectural Reality vs Coding Policy

| Layer | Strict Policy for New Code | Existing Reality in Legacy Code |
|---|---|---|
| **Routers** | Must contain NO direct DB queries or heavy computation. Input must be validated via Pydantic DTOs. | Some routers (e.g. [`backend/routers/reviews.py`](../backend/routers/reviews.py), [`backend/routers/creators.py`](../backend/routers/creators.py)) call `db.collection` directly. |
| **Services** | Dedicated home for all domain logic, transactions, and S3 media coordination. | Most domains have dedicated services (`manga_service`, `chapter_service`, `download_service`), but there is no `review_service.py`. |
| **Frontend** | Must use shadcn/ui components (`@/components/ui/`), semantic theme variables, and handle all 4 states (`Loading`, `Normal`, `Empty`, `Error`). | Legacy pages have been updated to use shadcn primitives, with TipTap custom extensions adhering to the design system. |

---

## 6. Logging & Observability Pipeline

The platform incorporates an Elastic Common Schema (ECS) logging pipeline and ELK observability stack:
- **Details**: Full operational and technical details are in [`docs/logging.md`](./logging.md).
- **Structured Logs**: Emits ECS-formatted NDJSON to `logs/manga-{service}.ndjson` across `api`, `worker_ocr`, and `worker_translation`.
- **Trace Context**: Propagates `X-Request-ID` across HTTP requests and background job slots as `trace.id`.
- **Secret Redaction**: Automatic filter removes MinIO presigned URL signatures, Google AI keys, and Bearer tokens before writing to disk.
- **ELK Topology**: Standalone Docker Compose environment in [`infra/elk/`](../infra/elk/) containing Elasticsearch (ILM retention), Logstash, Kibana (embedded iframe), and Filebeat.
- **Resilience**: Zero-outage graceful fallback to MongoDB for audit logs and local NDJSON streaming for application logs if Elasticsearch is offline.

---

## 7. Medallion OLAP Lakehouse & Insight Studio (`/insights`)

The deep analytics pipeline ([`analytics/`](../analytics/)) runs out-of-band from OLTP requests and powers the dedicated **Insight Studio** route [`frontend/src/pages/InsightsPage.tsx`](../frontend/src/pages/InsightsPage.tsx) (separated from live MongoDB BI on `/analytics`; `/analytics?tab=olap-lab` and `/analytics-lab` redirect to `/insights?view=explorer`):

- **Bronze Extraction**: Read-only snapshot extraction from MongoDB (`manga_library`) into daily partitioned Parquet (`dt=YYYY-MM-DD`) plus safe review aspect/lexical feature extraction without exposing raw prose or URLs to browser exports.
- **Silver & Gold Transformations (`v2.0`)**: DuckDB + `dbt-duckdb` builds **23 Silver** normalized models (including `slv_manga_links` and `slv_manga_metadata_rich`) and **13 curated Gold** marts (`gld_*`, adding `gld_insight_feed`, `gld_manga_insight_profile`, `gld_fit_backtest`, and `gld_ecosystem_and_format_profile`) with statistical shrinkage, FDR q-values, and 5-component Taste-Fit backtesting (details in [`analytics/RUNBOOK.md`](../analytics/RUNBOOK.md)).
- **Arrow IPC Delivery & Privacy Guard**: [`analytics/scripts/export_arrow.py`](../analytics/scripts/export_arrow.py) strips banned raw-text/URL columns and publishes immutable SHA-256-verified releases under `.local/analytics/releases/<release_id>/`; [`backend/services/analytics_lab_service.py`](../backend/services/analytics_lab_service.py) stays strictly read-only while serving allow-listed `.arrow` streams into client-side `apache-arrow` views (9 fast analytical views + dynamic cohort/custom X-axis binning via [`dynamicChartEngine.ts`](../frontend/src/lib/dynamicChartEngine.ts)) and lazy-loaded **Perspective WASM** (`/insights?view=explorer`).
- **Zero-CLI UI Pipeline Orchestration (`v2.1`)**: [`backend/services/analytics_pipeline_service.py`](../backend/services/analytics_pipeline_service.py) executes the pipeline in a single-flight background subprocess (`shell=False`) with URI/path log redaction, live status polling (`GET /api/analytics-lab/pipeline/status`), cancellation (`POST /pipeline/cancel`), and atomic SHA-256 release rollback (`POST /releases/{release_id}/activate`).

---

## 8. Semantic Feature Extraction Lab (`/semantic-lab`) & Workspace Shell

- **Feature Gate (`SEMANTIC_ENABLED=false` default)**: Backend router [`backend/routers/semantic.py`](../backend/routers/semantic.py) returns HTTP `503` on `/api/semantic/capabilities` unless enabled in `backend/.env` or persisted at runtime via Global Settings / Tab 8 (`settings._id = "semantic_config"`); the sidebar link **Phòng đặc trưng** (`/semantic-lab`) is dynamically hidden when disabled.
- **Orchestration, Auto-Pipeline & Isolated Runtimes**: Dedicated ARQ queue (`arq:semantic` via [`backend/tasks/semantic_worker.py`](../backend/tasks/semantic_worker.py)) executes chunked 41-stage DAG pipelines and 4-phase **Auto-Pipeline** runs ([`backend/services/semantic/orchestrator/pipeline_service.py`](../backend/services/semantic/orchestrator/pipeline_service.py), tracked in `sf_pipeline_runs` across `22` `sf_*` collections incl. `sf_ops_tasks` with pause/resume `REVIEW` gate and per-phase logs), offloading heavy ONNX/PyTorch inference to persistent `sf-runtime/2` warm sessions in [`services/semantic-runtime/`](../services/semantic-runtime/) via JSONL envelopes (`SEMANTIC_RESPECT_TRANSLATION_GPU=true` enforces GPU mutual exclusion with `translation_jobs`).
- **Storage, QA Gate & 8-Tab Workspace UX**: Writes strictly to `sf_*` collections in MongoDB, embedded LanceDB (`sf_vec__*`), and `semantic/*` keys in MinIO without mutating raw `pages/*` scans, enforced by 6-step WAP idempotency, CRC/PSI drift locks (`>= 0.25`), cross-modal `qa.vlm_consistency` + `qa.grounding`, and HITL review queues (full design in [`docs/semantic/adr-002-semantic-feature-extraction.md`](./semantic/adr-002-semantic-feature-extraction.md)). The 8-tab GUI (`Curation`, `Select`, `Extract`, `Runs`, `Library`, `Review`, `Exports`, `Settings & Ops`) includes `MangaSearchPicker`, toggleable 14-step `SemanticGuideTour` (`Gợi ý` / `Tour hướng dẫn`), dynamic responsive grids, and a collapsible desktop navigation sidebar ([`frontend/src/components/layout/Layout.tsx`](../frontend/src/components/layout/Layout.tsx)).

