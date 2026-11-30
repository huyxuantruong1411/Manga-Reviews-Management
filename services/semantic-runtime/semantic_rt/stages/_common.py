"""Common image loading (UTF-8 safe, bomb-guarded), finite array checks, and cancellation helpers (`08 §5`)."""

from __future__ import annotations

import random
from pathlib import Path

import numpy as np
from PIL import Image

MAX_SAFE_IMAGE_PIXELS = 40_000_000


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
