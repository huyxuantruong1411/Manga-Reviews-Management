"""Hardware & runtime environment probe (`08 §5`)."""

from __future__ import annotations

import json
import platform
import subprocess
import sys
from typing import Any


def collect_runtime_probe() -> dict[str, Any]:
    cuda_ok = False
    vram_mb = 0
    free_vram_mb = 0
    gpu_name: str | None = None
    torch_ver: str | None = None
    onnx_providers: list[str] = []

    try:
        import torch  # type: ignore[import-not-found]

        torch_ver = str(torch.__version__)
        if torch.cuda.is_available():
            cuda_ok = True
            gpu_name = str(torch.cuda.get_device_name(0))
            free_b, total_b = torch.cuda.mem_get_info(0)
            vram_mb = int(total_b // (1024 * 1024))
            free_vram_mb = int(free_b // (1024 * 1024))
    except Exception:
        pass

    if not cuda_ok:
        try:
            res = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                parts = [p.strip() for p in res.stdout.strip().splitlines()[0].split(",")]
                if len(parts) >= 3:
                    cuda_ok = True
                    gpu_name = parts[0]
                    vram_mb = int(float(parts[1]))
                    free_vram_mb = int(float(parts[2]))
        except Exception:
            pass

    try:
        import onnxruntime as ort  # type: ignore[import-not-found]

        onnx_providers = list(ort.get_available_providers())
    except Exception:
        onnx_providers = []

    return {
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "torch": torch_ver,
        "cuda": cuda_ok,
        "gpu": gpu_name,
        "vram_mb": vram_mb,
        "free_vram_mb": free_vram_mb,
        "onnx_providers": onnx_providers,
    }


def main() -> int:
    print(json.dumps(collect_runtime_probe(), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
