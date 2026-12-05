# Semantic Feature Extraction — Implementation Ledger

> Authoritative progress tracker for the Semantic Feature Extraction subsystem (`SF-000` -> `SF-702`) and Audit Fixes (`AF-01` -> `AF-17`).
> Principle: `Verified` applies only when all acceptance criteria pass; synthetic/mock-only checks are marked `Verified (synthetic only)`, `Verified (tooling)`, or `Partial: contract-verified, model-unverified`.

---

## Baseline & Environment (`SF-000`)

- **Base commit**: `dedc05c` (`main`, local tag `sf-baseline`; semantic branch merged through `126a133`, commit range `dedc05c..126a133` with local-only tags `sf-baseline`, `sf-phase-0-verified`..`sf-phase-5-verified`, `sf-phase-7-release-candidate` — not pushed to `origin`, plus audit fixes `AF-01` onward)
- **Recommended `SEMANTIC_PROFILE`**: `gpu6` (NVIDIA GeForce GTX 1660 Ti, 6144 MiB VRAM, Windows x86_64)
- **Baseline checks on `main` @ `dedc05c`**:
  - `check_python.py`: 283 files clean
  - `pytest backend/tests services/translator-runtime/tests`: 406 passed, 2 skipped
  - `verify_indexes.py`: all mandatory indexes verified
  - `check_docs.py`: PASS (`ai-context.md` ~2310/2400 tokens)
  - `generate_api_routes.py --check`: OK (249 routes)
  - `frontend`: `biome check` 0 errors, `tsc -b` 0 errors, `vite build` succeeded
  - Real library scale (read-only): 2,864 mangas, 2,469 chapters, 64,014 pages

---

## Audit Fixes Ledger (`AF-01` -> `AF-17`)

