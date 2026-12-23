with global_baseline as (
    select
        count(*) as total_library_count,
        avg(personal_rating) filter (where personal_rating is not null) as global_mean
    from {{ ref('slv_manga_current') }}
),
base as (
    select
        m.manga_id,
        m.read_status,
        m.publication_status,
        m.declared_chapters,
        m.personal_rating,
        mr.link_count,
        mr.alt_title_count,
        mr.description_char_count,
        mr.prominence_links_bucket,
        mr.prominence_alts_bucket,
        mr.has_official_english,
        mr.has_commercial_jp,
        mr.is_oneshot,
        mr.is_award_winning,
        mr.is_adaptation,
        mr.is_anthology,
        mr.length_tier_non_oneshot,
        mr.review_count,
        mr.review_total_words,
        case
            when mr.is_award_winning then 'award_winning'
            when mr.is_oneshot then 'oneshot_short'
            when m.publication_status = 'completed' and coalesce(m.declared_chapters, 0) >= 51 then 'long_completed_epic'
            when mr.has_official_english then 'official_english_licensed'
            when mr.has_commercial_jp then 'commercial_jp_licensed'
            when mr.is_adaptation then 'adaptation'
            when mr.link_count <= 3 then 'indie_low_link'
            else 'standard_catalog'
        end as taste_archetype
    from {{ ref('slv_manga_current') }} m
    inner join {{ ref('slv_manga_metadata_rich') }} mr
        on m.manga_id = mr.manga_id
),
facet_rows as (
    -- 1. length_oneshot_separated
    select
        'length_oneshot_separated' as facet_type,
        length_tier_non_oneshot as facet_key,
        case length_tier_non_oneshot
            when '00_oneshot' then 'Oneshot'
            when '01_1_to_15' then 'Series 1–15 ch'
            when '02_16_to_50' then 'Series 16–50 ch'
            when '03_51_to_150' then 'Series 51–150 ch'
            when '04_151_plus' then 'Series 151+ ch'
            else 'Đang ra / thiếu ch'
        end as facet_label,
        case length_tier_non_oneshot
            when '00_oneshot' then 0
            when '01_1_to_15' then 1
            when '02_16_to_50' then 2
            when '03_51_to_150' then 3
            when '04_151_plus' then 4
            else 5
        end as facet_order,
        'length' as secondary_group,
        count(*) as manga_count,
        count(*) filter (where personal_rating is not null) as rated_count,
        count(*) filter (where read_status = 'completed') as completed_count,
        count(*) filter (where read_status in ('unread', 'plan_to_read')) as unread_count,
        avg(personal_rating) filter (where personal_rating is not null) as avg_personal_rating,
        stddev_samp(personal_rating) filter (where personal_rating is not null) as sd_rating,
        avg(declared_chapters) as metric_value,
        cast(null as double) as secondary_value
    from base
    group by 1, 2, 3, 4, 5

    union all

    -- 2. platform_link (platform name only, zero raw URLs)
    select
        'platform_link' as facet_type,
        lower(replace(sl.link_title, ' ', '_')) as facet_key,
        sl.link_title as facet_label,
        0 as facet_order,
        case
            when sl.link_title in ('Official English', 'Official Raw') then 'official'
            when sl.link_title in ('BookWalker', 'Amazon', 'eBookJapan', 'CDJapan') then 'commercial_jp'
            when sl.link_title in ('MyAnimeList', 'AniList', 'Kitsu', 'MangaUpdates', 'Anime-Planet', 'NovelUpdates') then 'tracker'
            else 'reader'
        end as secondary_group,
        count(distinct sl.manga_id) as manga_count,
        count(distinct sl.manga_id) filter (where b.personal_rating is not null) as rated_count,
        count(distinct sl.manga_id) filter (where b.read_status = 'completed') as completed_count,
        count(distinct sl.manga_id) filter (where b.read_status in ('unread', 'plan_to_read')) as unread_count,
        avg(b.personal_rating) filter (where b.personal_rating is not null) as avg_personal_rating,
        stddev_samp(b.personal_rating) filter (where b.personal_rating is not null) as sd_rating,
        avg(b.link_count) as metric_value,
        cast(null as double) as secondary_value
    from {{ ref('slv_manga_links') }} sl
    inner join base b on sl.manga_id = b.manga_id
    group by 1, 2, 3, 4, 5

    union all

    -- 3. prominence_links_bucket
    select
        'prominence_links_bucket' as facet_type,
        prominence_links_bucket as facet_key,
        case prominence_links_bucket
            when '01_0_to_3' then '0–3 liên kết'
            when '02_4_to_6' then '4–6 liên kết'
            when '03_7_to_9' then '7–9 liên kết'
            else '10+ liên kết'
        end as facet_label,
        case prominence_links_bucket
            when '01_0_to_3' then 1
            when '02_4_to_6' then 2
            when '03_7_to_9' then 3
            else 4
        end as facet_order,
        'prominence' as secondary_group,
        count(*) as manga_count,
        count(*) filter (where personal_rating is not null) as rated_count,
        count(*) filter (where read_status = 'completed') as completed_count,
        count(*) filter (where read_status in ('unread', 'plan_to_read')) as unread_count,
        avg(personal_rating) filter (where personal_rating is not null) as avg_personal_rating,
        stddev_samp(personal_rating) filter (where personal_rating is not null) as sd_rating,
        avg(link_count) as metric_value,
        avg(description_char_count) as secondary_value
    from base
    group by 1, 2, 3, 4, 5

    union all

    -- 4. prominence_alts_bucket
    select
        'prominence_alts_bucket' as facet_type,
        prominence_alts_bucket as facet_key,
        case prominence_alts_bucket
            when '01_0_to_1' then '0–1 tên phụ'
            when '02_2_to_3' then '2–3 tên phụ'
            when '03_4_to_6' then '4–6 tên phụ'
            else '7+ tên phụ'
        end as facet_label,
        case prominence_alts_bucket
            when '01_0_to_1' then 1
            when '02_2_to_3' then 2
            when '03_4_to_6' then 3
            else 4
        end as facet_order,
        'prominence' as secondary_group,
        count(*) as manga_count,
        count(*) filter (where personal_rating is not null) as rated_count,
        count(*) filter (where read_status = 'completed') as completed_count,
        count(*) filter (where read_status in ('unread', 'plan_to_read')) as unread_count,
        avg(personal_rating) filter (where personal_rating is not null) as avg_personal_rating,
        stddev_samp(personal_rating) filter (where personal_rating is not null) as sd_rating,
        avg(alt_title_count) as metric_value,
        cast(null as double) as secondary_value
    from base
    group by 1, 2, 3, 4, 5

    union all

    -- 5. format_tag
    select
        'format_tag' as facet_type,
        tb.tag_id as facet_key,
        t.tag_label as facet_label,
        0 as facet_order,
        'format' as secondary_group,
        count(distinct tb.manga_id) as manga_count,
        count(distinct tb.manga_id) filter (where b.personal_rating is not null) as rated_count,
        count(distinct tb.manga_id) filter (where b.read_status = 'completed') as completed_count,
        count(distinct tb.manga_id) filter (where b.read_status in ('unread', 'plan_to_read')) as unread_count,
        avg(b.personal_rating) filter (where b.personal_rating is not null) as avg_personal_rating,
        stddev_samp(b.personal_rating) filter (where b.personal_rating is not null) as sd_rating,
        cast(null as double) as metric_value,
        cast(null as double) as secondary_value
    from {{ ref('slv_manga_tag_bridge') }} tb
    inner join {{ ref('slv_tag_current') }} t on tb.tag_id = t.tag_id
    inner join base b on tb.manga_id = b.manga_id
    where t.tag_group = 'format'
    group by 1, 2, 3, 4, 5

    union all

    -- 6. taste_archetype (8 mutually exclusive clusters)
    select
        'taste_archetype' as facet_type,
        taste_archetype as facet_key,
        case taste_archetype
            when 'award_winning' then 'Đạt giải thưởng'
            when 'oneshot_short' then 'Oneshot ngắn'
            when 'long_completed_epic' then 'Series dài đã END (51+ ch)'
            when 'official_english_licensed' then 'Có bản quyền Official EN'
            when 'commercial_jp_licensed' then 'Phát hành thương mại JP'
            when 'adaptation' then 'Chuyển thể (Adaptation)'
            when 'indie_low_link' then 'Indie / Ít liên kết (≤3)'
            else 'Catalog tiêu chuẩn'
        end as facet_label,
        case taste_archetype
            when 'award_winning' then 1
            when 'long_completed_epic' then 2
            when 'official_english_licensed' then 3
            when 'commercial_jp_licensed' then 4
            when 'adaptation' then 5
            when 'standard_catalog' then 6
            when 'indie_low_link' then 7
            else 8
        end as facet_order,
        'archetype' as secondary_group,
        count(*) as manga_count,
        count(*) filter (where personal_rating is not null) as rated_count,
        count(*) filter (where read_status = 'completed') as completed_count,
        count(*) filter (where read_status in ('unread', 'plan_to_read')) as unread_count,
        avg(personal_rating) filter (where personal_rating is not null) as avg_personal_rating,
        stddev_samp(personal_rating) filter (where personal_rating is not null) as sd_rating,
        avg(link_count) as metric_value,
        avg(declared_chapters) as secondary_value
    from base
    group by 1, 2, 3, 4, 5

    union all

    -- 7a. behavioral_dynamics: rating changes from audit_logs
    select
        'behavioral_dynamics' as facet_type,
        case
            when try_cast(nullif({{ ejson_str('_document_ejson', '$.old_value') }}, 'None') as double) is null then 'rating_initial_only'
            when try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double)
               > try_cast({{ ejson_str('_document_ejson', '$.old_value') }} as double) then 'rating_upgraded'
            when try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double)
               < try_cast({{ ejson_str('_document_ejson', '$.old_value') }} as double) then 'rating_downgraded'
            else 'rating_unchanged'
        end as facet_key,
        case
            when try_cast(nullif({{ ejson_str('_document_ejson', '$.old_value') }}, 'None') as double) is null then 'Chấm lần đầu'
            when try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double)
               > try_cast({{ ejson_str('_document_ejson', '$.old_value') }} as double) then 'Nâng điểm sau đó'
            when try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double)
               < try_cast({{ ejson_str('_document_ejson', '$.old_value') }} as double) then 'Hạ điểm sau đó'
            else 'Chấm giữ nguyên'
        end as facet_label,
        1 as facet_order,
        'rating_history' as secondary_group,
        count(*) as manga_count,
        count(*) as rated_count,
        0 as completed_count,
        0 as unread_count,
        avg(try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double)) as avg_personal_rating,
        cast(null as double) as sd_rating,
        avg(
            case
                when try_cast(nullif({{ ejson_str('_document_ejson', '$.old_value') }}, 'None') as double) is not null
                    then try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double)
                       - try_cast({{ ejson_str('_document_ejson', '$.old_value') }} as double)
                else null
            end
        ) as metric_value,
        cast(null as double) as secondary_value
    from {{ ref('brz_audit_logs') }}
    where {{ ejson_str('_document_ejson', '$.action') }} = 'update_rating'
      and try_cast({{ ejson_str('_document_ejson', '$.new_value') }} as double) is not null
    group by 1, 2, 3, 4, 5

    union all

    -- 7b. behavioral_dynamics: single vs multi review depth
    select
        'behavioral_dynamics' as facet_type,
        case when review_count >= 2 then 'multi_review' else 'single_review' end as facet_key,
        case when review_count >= 2 then 'Đa review (2+)' else 'Review đơn (1)' end as facet_label,
        2 as facet_order,
        'review_depth' as secondary_group,
        count(*) as manga_count,
        count(*) filter (where personal_rating is not null) as rated_count,
        count(*) filter (where read_status = 'completed') as completed_count,
        0 as unread_count,
        avg(personal_rating) filter (where personal_rating is not null) as avg_personal_rating,
        stddev_samp(personal_rating) filter (where personal_rating is not null) as sd_rating,
        avg(review_total_words) as metric_value,
        avg(review_count) as secondary_value
    from base
    where review_count >= 1
    group by 1, 2, 3, 4, 5
)
select
    cast('{{ var("as_of_date") }}' as date) as as_of_date,
    '{{ var("release_id") }}' as release_id,
    '{{ var("metric_definition_version") }}' as metric_definition_version,
    fr.facet_type || ':' || fr.facet_key as mart_row_key,
    fr.facet_type,
    fr.facet_key,
    fr.facet_label,
    fr.facet_order,
    fr.secondary_group,
    fr.manga_count,
    fr.rated_count,
    fr.completed_count,
    fr.unread_count,
    case
        when gb.total_library_count > 0 and fr.facet_type <> 'behavioral_dynamics'
            then fr.manga_count::double / gb.total_library_count::double
        else null
    end as library_share,
    case
        when fr.manga_count > 0 and fr.facet_type <> 'behavioral_dynamics'
            then fr.completed_count::double / fr.manga_count::double
        else null
    end as completed_share,
    case
        when fr.facet_type <> 'behavioral_dynamics'
            then {{ wilson_lower('fr.completed_count', 'fr.manga_count') }}
        else null
    end as completion_ci95_lower,
    case
        when fr.facet_type <> 'behavioral_dynamics'
            then {{ wilson_upper('fr.completed_count', 'fr.manga_count') }}
        else null
    end as completion_ci95_upper,
    fr.avg_personal_rating,
    case
        when fr.avg_personal_rating is not null and gb.global_mean is not null
            then fr.avg_personal_rating - gb.global_mean
        else null
    end as raw_lift_vs_baseline,
    case
        when fr.rated_count > 0 and fr.avg_personal_rating is not null and gb.global_mean is not null
            then (fr.rated_count::double * fr.avg_personal_rating + 10.0 * gb.global_mean) / (fr.rated_count::double + 10.0)
        else null
    end as shrunk_mean_rating,
    case
        when fr.rated_count > 0 and fr.avg_personal_rating is not null and gb.global_mean is not null
            then ((fr.rated_count::double * fr.avg_personal_rating + 10.0 * gb.global_mean) / (fr.rated_count::double + 10.0)) - gb.global_mean
        else null
    end as shrunk_lift_vs_baseline,
    case
        when fr.sd_rating is not null and fr.rated_count >= 2
            then fr.avg_personal_rating - 1.96 * (fr.sd_rating / sqrt(fr.rated_count::double))
        else null
    end as ci95_lower,
    case
        when fr.sd_rating is not null and fr.rated_count >= 2
            then fr.avg_personal_rating + 1.96 * (fr.sd_rating / sqrt(fr.rated_count::double))
        else null
    end as ci95_upper,
    fr.metric_value,
    fr.secondary_value,
    {{ reliability_from_n('fr.rated_count', 3, 10, 25) }} as reliability_status,
    'Aggregated metadata & format facet; no raw URLs, titles, or prose exported.' as interpretation_caveat
from facet_rows fr
cross join global_baseline gb
