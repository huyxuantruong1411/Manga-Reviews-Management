"""Canonical zero-shot prompt bank & EN/VI scanlation regex lexicon (04 §5.2–5.3).

Prompt modifications affect `prompts_hash` and therefore `config_hash` for Surgical Backfill.
"""

from __future__ import annotations

import hashlib
import re

from backend.services.semantic.store.idempotency import canonical_json

ZEROSHOT_CURATION_PROMPTS: dict[str, list[str]] = {
    "narrative_bw": [
        "a black and white Japanese manga comic page with multiple panels and speech bubbles",
        "monochrome manga storyboard page with ink drawings, screentone shading and dialogue",
        "a sequential narrative manga page showing characters talking inside framed panels",
    ],
    "narrative_color": [
        "a full-color manga comic page with narrative panels and speech balloons",
        "colored comic book story page with sequential action panels",
    ],
    "credit_recruit": [
        "a scanlation group credit page listing translator, cleaner, redrawer and typesetter",
        "a manga fan translation recruitment poster asking to join Discord server",
        "a graphic notice banner with Patreon donation link, QR code and staff credits",
    ],
    "cover_toc_promo": [
        "a Japanese manga magazine cover with bold promotional typography and price tag",
        "a manga volume front cover illustration with title logo and author name",
        "a book table of contents page with chapter list and page numbers",
    ],
    "text_only_tl_note": [
        "a plain white or black text-only page with translator notes and long English paragraphs",
        "an announcement notice screen with pure text and no comic panels",
    ],
    "fanart_meme": [
        "a single standalone anime fanart illustration without comic panels or gutters",
        "an internet meme image or joke edit placed at the end of a manga chapter",
    ],
}

PROMPTS_HASH = hashlib.sha256(canonical_json(ZEROSHOT_CURATION_PROMPTS).encode("utf-8")).hexdigest()

# Scanlation EN + VI regex patterns (04 §5.3)
LEXICON_PATTERNS: dict[str, re.Pattern[str]] = {
    "credit": re.compile(
        r"translator|proofreader|typesetter|redrawer|cleaner|quality\s?check|raw\s+provider|"
        r"scanlation|\bcl/rd\b|\btl:|\bpr:|\bts:|"
        r"nhóm\s+dịch|biên\s+dịch|trình\s+bày|kiểm\s+tra|chỉnh\s+ảnh",
        re.IGNORECASE | re.UNICODE,
    ),
    "recruit": re.compile(
        r"recruiting|we\s+are\s+hiring|staff\s+needed|join\s+our\s+discord|"
        r"looking\s+for\s+(?:jp|kr|cn)\s+translators|tuyển\s+thành\s+viên|tham\s+gia\s+nhóm",
        re.IGNORECASE | re.UNICODE,
    ),
    "donate": re.compile(
        r"discord\.gg/|patreon\.com|ko-fi\.com|paypal\.me|mangadex\.org|"
        r"read\s+first\s+at|do\s+not\s+reupload|ủng\s+hộ|\bdonate\b",
        re.IGNORECASE | re.UNICODE,
    ),
    "note": re.compile(
        r"translator'?s?\s+note|\btl\s+note\b|break\s+next\s+week|on\s+hiatus|"
        r"afterword|lời\s+dịch\s+giả|ghi\s+chú\s+dịch|tạm\s+ngưng",
        re.IGNORECASE | re.UNICODE,
    ),
    "cover_promo": re.compile(
        r"\bvolume\s+\d+|\bcover\b|table\s+of\s+contents|chapter\s+list|mục\s+lục",
        re.IGNORECASE | re.UNICODE,
    ),
}

LEXICON_SATURATION: dict[str, float] = {
    "credit": 2.0,
    "recruit": 2.0,
    "donate": 1.0,
    "note": 1.0,
    "cover_promo": 1.0,
}
