# Semantic Feature Extraction — Implementation Ledger

> Authoritative progress tracker for the Semantic Feature Extraction subsystem (`SF-000` -> `SF-702`), Audit Fixes (`AF-01` -> `AF-17`), Post-Audit Upgrades (`UP-01` -> `UP-11`), and Audit v4 Upgrades (`NX-01` -> `NX-10`).
> Principle: `Verified` applies only when all acceptance criteria pass; synthetic/mock-only checks are marked `Verified (synthetic only)`, `Verified (tooling)`, or `Partial: contract-verified, model-unverified`.

---

## Baseline & Environment (`SF-000`)

- **Base commit**: `dedc05c` (`main`, tag `sf-baseline`; semantic branch merged through `126a133`, commit range `dedc05c..126a133` with tags `sf-baseline`, `sf-phase-0-verified`..`sf-phase-5-verified`, `sf-phase-7-release-candidate`, plus audit fixes `AF-01`..`AF-17` and post-audit upgrades `UP-01`..`UP-11`)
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

### Post-Audit Upgrade Roadmap (`UP-01` -> `UP-11`)

| ID | Focus | Decision / Scope | Status | Evidence |
|---|---|---|---|---|
| UP-01 | Permissive models (8/8) + GPU runtime | Install all 8 permissive checkpoints (`SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false`); CUDA `torch==2.6.0+cu124` in `services/semantic-runtime/.venv` | **Verified** | `pytest -m model` `12 passed, 0 skipped`; `bench_gpu_models.py` 8/8 on GTX 1660 Ti (`179-2205 MB` VRAM) |
| UP-02 | Curation threshold calibration (`>=100` labels, `>=30` junk) | `calibrate_curation.py --sample 200 --dry-run` executed cleanly; `sf_labels=0` -> never synthesize fake labels | **Deferred (user)** | `cal-e34f69d4629f`: `sample_size=198`, `excluded_or_review_ratio=0.1313`, `n_labels=0` |
| UP-03 | Golden set `L1-L3` (~300p) & release baseline `07D §9` | Dry-run stratified generator `build_golden_set.py --dry-run` verified; `sf_golden_splits=0`, `sf_golden_labels=0` -> awaits human labels | **Deferred (user)** | `golden_preview.json`: `split_id=gold-f3cf17dd0f`, `200/203` pages, `unseen_authors=1`, `persisted=false` |
| UP-04 | 30-page character A/B + 1,020-page release soak | Read-only prod snapshot -> `InMemoryAsyncDB` (`0` prod writes) | **Verified** | `ab_char_30.json`: 80 links (`78.75%` to character), 109 entities, 83 clusters, 0 violations; `soak_release.py --pages 1020`: 1020 T1 ok, 102/102 slice reuse (`0` fail) |
| UP-05 | VLM pilot & `qa.vlm_consistency` ablation (`FakeVlmBackend` offline; Gemini opt-in Off) | Privacy policy enforced (`SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD=false`, `vlm_backend="off"`); offline 30p contradiction ablation harness verified | **Verified (offline harness; Gemini opt-in Off by policy)** | `vlm_pilot_fake.json`: `30/30` schema valid, `10/10` trap catch (`1.0`), `20` promoted / `10` held (`10` HITL), `est_usd_cost=$0.0`, `prod_db_untouched=true` |
| UP-06 | Persistent warm runtime (`sf-runtime/2`) + single-slot model cache | `--session-stdin` + `WarmRuntimeSessionPool(max_sessions=1)` + single-slot `get_or_load_session` | **Verified** | `warm_bench.json`: 4x4 chunks `166454.21 ms -> 43765.75 ms` (**`73.71%`** speedup >= 30%), `vram_delta_mb=-219.0 MB` (`<= +64 MB`) |
| UP-07 | CI consistency guard + `real_mongo` + JUnit readiness artifact | `check_consistency.py` + standalone Mongo 7 lane + CI JUnit -> `readiness-report-ci.md` | **Verified** | CI `ci.yml` + `3f09b11`; `@real_mongo` `7 passed`; 0 `UNVERIFIED_BY_TEST` |
| UP-08 | Quality Review UX (`HITL` Undo, uncertainty/facets, Top-K speakers, `axe-core` WCAG AA) | `POST /api/semantic/qa/hitl/{item_id}/undo`, reason facets, `u_aleatoric`/`u_epistemic`, Top-K buttons, `J/K/U/A/E/R`, queue cap, 7-tab WCAG 2.1 AA audit (`main` scope; shared `Layout.tsx` sidebar pill outside Semantic Lab unchanged) | **Verified** | Backend unit+API + `semantic-lab.spec.ts` UP-08 & 7-tab `axe-core` (`0` serious/critical violations on desktop & mobile) |
| UP-09 | Stage observability, alerts & runbook | `/metrics/stages` `reuse_rate`/`failure_rate`/`escalation_rate`, `psi_drift`/`hitl_queue_full`/`gpu_busy` UI alerts & `operational-runbook.md` matrix | **Verified** | `test_metrics_and_golden.py` (`8/8`) + `RunsTab` E2E + `operational-runbook.md` |
| UP-10 | Plan-to-code consistency automation + scoped LF | Extended `check_consistency.py` (`stages`, `runners`, `models`, `indexes`, `vlm_classes`, `routes`, `collections`) + `.gitattributes` LF rules | **Verified** | `check_consistency.py`: `stages=41, runners=41, models=14, indexes=64, vlm_classes=5, routes=60, collections=20`; `test_consistency_script.py` passed |
| UP-11 | Heuristic feature tuning (`txt.bubble_type`, `cin.shot_angle` linear heads) | `train_linear_heads.py` hard-gates `< 300` human labels; `chr.gaze` kept `unavailable` & NC models (`magi_v2`, `depth_anything_v2_large`, `emonet`) blocked by policy | **Deferred (user)** | Awaits `>= 300` golden L1 labels (`UP-03`) |
| GUI-01 | Zero-CLI Full GUI Control Plane & Launcher | Global Settings toggle, 1-click enable, Tab 8 (`config`/`runtime`/`qa`/`ops`), Worker & 14-model UI, QA policy YAML UI, Golden Set L1-L3 sub-tab (`UP-11` gate), Calibration/Drift triggers, `openai_compat`/`hybrid`/`parquet` UI, `start_app.ps1`/`stop_app.ps1` | **Verified** | Backend `224 passed` + `@real_mongo` `7 passed` + core `412 passed, 2 skipped`; `check_consistency` (`334` total routes, `75` semantic); `biome`/`tsc`/`vite build`; Playwright `78 passed` + 8-tab/13-route `axe-core` WCAG AA `2 passed` (`0` violations) |

