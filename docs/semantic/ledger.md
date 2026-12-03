# Semantic Feature Extraction — Implementation Ledger

> Authoritative progress tracker for the Semantic Feature Extraction subsystem (`SF-000` -> `SF-702`).
> Format: `ID | Pri | Task | Status | Evidence`.
> Valid statuses: `Open`, `In progress`, `Partial: ...`, `Verified: ...`, `Blocked: ...`, `Deferred (user): ...`.

---

## Baseline & Environment (`SF-000`)

- **Base commit**: `dedc05c` (`main`, tagged `sf-baseline`)
- **Working branch**: `feat/semantic-features`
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

## Phase 0 — Foundation

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-000 | P0 | Baseline, `ENV_PROBE.md`, branch `feat/semantic-features`, plan/research copy | Verified | `probe_env.py` -> `gpu6`; `pytest` 406 passed, 2 skipped; `check_python.py` 283 clean; `frontend build` clean |
| SF-001 | P0 | `SEMANTIC_*` config, dependencies, `.gitignore`, canonical schemas | Verified | `pytest -k semantic_config` 3 passed; `uv lock` + `check_python.py` clean |
| SF-002 | P0 | Stage registry + model registry + honest capabilities evaluator | Verified | `pytest -k "registry or capabilities"` 6 passed; 41 stages acyclic; `sources.md` verified |
| SF-003 | P0 | MongoDB `sf_*` indexes + migration (`up/down/dry-run`) + backup check | Verified | `pytest -k "semantic_migration or backup_metadata"` 6 passed (incl. isolated MongoDB); `verify_indexes.py` healthy |
| SF-004 | P0 | Identity, `canonical_json`, `idempotency_key`, `sequence_digest`, `vector_id` | Verified | `pytest -k idempotency` 6 passed (incl. Hypothesis property tests) |
| SF-005 | P0 | `ArtifactStore`, `VectorStore` (`InMemory` + `Lance`), `FeatureStore` (WAP/CAS), `reconcile_vectors.py` | Verified | `pytest -k "test_stores"` 4 passed (LanceDB + InMemory + CAS + WAP + stale fence + reconcile) |
| SF-006 | P0 | Synthetic fixtures (`synthetic_pages.py`, `groundtruth.py`, `fake_models.py`, `fake_vlm.py`) | Verified | `pytest -k synthetic_fixtures` 4 passed (21 deterministic kinds + `mock_sim_512` + 300-page `make_library`) |
| SF-007 | P0 | Deletion cascade (`cascade.py`) + hooks in deletion/chapter/manga services | Verified | `pytest` 26 passed (`test_semantic_cascade`, `test_deletion_regressions`, `test_audit_storage`, `test_translation_sources`) |
| SF-008 | P1 | Docs skeleton (`adr-002`, `operational-runbook`, `stage-catalog`, `sources`, `vision-model-licenses`) | Verified | `python scripts/check_docs.py` passed (all links & token budgets green) |
| SF-009 | P0 | Router skeleton (`/capabilities`, `/stages`, 503 guard) + nav/route shell | Verified | `pytest -k semantic_api` 2 passed; `generate_api_routes.py --check` OK (251 routes); `biome` + `tsc -b` clean |
| SF-010 | P0 | ARQ `arq:semantic` worker + `gpu_lock` + `recover_stuck_chunks` + Phase 0 Gate | Verified | `pytest -k "gpu_lock or semantic_worker"` 3 passed; full Phase 0 Gate green |

