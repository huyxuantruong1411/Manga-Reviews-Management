"""Phase 6 TDD tests: Gold v1.1 insight marts, Exact LOO anti-leakage, BH FDR, and privacy guards."""

from __future__ import annotations

import itertools
from datetime import UTC, date, datetime
from pathlib import Path

import pyarrow as pa
import pytest
from analytics.scripts.export_arrow import _normalize_arrow_table
from analytics.scripts.extract_bronze import extract_collection_to_parquet
from analytics.scripts.run_pipeline import run_pipeline
from analytics.tests.test_phase1_bronze import ReadOnlyGuardCollection
from bson import ObjectId
from pyarrow import ipc


def _read_arrow_rows(path: Path) -> list[dict]:
    with pa.memory_map(str(path), "rb") as src, ipc.open_stream(src) as reader:
        tbl = reader.read_all()
    return tbl.to_pylist()


def _seed_rich_synthetic_bronze(home: Path, snap_date: date) -> dict[str, str]:
    """Seed synthetic library large enough to exercise LOO, BH FDR, synergy, and all insight families."""
    bronze_root = home / "lake" / "bronze"
    now = datetime(2026, 11, 20, 10, 0, 0, tzinfo=UTC)
    older = datetime(2025, 11, 1, 10, 0, 0, tzinfo=UTC)
    stale_dt = datetime(2026, 1, 1, 10, 0, 0, tzinfo=UTC)

    t_pos = ObjectId()
    t_neg = ObjectId()
    t_mid = ObjectId()
    t_rare = ObjectId()
    t_gem = ObjectId()
    t_syn = ObjectId()
    t_oneshot = ObjectId()
    t_award = ObjectId()

    c_fav = "11111111-1111-1111-1111-111111111111"
    c_mid = "22222222-2222-2222-2222-222222222222"

    rich_links = [
        {"title": "MangaDex", "url": "https://mangadex.org/title/abc"},
        {"title": "MyAnimeList", "url": "https://myanimelist.net/manga/1"},
        {"title": "AniList", "url": "https://anilist.co/manga/1"},
        {"title": "Official English", "url": "https://www.viz.com/manga/1"},
        {"title": "BookWalker", "url": "https://bookwalker.jp/series/1"},
        {"title": "Amazon", "url": "https://www.amazon.co.jp/dp/1"},
        {"title": "eBookJapan", "url": "https://ebookjapan.yahoo.co.jp/books/1"},
    ]
    minimal_links = [
        {"title": "MangaDex", "url": "https://mangadex.org/title/min"},
    ]

    mangas: list[dict] = []
    # 12 high-rated mangas with t_pos + c_fav (some with t_syn and t_award)
    for i in range(12):
        mid = ObjectId()
        tag_list = [str(t_pos)]
        if i < 6:
            tag_list.append(str(t_syn))
        if i < 5:
            tag_list.append(str(t_award))
        mangas.append(
            {
                "_id": mid,
                "mangadex_id": f"md-pos-{i}",
                "title": f"Pos Manga {i}",
                "alt_titles": [f"ja|Pos{j}" for j in range(7)],
                "description": "A rich long description for testing prominence metadata signal." * 4,
                "links": rich_links,
                "read_status": "completed",
                "status": "completed",
                "content_rating": "safe",
                "publication_demographic": "seinen",
                "original_language": "ja",
                "year": "2020",
                "published_start_date": "2020-01-01",
                "personal_rating": 9.0 if i % 2 == 0 else 9.5,
                "chapters": 60 + i,
                "volumes": 6,
                "tag_ids": tag_list,
                "creators": [{"creator_id": c_fav, "name": "Fav Author", "role": "author", "slug": "fav-author"}],
                "tracker_metadata": {
                    "mal": {"score": 7.5, "scored_by": 1000},
                    "anilist": {"mean_score": 75},
                    "fetched_at": now.isoformat(),
                },
                "added_at": older,
                "updated_at": now,
                "completed_at": now,
            }
        )

    # 12 low-rated mangas with t_neg + c_mid (some with t_syn and t_oneshot)
    for i in range(12):
        mid = ObjectId()
        tag_list = [str(t_neg)]
        if i < 6:
            tag_list.append(str(t_syn))
        if i < 4:
            tag_list.append(str(t_oneshot))
        mangas.append(
            {
                "_id": mid,
                "mangadex_id": f"md-neg-{i}",
                "title": f"Neg Manga {i}",
                "alt_titles": ["ja|Neg0"],
                "description": "Short.",
                "links": minimal_links,
                "read_status": "dropped" if i < 6 else "completed",
                "status": "completed",
                "content_rating": "safe",
                "publication_demographic": "shounen",
                "original_language": "ja",
                "year": "2018",
                "published_start_date": "2018-01-01",
                "personal_rating": 4.0 if i % 2 == 0 else 4.5,
                "chapters": 1 if i < 4 else 180 + i,
                "volumes": 1 if i < 4 else 20,
                "tag_ids": tag_list,
                "creators": [{"creator_id": c_mid, "name": "Mid Author", "role": "author", "slug": "mid-author"}],
                "tracker_metadata": {
                    "mal": {"score": 7.8, "scored_by": 800},
                    "fetched_at": stale_dt.isoformat(),
                },
                "added_at": older,
                "updated_at": now,
                "completed_at": now if i >= 6 else None,
            }
        )

    # 6 mid-rated mangas with t_mid
    for i in range(6):
        mangas.append(
            {
                "_id": ObjectId(),
                "mangadex_id": f"md-mid-{i}",
                "title": f"Mid Manga {i}",
                "alt_titles": ["ja|M1", "en|M2"],
                "description": "Mid description text.",
                "links": minimal_links + [{"title": "AniList", "url": "https://anilist.co/manga/2"}],
                "read_status": "completed",
                "status": "completed",
                "content_rating": "safe",
                "publication_demographic": "seinen",
                "original_language": "ko",
                "year": "2021",
                "personal_rating": 7.0,
                "chapters": 40,
                "volumes": 5,
                "tag_ids": [str(t_mid)],
                "creators": [],
                "added_at": older,
                "updated_at": now,
                "completed_at": now,
            }
        )

    # 1 extreme rated manga (10.0) alone on t_rare — MUST NOT leak into its own LOO tag_component!
    m_extreme_id = ObjectId()
    mangas.append(
        {
            "_id": m_extreme_id,
            "mangadex_id": "md-extreme",
            "title": "Extreme Outlier",
            "alt_titles": [],
            "description": "",
            "links": [],
            "read_status": "completed",
            "status": "completed",
            "content_rating": "safe",
            "publication_demographic": "josei",
            "original_language": "ja",
            "year": "2022",
            "personal_rating": 10.0,
            "chapters": 10,
            "volumes": 1,
            "tag_ids": [str(t_rare)],
            "creators": [],
            "added_at": older,
            "updated_at": now,
            "completed_at": now,
        }
    )

    # 4 backlog mangas on t_pos (completed pub, missing chapters -> REAL metadata gap)
    for i in range(4):
        mangas.append(
            {
                "_id": ObjectId(),
                "mangadex_id": f"md-backlog-{i}",
                "title": f"Backlog Pos {i}",
                "links": rich_links[:3],
                "read_status": "unread",
                "status": "completed",
                "content_rating": "safe",
                "publication_demographic": "seinen",
                "original_language": "ja",
                "year": None,
                "personal_rating": None,
                "chapters": None,
                "volumes": None,
                "tag_ids": [str(t_pos), str(t_award)] if i == 0 else [str(t_pos)],
                "creators": [{"creator_id": c_fav, "name": "Fav Author", "role": "author", "slug": "fav-author"}],
                "added_at": older,
                "updated_at": now,
            }
        )

    # 1 ongoing unread manga with NULL chapters & NULL published_start_date -> NOT a real metadata gap!
    m_ongoing_clean_id = ObjectId()
    mangas.append(
        {
            "_id": m_ongoing_clean_id,
            "mangadex_id": "md-ongoing-clean",
            "title": "Ongoing Clean Manga",
            "links": minimal_links,
            "read_status": "unread",
            "status": "ongoing",
            "content_rating": "safe",
            "publication_demographic": "shounen",
            "original_language": "ja",
            "year": "2024",
            "published_start_date": None,
            "personal_rating": None,
            "chapters": None,
            "volumes": None,
            "tag_ids": [str(t_pos)],
            "creators": [{"creator_id": c_fav, "name": "Fav Author", "role": "author", "slug": "fav-author"}],
            "added_at": older,
            "updated_at": now,
        }
    )

    # Status anomaly entries: on_hold + completed pub, completed read + ongoing pub, manual no mangadex_id
    m_on_hold_completed_id = ObjectId()
    mangas.append(
        {
            "_id": m_on_hold_completed_id,
            "mangadex_id": "md-on-hold-end",
            "title": "On Hold But Finished",
            "read_status": "on_hold",
            "status": "completed",
            "content_rating": "safe",
            "original_language": "ja",
            "year": "2019",
            "chapters": 30,
            "tag_ids": [str(t_mid)],
            "creators": [],
            "added_at": older,
            "updated_at": now,
        }
    )
    m_done_ongoing_id = ObjectId()
    mangas.append(
        {
            "_id": m_done_ongoing_id,
            "mangadex_id": None,
            "title": "Manual Done Ongoing",
            "read_status": "completed",
            "status": "ongoing",
            "content_rating": "safe",
            "original_language": "ja",
            "year": "N/A",
            "chapters": None,
            "tag_ids": [str(t_mid)],
            "creators": [],
            "added_at": older,
            "updated_at": now,
            "completed_at": now,
        }
    )

    # 12 completed unrated (first 2 are oneshots; first non-oneshot has a review -> is_reviewed_unrated)
    m_reviewed_unrated_id = None
    for i in range(12):
        mid = ObjectId()
        if i == 2:
            m_reviewed_unrated_id = mid
        mangas.append(
            {
                "_id": mid,
                "mangadex_id": f"md-unrated-{i}",
                "title": f"Unrated Done {i}",
                "read_status": "completed",
                "status": "completed",
                "content_rating": "safe",
                "publication_demographic": "shounen",
                "original_language": "ja",
                "year": "2023",
                "personal_rating": None,
                "chapters": 1 if i < 2 else 25,
                "volumes": 1 if i < 2 else 3,
                "tag_ids": [str(t_oneshot)] if i < 2 else ([str(t_gem)] if i < 4 else [str(t_mid)]),
                "creators": [],
                "added_at": older,
                "updated_at": now,
                "completed_at": now,
            }
        )

    ch1_id = ObjectId()
    slot1_id = ObjectId()
    m_first = mangas[0]["_id"]

    reviews_docs = [
        {
            "_id": ObjectId(),
            "manga_id": str(mangas[i]["_id"]),
            "title": f"Rev {i}",
            "is_deleted": False,
            "created_at": now,
            "updated_at": now,
            "finalized_at": now if i < 2 else None,
            "content_json": {
                "type": "doc",
                "content": [
                    {"type": "paragraph", "content": [{"type": "text", "text": "Amazing art and plot pacing."}]}
                ],
            },
        }
        for i in range(6)
    ]
    # Second review on mangas[0] to exercise multi-review facet
    reviews_docs.append(
        {
            "_id": ObjectId(),
            "manga_id": str(m_first),
            "title": "Rev 0 Second",
            "is_deleted": False,
            "created_at": now,
            "updated_at": now,
            "finalized_at": now,
            "content_json": {
                "type": "doc",
                "content": [
                    {
                        "type": "paragraph",
                        "content": [{"type": "text", "text": "Re-read notes on theme and characters."}],
                    }
                ],
            },
        }
    )
    # Review on unrated completed manga
    reviews_docs.append(
        {
            "_id": ObjectId(),
            "manga_id": str(m_reviewed_unrated_id),
            "title": "Rev Unrated",
            "is_deleted": False,
            "created_at": now,
            "updated_at": now,
            "finalized_at": None,
            "content_json": {
                "type": "doc",
                "content": [
                    {"type": "paragraph", "content": [{"type": "text", "text": "Forgot to rate this series."}]}
                ],
            },
        }
    )

    synthetic_docs = {
        "mangas": mangas,
        "reviews": reviews_docs,
        "tags": [
            {
                "_id": t_pos,
                "name": {"en": "Masterpiece"},
                "group": "genre",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_neg,
                "name": {"en": "Boring"},
                "group": "genre",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_mid,
                "name": {"en": "Slice"},
                "group": "genre",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_rare,
                "name": {"en": "RareTag"},
                "group": "theme",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_gem,
                "name": {"en": "HiddenGem"},
                "group": "theme",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_syn,
                "name": {"en": "SynergyTag"},
                "group": "theme",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_oneshot,
                "name": {"en": "Oneshot"},
                "group": "format",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": t_award,
                "name": {"en": "Award Winning"},
                "group": "format",
                "source": "mangadex",
                "created_at": older,
                "updated_at": now,
            },
        ],
        "creators": [
            {
                "_id": ObjectId(),
                "creator_id": c_fav,
                "name": "Fav Author",
                "slug": "fav-author",
                "mangadex_id": c_fav,
                "created_at": older,
                "updated_at": now,
            },
            {
                "_id": ObjectId(),
                "creator_id": c_mid,
                "name": "Mid Author",
                "slug": "mid-author",
                "mangadex_id": c_mid,
                "created_at": older,
                "updated_at": now,
            },
        ],
        "chapters": [
            {
                "_id": ch1_id,
                "manga_id": str(m_first),
                "logical_chapter_id": str(slot1_id),
                "chapter_number": "1",
                "chapter_numeric": 1.0,
                "language": "en",
                "source": "mangadex",
                "state": "ready",
                "page_count": 1,
                "pages_revision": 1,
                "pages": [
                    {
                        "page_uid": "p1",
                        "page_number": 1,
                        "md5_hash": "h1",
                        "file_size": 100,
                        "width": 800,
                        "height": 1200,
                    }
                ],
                "created_at": now,
                "updated_at": now,
            }
        ],
        "chapter_slots": [
            {
                "_id": slot1_id,
                "manga_id": str(m_first),
                "language": "en",
                "unit_kind": "chapter",
                "numbering_scope_id": "scope_default",
                "chapter_key": "1",
                "chapter_display": "1",
                "preferred_chapter_id": str(ch1_id),
                "mapping_state": "verified",
                "is_excluded": False,
                "created_at": now,
                "updated_at": now,
            }
        ],
        "external_reviews": [],
        "manga_panels": [],
        "panel_scan_pages": [],
        "audit_logs": [
            {
                "_id": ObjectId(),
                "entity_type": "manga",
                "entity_id": str(m_first),
                "action": "update_rating",
                "field": "personal_rating",
                "old_value": "8.5",
                "new_value": "9.0",
                "actor": "user",
                "timestamp": now,
            },
            {
                "_id": ObjectId(),
                "entity_type": "manga",
                "entity_id": str(mangas[12]["_id"]),
                "action": "update_rating",
                "field": "personal_rating",
                "old_value": "5.0",
                "new_value": "4.0",
                "actor": "user",
                "timestamp": now,
            },
        ],
        "reading_progress": [],
        "creator_tierlists": [],
    }

    for entity_name, docs in synthetic_docs.items():
        extract_collection_to_parquet(
            ReadOnlyGuardCollection(docs),
            entity_name=entity_name,
            database_alias="primary",
            collection_name=entity_name,
            entity_cfg={"primary_key": "_id"},
            bronze_root=bronze_root,
            snapshot_date=snap_date,
            batch_id="syn-p6",
            batch_size=100,
        )

    return {
        "m_extreme_id": str(m_extreme_id),
        "m_ongoing_clean_id": str(m_ongoing_clean_id),
        "m_on_hold_completed_id": str(m_on_hold_completed_id),
        "m_done_ongoing_id": str(m_done_ongoing_id),
        "m_reviewed_unrated_id": str(m_reviewed_unrated_id),
        "t_pos": str(t_pos),
        "c_fav": c_fav,
    }


