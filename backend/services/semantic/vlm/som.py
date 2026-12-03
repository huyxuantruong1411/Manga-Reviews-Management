"""Set-of-Mark (SoM) image renderer for `vlm.page` (`SF-401`)."""

from __future__ import annotations

import io
from typing import Any

from PIL import Image, ImageDraw


def _to_px(bbox_norm: list[float], w: int, h: int) -> tuple[int, int, int, int]:
    x1 = max(0, min(w - 1, int(float(bbox_norm[0]) * w)))
    y1 = max(0, min(h - 1, int(float(bbox_norm[1]) * h)))
    x2 = max(x1 + 1, min(w, int(float(bbox_norm[2]) * w)))
    y2 = max(y1 + 1, min(h, int(float(bbox_norm[3]) * h)))
    return x1, y1, x2, y2


def _extract_items(bundle: dict[str, Any], *keys: str) -> list[dict[str, Any]]:
    for k in keys:
        val = bundle.get(k)
        if isinstance(val, list) and val:
            return [item for item in val if isinstance(item, dict)]
    return []


def render_som_image(
    image_bytes: bytes,
    bundle_payload: dict[str, Any],
    *,
    max_side: int = 1280,
) -> tuple[bytes, dict[str, str]]:
    """Annotate panels (P*), entities (C*), and bubbles (B*) with high-contrast SoM tags."""
    src_bundle = bundle_payload["bundle"] if isinstance(bundle_payload.get("bundle"), dict) else bundle_payload
    with Image.open(io.BytesIO(image_bytes)) as src:
        img = src.convert("RGB")
    orig_w, orig_h = img.size
    if max(orig_w, orig_h) > max_side:
        scale = max_side / float(max(orig_w, orig_h))
        new_w = max(1, int(round(orig_w * scale)))
        new_h = max(1, int(round(orig_h * scale)))
        img = img.resize((new_w, new_h), Image.Resampling.BICUBIC)
    w, h = img.size
    draw = ImageDraw.Draw(img)

    mark_legend: dict[str, str] = {}

    def _draw_group(
        items: list[dict[str, Any]], prefix: str, id_keys: tuple[str, ...], color: tuple[int, int, int]
    ) -> None:
        for idx, item in enumerate(items, start=1):
            bbox = item.get("bbox_norm") or item.get("bbox")
            if not isinstance(bbox, (list, tuple)) or len(bbox) < 4:
                continue
            mark = f"{prefix}{idx}"
            raw_id = next((item.get(ik) for ik in id_keys if item.get(ik) is not None), mark)
            mark_legend[mark] = str(raw_id)
            x1, y1, x2, y2 = _to_px([float(bbox[i]) for i in range(4)], w, h)
            draw.rectangle([x1, y1, x2, y2], outline=color, width=2)
            label_h = 12
            label_w = max(18, len(mark) * 7 + 4)
            draw.rectangle([x1, y1, min(w, x1 + label_w), min(h, y1 + label_h)], fill=color)
            draw.text((x1 + 2, y1 + 1), mark, fill=(255, 255, 255))

    _draw_group(_extract_items(src_bundle, "panels"), "P", ("panel_id", "id"), (37, 99, 235))
    _draw_group(
        _extract_items(src_bundle, "entities", "characters", "actors"),
        "C",
        ("entity_id", "character_id", "id"),
        (22, 163, 74),
    )
    _draw_group(
        _extract_items(src_bundle, "balloons", "bubbles", "text_regions"),
        "B",
        ("balloon_id", "bubble_id", "id"),
        (234, 88, 12),
    )

    out = io.BytesIO()
    img.save(out, format="JPEG", quality=85)
    return out.getvalue(), mark_legend
