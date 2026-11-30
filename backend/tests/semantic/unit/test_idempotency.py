"""Unit & property-based tests for canonical JSON, idempotency keys, and digests (SF-004)."""

from __future__ import annotations

import math
import uuid

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

JSON_PRIMITIVES = st.one_of(
    st.none(),
    st.booleans(),
    st.integers(min_value=-1_000_000, max_value=1_000_000),
    st.floats(min_value=-1e5, max_value=1e5, allow_nan=False, allow_infinity=False),
    st.text(max_size=20),
)


def test_canonical_json_rejects_nan_and_inf():
    from backend.services.semantic.store.idempotency import canonical_json

    with pytest.raises(ValueError):
        canonical_json({"x": math.nan})
    with pytest.raises(ValueError):
        canonical_json({"nested": [1.0, math.inf]})
    with pytest.raises(ValueError):
        canonical_json({"nested": -math.inf})


def test_canonical_json_rounds_floats_to_6_decimals_and_normalizes_negative_zero():
    from backend.services.semantic.store.idempotency import canonical_json

    assert canonical_json({"a": 0.12345678, "b": -0.0}) == '{"a":0.123457,"b":0.0}'


@settings(suppress_health_check=[HealthCheck.too_slow], deadline=None)
@given(
    pairs=st.lists(
        st.tuples(st.text(min_size=1, max_size=8), JSON_PRIMITIVES),
        min_size=1,
        max_size=10,
        unique_by=lambda kv: kv[0],
    )
)
def test_canonical_json_invariant_to_key_insertion_order(pairs):
    from backend.services.semantic.store.idempotency import canonical_json

    d1 = dict(pairs)
    d2 = dict(reversed(pairs))
    assert canonical_json(d1) == canonical_json(d2)


def test_idempotency_key_changes_when_any_component_changes():
    from backend.services.semantic.store.idempotency import (
        compute_config_hash,
        compute_idempotency_key,
    )

    cfg = compute_config_hash({"batch": 16, "thr": 0.5}, {"reading_direction": "rtl"})
    base = compute_idempotency_key(
        subject_digest="a" * 64,
        stage_key="vis.siglip2",
        stage_version="1.0.0",
        weights_sha256=["w" * 64],
        config_hash=cfg,
        upstream_keys={"bun.assemble": "u" * 64},
    )
    assert len(base) == 64

    assert (
        compute_idempotency_key(
            subject_digest="b" * 64,
            stage_key="vis.siglip2",
            stage_version="1.0.0",
            weights_sha256=["w" * 64],
            config_hash=cfg,
            upstream_keys={"bun.assemble": "u" * 64},
        )
        != base
    )
    assert (
        compute_idempotency_key(
            subject_digest="a" * 64,
            stage_key="vis.siglip2",
            stage_version="1.0.1",
            weights_sha256=["w" * 64],
            config_hash=cfg,
            upstream_keys={"bun.assemble": "u" * 64},
        )
        != base
    )
    assert (
        compute_idempotency_key(
            subject_digest="a" * 64,
            stage_key="vis.siglip2",
            stage_version="1.0.0",
            weights_sha256=["z" * 64],
            config_hash=cfg,
            upstream_keys={"bun.assemble": "u" * 64},
        )
        != base
    )
    assert (
        compute_idempotency_key(
            subject_digest="a" * 64,
            stage_key="vis.siglip2",
            stage_version="1.0.0",
            weights_sha256=["w" * 64],
            config_hash=compute_config_hash({"batch": 16, "thr": 0.5}, {"reading_direction": "ltr"}),
            upstream_keys={"bun.assemble": "u" * 64},
        )
        != base
    )
    assert (
        compute_idempotency_key(
            subject_digest="a" * 64,
            stage_key="vis.siglip2",
            stage_version="1.0.0",
            weights_sha256=["w" * 64],
            config_hash=cfg,
            upstream_keys={"bun.assemble": "v" * 64},
        )
        != base
    )


def test_sequence_digest_is_order_sensitive_and_vector_id_is_valid_uuidv5():
    from backend.services.semantic.store.idempotency import (
        compute_sequence_digest,
        compute_sha256_bytes,
        compute_vector_id,
    )

    d1 = compute_sequence_digest("chap-1", ["a" * 64, "b" * 64], "window", 2)
    d2 = compute_sequence_digest("chap-1", ["b" * 64, "a" * 64], "window", 2)
    assert d1 != d2
    assert len(d1) == 64

    vid = compute_vector_id("c" * 64, "panel:0")
    parsed = uuid.UUID(vid)
    assert parsed.version == 5
    assert compute_vector_id("c" * 64, "panel:0") == vid
    assert compute_vector_id("c" * 64, "panel:1") != vid
    assert compute_sha256_bytes(b"hello") == "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"


def test_compute_minio_object_sha256_reads_stream():
    from backend.services.semantic.store.idempotency import compute_minio_object_sha256, compute_sha256_bytes

    class _FakeMinio:
        def get_object_stream(self, key: str):
            return b"raw-manga-bytes-" + key.encode("utf-8"), "image/png"

    digest = compute_minio_object_sha256(_FakeMinio(), "pages/m1/c1/001.png")
    assert digest == compute_sha256_bytes(b"raw-manga-bytes-pages/m1/c1/001.png")