@pytest.mark.parametrize(
    "col_name",
    ["description", "cover_url", "image_url", "review_title", "alt_titles", "url", "links"],
)
def test_banned_sensitive_columns_reject_new_fields(col_name: str) -> None:
    bad_tbl = pa.table({col_name: ["sensitive value"], "x": [1]})
    with pytest.raises(ValueError, match="Privacy violation"):
        _normalize_arrow_table(bad_tbl, "gld_manga_insight_profile")


def test_v20_gold_marts_loo_fdr_backtest_ecosystem_and_insight_feed(tmp_path: Path) -> None:
    home = tmp_path / "analytics_home"
    ids = _seed_rich_synthetic_bronze(home, date(2026, 11, 28))

    res1 = run_pipeline(
        analytics_home=home,
        skip_extract=True,
        existing_snapshot="2026-11-28",
        release_id_override="rel-p6-1",
    )
    assert res1["status"] == "success"
    assert res1["datasets_published"] == 13

    arrow_dir = home / "releases" / "rel-p6-1" / "arrow"

    # 1. Exact LOO anti-leakage check on extreme manga alone on t_rare
    profiles = _read_arrow_rows(arrow_dir / "gld_manga_insight_profile.arrow")
    extreme = next(r for r in profiles if r["manga_id"] == ids["m_extreme_id"])
    assert extreme["genre_theme_component"] is None
    assert extreme["genre_theme_component_n"] == 0
    assert extreme["tag_component"] is None
    assert extreme["tag_component_n"] == 0
    assert extreme["model_version_tag"] == "v2_5comp"

    # Rich metadata & real action flags on v2 profile
    ongoing_clean = next(r for r in profiles if r["manga_id"] == ids["m_ongoing_clean_id"])
    assert ongoing_clean["is_real_metadata_gap"] is False
    assert ongoing_clean["needs_metadata_fix"] is False

    on_hold_end = next(r for r in profiles if r["manga_id"] == ids["m_on_hold_completed_id"])
    assert on_hold_end["is_on_hold_pub_completed"] is True

    done_ongoing = next(r for r in profiles if r["manga_id"] == ids["m_done_ongoing_id"])
    assert done_ongoing["is_read_completed_pub_ongoing"] is True
    assert done_ongoing["is_real_metadata_gap"] is True
    assert done_ongoing["has_mangadex_id"] is False
    assert "manual_no_mangadex_id" in (done_ongoing["real_metadata_gap_reasons_csv"] or "")
    assert "invalid_or_missing_year" in (done_ongoing["real_metadata_gap_reasons_csv"] or "")

    rev_unrated = next(r for r in profiles if r["manga_id"] == ids["m_reviewed_unrated_id"])
    assert rev_unrated["is_reviewed_unrated"] is True
    assert rev_unrated["is_completed_unrated"] is True

    # Completed backlog entries have predictions & real metadata gap (missing chapters + year)
    backlog_completed = [r for r in profiles if r["read_status"] == "unread" and r["publication_status"] == "completed"]
    assert len(backlog_completed) == 4
    assert all(r["is_next_read_candidate"] for r in backlog_completed)
    assert all(r["is_real_metadata_gap"] for r in backlog_completed)
    assert all(r["needs_metadata_fix"] for r in backlog_completed)
    assert any(r["is_completed_oneshot_unrated"] for r in profiles)
    assert any(r["is_completed_series_unrated"] for r in profiles)

    # 2. Ecosystem & format profile (13th Gold mart) — zero raw URLs
    eco_rows = _read_arrow_rows(arrow_dir / "gld_ecosystem_and_format_profile.arrow")
    assert len(eco_rows) > 0
    eco_facets = {r["facet_type"] for r in eco_rows}
    assert eco_facets == {
        "length_oneshot_separated",
        "platform_link",
        "prominence_links_bucket",
        "prominence_alts_bucket",
        "format_tag",
        "taste_archetype",
        "behavioral_dynamics",
    }
    eco_col_names = set(eco_rows[0].keys())
    assert "url" not in eco_col_names and "links" not in eco_col_names
    for row in eco_rows:
        for val in row.values():
            if isinstance(val, str):
                assert "http://" not in val and "https://" not in val

    # 3. BH FDR invariants on gld_taste_calibration
    taste_rows = _read_arrow_rows(arrow_dir / "gld_taste_calibration.arrow")
    assert all("dimension_entity_id" in r and "library_share" in r and "fdr_q_value" in r for r in taste_rows)
    tag_rows = sorted(
        [
            r
            for r in taste_rows
            if r["cohort_scope"] == "all_library" and r["dimension_type"] == "tag" and r["p_value"] is not None
        ],
        key=lambda r: (r["p_value"], r["mart_row_key"]),
    )
    assert len(tag_rows) >= 2
    for row in tag_rows:
        assert 0.0 <= row["fdr_q_value"] <= 1.0
        assert row["fdr_q_value"] >= row["p_value"] - 1e-9
    for prev, curr in itertools.pairwise(tag_rows):
        assert curr["fdr_q_value"] >= prev["fdr_q_value"] - 1e-9

    # 4. Creator slug present on gld_creator_consistency
    creator_rows = _read_arrow_rows(arrow_dir / "gld_creator_consistency.arrow")
    fav_creator = next(r for r in creator_rows if r["creator_id"] == ids["c_fav"])
    assert fav_creator["creator_slug"] == "fav-author"
    assert fav_creator["backlog_work_count"] == 5

    # 5. Fit backtest always emits 7 model variants in v2
    backtest_rows = _read_arrow_rows(arrow_dir / "gld_fit_backtest.arrow")
    variants = {r["model_variant"] for r in backtest_rows}
    assert variants == {
        "full_model",
        "genre_theme_only",
        "format_only",
        "length_only",
        "prominence_only",
        "creator_only",
        "baseline_mean",
    }
    assert len(backtest_rows) == 7

    # 6. Insight feed invariants + deterministic insight_id across releases
    feed_rows_1 = _read_arrow_rows(arrow_dir / "gld_insight_feed.arrow")
    assert len(feed_rows_1) > 0
    for row in feed_rows_1:
        if row["reliability_status"] == "insufficient_data":
            assert row["insight_type"] == "OCR_COVERAGE_LOW"
        assert 0.0 <= row["priority_score"] <= 100.0
        if row["insight_family"] in ("data_quality", "ocr"):
            assert row["priority_score"] <= 70.0001

    res2 = run_pipeline(
        analytics_home=home,
        skip_extract=True,
        existing_snapshot="2026-11-28",
        release_id_override="rel-p6-2",
    )
    assert res2["status"] == "success"
    feed_rows_2 = _read_arrow_rows(home / "releases" / "rel-p6-2" / "arrow" / "gld_insight_feed.arrow")
    assert {r["insight_id"] for r in feed_rows_1} == {r["insight_id"] for r in feed_rows_2}
