"""Deterministic synthetic manga page & library generators (11 §3).

Never commits copyrighted manga images; all fixtures are procedurally rendered.
"""

from __future__ import annotations

import io
import math
import random
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from backend.tests.fixtures.semantic.groundtruth import GroundTruth

KINDS = [
    "story_5panel",
    "story_splash",
    "story_color",
    "spread",
    "blank_white",
    "blank_black",
    "near_blank_noise",
    "credit_page",
    "tl_note_page",
    "cover_like",
    "fanart_like",
    "long_strip",
    "banner",
    "tiny_page",
    "corrupt_bytes",
    "bomb_dims",
    "screentone_panel",
    "speedlines_panel",
    "bubble_gallery",
    "characters_scene",
    "mock_sim_512",
]


def _load_font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    for candidate in ("DejaVuSans.ttf", "arial.ttf", "C:/Windows/Fonts/arial.ttf"):
        try:
            return ImageFont.truetype(candidate, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


def _encode_png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", compress_level=6, optimize=False)
    return buf.getvalue()


def _norm_box(x1: int, y1: int, x2: int, y2: int, w: int, h: int) -> list[float]:
    return [round(x1 / w, 6), round(y1 / h, 6), round(x2 / w, 6), round(y2 / h, 6)]


def make_page(
    kind: str,
    *,
    seed: int = 42,
    size: tuple[int, int] = (1120, 1600),
    direction: str = "rtl",
    **opts: Any,
) -> tuple[Image.Image, bytes, GroundTruth]:
    """Generate a deterministic `(PIL.Image, encoded_bytes, GroundTruth)` tuple."""
    if kind not in KINDS:
        raise ValueError(f"Unknown synthetic page kind: {kind}")

    rng = random.Random(seed)
    np_rng = np.random.default_rng(seed)
    w, h = size
    font_md = _load_font(26)
    font_lg = _load_font(44)
    font_sm = _load_font(20)

    if kind == "blank_white":
        img = Image.new("L", (w, h), color=255)
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_BLANK", is_junk=True, junk_kind="blank"),
        )

    if kind == "blank_black":
        img = Image.new("L", (w, h), color=0)
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_BLANK", is_junk=True, junk_kind="blank"),
        )

    if kind == "near_blank_noise":
        arr = np.clip(232 + np_rng.integers(-6, 7, size=(h, w)), 0, 255).astype(np.uint8)
        img = Image.fromarray(arr, mode="L")
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="REVIEW", is_junk=False, junk_kind="low_info"),
        )

    if kind == "tiny_page":
        img = Image.new("L", (240, 320), color=240)
        draw = ImageDraw.Draw(img)
        draw.rectangle([20, 20, 220, 300], outline=0, width=3)
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_TOO_SMALL", is_junk=True, junk_kind="too_small"),
        )

    if kind == "long_strip":
        sw, sh = 400, 2400
        img = Image.new("L", (sw, sh), color=248)
        draw = ImageDraw.Draw(img)
        for y in range(60, sh - 200, 500):
            draw.rectangle([30, y, sw - 30, y + 400], outline=0, width=4)
        return (
            img,
            _encode_png(img),
            GroundTruth(
                kind=kind,
                expected_status="EXCLUDED_UNSUPPORTED_FORMAT",
                is_junk=True,
                junk_kind="long_strip",
                flags=["LONG_STRIP"],
            ),
        )

    if kind == "banner":
        bw, bh = 1600, 400
        img = Image.new("L", (bw, bh), color=245)
        draw = ImageDraw.Draw(img)
        draw.rectangle([30, 30, bw - 30, bh - 30], outline=0, width=4)
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_UNSUPPORTED_FORMAT", is_junk=True, junk_kind="banner"),
        )

    if kind == "corrupt_bytes":
        img = Image.new("L", (64, 64), color=128)
        raw = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01corrupt_truncated_stream"
        return img, raw, GroundTruth(kind=kind, expected_status="EXCLUDED_CORRUPT", is_junk=True, junk_kind="corrupt")

    if kind == "bomb_dims":
        # Valid small placeholder PIL + synthetic minimal PNG header claiming huge dimensions (20000x20000)
        img = Image.new("L", (64, 64), color=255)
        import struct
        import zlib

        def _chunk(tag: bytes, data: bytes) -> bytes:
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

        ihdr = struct.pack(">IIBBBBB", 20000, 20000, 8, 0, 0, 0, 0)
        raw = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IEND", b"")
        return img, raw, GroundTruth(kind=kind, expected_status="EXCLUDED_CORRUPT", is_junk=True, junk_kind="bomb")

    if kind == "mock_sim_512":
        # Exact oracle per 06 §2.4 & 11 §3: 512x512 = 262144 px; 5.49% solid ink (~14392 px); 15.26% 4x4 25%-dot screentone (~40000 px); 3px border
        sz = 512
        arr = np.full((sz, sz), 255, dtype=np.uint8)
        # 3px outer border
        arr[:3, :] = 0
        arr[-3:, :] = 0
        arr[:, :3] = 0
        arr[:, -3:] = 0
        # Solid ink block: 120x120 = 14400 px -> 14400 / 262144 = 0.0549316
        arr[40:160, 40:160] = 10
        solid_mask = np.zeros((sz, sz), dtype=bool)
        solid_mask[40:160, 40:160] = True
        # Screentone region: 200x200 = 40000 px -> 40000 / 262144 = 0.152588, 4x4 periodic dot grid (25% dark)
        tone_region = np.zeros((sz, sz), dtype=bool)
        tone_region[240:440, 240:440] = True
        yy, xx = np.mgrid[0:sz, 0:sz]
        dots = ((yy % 4) < 2) & ((xx % 4) < 2) & tone_region
        arr[dots] = 20
        img = Image.fromarray(arr, mode="L")
        return (
            img,
            _encode_png(img),
            GroundTruth(
                kind=kind,
                expected_status="ELIGIBLE",
                panels=[{"panel_id": "p0", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]}],
                ink_ratio=float(solid_mask.mean()),
                tone_mask=tone_region,
            ),
        )

    if kind == "story_splash":
        img = Image.new("L", (w, h), color=250)
        draw = ImageDraw.Draw(img)
        draw.rectangle([40, 40, w - 40, h - 40], outline=0, width=6)
        for i in range(60):
            ang = (i / 60.0) * math.pi * 2.0
            cx, cy = w // 2, h // 2
            x1 = cx + int(math.cos(ang) * 140)
            y1 = cy + int(math.sin(ang) * 140)
            x2 = cx + int(math.cos(ang) * 520)
            y2 = cy + int(math.sin(ang) * 700)
            draw.line([x1, y1, x2, y2], fill=20, width=3)
        draw.ellipse([w // 2 - 140, h // 2 - 180, w // 2 + 140, h // 2 + 180], fill=30, outline=0, width=4)
        return (
            img,
            _encode_png(img),
            GroundTruth(
                kind=kind,
                expected_status="ELIGIBLE",
                panels=[{"panel_id": "p0", "order": 0, "bbox": _norm_box(40, 40, w - 40, h - 40, w, h)}],
                flags=["SPLASH_PAGE"],
            ),
        )

    if kind == "story_color":
        img = Image.new("RGB", (w, h), color=(240, 235, 220))
        draw = ImageDraw.Draw(img)
        boxes = [
            (60, 60, w // 2 - 20, h // 2 - 20),
            (w // 2 + 20, 60, w - 60, h // 2 - 20),
            (60, h // 2 + 20, w - 60, h - 60),
        ]
        colors = [(220, 90, 70), (60, 150, 220), (70, 180, 110)]
        panels = []
        for idx, ((x1, y1, x2, y2), col) in enumerate(zip(boxes, colors, strict=True)):
            draw.rectangle([x1, y1, x2, y2], fill=col, outline=(10, 10, 10), width=5)
            panels.append({"panel_id": f"p{idx}", "order": idx, "bbox": _norm_box(x1, y1, x2, y2, w, h)})
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="ELIGIBLE", panels=panels, flags=["COLOR_PAGE"]),
        )

    if kind == "spread":
        sw, sh = 2240, 1600
        img = Image.new("L", (sw, sh), color=250)
        draw = ImageDraw.Draw(img)
        boxes = [(60, 60, 1080, 760), (1160, 60, 2180, 760), (60, 820, 1080, 1540), (1160, 820, 2180, 1540)]
        panels = []
        for idx, (x1, y1, x2, y2) in enumerate(boxes):
            draw.rectangle([x1, y1, x2, y2], outline=0, width=5)
            draw.ellipse([x1 + 100, y1 + 80, x1 + 360, y1 + 220], fill=255, outline=0, width=3)
            draw.text((x1 + 135, y1 + 135), "LOOK OUT!", fill=0, font=font_md)
            panels.append({"panel_id": f"p{idx}", "order": idx, "bbox": _norm_box(x1, y1, x2, y2, sw, sh)})
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="ELIGIBLE", panels=panels, flags=["NATIVE_SPREAD"]),
        )

    if kind == "credit_page":
        img = Image.new("L", (w, h), color=245)
        draw = ImageDraw.Draw(img)
        lines = [
            "SCANLATION GROUP CREDITS",
            "Translator: Alice",
            "Proofreader: Bob",
            "Typesetter: Carol",
            "Redrawer: Dave",
            "Cleaner: Eve",
            "WE ARE HIRING! Join our Discord:",
            "https://discord.gg/manga-example",
            "Support us on patreon.com/example",
        ]
        y = 140
        for line in lines:
            draw.text((140, y), line, fill=10, font=font_lg if y == 140 else font_md)
            y += 90
        # Fake QR code grid
        for r in range(8):
            for c in range(8):
                if (r + c + rng.randint(0, 1)) % 2 == 0:
                    draw.rectangle([420 + c * 28, 1050 + r * 28, 444 + c * 28, 1074 + r * 28], fill=0)
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_JUNK_CREDIT", is_junk=True, junk_kind="credit"),
        )

    if kind == "tl_note_page":
        img = Image.new("L", (w, h), color=252)
        draw = ImageDraw.Draw(img)
        draw.text((120, 140), "Translator's Note & Afterword", fill=0, font=font_lg)
        for idx in range(10):
            draw.text(
                (120, 260 + idx * 75),
                f"TL Note {idx + 1}: This idiom refers to a traditional festival and break next week.",
                fill=20,
                font=font_md,
            )
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_JUNK_TL_NOTE", is_junk=True, junk_kind="tl_note"),
        )

    if kind == "cover_like":
        img = Image.new("RGB", (w, h), color=(35, 45, 70))
        draw = ImageDraw.Draw(img)
        draw.rectangle([80, 80, w - 80, h - 80], outline=(240, 200, 80), width=8)
        draw.text((180, 180), "VOLUME 12 COVER", fill=(255, 220, 100), font=font_lg)
        draw.ellipse([320, 420, 800, 1180], fill=(210, 90, 80))
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_NON_NARRATIVE_COVER", is_junk=True, junk_kind="cover"),
        )

    if kind == "fanart_like":
        img = Image.new("RGB", (w, h), color=(230, 240, 250))
        draw = ImageDraw.Draw(img)
        draw.ellipse([260, 260, w - 260, h - 260], fill=(120, 160, 220), outline=(20, 20, 40), width=5)
        return (
            img,
            _encode_png(img),
            GroundTruth(kind=kind, expected_status="EXCLUDED_FANART_MEME", is_junk=True, junk_kind="fanart"),
        )

    if kind == "screentone_panel":
        sz = 512
        dot_pitch = int(opts.get("dot_pitch", 6))
        density = float(opts.get("density", 0.35))
        arr = np.full((sz, sz), 255, dtype=np.uint8)
        arr[:4, :] = 0
        arr[-4:, :] = 0
        arr[:, :4] = 0
        arr[:, -4:] = 0
        yy, xx = np.mgrid[0:sz, 0:sz]
        thresh = max(1, int(round(dot_pitch * math.sqrt(density))))
        dots = ((yy % dot_pitch) < thresh) & ((xx % dot_pitch) < thresh)
        arr[dots] = 30
        img = Image.fromarray(arr, mode="L")
        return (
            img,
            _encode_png(img),
            GroundTruth(
                kind=kind,
                expected_status="ELIGIBLE",
                panels=[{"panel_id": "p0", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]}],
            ),
        )

    if kind == "speedlines_panel":
        sz = 512
        sl_kind = opts.get("sl_kind", "radial")
        img = Image.new("L", (sz, sz), color=255)
        draw = ImageDraw.Draw(img)
        draw.rectangle([2, 2, sz - 3, sz - 3], outline=0, width=4)
        if sl_kind == "parallel":
            for y in range(20, sz - 20, 14):
                draw.line([16, y, sz - 16, y], fill=0, width=3)
        else:
            cx, cy = sz // 2, sz // 2
            for i in range(48):
                ang = (i / 48.0) * math.pi * 2.0
                draw.line(
                    [
                        cx + int(math.cos(ang) * 40),
                        cy + int(math.sin(ang) * 40),
                        cx + int(math.cos(ang) * 240),
                        cy + int(math.sin(ang) * 240),
                    ],
                    fill=0,
                    width=2,
                )
        return (
            img,
            _encode_png(img),
            GroundTruth(
                kind=kind,
                expected_status="ELIGIBLE",
                panels=[{"panel_id": "p0", "order": 0, "bbox": [0.0, 0.0, 1.0, 1.0]}],
            ),
        )

    if kind == "bubble_gallery":
        img = Image.new("L", (1024, 1024), color=255)
        draw = ImageDraw.Draw(img)
        # NORMAL ellipse
        draw.ellipse([60, 60, 360, 240], outline=0, width=4)
        # SHOUT spiky star
        pts = []
        cx, cy = 700, 180
        for i in range(24):
            r = 140 if i % 2 == 0 else 75
            ang = (i / 24.0) * math.pi * 2.0
            pts.append((cx + int(math.cos(ang) * r), cy + int(math.sin(ang) * r)))
        draw.polygon(pts, outline=0, width=4)
        # NARRATION rectangle
        draw.rectangle([60, 600, 420, 820], outline=0, width=4)
        balloons = [
            {"balloon_id": "b0", "class": "NORMAL", "bbox": [60 / 1024, 60 / 1024, 360 / 1024, 240 / 1024]},
            {"balloon_id": "b1", "class": "SHOUT", "bbox": [560 / 1024, 40 / 1024, 840 / 1024, 320 / 1024]},
            {"balloon_id": "b2", "class": "NARRATION_BOX", "bbox": [60 / 1024, 600 / 1024, 420 / 1024, 820 / 1024]},
        ]
        return img, _encode_png(img), GroundTruth(kind=kind, expected_status="ELIGIBLE", balloons=balloons)

    if kind == "characters_scene":
        n_chars = int(opts.get("n", 3))
        img = Image.new("L", (w, h), color=248)
        draw = ImageDraw.Draw(img)
        draw.rectangle([40, 40, w - 40, h - 40], outline=0, width=5)
        entities = []
        step = (w - 160) // max(1, n_chars)
        for idx in range(n_chars):
            x0 = 100 + idx * step
            shade = 40 + idx * 55
            face_box = [x0 + 30, 360, x0 + 150, 480]
            body_box = [x0, 340, x0 + 180, 920]
            draw.rectangle(body_box, fill=shade, outline=0, width=4)
            draw.ellipse(face_box, fill=235, outline=0, width=4)
            entities.append(
                {
                    "entity_id": f"e{idx}",
                    "panel_id": "p0",
                    "face_bbox": _norm_box(*face_box, w, h),
                    "body_bbox": _norm_box(*body_box, w, h),
                }
            )
        return (
            img,
            _encode_png(img),
            GroundTruth(
                kind=kind,
                expected_status="ELIGIBLE",
                panels=[{"panel_id": "p0", "order": 0, "bbox": _norm_box(40, 40, w - 40, h - 40, w, h)}],
                entities=entities,
            ),
        )

    # Default: story_5panel (RTL 2-row + bottom layout, dialogue + Vietnamese diacritics + SFX)
    img = Image.new("L", (w, h), color=250)
    draw = ImageDraw.Draw(img)
    raw_boxes = [
        (580, 50, 1070, 520),  # p0 (top-right in RTL)
        (50, 50, 540, 520),  # p1 (top-left)
        (580, 560, 1070, 1040),  # p2 (mid-right)
        (50, 560, 540, 1040),  # p3 (mid-left)
        (50, 1080, 1070, 1550),  # p4 (bottom wide)
    ]
    if direction == "ltr":
        raw_boxes = [raw_boxes[1], raw_boxes[0], raw_boxes[3], raw_boxes[2], raw_boxes[4]]

    dialogues = [
        "WE HAVE TO GO NOW!",
        "Không thể nào! Đợi đã!",
        "Watch out behind you!",
        "I will protect this city.",
        "TO BE CONTINUED...",
    ]
    panels: list[dict[str, Any]] = []
    balloons: list[dict[str, Any]] = []
    texts: list[dict[str, Any]] = []
    for idx, ((x1, y1, x2, y2), line) in enumerate(zip(raw_boxes, dialogues, strict=True)):
        draw.rectangle([x1, y1, x2, y2], fill=242, outline=0, width=6)
        # Draw figure silhouette inside panel
        draw.rectangle([x1 + 40, y2 - 220, x1 + 150, y2 - 30], fill=90, outline=0, width=3)
        draw.ellipse([x1 + 55, y2 - 300, x1 + 135, y2 - 220], fill=210, outline=0, width=3)
        # Speech balloon + tail
        bx1, by1, bx2, by2 = x1 + 160, y1 + 35, x2 - 25, y1 + 190
        draw.ellipse([bx1, by1, bx2, by2], fill=255, outline=0, width=4)
        draw.polygon([(bx1 + 30, by2 - 5), (bx1 - 15, by2 + 45), (bx1 + 70, by2)], fill=255, outline=0)
        draw.text((bx1 + 24, by1 + 58), line, fill=0, font=font_sm)
        panels.append({"panel_id": f"p{idx}", "order": idx, "bbox": _norm_box(x1, y1, x2, y2, w, h)})
        balloons.append(
            {
                "balloon_id": f"b{idx}",
                "panel_id": f"p{idx}",
                "bbox": _norm_box(bx1, by1, bx2, by2, w, h),
                "tail_tip": [round((bx1 - 15) / w, 6), round((by2 + 45) / h, 6)],
                "class": "NORMAL",
            }
        )
        texts.append(
            {
                "text_id": f"t{idx}",
                "panel_id": f"p{idx}",
                "balloon_id": f"b{idx}",
                "bbox": _norm_box(bx1 + 16, by1 + 40, bx2 - 16, by2 - 40, w, h),
                "string": line,
                "role": "dialogue",
            }
        )

    return (
        img,
        _encode_png(img),
        GroundTruth(kind=kind, expected_status="ELIGIBLE", panels=panels, balloons=balloons, texts=texts),
    )