### Audit v2 Bugfixes Ledger (`BF-01` -> `BF-08`)

| ID | Pri | Work | Status | Evidence |
|---|---|---|---|---|
| Track-0 | P0 | `full_local_gpu` excludes VLM-dependent QA (`qa.vlm_consistency`, `qa.grounding`), transitive `requires_ok`, auto-prune stale stages on pipeline retry/recover, `RunsTab` `failed_precondition` display | **Verified** | `capabilities.py` + `pipeline_service.py` + `AutoPipelineDialog.tsx`/`ExtractTab.tsx`/`RunsTab.tsx`: `test_pipeline_orchestrator.py` + `test_registry_and_capabilities.py` `13 passed`; Playwright `46 passed` |
| BF-01 | P1 | Warm runtime shutdown cleanup, 10s idle reaper loop, post-job/pipeline VRAM release (`profile=gpu6`/idle), `POST /worker/release-gpu` + GPU VRAM badge UI | **Verified** | `test_warm_pool_lifecycle.py` (verbatim repro `3 passed`) + `test_bf01_bf02_warm_pool_extra.py` + `test_live_activity_and_recovery.py` (`11 passed`) |
| BF-02 | P1 | Pool-level loop-aware `asyncio.Lock` around `WarmRuntimeSessionPool.acquire`/`drop`/`reap_idle`; waits on `entry.io_lock` outside pool lock before evicting | **Verified** | `test_warm_pool_lifecycle.py` (verbatim repro) + 20-task alternating-key stress test + `test_gpu_lock_wiring.py` |
| BF-03 | P1 | Option A secret hygiene: secrets in `.env`/runtime only (`$unset: {secrets: ""}`), scrubbed BSON backups (`SCRUBBED_COLLECTION_FIELDS`), masked audit logs, `m_20261214_semantic_scrub_secrets.py`, ADR | **Verified** | `test_bf03_secret_hygiene.py` + `test_gui_config_and_ops.py` (`10 passed`); zero `SECRET-TEST-123` leaks across Mongo/backup/audit/response |
| BF-04 | P1 | Evidence-first `chr.pose` `hands_free` (wrist/hand overlap against `bun.assemble`/`bun.layout` object boxes), `hand_object_overlap_evaluated`, `POSE_EVIDENCE_MISSING` non-veto flag | **Verified** | Verbatim `test_runtime_pose_hands_free_evidence.py` + `test_vlm_consistency.py` + `test_vlm_consistency_full.py` (`11 passed`) + producer-consumer key contract test |
| BF-05 | P2 | `WorkerManager.start_checked()` rejects duplicate external Redis worker (`409 WORKER_ALREADY_RUNNING`), detached process group spawn, external-worker badge/guards in `WorkerModelsPanel` | **Verified** | `test_bf05_worker_lifecycle.py` + `test_gui_config_and_ops.py` (`11 passed`) |
| BF-06 | P2 | Safe `start_app.ps1`/`stop_app.ps1` with PID+ProcessName+UTC `StartTime` identity check, port occupancy preflight, graceful worker drain + warm GPU/Redis lock cleanup | **Verified** | `test_bf06_app_scripts.py` (`4 passed`, incl. recycled-PID skip & port conflict check) |
| BF-07 | P2 | Durable MongoDB `sf_ops_tasks` (+ `SEMANTIC_OPS_INDEXES` & `m_20261214_semantic_ops_tasks.py`), concurrency=1 `model_install`, cancel/resume/restart recovery, disk-space preflight & `.part`, GPU lock on GPU ops | **Verified** | `test_bf07_ops_tasks.py` + `test_gui_config_and_ops.py` + `test_consistency_script.py` (`16 passed`), `347` synced routes |
| BF-08 | P2 | Rotating redacted runtime `stderr` log sink (`semantic_runtime_logs/<job>/<stage>.log`, `<=4 KB` tail), `RUNTIME_CRASH`/`failed_units` persistence + `RunsTab` viewer | **Verified** | `test_bf08_runtime_stderr.py` + `test_subprocess_stage.py` + `test_warm_pool_lifecycle.py` + `test_gpu_lock_wiring.py` + `test_executor.py` (`16 passed`) |

### Phase 3 UX/UI Audit & Remediation Summary (`UX-01` -> `UX-14`)

