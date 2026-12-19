"""Unit & subprocess protocol tests for isolated `services/semantic-runtime` (SF-202)."""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

RUNTIME_ROOT = Path(__file__).resolve().parents[1]
if str(RUNTIME_ROOT) not in sys.path:
    sys.path.insert(0, str(RUNTIME_ROOT))


def test_envelope_validation_exit_codes_and_missing_model(tmp_path: Path) -> None:
    from semantic_rt.protocol import (
        EXIT_BAD_ENVELOPE,
        EXIT_MISSING_MODEL,
        RuntimeEnvelope,
    )
    from semantic_rt.runner import execute_envelope_raw

    # Invalid JSON / missing required keys -> exit 2
    code_bad, events_bad = execute_envelope_raw("{not-json")
    assert code_bad == EXIT_BAD_ENVELOPE
    assert events_bad == []

    code_missing_key, _ = execute_envelope_raw('{"protocol": "sf-runtime/1"}')
    assert code_missing_key == EXIT_BAD_ENVELOPE

    # Valid envelope referencing unverified/missing model -> exit 3 (never fakes output!)
    env = {
        "protocol": "sf-runtime/1",
        "stage_key": "vis.siglip2",
        "stage_version": "1.0.0",
        "config": {},
        "paths": {
            "workdir": str(tmp_path / "work"),
            "models_dir": str(tmp_path / "models"),
            "cancel_token": str(tmp_path / "work" / "cancel.token"),
            "results_dir": str(tmp_path / "work" / "results"),
        },
        "models": [
            {
                "model_key": "siglip2_so400m_naflex",
                "dir": str(tmp_path / "models" / "siglip2"),
                "weights_sha256": "a" * 64,
            }
        ],
        "units": [{"unit_id": "u1", "inputs": {}}],
    }
    parsed = RuntimeEnvelope.from_dict(env)
    assert parsed.stage_key == "vis.siglip2"
    code_m, events_m = execute_envelope_raw(parsed.to_json())
    assert code_m == EXIT_MISSING_MODEL
    assert any(ev.get("code") == "MODEL_MISSING" for ev in events_m)


def test_common_utf8_vietnamese_path_nan_guard_and_cancel_token(tmp_path: Path) -> None:
    from semantic_rt.protocol import EXIT_CANCELLED
    from semantic_rt.runner import execute_envelope_raw
    from semantic_rt.stages._common import guard_finite_array, load_rgb_image_safe

    # Vietnamese filename path on Windows UTF-8
    vi_dir = tmp_path / "Thư_mục_Tiếng_Việt"
    vi_dir.mkdir(parents=True)
    img_path = vi_dir / "trang_đặc_trưng_01.png"
    Image.new("RGB", (64, 96), color=(220, 220, 220)).save(img_path)

    arr = load_rgb_image_safe(img_path)
    assert arr.shape == (96, 64, 3)

    with pytest.raises(ValueError, match="Non-finite"):
        guard_finite_array(np.array([1.0, np.nan, 0.5], dtype=np.float32))

    # Pre-existing cancel_token stops execution cooperatively with exit 130
    work = tmp_path / "work_cancel"
    work.mkdir()
    cancel_file = work / "cancel.token"
    cancel_file.write_text("cancel", encoding="utf-8")

    env_cancel = {
        "protocol": "sf-runtime/1",
        "stage_key": "test.echo",
        "stage_version": "1.0.0",
        "mode": "model",
        "config": {"_test_echo": True},
        "paths": {
            "workdir": str(work),
            "models_dir": str(tmp_path / "models"),
            "cancel_token": str(cancel_file),
            "results_dir": str(work / "results"),
        },
        "units": [{"unit_id": "u1", "image_path": str(img_path), "inputs": {"x": 1}}],
    }
    import json

    code_c, events_c = execute_envelope_raw(json.dumps(env_cancel))
    assert code_c == EXIT_CANCELLED
    assert any(ev.get("type") == "cancelled" for ev in events_c)


def test_probe_returns_structured_hardware_json() -> None:
    from semantic_rt.probe import collect_runtime_probe

    info = collect_runtime_probe()
    assert "python" in info
    assert "cuda" in info
    assert "vram_mb" in info
    assert isinstance(info["onnx_providers"], list)


def test_depth_session_supports_safetensors_hf_fallback(tmp_path: Path, monkeypatch) -> None:
    import numpy as np
    from semantic_rt.stages import depth as depth_mod

    mdir = tmp_path / "depth_anything_v2_small"
    mdir.mkdir()
    (mdir / "config.json").write_text('{"model_type":"depth_anything"}', encoding="utf-8")
    (mdir / "model.safetensors").write_bytes(b"fake")

    assert hasattr(depth_mod, "_DepthAnythingHfSession")
    assert hasattr(depth_mod, "_open_depth_session")

    called = {"hf": 0}

    class _FakeHf:
        def __init__(self, model_dir: str, *, device_pref: str = "auto") -> None:
            called["hf"] += 1

        def infer_crop(self, rgb_crop: np.ndarray) -> np.ndarray:
            return np.zeros((4, 4), dtype=np.float32)

    monkeypatch.setattr(depth_mod, "_DepthAnythingHfSession", _FakeHf)
    sess = depth_mod._open_depth_session(str(mdir), device_pref="cpu")
    assert called["hf"] == 1
    out = sess.infer_crop(np.zeros((8, 8, 3), dtype=np.uint8))
    assert out.shape == (4, 4)


