# CI/CD Pipeline & Guardian Architecture

## 1. Overview & Principles

Manga-Reviews-Management implements an automated Continuous Integration pipeline in GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)), governed by the [CI/CD Guardian](../.antigravity/skills/ci-cd-guardian.md).

### Core Directives
1. **Security-First**: Every execution begins with Gitleaks secret scanning across full commit history before subsequent jobs run.
2. **Path-Aware Execution**: Workflows classify changes via `dorny/paths-filter`. Unmodified stacks are safely skipped without failing required status checks.
3. **Aggregate Status Gate**: Merge protection relies on a single aggregate gate check (`ci-gate`), eliminating pending check deadlocks on selective path PRs.
4. **Toolchain Parity**: Local validation and remote CI use identical locked dependency groups (`uv` for Python, `pnpm` for Node.js).
5. **Decoupled Delivery**: Continuous Integration (validation/lint/test/build) is strictly separated from Continuous Deployment (CD). Automated deployments to personal machines with user data are disabled until isolated targets and rollback protocols are configured.

---

## 2. Pipeline Flowchart

```mermaid
flowchart TD
    Event["Push / PR / workflow_dispatch"] --> Changes["changes: classify paths"]
    Event --> Secrets["secrets: Gitleaks"]
    Secrets --> Docs["docs: links and route drift"]
    Changes --> BQ["backend-quality"]
    Secrets --> BQ
    Changes --> BT["backend-tests"]
    Secrets --> BT
    Changes --> FE["frontend: lint, types, build"]
    Secrets --> FE
    Changes --> UI["ui-smoke: isolated Playwright"]
    Secrets --> UI
    Changes --> Gate["ci-gate: required status"]
    Secrets --> Gate
    Docs --> Gate
    BQ --> Gate
    BT --> Gate
    FE --> Gate
    UI --> Gate
```

---

## 3. Jobs & Execution Contracts

| Job ID | Conditions | Key Steps | Purpose |
|---|---|---|---|
| `changes` | Unconditional | `dorny/paths-filter@v3` | Classifies backend (`backend/**`, `analytics/**`, `services/translator-runtime/**`, `services/semantic-runtime/**`), frontend, API contract, and pipeline diffs. |
| `secrets` | Unconditional | `gitleaks/gitleaks-action@v2` | Scans commit range for credential and secret leakage. |
| `docs` | After `secrets` | `python scripts/check_docs.py`<br>`python scripts/generate_api_routes.py --check` | Prevents documentation broken links and API route reference drift. |
| `backend-quality` | `backend_required == 'true'` | `uv sync --only-group lint`<br>`python scripts/ci/check_python.py` | Locked Ruff lint and format check across all tracked Python files. |
| `backend-tests` | `backend_required == 'true'` | `uv sync --group test`<br>`python scripts/semantic/check_consistency.py`<br>`python -m pytest backend/tests services/translator-runtime/tests services/semantic-runtime/tests --junitxml=...`<br>`python -m pytest backend/tests/semantic -m real_mongo -q`<br>`python scripts/semantic/report_readiness.py` | Runs consistency guard, backend/translator/semantic tests, live MongoDB 7 invariants, and uploads JUnit-driven readiness report. |
| `frontend` | `frontend_required == 'true'` | `pnpm --dir frontend run check`<br>`python3 scripts/ci/check_ui_debt.py`<br>`pnpm --dir frontend run typecheck`<br>`pnpm --dir frontend run build` | Biome lint/format, UI debt ratchet guard (`frontend/ui-debt-baseline.json`), TypeScript project reference typecheck (`tsc -b`), and Vite production bundle. |
| `ui-smoke` | `ui_required == 'true'` | `playwright install --with-deps chromium`<br>`pnpm --dir frontend run test:e2e` | Runs Playwright E2E, `ui-ux-overhaul.spec.ts`, and automated UX geometry invariants (`ux-audit-semantic.spec.ts`, `ux-audit-pages.spec.ts`) across Desktop (1440px) and Mobile (375px). |
| `ci-gate` | `always()` after all jobs | `python scripts/ci/assert_gate.py` | Evaluates results against change requirements. Ensures required jobs succeeded and skips were intentional. |

---

## 4. Local Command Reproduction

To verify changes locally before pushing:

### Backend (Python)
```bash
# Lint and format check
uv run --project backend python scripts/ci/check_python.py

# Semantic registry & route consistency guard
uv run --project backend python scripts/semantic/check_consistency.py

# Test suite execution (non-model + live MongoDB lane)
uv run --project backend python -m pytest backend/tests services/translator-runtime/tests services/semantic-runtime/tests
uv run --project backend python -m pytest backend/tests/semantic -m real_mongo -q

# Real-data quality gate on exported records (DQ-01..DQ-15)
uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> --manifest <manifest.json>
```

### Frontend (React / TypeScript)
```bash
# Biome code quality check & UI debt ratchet guard
pnpm --dir frontend run check
python scripts/ci/check_ui_debt.py

# TypeScript project references typecheck
pnpm --dir frontend run typecheck

# Production build validation
pnpm --dir frontend run build

# Playwright smoke tests (all specs)
pnpm --dir frontend run test:e2e

# Targeted UX/UI geometry audit (Semantic Lab stress + 13 routes)
pnpm --dir frontend run test:ux-audit
```

### Documentation & Routes
```bash
python scripts/check_docs.py
python scripts/generate_api_routes.py --check
```

---

## 5. CI Guardian & Repair Protocol

When interacting with CI:
1. **Inspect Run by Commit SHA**:
   ```powershell
   gh run list --workflow ci.yml --commit (git rev-parse HEAD).Trim() --limit 5
   ```
2. **Review Failed Logs**:
   ```powershell
   gh run view <RUN_ID> --log-failed
   ```
3. **Autonomous Repair Budget**: Up to 3 self-correction iterations per issue following TDD principles.
4. **Integrity Rule**: Never bypass CI gate checks via `continue-on-error: true` or synthetic passes.
