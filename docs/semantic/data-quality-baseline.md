# Semantic Feature Extraction — Real-Data Quality Baseline (`DQ-01..DQ-20`)

> **Scope**: Automated real-data quality gate **v2** (`RD-11` + `NX-05`) complementing synthetic/contract tests and JUnit readiness (`readiness-report.md`).  
> **Reference corpus (v3->v4 baseline)**: 30 real pages of *"Mushroom Bamboo Shoot"* (`manga_id=6aa56bcc357b828efcc01d9e`, `chapter_id=6abe554c566df292d1ae7563`, GTX 1660 Ti `gpu6`, 8/8 permissive models verified).  
> **Multi-title sweep (`NX-06`, Audit v4)**: 4 diverse real chapters (`98` eligible/evaluated pages total across `en` & `vi`, action/horror/SFX/web comic).

---

## 1. Audit v3 Baseline Comparison (`Mushroom Bamboo Shoot`, `DQ-01..DQ-15`)

| Code | Metric | Audit v3 Baseline (`exp-956f0e3db031`, `e018a40`, 30p) | Pre-Fix Export (`exp-b44e3e259be7`, 30p) | Post `RD-01..RD-12` (`exp-1d77f43f5ca8`, 28p, `compact=true`) | Threshold | Status |
|---|---|---|---|---|---|---|
| **DQ-01** | Panels/page (median) & backend | `2.0` (`opencv` 30/30) — FAIL | `2.0` (`opencv` 30/30) — FAIL | **`5.0`** (`min=2 max=8`, `manga109_yolo` 28/28) | `>= 3.0` | **PASS** |
| **DQ-02** | Balloons/page (`p95`) | `72` (`med=42.0`) — FAIL | `72` (`med=42.0`) — FAIL | **`10`** (`med=4.0`) | `<= 25` | **PASS** |
| **DQ-03** | Balloons / text (median) | `8.3` — FAIL | `4.9` — FAIL | **`1.0`** | `<= 3.0` | **PASS** |
| **DQ-04** | `SPLASH_PAGE` ratio | `0.27` (`8/30`) — WARN | `0.27` (`8/30`) — WARN | **`0.00`** (`0/28`) | `<= 0.10` | **PASS** |
| **DQ-05** | Long EN text with spaces | `0.00` (`0/77`) — FAIL | `0.96` — PASS | **`1.00`** (`117` valid) | `>= 0.80` | **PASS** |
| **DQ-06** | `lang=ja` with `>=50%` Latin | `0.39` (`15/38`) — FAIL | `0.08` (`2/26`) — FAIL | **`0.00`** (`0/4`) | `<= 0.05` | **PASS** |
| **DQ-07** | Token `>15` chars | `0.69` — FAIL | `0.01` — PASS | **`0.03`** (`4/136`) | `<= 0.15` | **PASS** |
| **DQ-08** | `rag.page_doc` non-empty | `0.00` (`0/30`) — FAIL | `1.00` (`28/28`) — PASS | **`1.00`** (`26/26`) | `>= 0.90` | **PASS** |
| **DQ-09** | Emotion top share (excl. `unknown`) | `embarrassed=0.56` — FAIL | `disgusted=0.35` — PASS | **`disgusted=0.28`** (`unknown=33`) | `<= 0.40` | **PASS** |
| **DQ-10** | Bubble type top share | `NARRATION_BOX=0.75` — FAIL | `SHOUT=0.43` (1,218 blobs) | **`NORMAL=0.42`** (135 verified) | `<= 0.60` | **PASS** |
| **DQ-11** | Shot/camera angle | `None=0.23`, `['eye_level']` | `None=0.23`, `['eye_level']` | **`None=0.00`**, `['eye_level', 'high', 'low']` | `<=0.10`, `>=2` angles | **PASS** |
| **DQ-12** | Record size (median KB/p) | `224 KB` — WARN | `426.1 KB` — WARN | **`87.7 KB`** (`-72.5%` vs full) | `<= 120 KB` | **PASS** |
| **DQ-13** | Missing `provenance.models` | `30/30` — WARN | `0/30` — PASS | **`0/28`** | `0` | **PASS** |
| **DQ-14** | Stale features in export | `0` — PASS | `120` — WARN | **`0`** | `0` | **PASS** |
| **DQ-15** | Speaker Top1≈Top2 (`<0.05`) | `0.79` — WARN | `0.66` — WARN | **`0.09`** (`proximity_v1` / `tail_geometry_v1`) | `<= 0.50` & honest | **PASS** |
| **Total** | **DQ v1 Gate** | **9 FAIL / 5 WARN / 1 PASS** | **4 FAIL / 5 WARN / 6 PASS** | **0 FAIL / 0 WARN / 15 PASS** | **0 FAIL** | **PASS** |

