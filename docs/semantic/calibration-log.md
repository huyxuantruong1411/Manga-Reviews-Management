# Curation Threshold Calibration Log

> Records stratified library calibration runs (`scripts/semantic/calibrate_curation.py`) and label acceptance audits.
> Proposed thresholds are **never** auto-applied; users review distributions and apply explicitly via UI or local config.

## Baseline

- **Current defaults**: see [curation_thresholds.default.yaml](../../backend/services/semantic/schemas/curation_thresholds.default.yaml)
- **Acceptance criteria**: `precision_eligible >= 0.95`, `junk_recall >= 0.85`, `false_exclude_rate <= 0.03` on at least 100 labeled pages (>= 30 junk)
- **Status prior to Phase 1 real-library run**: `uncalibrated_insufficient_labels` (`conf_status: uncalibrated`)
