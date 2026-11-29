"""Unit & integration tests for `cur.t1_dedup` BK-tree & cross-chapter deduplication (SF-101)."""

from __future__ import annotations

import random
import unittest

import yaml

from backend.services.semantic.config import SCHEMAS_DIR
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB
from backend.tests.fixtures.semantic.synthetic_pages import make_library


def _default_thresholds() -> dict:
    return yaml.safe_load((SCHEMAS_DIR / "curation_thresholds.default.yaml").read_text(encoding="utf-8"))


class Tier1DedupTests(unittest.TestCase):
    def test_bk_tree_matches_brute_force_on_2000_random_hashes(self) -> None:
        from backend.services.semantic.curation.dedup import BKTree, hamming_int

        rng = random.Random(12345)
        items: list[tuple[str, int]] = []
        base_hashes = [rng.getrandbits(64) for _ in range(1970)]
        for idx, h in enumerate(base_hashes):
            items.append((f"id-{idx}", h))
        # Plant 30 near-duplicates within Hamming radius 1..8
        for idx in range(30):
            src_h = base_hashes[idx * 50]
            flips = rng.sample(range(64), k=(idx % 8) + 1)
            near_h = src_h
            for bit in flips:
                near_h ^= 1 << bit
            items.append((f"near-{idx}", near_h))

        tree = BKTree()
        for item_id, h in items:
            tree.insert(h, item_id)

        radius = 8
        # Verify exact match against brute-force for 100 queries including all planted near ones
        queries = items[:70] + items[-30:]
        for q_id, q_hash in queries:
            bk_hits = {item_id for item_id, dist in tree.search(q_hash, radius) if dist <= radius}
            brute_hits = {item_id for item_id, h in items if hamming_int(q_hash, h) <= radius}
            self.assertEqual(bk_hits, brute_hits, f"Mismatch for query {q_id}")

    def test_cross_chapter_credit_vs_mid_chapter_flashback_and_intra_chapter_dup(self) -> None:
        from backend.services.semantic.curation.dedup import build_manga_dedup_clusters

        cfg = _default_thresholds()
        pages = []
        # 5 chapters x 10 pages:
        # - page 10 in ch1..4 is a repeated end-of-chapter credit (same sha + near phash) -> R_REPEATED_CREDIT
        # - page 5 in ch1..4 is a mid-chapter repeated flashback (non-edge) -> NOT credit candidate
        # - in ch1, page 2 and page 3 have exact same content -> page 3 is R_DUP_IN_CHAPTER
        credit_sha = "c" * 64
        credit_phash = "f0f0f0f0f0f0f0f0"
        flash_sha = "b" * 64
        flash_phash = "0f0f0f0f0f0f0f0f"
        dup_sha = "d" * 64
        dup_phash = "1234567890abcdef"

        for ch_idx in range(1, 6):
            ch_id = f"ch-{ch_idx}"
            for p_num in range(1, 11):
                uid = f"{ch_id}-p{p_num}"
                sha = f"{ch_idx:02x}{p_num:02x}" * 16
                ph = f"{ch_idx:02x}{p_num:02x}111122223333"
                if ch_idx <= 4 and p_num == 10:
                    sha = credit_sha if ch_idx <= 2 else ("c1" * 32)
                    # Near-duplicate 2-bit shift on later chapters
                    ph = credit_phash if ch_idx <= 2 else "f0f0f0f0f0f0f0f3"
                elif ch_idx <= 4 and p_num == 5:
                    sha = flash_sha
                    ph = flash_phash
                elif ch_idx == 1 and p_num in (2, 3):
                    sha = dup_sha
                    ph = dup_phash
                pages.append(
                    {
                        "page_uid": uid,
                        "manga_id": "m1",
                        "chapter_id": ch_id,
                        "page_number": p_num,
                        "chapter_page_count": 10,
                        "sha256": sha,
                        "phash64": ph,
                    }
                )

        res = build_manga_dedup_clusters("m1", pages, thresholds=cfg)
        credit_cids = set(res["rules"]["credit_candidates"])
        dup_in_ch = set(res["rules"]["dup_in_chapter"])

        self.assertIn("ch-1-p3", dup_in_ch)
        self.assertNotIn("ch-1-p2", dup_in_ch)

        credit_clusters = [c for c in res["clusters"] if c["cluster_id"] in credit_cids]
        self.assertEqual(len(credit_clusters), 1)
        self.assertGreaterEqual(credit_clusters[0]["doc_freq"], 4)
        self.assertGreaterEqual(credit_clusters[0]["edge_position_ratio"], 0.7)
        cluster_uids = {m["page_uid"] for m in credit_clusters[0]["members"]}
        self.assertEqual(cluster_uids, {"ch-1-p10", "ch-2-p10", "ch-3-p10", "ch-4-p10"})

        # Flashback cluster exists but is NOT marked credit_candidate
        flash_clusters = [c for c in res["clusters"] if any(m["page_uid"] == "ch-1-p5" for m in c["members"])]
        self.assertEqual(len(flash_clusters), 1)
        self.assertNotIn(flash_clusters[0]["cluster_id"], credit_cids)
        self.assertEqual(flash_clusters[0]["edge_position_ratio"], 0.0)


