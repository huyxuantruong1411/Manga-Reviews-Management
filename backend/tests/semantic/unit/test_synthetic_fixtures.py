"""Unit tests for deterministic synthetic fixtures & fake model harnesses (SF-006)."""

from __future__ import annotations

import hashlib


def test_synthetic_pages_are_deterministic_and_cover_all_kinds():
    from backend.tests.fixtures.semantic.synthetic_pages import KINDS, make_page

    for kind in KINDS:
        img1, raw1, gt1 = make_page(kind, seed=42)
        img2, raw2, gt2 = make_page(kind, seed=42)
        assert hashlib.sha256(raw1).hexdigest() == hashlib.sha256(raw2).hexdigest(), (
            f"Non-deterministic bytes for {kind}"
        )
        assert gt1.kind == kind
        assert gt1.expected_status == gt2.expected_status
        for panel in gt1.panels:
            x1, y1, x2, y2 = panel["bbox"]
            assert 0.0 <= x1 < x2 <= 1.0
            assert 0.0 <= y1 < y2 <= 1.0


def test_mock_sim_512_has_exact_oracle_solid_ink_and_screentone_ratios():
    import numpy as np

    from backend.tests.fixtures.semantic.synthetic_pages import make_page

    img, _raw, gt = make_page("mock_sim_512", seed=42)
    assert img.size == (512, 512)
    assert gt.ink_ratio is not None
    assert abs(gt.ink_ratio - 0.0549) <= 0.005
    assert gt.tone_mask is not None
    arr = np.asarray(gt.tone_mask, dtype=bool)
    assert arr.shape == (512, 512)
    assert arr.mean() > 0.10


def test_make_library_builds_multi_manga_with_edge_credits_and_duplicates():
    from backend.tests.fixtures.semantic.synthetic_pages import make_library

    lib = make_library(n_manga=3, chapters=5, pages=20, seed=42)
    assert len(lib["mangas"]) == 3
    assert len(lib["chapters"]) == 15
    assert len(lib["pages"]) == 300
    statuses = {p["groundtruth"].expected_status for p in lib["pages"]}
    assert "ELIGIBLE" in statuses
    assert "EXCLUDED_JUNK_CREDIT" in statuses
    assert "EXCLUDED_BLANK" in statuses


def test_fake_models_and_fake_vlm_always_tag_fake_mode():
    from backend.tests.fixtures.semantic.fake_models import FakeDenseEncoder, FakeTagPredictor
    from backend.tests.fixtures.semantic.fake_vlm import FakeVLMBackend

    enc = FakeDenseEncoder(dim=16)
    vec = enc.encode(b"sample-panel")
    assert len(vec) == 16
    assert enc.mode == "fake"

    tagger = FakeTagPredictor()
    tags = tagger.predict(b"sample-panel")
    assert tagger.mode == "fake"
    assert any("tag" in t for t in tags)

    vlm = FakeVLMBackend()
    assert vlm.mode == "fake"
