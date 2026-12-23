with taste_backlog_counts as (
    select
        trim(t.tag_id) as tag_id,
        count(*) as backlog_count
    from {{ ref('gld_manga_insight_profile') }} mp,
    unnest(string_split(coalesce(mp.tag_ids_csv, ''), ',')) as t(tag_id)
    where mp.read_status in ('unread', 'plan_to_read')
      and mp.publication_status = 'completed'
      and trim(t.tag_id) <> ''
    group by 1
),
stale_backlog_stats as (
    select
        count(*) as total_backlog_count,
        count(*) filter (where is_stale_backlog) as stale_count,
        median(backlog_age_days) as median_age_days,
        quantile_cont(backlog_age_days, 0.90) as p90_age_days
    from {{ ref('gld_manga_insight_profile') }}
    where read_status in ('unread', 'plan_to_read', 'on_hold')
      and backlog_age_days is not null
),
action_counts as (
    select
        count(*) filter (where is_completed_unrated) as completed_unrated_count,
        count(*) filter (where is_reviewed_unrated) as reviewed_unrated_count,
        count(*) filter (where is_fav_creator_unread_completed) as fav_creator_unread_count,
        count(*) filter (where is_award_winning_unread_completed) as award_unread_count,
        count(*) filter (where is_on_hold_pub_completed) as on_hold_completed_count,
        count(*) filter (where is_read_completed_pub_ongoing) as done_ongoing_count,
        count(*) filter (where is_real_metadata_gap) as real_meta_gap_count,
        count(*) filter (where is_enrichable_rated) as enrichable_rated_count,
        count(*) filter (where needs_tracker_enrichment) as needs_tracker_count,
        count(*) as total_manga_count
    from {{ ref('gld_manga_insight_profile') }}
),
real_meta_causes as (
    select
        trim(c.cause) as cause_name,
        count(*) as missing_count
    from {{ ref('gld_manga_insight_profile') }} mp,
    unnest(string_split(coalesce(mp.real_metadata_gap_reasons_csv, ''), ',')) as c(cause)
    where mp.is_real_metadata_gap
      and trim(c.cause) <> ''
    group by 1
),
completed_short_baseline as (
    select
        publication_status_cohort,
        observed_completion_share as short_share,
        completion_ci95_lower as short_ci_lower,
        length_bucket as short_bucket,
        eligible_manga_count as short_n
    from {{ ref('gld_series_completion_friction') }}
    where demographic_scope = 'all'
      and length_bucket_order = 1
      and reliability_status <> 'insufficient_data'
),
eco_length_short as (
    select
        completed_share as short_completed_share,
        avg_personal_rating as short_avg_rating,
        manga_count as short_n
    from {{ ref('gld_ecosystem_and_format_profile') }}
    where facet_type = 'length_oneshot_separated'
      and facet_key = '01_1_to_15'
),
eco_links_low as (
    select
        avg_personal_rating as low_avg_rating,
        manga_count as low_n
    from {{ ref('gld_ecosystem_and_format_profile') }}
    where facet_type = 'prominence_links_bucket'
      and facet_key = '01_0_to_3'
),
consensus_bias as (
    select
        provider_source,
        count(*) as n,
        avg(personal_external_gap) as mean_gap,
        stddev_samp(personal_external_gap) as sd_gap,
        avg(personal_rating) as mean_personal,
        avg(external_score_normalized_10) as mean_external
    from {{ ref('gld_external_consensus_gap') }}
    where score_kind = 'provider_aggregate'
      and personal_external_gap is not null
    group by provider_source
),
consensus_outliers as (
    select
        count(distinct manga_id) as outlier_count,
        count(distinct manga_id) as denom_checked,
        avg(abs_gap) as mean_abs_gap
    from {{ ref('gld_external_consensus_gap') }}
    where abs_gap >= 2.5
),
aspect_contrast as (
    select
        h.aspect,
        h.aspect_mention_rate as high_rate,
        h.mention_ci95_lower as high_ci_lo,
        h.mention_ci95_upper as high_ci_hi,
        h.active_review_count as high_n,
        l.aspect_mention_rate as low_rate,
        l.mention_ci95_lower as low_ci_lo,
        l.mention_ci95_upper as low_ci_hi,
        l.active_review_count as low_n,
        case
            when h.reliability_status = 'high' and l.reliability_status = 'high' then 'high'
            when h.reliability_status in ('high', 'medium') and l.reliability_status in ('high', 'medium') then 'medium'
            when h.reliability_status = 'insufficient_data' or l.reliability_status = 'insufficient_data' then 'insufficient_data'
            else 'low'
        end as combined_reliability
    from {{ ref('gld_review_aspect_profile') }} h
    inner join {{ ref('gld_review_aspect_profile') }} l
        on h.aspect = l.aspect
       and h.review_cohort = l.review_cohort
    where h.review_cohort = 'all_active'
      and h.rating_band = '01_9.0_to_10.0'
      and l.rating_band in ('03_5.0_to_7.0', '04_below_5.0')
    qualify row_number() over (partition by h.aspect order by abs(h.aspect_mention_rate - l.aspect_mention_rate) desc) = 1
),
raw_insights as (
    -- 1. TASTE_STRONG_POSITIVE
    select
        'taste' as insight_family,
        'TASTE_STRONG_POSITIVE' as insight_type,
        tc.cohort_scope,
        'opportunity' as severity,
        case when tc.dimension_type = 'tag' then 'tag' else 'dimension' end as subject_type,
        tc.dimension_entity_id as subject_id,
        tc.dimension_value as subject_label,
        tc.dimension_type as secondary_label,
        'shrunk_lift_vs_baseline' as metric_name,
        tc.shrunk_mean_personal_rating as metric_value,
        tc.global_baseline_mean as baseline_value,
        tc.shrunk_lift_vs_baseline as effect_size,
        tc.ci95_lower,
        tc.ci95_upper,
        tc.rated_manga_count as sample_size,
        tc.total_manga_count as denominator_size,
        tc.fdr_q_value,
        tc.passes_fdr,
        tc.reliability_status,
        'obs_assoc' as caveat_code,
        'taste' as target_view,
        case when tc.dimension_type = 'tag' then 'tag:' || tc.dimension_entity_id else null end as focus_token,
        'taste-calibration' as explorer_preset_id,
        case when tc.dimension_type = 'tag' then 'open_library_filter' else 'none' end as action_type,
        cast(coalesce(tb.backlog_count, 0) as bigint) as action_target_count,
        case
            when tc.dimension_type = 'tag' then cast(json_object('selectedTags', json_array(tc.dimension_entity_id), 'readStatuses', json_array('unread', 'plan_to_read')) as varchar)
            else null
        end as action_payload_json,
        abs(tc.shrunk_lift_vs_baseline) / 2.0 as effect_size_norm
    from {{ ref('gld_taste_calibration') }} tc
    left join taste_backlog_counts tb on tc.dimension_type = 'tag' and tc.dimension_entity_id = tb.tag_id
    where tc.cohort_scope = 'all_library'
      and tc.rated_manga_count >= {{ var('taste_min_n') }}
      and tc.shrunk_lift_vs_baseline >= {{ var('taste_lift_threshold') }}
      and tc.passes_fdr

    union all

    -- 2. TASTE_STRONG_NEGATIVE
    select
        'taste', 'TASTE_STRONG_NEGATIVE', tc.cohort_scope, 'info',
        case when tc.dimension_type = 'tag' then 'tag' else 'dimension' end,
        tc.dimension_entity_id, tc.dimension_value, tc.dimension_type,
        'shrunk_lift_vs_baseline',
        tc.shrunk_mean_personal_rating, tc.global_baseline_mean, tc.shrunk_lift_vs_baseline,
        tc.ci95_lower, tc.ci95_upper, tc.rated_manga_count, tc.total_manga_count,
        tc.fdr_q_value, tc.passes_fdr, tc.reliability_status,
        'obs_assoc', 'taste',
        case when tc.dimension_type = 'tag' then 'tag:' || tc.dimension_entity_id else null end,
        'taste-calibration', 'none', cast(0 as bigint), null,
        abs(tc.shrunk_lift_vs_baseline) / 2.0
    from {{ ref('gld_taste_calibration') }} tc
    where tc.cohort_scope = 'all_library'
      and tc.rated_manga_count >= {{ var('taste_min_n') }}
      and tc.shrunk_lift_vs_baseline <= -{{ var('taste_lift_threshold') }}
      and tc.passes_fdr

    union all

    -- 3. TASTE_HIDDEN_GEM
    select
        'taste', 'TASTE_HIDDEN_GEM', tc.cohort_scope, 'opportunity',
        'tag', tc.dimension_entity_id, tc.dimension_value, cast(null as varchar),
        'shrunk_lift_vs_baseline',
        tc.shrunk_mean_personal_rating, tc.global_baseline_mean, tc.shrunk_lift_vs_baseline,
        tc.ci95_lower, tc.ci95_upper, tc.rated_manga_count, tc.total_manga_count,
        tc.fdr_q_value, tc.passes_fdr, tc.reliability_status,
        'obs_assoc', 'taste', 'tag:' || tc.dimension_entity_id,
        'taste-calibration', 'open_library_filter', cast(coalesce(tb.backlog_count, 0) as bigint),
        cast(json_object('selectedTags', json_array(tc.dimension_entity_id), 'readStatuses', json_array('unread', 'plan_to_read')) as varchar),
        abs(tc.shrunk_lift_vs_baseline) / 2.0
    from {{ ref('gld_taste_calibration') }} tc
    left join taste_backlog_counts tb on tc.dimension_entity_id = tb.tag_id
    where tc.cohort_scope = 'all_library'
      and tc.dimension_type = 'tag'
      and coalesce(tc.library_share, 1.0) <= {{ var('hidden_gem_max_share') }}
      and tc.rated_manga_count >= 5
      and tc.shrunk_lift_vs_baseline >= {{ var('taste_lift_threshold') }}

    union all

    -- 4. TASTE_OVERCOLLECTED
    select
        'taste', 'TASTE_OVERCOLLECTED', tc.cohort_scope, 'warning',
        'tag', tc.dimension_entity_id, tc.dimension_value, cast(null as varchar),
        'library_share',
        tc.library_share, tc.global_baseline_mean, tc.shrunk_lift_vs_baseline,
        tc.ci95_lower, tc.ci95_upper, tc.rated_manga_count, tc.total_manga_count,
        tc.fdr_q_value, tc.passes_fdr, tc.reliability_status,
        'obs_assoc', 'taste', 'tag:' || tc.dimension_entity_id,
        'taste-calibration', 'triage_backlog', cast(coalesce(tb.backlog_count, 0) as bigint),
        cast(json_object('queue', 'stale_backlog', 'tagId', tc.dimension_entity_id) as varchar),
        abs(tc.shrunk_lift_vs_baseline) / 1.2
    from {{ ref('gld_taste_calibration') }} tc
    left join taste_backlog_counts tb on tc.dimension_entity_id = tb.tag_id
    where tc.cohort_scope = 'all_library'
      and tc.dimension_type = 'tag'
      and coalesce(tc.library_share, 0.0) >= {{ var('overcollected_min_share') }}
      and tc.rated_manga_count >= {{ var('taste_min_n') }}
      and tc.shrunk_lift_vs_baseline <= -0.2

    union all

    -- 5. SYNERGY_COMBO
    select
        'synergy', 'SYNERGY_COMBO', 'all_library', 'opportunity',
        'tag_pair', s.mart_row_key, s.tag_label_a, s.tag_label_b,
        'synergy_excess_lift',
        s.shrunk_pair_mean_rating, s.global_rated_mean, s.synergy_excess_lift,
        cast(null as double), cast(null as double), s.rated_pair_count, s.co_occurrence_count,
        s.pair_fdr_q_value, s.passes_fdr, s.reliability_status,
        'exploratory_pair', 'synergy', 'pair:' || s.mart_row_key,
        'tag-synergy', 'open_library_filter', s.co_occurrence_count,
        cast(json_object('selectedTags', json_array(s.tag_id_a, s.tag_id_b), 'tagMode', 'all') as varchar),
        abs(s.synergy_excess_lift) / 1.5
    from {{ ref('gld_tag_synergy') }} s
    where s.min_support_met
      and s.rated_pair_count >= 5
      and s.smoothed_pmi > 0.3
      and s.synergy_excess_lift >= {{ var('synergy_excess_threshold') }}
      and s.reliability_status in ('high', 'medium')

    union all

    -- 6. COMPLETION_LENGTH_FRICTION (rebalanced weight so it doesn't monopolize Top 3)
    select
        'journey', 'COMPLETION_LENGTH_FRICTION', 'all_library', 'info',
        'bucket', f.mart_row_key, f.length_bucket, f.publication_status_cohort,
        'observed_completion_share',
        f.observed_completion_share, sb.short_share, f.observed_completion_share - sb.short_share,
        f.completion_ci95_lower, f.completion_ci95_upper, f.eligible_manga_count, sb.short_n,
        cast(null as double), false, f.reliability_status,
        'right_censored', 'journey', cast(null as varchar),
        'completion-friction', 'none', cast(0 as bigint), null,
        least(0.70, abs(f.observed_completion_share - sb.short_share) / 0.85)
    from {{ ref('gld_series_completion_friction') }} f
    inner join completed_short_baseline sb
        on f.publication_status_cohort = sb.publication_status_cohort
    where f.demographic_scope = 'all'
      and f.length_bucket_order > 1
      and f.completion_ci95_upper is not null
      and sb.short_ci_lower is not null
      and f.completion_ci95_upper < sb.short_ci_lower

    union all

    -- 7. BACKLOG_AGING (rebalanced)
    select
        'journey', 'BACKLOG_AGING', 'all_library',
        case when sb.p90_age_days > 730 then 'warning' else 'info' end,
        'cohort', 'active_backlog', 'Backlog', cast(null as varchar),
        'median_backlog_age_days',
        sb.median_age_days, {{ var('stale_backlog_days') }}::double, sb.median_age_days,
        cast(null as double), sb.p90_age_days, sb.total_backlog_count, sb.total_backlog_count,
        cast(null as double), false,
        case when sb.total_backlog_count >= 25 then 'high' when sb.total_backlog_count >= 10 then 'medium' else 'low' end,
        'partial_audit', 'journey', cast(null as varchar),
        'backlog-velocity', 'triage_backlog', sb.stale_count,
        cast(json_object('queue', 'stale_backlog') as varchar),
        least(0.65, coalesce(sb.median_age_days, 0.0) / 500.0)
    from stale_backlog_stats sb
    where sb.total_backlog_count >= 5
      and (coalesce(sb.median_age_days, 0.0) > {{ var('stale_backlog_days') }} or coalesce(sb.p90_age_days, 0.0) > 730)

    union all

    -- 8. CREATOR_RELIABLE_FAVORITE
    select
        'creator', 'CREATOR_RELIABLE_FAVORITE', 'all_library', 'opportunity',
        'creator', c.mart_row_key, c.creator_name, c.role,
        'shrunk_mean_rating',
        c.shrunk_mean_rating, c.global_baseline_mean, c.shrunk_lift_vs_baseline,
        c.ci95_lower, c.ci95_upper, c.rated_work_count, c.distinct_manga_count,
        cast(null as double), false, c.reliability_status,
        'obs_assoc', 'creators', 'creator:' || c.creator_id,
        'creator-consistency', 'open_creator', c.backlog_work_count,
        cast(json_object('creatorId', c.creator_id, 'creatorSlug', coalesce(c.creator_slug, '')) as varchar),
        abs(c.shrunk_lift_vs_baseline) / 1.8
    from {{ ref('gld_creator_consistency') }} c
    where c.is_ranked_eligible
      and c.shrunk_lift_vs_baseline >= 0.7
      and coalesce(c.rating_stddev, 99.0) <= 1.0

    union all

    -- 9. CREATOR_HIT_OR_MISS
    select
        'creator', 'CREATOR_HIT_OR_MISS', 'all_library', 'info',
        'creator', c.mart_row_key, c.creator_name, c.role,
        'rating_stddev',
        c.rating_stddev, 1.0::double, c.rating_stddev,
        c.ci95_lower, c.ci95_upper, c.rated_work_count, c.distinct_manga_count,
        cast(null as double), false, c.reliability_status,
        'obs_assoc', 'creators', 'creator:' || c.creator_id,
        'creator-consistency', 'open_creator', c.distinct_manga_count,
        cast(json_object('creatorId', c.creator_id, 'creatorSlug', coalesce(c.creator_slug, '')) as varchar),
        coalesce(c.rating_stddev, 0.0) / 3.0
    from {{ ref('gld_creator_consistency') }} c
    where c.is_ranked_eligible
      and coalesce(c.rating_stddev, 0.0) >= 2.0

    union all

    -- 10. CONSENSUS_BIAS
    select
        'consensus', 'CONSENSUS_BIAS', 'all_library', 'info',
        'provider', cb.provider_source, cb.provider_source, cast(null as varchar),
        'mean_signed_gap',
        cb.mean_gap, 0.0::double, cb.mean_gap,
        case when cb.sd_gap is not null and cb.n >= 2 then cb.mean_gap - 1.96 * (cb.sd_gap / sqrt(cb.n::double)) else null end,
        case when cb.sd_gap is not null and cb.n >= 2 then cb.mean_gap + 1.96 * (cb.sd_gap / sqrt(cb.n::double)) else null end,
        cb.n, cb.n,
        cast(null as double), false,
        case when cb.n >= 25 then 'high' when cb.n >= 10 then 'medium' else 'low' end,
        'sparse_external', 'consensus', cast(null as varchar),
        'external-consensus', 'none', cast(0 as bigint), null,
        abs(cb.mean_gap) / 2.0
    from consensus_bias cb
    where cb.n >= 10
      and abs(cb.mean_gap) >= 0.5

    union all

    -- 11. CONSENSUS_OUTLIERS
    select
        'consensus', 'CONSENSUS_OUTLIERS', 'all_library', 'info',
        'library', 'consensus_outliers', 'External consensus outliers', cast(null as varchar),
        'outlier_count',
        co.outlier_count::double, 0.0::double, co.mean_abs_gap,
        cast(null as double), cast(null as double), co.outlier_count, co.denom_checked,
        cast(null as double), false,
        case when co.outlier_count >= 10 then 'high' when co.outlier_count >= 5 then 'medium' else 'low' end,
        'sparse_external', 'consensus', cast(null as varchar),
        'external-consensus', 'open_view', co.outlier_count,
        cast(json_object('view', 'consensus', 'minAbsGap', 2.5) as varchar),
        least(1.0, co.outlier_count::double / 15.0)
    from consensus_outliers co
    where co.outlier_count >= 3

    union all

    -- 12. ASPECT_BAND_CONTRAST
    select
        'reviews', 'ASPECT_BAND_CONTRAST', 'all_library', 'info',
        'aspect', ac.aspect, ac.aspect, cast(null as varchar),
        'aspect_mention_rate_diff',
        ac.high_rate, ac.low_rate, ac.high_rate - ac.low_rate,
        ac.high_ci_lo, ac.high_ci_hi, ac.high_n, ac.low_n,
        cast(null as double), false, ac.combined_reliability,
        'mention_only', 'quality', 'aspect:' || ac.aspect,
        'review-aspects', 'none', cast(0 as bigint), null,
        abs(ac.high_rate - ac.low_rate) / 0.5
    from aspect_contrast ac
    where abs(ac.high_rate - ac.low_rate) >= 0.15
      and (ac.high_ci_lo > ac.low_ci_hi or ac.low_ci_lo > ac.high_ci_hi)

    union all

    -- 13. DATA_RATING_COVERAGE
    select
        'data_quality', 'DATA_RATING_COVERAGE', 'all_library', 'warning',
        'library', 'completed_unrated', 'Completed unrated manga', cast(null as varchar),
        'completed_unrated_count',
        ac.completed_unrated_count::double, 0.0::double, ac.completed_unrated_count::double,
        cast(null as double), cast(null as double), ac.completed_unrated_count, ac.total_manga_count,
        cast(null as double), false, 'high',
        'presence_not_accuracy', 'actions', cast(null as varchar),
        'metadata-health', 'rate_completed', ac.completed_unrated_count,
        cast(json_object('queue', 'completed_unrated') as varchar),
        least(1.0, ac.completed_unrated_count::double / 50.0)
    from action_counts ac
    where ac.completed_unrated_count >= 10

    union all

    -- 14. DATA_METADATA_GAP (v2: REAL metadata gaps only, no false positives on ongoing/start_date)
    select
        'data_quality', 'DATA_METADATA_GAP', 'all_library', 'warning',
        'field', rc.cause_name, rc.cause_name, 'real_catalog_gap',
        'missing_count',
        rc.missing_count::double / nullif(ac.total_manga_count, 0)::double, 0.0::double, rc.missing_count::double,
        cast(null as double), cast(null as double), rc.missing_count, ac.total_manga_count,
        cast(null as double), false,
        case when rc.missing_count >= 25 then 'high' when rc.missing_count >= 10 then 'medium' else 'low' end,
        'presence_not_accuracy', 'actions', cast(null as varchar),
        'metadata-health', 'fix_metadata', rc.missing_count,
        cast(json_object('queue', 'metadata_fix', 'sub', rc.cause_name) as varchar),
        least(1.0, rc.missing_count::double / 150.0)
    from real_meta_causes rc
    cross join action_counts ac
    where rc.missing_count >= 5

    union all

    -- 15. DATA_TRACKER_GAP
    select
        'data_quality', 'DATA_TRACKER_GAP', 'all_library', 'info',
        'library', 'needs_tracker_enrichment', 'Missing/stale tracker scores', cast(null as varchar),
        'needs_tracker_count',
        ac.enrichable_rated_count::double, 0.0::double, ac.enrichable_rated_count::double,
        cast(null as double), cast(null as double), ac.enrichable_rated_count, ac.total_manga_count,
        cast(null as double), false, 'high',
        'sparse_external', 'actions', cast(null as varchar),
        'external-consensus', 'enrich_trackers', ac.enrichable_rated_count,
        cast(json_object('queue', 'tracker_enrichment') as varchar),
        least(1.0, ac.enrichable_rated_count::double / 50.0)
    from action_counts ac
    where ac.enrichable_rated_count >= 10

    union all

    -- 16. OCR_COVERAGE_LOW (sole insight_type allowed when insufficient_data)
    select
        'ocr', 'OCR_COVERAGE_LOW', 'all_library', 'info',
        'ocr', 'library_ocr_coverage', 'OCR scanned page coverage', cast(null as varchar),
        'page_scan_coverage_rate',
        coalesce(sum(o.current_scanned_pages)::double / nullif(sum(o.eligible_downloaded_pages), 0)::double, 0.0),
        0.05::double,
        1.0 - coalesce(sum(o.current_scanned_pages)::double / nullif(sum(o.eligible_downloaded_pages), 0)::double, 0.0),
        cast(null as double), cast(null as double),
        cast(coalesce(sum(o.current_scanned_pages), 0) as bigint),
        cast(coalesce(sum(o.eligible_downloaded_pages), 0) as bigint),
        cast(null as double), false, 'insufficient_data',
        'ocr_scanned_only', 'quality', cast(null as varchar),
        'ocr-lexical-atlas', 'scan_ocr', cast(0 as bigint),
        cast(json_object('route', '/panel-words-detector') as varchar),
        1.0 - coalesce(sum(o.current_scanned_pages)::double / nullif(sum(o.eligible_downloaded_pages), 0)::double, 0.0)
    from {{ ref('gld_ocr_lexical_atlas') }} o
    having coalesce(sum(o.current_scanned_pages)::double / nullif(sum(o.eligible_downloaded_pages), 0)::double, 0.0) < 0.05

    union all

    -- 17. EFFORT_QUALITY_PARADOX (v2: long non-oneshot series rated higher despite lower completion share)
    select
        'journey', 'EFFORT_QUALITY_PARADOX', 'all_library', 'opportunity',
        'length_tier', e.facet_key, e.facet_label, 'non_oneshot_completed',
        'avg_personal_rating',
        e.avg_personal_rating, es.short_avg_rating, e.avg_personal_rating - es.short_avg_rating,
        e.ci95_lower, e.ci95_upper, e.rated_count, e.manga_count,
        cast(null as double), false, e.reliability_status,
        'obs_assoc', 'ecosystem', cast(null as varchar),
        'ecosystem-format', 'open_view', e.unread_count,
        cast(json_object('view', 'ecosystem') as varchar),
        least(0.95, abs(e.avg_personal_rating - es.short_avg_rating) / 1.5)
    from {{ ref('gld_ecosystem_and_format_profile') }} e
    cross join eco_length_short es
    where e.facet_type = 'length_oneshot_separated'
      and e.facet_key in ('03_51_to_150', '04_151_plus')
      and e.avg_personal_rating is not null
      and es.short_avg_rating is not null
      and (e.avg_personal_rating - es.short_avg_rating) >= 0.45
      and e.rated_count >= 10

    union all

    -- 18. PROMINENCE_QUALITY_SIGNAL (v2: high-link works vs low-link works)
    select
        'taste', 'PROMINENCE_QUALITY_SIGNAL', 'all_library', 'opportunity',
        'prominence', e.facet_key, e.facet_label, e.facet_type,
        'avg_personal_rating',
        e.avg_personal_rating, ll.low_avg_rating, e.avg_personal_rating - ll.low_avg_rating,
        e.ci95_lower, e.ci95_upper, e.rated_count, e.manga_count,
        cast(null as double), false, e.reliability_status,
        'obs_assoc', 'ecosystem', cast(null as varchar),
        'ecosystem-format', 'open_view', e.unread_count,
        cast(json_object('view', 'ecosystem') as varchar),
        least(0.90, abs(e.avg_personal_rating - ll.low_avg_rating) / 1.8)
    from {{ ref('gld_ecosystem_and_format_profile') }} e
    cross join eco_links_low ll
    where e.facet_type = 'prominence_links_bucket'
      and e.facet_key in ('03_7_to_9', '04_10_plus')
      and e.avg_personal_rating is not null
      and ll.low_avg_rating is not null
      and (e.avg_personal_rating - ll.low_avg_rating) >= 0.7
      and e.rated_count >= 10

    union all

    -- 19. FAV_CREATOR_UNREAD_GEMS (v2: unread completed works from favorite creators)
    select
        'creator', 'FAV_CREATOR_UNREAD_GEMS', 'all_library', 'opportunity',
        'cohort', 'fav_creator_unread_completed', 'Unread gems from favorite creators', cast(null as varchar),
        'fav_creator_unread_count',
        ac.fav_creator_unread_count::double, 0.0::double, ac.fav_creator_unread_count::double,
        cast(null as double), cast(null as double), ac.fav_creator_unread_count, ac.total_manga_count,
        cast(null as double), false,
        case when ac.fav_creator_unread_count >= 10 then 'high' when ac.fav_creator_unread_count >= 5 then 'medium' else 'low' end,
        'obs_assoc', 'actions', cast(null as varchar),
        'creator-consistency', 'open_view', ac.fav_creator_unread_count,
        cast(json_object('view', 'actions', 'queue', 'next_read', 'sub', 'fav_creator') as varchar),
        least(0.95, ac.fav_creator_unread_count::double / 40.0)
    from action_counts ac
    where ac.fav_creator_unread_count >= 3

    union all

    -- 20. REVIEWED_UNRATED_QUICKWIN (v2: mangas that already have personal reviews but missing score)
    select
        'data_quality', 'REVIEWED_UNRATED_QUICKWIN', 'all_library', 'warning',
        'cohort', 'reviewed_unrated', 'Reviewed manga missing personal rating', cast(null as varchar),
        'reviewed_unrated_count',
        ac.reviewed_unrated_count::double, 0.0::double, ac.reviewed_unrated_count::double,
        cast(null as double), cast(null as double), ac.reviewed_unrated_count, ac.total_manga_count,
        cast(null as double), false,
        case when ac.reviewed_unrated_count >= 10 then 'high' when ac.reviewed_unrated_count >= 5 then 'medium' else 'low' end,
        'presence_not_accuracy', 'actions', cast(null as varchar),
        'metadata-health', 'rate_completed', ac.reviewed_unrated_count,
        cast(json_object('queue', 'completed_unrated', 'sub', 'reviewed_unrated') as varchar),
        least(0.95, ac.reviewed_unrated_count::double / 25.0)
    from action_counts ac
    where ac.reviewed_unrated_count >= 3

    union all

    -- 21. STATUS_ANOMALY_ALERT (v2: on_hold but pub completed / completed read but pub ongoing)
    select
        'data_quality', 'STATUS_ANOMALY_ALERT', 'all_library', 'info',
        'cohort', 'status_anomalies', 'Reading vs publication status mismatch', cast(null as varchar),
        'status_anomaly_count',
        (ac.on_hold_completed_count + ac.done_ongoing_count)::double, 0.0::double,
        (ac.on_hold_completed_count + ac.done_ongoing_count)::double,
        cast(null as double), cast(null as double),
        ac.on_hold_completed_count + ac.done_ongoing_count, ac.total_manga_count,
        cast(null as double), false,
        case when (ac.on_hold_completed_count + ac.done_ongoing_count) >= 10 then 'high' else 'medium' end,
        'presence_not_accuracy', 'actions', cast(null as varchar),
        'metadata-health', 'triage_backlog', ac.on_hold_completed_count + ac.done_ongoing_count,
        cast(json_object('queue', 'stale_backlog', 'sub', 'on_hold_completed') as varchar),
        least(0.80, (ac.on_hold_completed_count + ac.done_ongoing_count)::double / 20.0)
    from action_counts ac
    where (ac.on_hold_completed_count + ac.done_ongoing_count) >= 5

    union all

    -- 22. OVERCOLLECTED_ARCHETYPE (v2: archetype >= 8% share with negative shrunk lift)
    select
        'taste', 'OVERCOLLECTED_ARCHETYPE', 'all_library', 'warning',
        'archetype', e.facet_key, e.facet_label, 'taste_archetype',
        'library_share',
        e.library_share, e.shrunk_mean_rating, e.shrunk_lift_vs_baseline,
        e.ci95_lower, e.ci95_upper, e.rated_count, e.manga_count,
        cast(null as double), false, e.reliability_status,
        'obs_assoc', 'ecosystem', cast(null as varchar),
        'ecosystem-format', 'open_view', e.unread_count,
        cast(json_object('view', 'ecosystem') as varchar),
        least(0.85, abs(e.shrunk_lift_vs_baseline) / 1.0)
    from {{ ref('gld_ecosystem_and_format_profile') }} e
    where e.facet_type = 'taste_archetype'
      and coalesce(e.library_share, 0.0) >= 0.08
      and e.rated_count >= 10
      and coalesce(e.shrunk_lift_vs_baseline, 0.0) <= -0.2
),
scored as (
    select
        r.*,
        r.insight_type || ':' || r.cohort_scope || ':' || r.subject_type || ':' || r.subject_id as insight_id,
        least(
            case when r.insight_family in ('data_quality', 'ocr') then 70.0 else 100.0 end,
            greatest(
                0.0,
                100.0
                * least(1.0, greatest(0.0, coalesce(r.effect_size_norm, 0.0)))
                * case r.reliability_status
                    when 'high' then 1.0
                    when 'medium' then 0.75
                    when 'low' then 0.4
                    else 0.25
                  end
                * (ln(1.0 + greatest(0, coalesce(r.sample_size, 0))::double) / ln(101.0))
                * case when r.action_type <> 'none' and r.action_target_count > 0 then 1.15 else 1.0 end
            )
        ) as priority_score
    from raw_insights r
    where r.reliability_status <> 'insufficient_data'
       or r.insight_type = 'OCR_COVERAGE_LOW'
)
select
    cast('{{ var("as_of_date") }}' as date) as as_of_date,
    '{{ var("release_id") }}' as release_id,
    '{{ var("metric_definition_version") }}' as metric_definition_version,
    s.insight_id as mart_row_key,
    s.insight_id,
    s.insight_family,
    s.insight_type,
    s.cohort_scope,
    s.severity,
    s.priority_score,
    s.subject_type,
    s.subject_id,
    s.subject_label,
    s.secondary_label,
    s.metric_name,
    s.metric_value,
    s.baseline_value,
    s.effect_size,
    s.ci95_lower,
    s.ci95_upper,
    s.sample_size,
    s.denominator_size,
    s.fdr_q_value,
    s.passes_fdr,
    s.reliability_status,
    s.caveat_code,
    s.target_view,
    s.focus_token,
    s.explorer_preset_id,
    s.action_type,
    s.action_target_count,
    s.action_payload_json
from scored s
qualify row_number() over (
    partition by s.cohort_scope, s.insight_type
    order by s.priority_score desc, s.insight_id asc
) <= {{ var('max_insights_per_type') }}
