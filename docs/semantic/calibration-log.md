# Curation Threshold Calibration Log

> Records stratified library calibration runs (`scripts/semantic/calibrate_curation.py`) and label acceptance audits.
> Proposed thresholds are **never** auto-applied; users review distributions and apply explicitly via UI or local config.

## Baseline

- **Current defaults**: see [curation_thresholds.default.yaml](../../backend/services/semantic/schemas/curation_thresholds.default.yaml)
- **Acceptance criteria**: `precision_eligible >= 0.95`, `junk_recall >= 0.85`, `false_exclude_rate <= 0.03` on at least 100 labeled pages (>= 30 junk)
- **Status prior to Phase 1 real-library run**: `uncalibrated_insufficient_labels` (`conf_status: uncalibrated`)

## Phase 1 Gate Dry-Run (`cal-cb928cba580e`, 2026-11-30)

- **Command**: `uv run --project backend python scripts/semantic/calibrate_curation.py --sample 200 --dry-run`
- **Sample size**: `200` pages stratified across local library mangas (`~1/3` chapter front/end edge stratum, `~2/3` interior narrative stratum; read-only `--dry-run`, zero writes to `manga_library` or `sf_curation_runs`)
- **Observed `ELIGIBLE` ratio**: `83.5%` (`167 / 200` pages)
- **Observed `EXCLUDED_*` + `REVIEW` ratio**: `16.5%` (`33 / 200` pages; intentionally enriched `1/3` edge stratum surfaces `THRESHOLD_TOO_STRICT_WARNING` at `16.5% > 15%`)
- **Unsupervised Li threshold `what_if` delta**: `2 / 200` pages changed under proposed thresholds (not auto-applied)
- **Labeled acceptance (`04 §8` item 6)**: `uncalibrated_insufficient_labels` (`n_labels = 0 / 100`, `n_junk = 0 / 30`, `accepted = false`) — recorded honestly as `Deferred(user): chưa có >= 100 nhãn người dùng` with `conf_status = "uncalibrated"`

## Audit v3 Real-Data Curation Re-Run (`RD-12`, 2026-12-21)

- **Trigger**: Upgrade of `cur.t2_layout` to `v1.1.0` (`manga109_yolo` ONNX model-first panels & text-verified balloons, replacing OpenCV-first fallback that merged panels into `panel_count <= 1`).
- **Scope**: 30 real pages of *"Mushroom Bamboo Shoot"* (`manga_id=6aa56bcc357b828efcc01d9e`, `chapter_id=6abe554c566df292d1ae7563`).
- **`SPLASH_PAGE` diff**: `8 / 30 (27%)` -> **`0 / 30 (0%)`** (`DQ-04: PASS`; median `panel_count` jumped from `2.0` -> `5.0`, `min=2 max=8`).
- **Eligibility status diff (`2 / 30` pages changed)**:
  - `a21c89d3-adb2-4607-bcfa-c7045d849314` (Japanese magazine cover): `ELIGIBLE` -> `EXCLUDED_NON_NARRATIVE_COVER`
  - `bec949ef-6f61-4791-935a-628d2d46f291` (low-information page): `ELIGIBLE` -> `EXCLUDED_LOW_INFO`
  - Remaining narrative pages: **`28 / 30 ELIGIBLE`** (0 `REVIEW`, 2 `EXCLUDED_*`).
- **Thresholds & labeled acceptance (`UP-02`)**: Default YAML thresholds unchanged (no auto-apply); `sf_labels = 0 / 100` remains honestly `Deferred(user)` until human labels are collected.
