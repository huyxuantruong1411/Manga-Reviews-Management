# ADR-002: Semantic Feature Extraction Architecture

> **Status**: Accepted — Release Candidate (Phases 0–7 Implemented & Locally Verified)  
> **Hardware Target**: Personal Windows workstation (`gpu6`: GTX 1660 Ti 6 GB VRAM) + CPU/External VLM fallback  
> **Supersedes / Extends**: Extends Vision Pipeline V3 and ADR-001 isolated runtime pattern without altering legacy modules.

---

## 1. Context & Problem Statement

The existing system provides Vision Pipeline V3 (panel/balloon detection, RapidOCR, Kovanen reading order, spaCy lemmas) for lexical search. It lacks:
- Multi-tier curation to prevent scanlation credits, translator notes, blanks, and duplicates from entering downstream feature extraction.
- Flexible, deterministic multi-manga / multi-chapter page selection and reusable Page Sets.
- Versioned, idempotent, content-addressed feature storage across visual, textual, character, cinematic, VLM, and narrative sequence scopes.
- Quality assurance (calibration, Top-K late commitment, cross-modal VLM verification, PSI drift locking, and HITL review).

## 2. Key Architectural Decisions (D01–D20)

| ID | Decision | Rationale |
|---|---|---|
| **D01** | Separate `sf_page_curation` (`ELIGIBLE/REVIEW/EXCLUDED_*`) from page selection; enforce eligibility at resolver, job API, and worker | Prevents scanlation noise from polluting embeddings/VLM while remaining non-destructive to `pages/*` |
| **D02** | Separate `page` vs `sequence` scopes + `context_policy` (`none | window(W=2) | full_chapter`) | Allows arbitrary non-contiguous user selection while preserving chapter context for `seq.*` |
| **D03** | Build `Page Bundle v1 (Lite)` from Vision V3 + CPU layers with explicit `missing_components` | Reuses V3 safely and never fabricates missing faces/bodies/tails |
| **D04** | Stage-major scheduling with chunk-level CAS leases (`16-64` pages) | Loads one heavy model per stage batch on 6 GB VRAM instead of thrashing per page |
| **D05** | Isolated `services/semantic-runtime/` subprocess venv via JSONL envelope | Prevents Windows DLL collisions across `torch`, `onnxruntime`, `opencv`, and `paddle` |
| **D06** | `idempotency_key` + immutable `sf_features` + CAS `sf_feature_heads` (6-step WAP) | Standalone MongoDB has no multi-document transactions |
| **D07** | MongoDB (JSON/metadata), MinIO `semantic/*` (derived artifacts), LanceDB embedded (vectors) | Keeps documents <16 MB and avoids extra server processes |
| **D08** | Abstract `VectorStore` protocol with `LanceVectorStore` + `InMemoryVectorStore` | Enables hermetic CI tests and future Qdrant upgrade if scale exceeds ~25M vectors |
| **D09** | Narrative Knowledge Graph (MNKG) in MongoDB (`sf_graph_nodes/edges`, `$graphLookup`) | Fits personal library scale without requiring Neo4j |
| **D10** | Hard `license_class` gating (`SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false` default) | Respects Apache-2.0/MIT defaults and excludes CC-BY-NC-ND models such as EmoNet |
| **D11** | Pluggable VLM backends (`off` default) + 2-layer opt-in (`SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD` + UI confirm) | Protects copyrighted manga pages and user privacy |
| **D12** | Omit million-page infrastructure (Iceberg, Dagster, Temporal, Ray, vLLM/FP8 on Windows) | Right-sized for <1M pages and Windows GTX 1660 Ti |
| **D13** | Honest capability gating (`GET /api/semantic/capabilities`) with explicit `mode` and `unavailable` | Eliminates synthetic/mock false-readiness |
| **D14** | Transparent rule-based curation fusion initially; gated Logistic Regression after >=200 human labels | Operates immediately with zero labels and supports iterative calibration |
| **D15** | Store normalized `[0, 1]` coordinates + `(orig_w, orig_h)` | Compatible with Vision V3; converts to pixel or `[0, 1000]` at export |
| **D16** | Non-destructive spread detection (`cur.t4_spread` flags `NATIVE_SPREAD` without mutating images) | Preserves Bronze raw scans |
| **D17** | Per-element `q` quality contract; immutable `payload`, append-only `quality_history[]` | Supports re-calibration without recomputing expensive model outputs |
| **D18** | 4-tier QA Gate (`T0 / T0_UNCALIBRATED / HELD / T1A / T1B / T2_HITL`) | Ensures no unverified VLM claim enters `published` |
| **D19** | Late commitment via Top-K hypotheses (`txt.ocr`, `bun.order`, `bun.links`, conservative `seq.reid` bank) | Mitigates cascading front-end errors |
| **D20** | Calibration -> CRC/PSI drift lock + scaled Neyman golden set (~300 pages) + canary/subgroup gate | Prevents silent quality drift across color/webtoon/classic manga shifts |

---

## 3. Execution Ledger & Re-ID Decisions

- **`sf_stage_runs` Schema (`AF-04`)**: Every execution ledger document writes `state` (valid set: `PENDING`, `IN_FLIGHT`, `RETRYABLE_FAILED`, `QUARANTINED_DLQ`, `STAGED`, `SUCCEEDED`, `SKIPPED`, `FAILED` for non-retryable data errors) along with `lease_until`, `heartbeat_ts`, `fencing_token`, `attempt`, `error{code,message,retryable}`, `timings`, and `feature_id`, matching indexes `(state, lease_until)` and `(job_id, stage_key, state)`. Readers retain 1-version legacy `status` fallback; migration `m_20261205_semantic_ledger_state.py` renames `status -> state` bi-directionally.
- **`seq.reid` Clustering Algorithm (`AF-13`)**: Currently implemented as **greedy cosine + hard same-panel cannot-link (`experimental`)** rather than `HDBSCAN`. Bank admission requires both `best_sim >= merge_threshold` (`0.80`) and `best_sim - second_sim >= margin_threshold` (`0.05`) so ambiguous or low-similarity exemplars remain isolated and never poison existing character cluster centroids.
