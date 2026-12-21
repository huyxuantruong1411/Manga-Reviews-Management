# Semantic Feature Extraction — Real-Data Quality Baseline (`DQ-01..DQ-15`)

> **Scope**: Automated real-data quality gate (`RD-11`) complementing synthetic/contract tests and JUnit readiness (`readiness-report.md`).  
> **Reference corpus**: 30 real pages of *"Mushroom Bamboo Shoot"* (`manga_id=6aa56bcc357b828efcc01d9e`, `chapter_id=6abe554c566df292d1ae7563`, `set_id=set-c393f5b4c4c7`, GTX 1660 Ti `gpu6`, all 8/8 permissive models verified).

---

## 1. Before / After Real-Data Comparison (`DQ-01..DQ-15`)

| Code | Metric | Audit v3 Baseline (`exp-956f0e3db031`, `e018a40`, 30p) | Attached Pre-Fix Export (`exp-b44e3e259be7`, 30p) | Post `RD-01..RD-12` Verified (`exp-1d77f43f5ca8`, 28 eligible p, `compact=true`) | Threshold (PASS) | Status |
|---|---|---|---|---|---|---|
| **DQ-01** | Panels/page (median) & layout backend | `2.0` (`min=1 max=7`, `opencv` 30/30) — FAIL | `2.0` (`min=1 max=7`, `opencv` 30/30) — FAIL | **`5.0`** (`min=2 max=8`, `manga109_yolo` 28/28) | `3..10`, model-first | **PASS** |
| **DQ-02** | Balloons/page (`p95`) | `72` (`median=42.0`) — FAIL | `72` (`median=42.0`) — FAIL | **`10`** (`median=4.0`) | `<= 25` | **PASS** |
| **DQ-03** | Balloons / text regions (median) | `8.3` — FAIL | `4.9` — FAIL | **`1.0`** | `<= 2.0` | **PASS** |
| **DQ-04** | `SPLASH_PAGE` ratio | `0.27` (`8/30`) — WARN | `0.27` (`8/30`) — WARN | **`0.00`** (`0/28`, `0/30` after RD-12 curation) | `<= 0.15` | **PASS** |
| **DQ-05** | Long EN text (`>=15` chars) containing spaces | `0.00` (`0/77`) — FAIL | `0.96` (`142` valid) — PASS | **`1.00`** (`117` valid; `4` `low_plausibility` excluded) | `>= 0.85` | **PASS** |
| **DQ-06** | `lang=ja` with `>=50%` Latin chars | `0.39` (`15/38`) — FAIL | `0.08` (`2/26`) — FAIL | **`0.00`** (`0/4`) | `<= 0.05` | **PASS** |
| **DQ-07** | Texts with token `>15` chars | `0.69` — FAIL | `0.01` (`5/335`) — PASS | **`0.03`** (`4/136` kept; `4` `low_plausibility` excluded) | `<= 0.10` | **PASS** |
| **DQ-08** | `rag.page_doc` non-empty when page has OCR | `0.00` (`0/30`) — FAIL | `1.00` (`28/28`) — PASS | **`1.00`** (`26/26` pages with valid OCR) | `>= 0.95` | **PASS** |
| **DQ-09** | Emotion dominant class share (excl. `unknown`) | `embarrassed=0.56` — FAIL | `disgusted=0.35` — PASS | **`disgusted=0.28`** (`unknown=33`, 8 active classes) | `<= 0.40` | **PASS** |
| **DQ-10** | Bubble type dominant class share | `NARRATION_BOX=0.75` (0 NORMAL/SHOUT/THOUGHT) — FAIL | `SHOUT=0.43` (1,218 OpenCV blobs) — PASS* | **`NORMAL=0.42`** (`NORMAL=57, SHOUT=40, NARRATION_BOX=22, THOUGHT=15, ELECTRONIC=1`; 135 verified balloons) | `<= 0.60` | **PASS** |
| **DQ-11** | Shot/camera angle non-degenerate | `None=0.23`, `['eye_level']` — WARN | `None=0.23`, `['eye_level']` — WARN | **`None=0.00`**, `['eye_level', 'high', 'low']` | `>=2` distinct angles or honest `None` (`<=0.40`) | **PASS** |
| **DQ-12** | Record size (median KB/page) | `224 KB` — WARN | `426.1 KB` — WARN | **`87.7 KB`** (`compact=true`; `2,283.7 KB` / 28p vs `319.7 KB/p` mean full) | `<= 120 KB` | **PASS** |
| **DQ-13** | Records missing `provenance.models` | `30/30` — WARN | `0/30` — PASS | **`0/28`** | `0` | **PASS** |
| **DQ-14** | Stale features in export | `0` — PASS | `120` (`seq.reid` provenance bug) — WARN | **`0`** | `0` | **PASS** |
| **DQ-15** | Speaker Top1≈Top2 (`<0.05`) & honest method | `0.79` (`tail_geometry_v1` w/o tails) — WARN | `0.66` (`tail_geometry_v1` w/o tails) — WARN | **`0.09`** (`proximity_v1=72, tail_geometry_v1=66, unavailable_no_entities=2`) | `<= 0.25` & honest method | **PASS** |
| **Total** | **Overall DQ Gate** | **9 FAIL / 5 WARN / 1 PASS** | **4 FAIL / 5 WARN / 6 PASS** | **0 FAIL / 0 WARN / 15 PASS** | **0 FAIL** | **PASS** |

