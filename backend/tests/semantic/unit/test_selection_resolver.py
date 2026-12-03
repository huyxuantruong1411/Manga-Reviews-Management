"""Unit, property & performance tests for Selection DSL, Resolver, ContextPolicy & Eligibility Invariant (SF-110)."""

from __future__ import annotations

import time
import unittest
from datetime import datetime, timezone

from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


async def _seed_selection_db(
    *, n_manga: int = 3, chapters: int = 5, pages: int = 20
) -> tuple[InMemoryAsyncDB, InMemoryMinioService]:
    """Build a synthetic multi-manga Mongo+Curation+Head dataset cheaply (without image byte rendering)."""
    db = InMemoryAsyncDB()
    minio = InMemoryMinioService()
    mangas = []
    chap_docs = []
    cur_docs = []
    head_docs = []

    for m_i in range(1, n_manga + 1):
        mid = f"m-{m_i}"
        mangas.append({"_id": mid, "title": f"Manga {m_i}", "original_language": "ja"})
        for c_i in range(1, chapters + 1):
            # Include chapter_numeric 2 and 10 to verify natural ordering
            cnum_val = float(c_i if c_i != 5 else 10)
            cid = f"c-{m_i}-{c_i}"
            lang = "en" if c_i % 2 == 1 else "vi"
            grp = "GroupA" if c_i <= 3 else "GroupB"
            pages_list = []
            for p_i in range(1, pages + 1):
                uid = f"u-{m_i}-{c_i}-{p_i:03d}"
                obj_key = f"pages/{mid}/{cid}/{p_i:03d}.png"
                pages_list.append(
                    {
                        "page_uid": uid,
                        "page_number": p_i,
                        "filename": f"{p_i:03d}.png",
                        "object_key": obj_key,
                        "width": 1120,
                        "height": 1600,
                    }
                )

                status = "ELIGIBLE"
                eff_status = "ELIGIBLE"
                eff_eligible = True
                is_stale = False
                override = None
                char_count = 30
                panel_cnt = 5

                if p_i == 1 and c_i == 1:
                    status = eff_status = "EXCLUDED_NON_NARRATIVE_COVER"
                    eff_eligible = False
                    panel_cnt = 1
                elif p_i == pages:
                    status = eff_status = "EXCLUDED_JUNK_CREDIT"
                    eff_eligible = False
                    panel_cnt = 0
                elif p_i == 2 and c_i == 2:
                    status = eff_status = "REVIEW"
                    eff_eligible = False
                    char_count = 0
                elif p_i == 3 and c_i == 2:
                    status = eff_status = "PENDING"
                    eff_eligible = False
                elif p_i == 4 and c_i == 2:
                    status = "ELIGIBLE"
                    eff_status = "ELIGIBLE"
                    eff_eligible = True
                    is_stale = True
                elif p_i == 5 and c_i == 2:
                    # force_include override over credit!
                    status = "EXCLUDED_JUNK_CREDIT"
                    eff_status = "ELIGIBLE"
                    eff_eligible = True
                    override = {"mode": "force_include", "content_sha256": "a" * 64}

                if p_i != 3 or c_i != 2:  # leave u-*-2-003 without curation or PENDING
                    cur_docs.append(
                        {
                            "page_uid": uid,
                            "manga_id": mid,
                            "chapter_id": cid,
                            "page_number": p_i,
                            "object_key": obj_key,
                            "image": {"width": 1120, "height": 1600, "aspect": 0.7},
                            "dedup": {"is_dup_in_chapter": False},
                            "tier2": {
                                "layout": {"panel_count": panel_cnt, "bubble_count": 3},
                                "ocr_lexicon": {"ran": True, "char_count": char_count},
                            },
                            "status": status,
                            "effective_status": eff_status,
                            "effective_eligible": eff_eligible,
                            "eligibility_source": "override" if override else "computed",
                            "flags": ["LOW_RES"] if p_i == 6 else [],
                            "reasons": [{"code": "R_TEST", "source": "test", "detail": eff_status}],
                            "override": override,
                            "is_stale": is_stale,
                            "updated_at": datetime.now(timezone.utc),
                        }
                    )

                if p_i in (7, 8) and c_i == 1:
                    head_docs.append(
                        {
                            "subject_type": "page",
                            "subject_id": uid,
                            "stage_key": "vis.tone_motion",
                            "feature_id": f"feat-{uid}",
                            "idempotency_key": f"ik-{uid}",
                            "is_stale": (p_i == 8),
                            "version": 1,
                        }
                    )

            chap_docs.append(
                {
                    "_id": cid,
                    "manga_id": mid,
                    "chapter_number": str(int(cnum_val)),
                    "chapter_numeric": cnum_val,
                    "volume": str((c_i + 1) // 2),
                    "language": lang,
                    "scanlation_group": grp,
                    "pages_revision": 1,
                    "page_count": len(pages_list),
                    "pages": pages_list,
                    "created_at": datetime.now(timezone.utc),
                }
            )

    await db.mangas.insert_many(mangas)
    await db.chapters.insert_many(chap_docs)
    await db.sf_page_curation.insert_many(cur_docs)
    await db.sf_feature_heads.insert_many(head_docs)
    return db, minio


class SelectionResolverTests(unittest.IsolatedAsyncioTestCase):
    async def test_chapter_and_page_modes_determinism_natural_sort_and_errors(self) -> None:
        from backend.services.semantic.selection.resolver import SelectionError, SelectionResolver

        db, minio = await _seed_selection_db(n_manga=2, chapters=5, pages=10)
        resolver = SelectionResolver(db=db, minio_svc=minio)

        # Random without seed -> generates seed in spec_normalized and deterministic replay with returned spec
        res1 = await resolver.preview(
            {
                "version": 1,
                "includes": [
                    {
                        "type": "manga",
                        "manga_ids": ["m-1"],
                        "chapters": {"mode": "range", "from": 1, "to": 10},
                        "pages": {"mode": "random", "n": 3},
                    }
                ],
            }
        )
        norm_spec = res1["spec_normalized"]
        seed_generated = norm_spec["includes"][0]["pages"]["seed"]
        self.assertIsInstance(seed_generated, int)
        res2 = await resolver.preview(norm_spec)
        self.assertEqual(res1["matched_page_uids"], res2["matched_page_uids"])

        # Natural chapter ordering: chapter_numeric 2.0 < 10.0
        nums_spec = {
            "version": 1,
            "includes": [
                {
                    "type": "manga",
                    "manga_ids": ["m-1"],
                    "chapters": {"mode": "all"},
                    "pages": {"mode": "first_n", "n": 2},
                }
            ],
        }
        res_all = await resolver.preview(nums_spec)
        # Check chapter order along matched_items: ch1, ch2, ch3, ch4, ch5(numeric=10)
        chap_nums = [item["chapter_numeric"] for item in res_all["matched_items"]]
        self.assertEqual(chap_nums, sorted(chap_nums))

        # Every_nth, ranges, language, group, extracted filter
        res_filtered = await resolver.preview(
            {
                "version": 1,
                "includes": [
                    {
                        "type": "manga",
                        "manga_ids": ["m-1"],
                        "chapters": {"mode": "language", "values": ["en"]},
                        "pages": {"mode": "every_nth", "n": 2, "offset": 1},
                        "filters": {"extracted": {"stage_key": "vis.tone_motion", "state": "stale"}},
                    }
                ],
            }
        )
        # Only u-1-1-008 has vis.tone_motion stale AND even page index
        self.assertEqual(res_filtered["totals"]["selectable"], 1)

        # strict=True unknown manga -> 404 UNKNOWN_MANGA_IDS; strict=False -> 200 with unknown_manga_ids[]
        with self.assertRaises(SelectionError) as ctx_err:
            await resolver.preview(
                {"version": 1, "strict": True, "includes": [{"type": "manga", "manga_ids": ["missing-id"]}]}
            )
        self.assertEqual(ctx_err.exception.status_code, 404)
        self.assertEqual(ctx_err.exception.code, "UNKNOWN_MANGA_IDS")

        res_loose = await resolver.preview(
            {"version": 1, "strict": False, "includes": [{"type": "manga", "manga_ids": ["missing-id"]}]}
        )
        self.assertEqual(res_loose["totals"]["matched"], 0)
        self.assertEqual(res_loose["unknown_manga_ids"], ["missing-id"])

        # Exceeded max_pages -> 422 SELECTION_TOO_LARGE
        with self.assertRaises(SelectionError) as ctx_large:
            await resolver.preview(
                {"version": 1, "limits": {"max_pages": 5}, "includes": [{"type": "manga", "manga_ids": ["m-1"]}]}
            )
        self.assertEqual(ctx_large.exception.status_code, 422)
        self.assertEqual(ctx_large.exception.code, "SELECTION_TOO_LARGE")

    async def test_eligibility_partition_invariant_and_job_bypass_guard(self) -> None:
        from backend.services.semantic.selection.eligibility import EligibilityError, assert_job_pages_eligible
        from backend.services.semantic.selection.resolver import SelectionResolver

        db, minio = await _seed_selection_db(n_manga=1, chapters=5, pages=10)
        resolver = SelectionResolver(db=db, minio_svc=minio)

        res = await resolver.preview(
            {
                "version": 1,
                "eligibility": {"mode": "eligible_only", "honor_overrides": True},
                "includes": [{"type": "manga", "manga_ids": ["m-1"]}],
            }
        )
        # Blocked: 1 cover + 5 end-of-chapter credits (minus 1 overridden) + ...
        self.assertGreaterEqual(res["totals"]["blocked"], 5)
        self.assertGreaterEqual(res["totals"]["review"], 1)
        # u-1-2-003 (PENDING) & u-1-2-004 (is_stale) are not_curated
        self.assertEqual(res["totals"]["not_curated"], 2)
        # force_include u-1-2-005 MUST be in selectable
        self.assertIn("u-1-2-005", res["selectable_page_uids"])
        self.assertNotIn("u-1-1-001", res["selectable_page_uids"])
        self.assertNotIn("u-1-2-002", res["selectable_page_uids"])
        self.assertNotIn("u-1-2-003", res["selectable_page_uids"])

        # In include_review mode, REVIEW enters selectable_or_approved, EXCLUDED/PENDING NEVER enter
        res_rev = await resolver.preview(
            {
                "version": 1,
                "eligibility": {"mode": "include_review", "honor_overrides": True},
                "includes": [{"type": "manga", "manga_ids": ["m-1"]}],
            }
        )
        self.assertIn("u-1-2-002", res_rev["selectable_page_uids"])
        self.assertNotIn("u-1-1-001", res_rev["selectable_page_uids"])
        self.assertNotIn("u-1-2-003", res_rev["selectable_page_uids"])

        # Bypass invariant check (`assert_job_pages_eligible`) rejects EXCLUDED / PENDING pages
        with self.assertRaises(EligibilityError):
            await assert_job_pages_eligible(db, ["u-1-1-001", "u-1-1-002"], include_review=False)
        with self.assertRaises(EligibilityError):
            await assert_job_pages_eligible(db, ["u-1-2-003"], include_review=True)
        # Allowed for overridden page
        eligible_uids = await assert_job_pages_eligible(db, ["u-1-2-005", "u-1-1-002"], include_review=False)
        self.assertEqual(eligible_uids, ["u-1-2-005", "u-1-1-002"])

    async def test_sequence_context_policy_skips_excluded_pages(self) -> None:
        from backend.services.semantic.selection.context_policy import expand_sequence_context_pages

        db, _ = await _seed_selection_db(n_manga=1, chapters=2, pages=10)
        # In ch 1: page 1 is EXCLUDED_COVER, page 10 is EXCLUDED_CREDIT, pages 2..9 are ELIGIBLE.
        # Selecting [u-1-1-005] with window W=2 should add context [u-1-1-003, u-1-1-004, u-1-1-006, u-1-1-007].
        out = await expand_sequence_context_pages(db, ["u-1-1-005"], policy="window", window=2)
        context_only = [item["page_uid"] for item in out if item["role"] == "context_only"]
        self.assertEqual(context_only, ["u-1-1-003", "u-1-1-004", "u-1-1-006", "u-1-1-007"])

        # Selecting [u-1-1-002] with W=1 backwards skips EXCLUDED page 1; forwards picks page 3
        out2 = await expand_sequence_context_pages(db, ["u-1-1-002"], policy="window", window=1)
        self.assertEqual([x["page_uid"] for x in out2 if x["role"] == "context_only"], ["u-1-1-003"])

        # Adding a non-existent page_uid reports missing count cleanly
        from backend.services.semantic.selection.resolver import SelectionResolver

        resolver = SelectionResolver(db=db, minio_svc=None)
        res_missing = await resolver.preview(
            {
                "version": 1,
                "includes": [{"type": "page_uids", "ids": ["u-1-1-002", "ghost-page-999"]}],
            },
            stages=["seq.reid"],
        )
        self.assertEqual(res_missing["totals"]["matched"], 1)
        self.assertEqual(res_missing["totals"]["missing"], 1)
        self.assertEqual(res_missing["by_reason"]["MISSING_PAGE"], 1)
        self.assertIsNotNone(res_missing["context"])
        self.assertGreaterEqual(res_missing["context"]["context_only"], 1)

    async def test_selection_http_endpoints_preview_and_grid_pages(self) -> None:
        from unittest.mock import patch

        import httpx

        from backend.main import app

        db, minio = await _seed_selection_db(n_manga=1, chapters=2, pages=8)
        with (
            patch("backend.routers.semantic.settings") as mock_settings,
            patch("backend.routers.semantic.get_db_safe", return_value=db),
            patch("backend.routers.semantic.minio_service", minio),
        ):
            mock_settings.semantic_enabled = True
            mock_settings.semantic_profile = "cpu"
            mock_settings.semantic_runtime_python_path = ""
            mock_settings.semantic_models_dir = "./semantic_models"
            mock_settings.semantic_lance_dir = "./lance_data"
            mock_settings.semantic_artifact_prefix = "semantic/"
            mock_settings.semantic_allow_noncommercial_models = False
            mock_settings.semantic_allow_cpu_slow = False
            mock_settings.semantic_vlm_backend = "off"
            mock_settings.semantic_vlm_allow_external_upload = False
            mock_settings.semantic_vlm_max_pages_per_job = 200
            mock_settings.semantic_max_pages_per_job = 5000
            mock_settings.semantic_max_pages_per_set = 50000
            mock_settings.semantic_confirm_pages = 1000
            mock_settings.semantic_gpu_concurrency = 1
            mock_settings.semantic_cpu_concurrency = 2
            mock_settings.semantic_respect_translation_gpu = True
            mock_settings.semantic_lease_seconds_cpu = 90
            mock_settings.semantic_lease_seconds_gpu = 180
            mock_settings.semantic_staged_ttl_min = 60
            mock_settings.semantic_artifact_warn_gb = 20
            mock_settings.semantic_auto_curate_on_import = False
            mock_settings.semantic_hitl_max_open = 50
            mock_settings.semantic_thresholds_file = "backend/semantic_thresholds.local.yaml"
            mock_settings.semantic_qa_policy_file = "backend/semantic_qa_policy.local.yaml"
            mock_settings.semantic_export_ttl_days = 14
            mock_settings.semantic_qa_enabled = True
            mock_settings.semantic_psi_lock_enabled = True

            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8000",
            ) as client:
                empty_res = await client.post(
                    "/api/semantic/selection/preview",
                    json={"spec": {"version": 1, "includes": [{"type": "page_uids", "ids": []}]}},
                )
                self.assertEqual(empty_res.status_code, 200)
                self.assertEqual(empty_res.json()["totals"]["matched"], 0)
                self.assertIsNotNone(empty_res.json()["hint"])

                grid_res = await client.get("/api/semantic/selection/pages", params={"manga_id": "m-1", "limit": 10})
                self.assertEqual(grid_res.status_code, 200)
                gdata = grid_res.json()
                self.assertEqual(len(gdata["items"]), 10)
                self.assertTrue(gdata["items"][0]["thumb_url"].startswith("http"))

    async def test_5000_page_preview_under_budget_1_5s(self) -> None:
        from backend.services.semantic.selection.resolver import SelectionResolver

        db, minio = await _seed_selection_db(n_manga=5, chapters=20, pages=50)  # 5 * 20 * 50 = 5,000 pages!
        resolver = SelectionResolver(db=db, minio_svc=minio)
        t0 = time.perf_counter()
        res = await resolver.preview(
            {
                "version": 1,
                "limits": {"max_pages": 5000},
                "includes": [{"type": "manga", "manga_ids": ["m-1", "m-2", "m-3", "m-4", "m-5"]}],
            },
            use_cache=False,
        )
        elapsed = time.perf_counter() - t0
        self.assertEqual(res["totals"]["matched"], 5000)
        self.assertLess(elapsed, 1.5, f"5,000-page selection preview exceeded 1.5s budget: {elapsed:.3f}s")


