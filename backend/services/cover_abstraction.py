"""Irreversible-by-construction cover abstraction for stream-safe display.

Pipeline:  image bytes -> CoverSummary (tiny colour statistics) -> rendered art.

Safety property: ``render`` receives ONLY the summary, never the source pixels.
A summary holds ``grid_w * grid_h`` mean colours plus a palette of at most
``PALETTE_SIZE`` colours, so nothing finer than one grid cell can reach the output.

Dependencies: numpy, Pillow, scipy (all already in backend/pyproject.toml).
"""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass
from typing import Literal, Optional

import numpy as np
from PIL import Image, ImageFilter, ImageOps
from scipy.spatial import KDTree

ALGO_VERSION = "3"

Style = Literal["cutout", "mesh", "mosaic", "bands"]
STYLES: tuple[str, ...] = ("cutout", "mesh", "mosaic", "bands")

# level -> (grid columns, grid rows). Higher level = stronger censoring.
LEVEL_GRIDS: dict[int, tuple[int, int]] = {1: (12, 18), 2: (6, 9), 3: (4, 6)}
# Level 4 forces the "bands" style: palette proportions only, no spatial layout.
MAX_LEVEL = 4
MIN_STRENGTH = 1
MAX_STRENGTH = 100


def grid_for_strength(strength: int) -> tuple[int, int]:
    """Map strength 1..99 smoothly from gentle blur (56x84) to coarse (4x6)."""
    s = min(max(strength, MIN_STRENGTH), MAX_STRENGTH - 1)
    cols = max(4, min(56, round(56 * (4 / 56) ** ((s - 1) / 94))))
    rows = max(6, round(cols * 1.5))
    return cols, rows


PALETTE_SIZE = 6
OUTPUT_SIZE = (400, 600)  # width, height (2:3, same as tier cards)
MAX_SOURCE_PIXELS = 40_000_000


@dataclass(frozen=True)
class CoverSummary:
    """Everything the renderer is allowed to know about a cover."""

    grid: np.ndarray  # (rows, cols, 3) uint8 sRGB cell means
    palette: np.ndarray  # (k, 3) uint8 sRGB, sorted by weight descending
    weights: np.ndarray  # (k,) float, sums to 1

    def seed(self) -> int:
        """Deterministic seed derived from the summary itself (leaks nothing new)."""
        h = hashlib.sha256()
        h.update(self.grid.tobytes())
        h.update(self.palette.tobytes())
        return int.from_bytes(h.digest()[:8], "big")


# --------------------------------------------------------------------------- colour
def _srgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255.0
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    m = np.array(
        [[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]]
    )
    xyz = c @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def _lab_to_srgb(lab: np.ndarray) -> np.ndarray:
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], axis=-1)
    xyz = np.where(f > 0.206893, f**3, (f - 16 / 116) / 7.787) * np.array([0.95047, 1.0, 1.08883])
    m = np.array(
        [[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]]
    )
    c = np.clip(xyz @ m.T, 0, 1)
    c = np.where(c > 0.0031308, 1.055 * c ** (1 / 2.4) - 0.055, 12.92 * c)
    return np.clip(np.rint(c * 255), 0, 255).astype(np.uint8)


def neutralize_skin(rgb: np.ndarray) -> np.ndarray:
    """Turn skin-like colours into a cool grey of the same lightness.

    Optional. Large skin-coloured blobs can still read as a body even without any
    detail; this removes that cue at the cost of some colour identity.
    """
    lab = _srgb_to_lab(rgb)
    lightness, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    chroma = np.hypot(a, b)
    hue = np.degrees(np.arctan2(b, a))
    skin = (lightness > 35) & (lightness < 95) & (chroma > 8) & (chroma < 48) & (hue > 25) & (hue < 80)
    lab[..., 1] = np.where(skin, -2.0, a)
    lab[..., 2] = np.where(skin, -9.0, b)
    return _lab_to_srgb(lab)


# --------------------------------------------------------------------------- summary
def load_rgb(data: bytes) -> np.ndarray:
    """Decode to RGB uint8. Raises ValueError on anything unusable (caller fails closed)."""
    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.width * im.height > MAX_SOURCE_PIXELS:
                raise ValueError("source image too large")
            im = ImageOps.exif_transpose(im)
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                rgba = im.convert("RGBA")
                bg = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
                bg.alpha_composite(rgba)
                im = bg
            return np.asarray(im.convert("RGB"), dtype=np.uint8)
    except ValueError:
        raise
    except Exception as exc:  # Pillow raises many types
        raise ValueError(f"cannot decode image: {exc}") from exc


