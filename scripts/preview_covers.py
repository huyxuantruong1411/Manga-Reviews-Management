"""Try every censoring level on your own images, offline. No server needed.

    uv run --project backend python scripts/preview_covers.py <folder with images> <output.png> [--hide-original] [--mute-skin]

Needs: numpy, Pillow, scipy (the backend environment already has them).
--hide-original leaves the source column out, so the sheet itself is safe to share.
"""

import argparse
import io
import sys
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.services import cover_abstraction as ca  # noqa: E402

VARIANTS = [
    ("L1 cutout", 1, "cutout"),
    ("L2 cutout", 2, "cutout"),
    ("L3 cutout", 3, "cutout"),
    ("L2 mesh", 2, "mesh"),
    ("L2 mosaic", 2, "mosaic"),
    ("L4 bands", 4, "bands"),
]
CELL = (200, 300)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--hide-original", action="store_true")
    parser.add_argument("--mute-skin", action="store_true")
    parser.add_argument("--limit", type=int, default=12)
    args = parser.parse_args()

    files = sorted(p for p in args.folder.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"})
    files = files[: args.limit]
    if not files:
        raise SystemExit(f"no images in {args.folder}")

    columns = ([] if args.hide_original else [("original", 0, "")]) + VARIANTS
    pad, head = 10, 28
    sheet = Image.new(
        "RGB", (pad + len(columns) * (CELL[0] + pad), head + len(files) * (CELL[1] + pad) + pad), (24, 24, 27)
    )
    draw = ImageDraw.Draw(sheet)
    for c, (label, _, _) in enumerate(columns):
        draw.text((pad + c * (CELL[0] + pad) + 4, 8), label, fill=(240, 240, 240))
    for r, path in enumerate(files):
        data = path.read_bytes()
        for c, (_, level, style) in enumerate(columns):
            try:
                if level == 0:
                    image = Image.open(io.BytesIO(data)).convert("RGB")
                else:
                    image = Image.open(io.BytesIO(ca.abstract_cover(data, level, style, mute_skin=args.mute_skin)))
            except (ValueError, OSError) as exc:
                print(f"skip {path.name}: {exc}")
                break
            sheet.paste(
                image.resize(CELL, Image.Resampling.LANCZOS), (pad + c * (CELL[0] + pad), head + r * (CELL[1] + pad))
            )
    sheet.save(args.output)
    print(f"wrote {args.output} ({len(files)} covers)")


if __name__ == "__main__":
    main()