| Scope | Before -> After Measured (`baseline.json` vs `after.json` + `check_ux_static.py --strict`) | Status | Evidence |
|---|---|---|---|
| `UX-01` .. `UX-14` across 8 tabs × 4 viewports × 2 themes (`03_UX_UI_GUIDE_AGENT.md`) | `useMutation` missing `onError`: `8 -> 0`; `text-[9\|10\|11]px`: `114 -> 0`; runtime `<12px`: `13 -> 0`; raw palette: `330 -> 0`; oversized TSX (`>600` lines): `10 -> 0` (across 73 files); `tab_rows` (`375`/`768`): `5/4 -> 1/1`; chrome height (`1280`/`375`): `283px/509px -> 152px/190px`; `axe-core` `serious\|critical` / `color-contrast`: `1/1 -> 0/0` (GuideTour open `0`); `reducedMotion`: `200ms -> 0ms`; Settings initial requests: `3` (`<=3`); silent mutations on HTTP `500`: `0` | **Verified** | [`ux-audit-report.md`](ux-audit-report.md); `semantic-ux-audit.spec.ts` `2 passed` (strict AFTER); `semantic-lab.spec.ts` + `ux-audit-semantic.spec.ts` `46 passed` |

### Phase 4 Backlog Verification Ledger (`P-01` -> `P-11`, `04_BACKLOG_AND_USER_TASKS.md`)

| ID | Risk Check | Conclusion & Fix Applied | Status | Evidence |
|---|---|---|---|---|
| P-01 | `WorkerSettings.max_jobs` concurrency vs `gpu6` VRAM profile | Added `resolve_worker_max_jobs()` defaulting `gpu6`/`cpu` to `max_jobs=1` (`2` on `gpu24`; `SEMANTIC_WORKER_MAX_JOBS` env override) + documented in runbook | **Verified** | `test_phase4_backlog_p01_p10.py::test_p01_*` (`2 passed` incl. parallel GPU+CPU jobs) |
| P-02 | Scheduled `run_semantic_gc` cron + last-run visibility | Added `run_semantic_gc_scheduled` daily ARQ cron (`03:30 UTC`) in `WorkerSettings.cron_jobs`, persisted `semantic_gc_last_run`, exposed `last_gc_at` in `worker/status` + `MaintenanceOpsPanel.tsx` | **Verified** | `test_phase4_backlog_p01_p10.py::test_p02_*` (`2 passed`) |
| P-03 | HITL overflow queue drain, `>30`d stale `held`, bulk resolve | Added `stale_held_count` (`>30d`), `drain_overflow_items()`, `bulk_resolve()`, `POST /api/semantic/qa/hitl/bulk-resolve` & `ReviewTab.tsx` bulk actions (`ConfirmActionDialog`) | **Verified** | `test_phase4_p03_p07_p11.py::test_p03_hitl_overflow_stale_count_and_bulk_resolve_drain` (60 held -> 50 open + 10 overflow -> bulk reject drains 10 overflow to `0`) |
| P-04 | Auto-Pipeline worker restart recovery, mid-phase cancel & Redis offline | Extended failure-injection matrix with FI #11–#13; confirmed crash recovery preserves completed phases and resumes pending phase | **Verified** | `test_failure_injection_matrix.py::test_fi_11..13` + `failure-injection-matrix.md` |
| P-05 | API key rotation freshness & secret redaction in logs | Confirmed `create_vlm_backend()` reads rotated keys immediately; extended `backend/core/log_redaction.py` for `sk-(?:proj-)?...` & `vlm_openai_api_key` JSON/plain masking | **Verified** | `test_phase4_backlog_p01_p10.py::test_p05_api_key_rotation_and_redaction` |
| P-06 | `SEMANTIC_EXPORT_TTL_DAYS` expired `sf_exports` deletion | Implemented `PageRecordAndExportService.gc_expired_exports()` (Mongo + MinIO `delete_cover`), wired into `AdminService.gc_orphaned` & `run_semantic_gc`, indexed `sf_exports_expires_at` (`m_20261215_semantic_exports_expires_index.py`) | **Verified** | `test_phase4_backlog_p01_p10.py::test_p02_p06_gc_expired_exports_and_last_gc_at` |
| P-07 | POSIX launcher support for Linux/macOS/WSL2 (`vllm`) | Created LF-normalized `scripts/start_app.sh` (`--auto-start-worker`) and `scripts/stop_app.sh` + documented Linux/WSL2 `vllm` scope in runbook | **Verified** | `test_phase4_p03_p07_p11.py::test_p07_posix_launcher_scripts_valid_and_lf` (incl. `bash -n` syntax check) |
| P-08 | `docs/ai-context.md` near 2400-token cap (`2379/2400`) | Condensed wording & delegated deep pipeline details to `operational-runbook.md`, restoring ~400-token headroom | **Verified** | `scripts/check_docs.py`: `ai-context.md ~2004 tokens (Budget: 2400) -> PASS` |
| P-09 | `sf-runtime/2` warm session key ignoring GUI config changes | Added `build_warm_session_config_signature(sem)` (`models_dir`, `allow_noncommercial_models`, `profile`) into `_run_warm_v2()` `session_key` | **Verified** | `test_phase4_backlog_p01_p10.py::test_p09_warm_session_key_includes_config_fingerprint` |
| P-10 | Default outbound network blocker in CI/semantic tests | Added `@pytest.fixture(autouse=True) _block_nonlocal_sockets` in `backend/tests/semantic/conftest.py` + `allow_network` marker (alongside non-`@model` local-weight/live-Redis isolation) | **Verified** | `test_phase4_backlog_p01_p10.py::test_p10_*` + `backend/tests/semantic` (`254 passed` non-model, `12 passed` `@model`, `8 passed` `@real_mongo`) |
| P-11 | 25,000-page selection preview & 3-version `sf_features` pruning | Verified 25,000-page `SelectionResolver.preview()` returns exact `25000` selectable (`18.60s` total incl. in-memory seeding & 1,000-feature GC; `keep_n=3` bounds history `<=3` per page/stage) | **Verified** | `test_phase4_p03_p07_p11.py::test_p11_selection_preview_25k_pages_and_feature_versions` |
| Gate-v2 | Post-Audit-v2 full hardware, core, UX & offline pilot release gate (`2026-12-16`) | Re-verified real GPU `@model`, `@real_mongo`, `soak_release` 1020p, `bench_gpu_models` 8/8, `BF-03` live Mongo secret scrub (`m_20261214_semantic_scrub_secrets`), `BF-04`-synced `pilot_vlm`, full core & Playwright E2E | **Verified (Local GPU + Remote CI pending push)** | `254` non-model + `12` `@model` + `8` `@real_mongo` + `12` runtime + `423` core/translator; `soak_release` (`1020/1020`, `102/102` reuse `0.083s`, `432.84 MB`); `bench_gpu_models` `8/8`; `pilot_vlm` `10/10`; `check_ux_static --strict` clean |

