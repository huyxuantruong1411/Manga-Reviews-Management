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
unnested as (
    select
        m.manga_id,
        m.snapshot_date,
        unnest(cast(json_extract(lr._document_ejson, '$.links') as json[])) as link_obj
    from {{ ref('slv_manga_current') }} m
    inner join latest_raw lr
        on m.manga_id = lr.manga_id
       and m.snapshot_date = lr.snapshot_date
    where json_type(json_extract(lr._document_ejson, '$.links')) = 'ARRAY'
),
extracted as (
    select
        manga_id,
        snapshot_date,
        nullif(trim(json_extract_string(link_obj, '$.title')), '') as link_title,
        nullif(
            regexp_extract(
                lower(coalesce(json_extract_string(link_obj, '$.url'), '')),
                '^https?://(?:www\.)?([^/:?]+)',
                1
            ),
            ''
        ) as link_domain
    from unnested
)
select
    manga_id,
    link_title,
    min(link_domain) as link_domain,
    count(*) as raw_link_occurrences,
    max(snapshot_date) as snapshot_date
from extracted
where link_title is not null
group by manga_id, link_title
