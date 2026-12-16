"""Semantic test suite pytest hooks for JUnit readiness reporting (`AF-09`)."""

from __future__ import annotations

import socket
from collections.abc import Iterator
from pathlib import Path
from typing import Any, Iterable
from unittest.mock import AsyncMock

import pytest

_ORIG_SOCKET_CONNECT = socket.socket.connect
_ORIG_CREATE_CONNECTION = socket.create_connection
_LOOPBACK_HOSTS = {"", "127.0.0.1", "::1", "localhost", "0.0.0.0", "::"}


def _is_loopback_address(address: Any) -> bool:
    if isinstance(address, (str, bytes)):
        return True
    if not isinstance(address, tuple) or not address:
        return True
    host = str(address[0] or "").strip().lower()
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    if "%" in host:
        host = host.split("%", 1)[0]
    return host in _LOOPBACK_HOSTS or host.startswith("127.")


FILE_TO_STAGES: dict[str, tuple[str, ...]] = {
    "test_cur_t1_stats.py": ("cur.t1_stats",),
    "test_cur_t1_dedup.py": ("cur.t1_dedup",),
    "test_cur_t2_layout.py": ("cur.t2_layout",),
    "test_cur_t2_ocr_lexicon.py": ("cur.t2_ocr_lexicon",),
    "test_cur_t2_zeroshot.py": ("cur.t2_zeroshot",),
    "test_curation_fusion_and_service.py": ("cur.t3_fusion",),
    "test_curation_api.py": ("cur.t3_fusion",),
    "test_tier4_spread.py": ("cur.t4_spread",),
    "test_bun_layers.py": ("bun.layers",),
    "test_txt_ocr.py": ("txt.ocr",),
    "test_vis_tone_motion.py": ("vis.tone_motion",),
    "test_wd_preproc_contract.py": ("ctx.tags", "cin.shot_angle"),
    "test_ctx_tags_model.py": ("ctx.tags",),
    "test_rag_page_doc.py": ("rag.page_doc",),
    "test_vlm_page.py": ("vlm.page",),
    "test_vlm_page_schema_and_mango.py": ("vlm.page",),
    "test_cin_depth.py": ("cin.depth",),
    "test_cin_transition.py": ("cin.transition",),
    "test_vlm_consistency.py": ("qa.vlm_consistency",),
    "test_vlm_consistency_full.py": ("qa.vlm_consistency",),
    "test_qa_grounding.py": ("qa.grounding",),
    "test_seq_coref.py": ("seq.coref",),
    "test_seq_reid.py": ("seq.reid",),
    "test_seq_scene.py": ("seq.scene",),
    "test_seq_flashback.py": ("seq.flashback",),
    "test_seq_mnkg.py": ("seq.mnkg",),
    "test_seq_memory.py": ("seq.memory",),
    "test_layout_ocr_handlers_contract.py": ("bun.layout", "txt.ocr"),
}


def _infer_test_kind(item) -> str:
    marker_names = {m.name for m in item.iter_markers()}
    path = Path(str(getattr(item, "path", getattr(item, "fspath", ""))))
    parts = {p.lower() for p in path.parts}
    fname = path.name.lower()
    if "model" in marker_names or "model" in parts:
        return "M"
    if "soak" in fname or "cascade" in fname or "pipeline" in fname or "e2e" in fname:
        return "P"
    if "contract" in fname or "contract" in item.name.lower():
        return "C"
    if "integration" in parts:
        return "I"
    return "U"


def _iter_explicit_stages(item) -> Iterable[str]:
    for marker in item.iter_markers("stage"):
        for arg in marker.args:
            if isinstance(arg, str) and arg.strip():
                yield arg.strip()


def pytest_collection_modifyitems(items: list) -> None:
    """Attach `stage` and `test_kind` user_properties to each collected testcase for JUnit XML."""
    for item in items:
        props: list[tuple[str, str]] = list(getattr(item, "user_properties", []))
        existing_keys = {k for k, _ in props}
        if "test_kind" not in existing_keys:
            props.append(("test_kind", _infer_test_kind(item)))

        explicit = list(_iter_explicit_stages(item))
        if not explicit:
            fname = Path(str(getattr(item, "path", getattr(item, "fspath", "")))).name
            explicit = list(FILE_TO_STAGES.get(fname, ()))

        seen_stages = {v for k, v in props if k == "stage"}
        for stage_key in explicit:
            if stage_key not in seen_stages:
                props.append(("stage", stage_key))
                seen_stages.add(stage_key)

        item.user_properties = props


@pytest.fixture(autouse=True)
def _isolate_semantic_activity_redis(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[None]:
    """Isolate non-real_mongo semantic tests from live local Redis and stale local GPU lock slots."""
    if request.node.get_closest_marker("real_mongo"):
        yield
        return

    from backend.services.semantic.orchestrator import gpu_lock

    monkeypatch.setattr("backend.core.redis._redis_client", None, raising=False)
    monkeypatch.setattr("backend.core.redis._redis_pool", None, raising=False)
    monkeypatch.setattr("backend.core.redis._redis_loop", None, raising=False)
    monkeypatch.setattr("backend.core.redis.init_redis_pool", AsyncMock(return_value=None))
    monkeypatch.setattr("backend.core.redis.get_redis_client", AsyncMock(return_value=None))
    monkeypatch.setattr(
        "backend.services.semantic.orchestrator.events.get_redis_client",
        AsyncMock(return_value=None),
    )
    gpu_lock._LOCAL_SLOTS.clear()
    try:
        yield
    finally:
        gpu_lock._LOCAL_SLOTS.clear()


@pytest.fixture(autouse=True)
def _isolate_non_model_weights(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Prevent non-@model semantic tests from discovering local GPU weights in `./semantic_models`."""
    skip_markers = ("model", "gpu", "real_library", "real_mongo")
    if any(request.node.get_closest_marker(m) is not None for m in skip_markers):
        return

    empty_models = tmp_path / "empty_semantic_models"
    empty_models.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("SEMANTIC_MODELS_DIR", str(empty_models))
    monkeypatch.setattr("backend.config.settings.semantic_models_dir", str(empty_models))


@pytest.fixture(autouse=True)
def _block_nonlocal_sockets(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Block accidental outbound non-loopback network connections in semantic tests (`P-10`)."""
    if request.node.get_closest_marker("allow_network"):
        return

    def _guarded_connect(self: socket.socket, address: Any) -> None:
        if not _is_loopback_address(address):
            raise RuntimeError(
                f"Outbound network access is blocked in semantic tests ({address}); mock HTTP clients or mark @pytest.mark.allow_network."
            )
        return _ORIG_SOCKET_CONNECT(self, address)

    def _guarded_create_connection(address: tuple[str, int], *args: Any, **kwargs: Any) -> socket.socket:
        if not _is_loopback_address(address):
            raise RuntimeError(
                f"Outbound network access is blocked in semantic tests ({address}); mock HTTP clients or mark @pytest.mark.allow_network."
            )
        return _ORIG_CREATE_CONNECTION(address, *args, **kwargs)

    monkeypatch.setattr(socket.socket, "connect", _guarded_connect)
    monkeypatch.setattr(socket, "create_connection", _guarded_create_connection)