### Audit v3 Real-Data Quality Fixes Ledger (`RD-01` -> `RD-12`, `2026-12-21`)

> Detailed before/after measurements on 30 real pages (*"Mushroom Bamboo Shoot"*, `6aa56bcc357b828efcc01d9e`): see [`data-quality-baseline.md`](data-quality-baseline.md).

| ID | Pri | Work | Status | Evidence |
|---|---|---|---|---|
| RD-01 | P0 | Model-first `manga109_yolo` in `bun.layout` (`v1.1.0`) + text-verified balloons (`filter_and_refine_balloons`) + over/under-segmentation sanity guards | **Verified (real 30p DQ)** | `DQ-01=5.0 (manga109_yolo 28/28)`, `DQ-02 p95=10 (med 4.0)`, `DQ-03=1.0`; `test_bun_layout_order` + `test_realdata_contracts` passed |
| RD-02 | P0 | `rag.page_doc` (`v1.1.0`) wired to `txt.ocr` (`requires`), `ctx.tags.panels[]`, `txt.sfx.sfx[]`, `bun.order`/`bun.links`; excludes `rejected_noise`/`low_plausibility`/VLM held | **Verified (real 30p DQ)** | `DQ-08=1.0 (26/26)` (up from `0/30`); `7/7` `RagPageDoc` unit tests passed |
| RD-03 | P0 | Per-region 2-phase OCR routing in `txt.ocr` (`v1.1.0`), ratio-based `detect_text_lang_and_script` (`cjk_ratio>=0.30`), `manga_ocr` dedup & punct cap | **Verified (real 30p DQ)** | `DQ-06=0.0 (0/4)` (down from `0.39`); `<=1` text/region; `21/21` OCR/contract tests passed |
| RD-04 | P0 | `wordninja` Latin word splitting (preserving `ocr_raw`), small-text 2x Lanczos+CLAHE upscale, independent `compute_ocr_plausibility` (`low_plausibility` gate) + `benchmark_ocr.py` | **Verified (real 30p DQ + tooling)** | `DQ-05=1.0 (117 valid, 4 low_plaus)`, `DQ-07=0.03 (4/136)`; `benchmark_ocr.py` CLI ready for user labeled crops |
| RD-05 | P1 | Calibrated speaker softmax (`T=0.14`) + `OFFPANEL`/`NARRATION`, `ambiguous` (`<0.05` -> `speaker_id=None`), honest `method="proximity_v1"` without tails (`bun.links` `v1.1.0`) | **Verified (real 30p DQ)** | `DQ-15=0.09` (down from `0.79`/`0.66`); `proximity_v1=72, tail_geometry_v1=66, unavailable_no_entities=2` |
| RD-06 | P1 | `txt.bubble_type` (`v1.2.0`) text-verified balloon filtering + perpendicular-normal periodic dash detection (`SHOUT` w/ concavity guard before `WHISPER`) | **Verified (real 30p DQ)** | `DQ-10=NORMAL 0.42` (`NORMAL=57, SHOUT=40, NARRATION_BOX=22, THOUGHT=15, ELECTRONIC=1`, 0 false WHISPER); `5/5` unit tests |
| RD-07 | P1 | `chr.emotion_manpu` (`v1.1.0`) blank-crop + batch-mean prior subtraction in `siglip2`, `unknown` abstention (small face / low margin / WD tag conflict), `experimental: true`, expanded `TAG_TO_MANPU_MAP` | **Verified (real 30p DQ)** | `DQ-09=disgusted 0.28` (`unknown=33`, 8 active classes; down from `embarrassed=0.56`) |
| RD-08 | P1 | `cin.shot_angle` (`v1.1.0`) infers angle from `ctx.tags` (`uses`) + face geometry + `cin.depth`; honest `None` + `INSUFFICIENT_EVIDENCE` when unknown | **Verified (real 30p DQ)** | `DQ-11=None 0.00`, `['eye_level', 'high', 'low']` (up from single-class `['eye_level']`) |
| RD-09 | P1 | Compact export default (`compact=True`), `chr.pose` `pose_summary`, page-scoped `seq.mnkg`/`seq.reid`/`seq.scene`, complete `provenance.models/stage_versions/config_hashes` + `DQ-14` `sequence_executor` provenance & `seq.reid` (`v1.1.0`) cross-page ID disambiguation | **Verified (real 30p DQ)** | `DQ-12=87.7 KB` median (`-72.5%` vs `319.7 KB/p` full), `DQ-13=0/28`, `DQ-14=0` stale (down from `120`) |
| RD-10 | P0 | Machine-checked I/O contracts (`io_contracts.py`, AST read scan across all 41 stages), fixed orphan reads (`cin.transition`, `txt.affect`, `txt.ocr`), 30 scrubbed real-shape fixtures (`extract_real_shapes.py`, `<20`-char leak check) | **Verified** | `test_stage_io_contracts.py` `4 passed`; `30` scrubbed fixtures refreshed from `exp-c554104b3b0d` (`0` copyright leaks) |
| RD-11 | P0 | Real-Data Quality Gate (`scripts/semantic/data_quality_report.py`, `dq_report.py`, `POST/GET /exports/{id}/dq-report`, `ExportDqReportPanel.tsx`, `data-quality-baseline.md`) | **Verified (real 30p DQ)** | `exp-1d77f43f5ca8`: **`15 PASS / 0 WARN / 0 FAIL`** (up from `9 FAIL / 5 WARN / 1 PASS`) |
| RD-12 | P1 | Model-first `cur.t2_layout` (`v1.1.0`, local ONNX `yolo_onnx.py`), `bubbles_in_panel_ratio=None` on `panel_count<=1`, 30p curation re-run & diff logged in `calibration-log.md` | **Verified (real 30p DQ)** | `DQ-04=0.0` (`SPLASH_PAGE` `8/30 -> 0/30`); `2` non-narrative pages excluded cleanly (`28` eligible); `UP-02` human labels remain `Deferred(user)` |

