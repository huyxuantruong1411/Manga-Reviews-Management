"""Probe hardware, toolchains, disk space, and local backing services for Semantic Lab.

Generates a deterministic Markdown or JSON report (without leaking secrets or credentials)
and recommends a hardware profile (`cpu | gpu6 | gpu12 | gpu24`).
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import socket
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _check_tcp(host: str, port: int, timeout_s: float = 1.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout_s):
            return True
    except OSError:
        return False


def _probe_gpu() -> dict[str, Any]:
    try:
        res = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free,driver_version",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return {"cuda": False, "gpus": [], "error": res.stderr.strip() or "nvidia-smi unavailable"}
        gpus = []
        for line in res.stdout.strip().splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 4:
                gpus.append(
                    {
                        "name": parts[0],
                        "vram_total_mb": int(float(parts[1])),
                        "vram_free_mb": int(float(parts[2])),
                        "driver_version": parts[3],
                    }
                )
        return {"cuda": bool(gpus), "gpus": gpus}
    except FileNotFoundError:
        return {"cuda": False, "gpus": [], "error": "nvidia-smi not found"}
    except Exception as exc:
        return {"cuda": False, "gpus": [], "error": str(exc)}


def _probe_disk(path: Path) -> dict[str, Any]:
    target = path if path.exists() else path.parent
    usage = shutil.disk_usage(target)
    gb = 1024**3
    return {
        "path": str(target),
        "total_gb": round(usage.total / gb, 2),
        "used_gb": round(usage.used / gb, 2),
        "free_gb": round(usage.free / gb, 2),
    }


def _probe_ram_gb() -> float | None:
    if platform.system() == "Windows":
        try:
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return round(stat.ullTotalPhys / (1024**3), 2)
        except Exception:
            return None
    elif hasattr(os, "sysconf") and "SC_PHYS_PAGES" in os.sysconf_names:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_size = os.sysconf("SC_PAGE_SIZE")
        return round((pages * page_size) / (1024**3), 2)
    return None


def recommend_profile(gpu_info: dict[str, Any]) -> str:
    if not gpu_info.get("cuda") or not gpu_info.get("gpus"):
        return "cpu"
    max_vram = max(g["vram_total_mb"] for g in gpu_info["gpus"])
    if max_vram >= 22000:
        return "gpu24"
    if max_vram >= 11000:
        return "gpu12"
    if max_vram >= 5500:
        return "gpu6"
    return "cpu"


def _cmd_version(cmd: list[str]) -> str | None:
    try:
        exe = shutil.which(cmd[0])
        if not exe:
            return None
        res = subprocess.run([exe, *cmd[1:]], capture_output=True, text=True, timeout=5, check=False)
        if res.returncode == 0:
            return (res.stdout or res.stderr).strip().splitlines()[0]
    except Exception:
        pass
    return None


def collect_probe() -> dict[str, Any]:
    gpu_info = _probe_gpu()
    profile = recommend_profile(gpu_info)
    minio_dir = REPO_ROOT / "backend" / "minio_data"
    models_dir = REPO_ROOT / "semantic_models"
    return {
        "probed_at_utc": datetime.now(timezone.utc).isoformat(),
        "os": {
            "system": platform.system(),
            "release": platform.release(),
            "machine": platform.machine(),
            "windows_notes": "No vLLM/TensorRT/Triton/FP8 on native Windows; use isolated venv subprocesses"
            if platform.system() == "Windows"
            else "",
        },
        "cpu_count": os.cpu_count(),
        "ram_gb": _probe_ram_gb(),
        "toolchains": {
            "python": platform.python_version(),
            "uv": _cmd_version(["uv", "--version"]),
            "pnpm": _cmd_version(["pnpm", "--version"]),
        },
        "gpu": gpu_info,
        "recommended_profile": profile,
        "disk": {
            "repo": _probe_disk(REPO_ROOT),
            "minio_data": _probe_disk(minio_dir),
            "models_target": _probe_disk(models_dir if models_dir.exists() else REPO_ROOT),
        },
        "services": {
            "mongodb_27017": _check_tcp("127.0.0.1", 27017),
            "redis_6379": _check_tcp("127.0.0.1", 6379),
            "minio_9000": _check_tcp("127.0.0.1", 9000),
        },
    }


def render_markdown(data: dict[str, Any]) -> str:
    gpu_lines = []
    if data["gpu"].get("gpus"):
        for idx, g in enumerate(data["gpu"]["gpus"]):
            gpu_lines.append(
                f"- GPU {idx}: `{g['name']}` — Total `{g['vram_total_mb']} MiB`, Free `{g['vram_free_mb']} MiB`, Driver `{g['driver_version']}`"
            )
    else:
        gpu_lines.append(f"- No CUDA GPU detected ({data['gpu'].get('error', 'none')})")

    lines = [
        "# Semantic Features — Environment Probe (`SF-000`)",
        "",
        f"- **Probed At (UTC)**: `{data['probed_at_utc']}`",
        f"- **OS**: `{data['os']['system']} {data['os']['release']} ({data['os']['machine']})`",
        f"- **CPU Cores**: `{data['cpu_count']}`",
        f"- **System RAM**: `{data['ram_gb']} GB`",
        f"- **Python**: `{data['toolchains']['python']}` · **uv**: `{data['toolchains']['uv']}` · **pnpm**: `{data['toolchains']['pnpm']}`",
        "",
        "## GPU & Recommended Profile",
        *gpu_lines,
        f"- **Recommended `SEMANTIC_PROFILE`**: `{data['recommended_profile']}`",
    ]
    if data["os"].get("windows_notes"):
        lines.append(f"- **Platform Constraint**: {data['os']['windows_notes']}")

    lines.extend(
        [
            "",
            "## Disk Space",
            f"- Repo (`{data['disk']['repo']['path']}`): `{data['disk']['repo']['free_gb']} GB` free / `{data['disk']['repo']['total_gb']} GB` total",
            f"- MinIO (`{data['disk']['minio_data']['path']}`): `{data['disk']['minio_data']['free_gb']} GB` free",
            "",
            "## Local Services",
            f"- MongoDB (`127.0.0.1:27017`): `{'UP' if data['services']['mongodb_27017'] else 'DOWN'}`",
            f"- Redis (`127.0.0.1:6379`): `{'UP' if data['services']['redis_6379'] else 'DOWN'}`",
            f"- MinIO (`127.0.0.1:9000`): `{'UP' if data['services']['minio_9000'] else 'DOWN'}`",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="Print probe output as JSON")
    parser.add_argument("--out", type=Path, default=None, help="Optional output file path")
    args = parser.parse_args()

    data = collect_probe()
    rendered = json.dumps(data, indent=2) if args.json else render_markdown(data)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(rendered, encoding="utf-8")
    else:
        print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