def _cell_means(rgb: np.ndarray, cols: int, rows: int) -> np.ndarray:
    h, w = rgb.shape[:2]
    if w < cols or h < rows:
        raise ValueError("source image smaller than grid")
    xs = np.linspace(0, w, cols + 1).astype(int)
    ys = np.linspace(0, h, rows + 1).astype(int)
    out = np.zeros((rows, cols, 3), dtype=np.uint8)
    for r in range(rows):
        for c in range(cols):
            cell = rgb[ys[r] : ys[r + 1], xs[c] : xs[c + 1]].reshape(-1, 3)
            # integer arithmetic: result does not depend on pixel order
            total = cell.sum(axis=0, dtype=np.int64)
            out[r, c] = (total + len(cell) // 2) // len(cell)
    return out


def _palette(rgb: np.ndarray, k: int, iterations: int = 20) -> tuple[np.ndarray, np.ndarray]:
    """Weighted k-means in CIELAB over a 5-bit colour histogram.

    Working on the histogram makes the result deterministic, independent of pixel
    order, and fast (at most 32768 points whatever the image size).
    """
    q = (rgb >> 3).astype(np.int32).reshape(-1, 3)
    codes = (q[:, 0] << 10) | (q[:, 1] << 5) | q[:, 2]
    counts = np.bincount(codes, minlength=32768)
    used = np.nonzero(counts)[0]
    w = counts[used].astype(np.float64)
    cols = np.stack([(used >> 10) & 31, (used >> 5) & 31, used & 31], axis=1) * 8 + 4
    lab = _srgb_to_lab(cols)
    k = min(k, len(used))

    # deterministic init: most frequent colour, then "far and frequent" colours
    centers = [lab[int(np.argmax(w))]]
    d2 = ((lab - centers[0]) ** 2).sum(axis=1)
    for _ in range(1, k):
        idx = int(np.argmax(d2 * np.sqrt(w)))
        centers.append(lab[idx])
        d2 = np.minimum(d2, ((lab - lab[idx]) ** 2).sum(axis=1))
    centers = np.array(centers)

    for _ in range(iterations):
        label = ((lab[:, None, :] - centers[None]) ** 2).sum(axis=2).argmin(axis=1)
        for i in range(k):
            m = label == i
            if m.any():
                centers[i] = np.average(lab[m], axis=0, weights=w[m])

    label = ((lab[:, None, :] - centers[None]) ** 2).sum(axis=2).argmin(axis=1)
    pal, weight = [], []
    for i in range(k):
        m = label == i
        if not m.any():
            continue
        pal.append(np.average(cols[m], axis=0, weights=w[m]))
        weight.append(w[m].sum())
    weight_arr = np.array(weight) / np.sum(weight)
    order = np.argsort(-weight_arr, kind="stable")
    return np.clip(np.rint(np.array(pal)[order]), 0, 255).astype(np.uint8), weight_arr[order]


def summarize(
    data: bytes,
    level: int = 3,
    *,
    mute_skin: bool = False,
    strength: Optional[int] = None,
) -> CoverSummary:
    rgb = load_rgb(data)
    if strength is not None:
        h, w = rgb.shape[:2]
        if w < 4 or h < 6:
            raise ValueError("source image smaller than grid")
        cols, rows = grid_for_strength(strength)
        cols = min(cols, w)
        rows = min(rows, h)
    else:
        cols, rows = LEVEL_GRIDS[min(max(level, 1), 3)]
    pal, weights = _palette(rgb, PALETTE_SIZE)
    grid = _cell_means(rgb, cols, rows)
    if mute_skin:
        grid, pal = neutralize_skin(grid), neutralize_skin(pal)
    return CoverSummary(grid=grid, palette=pal, weights=weights)


# --------------------------------------------------------------------------- render
def _upsample(grid: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    return np.asarray(Image.fromarray(grid, "RGB").resize(size, Image.Resampling.BICUBIC), dtype=np.float64)


def _value_noise(rng: np.random.Generator, size: tuple[int, int], cells: tuple[int, int]) -> np.ndarray:
    small = (rng.random((cells[1], cells[0])) * 255).astype(np.uint8)
    big = Image.fromarray(small, "L").resize(size, Image.Resampling.BICUBIC)
    return np.asarray(big, dtype=np.float64) / 127.5 - 1.0


def _render_cutout(s: CoverSummary, size: tuple[int, int]) -> Image.Image:
    """Paper cut-out poster: the k-means look, produced from the tiny grid only."""
    w, h = size[0] * 2, size[1] * 2  # supersample for anti-aliased edges
    rows, cols = s.grid.shape[:2]
    field = _upsample(s.grid, (w, h))
    rng = np.random.default_rng(s.seed())
    yy, xx = np.mgrid[0:h, 0:w]
    warp = 0.08 if cols >= 24 else (0.22 if cols >= 12 else 0.55)
    amp_x, amp_y = w / cols * warp, h / rows * warp
    sx = np.clip(xx + _value_noise(rng, (w, h), (cols + 1, rows + 1)) * amp_x, 0, w - 1).astype(int)
    sy = np.clip(yy + _value_noise(rng, (w, h), (cols + 1, rows + 1)) * amp_y, 0, h - 1).astype(int)
    warped = _srgb_to_lab(field[sy, sx])
    pal_lab = _srgb_to_lab(s.palette)
    dist = np.stack([((warped - p) ** 2).sum(axis=2) for p in pal_lab])
    flat = s.palette[dist.argmin(axis=0)]
    # keep a little of the continuous field so near-identical palette regions stay readable
    mixed = np.rint(flat * 0.8 + field[sy, sx] * 0.2).astype(np.uint8)
    return Image.fromarray(mixed, "RGB").resize(size, Image.Resampling.LANCZOS)


def _render_mesh(s: CoverSummary, size: tuple[int, int]) -> Image.Image:
    img = Image.fromarray(np.clip(_upsample(s.grid, size), 0, 255).astype(np.uint8), "RGB")
    radius = max(1.5, size[0] / (s.grid.shape[1] * 4))
    return img.filter(ImageFilter.GaussianBlur(radius=radius))


def _render_mosaic(s: CoverSummary, size: tuple[int, int]) -> Image.Image:
    """Stained-glass: jittered Voronoi cells coloured from the tiny grid."""
    w, h = size
    rows, cols = s.grid.shape[:2]
    rng = np.random.default_rng(s.seed())
    gx, gy = min(cols * 3, 36), min(rows * 3, 54)
    px = (np.arange(gx)[None, :] + rng.uniform(0.1, 0.9, (gy, gx))) * w / gx
    py = (np.arange(gy)[:, None] + rng.uniform(0.1, 0.9, (gy, gx))) * h / gy
    pts = np.stack([px.ravel(), py.ravel()], axis=1)
    field = _upsample(s.grid, size)
    colours = field[pts[:, 1].astype(int).clip(0, h - 1), pts[:, 0].astype(int).clip(0, w - 1)]
    colours = np.clip(colours + rng.normal(0, 7, (len(pts), 1)), 0, 255)
    yy, xx = np.mgrid[0:h, 0:w]
    pixels = np.stack([xx.ravel(), yy.ravel()], axis=1)
    d, idx = KDTree(pts).query(pixels, k=2)
    out = colours[idx[:, 0]]
    out[(d[:, 1] - d[:, 0]) < 1.6] *= 0.45  # lead lines
    return Image.fromarray(out.reshape(h, w, 3).astype(np.uint8), "RGB")


def _render_bands(s: CoverSummary, size: tuple[int, int]) -> Image.Image:
    """Palette proportions only: no spatial information from the source at all."""
    w, h = size
    out = np.zeros((h, w, 3), dtype=np.uint8)
    edges = np.rint(np.concatenate([[0], np.cumsum(s.weights)]) * h).astype(int)
    for i, colour in enumerate(s.palette):
        out[edges[i] : edges[i + 1]] = colour
    return Image.fromarray(out, "RGB")


_RENDERERS = {"cutout": _render_cutout, "mesh": _render_mesh, "mosaic": _render_mosaic, "bands": _render_bands}


def render(summary: CoverSummary, style: Style = "cutout", size: tuple[int, int] = OUTPUT_SIZE) -> Image.Image:
    return _RENDERERS[style](summary, size)


def abstract_cover(
    data: bytes,
    level: int = 3,
    style: Style = "cutout",
    size: tuple[int, int] = OUTPUT_SIZE,
    *,
    mute_skin: bool = False,
    strength: Optional[int] = None,
) -> bytes:
    """Main entry point. Returns WebP bytes. Raises ValueError: never return the source on failure."""
    if style not in STYLES:
        raise ValueError(f"unknown style: {style}")
    if strength is not None:
        clamped = min(max(strength, MIN_STRENGTH), MAX_STRENGTH)
        if clamped >= MAX_STRENGTH:
            style = "bands"
            summary = summarize(data, 3, mute_skin=mute_skin)
        else:
            summary = summarize(data, level, mute_skin=mute_skin, strength=clamped)
        img = render(summary, style, size)
    else:
        if level >= MAX_LEVEL:
            style, level = "bands", 3
        img = render(summarize(data, level, mute_skin=mute_skin), style, size)
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=90, method=4)
    return buf.getvalue()
