"""Safety and behaviour tests for cover_abstraction.

The key test is `test_output_ignores_anything_inside_a_cell`: shuffling pixels
inside every grid cell destroys every shape smaller than a cell while keeping the
colour statistics. If the output is byte-identical, those shapes cannot reach it.
"""

import io

import numpy as np
import pytest
from PIL import Image, ImageDraw

from backend.services import cover_abstraction as ca

LEVELS = (1, 2, 3)


def _png(arr: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, "PNG")
    return buf.getvalue()


def _fixture(width: int = 480, height: int = 720) -> np.ndarray:
    """Synthetic cover with hard edges and fine detail. No real artwork."""
    img = Image.new("RGB", (width, height), (90, 60, 140))
    d = ImageDraw.Draw(img)
    d.rectangle([0, height // 2, width, height], fill=(200, 60, 70))
    d.ellipse(
        [width // 4, height // 5, 3 * width // 4, 3 * height // 5], fill=(240, 205, 180), outline=(0, 0, 0), width=6
    )
    for x in range(0, width, 12):
        d.line([(x, 0), (x, height // 8)], fill=(250, 250, 250), width=3)
    d.rectangle([40, height - 130, width - 40, height - 50], fill=(30, 200, 120))
    return np.asarray(img)


def _shuffle_within_cells(arr: np.ndarray, cols: int, rows: int) -> np.ndarray:
    rng = np.random.default_rng(0)
    out = arr.copy()
    h, w = arr.shape[:2]
    xs = np.linspace(0, w, cols + 1).astype(int)
    ys = np.linspace(0, h, rows + 1).astype(int)
    for r in range(rows):
        for c in range(cols):
            cell = out[ys[r] : ys[r + 1], xs[c] : xs[c + 1]]
            flat = cell.reshape(-1, 3)
            cell[...] = flat[rng.permutation(len(flat))].reshape(cell.shape)
    return out


@pytest.mark.parametrize("style", ca.STYLES)
@pytest.mark.parametrize("level", LEVELS)
def test_output_ignores_anything_inside_a_cell(style, level):
    original = _fixture()
    scrambled = _shuffle_within_cells(original, *ca.LEVEL_GRIDS[level])
    assert not np.array_equal(original, scrambled)
    assert ca.abstract_cover(_png(original), level, style) == ca.abstract_cover(_png(scrambled), level, style)


@pytest.mark.parametrize("style", ca.STYLES)
def test_deterministic_format_and_size(style):
    data = _png(_fixture())
    first = ca.abstract_cover(data, 2, style)
    assert first == ca.abstract_cover(data, 2, style)
    with Image.open(io.BytesIO(first)) as out:
        assert out.format == "WEBP"
        assert out.size == ca.OUTPUT_SIZE


def test_level_4_has_no_spatial_information():
    original = _fixture()
    flat = original.reshape(-1, 3)
    noise = flat[np.random.default_rng(1).permutation(len(flat))].reshape(original.shape)
    assert ca.abstract_cover(_png(original), 4) == ca.abstract_cover(_png(noise), 4)


@pytest.mark.parametrize("level", LEVELS)
def test_grid_is_as_small_as_declared(level):
    summary = ca.summarize(_png(_fixture()), level)
    cols, rows = ca.LEVEL_GRIDS[level]
    assert summary.grid.shape == (rows, cols, 3)
    assert 1 <= len(summary.palette) <= ca.PALETTE_SIZE
    assert summary.weights.sum() == pytest.approx(1.0)


def _edge_correlation(a: bytes, b: bytes) -> float:
    def edges(data):
        with Image.open(io.BytesIO(data)) as im:
            g = np.asarray(im.convert("L").resize((128, 192)), dtype=np.float64)
        gy, gx = np.gradient(g)
        return np.hypot(gx, gy).ravel()

    return float(np.corrcoef(edges(a), edges(b))[0, 1])


@pytest.mark.parametrize("level", LEVELS)
def test_cutout_does_not_keep_source_edges(level):
    data = _png(_fixture())
    assert abs(_edge_correlation(data, ca.abstract_cover(data, level, "cutout"))) < 0.25


def test_mute_skin_removes_skin_hue_only():
    colours = np.array([[240, 205, 180], [190, 130, 95], [30, 200, 120], [40, 60, 200]], dtype=np.uint8)
    out = ca.neutralize_skin(colours).astype(int)
    assert out[0, 2] >= out[0, 0] and out[1, 2] >= out[1, 0]  # no longer warm
    assert np.abs(out[2:] - colours[2:].astype(int)).max() <= 2


@pytest.mark.parametrize("mode", ["L", "RGBA", "P"])
def test_accepts_common_modes(mode):
    buf = io.BytesIO()
    Image.fromarray(_fixture()).convert(mode).save(buf, "PNG")
    assert ca.abstract_cover(buf.getvalue(), 3)


@pytest.mark.parametrize("bad", [b"", b"not an image", b"\x89PNG\r\n\x1a\nbroken"])
def test_bad_input_raises_instead_of_passing_through(bad):
    with pytest.raises(ValueError):
        ca.abstract_cover(bad)


def test_tiny_image_raises():
    with pytest.raises(ValueError):
        ca.abstract_cover(_png(np.zeros((3, 3, 3), dtype=np.uint8)), 1)


def test_unknown_style_raises():
    with pytest.raises(ValueError):
        ca.abstract_cover(_png(_fixture()), 2, "original")  # type: ignore[arg-type]


def test_preview_covers_script_generates_sheet(tmp_path):
    import subprocess
    import sys
    from pathlib import Path

    covers_dir = tmp_path / "covers"
    covers_dir.mkdir()
    Image.fromarray(_fixture(240, 360)).save(covers_dir / "synthetic.png")
    out_path = tmp_path / "sheet.png"
    script_path = Path(__file__).resolve().parents[2] / "scripts" / "preview_covers.py"

    proc = subprocess.run(
        [sys.executable, str(script_path), str(covers_dir), str(out_path), "--hide-original", "--mute-skin"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    assert out_path.is_file()
    with Image.open(out_path) as sheet:
        # 6 variant columns (no original column) of 200px width + 7 * 10px padding
        assert sheet.width == 10 + 6 * (200 + 10)
        assert sheet.height == 28 + 310 + 10


def test_level_1_grid_and_algo_version():
    assert ca.ALGO_VERSION == "3"
    assert ca.LEVEL_GRIDS == {1: (12, 18), 2: (6, 9), 3: (4, 6)}
    data = _png(_fixture())
    level_1 = ca.abstract_cover(data, 1, "cutout")
    assert level_1 != ca.abstract_cover(data, 2, "cutout")
    assert level_1 != ca.abstract_cover(data, 3, "cutout")


@pytest.mark.parametrize("style", ca.STYLES)
@pytest.mark.parametrize("strength", (1, 15, 35, 65, 95))
def test_strength_slider_ignores_anything_inside_a_cell(style, strength):
    original = _fixture()
    cols, rows = ca.grid_for_strength(strength)
    scrambled = _shuffle_within_cells(original, cols, rows)
    assert not np.array_equal(original, scrambled)
    assert ca.abstract_cover(_png(original), 1, style, strength=strength) == ca.abstract_cover(
        _png(scrambled), 1, style, strength=strength
    )


def test_strength_100_has_no_spatial_information():
    original = _fixture()
    flat = original.reshape(-1, 3)
    noise = flat[np.random.default_rng(2).permutation(len(flat))].reshape(original.shape)
    assert ca.abstract_cover(_png(original), 1, "mesh", strength=100) == ca.abstract_cover(
        _png(noise), 1, "cutout", strength=100
    )


def test_strength_grid_monotonic_and_clamping():
    grids = [ca.grid_for_strength(s) for s in (1, 15, 35, 65, 85, 99)]
    cols_seq = [c for c, _ in grids]
    rows_seq = [r for _, r in grids]
    assert cols_seq == sorted(cols_seq, reverse=True)
    assert rows_seq == sorted(rows_seq, reverse=True)
    assert cols_seq[0] > cols_seq[-1]
    data = _png(_fixture())
    clamped = ca.abstract_cover(data, 1, "mesh", strength=0)
    assert clamped != data
    assert clamped == ca.abstract_cover(data, 1, "mesh", strength=1)
