"""Isolated per-model GPU latency, load-time & peak VRAM benchmark (`UP-01` / `UP-06`).

Runs each verified permissive checkpoint in a fresh `services/semantic-runtime/.venv`
subprocess so CUDA allocations and ONNX arenas do not leak across models.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

DEFAULT_BENCH_MODELS: tuple[str, ...] = (
    "wd_swinv2_v3",
    "dwpose_onnx",
    "manga109_yolo",
    "depth_anything_v2_small",
    "manga_ocr_base",
    "dinov2_vitl14_reg",
    "bge_m3",
    "siglip2_so400m_naflex",
)

_MODEL_STAGE_MAP: dict[str, str] = {
    "wd_swinv2_v3": "ctx.tags",
    "dwpose_onnx": "chr.pose",
    "manga109_yolo": "bun.layout",
    "depth_anything_v2_small": "cin.depth",
    "manga_ocr_base": "txt.ocr",
    "dinov2_vitl14_reg": "vis.dino",
    "bge_m3": "txt.embed",
    "siglip2_so400m_naflex": "vis.siglip2",
}


def _runtime_python() -> str:
    win = REPO_ROOT / "services" / "semantic-runtime" / ".venv" / "Scripts" / "python.exe"
    if win.is_file():
        return str(win)
    nix = REPO_ROOT / "services" / "semantic-runtime" / ".venv" / "bin" / "python"
    if nix.is_file():
        return str(nix)
    return sys.executable


def _make_sample_image(path: Path) -> None:
    from PIL import Image, ImageDraw

    im = Image.new("RGB", (640, 900), (245, 245, 245))
    draw = ImageDraw.Draw(im)
    # Panel border & character-like silhouette
    draw.rectangle((40, 40, 600, 860), outline=(20, 20, 20), width=4)
    draw.ellipse((240, 140, 400, 300), fill=(60, 60, 60), outline=(0, 0, 0), width=3)
    draw.rectangle((200, 300, 440, 740), fill=(90, 90, 90), outline=(0, 0, 0), width=3)
    # High-contrast Japanese-like strokes for OCR crop
    for y in range(210, 480, 48):
        draw.rectangle((95, y, 165, y + 14), fill=(10, 10, 10))
        draw.rectangle((120, y - 10, 134, y + 32), fill=(10, 10, 10))
    im.save(path, format="PNG")


def _query_nvidia_smi_pid_mb(pid: int) -> float | None:
    try:
        proc = subprocess.run(
            [
                "nvidia-smi",
                "--query-compute-apps=pid,used_gpu_memory",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if proc.returncode != 0:
            return None
        for line in proc.stdout.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) == 2 and parts[0].isdigit() and int(parts[0]) == pid:
                return round(float(parts[1]), 2)
    except Exception:
        return None
    return None


def _run_worker(model_key: str, *, model_dir: str, weights_sha256: str) -> int:
    rt_dir = str(REPO_ROOT / "services" / "semantic-runtime")
    if rt_dir not in sys.path:
        sys.path.insert(0, rt_dir)
    from semantic_rt.runner import execute_envelope_raw
    from semantic_rt.stages import load_builtin_handlers

    load_builtin_handlers()
    stage_key = _MODEL_STAGE_MAP[model_key]
    sha = weights_sha256

    device_label = "cpu"
    dtype_label = "float32"
    torch_mod: Any = None
    try:
        import torch

        torch_mod = torch
        if torch.cuda.is_available():
            device_label = torch.cuda.get_device_name(0)
            torch.cuda.reset_peak_memory_stats()
    except Exception:
        pass

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        img_path = tmp_path / "bench_page.png"
        _make_sample_image(img_path)

        bundle_inputs = {
            "bun.assemble": {
                "bundle": {
                    "panels": [{"panel_id": "p0", "bbox": [0.05, 0.05, 0.95, 0.95]}],
                    "entities": [
                        {
                            "entity_id": "e0",
                            "panel_id": "p0",
                            "bbox": [0.30, 0.15, 0.70, 0.85],
                            "body_bbox": [0.30, 0.15, 0.70, 0.85],
                            "face_bbox": [0.36, 0.15, 0.64, 0.35],
                        }
                    ],
                }
            }
        }
        if stage_key == "txt.ocr":
            unit_inputs: dict[str, Any] = {"regions": [{"bbox": [0.12, 0.20, 0.28, 0.56]}]}
        elif stage_key == "txt.embed":
            unit_inputs = {
                "txt.ocr": {
                    "texts": [
                        {"text_id": "t0", "normalized": "剣を抜いて戦う。"},
                        {"text_id": "t1", "normalized": "Draw the sword and hold the line."},
                    ]
                }
            }
        else:
            unit_inputs = bundle_inputs

        envelope = {
            "protocol": "sf-runtime/1",
            "job_id": f"bench-{model_key}",
            "stage_key": stage_key,
            "stage_version": "1.0.0",
            "mode": "model",
            "device": "auto",
            "precision": "fp16",
            "batch_size": 1,
            "models": [{"model_key": model_key, "dir": model_dir, "weights_sha256": sha}],
            "paths": {
                "workdir": str(tmp_path / "work"),
                "models_dir": str(Path(model_dir).parent),
                "results_dir": str(tmp_path / "results"),
                "cancel_token": str(tmp_path / "cancel.flag"),
            },
            "units": [
                {
                    "unit_id": "u-cold",
                    "page_uid": "p-cold",
                    "image_path": "" if stage_key == "txt.embed" else str(img_path),
                    "inputs": unit_inputs,
                },
                {
                    "unit_id": "u-warm",
                    "page_uid": "p-warm",
                    "image_path": "" if stage_key == "txt.embed" else str(img_path),
                    "inputs": unit_inputs,
                },
            ],
            "config": {"seed": 42},
        }
        t0 = time.perf_counter()
        exit_code, events = execute_envelope_raw(json.dumps(envelope), stream_stdout=False)
        wall_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        peak_vram_mb = 0.0
        if torch_mod is not None and torch_mod.cuda.is_available():
            peak_vram_mb = round(torch_mod.cuda.max_memory_allocated() / (1024.0 * 1024.0), 2)
        if peak_vram_mb <= 0.0:
            smi_mb = _query_nvidia_smi_pid_mb(os.getpid())
            if smi_mb is not None:
                peak_vram_mb = smi_mb

        unit_results = [ev for ev in events if ev.get("type") == "unit_result"]
        model_loaded_ev = next((ev for ev in events if ev.get("type") == "model_loaded"), None)
        errors = [ev for ev in events if ev.get("type") in {"error", "unit_failed"}]

        if exit_code != 0 or len(unit_results) < 2:
            print(
                json.dumps(
                    {
                        "model_key": model_key,
                        "stage_key": stage_key,
                        "exit_code": exit_code,
                        "errors": errors,
                    }
                )
            )
            return 1

        cold_ms = float((unit_results[0].get("timings") or {}).get("total_ms", 0.0))
        warm_ms = float((unit_results[1].get("timings") or {}).get("total_ms", 0.0))
        if model_loaded_ev and isinstance(model_loaded_ev.get("load_ms"), (int, float)):
            load_ms = round(float(model_loaded_ev["load_ms"]), 2)
        else:
            load_ms = round(max(0.0, wall_ms - cold_ms - warm_ms), 2)

        if stage_key in {"vis.siglip2", "vis.dino", "txt.embed", "txt.ocr", "cin.depth"} and (
            torch_mod is not None and torch_mod.cuda.is_available()
        ):
            dtype_label = "float16"
        else:
            dtype_label = "onnxruntime"

        load_pct = round((load_ms / max(1e-6, load_ms + warm_ms)) * 100.0, 2)
        record = {
            "model_key": model_key,
            "stage_key": stage_key,
            "device": device_label,
            "dtype": dtype_label,
            "load_ms": load_ms,
            "cold_infer_ms": round(cold_ms, 2),
            "infer_ms": round(warm_ms, 2),
            "peak_vram_mb": peak_vram_mb,
            "load_pct": load_pct,
            "up06_keep_warm_flag": load_pct >= 10.0,
        }
        print(json.dumps(record))
        return 0


def run_benchmark(models: list[str]) -> list[dict[str, Any]]:
    from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests

    verified = inspect_local_verified_manifests()
    py = _runtime_python()
    results: list[dict[str, Any]] = []
    for mk in models:
        if mk not in verified:
            raise RuntimeError(f"Model '{mk}' is not locally verified")
        manifest = verified[mk]
        sha = str(manifest.get("weights_sha256") or "")
        model_dir = str((REPO_ROOT / "semantic_models" / mk).resolve())
        proc = subprocess.run(
            [
                py,
                str(Path(__file__).resolve()),
                "--worker-model",
                mk,
                "--model-dir",
                model_dir,
                "--weights-sha256",
                sha,
            ],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            check=False,
        )
        lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
        parsed = None
        for ln in reversed(lines):
            if ln.startswith("{") and ln.endswith("}"):
                parsed = json.loads(ln)
                break
        if proc.returncode != 0 or parsed is None:
            raise RuntimeError(
                f"Benchmark worker failed for '{mk}' (rc={proc.returncode}): stdout={proc.stdout!r} stderr={proc.stderr!r}"
            )
        results.append(parsed)
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Benchmark permissive GPU models in fresh runtime subprocesses.")
    parser.add_argument("--models", type=str, default=",".join(DEFAULT_BENCH_MODELS))
    parser.add_argument("--json", type=str, default=None, help="Optional JSON output file path.")
    parser.add_argument("--worker-model", type=str, default=None, help=argparse.SUPPRESS)
    parser.add_argument("--model-dir", type=str, default=None, help=argparse.SUPPRESS)
    parser.add_argument("--weights-sha256", type=str, default=None, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    if args.worker_model:
        if not args.model_dir or not args.weights_sha256:
            print("Worker requires --model-dir and --weights-sha256", file=sys.stderr)
            return 2
        return _run_worker(args.worker_model, model_dir=args.model_dir, weights_sha256=args.weights_sha256)

    selected = [m.strip() for m in args.models.split(",") if m.strip()]
    rows = run_benchmark(selected)
    if args.json:
        out_path = Path(args.json) if Path(args.json).is_absolute() else REPO_ROOT / args.json
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(rows, indent=2), encoding="utf-8")

    print("| Model | Stage | Device | Dtype | Load (ms) | Infer (ms) | Peak VRAM (MB) | Load % | UP-06 Keep-Warm |")
    print("|---|---|---|---|---:|---:|---:|---:|---|")
    for r in rows:
        print(
            f"| `{r['model_key']}` | `{r['stage_key']}` | {r['device']} | `{r['dtype']}` | "
            f"{r['load_ms']} | {r['infer_ms']} | {r['peak_vram_mb']} | {r['load_pct']}% | {r['up06_keep_warm_flag']} |"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
