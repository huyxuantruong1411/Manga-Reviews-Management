"""Unit & performance tests for `cur.t1_stats` Tier 1a integrity & image statistics (SF-100)."""

from __future__ import annotations

import io
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import yaml
from PIL import Image

from backend.services.semantic.config import SCHEMAS_DIR
from backend.services.semantic.stages.base import ExecutionUnit, UnitResult, validate_unit_result
from backend.tests.fixtures.semantic.synthetic_pages import make_page


def _load_default_thresholds() -> dict:
    return yaml.safe_load((SCHEMAS_DIR / "curation_thresholds.default.yaml").read_text(encoding="utf-8"))


class Tier1StatsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.thresholds = _load_default_thresholds()

    def test_corrupt_and_bomb_are_safely_rejected(self) -> None:
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats

        _, corrupt_bytes, _ = make_page("corrupt_bytes")
        res_corrupt = compute_tier1_stats(corrupt_bytes, thresholds=self.thresholds)
        self.assertFalse(res_corrupt["integrity"]["ok"])
        self.assertIsNone(res_corrupt["image"])
        self.assertIsNone(res_corrupt["stats"])
        self.assertTrue(any(r["rule"] == "R_CORRUPT" and r["fired"] for r in res_corrupt["rule_hits"]))

        _, bomb_bytes, _ = make_page("bomb_dims")
        res_bomb = compute_tier1_stats(bomb_bytes, thresholds=self.thresholds)
        self.assertFalse(res_bomb["integrity"]["ok"])
        self.assertIsNone(res_bomb["image"])
        self.assertIsNone(res_bomb["stats"])
        self.assertTrue(any(r["rule"] == "R_CORRUPT" and r["fired"] for r in res_bomb["rule_hits"]))

    def test_synthetic_blank_tiny_strip_banner_spread_color_and_noise(self) -> None:
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats

        def fired(res: dict) -> set[str]:
            return {r["rule"] for r in res["rule_hits"] if r.get("fired")}

        _, white_bytes, _ = make_page("blank_white")
        r_white = compute_tier1_stats(white_bytes, thresholds=self.thresholds)
        self.assertTrue(r_white["integrity"]["ok"])
        self.assertGreaterEqual(r_white["stats"]["white_ratio"], 0.999)
        self.assertAlmostEqual(r_white["stats"]["lum_std"], 0.0, places=5)
        self.assertIn("R_BLANK", fired(r_white))

        _, black_bytes, _ = make_page("blank_black")
        r_black = compute_tier1_stats(black_bytes, thresholds=self.thresholds)
        self.assertGreaterEqual(r_black["stats"]["black_ratio"], 0.999)
        self.assertIn("R_BLANK", fired(r_black))

        _, near_blank_bytes, _ = make_page("near_blank_noise")
        r_low = compute_tier1_stats(near_blank_bytes, thresholds=self.thresholds)
        self.assertIn("R_LOW_INFO", fired(r_low))

        _, tiny_bytes, _ = make_page("tiny_page")
        r_tiny = compute_tier1_stats(tiny_bytes, thresholds=self.thresholds)
        self.assertIn("R_TOO_SMALL", fired(r_tiny))

        _, strip_bytes, _ = make_page("long_strip")
        r_strip = compute_tier1_stats(strip_bytes, thresholds=self.thresholds)
        self.assertIn("LONG_STRIP", r_strip["flags"])
        self.assertIn("R_ASPECT", fired(r_strip))

        _, banner_bytes, _ = make_page("banner")
        r_banner = compute_tier1_stats(banner_bytes, thresholds=self.thresholds)
        self.assertIn("R_ASPECT", fired(r_banner))

        _, spread_bytes, _ = make_page("spread")
        r_spread = compute_tier1_stats(spread_bytes, thresholds=self.thresholds)
        self.assertIn("NATIVE_SPREAD", r_spread["flags"])
        self.assertNotIn("R_ASPECT", fired(r_spread))

        _, color_bytes, _ = make_page("story_color")
        r_color = compute_tier1_stats(color_bytes, thresholds=self.thresholds)
        self.assertIn("COLOR_PAGE", r_color["flags"])
        self.assertEqual(r_color["image"]["color_mode"], "RGB")
        self.assertGreater(r_color["stats"]["colorfulness"], 25.0)

        # Random noise -> Shannon entropy near 8 bits
        rng = np.random.default_rng(7)
        noise_arr = rng.integers(0, 256, size=(1024, 720), dtype=np.uint8)
        buf = io.BytesIO()
        Image.fromarray(noise_arr, mode="L").save(buf, format="PNG")
        r_noise = compute_tier1_stats(buf.getvalue(), thresholds=self.thresholds)
        self.assertGreater(r_noise["stats"]["entropy"], 7.5)
        self.assertLessEqual(r_noise["stats"]["entropy"], 8.0)

    def test_hash_mismatch_and_bit_determinism(self) -> None:
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats

        _, story_bytes, _ = make_page("story_5panel", seed=42)
        r1 = compute_tier1_stats(story_bytes, thresholds=self.thresholds, expected_sha256="0" * 64)
        r2 = compute_tier1_stats(story_bytes, thresholds=self.thresholds, expected_sha256="0" * 64)
        self.assertIn("HASH_MISMATCH", r1["flags"])
        self.assertEqual(len(r1["hash"]["sha256"]), 64)
        self.assertEqual(len(r1["hash"]["phash64"]), 16)
        self.assertEqual(r1, r2)

    def test_throughput_benchmark_4_threads(self) -> None:
        from backend.services.semantic.curation.tier1_stats import compute_tier1_stats

        _, sample_bytes, _ = make_page("story_5panel", seed=42, size=(900, 1280))
        payloads = [sample_bytes] * 80
        t0 = time.perf_counter()
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda b: compute_tier1_stats(b, thresholds=self.thresholds), payloads))
        elapsed = time.perf_counter() - t0
        self.assertEqual(len(results), 80)
        # 80 pages in well under 4.8s means >= 16.6 pages/s -> 1,000 pages <= 60s
        self.assertLess(elapsed, 4.8, f"Tier 1 stats too slow: 80 pages took {elapsed:.2f}s")


class Tier1StatsStageAsyncTests(unittest.IsolatedAsyncioTestCase):
    async def test_stage_runner_protocol_and_validation(self) -> None:
        from backend.services.semantic.stages.base import get_stage_runner

        runner = get_stage_runner("cur.t1_stats")
        self.assertIsNotNone(runner)
        readiness = await runner.readiness({})
        self.assertEqual(readiness.status, "ready")
        self.assertEqual(readiness.mode, "exact")

        _, raw, _ = make_page("story_5panel", seed=12)
        unit = ExecutionUnit(unit_id="p1", page_uid="p1", image_bytes=raw)
        outputs = [item async for item in runner.run([unit], {})]
        self.assertEqual(len(outputs), 1)
        res = outputs[0]
        self.assertIsInstance(res, UnitResult)
        self.assertEqual(validate_unit_result(res), [])
        self.assertEqual(runner.validate(res), [])
        self.assertGreater(res.payload["stats"]["canny_density"], 0.0)