*\*Note on `exp-b44e3e259be7` `DQ-10`: passed top-class share only across 1,218 unverified OpenCV blobs (`DQ-02/03` failed with `p95=72` balloons/page).*

---

## 2. Export Size Comparison (`RD-09`)

| Export | Mode | Records | Total Size | Per-Page Size | Notes |
|---|---|---|---|---|---|
| `exp-b44e3e259be7` (pre-RD) | legacy full | 30 | `12,783 KB` | `426.1 KB` median | Duplicated `bun.*` bundle + full-chapter `seq.mnkg` (`~156 KB`/page) + `chr.pose` keypoints |
| `exp-c554104b3b0d` (post-RD) | `compact=false` | 28 | `8,950.6 KB` | `319.7 KB` mean | Complete raw stages retained on demand (`--compact false` / UI toggle off) |
| `exp-1d77f43f5ca8` (post-RD default) | `compact=true` | 28 | **`2,283.7 KB`** | **`87.7 KB` median** | **72.5% smaller**; omits duplicate `bun.*` & raw keypoints (retains `pose_summary`), page-scopes `seq.mnkg`/`seq.reid`/`seq.scene` |

---

## 3. Running the DQ Gate (Release Gate `11 §12`)

The DQ gate is available in three forms:

1. **CLI** (pure stdlib, exit code `1` on any `FAIL`, `0` on `PASS`/`WARN`):
   ```bash
   uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> --manifest <manifest.json>
   # JSON output for CI/tooling:
   uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> --manifest <manifest.json> --json
   ```
2. **Backend API**:
   - `POST /api/semantic/exports/{export_id}/dq-report` (computes & persists `sf_exports.dq_report`)
   - `GET /api/semantic/exports/{export_id}/dq-report` (reads stored report or computes on demand)
3. **Semantic Lab UI (`ExportsTab` -> `ExportCard` -> `ExportDqReportPanel`)**:
   - Displays summary badges (`PASS`/`WARN`/`FAIL`), expandable `DQ-01..DQ-15` diagnostics, and one-click refresh.

---

## 4. Stage I/O Contracts & Real-Shape Fixtures (`RD-10`)

- Machine-checked contracts live in [`backend/services/semantic/stages/io_contracts.py`](../../backend/services/semantic/stages/io_contracts.py) and cover all 41 stages via AST scan (`scan_stage_upstream_reads_ast`) + schema path checks (`test_stage_io_contracts.py`).
- Scrubbed real-shape fixtures (`30` stages) live in `backend/tests/fixtures/semantic/real_shapes/*.json`, generated via:
  ```bash
  uv run --project backend python scripts/semantic/extract_real_shapes.py <records_full.jsonl>
  ```
  Every extraction enforces regex ID/UUID/SHA redaction and a strict `<20`-char copyright substring leak assertion.

---

## 5. Honest Scope & Limitations

- Measured on **30 real pages of a single title** (`6aa56bcc357b828efcc01d9e`, predominantly uppercase English dialogue with 1 Japanese magazine cover excluded by curation).
- `DQ-01..DQ-15` are automated structural & distributional health gates, **not** substitutes for human-labeled golden accuracy (`UP-02` curation calibration `>=100` pages, `UP-03` golden `L1-L3` ~300 pages, `UP-11` linear heads `>=300` labels, OCR CER/WER via `scripts/semantic/benchmark_ocr.py`).
- Visual spot-check of ~10 pages in Semantic Lab Library overlay (frames, balloons, OCR boxes, reading order, speaker links) remains recommended for human sign-off.