| ID | Pri | Work | Status | Evidence |
|---|---|---|---|---|
| AF-01 | P0 | `FeatureStore` atomic reclaim (`staged`/`rejected`) + active chunk lease guard | Verified | `b81f307`: `pytest -k "feature_store or executor or failure_injection"` `10 passed` + repro `2 passed` |
| AF-02 | P0 | Async `fence_check` at CAS flip time & `held` writes | Verified | `f6d2450`: `pytest` `15 passed` (incl. 3 verbatim repro tests) |
| AF-03 | P0 | Wire `SemanticGpuLock` (ttl/3 heartbeat) + subprocess GPU lock | Verified | `6f274f2`: `pytest -k "gpu_lock or subprocess_stage or executor"` `15 passed` |
| AF-04 | P0 | `sf_stage_runs` unified `state` schema + migration (`up/down/dry_run`) | Verified | `a61607e`: `pytest` `8 passed`, `verify_indexes.py` healthy |
| AF-05 | P0 | Zero-orphan `held` -> `sf_hitl_items`, `hitl_max_open` overflow flag, T1A/T1B routing | Verified | `b20f05b`: `pytest` `9 passed` |
| AF-06 | P0 | `vlm.page` 07B evidence-first schema, 25-entity cap, real MANGO-lite panel loop | Verified | `9b9aa25`: `pytest` `7 passed` |
| AF-07 | P0 | `qa.vlm_consistency` full 07D §4 (`chr.pose` producer-consumer, quote/count, 3-part rule) | Verified | `c1a7048`: `pytest` `10 passed` (10-trap recall `>= 0.90`) |
| AF-08 | P0 | ONNX `yolo_layout` & `manga_ocr` handlers; honest `chr.gaze` `NOT_IMPLEMENTED:gazelle_handler` | Verified (handler contracts) | `0b96c39`: `pytest` `26 passed`; real weights for `manga109_yolo`/`manga_ocr_base` not installed yet |
| AF-09 | P0 | JUnit XML (`xunit2`) driven `report_readiness.py` + `UNVERIFIED_BY_TEST` guard | Verified | `2e91c64`: `test_report_readiness_junit` `2 passed`; `readiness-report.md` rebuilt from `181 passed` + `2 passed, 5 skipped` `@model` |
| AF-10 | P0 | Align ledgers with `03_LEDGER_CORRECTIONS.md` + Bằng chứng model thật | Verified | `cee9303`: updated `docs/semantic/ledger.md` + roadmap ledger |
| AF-11 | P2 | Restore LF EOL on 3 backend files | Verified | `db22e2c`: `chapter_service.py`, `content_deletion_service.py`, `pyproject.toml` normalized (+49/+10/+14 vs `-w` identical) |
| AF-12 | P2 | `split` (`calibration`/`evaluation`) isolation on `sf_labels` & `sf_golden_labels` | Verified | `99d44dd`: `splits.py`, `m_20261205_semantic_label_split.py`, `pytest` `17 passed`, `315 routes` synced |
| AF-13 | P2 | Document `seq.reid` greedy cosine + anti-poisoning test | Verified | `489b33a`: `adr-002` + `stage-catalog.md` + `test_seq_reid.py` `2 passed` |
| AF-14 | P2 | Real standalone MongoDB 7 test lane (`@pytest.mark.real_mongo` + CI `mongo:7`) | Verified | `13686fc`: `test_real_mongo_invariants.py` + `ci.yml` (`7 passed, 0 skipped` on live MongoDB) |
| AF-15 | P2 | Cite `dedc05c..126a133` alongside local `sf-*` tags in docs/runbook | Verified | `a0df6de`: `operational-runbook.md` + `ledger.md` updated |
| AF-16 | P2 | `docs/semantic/failure-injection-matrix.md` + missing FI scenarios (#1/#5/#9/#10) | Verified | `a8009cc`: `test_failure_injection_matrix.py` `4 passed`, `test_executor.py` `3 passed` |
| AF-17 | P2 | `VlmBackend._generate_structured` private + AST privacy gate test | Verified | `0ea1f59`: `test_vlm_privacy_gate_ast_guard.py` + VLM suite `12 passed` |

---

## Phase 0 — Foundation

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-000 | P0 | Baseline, `ENV_PROBE.md`, plan/research copy | Verified | `probe_env.py` -> `gpu6`; baseline `406 passed, 2 skipped`; `check_python.py` clean | N/A (CPU/infra) |
| SF-001 | P0 | `SEMANTIC_*` config, dependencies, `.gitignore`, canonical schemas | Verified | `pytest -k semantic_config` `3 passed`; `uv lock` + `check_python.py` clean | N/A |
| SF-002 | P0 | Stage registry + model registry + honest capabilities evaluator | Verified | `pytest -k "registry or capabilities"` `6 passed`; 41 stages acyclic; `sources.md` verified | N/A |
| SF-003 | P0 | MongoDB `sf_*` indexes + migration (`up/down/dry-run`) + backup check | Verified | `pytest -k "semantic_migration or backup_metadata"` passed; real Mongo lane added in `AF-14` | N/A |
| SF-004 | P0 | Identity, `canonical_json`, `idempotency_key`, `sequence_digest`, `vector_id` | Verified | `pytest -k idempotency` `6 passed` (incl. Hypothesis property tests) | N/A |
| SF-005 | P0 | `ArtifactStore`, `VectorStore` (`InMemory` + `Lance`), `FeatureStore` (WAP/CAS), `reconcile_vectors.py` | Verified (post-AF-01, AF-02) | Audit `F-01`/`F-02` fixed in `b81f307` & `f6d2450`; `15 passed` incl. repro tests | N/A |
| SF-006 | P0 | Synthetic fixtures (`synthetic_pages.py`, `groundtruth.py`, `fake_models.py`, `fake_vlm.py`) | Verified | `pytest -k synthetic_fixtures` `4 passed` | N/A |
| SF-007 | P0 | Deletion cascade (`cascade.py`) + hooks in deletion/chapter/manga services | Verified | `pytest` `26 passed` (`test_semantic_cascade` + deletion regressions) | N/A |
| SF-008 | P1 | Docs skeleton (`adr-002`, `operational-runbook`, `stage-catalog`, `sources`, `vision-model-licenses`) | Verified | `python scripts/check_docs.py` passed | N/A |
| SF-009 | P0 | Router skeleton (`/capabilities`, `/stages`, 503 guard) + nav/route shell | Verified | `pytest -k semantic_api` `2 passed`; `generate_api_routes.py --check` OK | N/A |
| SF-010 | P0 | ARQ `arq:semantic` worker + `gpu_lock` + `recover_stuck_chunks` + Phase 0 Gate | Verified (post-AF-03) | Audit `F-03` fixed in `6f274f2`: `SemanticGpuLock.hold` + `ttl_ms/3` heartbeat wired (`15 passed`) | N/A |

## Phase 1 — Curation & Page Selection

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-100 | P0 | `cur.t1_stats` | Verified | `U:passed(5)` (synthetic bomb/corrupt/bimodal/determinism) | N/A (CPU exact) |
| SF-101 | P0 | `cur.t1_dedup` | Verified | `U:passed(3)` (BK-tree==brute on 2000 hashes; doc_freq/edge vs flashback) | N/A (CPU exact) |
| SF-102 | P0 | Thresholds config + `what_if` | Verified | `pytest -k thresholds` `2 passed` | N/A |
| SF-103 | P0 | `cur.t2_layout` (V3 adapter) | Verified | `U:passed(3)` (synthetic + V3 SHA guard, `degraded:heuristic` without `manga109_yolo`) | None (`manga109_yolo` not installed; heuristic fallback verified) |
| SF-104 | P0 | `cur.t2_ocr_lexicon` (gated OCR + regex) | Verified | `U:passed(3)` (0 OCR calls on mid-chapter narrative; EN/VI scanlation rules) | CPU RapidOCR + regex |
| SF-105 | P0 | `cur.t3_fusion` + `CurationService` + overrides | Verified | `I:passed(5)` across `test_curation_fusion_and_service` + `test_curation_api` | N/A (rules) |
| SF-106 | P0 | Curation background task + API endpoints | Verified | `I:passed(5)` (`curation_api`), 503/409/422, no `object_key` leak | N/A |
| SF-107 | P0 | `calibrate_curation.py` + `calibration-log.md` | Verified (tooling) | `pytest -k calibrate_curation` passed; CLI `--sample 200 --dry-run` ran on real library | Tooling only (0 human labels yet) |
| SF-110 | P0 | Selection DSL + deterministic resolver + eligibility invariant | Verified | `pytest -k selection_resolver` `6 passed` (`< 1.5s` / 5,000 pages) | N/A |
| SF-111 | P0 | Page sets CRUD + freeze + algebra + cascade counts | Verified | `pytest -k page_sets` passed (`409 SET_FROZEN`, union/intersect/diff) | N/A |
| SF-112 | P0 | Frontend Tab 1: Curation UI | Verified | `biome check`, `tsc -b`, `vite build` passed | N/A (FE) |
| SF-113 | P0 | Frontend Tab 2: Virtualized Page Selection UI | Verified | Playwright `semantic-lab.spec.ts` desktop 1440px & mobile 375px passed | N/A (FE) |
| SF-114 | P1 | Frontend Review Queue (`sf_labels`) | Verified | Playwright `semantic-lab.spec.ts` K/X shortcuts & label persistence | N/A (FE) |
| SF-115 | P0 | Frontend E2E + A11y + Responsive (Tabs 1-2) | Verified | Playwright `semantic-lab.spec.ts` desktop & mobile passed | N/A (FE) |
| SF-116 | P0 | Phase 1 Gate | Partial: gate kỹ thuật xanh; hiệu chuẩn nhãn thật `Deferred(user)` | Python/DB/Docs/FE/E2E gates green; real-library `calibrate_curation.py --sample 200 --dry-run` (`cal-cb928cba580e`); needs >=100 user labels (`UP-02`) | N/A (`0/100` human labels -> `UP-02`) |

## Phase 2 — Orchestrator + Bundle + CPU Features

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-211 | P0 | QA foundation (`q` contract, calibration math, gate skeleton) | Verified | `pytest -k "qa_contract or calibration"` passed (`n=2000` oracle `ECE < 0.04`) | N/A (synthetic oracle) |
| SF-200 | P0 | Stage-major DAG planner + reuse + cost estimator | Verified | `pytest -k planner` `3 passed` | N/A |
| SF-201 | P0 | Chunk-lease CAS executor + fencing + WAP + SSE | Verified (post-AF-01..AF-05) | Audit `F-01..F-05` fixed (`b81f307`, `f6d2450`, `6f274f2`, `a61607e`, `b20f05b`); executor & soak tests green | N/A |
| SF-202 | P0 | Isolated subprocess runtime (`services/semantic-runtime`) | Verified | `pytest services/semantic-runtime/tests backend/tests/semantic/integration/test_subprocess_stage.py` passed | N/A |
| SF-203 | P0 | `bun.normalize`, `bun.layout`, `bun.order` | Partial: contract-verified, model-unverified | `AF-08` (`0b96c39`) wired ONNX `yolo_layout` (`U:passed(1), C:passed(3)`) + fallback; IoU & XY-cut order verified on synthetics | `M:skipped(MODEL_NOT_INSTALLED: manga109_yolo)` |
| SF-204 | P0 | `txt.ocr` | Partial: contract-verified, model-unverified | `AF-08` (`0b96c39`) wired `manga_ocr` handler (`U:passed(2), C:passed(3)`); EN/VI RapidOCR & V3 reuse pass | `M:skipped(MODEL_NOT_INSTALLED: manga_ocr_base)` |
| SF-205 | P0 | `bun.layers` | Verified (synthetic only) | `U:passed(2)` (`512x512` simulation oracle, 4 content-addressed layer artifacts) | N/A (CPU lite) |
| SF-206 | P0 | `bun.links`, `bun.assemble` | Partial: contract-verified, model-unverified | `AF-05`/`AF-08` verified `text_to_speaker` with synthetic entities & `bun.assemble` 5 invariants | Depends on `manga109_yolo` for real entities |
| SF-207 | P0 | `vis.tone_motion` | Verified (synthetic only) | `U:passed(1), P:passed(1)` (64-d vector, FFT, Structure Tensor `RCI > 0.80`) | N/A (CPU exact) |
| SF-208 | P0 | `txt.bubble_type`, `txt.sfx` | Verified (synthetic only) | `U:passed(2), P:passed(1)` (`txt.sfx` `manga_ocr` handler wired in `AF-08`; `gloss=None` without dict) | Tier-1 `manga_ocr_base` not installed |
| SF-209 | P1 | `cin.action_lines`, `cin.pacing`, `cin.shot_angle` | Verified (synthetic only) | `U:passed(3), C:passed(2), P:passed(1)` (Hypothesis PPS monotonicity; honest `unavailable` without entities/tags) | `cin.shot_angle` `tag_mapped` fallback verified on synthetics |
| SF-210 | P0 | Page Record assembler + query endpoints + JSONL export + stale | Verified | `pytest -k "record or export or stale"` `6 passed` | N/A |
| SF-212 | P0 | Frontend Tabs 3-5 + Exports | Verified | `biome check`, `tsc -b`, `vite build` clean | N/A (FE) |
| SF-213 | P0 | Frontend E2E + A11y + Responsive (Tabs 3-5) | Verified | Playwright `semantic-lab.spec.ts` desktop & mobile passed | N/A (FE) |
| SF-214 | P2 | `cur.t4_spread` | Verified | `U:passed(1), P:passed(1)` (flag-only detection) | N/A (CPU heuristic) |
| SF-215 | P0 | Phase 2 Gate | Verified (post-AF-01, AF-16; CPU-only) | 210-page soak (`phase2_soak`), `smoke_phase2.py` (`96/96` units, 100% reuse), and all 10 failure-injection scenarios (`failure-injection-matrix.md` + `test_failure_injection_matrix.py` `4 passed` + `test_executor.py` `3 passed`) | CPU-only run (`manga109_yolo`/`manga_ocr_base` absent -> handler contracts verified) |

## Phase 3 — GPU Encoders & Tagging

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-300 | P0 | Model manager + `install_models.py` + VRAM probe | Verified | `pytest -k model_manager` passed + real `wd_swinv2_v3` & `dwpose_onnx` manifests verified | Real manifests on disk (`wd_swinv2_v3`, `dwpose_onnx`) |
| SF-301 | P1 | `cur.t2_zeroshot` | Partial: contract-verified, model-unverified | `U:passed(2), C:passed(1)` (prompts, margin, fusion `signals_missing:["zeroshot"]`) | `M:skipped(MODEL_NOT_INSTALLED: siglip2_so400m_naflex)` |
| SF-302 | P0 | `vis.siglip2`, `vis.dino`, `vis.fused` | Partial: contract-verified, model-unverified | Batch/NaN contract & `LanceVectorStore` roundtrip pass | `M:skipped(MODEL_NOT_INSTALLED: siglip2_so400m_naflex/dinov2_vitl14_reg)` |
| SF-303 | P1 | `txt.embed`, `txt.affect` | Partial (`txt.affect` Verified) | `txt.affect` rules pass; `txt.embed` contract passes (`C`/`U`) | `M:skipped(MODEL_NOT_INSTALLED: bge_m3)` |
| SF-304 | P0 | `ctx.tags` | Verified (real ONNX smoke + preproc contract) | `C:passed(2)` (`wd_preproc_contract`) + `M:passed(1)` (`test_ctx_tags_real_wd_swinv2_v3_onnx_end_to_end`) | **YES**: `M:passed(1)` real `wd_swinv2_v3` ONNX |
| SF-305 | P1 | `chr.pose`, `chr.gaze`, `chr.emotion_manpu` | Partial | `chr.pose` ONNX smoke passed (`M:passed(1)`) & `AF-07` aligned keys; `chr.gaze` `NOT_IMPLEMENTED:gazelle_handler` (`AF-08`); `chr.emotion_manpu` `tag_mapped` (uncalibrated) | **YES for `chr.pose`**: `M:passed(1)` `dwpose_onnx`; None for `chr.gaze` / `emotion_manpu` |
| SF-306 | P1 | `/search` + Similar/Compare UI | Verified | `/search` API + `SimilarGrid`/`ComparePages` E2E passed on synthetic/mock vectors | Tested on in-memory/LanceDB test vectors |
| SF-308 | P0 | Phase 3 Gate | Partial | Only 2/5 GPU encoders (`wd_swinv2_v3`, `dwpose_onnx`) verified locally; `siglip2`/`dinov2`/`bge_m3` & real GPU baseline pending `UP-01` | Partial (`2/5`: `ctx.tags`, `chr.pose`) |

## Phase 4 — VLM & Full QA Gate

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-400 | P0 | VLM backends + 2-layer privacy gate | Verified (post-AF-17 AST guard) | `0ea1f59`: `_generate_structured` private + `test_vlm_privacy_gate_ast_guard.py` + 2-layer opt-in + HTTP spy = 0 | N/A (privacy gate + HTTP spy) |
| SF-401 | P0 | `vlm.page` | Partial | `AF-06` (`9b9aa25`) fixed 07B evidence-first schema, 25-entity cap & MANGO-lite panel loop (`U:passed(4)`), `HELD` enforced | `FakeVlmBackend` only; real Gemini pilot pending `UP-05` |
| SF-402 | P0 | `qa.vlm_consistency` | Verified (post-AF-07) | `c1a7048`: `chr.pose` producer-consumer contract + `qa_policy.consistency.*` + `QUOTE_MISMATCH`/`COUNT_MISMATCH` + 3-part rule (`U:passed(7)`, 10-trap recall `>=0.90`) | Synthetic oracle + `FakeVlm` payloads |
| SF-403 | P0 | Full QA Gate + HITL service | Verified (post-AF-05) | `b20f05b`: zero-orphan `held`->`sf_hitl_items`, `hitl_max_open` overflow flag, T1A/T1B routing (`9 passed`) | Synthetic/in-memory |
| SF-404 | P0 | Calibration fit + PSI drift lock + surgical backfill | Verified (synthetic only) | Numeric oracles (`ECE <= 0.05`), 10-bin PSI lock & override (`test_psi_and_calibration_fit`) | Real human calibration pending `UP-02/03` |
| SF-405 | P1 | `rag.page_doc` | Verified | `U:passed(1)` deterministic `doc_text` excluding `contradicted`/`held` claims | N/A |
| SF-406 | P0 | Frontend Quality Review + QA Overview | Verified | `biome`/`tsc`/`vite build` + Playwright `QaOverview`/`HitlQueue` desktop & mobile passed | N/A (FE) |
| SF-407 | P0 | Golden set builder + canary/release eval + metric oracles | Verified (tooling) | All `11 §8` numeric oracles + GoldenService split/L1-L3/kappa tooling passed (`baselines.md`) | Tooling only (real golden labels pending `UP-03`) |
| SF-408 | P0 | Phase 4 Gate | Partial | `AF-05..AF-07` fixed code/schema/HITL gaps; real calibration & VLM baseline `Deferred(user)` (`UP-02/03/05`) | Fake VLM + synthetic labels |

## Phase 5 — Sequence & Narrative

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-500 | P1 | `SequenceExecutor` + context policy | Verified | `pytest -k sequence_executor` passed (`window`/`chapter`/`selected_only`, `context_complete`) | N/A |
| SF-501 | P1 | `seq.reid` | Verified (synthetic only, experimental) | `489b33a`: greedy cosine + hard same-panel cannot-link (`violations=0`, `mode="experimental"`) + Bank anti-poisoning test (`U:passed(2)`) | `unavailable` without `dinov2_vitl14_reg` |
| SF-502 | P1 | `seq.scene` | Verified | `U:passed(1)` DP segmentation `L_min=2`, `mode="dp_heuristic"` | N/A (heuristic) |
| SF-503 | P1 | `seq.mnkg` + graph indexes + `/graph/*` | Verified | `U:passed(2)` + `test_semantic_cascade` (`sf_graph_nodes`/`sf_graph_edges`, `/graph/{characters,neighbors}`) | N/A |
| SF-504 | P2 | `seq.coref` | Partial | `U:passed(1)` (`W=2` sliding window on mock `vlm.page` + `seq.reid`) | Depends on `vlm.page` real pilot (`UP-05`) |
| SF-505 | P2 | `seq.flashback` | Verified (synthetic only) | `U:passed(1)` dark gutter + tone shift + bilingual cue rules | N/A (heuristic + synthetic) |
| SF-506 | P2 | Frontend Graph/Character Explorer | Verified | Playwright `GraphExplorer` desktop & mobile passed | N/A (FE) |
| SF-507 | P1 | Phase 5 Gate | Partial | Sequence pipeline & MNKG UI work cleanly on synthetic data; L3 Re-ID benchmark & real VLM coref pending `UP-03/05` | Synthetic only |

## Phase 6 — Advanced & Hardening

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-600 | P2 | `cin.depth` | Partial: contract-verified, model-unverified | `U:passed(1)` handler + NC policy check (`NC_MODEL_POLICY_BLOCKED`) pass | `MODEL_NOT_INSTALLED: depth_anything_v2_small` |
| SF-601 | P2 | `cin.transition` | Verified (synthetic only) | `U:passed(1)` McCloud 6-class heuristic | None (no real `vis.siglip2`) |
| SF-602 | P2 | `qa.grounding` | Partial: contract-verified, model-unverified | `U:passed(1)` ablation check (`LOW_VISUAL_SENSITIVITY`) on synthetic inputs | `MODEL_NOT_INSTALLED: siglip2_so400m_naflex` |
| SF-603 | P2 | `seq.memory` | Partial | `U:passed(1)` 4-tier hierarchical memory builder on mock upstream | Depends on `vlm.page` / `seq.coref` (`UP-05`) |
| SF-604 | P2 | Hybrid RRF search | Verified (synthetic only) | `pytest -k semantic_search` `2 passed` | Tested on synthetic vectors/graph |
| SF-605 | P2 | Linear heads trainer (`shot_angle`/`bubble`) | Deferred (user) | Tooling verified (`train_linear_heads.py` enforces `>=300` human labels) | Awaits `>=300` human labels |
| SF-606 | P2 | PCA-whitening / MRL 256-d | Verified | `pytest -k test_sf606` passed (`cosine delta < 0.08`) | Synthetic vectors |
| SF-607 | P2 | Active testing (`LURE`) | Verified | `pytest -k test_sf607` passed | Numeric oracle |
| SF-608 | P2 | OpenLineage JSONL exporter | Verified | `pytest -k test_sf608` passed | N/A |
| SF-609 | P2 | Feature-flagged `MangaReaderPage` overlay | Verified | Default OFF = 0 `/api/semantic/*` calls; Playwright E2E passed | N/A (FE) |
| SF-610 | P2 | DuckDB/Parquet export + index tuning | Deferred (user) | Parquet export + Qdrant spec verified (`test_sf610`); Qdrant cluster deferred until `>1M` pages | N/A |

## Phase 7 — Release & Honest Release Gate (`SF-702`)

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-700 | P0 | Docs synchronization + runbook + CHANGELOG | Verified | `check_docs.py` PASS (`ai-context` 2371/2400), `generate_api_routes.py --check` PASS (`315 routes`), `failure-injection-matrix.md`, `readiness-report.md` JUnit-driven | N/A |
| SF-701 | P0 | Full regression + soak on real library | Partial (user re-run `soak_release.py` pending `UP-04`) | Post-`AF-17` local gate (`6bfdb2b`): `check_python` 509 clean, semantic+runtimes `207 passed, 14 deselected`, `@model` `2 passed, 5 skipped`, `@real_mongo` `7 passed`, legacy `412 passed, 2 skipped`, `verify_indexes` OK, FE `check`/`typecheck`/`build` + Playwright `66 passed` | `wd_swinv2_v3` & `dwpose_onnx` only |
| SF-702 | P0 | Release Gate (`11 §12`) | **Chưa đạt** | Structural & audit fixes (`AF-01..AF-17`) complete and local-verified, but fails full Release Gate Criteria #1 (`Partial` without remaining models) and #5 (user calibration/baseline labels `Deferred(user)`) | Partial (`2/5` GPU models) |

### Release Gate Breakdown (`03 §3` / `11 §12`)

| # | Criterion | Status | Notes |
|---|---|---|---|
| 1 | All P0/P1 `Verified` | **Fail (`Partial`)** | `AF-01..AF-17` fixed code/readiness/audit gaps; `SF-203/204/206/301/302/303/305/308/401/408` remain `Partial` until models/labels run |
| 2 | Command gate green (local) | **Pass** | `509` Python clean, `207+2+7+412` pytest pass (`5` `@model` skipped for missing weights), FE build + `66` Playwright pass locally |
| 3 | Honest JUnit-driven readiness | **Pass (post-AF-09 `2e91c64`)** | `readiness-report.md` generated strictly from executed JUnit XML (`semantic-main-junit.xml`, `semantic-model-junit.xml`) |
| 4 | Vertical slice + 100% reuse + export on real manga | **User re-verify (`UP-04`)** | Prior run reported `soak_release.py --pages 1020`; user should re-run after `install_models.py` |
| 5 | Curation criteria + `07D §9` baselines on user labels | **Deferred (user)** | Requires >=100 curation labels (`UP-02`) and golden L1-L3 labels (`UP-03`) |
| 6 | Safety (no unintended outbound HTTP, no secrets/weights in git, cascade, up/down migrations) | **Pass (`AF-11`, `AF-17`)** | `_generate_structured` private + AST guard, HTTP spy=0, LF restored (`db22e2c`), clean `git status` |
| 7 | Complete docs matching code | **Pass** | Updated across `AF-03..AF-17` (`check_docs.py` & `api-routes.md` green) |
| 8 | Operational runbook | **Pass** | Covers `held` orphans, `SemanticGpuLock`, `AF-08` handlers, `AF-15` commit range, `AF-16` failure matrix |
