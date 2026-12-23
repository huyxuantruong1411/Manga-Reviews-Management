with variants as (
    select unnest([
        'full_model',
        'genre_theme_only',
        'format_only',
        'length_only',
        'prominence_only',
        'creator_only',
        'baseline_mean'
    ]) as model_variant
),
rated_profiles as (
    select
        manga_id,
        personal_rating,
        global_baseline_mean,
        predicted_rating as full_pred,
        case when genre_theme_component is not null and global_baseline_mean is not null
            then least(10.0, greatest(1.0, global_baseline_mean + genre_theme_component)) else null end as genre_theme_pred,
        case when format_component is not null and global_baseline_mean is not null
            then least(10.0, greatest(1.0, global_baseline_mean + format_component)) else null end as format_pred,
        case when length_component is not null and global_baseline_mean is not null
            then least(10.0, greatest(1.0, global_baseline_mean + length_component)) else null end as length_pred,
        case when prominence_component is not null and global_baseline_mean is not null
            then least(10.0, greatest(1.0, global_baseline_mean + prominence_component)) else null end as prominence_pred,
        case when creator_component is not null and global_baseline_mean is not null
            then least(10.0, greatest(1.0, global_baseline_mean + creator_component)) else null end as creator_pred,
        case when global_baseline_mean is not null
            then least(10.0, greatest(1.0, global_baseline_mean)) else null end as base_pred
    from {{ ref('gld_manga_insight_profile') }}
    where personal_rating is not null
),
total_rated as (
    select count(*) as total_rated_manga_count from rated_profiles
),
pairs_long as (
    select 'full_model' as model_variant, personal_rating as actual, full_pred as pred, base_pred
    from rated_profiles where full_pred is not null
    union all
    select 'genre_theme_only', personal_rating, genre_theme_pred, base_pred
    from rated_profiles where genre_theme_pred is not null
    union all
    select 'format_only', personal_rating, format_pred, base_pred
    from rated_profiles where format_pred is not null
    union all
    select 'length_only', personal_rating, length_pred, base_pred
    from rated_profiles where length_pred is not null
    union all
    select 'prominence_only', personal_rating, prominence_pred, base_pred
    from rated_profiles where prominence_pred is not null
    union all
    select 'creator_only', personal_rating, creator_pred, base_pred
    from rated_profiles where creator_pred is not null
    union all
    select 'baseline_mean', personal_rating, base_pred, base_pred
    from rated_profiles where base_pred is not null
),
ranked as (
    select
        model_variant,
        actual,
        pred,
        base_pred,
        0.5 * (
            rank() over (partition by model_variant order by actual)
            + count(*) over (partition by model_variant order by actual range between unbounded preceding and current row)
        ) as actual_rank,
        0.5 * (
            rank() over (partition by model_variant order by pred)
            + count(*) over (partition by model_variant order by pred range between unbounded preceding and current row)
        ) as pred_rank,
        quantile_cont(pred, 0.80) over (partition by model_variant) as q80_pred
    from pairs_long
),
agg as (
    select
        model_variant,
        count(*) as evaluated_manga_count,
        avg(abs(actual - pred)) as mae,
        sqrt(avg(power(actual - pred, 2))) as rmse,
        avg(abs(actual - base_pred)) as baseline_mae,
        corr(actual, pred) as pearson_r,
        corr(actual_rank, pred_rank) as spearman_rho,
        avg(case when actual >= 8.0 then 1.0 else 0.0 end) as library_high_rate,
        avg(case when pred >= q80_pred then (case when actual >= 8.0 then 1.0 else 0.0 end) else null end) as top_quintile_high_rate
    from ranked
    group by model_variant
)
select
    cast('{{ var("as_of_date") }}' as date) as as_of_date,
    '{{ var("release_id") }}' as release_id,
    '{{ var("metric_definition_version") }}' as metric_definition_version,
    v.model_variant as mart_row_key,
    v.model_variant,
    coalesce(a.evaluated_manga_count, 0) as evaluated_manga_count,
    tr.total_rated_manga_count,
    case
        when tr.total_rated_manga_count > 0
            then coalesce(a.evaluated_manga_count, 0)::double / tr.total_rated_manga_count::double
        else null
    end as prediction_coverage_rate,
    case
        when v.model_variant = 'baseline_mean' or coalesce(a.evaluated_manga_count, 0) < 10 then null
        else a.spearman_rho
    end as spearman_rho,
    case
        when v.model_variant = 'baseline_mean' or coalesce(a.evaluated_manga_count, 0) < 10 then null
        else a.pearson_r
    end as pearson_r,
    a.mae,
    a.rmse,
    a.baseline_mae,
    case
        when a.baseline_mae is not null and a.baseline_mae > 0 and a.mae is not null
            then (a.baseline_mae - a.mae) / a.baseline_mae
        else null
    end as mae_improvement_pct,
    case
        when coalesce(a.evaluated_manga_count, 0) >= 5 then a.top_quintile_high_rate
        else null
    end as top_quintile_high_rate,
    a.library_high_rate,
    case
        when coalesce(a.evaluated_manga_count, 0) >= 5 and a.library_high_rate is not null and a.library_high_rate > 0
            then a.top_quintile_high_rate / a.library_high_rate
        else null
    end as top_quintile_lift,
    {{ reliability_from_n('coalesce(a.evaluated_manga_count, 0)', 15, 50, 150) }} as reliability_status,
    'Exact leave-one-out backtest on v2 5-component additive damped model; not a guarantee of future enjoyment.' as interpretation_caveat
from variants v
cross join total_rated tr
left join agg a on v.model_variant = a.model_variant
