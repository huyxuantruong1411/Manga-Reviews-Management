with baseline as (
    select
        avg(personal_rating) as global_mean,
        median(personal_rating) as global_median,
        count(*) as global_rated_count
    from {{ ref('slv_manga_current') }}
    where personal_rating is not null
),
cohort_totals as (
    select 'all_library' as cohort_scope, count(distinct manga_id) as cohort_total_manga_count
    from {{ ref('slv_manga_current') }}
    union all
    select 'completed_only' as cohort_scope, count(distinct manga_id) as cohort_total_manga_count
    from {{ ref('slv_manga_current') }}
    where read_status = 'completed'
),
dim_rows as (
    select
        'tag' as dimension_type,
        tb.tag_id as dimension_entity_id,
        tb.tag_label as dimension_value,
        tb.tag_group as dimension_subtype,
        m.manga_id,
        m.read_status,
        m.personal_rating
    from {{ ref('slv_manga_tag_bridge') }} tb
    inner join {{ ref('slv_manga_current') }} m using (manga_id)

    union all

    select
        'publication_demographic' as dimension_type,
        coalesce(m.publication_demographic, 'unspecified') as dimension_entity_id,
        coalesce(m.publication_demographic, 'unspecified') as dimension_value,
        'manga_attribute' as dimension_subtype,
        m.manga_id,
        m.read_status,
        m.personal_rating
    from {{ ref('slv_manga_current') }} m

    union all

    select
        'original_language' as dimension_type,
        coalesce(m.original_language, 'unknown') as dimension_entity_id,
        coalesce(m.original_language, 'unknown') as dimension_value,
        'manga_attribute' as dimension_subtype,
        m.manga_id,
        m.read_status,
        m.personal_rating
    from {{ ref('slv_manga_current') }} m

    union all

    select
        'content_rating' as dimension_type,
        coalesce(m.content_rating, 'unknown') as dimension_entity_id,
        coalesce(m.content_rating, 'unknown') as dimension_value,
        'manga_attribute' as dimension_subtype,
        m.manga_id,
        m.read_status,
        m.personal_rating
    from {{ ref('slv_manga_current') }} m

    union all

    select
        'publication_status' as dimension_type,
        coalesce(m.publication_status, 'unknown') as dimension_entity_id,
        coalesce(m.publication_status, 'unknown') as dimension_value,
        'manga_attribute' as dimension_subtype,
        m.manga_id,
        m.read_status,
        m.personal_rating
    from {{ ref('slv_manga_current') }} m
),
cohorts as (
    select 'all_library' as cohort_scope, * from dim_rows
    union all
    select 'completed_only' as cohort_scope, * from dim_rows where read_status = 'completed'
),
agg as (
    select
        c.cohort_scope,
        c.dimension_type,
        c.dimension_entity_id,
        max(c.dimension_value) as dimension_value,
        max(c.dimension_subtype) as dimension_subtype,
        count(distinct c.manga_id) as total_manga_count,
        count(distinct c.manga_id) filter (where c.personal_rating is not null) as rated_manga_count,
        avg(c.personal_rating) as raw_mean_personal_rating,
        median(c.personal_rating) as raw_median_personal_rating,
        stddev_samp(c.personal_rating) as rating_stddev
    from cohorts c
    group by c.cohort_scope, c.dimension_type, c.dimension_entity_id
),
with_stats as (
    select
        a.cohort_scope || ':' || a.dimension_type || ':' || a.dimension_value as mart_row_key,
        a.*,
        ct.cohort_total_manga_count,
        b.global_mean,
        b.global_median,
        case
            when ct.cohort_total_manga_count > 0
                then a.total_manga_count::double / ct.cohort_total_manga_count::double
            else null
        end as library_share,
        case
            when a.rated_manga_count >= 3
                 and a.rating_stddev is not null
                 and a.rating_stddev > 0
                 and b.global_mean is not null
                then (a.raw_mean_personal_rating - b.global_mean)
                    / (a.rating_stddev / sqrt(a.rated_manga_count::double))
            else null
        end as z_score
    from agg a
    inner join cohort_totals ct on a.cohort_scope = ct.cohort_scope
    cross join baseline b
),
with_p as (
    select
        ws.*,
        {{ two_sided_normal_p('ws.z_score') }} as p_value
    from with_stats ws
),
bh_ranked as (
    select
        wp.*,
        case
            when wp.p_value is not null then
                row_number() over (
                    partition by wp.cohort_scope, wp.dimension_type, (wp.p_value is not null)
                    order by wp.p_value asc, wp.mart_row_key asc
                )
            else null
        end as bh_rank,
        count(wp.p_value) over (partition by wp.cohort_scope, wp.dimension_type) as bh_m
    from with_p wp
),
with_fdr as (
    select
        br.*,
        case
            when br.p_value is not null and br.bh_m > 0 then
                least(
                    1.0,
                    min(br.p_value * br.bh_m::double / br.bh_rank::double) over (
                        partition by br.cohort_scope, br.dimension_type, (br.p_value is not null)
                        order by br.bh_rank desc
                        rows between unbounded preceding and current row
                    )
                )
            else null
        end as fdr_q_value
    from bh_ranked br
)
select
    cast('{{ var("as_of_date") }}' as date) as as_of_date,
    '{{ var("release_id") }}' as release_id,
    '{{ var("metric_definition_version") }}' as metric_definition_version,
    f.mart_row_key,
    f.cohort_scope,
    f.dimension_type,
    f.dimension_value,
    f.dimension_subtype,
    f.total_manga_count,
    f.rated_manga_count,
    case
        when f.total_manga_count > 0 then f.rated_manga_count::double / f.total_manga_count::double
        else null
    end as rating_coverage_rate,
    f.raw_mean_personal_rating,
    f.raw_median_personal_rating,
    f.rating_stddev,
    f.global_mean as global_baseline_mean,
    f.global_median as global_baseline_median,
    10 as shrinkage_prior_k,
    case
        when f.rated_manga_count > 0
            then (f.rated_manga_count::double * f.raw_mean_personal_rating + 10.0 * f.global_mean) / (f.rated_manga_count::double + 10.0)
        else null
    end as shrunk_mean_personal_rating,
    f.raw_mean_personal_rating - f.global_mean as raw_lift_vs_baseline,
    case
        when f.rated_manga_count > 0
            then ((f.rated_manga_count::double * f.raw_mean_personal_rating + 10.0 * f.global_mean) / (f.rated_manga_count::double + 10.0)) - f.global_mean
        else null
    end as shrunk_lift_vs_baseline,
    case
        when f.rated_manga_count >= 2 and f.rating_stddev is not null
            then f.raw_mean_personal_rating - 1.96 * (f.rating_stddev / sqrt(f.rated_manga_count::double))
        else null
    end as ci95_lower,
    case
        when f.rated_manga_count >= 2 and f.rating_stddev is not null
            then f.raw_mean_personal_rating + 1.96 * (f.rating_stddev / sqrt(f.rated_manga_count::double))
        else null
    end as ci95_upper,
    {{ reliability_from_n('f.rated_manga_count', 3, 10, 25) }} as reliability_status,
    case
        when f.rated_manga_count < 3 then 1
        when f.total_manga_count > 0 and (f.rated_manga_count::double / f.total_manga_count::double) < 0.15 then 1
        else 0
    end as quality_warning_count,
    'Observational association only; not causal.' as interpretation_caveat,
    -- Additive v1.1 columns
    f.dimension_entity_id,
    f.library_share,
    f.z_score,
    f.p_value,
    f.fdr_q_value,
    coalesce(f.fdr_q_value <= {{ var('fdr_alpha') }}, false) as passes_fdr,
    case
        when f.rated_manga_count >= 5 and f.global_mean is not null then
            (
                (((f.rated_manga_count::double * f.raw_mean_personal_rating + 5.0 * f.global_mean) / (f.rated_manga_count::double + 5.0)) - f.global_mean)
                * (((f.rated_manga_count::double * f.raw_mean_personal_rating + 25.0 * f.global_mean) / (f.rated_manga_count::double + 25.0)) - f.global_mean)
            ) > 0
        else false
    end as is_k_robust
from with_fdr f
