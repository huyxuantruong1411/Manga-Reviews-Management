-- Verify Gold statistical safeguards and anti-leakage guarantees:
-- 1. Immature backlog cohorts must never report non-null completion rate.
select 'immature_cohort_leak' as err, mart_row_key
from {{ ref('gld_backlog_velocity') }}
where not is_cohort_matured and cohort_completion_rate is not null

union all

-- 2. Tag synergy must never include self-pairs or duplicate unordered pairs.
select 'self_tag_pair' as err, mart_row_key
from {{ ref('gld_tag_synergy') }}
where tag_id_a >= tag_id_b

union all

-- 3. Taste calibration shrunk mean must stay bounded between raw mean and global mean (inclusive).
select 'shrinkage_out_of_bounds' as err, mart_row_key
from {{ ref('gld_taste_calibration') }}
where rated_manga_count > 0
  and (
      shrunk_mean_personal_rating < least(raw_mean_personal_rating, global_baseline_mean) - 1e-9
      or shrunk_mean_personal_rating > greatest(raw_mean_personal_rating, global_baseline_mean) + 1e-9
  )

union all

-- 4. Benjamini-Hochberg FDR q-values must be bounded in [0, 1] and >= p_value.
select 'taste_fdr_q_invalid' as err, mart_row_key
from {{ ref('gld_taste_calibration') }}
where fdr_q_value is not null
  and (fdr_q_value < 0 or fdr_q_value > 1 or fdr_q_value < p_value - 1e-9)

union all

select 'synergy_fdr_q_invalid' as err, mart_row_key
from {{ ref('gld_tag_synergy') }}
where pair_fdr_q_value is not null
  and (pair_fdr_q_value < 0 or pair_fdr_q_value > 1 or pair_fdr_q_value < pair_p_value - 1e-9)

union all

-- 5. Insight feed must never leak insufficient_data except OCR_COVERAGE_LOW.
select 'weak_insight_leak' as err, mart_row_key
from {{ ref('gld_insight_feed') }}
where reliability_status = 'insufficient_data'
  and insight_type <> 'OCR_COVERAGE_LOW'

union all

-- 6. Insight priority must stay in [0, 100] and data_quality/ocr capped at 70.
select 'insight_priority_out_of_bounds' as err, mart_row_key
from {{ ref('gld_insight_feed') }}
where priority_score < 0
   or priority_score > 100
   or (insight_family in ('data_quality', 'ocr') and priority_score > 70.0001)

union all

-- 7. Predicted ratings must remain clamped within [1.0, 10.0].
select 'predicted_rating_out_of_bounds' as err, mart_row_key
from {{ ref('gld_manga_insight_profile') }}
where predicted_rating is not null
  and (predicted_rating < 1.0 or predicted_rating > 10.0)
