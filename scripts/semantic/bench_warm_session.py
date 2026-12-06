"""Real multi-chunk Cold (`sf-runtime/1`) vs Warm (`sf-runtime/2`) GPU benchmark (`UP-06`)."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.services.semantic.config import get_semantic_settings  # noqa: E402
from backend.services.semantic.registry.stage_registry import get_stage_registry  # noqa: E402
from backend.services.semantic.stages.base import ExecutionUnit  # noqa: E402
from backend.services.semantic.stages.subprocess_stage import (  # noqa: E402
    SubprocessStageRunner,
    close_warm_runtime_sessions,
)


def _sample_nvidia_vram_mb() -> float:
    try:
        res = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=2.0,
            check=False,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return 0.0
        vals = [float(line.strip()) for line in res.stdout.strip().splitlines() if line.strip()]
        return round(max(vals), 2) if vals else 0.0
    except Exception:
        return 0.0


def _make_sample_image(path: Path) -> None:
    im = Image.new("RGB", (640, 896), color=(244, 244, 244))
    draw = ImageDraw.Draw(im)
    draw.rectangle([40, 40, 600, 420], outline=(20, 20, 20), width=4)
    draw.rectangle([40, 460, 600, 850], outline=(20, 20, 20), width=4)
    draw.ellipse([220, 120, 400, 320], outline=(30, 30, 30), width=3)
    draw.text((250, 200), "MANGA", fill=(10, 10, 10))
    im.save(path)


def _build_unit(stage_key: str, img_path: Path, chunk_idx: int) -> ExecutionUnit:
    if stage_key == "txt.embed":
        return ExecutionUnit(
            unit_id=f"bench-{chunk_idx}",
            page_uid=f"p-bench-{chunk_idx}",
            inputs={
                "txt.ocr": {
                    "texts": [
                        {"normalized": "What a fierce battle inside the shrine tonight!"},
                        {"normalized": "We must protect the heirloom before dawn."},
                    ]
                }
            },
        )
    if stage_key == "cin.depth":
        return ExecutionUnit(
            unit_id=f"bench-{chunk_idx}",
            page_uid=f"p-bench-{chunk_idx}",
            image_path=str(img_path),
            inputs={"bun.assemble": {"panels": [{"panel_id": "P1", "bbox": [0.05, 0.05, 0.95, 0.48]}]}},
        )
    if stage_key == "txt.ocr":
        return ExecutionUnit(
            unit_id=f"bench-{chunk_idx}",
            page_uid=f"p-bench-{chunk_idx}",
            image_path=str(img_path),
            inputs={
                "bun.assemble": {
                    "bubbles": [
                        {"bubble_id": "b1", "bbox": [0.25, 0.15, 0.65, 0.35], "lang": "ja"},
                    ]
                }
            },
        )
    return ExecutionUnit(
        unit_id=f"bench-{chunk_idx}",
        page_uid=f"p-bench-{chunk_idx}",
        image_path=str(img_path),
        inputs={"bun.assemble": {"panels": [{"panel_id": "P1", "bbox": [0.05, 0.05, 0.95, 0.48]}]}},
    )


async def _bench_one_stage(stage_key: str, chunks: int, img_path: Path) -> dict[str, Any]:
    sem = get_semantic_settings()
    reg = get_stage_registry()
    spec = reg.get(stage_key)
    runner = SubprocessStageRunner(
        stage_key=stage_key,
        stage_version=spec.version,
        mode="model",
        model_keys=list(spec.model_keys),
    )

    async def _run_pass(*, keep_warm: bool) -> dict[str, Any]:
        await close_warm_runtime_sessions()
        per_chunk_ms: list[float] = []
        vram_samples: list[float] = [_sample_nvidia_vram_mb()]
        stop_evt = asyncio.Event()

        async def _poll_vram() -> None:
            while not stop_evt.is_set():
                vram_samples.append(_sample_nvidia_vram_mb())
                try:
                    await asyncio.wait_for(stop_evt.wait(), timeout=0.25)
                except asyncio.TimeoutError:
                    pass

        sampler = asyncio.create_task(_poll_vram())
        t0 = time.perf_counter()
        try:
            for c_idx in range(chunks):
                tc = time.perf_counter()
                unit = _build_unit(stage_key, img_path, c_idx)
                results = [
                    r
                    async for r in runner.run(
                        [unit],
                        {
                            "sem_settings": sem,
                            "keep_warm": keep_warm,
                            "config": {"device": "auto", "precision": "fp16"},
                        },
                    )
                ]
                if not results or getattr(results[0], "code", None):
                    raise RuntimeError(f"Chunk {c_idx} failed for {stage_key}: {results}")
                per_chunk_ms.append(round((time.perf_counter() - tc) * 1000.0, 2))
        finally:
            stop_evt.set()
            with contextlib.suppress(BaseException):
                await sampler
            await close_warm_runtime_sessions()
        return {
            "total_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            "per_chunk_ms": per_chunk_ms,
            "peak_vram_mb": round(max(vram_samples) if vram_samples else 0.0, 2),
        }

    cold = await _run_pass(keep_warm=False)
    warm = await _run_pass(keep_warm=True)
    speedup_pct = round(((cold["total_ms"] - warm["total_ms"]) / max(1e-6, cold["total_ms"])) * 100.0, 2)
    vram_delta_mb = round(warm["peak_vram_mb"] - cold["peak_vram_mb"], 2)
    return {
        "stage_key": stage_key,
        "model_keys": list(spec.model_keys),
        "chunks": chunks,
        "cold": cold,
        "warm": warm,
        "speedup_pct": speedup_pct,
        "vram_delta_mb": vram_delta_mb,
    }


async def _main_async(args: argparse.Namespace) -> dict[str, Any]:
    stages = [s.strip() for s in args.stages.split(",") if s.strip()]
    with tempfile.TemporaryDirectory(prefix="sf_warm_bench_") as tmp_dir:
        img_path = Path(tmp_dir) / "sample_page.png"
        _make_sample_image(img_path)
        rows = [await _bench_one_stage(sk, args.chunks, img_path) for sk in stages]

    cold_sum = round(sum(r["cold"]["total_ms"] for r in rows), 2)
    warm_sum = round(sum(r["warm"]["total_ms"] for r in rows), 2)
    overall_speedup = round(((cold_sum - warm_sum) / max(1e-6, cold_sum)) * 100.0, 2)
    cold_peak = round(max((r["cold"]["peak_vram_mb"] for r in rows), default=0.0), 2)
    warm_peak = round(max((r["warm"]["peak_vram_mb"] for r in rows), default=0.0), 2)
    report = {
        "chunks_per_stage": args.chunks,
        "stages": rows,
        "overall": {
            "cold_total_ms": cold_sum,
            "warm_total_ms": warm_sum,
            "speedup_pct": overall_speedup,
            "cold_peak_vram_mb": cold_peak,
            "warm_peak_vram_mb": warm_peak,
            "vram_delta_mb": round(warm_peak - cold_peak, 2),
        },
    }
    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark UP-06 cold vs warm sf-runtime/2 sessions.")
    parser.add_argument(
        "--stages",
        default="txt.embed,txt.ocr,cin.depth,vis.siglip2",
        help="Comma-separated subprocess GPU stage keys to benchmark.",
    )
    parser.add_argument("--chunks", type=int, default=4, help="Consecutive single-unit chunks per stage.")
    parser.add_argument("--out", default=".pytest_cache/warm_bench.json")
    args = parser.parse_args()
    rep = asyncio.run(_main_async(args))
    print(json.dumps(rep, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
