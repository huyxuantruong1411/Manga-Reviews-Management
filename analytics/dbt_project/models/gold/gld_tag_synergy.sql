with lib_stats as (
    select
        count(distinct manga_id) as eligible_manga_count,
        avg(personal_rating) filter (where personal_rating is not null) as global_rated_mean
    from {{ ref('slv_manga_current') }}
),
manga_tags as (
    select
        tb.manga_id,
        tb.tag_id,
        tb.tag_label,
        tb.tag_group,
        m.personal_rating
    from {{ ref('slv_manga_tag_bridge') }} tb
    inner join {{ ref('slv_manga_current') }} m using (manga_id)
),
tag_counts as (
    select
        tag_id,
        max(tag_label) as tag_label,
        max(tag_group) as tag_group,
        count(distinct manga_id) as tag_manga_count
    from manga_tags
    group by tag_id
),
tag_lifts as (
    select
        dimension_entity_id as tag_id,
        shrunk_lift_vs_baseline
    from {{ ref('gld_taste_calibration') }}
    where cohort_scope = 'all_library'
      and dimension_type = 'tag'
),
pairs as (
    select
        a.tag_id as tag_id_a,
        b.tag_id as tag_id_b,
        count(distinct a.manga_id) as co_occurrence_count,
        count(distinct a.manga_id) filter (where a.personal_rating is not null) as rated_pair_count,
        avg(a.personal_rating) filter (where a.personal_rating is not null) as pair_raw_mean_rating,
        stddev_samp(a.personal_rating) filter (where a.personal_rating is not null) as pair_rating_stddev
    from manga_tags a
    inner join manga_tags b
        on a.manga_id = b.manga_id
        and a.tag_id < b.tag_id
    group by a.tag_id, b.tag_id
    having count(distinct a.manga_id) >= 5
),
scored as (
    select
        p.*,
        p.tag_id_a || '__' || p.tag_id_b as mart_row_key,
        ta.tag_label as tag_label_a,
        ta.tag_group as tag_group_a,
        ta.tag_manga_count as tag_a_count,
        tb.tag_label as tag_label_b,
        tb.tag_group as tag_group_b,
        tb.tag_manga_count as tag_b_count,
        ls.eligible_manga_count,
        ls.global_rated_mean,
        p.co_occurrence_count::double / ls.eligible_manga_count::double as support,
        p.co_occurrence_count::double / ta.tag_manga_count::double as confidence_a_to_b,
        p.co_occurrence_count::double / tb.tag_manga_count::double as confidence_b_to_a,
        (p.co_occurrence_count::double / ls.eligible_manga_count::double)
            / ((ta.tag_manga_count::double / ls.eligible_manga_count::double) * (tb.tag_manga_count::double / ls.eligible_manga_count::double)) as lift,
        ln(
            ((p.co_occurrence_count::double + 0.5) * (ls.eligible_manga_count::double + 1.0))
            / ((ta.tag_manga_count::double + 0.5) * (tb.tag_manga_count::double + 0.5))
        ) as smoothed_pmi,
        case
            when p.rated_pair_count > 0
                then (p.rated_pair_count::double * p.pair_raw_mean_rating + 10.0 * ls.global_rated_mean) / (p.rated_pair_count::double + 10.0)
            else null
        end as shrunk_pair_mean_rating,
        case
            when p.rated_pair_count > 0
                then ((p.rated_pair_count::double * p.pair_raw_mean_rating + 10.0 * ls.global_rated_mean) / (p.rated_pair_count::double + 10.0)) - ls.global_rated_mean
            else null
        end as shrunk_rating_lift,
        (p.co_occurrence_count >= 15) as min_support_met,
        tla.shrunk_lift_vs_baseline as tag_a_shrunk_lift,
        tlb.shrunk_lift_vs_baseline as tag_b_shrunk_lift
    from pairs p
    inner join tag_counts ta on p.tag_id_a = ta.tag_id
    inner join tag_counts tb on p.tag_id_b = tb.tag_id
    left join tag_lifts tla on p.tag_id_a = tla.tag_id
    left join tag_lifts tlb on p.tag_id_b = tlb.tag_id
    cross join lib_stats ls
),
with_stats as (
    select
        s.*,
        case
            when s.shrunk_rating_lift is not null
                 and (s.tag_a_shrunk_lift is not null or s.tag_b_shrunk_lift is not null)
                then s.shrunk_rating_lift - greatest(
                    coalesce(s.tag_a_shrunk_lift, s.tag_b_shrunk_lift),
                    coalesce(s.tag_b_shrunk_lift, s.tag_a_shrunk_lift)
                )
            else null
        end as synergy_excess_lift,
        case
            when s.min_support_met
                 and s.rated_pair_count >= 3
                 and s.pair_rating_stddev is not null
                 and s.pair_rating_stddev > 0
                 and s.global_rated_mean is not null
                then (s.pair_raw_mean_rating - s.global_rated_mean)
                    / (s.pair_rating_stddev / sqrt(s.rated_pair_count::double))
            else null
        end as pair_z_score
    from scored s
),
with_p as (
    select
        ws.*,
        {{ two_sided_normal_p('ws.pair_z_score') }} as pair_p_value
    from with_stats ws
),
bh_ranked as (
    select
        wp.*,
        case
            when wp.min_support_met and wp.pair_p_value is not null then
                row_number() over (
                    partition by (wp.min_support_met and wp.pair_p_value is not null)
                    order by wp.pair_p_value asc, wp.mart_row_key asc
                )
            else null
        end as bh_rank,
        count(case when wp.min_support_met then wp.pair_p_value else null end) over () as bh_m
    from with_p wp
),
with_fdr as (
    select
        br.*,
        case
            when br.min_support_met and br.pair_p_value is not null and br.bh_m > 0 then
                least(
                    1.0,
                    min(br.pair_p_value * br.bh_m::double / br.bh_rank::double) over (
                        partition by (br.min_support_met and br.pair_p_value is not null)
                        order by br.bh_rank desc
                        rows between unbounded preceding and current row
                    )
                )
            else null
        end as pair_fdr_q_value
    from bh_ranked br
)
select
    cast('{{ var("as_of_date") }}' as date) as as_of_date,
    '{{ var("release_id") }}' as release_id,
    '{{ var("metric_definition_version") }}' as metric_definition_version,
    mart_row_key,
    tag_id_a,
    tag_label_a,
    tag_group_a,
    tag_id_b,
    tag_label_b,
    tag_group_b,
    eligible_manga_count,
    tag_a_count,
    tag_b_count,
    co_occurrence_count,
    support,
    confidence_a_to_b,
    confidence_b_to_a,
    lift,
    smoothed_pmi,
    rated_pair_count,
    pair_raw_mean_rating,
    global_rated_mean,
    10 as shrinkage_prior_k,
    shrunk_pair_mean_rating,
    shrunk_rating_lift,
    pair_rating_stddev,
    min_support_met,
    true as is_exploratory_unadjusted,
    {{ reliability_from_n('rated_pair_count', 3, 10, 25) }} as reliability_status,
    case when co_occurrence_count < 15 or rated_pair_count < 5 then 1 else 0 end as quality_warning_count,
    'Exploratory co-occurrence and observational rating lift; not causal.' as interpretation_caveat,
    -- Additive v1.1 columns
    tag_a_shrunk_lift,
    tag_b_shrunk_lift,
    synergy_excess_lift,
    pair_z_score,
    pair_p_value,
    pair_fdr_q_value,
    coalesce(pair_fdr_q_value <= {{ var('fdr_alpha') }}, false) as passes_fdr
from with_fdr