### Audit v4 Quality, Calibration & Ops Ledger (`NX-01` -> `NX-10`, `2026-12-25`)

> Detailed multi-title measurements (98 pages across 4 chapters) and GPU memory profile: see [`data-quality-baseline.md`](data-quality-baseline.md), [`performance-baseline.md`](performance-baseline.md), and [`calibration-log.md`](calibration-log.md).

| ID | Pri | Work | Status | Evidence |
|---|---|---|---|---|
| NX-01 | P0 | `txt.ocr` (`v1.2.0`): contraction-aware Viterbi splitting (`wordninja._WORDCOST`), versioned comic-font rules, VI/CJK protection, balloon-grouped ordering + JA vertical RTL, low-plausibility orientation/flip retry | **Verified (real 4-title GPU DQ)** | *Mushroom* `DQ-18: 0.09 -> 0.0`, `DQ-19: 0.03 -> 0.0`, `DQ-07: 0.03 -> 0.01`; *Kaguya* `DQ-18/19=0.0`; JA vertical RTL verified via unit tests (`0` raw JA chapters in local DB); VI PP-OCR diacritic stripping logged on *Chainsaw Man* `vi` |
| NX-02 | P0 | Expressive exclamation/SFX routing (`txt.sfx v1.1.0`, `rag.page_doc v1.2.0` `[SFX]` section); SFX-only page fallback leak (`6e7d82bf`) fixed | **Verified (real 4-title GPU DQ)** | *Mushroom* `valid_sfx=8`, `leaked_to_dialogue=0`, `routed_to_rag_sfx=8`; `test_txt_bubble_sfx` + `test_rag_page_doc` passed |
| NX-03 | P0 | Golden CSV Eval Kit (`make_gold_template.py`, `score_gold.py`, `.gitignore` `gold*/`, `sf_eval_runs` #23 + Up/Down migration, `GoldCsvService`, 3 APIs, Tab 6 `GoldCsvImportCard.tsx`) | **Tooling & UI Verified; User Labeling Pending (`.local/gold-template/`)** | Live Mongo migration applied (`4` indexes); `check_consistency.py` OK (`collections=23`); templates ready (`25` pages, `40` texts, `60` faces, `40` speakers) |
| NX-04 | P1 | `MulticlassTemperaturePriorScaler`, `should_promote_calibration_tier` (`ECE<=0.05`, `N>=30`), `fit_calibration.py`, optional `calibration_table` in `siglip2.py` | **Tooling Verified; Live Calibration Fit Deferred (`0` real labels)** | `test_calibration_multiclass.py` passed; `fit_calibration.py --dry-run` exits 0 (`deferred_insufficient_labels`); never synthesize fake labels |
| NX-05 | P0 | DQ Gate v2 (`sf-dq-report/2`, `DQ-01..DQ-20` + `DQ-09b` + `--baseline` diff + auto-attached `baseline_diff` + UI `"Δ so với export trước"`) | **Verified** | `test_data_quality_report.py` passed; *Mushroom* `21/21 PASS (0 WARN, 0 FAIL)` |
| NX-06 | P0 | Multi-title real-GPU `full_local_gpu` sweep (`4` chapters / `98` pages) | **Verified** | *Mushroom* `21/21 PASS`, *Chainsaw Man* `vi` `19 PASS / 2 WARN`, *Kaguya* `en` `20 PASS / 1 WARN`, *Psyren* `en` `19 PASS / 1 WARN / 1 FAIL` (`DQ-09=angry 0.45` genre-skew waiver documented; `0.40` threshold preserved) |
| NX-07 | P1 | Post-YOLO `calibrate_curation.py --sample 200 --dry-run` + exclusion audit of *Mushroom Bamboo Shoot* pages 1 & 30 | **Dry-Run Refreshed; Pages 1 & 30 Awaiting User Visual Sign-off** | `cal-2469b2ee8a89` (`sample_size=200`, `excluded_or_review_ratio=0.21`, `what_if_changed=0`, `0/100` labels) |
| NX-08 | P1 | App Shell v2 (`3d8d3e7`) regression sweep (`vite build`, `check_ui_debt.py`, Playwright E2E/UX/axe, `visual_responsive_check.py`), `ADR-003`, `CHANGELOG v0.21.0` | **Verified** | `check_ui_debt.py +0`, `semantic-ux-audit 2/2` (`0` axe serious/critical), `ux-audit 12/12`, `semantic-lab 36/36`, `visual_responsive_check` `30/30` `0px` overflow after `PageHeader.tsx` `768px` fix |
| NX-09 | P1 | GTX 1660 Ti (`6,144 MiB`) real `full_local_gpu` VRAM peak/post-unload & stage latency profile | **Verified** | Peak `5,641–5,729 MiB` (`<= 5.8 GiB`), post-unload `1,033–1,717 MiB`, `0` OOM, `0` orphan processes |
| NX-10 | P1 | `TAG_TO_MANPU_MAP` 15-entry parity + `LibraryPageInspector.tsx` experimental/T0_UNCALIBRATED collapse guard | **Verified (code & UI guard; promotion deferred on `NX-03`/`NX-04` labels)** | `test_chr_stages.py` passed; experimental emotion collapses behind `<details>` until calibrated |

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
| SF-103 | P0 | `cur.t2_layout` (V3 adapter) | Verified | `U:passed(3), P:passed(1)` (synthetic + V3 SHA guard, `degraded:heuristic` fallback + `phase2_soak` 210p) + real `manga109_yolo` ONNX in `bun.layout` | **YES (`UP-01`)**: `manga109_yolo` installed & verified (`M:passed` in `bun.layout` + 30p A/B) |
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
| SF-116 | P0 | Phase 1 Gate | Partial: gate kỹ thuật xanh; hiệu chuẩn nhãn thật `Deferred(user)` | Python/DB/Docs/FE/E2E gates green; real-library `calibrate_curation.py --sample 200 --dry-run` (`cal-e34f69d4629f`, `sample_size=198`, `excluded_or_review_ratio=0.1313`); needs >=100 user labels (`UP-02`) | N/A (`0/100` human labels -> `UP-02`) |

## Phase 2 — Orchestrator + Bundle + CPU Features

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-211 | P0 | QA foundation (`q` contract, calibration math, gate skeleton) | Verified | `pytest -k "qa_contract or calibration"` passed (`n=2000` oracle `ECE < 0.04`) | N/A (synthetic oracle) |
| SF-200 | P0 | Stage-major DAG planner + reuse + cost estimator | Verified | `pytest -k planner` `3 passed` | N/A |
| SF-201 | P0 | Chunk-lease CAS executor + fencing + WAP + SSE | Verified (post-AF-01..AF-05) | Audit `F-01..F-05` fixed (`b81f307`, `f6d2450`, `6f274f2`, `a61607e`, `b20f05b`); executor & soak tests green | N/A |
| SF-202 | P0 | Isolated subprocess runtime (`services/semantic-runtime`) | Verified | `pytest services/semantic-runtime/tests backend/tests/semantic/integration/test_subprocess_stage.py` passed | N/A |
| SF-203 | P0 | `bun.normalize`, `bun.layout`, `bun.order` | Verified (post-UP-01) | `bun.normalize` `U:passed(1)`, `bun.layout` `U:passed(1), C:passed(1), M:passed(1)` (`manga109_yolo` ONNX real detections + 30p A/B `layout_model_pages=30`), `bun.order` `U:passed(1)` | **YES**: `M:passed(1)` real `manga109_yolo` ONNX (`107.84 ms` steady) |
| SF-204 | P0 | `txt.ocr` | Verified (post-UP-01) | `U:passed(2), C:passed(1), M:passed(1)` (`manga_ocr_base` JA/n_best FP16 CUDA + RapidOCR EN/VI + V3 reuse) | **YES**: `M:passed(1)` real `manga_ocr_base` FP16 (`193.03 ms` steady, `235.89 MB` VRAM) |
| SF-205 | P0 | `bun.layers` | Verified (synthetic only) | `U:passed(2)` (`512x512` simulation oracle, 4 content-addressed layer artifacts) | N/A (CPU lite) |
| SF-206 | P0 | `bun.links`, `bun.assemble` | Verified (post-UP-01/UP-04) | `bun.links` `U:passed(2)`, `bun.assemble` `U:passed(1), P:passed(1)` + 30p real-manga A/B (`48` faces, `61` bodies, `63/80` links to character `78.75%`, `0` violations) | **YES**: verified on real `manga109_yolo` detections in `ab_character_chain.py` |
| SF-207 | P0 | `vis.tone_motion` | Verified (synthetic only) | `U:passed(1), P:passed(1)` (64-d vector, FFT, Structure Tensor `RCI > 0.80`) | N/A (CPU exact) |
| SF-208 | P0 | `txt.bubble_type`, `txt.sfx` | Verified (post-UP-01) | `U:passed(2), P:passed(1), M:passed(1)` (`txt.sfx` real `manga_ocr_base` inference pass; `gloss=None` without dict) | **YES**: `M:passed(1)` real `manga_ocr_base` FP16 on `txt.sfx` |
| SF-209 | P1 | `cin.action_lines`, `cin.pacing`, `cin.shot_angle` | Verified (synthetic only) | `U:passed(3), C:passed(2), P:passed(1)` (Hypothesis PPS monotonicity; honest `unavailable` without entities/tags) | `cin.shot_angle` `tag_mapped` fallback verified on synthetics |
| SF-210 | P0 | Page Record assembler + query endpoints + JSONL export + stale | Verified | `pytest -k "record or export or stale"` `6 passed` | N/A |
| SF-212 | P0 | Frontend Tabs 3-5 + Exports | Verified | `biome check`, `tsc -b`, `vite build` clean | N/A (FE) |
| SF-213 | P0 | Frontend E2E + A11y + Responsive (Tabs 3-5) | Verified | Playwright `semantic-lab.spec.ts` desktop & mobile passed | N/A (FE) |
| SF-214 | P2 | `cur.t4_spread` | Verified | `U:passed(1), P:passed(1)` (flag-only detection) | N/A (CPU heuristic) |
| SF-215 | P0 | Phase 2 Gate | Verified (post-AF-01, AF-16, UP-01) | 210-page soak (`phase2_soak`), `smoke_phase2.py` (`96/96` units, 100% reuse), all 10 FI scenarios (`failure-injection-matrix.md`, `4 passed` + `3 passed`), plus `UP-01`/`UP-04` real `manga109_yolo` & `manga_ocr_base` verification | **YES (`UP-01`/`UP-04`)**: initial Phase 2 gate ran CPU-only; real `manga109_yolo`/`manga_ocr_base` verified in `UP-01`/`UP-04` |

## Phase 3 — GPU Encoders & Tagging

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-300 | P0 | Model manager + `install_models.py` + VRAM probe | Verified (post-UP-01) | `test_model_manager.py` `5 passed` (Range resume/retry) + 8/8 permissive manifests verified + `gpu_bench.json` on GTX 1660 Ti | **YES**: all 8/8 permissive checkpoints installed in `semantic_models/` |
| SF-301 | P1 | `cur.t2_zeroshot` | Verified (post-UP-01) | `U:passed(2), C:passed(1), M:passed(1)` (real `siglip2_so400m_naflex` FP16 zero-shot scores + fusion) | **YES**: `M:passed(1)` `siglip2_so400m_naflex` (`852.75 ms` steady, `2205.18 MB` VRAM) |
| SF-302 | P0 | `vis.siglip2`, `vis.dino`, `vis.fused` | Verified (post-UP-01) | `M:passed(2)` real `siglip2_so400m_naflex` + `dinov2_vitl14_reg` FP16 CUDA + `LanceVectorStore` roundtrip | **YES**: `M:passed(2)` `siglip2` (`2205.18 MB`) + `dino` (`628.34 MB`) |
| SF-303 | P1 | `txt.embed`, `txt.affect` | Verified (post-UP-01) | `txt.affect` rules pass; `M:passed(1)` real `bge_m3` FP16 CUDA 1024-d L2-normalized embedding | **YES**: `M:passed(1)` `bge_m3` (`90.77 ms` steady, `1093.1 MB` VRAM) |
| SF-304 | P0 | `ctx.tags` | Verified (real ONNX smoke + 30p A/B) | `C:passed(2)` (`wd_preproc_contract`) + `M:passed(1)` + 30p real-manga A/B (`134` panels, `1418` tags) | **YES**: `M:passed(1)` real `wd_swinv2_v3` ONNX |
| SF-305 | P1 | `chr.pose`, `chr.gaze`, `chr.emotion_manpu` | Partial (`chr.pose` & `chr.emotion_manpu` zero-shot Verified; `chr.gaze` unavailable) | `chr.pose` `M:passed(1)` `dwpose_onnx` + 30p A/B (`109` chars, `14497` keypoints); `chr.emotion_manpu` `U:passed(1), M:passed(1)` (`mode=zero_shot`, `siglip2_so400m_naflex` verified, uncalibrated `UP-03`); `chr.gaze` `unavailable` (`NOT_IMPLEMENTED:gazelle_handler`) | **YES for `chr.pose` & `chr.emotion_manpu`**: `M:passed(1)` `dwpose_onnx` + `siglip2_so400m_naflex`; `chr.gaze` upstream unavailable |
| SF-306 | P1 | `/search` + Similar/Compare UI | Verified | `/search` API + `SimilarGrid`/`ComparePages` E2E passed on synthetic/mock vectors | Tested on in-memory/LanceDB test vectors |
| SF-308 | P0 | Phase 3 Gate | Verified (post-UP-01; GPU 8/8 permissive) | All 8/8 permissive checkpoints installed & verified (`12 passed, 0 skipped` `@model` + `bench_gpu_models.py` GTX 1660 Ti); `chr.gaze` kept `unavailable` per policy | **YES (`8/8` permissive checkpoints)** |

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
| SF-501 | P1 | `seq.reid` | Verified (post-UP-01/UP-04, experimental) | `U:passed(2), M:passed(1)` (`dinov2_vitl14_reg` real inference) + 30p A/B (`109` entities -> `83` clusters, `0` violations) + Bank anti-poisoning | **YES**: `M:passed(1)` + 30p real-manga A/B on `dinov2_vitl14_reg` |
| SF-502 | P1 | `seq.scene` | Verified | `U:passed(1)` DP segmentation `L_min=2`, `mode="dp_heuristic"` | N/A (heuristic) |
| SF-503 | P1 | `seq.mnkg` + graph indexes + `/graph/*` | Verified | `U:passed(2)` + `test_semantic_cascade` (`sf_graph_nodes`/`sf_graph_edges`, `/graph/{characters,neighbors}`) | N/A |
| SF-504 | P2 | `seq.coref` | Partial | `U:passed(1)` (`W=2` sliding window on mock `vlm.page` + `seq.reid`) | Depends on `vlm.page` real pilot (`UP-05`) |
| SF-505 | P2 | `seq.flashback` | Verified (synthetic only) | `U:passed(1)` dark gutter + tone shift + bilingual cue rules | N/A (heuristic + synthetic) |
| SF-506 | P2 | Frontend Graph/Character Explorer | Verified | Playwright `GraphExplorer` desktop & mobile passed | N/A (FE) |
| SF-507 | P1 | Phase 5 Gate | Partial | Sequence pipeline & MNKG UI work cleanly on synthetic data; L3 Re-ID benchmark & real VLM coref pending `UP-03/05` | Synthetic only |

## Phase 6 — Advanced & Hardening

| ID | Pri | Task | Status | Evidence | Bằng chứng model thật |
|---|---|---|---|---|---|
| SF-600 | P2 | `cin.depth` | Verified (post-UP-01) | `U:passed(1), M:passed(1)` real `depth_anything_v2_small` FP16 CUDA + NC policy guard (`NC_MODEL_POLICY_BLOCKED`) | **YES**: `M:passed(1)` `depth_anything_v2_small` (`298.63 ms` steady, `179.22 MB` VRAM) |
| SF-601 | P2 | `cin.transition` | Verified (synthetic only) | `U:passed(1)` McCloud 6-class heuristic | `vis.siglip2` installed (`UP-01`); `cin.transition` heuristic itself verified on synthetic inputs only |
| SF-602 | P2 | `qa.grounding` | Verified (post-UP-01) | `U:passed(1), M:passed(1)` ablation check + real `siglip2_so400m_naflex` grounding test | **YES**: `M:passed(1)` real `siglip2_so400m_naflex` |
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
| SF-700 | P0 | Docs synchronization + runbook + CHANGELOG | Verified | `check_docs.py` PASS, `generate_api_routes.py --check` PASS (`316 routes`), `failure-injection-matrix.md`, `readiness-report.md` JUnit-driven | N/A |
| SF-701 | P0 | Full regression + soak on real library | Verified (post-`UP-01..UP-10`) | `check_python` 513 clean, `check_consistency` `stages=41, runners=41, models=14, indexes=64, vlm_classes=5, routes=60, collections=20`, semantic+runtimes `216 passed, 19 deselected`, `@model` `12 passed, 0 skipped`, `@real_mongo` `7 passed`, legacy `412 passed, 2 skipped`, `verify_indexes` OK, `warm_bench.json` (`73.71%` speedup), `vlm_pilot_fake.json` (`1.0` trap catch), `soak_release.py --pages 1020` (`102/102` reuse) | **YES (`8/8` permissive models)** (`gpu_bench.json` + `warm_bench.json` + `ab_char_30.json` + `soak_release.py`) |
| SF-702 | P0 | Release Gate (`11 §12`) | **Partial (`UP-01,04..10` Verified; human labels `UP-02,03,11` `Deferred(user)`)** | All engineering upgrades (`UP-01,04,05 offline,06,07,08,09,10`), 8/8 permissive models, 30p A/B & 1,020p soak, warm session pool, UX/a11y, alerts, and consistency guards are verified green; only human curation/golden labels (`UP-02`/`UP-03`/`UP-11`) & optional live Gemini pilot (`UP-05` external upload) remain user-owned | **YES (`8/8` permissive checkpoints)** |

### Release Gate Breakdown (`03 §3` / `11 §12`)

| # | Criterion | Status | Notes |
|---|---|---|---|
| 1 | All P0/P1 `Verified` | **Fail (`Partial` — human/external VLM only)** | All 8/8 permissive model stages (`SF-203/204/206/208/300..304/308/501/600/602`) promoted to `Verified`; only `SF-401/408` (`FakeVlmBackend` offline verified; external Gemini opt-in Off by policy), `SF-305` `chr.gaze` (`unavailable`), `SF-504/507` remain `Partial` pending human labels (`UP-02/03`) |
| 2 | Command gate green (local) | **Pass** | `513` Python clean, `check_consistency` OK (`60` routes, `20` collections), `216+12+7+412` pytest pass (`0` `@model` skipped), `verify_indexes` OK, `check_docs` & `api-routes` (`316`) OK, Playwright `--workers=4` `70 passed` (`axe-core` `0` serious/critical inside `main`; note: default 10-worker local Vite dev hit contention timeout) |
| 3 | Honest JUnit-driven readiness | **Pass (`1277ed1`)** | `readiness-report.md` generated strictly from executed JUnit XML (`semantic-main-junit.xml`, `semantic-model-junit.xml`): **`37 ready`** (including `13` stages with `M:passed(1)`), **`4 unavailable`** (`chr.gaze`, `vlm.page`, `seq.coref`, `seq.memory`), **`0` `UNVERIFIED_BY_TEST` / `TEST_FAILED`** across all 41 stages |
| 4 | Vertical slice + 100% reuse + export on real manga | **Pass (`b50790e`)** | `soak_release.py --pages 1020`: `1020` T1 ok, `102/102` slice units (`100%` Run #2 reuse in `0.032s`), JSONL/Parquet `sf-page-record/1` export ok, `rss_peak_mb=301.73`, `prod_db_untouched=true` |
| 5 | Curation criteria + `07D §9` baselines on user labels | **Deferred (user)** | `calibrate_curation.py --sample 200 --dry-run` verified (`cal-e34f69d4629f`); live `sf_labels=0` & `sf_golden_labels=0` -> never synthesize fake labels (`UP-02`, `UP-03`) |
| 6 | Safety (no unintended outbound HTTP, no secrets/weights in git, cascade, up/down migrations) | **Pass (`AF-11`, `AF-17`, `UP-10`)** | `_generate_structured` private + AST guard, HTTP spy=0, `SEMANTIC_VLM_ALLOW_EXTERNAL_UPLOAD=false`, `SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=false`, scoped LF `.gitattributes`, `semantic_models/` & `.env` untracked |
| 7 | Complete docs matching code | **Pass** | Updated across `AF-03..AF-17` (`check_docs.py` & `api-routes.md` green) |
| 8 | Operational runbook | **Pass** | Covers `held` orphans, `SemanticGpuLock`, `AF-08` handlers, `AF-15` commit range, `AF-16` failure matrix |
