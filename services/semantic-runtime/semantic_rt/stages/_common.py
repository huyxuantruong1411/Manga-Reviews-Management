"""Common image loading (UTF-8 safe, bomb-guarded), finite array checks, and cancellation helpers (`08 §5`)."""

from __future__ import annotations

import gc
import random
import sys
import time
from pathlib import Path
from typing import Any, Callable, TypeVar

import numpy as np
from PIL import Image

MAX_SAFE_IMAGE_PIXELS = 40_000_000

_T = TypeVar("_T")
_ACTIVE_SESSION: tuple[tuple[Any, ...], Any] | None = None


def get_cuda_vram_mb() -> float:
    """Return current allocated CUDA memory in MiB if `torch` CUDA is active, else 0.0."""
    torch_mod = sys.modules.get("torch")
    if torch_mod is None:
        return 0.0
    try:
        if torch_mod.cuda.is_available():
            return round(float(torch_mod.cuda.memory_allocated()) / (1024.0 * 1024.0), 2)
    except Exception:
        pass
    return 0.0


def clear_session_cache() -> None:
    """Release the cached runtime model session and reclaim CUDA VRAM (`UP-06`)."""
    global _ACTIVE_SESSION
    _ACTIVE_SESSION = None
    gc.collect()
    torch_mod = sys.modules.get("torch")
    if torch_mod is not None:
        try:
            if torch_mod.cuda.is_available():
                torch_mod.cuda.empty_cache()
        except Exception:
            pass


def get_or_load_session(
    cache_key: tuple[Any, ...],
    factory: Callable[[], _T],
) -> tuple[_T, bool, float]:
    """Return a cached single-slot model session, evicting any different prior session first."""
    global _ACTIVE_SESSION
    if _ACTIVE_SESSION is not None and _ACTIVE_SESSION[0] == cache_key:
        return _ACTIVE_SESSION[1], True, 0.0

    clear_session_cache()
    t0 = time.perf_counter()
    sess = factory()
    load_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    _ACTIVE_SESSION = (cache_key, sess)
    return sess, False, load_ms


def set_deterministic_seed(seed: int = 42) -> None:
    random.seed(seed)
    np.random.seed(seed % (2**32 - 1))
    try:
        import torch  # type: ignore[import-not-found]

        torch.manual_seed(seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(seed)
    except Exception:
        pass


def load_rgb_image_safe(path: str | Path) -> np.ndarray:
    """Load an image from disk safely (UTF-8 / Vietnamese paths on Windows, bomb-protected)."""
    img_path = Path(path)
    if not img_path.is_file():
        raise FileNotFoundError(f"Image file not found: {img_path}")

    prev_max = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = MAX_SAFE_IMAGE_PIXELS
    try:
        with Image.open(img_path) as im:
            w, h = im.size
            if w * h > MAX_SAFE_IMAGE_PIXELS:
                raise ValueError(f"Image exceeds MAX_SAFE_IMAGE_PIXELS ({w}x{h})")
            rgb = im.convert("RGB")
            return np.asarray(rgb, dtype=np.uint8)
    finally:
        Image.MAX_IMAGE_PIXELS = prev_max


def guard_finite_array(arr: np.ndarray) -> np.ndarray:
    """Ensure no NaN or Inf values exist in model embeddings/logits (triggers FP32 fallback on GTX 16xx)."""
    if not np.all(np.isfinite(arr)):
        raise ValueError("Non-finite (NaN/Inf) values detected in tensor output")
    return arr


def is_cancelled(cancel_token_path: str | Path) -> bool:
    return Path(cancel_token_path).exists()


def l2_normalize_np(arr: np.ndarray) -> np.ndarray:
    """L2-normalize a 1D or 2D float32 numpy array safely with finite check."""
    out = np.asarray(arr, dtype=np.float32)
    guard_finite_array(out)
    if out.ndim == 1:
        norm = float(np.linalg.norm(out))
        return out / max(norm, 1e-12)
    norms = np.linalg.norm(out, axis=-1, keepdims=True)
    return out / np.maximum(norms, 1e-12)


def pad_square_rgb(rgb: np.ndarray, *, target_size: int | None = None, fill: int = 255) -> np.ndarray:
    """Pad RGB uint8 image to square with constant fill color and optionally resize via bicubic."""
    h, w = rgb.shape[:2]
    side = max(h, w, 1)
    canvas = np.full((side, side, 3), fill, dtype=np.uint8)
    y0 = (side - h) // 2
    x0 = (side - w) // 2
    canvas[y0 : y0 + h, x0 : x0 + w] = rgb
    if target_size is not None and (side != target_size):
        pil = Image.fromarray(canvas, mode="RGB").resize((target_size, target_size), Image.Resampling.BICUBIC)
        return np.asarray(pil, dtype=np.uint8)
    return canvas


def save_npz_vectors(results_dir: str | Path | None, unit_id: str, arrays_by_key: dict[str, np.ndarray]) -> str | None:
    """Persist multiple slot vectors cleanly in an `.npz` file inside `results_dir`."""
    if not results_dir or not arrays_by_key:
        return None
    out_dir = Path(results_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_id = "".join(c if c.isalnum() or c in "-_" else "_" for c in unit_id)
    out_path = out_dir / f"{safe_id}_vectors.npz"
    np.savez(out_path, **{k: np.asarray(v, dtype=np.float32).reshape(-1) for k, v in arrays_by_key.items()})
    return str(out_path)
