"""JSONL subprocess runner for `services/semantic-runtime` (`08 §5`)."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any, Callable, TextIO

from semantic_rt.models import MissingModelError, verify_model_ref
from semantic_rt.protocol import (
    EXIT_BAD_ENVELOPE,
    EXIT_CANCELLED,
    EXIT_INSUFFICIENT_RESOURCE,
    EXIT_MISSING_MODEL,
    EXIT_OK,
    RuntimeEnvelope,
)
from semantic_rt.stages._common import clear_session_cache, is_cancelled, load_rgb_image_safe, set_deterministic_seed

_RUNTIME_HANDLERS: dict[str, Callable[[RuntimeEnvelope, Callable[[dict[str, Any]], None]], tuple[int, int, int]]] = {}


def register_runtime_handler(stage_key: str):
    def _dec(fn):
        _RUNTIME_HANDLERS[stage_key] = fn
        return fn

    return _dec


def _run_test_echo(
    env: RuntimeEnvelope,
    emit: Callable[[dict[str, Any]], None],
) -> tuple[int, int, int]:
    """Explicit test-only echo handler (`_test_echo=True`), strictly tagged `mode='fake'`."""
    ok = failed = skipped = 0
    for u in env.units:
        if is_cancelled(env.paths.cancel_token):
            emit({"type": "cancelled", "unit_id": u.unit_id})
            return ok, failed, skipped
        t0 = time.perf_counter()
        emit({"type": "unit_started", "unit_id": u.unit_id})
        shape = None
        if u.image_path:
            arr = load_rgb_image_safe(u.image_path)
            shape = list(arr.shape)
        elapsed = round((time.perf_counter() - t0) * 1000.0, 3)
        emit(
            {
                "type": "unit_result",
                "unit_id": u.unit_id,
                "payload": {"echo": u.inputs, "image_shape": shape},
                "quality": {"raw_conf": 1.0, "conf_status": "heuristic"},
                "mode": "fake",
                "timings": {"total_ms": elapsed},
            }
        )
        ok += 1
    return ok, failed, skipped


def execute_envelope_raw(
    raw_stdin: str,
    *,
    stream_stdout: bool = False,
    request_id: str | None = None,
    on_event: Callable[[dict[str, Any]], None] | None = None,
) -> tuple[int, list[dict[str, Any]]]:
    """Parse and execute `raw_stdin` JSON envelope, returning `(exit_code, emitted_events)`."""
    events: list[dict[str, Any]] = []

    def _emit(ev: dict[str, Any]) -> None:
        out_ev = dict(ev)
        if request_id is not None and "request_id" not in out_ev:
            out_ev["request_id"] = request_id
        events.append(out_ev)
        if on_event is not None:
            on_event(out_ev)
        elif stream_stdout:
            print(f"EVENT:{json.dumps(out_ev, ensure_ascii=False)}", flush=True)

    try:
        parsed_json = json.loads(raw_stdin)
        env = RuntimeEnvelope.from_dict(parsed_json)
    except Exception as exc:
        print(f"Invalid runtime envelope: {exc}", file=sys.stderr, flush=True)
        return EXIT_BAD_ENVELOPE, events

    Path(env.paths.workdir).mkdir(parents=True, exist_ok=True)
    if env.paths.results_dir:
        Path(env.paths.results_dir).mkdir(parents=True, exist_ok=True)

    if is_cancelled(env.paths.cancel_token):
        _emit({"type": "cancelled", "reason": "cancel_token_present_before_start"})
        return EXIT_CANCELLED, events

    set_deterministic_seed(int(env.config.get("seed", 42)))

    # Verify all declared model directories & SHA manifests upfront (`08 §6`)
    for mref in env.models:
        try:
            verify_model_ref(mref)
        except MissingModelError as exc:
            _emit({"type": "error", "code": "MODEL_MISSING", "message": str(exc)})
            return EXIT_MISSING_MODEL, events

    _emit({"type": "started", "stage_key": env.stage_key, "units_total": len(env.units)})

    if env.config.get("_test_echo") is True:
        ok, failed, skipped = _run_test_echo(env, _emit)
        if is_cancelled(env.paths.cancel_token):
            return EXIT_CANCELLED, events
        _emit({"type": "finished", "ok": ok, "failed": failed, "skipped": skipped})
        return EXIT_OK, events

    from semantic_rt.stages import load_builtin_handlers

    load_builtin_handlers()
    handler = _RUNTIME_HANDLERS.get(env.stage_key)
    if handler is None:
        _emit(
            {
                "type": "error",
                "code": "MODEL_MISSING",
                "message": f"No verified runtime handler/weights available for '{env.stage_key}'",
            }
        )
        return EXIT_MISSING_MODEL, events

    try:
        ok, failed, skipped = handler(env, _emit)
    except MemoryError as exc:
        clear_session_cache()
        _emit({"type": "error", "code": "INSUFFICIENT_MEMORY", "message": str(exc)})
        return EXIT_INSUFFICIENT_RESOURCE, events

    if is_cancelled(env.paths.cancel_token):
        return EXIT_CANCELLED, events

    _emit({"type": "finished", "ok": ok, "failed": failed, "skipped": skipped})
    return EXIT_OK, events


def run_session_loop(in_stream: TextIO, out_stream: TextIO) -> int:
    """Execute newline-delimited `sf-runtime/2` requests inside a persistent warm process (`UP-06`)."""

    def _emit_line(ev: dict[str, Any]) -> None:
        out_stream.write(f"EVENT:{json.dumps(ev, ensure_ascii=False)}\n")
        out_stream.flush()

    try:
        for raw_line in in_stream:
            line = raw_line.strip()
            if not line:
                continue
            try:
                parsed = json.loads(line)
            except Exception as exc:
                _emit_line({"type": "error", "code": "BAD_REQUEST_JSON", "message": str(exc)})
                _emit_line({"type": "session_chunk_done", "request_id": None, "exit_code": EXIT_BAD_ENVELOPE})
                continue

            if not isinstance(parsed, dict):
                _emit_line({"type": "error", "code": "BAD_REQUEST", "message": "Session request must be JSON object"})
                _emit_line({"type": "session_chunk_done", "request_id": None, "exit_code": EXIT_BAD_ENVELOPE})
                continue

            cmd = str(parsed.get("command") or "").strip().lower()
            req_id = str(parsed["request_id"]) if parsed.get("request_id") is not None else None
            if cmd == "shutdown":
                clear_session_cache()
                _emit_line({"type": "session_closed", **({"request_id": req_id} if req_id else {})})
                return EXIT_OK
            if cmd == "unload":
                clear_session_cache()
                _emit_line({"type": "session_unloaded", **({"request_id": req_id} if req_id else {})})
                continue
            if cmd == "ping":
                _emit_line({"type": "pong", **({"request_id": req_id} if req_id else {})})
                continue

            env_payload = parsed.get("envelope") if "envelope" in parsed else parsed
            env_raw = json.dumps(env_payload, ensure_ascii=False)
            code, _ = execute_envelope_raw(env_raw, request_id=req_id, on_event=_emit_line)
            if code == EXIT_INSUFFICIENT_RESOURCE:
                clear_session_cache()
            _emit_line({"type": "session_chunk_done", "request_id": req_id, "exit_code": code})
    finally:
        clear_session_cache()
    return EXIT_OK


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Semantic subprocess runtime JSONL runner")
    mode_grp = parser.add_mutually_exclusive_group(required=True)
    mode_grp.add_argument("--envelope-stdin", action="store_true")
    mode_grp.add_argument("--session-stdin", action="store_true")
    args = parser.parse_args(argv)

    if args.session_stdin:
        return run_session_loop(sys.stdin, sys.stdout)

    raw_data = sys.stdin.read()
    code, _ = execute_envelope_raw(raw_data, stream_stdout=True)
    return code


if __name__ == "__main__":
    raise SystemExit(main())