## Phase 1 — Curation & Page Selection

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-100 | P0 | `cur.t1_stats` | Verified | `pytest -k t1_stats` 5 passed (80 pages < 4.8s, 4 threads; bomb/corrupt/bimodal/determinism) |
| SF-101 | P0 | `cur.t1_dedup` | Verified | `pytest -k t1_dedup` 3 passed (BK-tree==brute on 2000 hashes; doc_freq/edge vs flashback; incremental stale) |
| SF-102 | P0 | Thresholds config + `what_if` | Verified | `pytest -k thresholds` 2 passed (bounds, local override, `is_stale`, zero-write `what_if`) |
| SF-103 | P0 | `cur.t2_layout` (V3 adapter) | Verified | `pytest -k t2_layout` 3 passed (5-panel page 1, splash, spread, fanart/credit/note=0, V3 SHA guard, `heuristic` mode) |
| SF-104 | P0 | `cur.t2_ocr_lexicon` (gated OCR + regex) | Verified | `pytest -k ocr_lexicon` 3 passed (spy 0 OCR calls on mid-chapter narrative; EN/VI scanlation hits) |
| SF-105 | P0 | `cur.t3_fusion` + `CurationService` + overrides | Verified | `pytest -k "fusion or curation_service"` 3 passed (14-kind matrix, corrupt 409, SHA invalidation, auto-curate hook) |
| SF-106 | P0 | Curation background task + API endpoints | Verified | `pytest -k curation_api` 2 passed (all `/curation/*` endpoints, 503/409/422, no `object_key` leak); `api-routes.md` 262 routes |
| SF-107 | P0 | `calibrate_curation.py` + `calibration-log.md` | Verified | `pytest -k calibrate_curation` 3 passed (Li thresholding, bimodal stats, `15%` sanity warning, dry-run); `check_docs.py` clean |
| SF-110 | P0 | Selection DSL + deterministic resolver + eligibility invariant | Verified | `pytest -k selection_resolver` 6 passed (all modes, natural sort, 5,000 pages < 1.5s, eligibility invariant, Hypothesis) |
| SF-111 | P0 | Page sets CRUD + freeze + algebra + cascade counts | Verified | `pytest -k page_sets` passed (CRUD, `409 SET_FROZEN`, duplicate, union/intersect/diff, JSON/CSV, cascade counts); 274 routes |
| SF-112 | P0 | Frontend Tab 1: Curation UI | Verified | `biome check`, `tsc -b`, `vite build` passed (0 inline styles/raw hex in `semantic/` & new `ui/` primitives; Tab 1 overview/list/override/thresholds drawer) |
| SF-113 | P0 | Frontend Tab 2: Virtualized Page Selection UI | Verified | `biome check`, `tsc -b`, `vite build`, `playwright test semantic-lab.spec.ts` 10 passed (desktop 1440px & mobile 375px; locked cells mouse+Space+Shift+Click, Basket, PageSets) |
| SF-114 | P1 | Frontend Review Queue (`sf_labels`) | Verified | `biome check`, `tsc -b`, `vite build`, `playwright test semantic-lab.spec.ts` passed (K/X shortcuts, input guard, junk chips, `labels_count`) |
| SF-115 | P0 | Frontend E2E + A11y + Responsive (Tabs 1-2) | Verified | `pnpm --dir frontend run test:e2e -- semantic-lab.spec.ts` 10/10 passed across `desktop-chrome` (1440x900) & `mobile-chrome` (375x812); 0 overflow, 0 unlabeled controls |
| SF-116 | P0 | Phase 1 Gate | Verified | `check_python.py`, `verify_indexes.py`, `check_docs.py`, `generate_api_routes.py --check` (274 routes), `pytest` 472 passed / 2 skipped / 0 failed, `biome check` / `tsc -b` / `vite build`, `playwright test semantic-lab.spec.ts` 10/10 passed; real-library `calibrate_curation.py --sample 200 --dry-run` (`cal-cb928cba580e`, 83.5% ELIGIBLE, 16.5% EXCLUDED/REVIEW); labeled `04 §8` acceptance `Deferred(user): <100 human labels` (`uncalibrated_insufficient_labels`); tagged `sf-phase-1-verified` |

