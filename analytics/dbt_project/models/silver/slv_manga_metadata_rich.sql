with latest_raw as (
    select
        _source_id as manga_id,
        _snapshot_date as snapshot_date,
        _document_ejson
    from {{ ref('brz_mangas') }}
    qualify row_number() over (
        partition by _source_id, _snapshot_date
        order by _ingested_at desc
    ) = 1
),
links_agg as (
    select
        manga_id,
        count(*) as link_count,
        count(distinct link_domain) filter (where link_domain is not null) as distinct_link_domain_count,
        bool_or(link_title = 'MangaDex') as has_mangadex_link,
        bool_or(link_title = 'MyAnimeList') as has_mal_link,
        bool_or(link_title = 'AniList') as has_anilist_link,
        bool_or(link_title = 'MangaUpdates') as has_mangaupdates_link,
        bool_or(link_title = 'Kitsu') as has_kitsu_link,
        bool_or(link_title = 'Official English') as has_official_english,
        bool_or(link_title = 'Official Raw') as has_official_raw,
        bool_or(link_title in ('BookWalker', 'Amazon', 'eBookJapan', 'CDJapan')) as has_commercial_jp,
        bool_or(link_title = 'NovelUpdates') as has_novel_updates
    from {{ ref('slv_manga_links') }}
    group by manga_id
),
format_agg as (
    select
        tb.manga_id,
        bool_or(lower(t.tag_label) = 'oneshot') as is_oneshot,
        bool_or(lower(t.tag_label) = 'award winning') as is_award_winning,
        bool_or(lower(t.tag_label) = 'adaptation') as is_adaptation,
        bool_or(lower(t.tag_label) = 'anthology') as is_anthology,
        bool_or(lower(t.tag_label) in ('full color', 'official colored', 'fan colored')) as is_full_color,
        bool_or(lower(t.tag_label) = 'web comic') as is_web_comic,
        bool_or(lower(t.tag_label) = 'long strip') as is_long_strip
    from {{ ref('slv_manga_tag_bridge') }} tb
    inner join {{ ref('slv_tag_current') }} t
        on tb.tag_id = t.tag_id
    where t.tag_group = 'format'
    group by tb.manga_id
),
reviews_agg as (
    select
        r.manga_id,
        count(*) as review_count,
        bool_or(r.is_finalized) as has_finalized_review,
        bool_or(not r.is_finalized) as has_draft_review,
        coalesce(sum(rt.word_count), 0) as review_total_words
    from {{ ref('slv_review_current') }} r
    left join {{ ref('slv_review_text_private') }} rt
        on r.review_id = rt.review_id
    group by r.manga_id
),
base as (
    select
        m.manga_id,
        m.snapshot_date,
        m.publication_status,
        m.declared_chapters,
        coalesce(la.link_count, 0) as link_count,
        coalesce(la.distinct_link_domain_count, 0) as distinct_link_domain_count,
        coalesce(la.has_mangadex_link, false) as has_mangadex_link,
        coalesce(la.has_mal_link, false) as has_mal_link,
        coalesce(la.has_anilist_link, false) as has_anilist_link,
        coalesce(la.has_mangaupdates_link, false) as has_mangaupdates_link,
        coalesce(la.has_kitsu_link, false) as has_kitsu_link,
        coalesce(la.has_official_english, false) as has_official_english,
        coalesce(la.has_official_raw, false) as has_official_raw,
        coalesce(la.has_commercial_jp, false) as has_commercial_jp,
        coalesce(la.has_novel_updates, false) as has_novel_updates,
        case
            when json_type(json_extract(lr._document_ejson, '$.alt_titles')) = 'ARRAY'
                then json_array_length(json_extract(lr._document_ejson, '$.alt_titles'))
            else 0
        end as alt_title_count,
        length(coalesce({{ ejson_str('lr._document_ejson', '$.description') }}, '')) as description_char_count,
        coalesce(fa.is_oneshot, false) as is_oneshot,
        coalesce(fa.is_award_winning, false) as is_award_winning,
        coalesce(fa.is_adaptation, false) as is_adaptation,
        coalesce(fa.is_anthology, false) as is_anthology,
        coalesce(fa.is_full_color, false) as is_full_color,
        coalesce(fa.is_web_comic, false) as is_web_comic,
        coalesce(fa.is_long_strip, false) as is_long_strip,
        cast(coalesce(cov.physical_release_count, 0) as bigint) as downloaded_chapters,
        cast(coalesce(cov.total_downloaded_page_count, 0) as bigint) as downloaded_pages,
        cast(coalesce(ra.review_count, 0) as bigint) as review_count,
        coalesce(ra.has_finalized_review, false) as has_finalized_review,
        coalesce(ra.has_draft_review, false) as has_draft_review,
        cast(coalesce(ra.review_total_words, 0) as bigint) as review_total_words
    from {{ ref('slv_manga_current') }} m
    left join latest_raw lr
        on m.manga_id = lr.manga_id
       and m.snapshot_date = lr.snapshot_date
    left join links_agg la
        on m.manga_id = la.manga_id
    left join format_agg fa
        on m.manga_id = fa.manga_id
    left join {{ ref('slv_manga_chapter_coverage') }} cov
        on m.manga_id = cov.manga_id
    left join reviews_agg ra
        on m.manga_id = ra.manga_id
)
select
    manga_id,
    snapshot_date,
    link_count,
    distinct_link_domain_count,
    has_mangadex_link,
    has_mal_link,
    has_anilist_link,
    has_mangaupdates_link,
    has_kitsu_link,
    has_official_english,
    has_official_raw,
    has_commercial_jp,
    has_novel_updates,
    case
        when link_count <= 3 then '01_0_to_3'
        when link_count <= 6 then '02_4_to_6'
        when link_count <= 9 then '03_7_to_9'
        else '04_10_plus'
    end as prominence_links_bucket,
    alt_title_count,
    case
        when alt_title_count <= 1 then '01_0_to_1'
        when alt_title_count <= 3 then '02_2_to_3'
        when alt_title_count <= 6 then '03_4_to_6'
        else '04_7_plus'
    end as prominence_alts_bucket,
    description_char_count,
    is_oneshot,
    is_award_winning,
    is_adaptation,
    is_anthology,
    is_full_color,
    is_web_comic,
    is_long_strip,
    case
        when is_oneshot then '00_oneshot'
        when publication_status = 'completed' and declared_chapters is not null and declared_chapters <= 15 then '01_1_to_15'
        when publication_status = 'completed' and declared_chapters is not null and declared_chapters <= 50 then '02_16_to_50'
        when publication_status = 'completed' and declared_chapters is not null and declared_chapters <= 150 then '03_51_to_150'
        when publication_status = 'completed' and declared_chapters is not null and declared_chapters > 150 then '04_151_plus'
        else 'missing_or_ongoing'
    end as length_tier_non_oneshot,
    downloaded_chapters,
    downloaded_pages,
    review_count,
    has_finalized_review,
    has_draft_review,
    review_total_words
from base
