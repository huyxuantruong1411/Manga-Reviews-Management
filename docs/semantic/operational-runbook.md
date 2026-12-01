# Semantic Feature Extraction — Operational Runbook

> **Status**: Phase 0 Baseline (expanded as runtime, models, and QA workers come online).

---

## 1. Prerequisites & Configuration

- Ensure MongoDB (`27017`), Redis (`6379`), and MinIO (`9000`) are running (`docker compose -f backend/docker-compose.yml up -d redis minio`).
- Semantic Lab is **disabled by default** (`SEMANTIC_ENABLED=false`). To enable locally in `backend/.env`:
  ```env
  SEMANTIC_ENABLED=true
  SEMANTIC_PROFILE=auto
  ```
- Keep `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false` and `SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD=false` unless explicitly opting in.

## 2. Starting the Semantic ARQ Worker

```bash
uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings
```

- **GPU Mutual Exclusion**: Do **not** run GPU-intensive Translation Studio jobs concurrently with Semantic GPU jobs on 6 GB VRAM (`SEMANTIC_RESPECT_TRANSLATION_GPU=true` checks active `translation_jobs`).

## 3. Environment & Index Diagnostics

- Hardware / service probe:
  ```bash
  uv run --project backend python scripts/semantic/probe_env.py
  ```
- Verify mandatory indexes:
  ```bash
  uv run --project backend python .antigravity/skills/verify_indexes.py
  ```
- Vector / Mongo reconciliation:
  ```bash
  uv run --project backend python scripts/semantic/reconcile_vectors.py --dry-run
  ```
- Non-destructive Phase 2 smoke & reuse verification (see measured timings in [performance-baseline.md](performance-baseline.md)):
  ```bash
  uv run --project backend python scripts/semantic/smoke_phase2.py --pages-per-manga 3
  ```

## 4. Backup & Recovery

- Always include user-created semantic collections (`sf_labels`, `sf_page_sets`, `sf_page_curation` overrides) in metadata backups:
  ```bash
  uv run --project backend python scripts/backup_metadata.py backup D:/backups/manga-meta
  uv run --project backend python scripts/backup_metadata.py verify D:/backups/manga-meta
  ```