---

## 2. Audit v4 Delta (`NX-01`, `NX-02`, `NX-05`) on *Mushroom Bamboo Shoot* (DQ Gate v2)

Comparing v3 export under DQ v2 (`dq_v2_baseline.json`) vs post-`NX-01/02` export (`exp-a49675a6a58a`, `28` eligible pages):

| Code | Check (DQ v2) | v3 Export (`dq_v2_baseline`) | v4 Export (`exp-a49675a6a58a`) | Delta | Status |
|---|---|---|---|---|---|
| **DQ-07** | Texts with token `>15` chars | `0.03` (`4/136`) | **`0.01`** (`2/136`) | **`-0.02`** | **PASS** |
| **DQ-09b** | Emotion `unknown` ratio | `0.28` (`33/120`) | **`0.28`** (`33/120`) | `+0.00` | **PASS** |
| **DQ-16** | Text assigned to balloon | `0.98` (`137/140`) | **`0.98`** (`137/140`) | `+0.00` | **PASS** |
| **DQ-17** | `low_plausibility` ratio | `0.03` (`valid=136, lp=4`) | **`0.03`** (`valid=128, valid_sfx=8, lp=4`) | `+0.00` | **PASS** |
| **DQ-18** | Glued contractions (`DON'TYOU…`) | `0.09` (`12/132`) — WARN | **`0.00`** (`0/124`) | **`-0.09`** | **PASS** |
| **DQ-19** | `I→T` confusion (`T'M`, `T'LL`…) | `0.03` (`4/132`) — WARN | **`0.00`** (`0/124`) | **`-0.03`** | **PASS** |
| **DQ-20** | Text pages with 0 balloons | `0.04` | **`0.04`** | `+0.00` | **PASS** |
| **Total** | **DQ v2 (21 checks)** | **FAIL=0 WARN=2 PASS=19** | **FAIL=0 WARN=0 PASS=21** | **`-2 WARN`** | **PASS** |

- **`NX-01` rules triggered on real data**: `contraction_split=22`, `viterbi_word_split=75`, `comic_font_tma=1`, `split_i_negation=5`, `comic_font_i_t=5`; `rotation_applied={'0': 140}` (fast path).
- **`NX-02` SFX routing verified**: `valid_sfx=8`, **`routed_to_rag_sfx=8`**, **`leaked_to_dialogue=0`** (fixed SFX-only page fallback bug in `rag_page_doc.py` caught on page `6e7d82bf`).

---

## 3. Audit v4 Multi-Title Generalization Sweep (`NX-06`, DQ v2)

| Code | Check | *Mushroom Bamboo Shoot* (`en`, 28p, `exp-a49675a6a58a`) | *Chainsaw Man* Ch.2 (`vi` action, 25p, `exp-ca25f857242b`) | *Kaguya Doujin* Ch.1 (`en` web comic, 20p, `exp-8048e85c8c4b`) | *Psyren* Ch.2 (`en` action, 25p, `exp-379d49419402`) |
|---|---|---|---|---|---|
| **DQ-01** | Panels/p (med, min..max) | `5.0` (`2..8`) PASS | `5.0` (`0..9`) PASS | `4.0` (`0..6`) PASS | `6.0` (`0..9`) PASS |
| **DQ-05** | Long EN w/ spaces | `1.00` PASS | `1.00` PASS | `1.00` PASS | `0.98` PASS |
| **DQ-06** | `ja` w/ `>=50%` Latin | `0.00` PASS | `0.00` PASS | `0.00` PASS | `0.00` PASS |
| **DQ-07** | Token `>15` chars | `0.01` PASS | `0.00` PASS | `0.00` PASS | `0.00` PASS |
| **DQ-08** | `rag.page_doc` non-empty | `1.00` (`26/26`) PASS | `1.00` (`24/24`) PASS | `1.00` (`19/19`) PASS | `1.00` (`25/25`) PASS |
| **DQ-09** | Emotion top (excl. unk) | `disgusted=0.28` PASS | `sad=0.21` PASS | `embarrassed=0.25` PASS | `angry=0.45` **FAIL*** |
| **DQ-09b** | Emotion `unknown` ratio | `0.28` PASS | `0.47` PASS | `0.27` PASS | `0.31` PASS |
| **DQ-10** | Bubble top share | `NORMAL=0.42` PASS | `NORMAL=0.57` PASS | `NORMAL=0.58` PASS | `NORMAL=0.56` PASS |
| **DQ-12** | Median record KB | `87.9` PASS | `84.1` PASS | `81.0` PASS | `96.9` PASS |
| **DQ-14** | Stale features | `0` PASS | `0` PASS | `0` PASS | `0` PASS |
| **DQ-15** | Speaker Top1≈Top2 | `0.09` PASS | `0.06` PASS | `0.10` PASS | `0.10` PASS |
| **DQ-16** | Text→balloon rate | `0.98` PASS | `0.57` **WARN** | `0.73` **WARN** | `0.87` **WARN** |
| **DQ-17** | `low_plausibility` | `0.03` (`sfx=8`) PASS | `0.23` (`lp=28, sfx=1`) **WARN** | `0.04` (`sfx=1`) PASS | `0.05` (`sfx=4`) PASS |
| **DQ-18** | Glued contractions | `0.00` PASS | `0.00` PASS | `0.00` PASS | `0.00` PASS |
| **DQ-19** | `I→T` confusion | `0.00` PASS | `0.00` PASS | `0.00` PASS | `0.00` PASS |
| **DQ-20** | Text pages, 0 balloons | `0.04` PASS | `0.16` PASS | `0.10` PASS | `0.04` PASS |
| **Total** | **PASS / WARN / FAIL** | **21 / 0 / 0** | **19 / 2 / 0** | **20 / 1 / 0** | **19 / 1 / 1*** |