class Tier1DedupIncrementalTests(unittest.IsolatedAsyncioTestCase):
    async def test_incremental_chapter_update_marks_affected_pages_stale_and_matches_library(self) -> None:
        from backend.services.semantic.curation.dedup import update_manga_dedup_incremental
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats

        cfg = _default_thresholds()
        lib = make_library(n_manga=1, chapters=4, pages=10, seed=42)
        db = InMemoryAsyncDB()
        await db.chapters.insert_many(lib["chapters"])

        # Seed chapters 1..3 into sf_page_curation first, then add chapter 4 incrementally
        chap4_id = lib["chapters"][3]["_id"]
        for p in lib["pages"]:
            if p["chapter_id"] == chap4_id:
                continue
            stats = compute_tier1_stats(p["bytes"], thresholds=cfg)
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": p["page_uid"],
                    "manga_id": p["manga_id"],
                    "chapter_id": p["chapter_id"],
                    "page_number": p["page_number"],
                    "content_sha256": stats["hash"]["sha256"],
                    "tier1": stats,
                    "dedup": {
                        "exact_cluster_id": None,
                        "near_cluster_id": None,
                        "cluster_size": 1,
                        "cross_chapter_doc_freq": 1,
                        "edge_position_ratio": 0.0,
                    },
                    "is_stale": False,
                }
            )

        out1 = await update_manga_dedup_incremental(db, "m-syn-1", thresholds=cfg)
        self.assertGreaterEqual(len(out1["rules"]["credit_candidates"]), 1)

        # Now add chapter 4 pages (sharing the credit page) -> affected prior pages become is_stale=True
        for p in lib["pages"]:
            if p["chapter_id"] != chap4_id:
                continue
            stats = compute_tier1_stats(p["bytes"], thresholds=cfg)
            await db.sf_page_curation.insert_one(
                {
                    "page_uid": p["page_uid"],
                    "manga_id": p["manga_id"],
                    "chapter_id": p["chapter_id"],
                    "page_number": p["page_number"],
                    "content_sha256": stats["hash"]["sha256"],
                    "tier1": stats,
                    "dedup": {
                        "exact_cluster_id": None,
                        "near_cluster_id": None,
                        "cluster_size": 1,
                        "cross_chapter_doc_freq": 1,
                        "edge_position_ratio": 0.0,
                    },
                    "is_stale": False,
                }
            )

        out2 = await update_manga_dedup_incremental(db, "m-syn-1", thresholds=cfg)
        self.assertGreaterEqual(len(out2["rules"]["credit_candidates"]), 1)
        ch1_last = await db.sf_page_curation.find_one({"page_uid": "uid-1-1-010"})
        self.assertEqual(ch1_last["dedup"]["cross_chapter_doc_freq"], 4)
        self.assertTrue(ch1_last["is_stale"])

        # Re-running with no further changes is stable
        out3 = await update_manga_dedup_incremental(db, "m-syn-1", thresholds=cfg)
        self.assertEqual(out2["rules"], out3["rules"])