def test_single_slot_session_cache_reuses_and_evicts() -> None:
    from semantic_rt.stages._common import clear_session_cache, get_or_load_session

    clear_session_cache()
    created: list[str] = []

    def _mk(name: str):
        created.append(name)
        return {"name": name}

    s1, hit1, _ = get_or_load_session(("m1",), lambda: _mk("m1"))
    s2, hit2, _ = get_or_load_session(("m1",), lambda: _mk("m1"))
    s3, hit3, _ = get_or_load_session(("m2",), lambda: _mk("m2"))

    assert hit1 is False and hit2 is True and hit3 is False
    assert s1 is s2
    assert s3["name"] == "m2"
    assert created == ["m1", "m2"]
    clear_session_cache()


def test_stream_session_v2_loop_multi_chunk_ping_unload_shutdown(tmp_path: Path) -> None:
    import io
    import json

    from semantic_rt.runner import run_session_loop

    work = tmp_path / "sess_work"
    work.mkdir()
    img = tmp_path / "p.png"
    Image.new("RGB", (48, 64), color=(180, 180, 180)).save(img)

    env1 = {
        "protocol": "sf-runtime/2",
        "stage_key": "test.echo",
        "stage_version": "1.0.0",
        "config": {"_test_echo": True},
        "paths": {
            "workdir": str(work),
            "models_dir": str(tmp_path / "models"),
            "cancel_token": str(work / "cancel.token"),
            "results_dir": str(work / "results"),
        },
        "units": [{"unit_id": "u1", "image_path": str(img), "inputs": {"n": 1}}],
    }
    env2 = {**env1, "units": [{"unit_id": "u2", "image_path": str(img), "inputs": {"n": 2}}]}

    req_lines = [
        json.dumps({"command": "ping", "request_id": "p-0"}),
        json.dumps({"request_id": "r-1", "envelope": env1}),
        json.dumps({"request_id": "r-2", "envelope": env2}),
        json.dumps({"command": "unload", "request_id": "u-0"}),
        json.dumps({"command": "shutdown", "request_id": "s-0"}),
    ]
    in_buf = io.StringIO("\n".join(req_lines) + "\n")
    out_buf = io.StringIO()
    exit_code = run_session_loop(in_buf, out_buf)
    assert exit_code == 0

    events = [json.loads(line[6:]) for line in out_buf.getvalue().splitlines() if line.startswith("EVENT:")]
    assert any(ev.get("type") == "pong" and ev.get("request_id") == "p-0" for ev in events)
    assert any(ev.get("type") == "session_unloaded" and ev.get("request_id") == "u-0" for ev in events)
    assert any(ev.get("type") == "session_closed" and ev.get("request_id") == "s-0" for ev in events)
    r1_res = [ev for ev in events if ev.get("type") == "unit_result" and ev.get("request_id") == "r-1"]
    r2_res = [ev for ev in events if ev.get("type") == "unit_result" and ev.get("request_id") == "r-2"]
    assert len(r1_res) == 1 and r1_res[0]["payload"]["echo"]["n"] == 1
    assert len(r2_res) == 1 and r2_res[0]["payload"]["echo"]["n"] == 2
    assert sum(1 for ev in events if ev.get("type") == "session_chunk_done" and ev.get("exit_code") == 0) == 2


def test_compute_depth_tiers_sanitizes_non_finite_arrays() -> None:
    import math

    import numpy as np
    from semantic_rt.stages.depth import _compute_depth_tiers

    mixed = np.array([[np.nan, 0.9], [np.inf, 0.1], [-np.inf, 0.5]], dtype=np.float32)
    out_mixed = _compute_depth_tiers(mixed, panel_id="p-mix")
    for key in (
        "foreground_ratio",
        "midground_ratio",
        "background_ratio",
        "mean_depth",
        "depth_range",
        "layer_separation_score",
    ):
        assert math.isfinite(float(out_mixed[key]))
    assert (
        abs((out_mixed["foreground_ratio"] + out_mixed["midground_ratio"] + out_mixed["background_ratio"]) - 1.0)
        <= 0.01
    )

    all_nan = np.full((4, 4), np.nan, dtype=np.float32)
    out_all = _compute_depth_tiers(all_nan, panel_id="p-all-nan")
    for key in (
        "foreground_ratio",
        "midground_ratio",
        "background_ratio",
        "mean_depth",
        "depth_range",
        "layer_separation_score",
    ):
        assert math.isfinite(float(out_all[key]))
    assert abs((out_all["foreground_ratio"] + out_all["midground_ratio"] + out_all["background_ratio"]) - 1.0) <= 0.01