### Real-Data Findings & Explicit Waivers (`NX-06`)

1. **\*`Psyren` Ch.2 `DQ-09 = angry=0.45` — Explicit Genre-Skew Waiver**: Threshold `0.40` is intentionally kept strict. Across all 4 titles the dominant emotion shifts naturally with story tone (*Mushroom*=`disgusted 0.28`, *Chainsaw Man*=`sad 0.21`, *Kaguya*=`embarrassed 0.25`, *Psyren* battle chapter=`angry 0.45`, `scared 0.25`), confirming non-collapse. `chr.emotion_manpu` remains `experimental: true` / `T0_UNCALIBRATED` and collapsed in the UI inspector until calibrated via `NX-04` on real user `NX-03` labels.
2. ***`Chainsaw Man` Ch.2 (`vi`) `DQ-17 = 0.23` — Real PP-OCR Vietnamese Finding**: RapidOCR (`ppocr` Latin weights) drops Vietnamese diacritics, leaving **`vi-tagged valid = 0`** and **`en-tagged valid = 92`**. English `wordninja` plausibility then marks 28 diacritic-less Vietnamese spans as `low_plausibility`. Planned future improvement: integrate a Vietnamese-aware OCR recognizer (e.g., VietOCR / PaddleOCR `vi`) when `chapter_language == "vi"`.
3. **`DQ-16` on action/web comic chapters**: Lower text-to-balloon ratios (`0.57`–`0.87`) reflect genuine unboxed SFX, narration margins, and doujin side captions rather than detector collapse (`DQ-03 = 1.0` across all 4 titles).
4. **0-panel pages & `vis.fused`**: 1 page each in *Chainsaw Man*, *Kaguya*, and *Psyren* had `panels=0`; `vis.fused` returned `BLOCKED_MISSING_INPUT` (honest fail-fast; zero-padding is forbidden).
5. **Corpus Language Composition**: Local MongoDB currently holds `2,379` `en` chapters and `351` `vi` chapters (`0` raw `ja` chapters). Japanese vertical RTL line-ordering is verified via deterministic unit tests in `backend/tests/semantic/unit/test_txt_ocr.py`.

---

## 4. Running the DQ Gate v2 & Baseline Diff

```bash
# CLI with baseline comparison
uv run --project backend python scripts/semantic/data_quality_report.py <records.jsonl> \
  --manifest <manifest.json> --baseline <prev_dq.json> --json <out_dq.json>
```

- **Backend API**: `POST/GET /api/semantic/exports/{export_id}/dq-report` automatically attaches `baseline_export_id` and `baseline_diff` from the most recent prior export on the same source.
- **UI**: `ExportsTab` -> `ExportCard` -> `ExportDqReportPanel` displays `DQ-01…20`, status badges, remediation hints, and `"Δ so với export trước"`.

---

## 5. Honest Scope & Limitations

- Automated DQ checks measure structural/distributional health, **not** human-labeled accuracy.
- Ready-to-fill human Golden Set CSV templates are generated locally (gitignored) at `.local/gold-template/` via `scripts/semantic/make_gold_template.py`. Import & score in Semantic Lab Tab 6 (`GoldCsvImportCard`) or via `scripts/semantic/score_gold.py`.