@given(st.permutations([0, 1, 2]))
@settings(max_examples=6, deadline=None, suppress_health_check=[HealthCheck.too_slow])
def test_property_includes_order_invariant_and_excludes_monotonic(perm: list[int]) -> None:
    import asyncio

    from backend.services.semantic.selection.resolver import SelectionResolver
    from backend.services.semantic.selection.spec import normalize_and_hash_spec

    async def _run() -> None:
        db, _ = await _seed_selection_db(n_manga=2, chapters=2, pages=5)
        resolver = SelectionResolver(db=db, minio_svc=None)
        blocks = [
            {"type": "manga", "manga_ids": ["m-1"], "chapters": {"mode": "ids", "ids": ["c-1-1"]}},
            {"type": "manga", "manga_ids": ["m-1"], "chapters": {"mode": "ids", "ids": ["c-1-2"]}},
            {"type": "page_uids", "ids": ["u-2-1-002", "u-2-1-003"]},
        ]
        ordered = [blocks[i] for i in perm]
        res_a = await resolver.preview({"version": 1, "includes": blocks}, use_cache=False)
        res_b = await resolver.preview({"version": 1, "includes": ordered}, use_cache=False)
        assert set(res_a["matched_page_uids"]) == set(res_b["matched_page_uids"])

        # Adding excludes never increases matched count
        res_excl = await resolver.preview(
            {"version": 1, "includes": ordered, "excludes": [{"type": "page_uids", "ids": ["u-2-1-002"]}]},
            use_cache=False,
        )
        assert len(res_excl["matched_page_uids"]) <= len(res_b["matched_page_uids"])

        # Normalization idempotency
        norm1, h1 = normalize_and_hash_spec(res_a["spec_normalized"])
        norm2, h2 = normalize_and_hash_spec(norm1)
        assert norm1 == norm2 and h1 == h2

    asyncio.run(_run())
