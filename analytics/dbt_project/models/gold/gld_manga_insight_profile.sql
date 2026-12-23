with global_stats as (
    select
        count(*) filter (where personal_rating is not null) as g_n,
        coalesce(sum(personal_rating) filter (where personal_rating is not null), 0.0) as g_sum
    from {{ ref('slv_manga_current') }}
),
manga_base as (
    select
        m.manga_id,
        m.manga_title_raw as manga_title,
        (nullif(trim(coalesce(m.mangadex_id, '')), '') is not null) as has_mangadex_id,
        m.read_status,
        m.publication_status,
        m.publication_demographic,
        m.original_language,
        m.content_rating,
        try_cast(m.publication_year as bigint) as publication_year,
        m.declared_chapters,
        m.personal_rating,
        m.added_at,
        m.completed_at,
        m.published_start_date,
        m.tracker_mal_score,
        m.tracker_anilist_mean_score,
        m.tracker_fetched_at,
        m.tag_count_raw,
        m.creator_ref_count_raw,
        mr.link_count,
        mr.alt_title_count,
        mr.description_char_count,
        mr.has_mal_link,
        mr.has_anilist_link,
        mr.has_official_english,
        mr.has_commercial_jp,
        mr.prominence_links_bucket,
        mr.prominence_alts_bucket,
        mr.is_oneshot,
        mr.is_award_winning,
        mr.is_adaptation,
        mr.is_anthology,
        mr.length_tier_non_oneshot,
        mr.downloaded_chapters,
        mr.downloaded_pages,
        mr.review_count,
        mr.has_finalized_review,
        mr.has_draft_review,
        mr.review_total_words,
        case
            when m.read_status in ('unread', 'plan_to_read', 'on_hold') and m.added_at is not null
                then datediff('day', cast(m.added_at as date), cast('{{ var("as_of_date") }}' as date))
            else null
        end as backlog_age_days,
        case
            when m.personal_rating is not null and (gs.g_n - 1) > 0
                then (gs.g_sum - m.personal_rating) / (gs.g_n - 1)::double
            when m.personal_rating is null and gs.g_n > 0
                then gs.g_sum / gs.g_n::double
            else null
        end as loo_mu
    from {{ ref('slv_manga_current') }} m
    inner join {{ ref('slv_manga_metadata_rich') }} mr using (manga_id)
    cross join global_stats gs
),
-- Tag bridge joined with tag_group to split genre/theme vs format
tag_bridge_grouped as (
    select
        tb.manga_id,
        tb.tag_id,
        coalesce(t.tag_label, tb.tag_label) as tag_label,
        coalesce(t.tag_group, 'theme') as tag_group
    from {{ ref('slv_manga_tag_bridge') }} tb
    left join {{ ref('slv_tag_current') }} t on tb.tag_id = t.tag_id
),
tag_agg_stats as (
    select
        tb.tag_id,
        max(tb.tag_label) as tag_label,
        max(tb.tag_group) as tag_group,
        count(distinct tb.manga_id) filter (where m.personal_rating is not null) as t_n,
        coalesce(sum(m.personal_rating) filter (where m.personal_rating is not null), 0.0) as t_sum
    from tag_bridge_grouped tb
    inner join {{ ref('slv_manga_current') }} m using (manga_id)
    group by tb.tag_id
),
manga_tag_scored as (
    select
        mb.manga_id,
        tb.tag_id,
        ts.tag_label,
        case when ts.tag_group = 'format' then 'format' else 'genre_theme' end as reason_kind,
        case
            when (ts.t_n - case when mb.personal_rating is not null then 1 else 0 end) >= 3
                 and mb.loo_mu is not null
                then (
                    ((ts.t_sum - coalesce(mb.personal_rating, 0.0)) + {{ var('fit_prior_tag_k') }}::double * mb.loo_mu)
                    / ((ts.t_n - case when mb.personal_rating is not null then 1 else 0 end)::double + {{ var('fit_prior_tag_k') }}::double)
                ) - mb.loo_mu
            else null
        end as lift
    from tag_bridge_grouped tb
    inner join manga_base mb using (manga_id)
    inner join tag_agg_stats ts on tb.tag_id = ts.tag_id
),
manga_tags_csv as (
    select
        manga_id,
        string_agg(distinct tag_id, ',' order by tag_id) as tag_ids_csv
    from {{ ref('slv_manga_tag_bridge') }}
    group by manga_id
),
manga_genre_theme_comp as (
    select
        manga_id,
        avg(lift) filter (where lift is not null) as genre_theme_component,
        count(*) filter (where lift is not null) as genre_theme_component_n
    from manga_tag_scored
    where reason_kind = 'genre_theme'
    group by manga_id
),
manga_format_comp as (
    select
        manga_id,
        avg(lift) filter (where lift is not null) as format_component
    from manga_tag_scored
    where reason_kind = 'format'
    group by manga_id
),
-- Legacy demographic component retained for v1.1 column compatibility (excluded from v2 predicted_rating!)
demo_agg_stats as (
    select
        coalesce(publication_demographic, 'unspecified') as demo_key,
        count(*) filter (where personal_rating is not null) as d_n,
        coalesce(sum(personal_rating) filter (where personal_rating is not null), 0.0) as d_sum
    from {{ ref('slv_manga_current') }}
    group by 1
),
manga_demo_scored as (
    select
        mb.manga_id,
        case
            when (ds.d_n - case when mb.personal_rating is not null then 1 else 0 end) >= 5
                 and mb.loo_mu is not null
                then (
                    ((ds.d_sum - coalesce(mb.personal_rating, 0.0)) + {{ var('fit_prior_demo_k') }}::double * mb.loo_mu)
                    / ((ds.d_n - case when mb.personal_rating is not null then 1 else 0 end)::double + {{ var('fit_prior_demo_k') }}::double)
                ) - mb.loo_mu
            else null
        end as lift
    from manga_base mb
    inner join demo_agg_stats ds
        on coalesce(mb.publication_demographic, 'unspecified') = ds.demo_key
),
-- Length component (separated from Oneshot)
length_agg_stats as (
    select
        length_tier_non_oneshot as len_key,
        count(*) filter (where personal_rating is not null) as l_n,
        coalesce(sum(personal_rating) filter (where personal_rating is not null), 0.0) as l_sum
    from manga_base
    group by 1
),
manga_length_scored as (
    select
        mb.manga_id,
        mb.length_tier_non_oneshot as length_label,
        'length' as reason_kind,
        case
            when (ls.l_n - case when mb.personal_rating is not null then 1 else 0 end) >= 5
                 and mb.loo_mu is not null
                then (
                    ((ls.l_sum - coalesce(mb.personal_rating, 0.0)) + 10.0 * mb.loo_mu)
                    / ((ls.l_n - case when mb.personal_rating is not null then 1 else 0 end)::double + 10.0)
                ) - mb.loo_mu
            else null
        end as lift
    from manga_base mb
    inner join length_agg_stats ls on mb.length_tier_non_oneshot = ls.len_key
),
-- Prominence component (average of links bucket & alt titles bucket LOO lifts)
links_bucket_stats as (
    select
        prominence_links_bucket as lk_key,
        count(*) filter (where personal_rating is not null) as n,
        coalesce(sum(personal_rating) filter (where personal_rating is not null), 0.0) as s
    from manga_base
    group by 1
),
alts_bucket_stats as (
    select
        prominence_alts_bucket as ak_key,
        count(*) filter (where personal_rating is not null) as n,
        coalesce(sum(personal_rating) filter (where personal_rating is not null), 0.0) as s
    from manga_base
    group by 1
),
manga_prom_raw as (
    select
        mb.manga_id,
        mb.prominence_links_bucket,
        mb.prominence_alts_bucket,
        case
            when (lbs.n - case when mb.personal_rating is not null then 1 else 0 end) >= 5
                 and mb.loo_mu is not null
                then (
                    ((lbs.s - coalesce(mb.personal_rating, 0.0)) + 10.0 * mb.loo_mu)
                    / ((lbs.n - case when mb.personal_rating is not null then 1 else 0 end)::double + 10.0)
                ) - mb.loo_mu
            else null
        end as links_lift,
        case
            when (abk.n - case when mb.personal_rating is not null then 1 else 0 end) >= 5
                 and mb.loo_mu is not null
                then (
                    ((abk.s - coalesce(mb.personal_rating, 0.0)) + 10.0 * mb.loo_mu)
                    / ((abk.n - case when mb.personal_rating is not null then 1 else 0 end)::double + 10.0)
                ) - mb.loo_mu
            else null
        end as alts_lift
    from manga_base mb
    inner join links_bucket_stats lbs on mb.prominence_links_bucket = lbs.lk_key
    inner join alts_bucket_stats abk on mb.prominence_alts_bucket = abk.ak_key
),
manga_prom_comp as (
    select
        manga_id,
        prominence_links_bucket,
        prominence_alts_bucket,
        links_lift,
        alts_lift,
        case
            when links_lift is not null and alts_lift is not null then 0.5 * (links_lift + alts_lift)
            else coalesce(links_lift, alts_lift)
        end as prominence_component
    from manga_prom_raw
),
-- Creator component (canonical high-confidence UUID)
creator_high_bridge as (
    select distinct
        manga_id,
        creator_id,
        creator_name
    from {{ ref('slv_manga_creator_bridge') }}
    where identity_confidence = 'high'
),
fav_creator_ids as (
    select distinct creator_id
    from {{ ref('gld_creator_consistency') }}
    where identity_confidence = 'high'
      and rated_work_count >= 2
      and raw_mean_rating >= 8.5
),
manga_fav_creator as (
    select distinct cb.manga_id
    from creator_high_bridge cb
    inner join fav_creator_ids fc on cb.creator_id = fc.creator_id
),
creator_agg_stats as (
    select
        cb.creator_id,
        max(cb.creator_name) as creator_name,
        count(distinct cb.manga_id) filter (where m.personal_rating is not null) as c_n,
        coalesce(sum(m.personal_rating) filter (where m.personal_rating is not null), 0.0) as c_sum
    from creator_high_bridge cb
    inner join {{ ref('slv_manga_current') }} m using (manga_id)
    group by cb.creator_id
),
manga_creator_scored as (
    select
        mb.manga_id,
        cb.creator_id,
        cs.creator_name,
        'creator' as reason_kind,
        case
            when (cs.c_n - case when mb.personal_rating is not null then 1 else 0 end) >= 2
                 and mb.loo_mu is not null
                then (
                    ((cs.c_sum - coalesce(mb.personal_rating, 0.0)) + {{ var('fit_prior_creator_k') }}::double * mb.loo_mu)
                    / ((cs.c_n - case when mb.personal_rating is not null then 1 else 0 end)::double + {{ var('fit_prior_creator_k') }}::double)
                ) - mb.loo_mu
            else null
        end as lift
    from creator_high_bridge cb
    inner join manga_base mb using (manga_id)
    inner join creator_agg_stats cs on cb.creator_id = cs.creator_id
),
manga_creators_csv as (
    select
        manga_id,
        string_agg(distinct creator_id, ',' order by creator_id) as canonical_creator_ids_csv
    from creator_high_bridge
    group by manga_id
),
manga_creator_comp as (
    select
        manga_id,
        avg(lift) filter (where lift is not null) as creator_component,
        count(*) filter (where lift is not null) as creator_component_n
    from manga_creator_scored
    group by manga_id
),
reason_candidates as (
    select manga_id, reason_kind, lift, tag_label as reason_label
    from manga_tag_scored
    where lift is not null
    union all
    select
        manga_id,
        reason_kind,
        lift,
        case length_label
            when '00_oneshot' then 'Oneshot'
            when '01_1_to_15' then 'Series 1–15 ch'
            when '02_16_to_50' then 'Series 16–50 ch'
            when '03_51_to_150' then 'Series 51–150 ch'
            when '04_151_plus' then 'Series 151+ ch'
            else 'Đang ra / thiếu ch'
        end as reason_label
    from manga_length_scored
    where lift is not null
    union all
    select
        manga_id,
        'prominence' as reason_kind,
        prominence_component as lift,
        'Độ phủ ' || replace(prominence_links_bucket, '_', ' ') as reason_label
    from manga_prom_comp
    where prominence_component is not null
    union all
    select manga_id, reason_kind, lift, creator_name as reason_label
    from manga_creator_scored
    where lift is not null
),
ranked_reasons as (
    select
        manga_id,
        row_number() over (partition by manga_id order by abs(lift) desc, reason_kind asc, reason_label asc) as rn,
        reason_kind || '|' || case when lift >= 0 then '+' else '' end || printf('%.2f', lift) || '|' || coalesce(reason_label, '') as reason_text
    from reason_candidates
),
reasons_pivot as (
    select
        manga_id,
        max(case when rn = 1 then reason_text else null end) as fit_reason_1,
        max(case when rn = 2 then reason_text else null end) as fit_reason_2,
        max(case when rn = 3 then reason_text else null end) as fit_reason_3
    from ranked_reasons
    where rn <= 3
    group by manga_id
),
assembled as (
    select
        mb.*,
        mtc.tag_ids_csv,
        mcc.canonical_creator_ids_csv,
        (mb.review_count > 0) as has_personal_review,
        (mb.tracker_mal_score is not null or mb.tracker_anilist_mean_score is not null) as has_external_score,
        coalesce(mb.tracker_mal_score, mb.tracker_anilist_mean_score::double / 10.0) as external_best_score_10,
        (mfc.manga_id is not null) as is_fav_creator_work,
        mgt.genre_theme_component,
        coalesce(mgt.genre_theme_component_n, 0) as genre_theme_component_n,
        mf.format_component,
        ml.lift as length_component,
        mp.prominence_component,
        md.lift as demographic_component,
        mc.creator_component,
        coalesce(mc.creator_component_n, 0) as creator_component_n,
        (
            case when mgt.genre_theme_component is not null then {{ var('fit_w_genre_theme') }}::double * mgt.genre_theme_component else 0.0 end
            + case when mf.format_component is not null then {{ var('fit_w_format') }}::double * mf.format_component else 0.0 end
            + case when ml.lift is not null then {{ var('fit_w_length') }}::double * ml.lift else 0.0 end
            + case when mp.prominence_component is not null then {{ var('fit_w_prominence') }}::double * mp.prominence_component else 0.0 end
            + case when mc.creator_component is not null then {{ var('fit_w_creator') }}::double * mc.creator_component else 0.0 end
        ) as wc_sum,
        (
            case when mgt.genre_theme_component is not null then {{ var('fit_w_genre_theme') }}::double else 0.0 end
            + case when mf.format_component is not null then {{ var('fit_w_format') }}::double else 0.0 end
            + case when ml.lift is not null then {{ var('fit_w_length') }}::double else 0.0 end
            + case when mp.prominence_component is not null then {{ var('fit_w_prominence') }}::double else 0.0 end
            + case when mc.creator_component is not null then {{ var('fit_w_creator') }}::double else 0.0 end
        ) as w_sum,
        (
            (case when mgt.genre_theme_component is not null then 1 else 0 end)
            + (case when mf.format_component is not null then 1 else 0 end)
            + (case when ml.lift is not null then 1 else 0 end)
            + (case when mp.prominence_component is not null then 1 else 0 end)
            + (case when mc.creator_component is not null then 1 else 0 end)
        ) as active_component_count,
        rp.fit_reason_1,
        rp.fit_reason_2,
        rp.fit_reason_3,
        nullif(concat_ws(
            ',',
            case when mb.publication_year is null then 'publication_year' else null end,
            case when nullif(trim(coalesce(mb.publication_demographic, '')), '') is null then 'publication_demographic' else null end,
            case when mb.declared_chapters is null then 'declared_chapters' else null end,
            case when nullif(trim(coalesce(mb.published_start_date, '')), '') is null then 'published_start_date' else null end,
            case when coalesce(mb.tag_count_raw, 0) = 0 then 'tag_ids' else null end,
            case when coalesce(mb.creator_ref_count_raw, 0) = 0 then 'creators_canonical' else null end
        ), '') as missing_key_fields_csv,
        (case when mb.publication_year is null then 1 else 0 end
         + case when nullif(trim(coalesce(mb.publication_demographic, '')), '') is null then 1 else 0 end
         + case when mb.declared_chapters is null then 1 else 0 end
         + case when nullif(trim(coalesce(mb.published_start_date, '')), '') is null then 1 else 0 end
         + case when coalesce(mb.tag_count_raw, 0) = 0 then 1 else 0 end
         + case when coalesce(mb.creator_ref_count_raw, 0) = 0 then 1 else 0 end) as missing_key_fields_count,
        nullif(concat_ws(
            ',',
            case when mb.publication_status = 'completed' and mb.declared_chapters is null then 'missing_chapters_completed' else null end,
            case when mb.publication_year is null then 'invalid_or_missing_year' else null end,
            case when not mb.has_mangadex_id then 'manual_no_mangadex_id' else null end
        ), '') as real_metadata_gap_reasons_csv,
        (mb.tracker_fetched_at is not null
         and datediff('day', cast(mb.tracker_fetched_at as date), cast('{{ var("as_of_date") }}' as date)) > 30) as has_stale_tracker
    from manga_base mb
    left join manga_tags_csv mtc using (manga_id)
    left join manga_creators_csv mcc using (manga_id)
    left join manga_fav_creator mfc using (manga_id)
    left join manga_genre_theme_comp mgt using (manga_id)
    left join manga_format_comp mf using (manga_id)
    left join manga_length_scored ml using (manga_id)
    left join manga_prom_comp mp using (manga_id)
    left join manga_demo_scored md using (manga_id)
    left join manga_creator_comp mc using (manga_id)
    left join reasons_pivot rp using (manga_id)
),
finalized as (
    select
        a.*,
        -- v2 5-component additive damped combination (no demographic)
        case
            when a.w_sum > 0 and a.loo_mu is not null
                then least(10.0, greatest(1.0, a.loo_mu + (a.wc_sum / 1.2)))
            else null
        end as predicted_rating,
        case
            when (a.genre_theme_component_n >= 3 and a.creator_component_n >= 1)
                 or (a.active_component_count >= 4 and a.genre_theme_component_n >= 3)
                 or a.genre_theme_component_n >= 5 then 'high'
            when a.active_component_count >= 3 then 'medium'
            when a.w_sum > 0 then 'low'
            else 'insufficient_data'
        end as fit_confidence,
        (a.real_metadata_gap_reasons_csv is not null) as is_real_metadata_gap,
        (a.personal_rating is not null and not a.has_external_score and (a.has_mal_link or a.has_anilist_link)) as is_enrichable_rated
    from assembled a
)
select
    cast('{{ var("as_of_date") }}' as date) as as_of_date,
    '{{ var("release_id") }}' as release_id,
    '{{ var("metric_definition_version") }}' as metric_definition_version,
    f.manga_id as mart_row_key,
    f.manga_id,
    f.manga_title,
    f.read_status,
    f.publication_status,
    f.publication_demographic,
    f.original_language,
    f.content_rating,
    f.publication_year,
    f.declared_chapters,
    f.personal_rating,
    f.added_at,
    f.completed_at,
    f.backlog_age_days,
    f.tag_ids_csv,
    f.canonical_creator_ids_csv,
    f.has_personal_review,
    f.has_external_score,
    f.external_best_score_10,
    f.loo_mu as global_baseline_mean,
    -- Legacy v1.1 component aliases (kept for backward compatibility)
    f.genre_theme_component as tag_component,
    f.genre_theme_component_n as tag_component_n,
    f.demographic_component,
    f.creator_component,
    f.creator_component_n,
    -- v2 5-component columns
    f.genre_theme_component,
    f.genre_theme_component_n,
    f.format_component,
    f.length_component,
    f.prominence_component,
    'v2_5comp' as model_version_tag,
    f.predicted_rating,
    f.fit_confidence,
    f.fit_reason_1,
    f.fit_reason_2,
    f.fit_reason_3,
    f.missing_key_fields_csv,
    f.missing_key_fields_count,
    f.has_stale_tracker,
    -- Rich metadata v2 columns (zero prose / zero raw URLs)
    f.has_mangadex_id,
    f.link_count,
    f.alt_title_count,
    f.description_char_count,
    f.has_mal_link,
    f.has_anilist_link,
    f.has_official_english,
    f.has_commercial_jp,
    f.is_oneshot,
    f.is_award_winning,
    f.is_adaptation,
    f.is_anthology,
    f.length_tier_non_oneshot,
    f.downloaded_chapters,
    f.downloaded_pages,
    f.review_count,
    f.has_finalized_review,
    f.has_draft_review,
    f.review_total_words,
    f.is_fav_creator_work,
    -- Legacy queue flags (semantics upgraded for v2 accuracy)
    (f.read_status in ('unread', 'plan_to_read')
     and f.publication_status = 'completed'
     and f.predicted_rating is not null
     and f.fit_confidence in ('high', 'medium', 'low')) as is_next_read_candidate,
    (f.read_status = 'completed' and f.personal_rating is null) as is_completed_unrated,
    (f.read_status in ('unread', 'plan_to_read', 'on_hold')
     and coalesce(f.backlog_age_days, 0) > {{ var('stale_backlog_days') }}) as is_stale_backlog,
    f.is_real_metadata_gap as needs_metadata_fix,
    (f.is_enrichable_rated or f.has_stale_tracker) as needs_tracker_enrichment,
    -- v2 Smart Actions flags
    (f.is_fav_creator_work
     and f.read_status in ('unread', 'plan_to_read')
     and f.publication_status = 'completed') as is_fav_creator_unread_completed,
    (f.is_award_winning
     and f.read_status in ('unread', 'plan_to_read')
     and f.publication_status = 'completed') as is_award_winning_unread_completed,
    (f.read_status = 'plan_to_read'
     and f.publication_status = 'completed') as is_plan_to_read_ready_completed,
    (f.has_personal_review and f.personal_rating is null) as is_reviewed_unrated,
    (f.read_status = 'completed' and f.personal_rating is null and not f.is_oneshot) as is_completed_series_unrated,
    (f.read_status = 'completed' and f.personal_rating is null and f.is_oneshot) as is_completed_oneshot_unrated,
    (coalesce(f.personal_rating, 0) >= 8.5 and not f.has_personal_review) as is_high_rated_no_review,
    (coalesce(f.personal_rating, 0) >= 8.0 and f.has_draft_review and not f.has_finalized_review) as is_favorite_draft_review,
    (f.read_status = 'on_hold' and f.publication_status = 'completed') as is_on_hold_pub_completed,
    (f.read_status = 'completed' and f.publication_status = 'ongoing') as is_read_completed_pub_ongoing,
    (f.downloaded_chapters > 0 and f.read_status in ('unread', 'plan_to_read')) as is_downloaded_unread,
    (f.read_status in ('unread', 'plan_to_read', 'on_hold')
     and f.predicted_rating is not null
     and f.predicted_rating <= 6.8) as is_backlog_low_fit,
    f.is_real_metadata_gap,
    f.real_metadata_gap_reasons_csv,
    f.is_enrichable_rated,
    (f.read_status in ('unread', 'plan_to_read')
     and not f.has_external_score
     and (f.has_mal_link or f.has_anilist_link)
     and coalesce(f.predicted_rating, 0) >= 8.0) as is_enrichable_high_fit_backlog,
    f.fit_confidence as reliability_status
from finalized f