def make_library(
    n_manga: int = 3,
    chapters: int = 5,
    pages: int = 20,
    *,
    seed: int = 42,
) -> dict[str, Any]:
    """Build a synthetic multi-manga library with repeated edge credits, duplicates, blanks, and story pages."""
    mangas: list[dict[str, Any]] = []
    chap_docs: list[dict[str, Any]] = []
    page_records: list[dict[str, Any]] = []

    for m_idx in range(n_manga):
        manga_id = f"m-syn-{m_idx + 1}"
        mangas.append({"_id": manga_id, "title": f"Synthetic Manga {m_idx + 1}", "original_language": "ja"})
        for c_idx in range(chapters):
            chapter_id = f"c-syn-{m_idx + 1}-{c_idx + 1}"
            chap_pages: list[dict[str, Any]] = []
            for p_idx in range(pages):
                page_num = p_idx + 1
                page_uid = f"uid-{m_idx + 1}-{c_idx + 1}-{page_num:03d}"
                if page_num == pages:
                    # Repeated scanlation credit at chapter end across all chapters of the manga
                    img, raw, gt = make_page("credit_page", seed=seed + m_idx)
                elif page_num == 1 and c_idx == 0:
                    img, raw, gt = make_page("cover_like", seed=seed + m_idx)
                elif page_num == 2 and c_idx == 1:
                    img, raw, gt = make_page("blank_white", seed=seed)
                elif page_num == 10 and c_idx == 2:
                    img, raw, gt = make_page("story_splash", seed=seed + page_num)
                else:
                    img, raw, gt = make_page("story_5panel", seed=seed + m_idx * 1000 + c_idx * 100 + page_num)

                obj_key = f"pages/{manga_id}/{chapter_id}/{page_num:03d}.png"
                chap_pages.append(
                    {
                        "page_uid": page_uid,
                        "page_number": page_num,
                        "filename": f"{page_num:03d}.png",
                        "object_key": obj_key,
                        "width": img.width,
                        "height": img.height,
                        "file_size": len(raw),
                    }
                )
                page_records.append(
                    {
                        "page_uid": page_uid,
                        "manga_id": manga_id,
                        "chapter_id": chapter_id,
                        "page_number": page_num,
                        "object_key": obj_key,
                        "bytes": raw,
                        "image": img,
                        "groundtruth": gt,
                    }
                )

            chap_docs.append(
                {
                    "_id": chapter_id,
                    "manga_id": manga_id,
                    "chapter_number": str(c_idx + 1),
                    "chapter_numeric": float(c_idx + 1),
                    "volume": "1",
                    "language": "en",
                    "pages_revision": 1,
                    "page_count": len(chap_pages),
                    "pages": chap_pages,
                }
            )

    return {"mangas": mangas, "chapters": chap_docs, "pages": page_records}