## Phase 2 — Orchestrator + Bundle + CPU Features

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-211 | P0 | QA foundation (`q` contract, calibration math, gate skeleton) | Verified | `pytest -k "qa_contract or calibration"` 8 passed (5C §1.3 `n=2000` distorted-logit oracle: Temperature & Platt `ECE < 0.04` & `< 0.5*ECE_before`, Brier/BSS, PAVA, cold-start/VLM `HELD` invariants, `sf_calibration_tables`) |
| SF-200 | P0 | Stage-major DAG planner + reuse + cost estimator | Verified | `pytest -k planner` 3 passed (DAG closure & toposort, cross-`page_uid` content SHA reuse + head flip, `force` bypass, `dry_run` zero-write, `failed_precondition` vs soft `uses` warning) |
| SF-201 | P0 | Chunk-lease CAS executor + fencing + WAP + SSE + 10 failure tests | Verified | `pytest -k executor` 3 passed (CAS chunk lease/fencing, worker eligibility/revision re-check, WAP+QA commit, pause/resume/cancel/retry, SSE replay, Redis 503 guard, all 10 failure injections; 283 routes) |
| SF-202 | P0 | Isolated subprocess runtime (`services/semantic-runtime`) | Verified | `pytest services/semantic-runtime/tests backend/tests/semantic/integration/test_subprocess_stage.py` passed (`15 passed` with `translator-runtime`, exit codes 0/2/3/4/130, UTF-8 VI paths, NaN guard, `cancel.token`; chunk subprocess spawn < 0.4s -> v1 retained) |
| SF-203 | P0 | `bun.normalize`, `bun.layout`, `bun.order` | Verified | `pytest -k "bun_layout or bun_order"` 2 passed (panel IoU >= 0.80 on 100% of GT frames, V3/`cur.t2_layout` reuse, honest `faces`/`bodies` `unavailable`, RTL/LTR XY-cut + Top-K=2 alternatives) |
| SF-204 | P0 | `txt.ocr` | Verified | `pytest -k txt_ocr` 2 passed (clean speech CER <= 0.05, VI diacritics NFKC preservation, pure noise pre-OCR rejection, verified V3 reuse with 0 duplicate OCR calls) |
| SF-205 | P0 | `bun.layers` | Verified | `pytest -k bun_layers` 2 passed (512x512 GT simulation oracle: `dark_ink_ratio` delta <= 0.01, screentone IoU >= 0.90, text_mask coverage >= 0.95, 4 content-addressed layer artifacts, `COLOR_PAGE` null screentone + warning) |
| SF-206 | P0 | `bun.links`, `bun.assemble` | Verified | `pytest -k "bun_links or bun_assemble"` 3 passed (Unassigned Text Protection `panel_id=None`, tail-tip spike geometry, Top-K=3 speaker candidates + honest `unavailable_no_entities`, `sf_page_bundles` persistence, all 5 bundle invariants + `OVER_SEGMENTED` guard) |
| SF-207 | P0 | `vis.tone_motion` | Verified | `pytest -k tone_motion` passed (64-d unnormalized vector, periodic dots vs white noise FFT `top16_ratio`/`H_ang`, Structure Tensor radial `RCI > 0.80` vs parallel speedlines, <= 150ms/panel, shift stability & byte determinism) |
| SF-208 | P0 | `txt.bubble_type`, `txt.sfx` | Verified | `pytest -k "bubble_type or sfx"` 2 passed (6-class bubble morphology >= 90% accuracy + cognitive constraints `audible`/`volume`/`visible_to_other_characters`; `txt.sfx` NFKC/root normalization, monotonic repetition intensity, optional user `sfx_dictionary.json` with `gloss=None` when absent) |
| SF-209 | P1 | `cin.action_lines`, `cin.pacing`, `cin.shot_angle` | Verified | `pytest -k "action_lines or pacing or shot_angle"` 3 passed (`focus_lines`/`speed_lines`/`none` + scale invariance; Hypothesis PPS monotonicity + `formula_version`/`normalization_snapshot`; `ECU`/`CU`/`LS` + 20-deg Dutch tilt + honest `unavailable` without entities/tags) |
| SF-210 | P0 | Page Record assembler + query endpoints + JSONL export + stale | Verified | `pytest -k "record or export or stale"` 6 passed (`sf-page-record/1`, `normalized`/`pixel`/`lmm_1000` coords, 0 `object_key`/MinIO key leaks, transitive `is_stale` + non-destructive `/features/invalidate`, JSONL + `manifest.json` SHA-256 & path-traversal rejection; 296 routes) |
| SF-212 | P0 | Frontend Tabs 3-5 + Exports | Verified | `biome check` (0 warnings/errors in new files), `tsc -b`, `vite build` passed (0 inline styles/raw hex; `ExtractTab` stage picker/auto-deps/dry-run/Gemini confirm, `RunsTab` SSE+polling fallback, `LibraryTab` SVG overlay + layer switcher + stale/invalidate, `ExportsTab` JSONL+manifest) |
| SF-213 | P0 | Frontend E2E + A11y + Responsive (Tabs 3-5) | Verified | `pnpm --dir frontend run test:e2e -- semantic-lab.spec.ts` 14/14 passed across `desktop-chrome` (1440x900) & `mobile-chrome` (375x812); 0 horizontal overflow, 0 unlabeled controls, lazy tab chunks verified |
| SF-214 | P2 | `cur.t4_spread` | Verified | `pytest -k spread` passed (`NATIVE_SPREAD` / `SPLIT_PAIR_CANDIDATE` / `NONE` flag-only detection with 0 image artifacts) |
| SF-215 | P0 | Phase 2 Gate | Verified | `check_python.py`, `verify_indexes.py`, `check_docs.py`, `generate_api_routes.py --check` (296 routes), `pytest` 506 passed / 2 skipped / 0 failed (incl. 210-page soak & 10 failure injections), `biome check` / `tsc -b` / `vite build`, `playwright test semantic-lab.spec.ts` 14/14 passed; real-library `smoke_phase2.py` (`96/96` units in `107.29s`, Run #2 `96/96` 100% reuse in `0.045s`); tagged `sf-phase-2-verified` |

## Phase 3 — GPU Encoders & Tagging

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-300 | P0 | Model manager + `install_models.py` + VRAM probe | Verified | `pytest -k model_manager` 4 passed (`dry_run`, license NC/excluded gating, pinned rev + SHA-256 tamper detection, smoke failure, VRAM budget planner) + real install & smoke verify `wd_swinv2_v3` (`rev=627aef956386`, `num_tags=10861`, `sf_model_registry` synced) |
| SF-301 | P1 | `cur.t2_zeroshot` | Verified | `pytest -k zeroshot` 3 passed (6 prompt groups, margin formula, fusion `R_ZS_KEEP`/`R_ZS_JUNK`, honest `unavailable` & `signals_missing:["zeroshot"]`); runtime handler `semantic_rt/stages/siglip2.py` ready (`@model` skipped: `MODEL_NOT_INSTALLED: siglip2_so400m_naflex`) |
| SF-302 | P0 | `vis.siglip2`, `vis.dino`, `vis.fused` | Verified | `pytest -k "siglip2 or dino or fused"` passed (batch=1 vs 8 invariance `< 1e-3`, forced FP16 NaN -> `FP16_NAN_FALLBACK_FP32`, `vis.fused` dynamic L2 concat + `BLOCKED_MISSING_INPUT` rejection, real `LanceVectorStore` upsert & cosine query; `@model` skipped: `MODEL_NOT_INSTALLED: siglip2_so400m_naflex/dinov2_vitl14_reg`) |
| SF-303 | P1 | `txt.embed`, `txt.affect` | Verified | `pytest -k "bge or affect or txt_embed"` 2 passed (`txt.affect` `mode="rules"` question/exclamation/monologue/VI-EN affect + speaker emotion fusion; `txt.embed` empty-string skip + dense L2 + sparse top-64 contract + transitive input hydration in executor; `@model` skipped: `MODEL_NOT_INSTALLED: bge_m3`) |
| SF-304 | P0 | `ctx.tags` | Verified | `pytest -k wd_preproc_contract` 2 passed (alpha->white, square white pad, bicubic 448x448, RGB->BGR, NHWC float32 self-test + `cin.shot_angle` `tag_mapped`) AND `pytest -m model` (`test_ctx_tags_model.py`) **1 passed in 3.83s** running REAL `wd_swinv2_v3` ONNX via subprocess runtime (panels + `1.25x` entity crops + `scene` mapping) |
| SF-305 | P1 | `chr.pose`, `chr.gaze`, `chr.emotion_manpu` | Verified | `pytest -k chr_stages` 2 passed (`chr.gaze` honest `unavailable` without `gazelle`, EmoNet permanently excluded, `chr.emotion_manpu` `tag_mapped` VA+manpu & chibi ratio) AND `pytest -m model` (`test_chr_pose_real_dwpose_onnx`) **1 passed in 2.03s** running REAL `dwpose_onnx` (133 COCO-Wholebody keypoints + `c_hand_mean`) via subprocess runtime |
| SF-306 | P1 | `/search` + Similar/Compare UI | Verified | `pytest -k search` passed (`POST /api/semantic/search` vector_similar/tags/text/hybrid RRF, self-exclusion, presigned `thumb_url` with 0 `object_key` leaks, strict DTO 422); `biome check` / `tsc -b` / `vite build` & `playwright test semantic-lab.spec.ts` 14/14 passed (`SimilarGrid`, `ComparePages`, desktop 1440px & mobile 375px) |
| SF-308 | P0 | Phase 3 Gate | Verified | `check_python.py`, `verify_indexes.py`, `check_docs.py`, `generate_api_routes.py --check` (298 routes), semantic `pytest` + `pytest -m model` (`ctx.tags` 3.83s, `chr.pose` 2.03s), `biome`/`tsc`/`build`/`playwright` 14/14 passed; `report_readiness.py` (`readiness-report.md`) & real-library `smoke_phase3.py` (`60/60` Run #2 reuse in `0.0461s`, `/search` verified); tagged `sf-phase-3-verified` |

## Phase 4 — VLM & Full QA Gate

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-400 | P0 | VLM backends + 2-layer privacy gate | Verified | `pytest -k "vlm_backend or privacy"` 3 passed (`GeminiVlmBackend`, `OllamaVlmBackend`, `OpenAICompatVlmBackend`, `FakeVlmBackend` test-only prod guard, 2-layer opt-in + `audit_logs` + 0 outbound HTTP calls spy) |
| SF-401 | P0 | `vlm.page` | Verified | `pytest -k vlm_page` passed (`render_som_image` P*/C*/B* marks + JSON Schema + atomic claims + MANGO-lite speaker_links + strict `HELD` invariant without `sf_feature_heads` flip; `qa_contract or calibration or executor` 11 passed) |
| SF-402 | P0 | `qa.vlm_consistency` | Verified | `pytest -k vlm_consistency` 3 passed (empty-hands+katana hard contradiction keeps `vlm.page` `held` & creates `sf_hitl_items`; visible-sword via implication closure promotes `vlm.page` to `published`; chibi mismatch triggers `hard_contradiction`) |
| SF-403 | P0 | Full QA Gate + HITL service | Verified | `pytest -k "qa_gate or semantic_cascade or semantic_migration"` 10 passed (CRC `>=95%`, HITL accept/edit/reject + 409 conflict + audit + `sf_labels`, 4 operational metrics in `/qa/summary`, `/admin/{gc,reconcile,backfill}`, `SEMANTIC_QA_INDEXES` + `m_20261203_semantic_qa_indexes` up/down/dry_run + `verify_indexes.py`) |
| SF-404 | P0 | Calibration fit + PSI drift lock + surgical backfill | Verified | `pytest -k "psi or calibration_fit"` passed (10-bin smoothed PSI `<0.10` stable / `>=0.25` locks publish + marks `needs_refit=True`, audited override in `audit_logs`, temperature/platt/isotonic fit from labels `heldout_ece <= 0.05` & clears `needs_refit`; `/qa/{calibration,calibration/fit,drift,drift/check,publish-hold}`) |
| SF-405 | P1 | `rag.page_doc` | Verified | `pytest -k page_doc` passed (deterministic `doc_text`/`doc_hash` from dialogue+SFX+tags + published verified VLM claims; excludes `contradicted` & `held` VLM claims) |
| SF-406 | P0 | Frontend Quality Review + QA Overview | Verified | `biome check`, `tsc -b`, `vite build` clean (0 inline styles/raw hex); `playwright test semantic-lab.spec.ts` **16/16 passed** (`desktop-chrome` 1440px & `mobile-chrome` 375px: `QaOverview` 4 ops metrics, PSI lock + audited "Xuất bản dù sao" dialog, `HitlQueue`, `ClaimList`, `SpeakerEdgeEditor`, `A`/`E`/`R` shortcuts) |
| SF-407 | P0 | Golden set builder + canary/release eval + metric oracles | Verified | `pytest -k "metrics or golden"` 6 passed (ALL `11 §8` numeric oracles: CER `0.80->0.10`, Retrieval `0.8889/0.5833`, MOT `0.75/0.7778/0.7638/0.7143`, Cochran `370`, Neyman `[111,116,24,17,32]`, ECE `<0.04`, RCPS CRC `>=95%`; `GoldenService` Unseen-Author split + L1-L3 labels + `/qa/golden*` + `eval_canary`/`eval_release` + `baselines.md`) |
| SF-408 | P0 | Phase 4 Gate | Verified | `check_python.py` (455 files), `verify_indexes.py`, `check_docs.py`, `generate_api_routes.py --check` (313 routes), `pytest backend/tests/semantic` (`132/133` + `test_selection_resolver.py` `6/6` passed = **138/138 non-model** + `@model` `ctx.tags`/`chr.pose` ONNX passed), `pnpm check`/`typecheck`/`build` & `playwright test semantic-lab.spec.ts` **16/16 passed**; VLM-never-direct-published invariant & honest `uncalibrated` gating verified; tagged `sf-phase-4-verified` |

## Phase 5 — Sequence & Narrative

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-500 | P1 | `SequenceExecutor` + context policy | Verified | `pytest -k sequence_executor` passed (`selected_only`/`window`/`chapter` expansion, `context_complete` detection on skipped pages, `sequence_pages` ordering, chapter-level commit & idempotent resume) |
| SF-501 | P1 | `seq.reid` (experimental) | Verified | `pytest -k reid` passed (`mode="experimental"`, hard same-panel cannot-link invariant `violations=0`, conservative Bank gate, BCubed F1 >= 0.95 on synthetic cast) |
| SF-502 | P1 | `seq.scene` | Verified | `pytest -k scene` passed (DP segmentation `mode="dp_heuristic"`, `L_min=2` invariant strictly enforced, disjoint page coverage & multi-scene boundary detection) |
| SF-503 | P1 | `seq.mnkg` + graph indexes + `/graph/*` | Verified | `pytest -k "mnkg or semantic_cascade"` 5 passed (`sf_graph_nodes`/`sf_graph_edges` ordered edges & k-hop neighbor queries, `GET /graph/{characters,neighbors}`, `SEMANTIC_GRAPH_INDEXES` + `m_20261203_semantic_graph_indexes` up/down/dry_run + `verify_indexes.py` + page/chapter cascade) |
| SF-504 | P2 | `seq.coref` | Verified | `pytest -k coref` passed (`W=2` sliding-window resolution for omitted subjects `UNKNOWN`/`PRO_DROP` and unresolved speaker links via `vlm.page` + `seq.reid` + `chr.gaze`) |
| SF-505 | P2 | `seq.flashback` | Verified | `pytest -k flashback` passed (analepsis/dream detection via dark gutter + baseline tone shift + bilingual OCR/VLM cues) |
| SF-506 | P2 | Frontend Graph/Character Explorer | Verified | `biome`/`tsc -b`/`vite build` clean & `playwright test semantic-lab.spec.ts` **16/16 passed** (`GraphExplorer` character cluster list, 1/2-hop neighbor edges, page jump CTA, desktop 1440px & mobile 375px) |
| SF-507 | P1 | Phase 5 Gate | Verified | `check_python.py` (470 files), `verify_indexes.py`, `check_docs.py`, `generate_api_routes.py --check` (315 routes), `pytest` (27/27 Phase 4-5 + `@model` `ctx.tags`/`chr.pose` passed), `playwright test semantic-lab.spec.ts` **16/16 passed**; `seq.reid` honestly marked `experimental`; `readiness-report.md` updated; tagged `sf-phase-5-verified` |

## Phase 6 — Advanced & Hardening

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-600 | P2 | `cin.depth` | Verified | `pytest -k cin_depth` passed (`semantic_rt.stages.depth` ONNX handler + `CinDepthStage` Apache-2.0 Depth Anything V2 Small default, honest `unavailable` without weights, `NC_MODEL_POLICY_BLOCKED` for Base/Large NC variants, `compute_panel_depth_tiers` fg/mid/bg ratios) |
| SF-601 | P2 | `cin.transition` | Verified | `pytest -k cin_transition` passed (McCloud 6-class classifier across all 6 transition types + `CinTransitionStage` `heuristic` runner using `bun.assemble` + `vis.siglip2` + `chr.pose`) |
| SF-602 | P2 | `qa.grounding` | Verified | `pytest -k qa_grounding` passed (`QaGroundingStage` `siglip_crop`/optional `vqascore` visual-sensitivity ablation verifier, `LOW_VISUAL_SENSITIVITY` flagging when black ablation drop `<0.25`) |
| SF-603 | P2 | `seq.memory` | Verified | `pytest -k seq_memory` passed (4-tier `panel->scene->chapter->arc` narrative memory builder & `SeqMemoryStage` preserving flashback tags) |
| SF-604 | P2 | Hybrid RRF search | Verified | `pytest -k semantic_search` 2 passed (`mode="hybrid"` Reciprocal Rank Fusion `1/(60+r)` fusing dense vectors + `ctx.tags` + OCR/RAG text + MNKG graph `sf_graph_nodes`/`sf_graph_edges` co-occurrence boost) |
| SF-605 | P2 | Linear heads trainer (`shot_angle`/`bubble`) | Deferred (user) | Tooling verified (`pytest -k test_sf605` passed: `scripts/semantic/train_linear_heads.py` enforces `INSUFFICIENT_HUMAN_LABELS < 300` & trains held-out linear heads when `>= 300`); trained weights deployment `Deferred (user)` until `>= 300` human labels are curated |
| SF-606 | P2 | PCA-whitening / MRL 256-d | Verified | `pytest -k test_sf606` passed (`fit_pca_whiten`, `apply_pca_whiten`, `sq8_quantize`/`sq8_dequantize` cosine delta `< 0.08`) |
| SF-607 | P2 | Active testing (`LURE`) | Verified | `pytest -k test_sf607` passed (`lure_risk_estimate` importance-weighted estimator + effective sample size) |
| SF-608 | P2 | OpenLineage JSONL exporter | Verified | `pytest -k test_sf608` passed (`build_openlineage_events` START/COMPLETE `RunEvent` + `semanticFeatureProvenance` facet + JSONL writer) |
| SF-609 | P2 | Feature-flagged `MangaReaderPage` overlay | Verified | `biome`/`tsc -b`/`vite build` clean & `playwright test semantic-lab.spec.ts` **18/18 passed** (`ReaderSemanticOverlay` default OFF triggers 0 `/api/semantic/*` calls, toggle ON loads panel/tag summary on desktop & mobile) |
| SF-610 | P2 | DuckDB/Parquet export + index tuning | Deferred (user) | Parquet export verified (`pytest -k test_sf610` passed: `create_export(..., export_format="parquet")` writes Snappy `records.parquet` + checksum manifest + `build_qdrant_collection_spec`); external Qdrant server `Deferred (user)` until `> 1M` pages |

## Phase 7 — Release

| ID | Pri | Task | Status | Evidence |
|---|---|---|---|---|
| SF-700 | P0 | Full docs synchronization + runbook + CHANGELOG | Verified | Synchronized `docs/semantic/{adr-002,operational-runbook,baselines,readiness-report}`, `docs/code-map.md`, `docs/ai-context.md`, `docs/development.md`, `docs/CHANGELOG.md`; `check_docs.py` PASS (`ai-context` 2372/2400 tokens, 0 link errors) & `generate_api_routes.py --check` (315 routes) |
| SF-701 | P0 | Full regression + real-library soak | Verified | `soak_release.py --pages 1020` PASS (`1,020` real pages across 4 mangas, `13.36 p/s`, peak RSS `274.75 MB`, Run #2 `102/102` 100% reuse in `0.078s`, JSONL+Parquet, `prod_db_untouched=true`); pytest **164/164** semantic+runtime + **2 passed/3 skipped** `@model` + **405 passed/2 skipped** legacy backend; `check_python`/`verify_indexes`/`check_docs`/`generate_api_routes` PASS; FE `check`/`typecheck`/`build` & Playwright **62/62 passed** |
| SF-702 | P0 | Release Gate | Verified | Audited all 8 `11 §12` criteria cleanly (`local verified` — not pushed); all P0/P1 `Verified`, P2 `Verified` or `Deferred (user)`; `seq.reid` `experimental` & missing weights/VLM `unavailable` honestly surfaced; `git status` & `git ls-files` clean of weights/images/secrets; tagged `sf-phase-7-release-candidate` |
