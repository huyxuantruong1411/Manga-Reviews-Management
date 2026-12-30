"""Semantic Extraction AI Audit PDF & feature bundle generator.

Produces:
1. Print-optimized A4 HTML + inline SVG report (`render_audit_html`) pairing intact
   original manga pages side-by-side with SVG semantic overlays (`panels`, `balloons`,
   `text_elements`, `entities`), auxiliary layers (`lineart`, `screentone_map`,
   `text_mask`, `clean_art_lite`), and structured stage tables + DQ gate + RAG doc.
2. Dual-mode PDF rendering (`render_audit_pdf_bytes`):
   - Primary: Playwright Chromium inside a dedicated worker thread using an explicit
     `ProactorEventLoop` on Windows (safe under `uvicorn --reload`'s SelectorEventLoop).
   - Fallback: Pure-Python Pillow multi-page A4 PDF renderer when Chromium is absent
     or disabled (e.g. headless CI).
3. Structured external AI audit prompt (`build_ai_audit_prompt_markdown`) and
   deterministic deflated ZIP bundle (`build_audit_zip_bytes`).

Never leaks internal MinIO `object_key` or server filesystem paths.
"""

from __future__ import annotations

import asyncio
import base64
import html
import io
import json
import logging
import os
import statistics
import sys
import tempfile
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from bson import ObjectId
from PIL import Image, ImageDraw, ImageFont

from backend.models.semantic import CoordMode
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_audit_pdf")

RenderEngineChoice = Literal["auto", "playwright", "pillow"]
RenderEngineUsed = Literal["playwright_chromium", "pillow_fallback"]

DEFAULT_OVERLAY_LAYERS: frozenset[str] = frozenset({"panels", "balloons", "text", "entities"})
AUX_LAYER_ORDER: tuple[tuple[str, str], ...] = (
    ("lineart", "Lineart (Nét vẽ)"),
    ("screentone_map", "Screentone Map"),
    ("text_mask", "Text Mask (Mặt nạ chữ)"),
    ("clean_art_lite", "Clean Art (Lite)"),
)
_LARGE_HTML_THRESHOLD_BYTES = 8 * 1024 * 1024


@dataclass(frozen=True)
class AuditPdfOptions:
    """Rendering options for Semantic AI Audit PDF reports and bulk image bundles."""

    layers: frozenset[str] = DEFAULT_OVERLAY_LAYERS
    include_layer_strips: bool = True
    include_original: bool = True
    include_page_images: bool = True
    include_pdf: bool = True
    image_max_width: int = 960
    image_jpeg_quality: int = 76
    layer_thumb_width: int = 320
    layer_jpeg_quality: int = 68
    max_pages: int = 120
    render_engine: RenderEngineChoice = "auto"


@dataclass(frozen=True)
class AuditArtifactBundle:
    """Generated audit artifacts for a dataset export."""

    pdf_bytes: bytes | None
    prompt_md_bytes: bytes
    dq_json_bytes: bytes
    engine_used: RenderEngineUsed | None
    rendered_pages: int
    total_pages: int
    extra_zip_files: dict[str, bytes]
    image_files_count: int


def format_page_file_stem(chapter_number: str, page_number: int, page_uid: str) -> str:
    """Build a naturally sortable deterministic filename stem for a manga page."""
    raw_ch = (chapter_number or "").strip()
    ch_part = "ch000"
    if raw_ch:
        try:
            num = float(raw_ch)
            if num.is_integer():
                ch_part = f"ch{int(num):03d}"
            else:
                whole, frac = raw_ch.split(".", 1)
                ch_part = f"ch{int(whole):03d}_{frac[:4]}" if whole.isdigit() else f"ch{raw_ch}"
        except ValueError:
            safe_ch = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in raw_ch)[:24].strip("_")
            ch_part = f"ch{safe_ch or '000'}"
    uid_short = "".join(c for c in (page_uid or "") if c.isalnum())[:8] or "page"
    return f"{ch_part}_p{max(0, int(page_number)):03d}_{uid_short}"


def _detect_image_ext(raw_bytes: bytes) -> str:
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return ".webp"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    return ".jpg"


def render_annotated_overlay_bytes(
    raw_img_bytes: bytes | None,
    record: dict[str, Any],
    *,
    coords_mode: str = "normalized",
    layers: frozenset[str] = DEFAULT_OVERLAY_LAYERS,
) -> bytes:
    """Render crisp RGBA-blended annotated overlay PNG matching `LibrarySvgViewer`."""
    orig_w, orig_h = _get_page_dims(record)
    base_rgb: Image.Image
    if raw_img_bytes:
        try:
            with Image.open(io.BytesIO(raw_img_bytes)) as src:
                base_rgb = _to_rgb_white_bg(src).copy()
        except Exception:
            base_rgb = Image.new("RGB", (orig_w, orig_h), (248, 250, 252))
    else:
        base_rgb = Image.new("RGB", (orig_w, orig_h), (248, 250, 252))

    w, h = base_rgb.size
    canvas = base_rgb.convert("RGBA")
    fill_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    fd = ImageDraw.Draw(fill_layer)
    stroke_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(stroke_layer)

    # Map coordinates from record's coords_mode onto actual rendered image dimensions (w, h)
    stroke_base = max(2, round(w / 320.0))
    font_lg = _load_unicode_font(max(13, round(w / 46.0)))
    font_sm = _load_unicode_font(max(11, round(w / 62.0)))
    bundle = record.get("bundle") if isinstance(record.get("bundle"), dict) else {}

    def _to_xy(pt: Any) -> tuple[float, float]:
        vx, vy = _point_to_viewbox(pt, coords_mode, orig_w, orig_h)
        return (vx * (w / orig_w), vy * (h / orig_h))

    def _to_box(bbox: Any) -> tuple[float, float, float, float]:
        x1, y1, x2, y2 = _bbox_to_viewbox(bbox, coords_mode, orig_w, orig_h)
        sx, sy = (w / orig_w), (h / orig_h)
        return (x1 * sx, y1 * sy, x2 * sx, y2 * sy)

    def _draw_pill(x: float, y: float, label: str, bg_rgba: tuple[int, int, int, int], fnt: Any) -> None:
        if not label:
            return
        try:
            tb = sd.textbbox((0, 0), label, font=fnt)
            tw = tb[2] - tb[0]
            th = tb[3] - tb[1]
        except Exception:
            tw = len(label) * 7
            th = 13
        pad_x, pad_y = 4, 2
        px = max(0.0, min(float(w - tw - pad_x * 2 - 2), x))
        py = max(0.0, min(float(h - th - pad_y * 2 - 2), y))
        sd.rounded_rectangle([px, py, px + tw + pad_x * 2, py + th + pad_y * 2], radius=3, fill=bg_rgba)
        sd.text((px + pad_x, py + pad_y), label, fill=(255, 255, 255, 255), font=fnt)

    if "panels" in layers:
        for p in bundle.get("panels") or []:
            if not isinstance(p, dict):
                continue
            x1, y1, x2, y2 = _to_box(p.get("bbox"))
            poly = p.get("polygon")
            if isinstance(poly, list) and len(poly) >= 3:
                pts = [_to_xy(pt) for pt in poly]
                fd.polygon(pts, fill=(249, 115, 22, 18))
                sd.polygon(pts, outline=(249, 115, 22, 240), width=stroke_base)
            else:
                fd.rectangle([x1, y1, x2, y2], fill=(249, 115, 22, 18))
                sd.rectangle([x1, y1, x2, y2], outline=(249, 115, 22, 240), width=stroke_base)
            order = int(p.get("order", 0))
            pid = str(p.get("panel_id") or f"p{order}")
            _draw_pill(x1 + 3, y1 + 3, f"#{order + 1} ({pid})", (234, 88, 12, 230), font_lg)

    if "balloons" in layers:
        bw = max(2, round(stroke_base * 0.85))
        for b in bundle.get("balloons") or []:
            if not isinstance(b, dict):
                continue
            x1, y1, x2, y2 = _to_box(b.get("bbox"))
            poly = b.get("polygon")
            if isinstance(poly, list) and len(poly) >= 3:
                pts = [_to_xy(pt) for pt in poly]
                fd.polygon(pts, fill=(14, 165, 233, 24))
                sd.polygon(pts, outline=(14, 165, 233, 240), width=bw)
            else:
                fd.rectangle([x1, y1, x2, y2], fill=(14, 165, 233, 24))
                sd.rectangle([x1, y1, x2, y2], outline=(14, 165, 233, 240), width=bw)
            tail = b.get("tail_tip")
            if isinstance(tail, (list, tuple)) and len(tail) >= 2:
                tx, ty = _to_xy(tail)
                r = max(4, stroke_base * 2)
                sd.ellipse(
                    [tx - r, ty - r, tx + r, ty + r], fill=(14, 165, 233, 255), outline=(255, 255, 255, 255), width=2
                )
            bid = str(b.get("balloon_id") or "")
            if bid:
                _draw_pill(x1, max(0.0, y1 - 18), bid, (2, 132, 199, 230), font_sm)

    if "text" in layers:
        tw_s = max(2, round(stroke_base * 0.75))
        for t in bundle.get("text_elements") or []:
            if not isinstance(t, dict):
                continue
            x1, y1, x2, y2 = _to_box(t.get("bbox"))
            fd.rectangle([x1, y1, x2, y2], fill=(34, 197, 94, 28))
            sd.rectangle([x1, y1, x2, y2], outline=(34, 197, 94, 245), width=tw_s)
            order = t.get("global_reading_order")
            tid = str(t.get("text_id") or "")
            lbl = f"{order}:{tid}" if order is not None else tid
            if lbl:
                _draw_pill(x1, max(0.0, y2 - 17), lbl, (22, 163, 74, 230), font_sm)

    if "entities" in layers:
        ew = max(2, round(stroke_base * 0.75))
        ents_sorted = sorted(
            [e for e in (bundle.get("entities") or []) if isinstance(e, dict)],
            key=lambda e: 0 if str(e.get("kind") or "") == "body" else 1,
        )
        for e in ents_sorted:
            x1, y1, x2, y2 = _to_box(e.get("bbox"))
            kind = str(e.get("kind") or "")
            fd.rectangle([x1, y1, x2, y2], fill=(168, 85, 247, 18 if kind == "body" else 26))
            sd.rectangle([x1, y1, x2, y2], outline=(168, 85, 247, 240), width=ew)
            short_lbl = _short_entity_label(str(e.get("entity_id") or ""), kind)
            _draw_pill(max(0.0, x2 - 28), y1 + 2, short_lbl, (147, 51, 234, 230), font_sm)

    merged = Image.alpha_composite(Image.alpha_composite(canvas, fill_layer), stroke_layer).convert("RGB")
    out = io.BytesIO()
    merged.save(out, format="PNG", optimize=True)
    return out.getvalue()


def _esc(val: Any) -> str:
    return html.escape("" if val is None else str(val), quote=True)


def _fmt_num(val: Any, digits: int = 2, fallback: str = "—") -> str:
    if isinstance(val, bool) or val is None:
        return fallback
    if isinstance(val, (int, float)):
        return f"{val:.{digits}f}"
    try:
        return f"{float(val):.{digits}f}"
    except (TypeError, ValueError):
        return fallback


def _fmt_bbox(bbox: Any) -> str:
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        return "—"
    try:
        return "[" + ", ".join(f"{float(c):.2f}" for c in bbox) + "]"
    except (TypeError, ValueError):
        return "—"


def _bbox_to_viewbox(
    bbox: Any,
    coords_mode: str,
    orig_w: int,
    orig_h: int,
) -> tuple[float, float, float, float]:
    """Convert `[x1, y1, x2, y2]` from `normalized` / `pixel` / `lmm_1000` into viewBox pixels."""
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        return (0.0, 0.0, 0.0, 0.0)
    try:
        x1, y1, x2, y2 = (float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3]))
    except (TypeError, ValueError):
        return (0.0, 0.0, 0.0, 0.0)
    if coords_mode == "pixel":
        return (round(x1, 2), round(y1, 2), round(x2, 2), round(y2, 2))
    if coords_mode == "lmm_1000":
        return (
            round(x1 * orig_w / 1000.0, 2),
            round(y1 * orig_h / 1000.0, 2),
            round(x2 * orig_w / 1000.0, 2),
            round(y2 * orig_h / 1000.0, 2),
        )
    return (
        round(x1 * orig_w, 2),
        round(y1 * orig_h, 2),
        round(x2 * orig_w, 2),
        round(y2 * orig_h, 2),
    )


def _point_to_viewbox(
    pt: Any,
    coords_mode: str,
    orig_w: int,
    orig_h: int,
) -> tuple[float, float]:
    """Convert `[x, y]` from `normalized` / `pixel` / `lmm_1000` into viewBox pixels."""
    if not isinstance(pt, (list, tuple)) or len(pt) < 2:
        return (0.0, 0.0)
    try:
        px, py = (float(pt[0]), float(pt[1]))
    except (TypeError, ValueError):
        return (0.0, 0.0)
    if coords_mode == "pixel":
        return (round(px, 2), round(py, 2))
    if coords_mode == "lmm_1000":
        return (round(px * orig_w / 1000.0, 2), round(py * orig_h / 1000.0, 2))
    return (round(px * orig_w, 2), round(py * orig_h, 2))


def _to_rgb_white_bg(im: Image.Image) -> Image.Image:
    if im.mode == "RGB":
        return im
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        return bg
    return im.convert("RGB")


def _optimize_image_to_jpeg_data_url(
    raw_bytes: bytes | None,
    *,
    max_width: int = 960,
    quality: int = 76,
) -> tuple[str, int, int] | None:
    """Resize proportionally and encode bytes as a JPEG base64 data URI."""
    if not raw_bytes:
        return None
    try:
        with Image.open(io.BytesIO(raw_bytes)) as src:
            rgb = _to_rgb_white_bg(src)
            if max_width > 0 and rgb.width > max_width:
                new_h = max(1, round(rgb.height * (max_width / rgb.width)))
                rgb = rgb.resize((max_width, new_h), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            rgb.save(out, format="JPEG", quality=quality, optimize=True)
            b64 = base64.b64encode(out.getvalue()).decode("ascii")
            return f"data:image/jpeg;base64,{b64}", rgb.width, rgb.height
    except Exception as exc:
        logger.warning("Failed to optimize image for audit PDF: %s", exc)
        return None


def build_audit_zip_bytes(files: dict[str, bytes]) -> bytes:
    """Build a deterministic `ZIP_DEFLATED` archive in memory."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name in sorted(files.keys()):
            info = zipfile.ZipInfo(filename=name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, files[name])
    return buf.getvalue()


def _extract_feature_payload(rec: dict[str, Any], stage_key: str) -> dict[str, Any]:
    feats = rec.get("features") or {}
    entry = feats.get(stage_key)
    if not isinstance(entry, dict):
        return {}
    payload = entry.get("payload")
    return payload if isinstance(payload, dict) else {}


def _get_page_dims(rec: dict[str, Any]) -> tuple[int, int]:
    bundle = rec.get("bundle") or {}
    geom = bundle.get("geometry") if isinstance(bundle, dict) else {}
    page = rec.get("page") or {}
    w = int((geom or {}).get("orig_w") or page.get("width") or 1000)
    h = int((geom or {}).get("orig_h") or page.get("height") or 1400)
    return max(64, w), max(64, h)


def _compute_dataset_stats(records: list[dict[str, Any]]) -> dict[str, Any]:
    panel_counts: list[int] = []
    total_panels = 0
    total_balloons = 0
    total_texts = 0
    total_faces = 0
    total_bodies = 0
    total_sfx = 0
    stale_stages = 0
    missing_counter: dict[str, int] = {}

    for rec in records:
        bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
        panels = bundle.get("panels") or []
        balloons = bundle.get("balloons") or []
        texts = bundle.get("text_elements") or []
        entities = bundle.get("entities") or []
        panel_counts.append(len(panels))
        total_panels += len(panels)
        total_balloons += len(balloons)
        total_texts += len(texts)
        for ent in entities:
            if isinstance(ent, dict):
                kind = str(ent.get("kind") or "")
                if kind == "face":
                    total_faces += 1
                elif kind == "body":
                    total_bodies += 1
        sfx_p = _extract_feature_payload(rec, "txt.sfx")
        total_sfx += len(sfx_p.get("sfx") or [])
        feats = rec.get("features") or {}
        for fval in feats.values():
            if isinstance(fval, dict) and fval.get("is_stale"):
                stale_stages += 1
        for mc in bundle.get("missing_components") or []:
            mc_s = str(mc)
            missing_counter[mc_s] = missing_counter.get(mc_s, 0) + 1

    median_panels = statistics.median(panel_counts) if panel_counts else 0.0
    return {
        "pages": len(records),
        "total_panels": total_panels,
        "median_panels": round(float(median_panels), 1),
        "total_balloons": total_balloons,
        "total_texts": total_texts,
        "total_faces": total_faces,
        "total_bodies": total_bodies,
        "total_sfx": total_sfx,
        "stale_stages": stale_stages,
        "missing_components": missing_counter,
    }


def _collect_provenance_models(records: list[dict[str, Any]]) -> list[dict[str, str]]:
    seen: dict[str, dict[str, str]] = {}
    for rec in records:
        prov = rec.get("provenance") or {}
        for m in prov.get("models") or []:
            if isinstance(m, dict) and m.get("model_key"):
                mk = str(m["model_key"])
                seen[mk] = {
                    "model_key": mk,
                    "weights_sha256": str(m.get("weights_sha256") or ""),
                    "license_class": str(m.get("license_class") or ""),
                }
    return [seen[k] for k in sorted(seen.keys())]


def _collect_stage_versions(records: list[dict[str, Any]]) -> dict[str, str]:
    versions: dict[str, str] = {}
    for rec in records:
        prov = rec.get("provenance") or {}
        sv = prov.get("stage_versions") or {}
        if isinstance(sv, dict):
            for k, v in sv.items():
                versions[str(k)] = str(v)
    return dict(sorted(versions.items()))


def _collect_chapter_sequence_summary(
    records: list[dict[str, Any]],
    chapter_numbers_by_id: dict[str, str],
) -> list[dict[str, Any]]:
    by_chap: dict[str, dict[str, Any]] = {}
    for rec in records:
        page = rec.get("page") or {}
        cid = str(page.get("chapter_id") or "")
        if not cid:
            continue
        puid = str(page.get("page_uid") or "")
        reid_p = _extract_feature_payload(rec, "seq.reid")
        scene_p = _extract_feature_payload(rec, "seq.scene")
        fb_p = _extract_feature_payload(rec, "seq.flashback")
        mnkg_p = _extract_feature_payload(rec, "seq.mnkg")
        if not (reid_p or scene_p or fb_p or mnkg_p):
            continue
        row = by_chap.setdefault(
            cid,
            {
                "chapter_id": cid,
                "chapter_label": f"Ch.{chapter_numbers_by_id.get(cid, cid)}",
                "pages": 0,
                "reid_clusters": None,
                "scenes": None,
                "flashback_pages": set(),
                "mnkg_nodes": None,
                "mnkg_edges": None,
            },
        )
        row["pages"] += 1
        if reid_p:
            row["reid_clusters"] = reid_p.get(
                "chapter_cluster_count", reid_p.get("cluster_count", len(reid_p.get("clusters") or []))
            )
        if scene_p:
            row["scenes"] = scene_p.get(
                "chapter_scene_count", scene_p.get("scene_count", len(scene_p.get("scenes") or []))
            )
        if fb_p:
            if fb_p.get("is_flashback") and puid:
                row["flashback_pages"].add(puid)
            for fp in fb_p.get("flashback_pages") or []:
                row["flashback_pages"].add(str(fp))
        if mnkg_p:
            row["mnkg_nodes"] = mnkg_p.get(
                "chapter_node_count", mnkg_p.get("node_count", len(mnkg_p.get("nodes") or []))
            )
            row["mnkg_edges"] = mnkg_p.get(
                "chapter_edge_count", mnkg_p.get("edge_count", len(mnkg_p.get("edges") or []))
            )
    out: list[dict[str, Any]] = []
    for row in by_chap.values():
        out.append({**row, "flashback_count": len(row["flashback_pages"])})
    return sorted(out, key=lambda r: r["chapter_label"])


def build_ai_audit_prompt_markdown(
    *,
    export_id: str,
    source_label: str | None,
    manga_titles: list[str],
    record_count: int,
    rendered_pages: int,
    coords: str,
    compact: bool,
    dq_report: dict[str, Any] | None,
    attached_files: list[str],
) -> str:
    """Generate structured Vietnamese + English technical prompt for external AI quality auditing."""
    titles_str = ", ".join(manga_titles) if manga_titles else "Không rõ tên"
    files_md = "\n".join(f"- `{fn}`" for fn in attached_files)

    dq_section_lines: list[str] = []
    if isinstance(dq_report, dict):
        summary = dq_report.get("summary") or {}
        dq_section_lines.append(
            f"- Tổng quan DQ gate: **{summary.get('pass', 0)} PASS** · **{summary.get('warn', 0)} WARN** · **{summary.get('fail', 0)} FAIL** (Overall: `{summary.get('overall_status', 'N/A')}`)."
        )
        flagged = [
            item
            for item in (dq_report.get("results") or [])
            if isinstance(item, dict) and item.get("status") in {"FAIL", "WARN"}
        ]
        if flagged:
            dq_section_lines.append("")
            dq_section_lines.append("Các phép kiểm đang cảnh báo/lỗi cần ưu tiên soi trực tiếp trên ảnh gốc:")
            for item in flagged:
                dq_section_lines.append(
                    f"- **[{item.get('status')}] `{item.get('code')}` — {item.get('title')}**: giá trị `{item.get('value')}`. "
                    f"Chi tiết: {item.get('detail')} | Gợi ý: {item.get('remediation') or '—'}"
                )
        else:
            dq_section_lines.append("- Không có mục WARN/FAIL nào trong cổng kiểm định tự động.")
    else:
        dq_section_lines.append("- Chưa có báo cáo DQ tự động đính kèm (kiểm tra thủ công bằng ảnh gốc và JSON).")

    dq_block = "\n".join(dq_section_lines)
    capped_note = (
        f"\n> **Lưu ý:** PDF hiển thị trực quan **{rendered_pages}/{record_count}** trang (theo giới hạn `pdf_max_pages`). "
        "Toàn bộ dữ liệu đặc trưng vẫn đầy đủ trong tệp JSON/JSONL.\n"
        if rendered_pages < record_count
        else ""
    )

    return f"""# Prompt Kiểm Định Chất Lượng Trích Xuất Ngữ Nghĩa Manga (External AI Audit)

Bạn là chuyên gia kiểm định Computer Vision & NLP cho pipeline **Semantic Feature Extraction Lab** (Manga-Reviews-Management).

## 1. Bối cảnh gói dữ liệu
- **Mã gói (`export_id`):** `{export_id}`
- **Nguồn (`source_label`):** `{source_label or "N/A"}`
- **Manga:** {titles_str}
- **Số bản ghi / trang hiển thị PDF:** `{record_count}` bản ghi / `{rendered_pages}` trang trong PDF
- **Hệ tọa độ (`coords`):** `{coords}`
- **Chế độ xuất gọn (`compact`):** `{compact}`
{capped_note}
### Tệp đính kèm
{files_md}

## 2. Chú giải màu sắc lớp phủ SVG (trong `audit_report.pdf`)
- **Cam (`#f97316`):** Khung tranh (`panels`) — kèm nhãn thứ tự đọc `#1 (p1)`.
- **Xanh dương (`#0ea5e9`):** Bong bóng thoại (`balloons`) — đa giác/hộp, chấm tròn `tail_tip` chỉ hướng người nói và nhãn `b#`.
- **Xanh lá (`#22c55e`):** Vùng văn bản (`text_elements`) — kèm nhãn `order:text_id`.
- **Tím (`#a855f7`):** Thực thể nhân vật (`entities`) — khuôn mặt (`face` / `F#`) và cơ thể (`body` / `B#`).

## 3. Tóm tắt cổng chất lượng tự động (DQ Gate)
{dq_block}

## 4. Danh sách kiểm định 8 chiều (đối chiếu Ảnh Gốc ↔ Lớp Phủ SVG ↔ Dữ Liệu Trích Xuất)
1. **Phân đoạn khung & Thứ tự đọc (`bun.layout`, `bun.order`):** Có khung bị bỏ sót, cắt ngang mặt/bóng thoại, gộp nhầm splash page, hoặc đảo thứ tự đọc RTL/LTR không?
2. **Độ phủ & Độ chính xác Bong bóng / Văn bản (`bun.layout`, `bun.links`):** Có bóng thoại/lời dẫn bị bỏ sót (đặc biệt Narration Box hoặc chữ ngoài khung)? Có gán nhầm chữ vào sai `balloon_id`/`panel_id` không?
3. **Độ trung thực OCR (`txt.ocr`):** Đối chiếu chữ thật trên ảnh gốc với `ocr_raw → normalized`. Liệt kê lỗi đọc nhầm ký tự (phông truyện tranh, chữ xoay nghiêng), dính từ (`DON'TYOU`), tách sai tên riêng, sai ngôn ngữ (`ja`/`en`/`vi`).
4. **Phân loại SFX vs Lời thoại & Loại bóng (`txt.sfx`, `txt.bubble_type`):** SFX vẽ tay có bị nhận nhầm thành thoại không? `bubble_class` (`NORMAL`, `SHOUT`, `THOUGHT`, `NARRATION_BOX`...) có khớp hình dáng bóng trên ảnh?
5. **Gán người nói & Đuôi thoại (`bun.links`):** `tail_tip` có chỉ đúng hướng nhân vật? `speaker_entity_id` (và `method`/`score`) có hợp lý với ngữ cảnh khung tranh?
6. **Nhân vật, Cảm xúc, Tư thế & ReID (`chr.emotion_manpu`, `chr.pose`, `seq.reid`):** Có bỏ sót mặt/người chính hoặc bắt nhầm nền? Nhãn cảm xúc/manpu có khớp biểu cảm thật? Cụm ReID xuyên trang có bị tách/gộp sai?
7. **Điện ảnh, Thẻ WD & Nhịp độ (`cin.shot_angle`, `cin.action_lines`, `cin.depth`, `ctx.tags`, `cin.pacing`):** `shot_scale`, `camera_angle`, `speed_lines` và top tags WD có mô tả đúng cảnh?
8. **Tài liệu RAG & Đồ thị tri thức (`rag.page_doc`, `seq.mnkg`, `seq.scene`, `seq.flashback`):** `doc_text` có giữ đúng ngữ nghĩa, sạch rác OCR và phản ánh đúng nội dung trang?

## 5. Định dạng báo cáo đề xuất bạn trả về
1. **Chấm điểm tổng quan (0–10)** cho từng chiều ở mục 4.
2. **Bảng lỗi phát hiện được:** `page_uid` | `trang` | `stage_key` | `loại lỗi` | `mức độ (Critical/Major/Minor)` | `bằng chứng trên ảnh gốc` | `giá trị pipeline hiện tại` | `giá trị đúng`.
3. **Top 5 lỗi hệ thống nghiêm trọng nhất** ảnh hưởng nhiều trang.
4. **Đề xuất cải tiến cụ thể theo stage** (`bun.layout`, `bun.order`, `bun.links`, `txt.ocr`, `txt.sfx`, `txt.bubble_type`, `chr.emotion_manpu`, `cin.shot_angle`, `rag.page_doc`, `seq.*`): tham số/ngưỡng/model/rule nên chỉnh và cách kiểm chứng bằng DQ gate hoặc gold set.
"""


def _short_entity_label(entity_id: str, kind: str) -> str:
    prefix = "F" if kind == "face" else "B" if kind == "body" else "E"
    if "_" in entity_id:
        suffix = entity_id.split("_")[-1]
        if suffix.isdigit():
            return f"{prefix}{suffix}"
    return entity_id


def _build_overlay_svg(
    bundle: dict[str, Any],
    *,
    coords_mode: str,
    orig_w: int,
    orig_h: int,
    layers: frozenset[str],
) -> str:
    if not bundle:
        return ""
    stroke_base = max(2.0, round(orig_w / 320.0, 1))
    font_size = max(14, round(orig_w / 46.0))
    font_small = max(11, round(orig_w / 62.0))
    parts: list[str] = [
        f'<svg viewBox="0 0 {orig_w} {orig_h}" preserveAspectRatio="none" '
        'xmlns="http://www.w3.org/2000/svg" '
        'style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;">'
    ]

    def _pill(x: float, y: float, text: str, bg: str, fs: int) -> str:
        safe_x = max(0.0, min(orig_w - 20.0, x))
        safe_y = max(0.0, min(orig_h - fs - 6.0, y))
        tw = max(24.0, len(text) * fs * 0.62 + 8.0)
        th = fs + 6.0
        return (
            f'<rect x="{safe_x:.1f}" y="{safe_y:.1f}" width="{tw:.1f}" height="{th:.1f}" rx="3" '
            f'fill="{bg}" fill-opacity="0.88" />'
            f'<text x="{safe_x + 4.0:.1f}" y="{safe_y + fs:.1f}" fill="#ffffff" '
            f'font-size="{fs}" font-weight="700" font-family="Segoe UI, Arial, sans-serif">{_esc(text)}</text>'
        )

    if "panels" in layers:
        for p in bundle.get("panels") or []:
            if not isinstance(p, dict):
                continue
            x1, y1, x2, y2 = _bbox_to_viewbox(p.get("bbox"), coords_mode, orig_w, orig_h)
            rw, rh = max(2.0, x2 - x1), max(2.0, y2 - y1)
            poly = p.get("polygon")
            if isinstance(poly, list) and len(poly) >= 3:
                pts = " ".join(
                    f"{px:.1f},{py:.1f}"
                    for px, py in (_point_to_viewbox(pt, coords_mode, orig_w, orig_h) for pt in poly)
                )
                parts.append(
                    f'<polygon points="{pts}" fill="rgba(249,115,22,0.08)" '
                    f'stroke="#f97316" stroke-width="{stroke_base:.1f}" />'
                )
            else:
                parts.append(
                    f'<rect x="{x1:.1f}" y="{y1:.1f}" width="{rw:.1f}" height="{rh:.1f}" '
                    f'fill="rgba(249,115,22,0.08)" stroke="#f97316" stroke-width="{stroke_base:.1f}" />'
                )
            order = int(p.get("order", 0))
            pid = str(p.get("panel_id") or f"p{order}")
            parts.append(_pill(x1 + 2, y1 + 2, f"#{order + 1} ({pid})", "#ea580c", font_size))

    if "balloons" in layers:
        for b in bundle.get("balloons") or []:
            if not isinstance(b, dict):
                continue
            x1, y1, x2, y2 = _bbox_to_viewbox(b.get("bbox"), coords_mode, orig_w, orig_h)
            rw, rh = max(2.0, x2 - x1), max(2.0, y2 - y1)
            poly = b.get("polygon")
            if isinstance(poly, list) and len(poly) >= 3:
                pts = " ".join(
                    f"{px:.1f},{py:.1f}"
                    for px, py in (_point_to_viewbox(pt, coords_mode, orig_w, orig_h) for pt in poly)
                )
                parts.append(
                    f'<polygon points="{pts}" fill="rgba(14,165,233,0.12)" '
                    f'stroke="#0ea5e9" stroke-width="{max(1.5, stroke_base * 0.8):.1f}" />'
                )
            else:
                parts.append(
                    f'<rect x="{x1:.1f}" y="{y1:.1f}" width="{rw:.1f}" height="{rh:.1f}" '
                    f'fill="rgba(14,165,233,0.12)" stroke="#0ea5e9" stroke-width="{max(1.5, stroke_base * 0.8):.1f}" />'
                )
            tail = b.get("tail_tip")
            if isinstance(tail, (list, tuple)) and len(tail) >= 2:
                tx, ty = _point_to_viewbox(tail, coords_mode, orig_w, orig_h)
                parts.append(
                    f'<circle cx="{tx:.1f}" cy="{ty:.1f}" r="{max(4.5, stroke_base * 2.1):.1f}" '
                    'fill="#0ea5e9" stroke="#ffffff" stroke-width="2" />'
                )
            bid = str(b.get("balloon_id") or "")
            if bid:
                parts.append(_pill(x1, max(0.0, y1 - font_small - 6.0), bid, "#0284c7", font_small))

    if "text" in layers:
        for t in bundle.get("text_elements") or []:
            if not isinstance(t, dict):
                continue
            x1, y1, x2, y2 = _bbox_to_viewbox(t.get("bbox"), coords_mode, orig_w, orig_h)
            rw, rh = max(2.0, x2 - x1), max(2.0, y2 - y1)
            parts.append(
                f'<rect x="{x1:.1f}" y="{y1:.1f}" width="{rw:.1f}" height="{rh:.1f}" '
                f'fill="rgba(34,197,94,0.14)" stroke="#22c55e" stroke-width="{max(1.5, stroke_base * 0.75):.1f}" />'
            )
            order = t.get("global_reading_order")
            tid = str(t.get("text_id") or "")
            lbl = f"{order}:{tid}" if order is not None else tid
            if lbl:
                parts.append(_pill(x1, max(0.0, y2 - font_small - 5.0), lbl, "#16a34a", font_small))

    if "entities" in layers:
        for e in bundle.get("entities") or []:
            if not isinstance(e, dict):
                continue
            x1, y1, x2, y2 = _bbox_to_viewbox(e.get("bbox"), coords_mode, orig_w, orig_h)
            rw, rh = max(2.0, x2 - x1), max(2.0, y2 - y1)
            parts.append(
                f'<rect x="{x1:.1f}" y="{y1:.1f}" width="{rw:.1f}" height="{rh:.1f}" '
                f'fill="rgba(168,85,247,0.10)" stroke="#a855f7" stroke-width="{max(1.5, stroke_base * 0.75):.1f}" />'
            )
            eid = str(e.get("entity_id") or "")
            kind = str(e.get("kind") or "")
            short_lbl = _short_entity_label(eid, kind)
            parts.append(_pill(max(0.0, x2 - 26.0), y1 + 1.0, short_lbl, "#9333ea", font_small))

    parts.append("</svg>")
    return "".join(parts)


def _render_dq_section(dq_report: dict[str, Any] | None) -> str:
    if not isinstance(dq_report, dict):
        return '<p class="muted">Chưa có báo cáo DQ tự động đính kèm.</p>'
    summary = dq_report.get("summary") or {}
    baseline_id = dq_report.get("baseline_export_id")
    diff_map = {
        str(d.get("code")): d for d in (dq_report.get("baseline_diff") or []) if isinstance(d, dict) and d.get("code")
    }
    has_diff = bool(diff_map)

    rows_html: list[str] = []
    for item in dq_report.get("results") or []:
        if not isinstance(item, dict):
            continue
        code = str(item.get("code") or "")
        st = str(item.get("status") or "PASS")
        cls = "st-fail" if st == "FAIL" else "st-warn" if st == "WARN" else "st-pass"
        row_cls = "row-fail" if st == "FAIL" else "row-warn" if st == "WARN" else ""
        diff_cell = ""
        if has_diff:
            d = diff_map.get(code)
            if d:
                delta = d.get("delta")
                delta_str = f" ({delta:+})" if isinstance(delta, (int, float)) and delta != 0 else ""
                diff_cell = (
                    f'<td class="mono">{_esc(d.get("prev_status"))}→{_esc(d.get("curr_status"))}{_esc(delta_str)}</td>'
                )
            else:
                diff_cell = "<td>—</td>"
        rem = item.get("remediation")
        detail_html = _esc(item.get("detail") or "")
        if rem and st in {"FAIL", "WARN"}:
            detail_html += f'<div class="rem">Gợi ý: {_esc(rem)}</div>'
        rows_html.append(
            f'<tr class="{row_cls}">'
            f'<td class="mono fw">{_esc(code)}</td>'
            f'<td><span class="pill {cls}">{_esc(st)}</span></td>'
            f"<td>{_esc(item.get('title') or '')}</td>"
            f'<td class="mono">{_esc(item.get("value"))}</td>'
            f"{diff_cell}"
            f"<td>{detail_html}</td>"
            f"</tr>"
        )

    baseline_badge = f' · Δ so với <code class="mono">{_esc(baseline_id)}</code>' if baseline_id else ""
    diff_th = "<th>Δ Baseline</th>" if has_diff else ""
    return (
        f'<div class="dq-summary">'
        f'<span class="pill st-pass">PASS: {summary.get("pass", 0)}</span> '
        f'<span class="pill st-warn">WARN: {summary.get("warn", 0)}</span> '
        f'<span class="pill st-fail">FAIL: {summary.get("fail", 0)}</span> '
        f'<span class="muted">Tổng: {summary.get("total", len(rows_html))} kiểm tra · Trạng thái: <b>{_esc(summary.get("overall_status", "N/A"))}</b>{baseline_badge}</span>'
        f"</div>"
        f'<table class="data-tbl"><thead><tr>'
        f'<th style="width:52px">Mã</th><th style="width:54px">KQ</th><th style="width:130px">Phép kiểm</th>'
        f'<th style="width:92px">Giá trị</th>{diff_th}<th>Chi tiết &amp; Gợi ý khắc phục</th>'
        f"</tr></thead><tbody>{''.join(rows_html)}</tbody></table>"
    )


def _render_text_table(rec: dict[str, Any]) -> str:
    bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
    text_elements = [t for t in (bundle.get("text_elements") or []) if isinstance(t, dict)]
    ocr_texts = [t for t in (_extract_feature_payload(rec, "txt.ocr").get("texts") or []) if isinstance(t, dict)]
    if not text_elements and not ocr_texts:
        return '<p class="muted">Không phát hiện văn bản trên trang này.</p>'

    ocr_by_id = {str(t.get("text_id")): t for t in ocr_texts if t.get("text_id")}
    balloon_by_id = {
        str(b.get("balloon_id")): b
        for b in (bundle.get("balloons") or [])
        if isinstance(b, dict) and b.get("balloon_id")
    }
    btype_by_id = {
        str(b.get("balloon_id")): b
        for b in (_extract_feature_payload(rec, "txt.bubble_type").get("balloons") or [])
        if isinstance(b, dict) and b.get("balloon_id")
    }
    affect_by_id = {
        str(u.get("text_id")): u
        for u in (_extract_feature_payload(rec, "txt.affect").get("utterances") or [])
        if isinstance(u, dict) and u.get("text_id")
    }
    speaker_by_id = {
        str(s.get("text_id")): s
        for s in ((bundle.get("graph_edges") or {}).get("text_to_speaker") or [])
        if isinstance(s, dict) and s.get("text_id")
    }

    rows_source = sorted(
        text_elements if text_elements else ocr_texts,
        key=lambda t: (
            t.get("global_reading_order") if t.get("global_reading_order") is not None else 9999,
            str(t.get("text_id") or ""),
        ),
    )

    tr_list: list[str] = []
    for t in rows_source:
        tid = str(t.get("text_id") or "—")
        ocr = ocr_by_id.get(tid) or {}
        bid = t.get("balloon_id") or ocr.get("balloon_id")
        pid = t.get("panel_id") or ocr.get("panel_id") or "—"
        b_cls = (
            (btype_by_id.get(str(bid)) or {}).get("bubble_class")
            or (balloon_by_id.get(str(bid)) or {}).get("bubble_class")
            or ""
        )
        role = ocr.get("role") or t.get("layer_type") or "—"
        validity = ocr.get("text_validity") or "—"
        essential = "✓" if t.get("is_essential_text") else "✗"
        raw = str(t.get("ocr_raw") if t.get("ocr_raw") is not None else ocr.get("ocr_raw") or "")
        norm = str(t.get("normalized") if t.get("normalized") is not None else ocr.get("normalized") or "")
        lang = ocr.get("lang") or t.get("lang") or "—"
        spk = speaker_by_id.get(tid) or {}
        raw_cands = spk.get("speaker_candidates")
        top_cand = raw_cands[0] if isinstance(raw_cands, list) and raw_cands and isinstance(raw_cands[0], dict) else {}
        direct_spk = spk.get("speaker_id") or spk.get("speaker_entity_id")
        cand_spk = top_cand.get("target") or top_cand.get("entity_id")
        spk_ent = direct_spk or cand_spk
        spk_method = spk.get("method") or "—"
        spk_score = spk.get("score") if spk.get("score") is not None else top_cand.get("score")
        spk_amb = bool(spk.get("ambiguous"))
        spk_label = f"{spk_ent} (?)" if (spk_ent and not direct_spk) else (spk_ent or "none")
        spk_txt = f"<b>{_esc(spk_label)}</b><div class='sub'>{_esc(spk_method)}"
        if spk_score is not None:
            spk_txt += f" · {_fmt_num(spk_score, 2)}"
        if spk_amb:
            spk_txt += " · ambig"
        spk_txt += "</div>"

        aff = affect_by_id.get(tid) or {}
        aff_txt = "—"
        if aff:
            aff_txt = f"{_esc(aff.get('speech_act') or '—')}<div class='sub'>v={_fmt_num(aff.get('valence'), 2)} a={_fmt_num(aff.get('arousal'), 2)}</div>"

        anomaly = (
            (raw != norm)
            or (validity in {"low_plausibility", "rejected_noise"})
            or (not bid and str(role) in {"speech", "speech_balloon"})
            or spk_amb
        )
        ocr_html = f'<div class="ocr-norm">{_esc(norm or "—")}</div>'
        if raw != norm:
            ocr_html = f'<div class="ocr-raw">raw: {_esc(raw)}</div>' + ocr_html
        elif not norm and raw:
            ocr_html = f'<div class="ocr-raw">{_esc(raw)}</div>'

        order_lbl = t.get("global_reading_order")
        tr_list.append(
            f'<tr class="{"row-warn" if anomaly else ""}">'
            f'<td class="mono"><b>{_esc("#" + str(order_lbl) if order_lbl is not None else "—")}</b><div class="sub">{_esc(tid)}</div></td>'
            f'<td class="mono">{_esc(pid)} / {_esc(bid or "none")}'
            f"{f'<div class=sub>{_esc(b_cls)}</div>' if b_cls else ''}</td>"
            f'<td>{_esc(role)}<div class="sub">{_esc(validity)} · ess:{essential} · {_esc(lang)}</div></td>'
            f"<td>{spk_txt}</td>"
            f"<td>{ocr_html}</td>"
            f"<td>{aff_txt}</td>"
            f'<td class="mono tiny-col">{_esc(_fmt_bbox(t.get("bbox") or ocr.get("bbox")))}</td>'
            f"</tr>"
        )

    return (
        '<table class="data-tbl"><thead><tr>'
        '<th style="width:46px"># / ID</th><th style="width:94px">Panel / Balloon</th>'
        '<th style="width:92px">Role / Validity</th><th style="width:90px">Speaker</th>'
        '<th>OCR Raw → Normalized</th><th style="width:82px">Affect</th><th style="width:98px">BBox</th>'
        f"</tr></thead><tbody>{''.join(tr_list)}</tbody></table>"
    )


def _render_panels_table(rec: dict[str, Any]) -> str:
    bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
    panels = sorted(
        [p for p in (bundle.get("panels") or []) if isinstance(p, dict)],
        key=lambda p: int(p.get("order", 0)),
    )
    if not panels:
        return '<p class="muted">Không có khung tranh nào trong bundle.</p>'

    shot_by_p = {
        str(x.get("panel_id")): x
        for x in (_extract_feature_payload(rec, "cin.shot_angle").get("panels") or [])
        if isinstance(x, dict) and x.get("panel_id")
    }
    act_by_p = {
        str(x.get("panel_id")): x
        for x in (_extract_feature_payload(rec, "cin.action_lines").get("panels") or [])
        if isinstance(x, dict) and x.get("panel_id")
    }
    depth_by_p = {
        str(x.get("panel_id")): x
        for x in (_extract_feature_payload(rec, "cin.depth").get("panels") or [])
        if isinstance(x, dict) and x.get("panel_id")
    }
    tags_by_p = {
        str(x.get("panel_id")): x
        for x in (_extract_feature_payload(rec, "ctx.tags").get("panels") or [])
        if isinstance(x, dict) and x.get("panel_id")
    }
    trans_by_p: dict[str, str] = {}
    for tr in _extract_feature_payload(rec, "cin.transition").get("transitions") or []:
        if isinstance(tr, dict):
            key = str(tr.get("from_panel_id") or tr.get("panel_id") or "")
            if key:
                trans_by_p[key] = str(tr.get("transition_type") or tr.get("label") or "")

    tr_list: list[str] = []
    for p in panels:
        pid = str(p.get("panel_id") or f"p{p.get('order', 0)}")
        order = int(p.get("order", 0))
        flags = p.get("flags") or {}
        active_flags = [k for k, v in flags.items() if v is True] if isinstance(flags, dict) else []
        art = p.get("artistic_signals") or {}
        art_txt = (
            f"ink={_fmt_num(art.get('dark_ink_ratio'), 2)} tone={_fmt_num(art.get('screentone_coverage_ratio'), 2)}"
            f"<div class='sub'>line={_fmt_num(art.get('line_complexity_density'), 2)} ws={_fmt_num(art.get('white_space_ratio'), 2)}</div>"
        )
        sh = shot_by_p.get(pid) or {}
        sh_txt = (
            f"<b>{_esc(sh.get('shot_scale') or '—')}</b> / {_esc(sh.get('camera_angle') or '—')}"
            f"{'<div class=sub>dutch_angle</div>' if sh.get('is_dutch') else ''}"
            f"{f'<div class=sub>tr: {_esc(trans_by_p[pid])}</div>' if trans_by_p.get(pid) else ''}"
        )
        ac = act_by_p.get(pid) or {}
        ac_txt = "—"
        if ac:
            ac_txt = f"{_esc(ac.get('line_class') or '—')}<div class='sub'>spd={_fmt_num(ac.get('speedline_score'), 2)} ke={_fmt_num(ac.get('kinetic_energy'), 2)}</div>"
        dp = depth_by_p.get(pid) or {}
        dp_txt = "—"
        if dp:
            dp_txt = (
                f"{_fmt_num(dp.get('foreground_ratio'), 2)}/{_fmt_num(dp.get('midground_ratio'), 2)}/{_fmt_num(dp.get('background_ratio'), 2)}"
                f"<div class='sub'>sep={_fmt_num(dp.get('layer_separation_score'), 2)}</div>"
            )
        tg_entry = tags_by_p.get(pid) or {}
        general_tags = [g for g in (tg_entry.get("general") or []) if isinstance(g, dict)][:6]
        tags_html = (
            ", ".join(f"{_esc(g.get('tag'))} ({_fmt_num(g.get('p'), 2)})" for g in general_tags)
            if general_tags
            else "—"
        )
        flags_html = f'<div class="sub">{_esc(", ".join(active_flags))}</div>' if active_flags else ""
        tr_list.append(
            f"<tr>"
            f'<td class="mono"><b>#{order + 1}</b> ({_esc(pid)})</td>'
            f'<td class="mono tiny-col">{_esc(_fmt_bbox(p.get("bbox")))}{flags_html}</td>'
            f"<td>{sh_txt}</td>"
            f"<td>{ac_txt}</td>"
            f'<td class="mono">{dp_txt}</td>'
            f'<td class="mono">{art_txt}</td>'
            f"<td>{tags_html}</td>"
            f"</tr>"
        )

    return (
        '<table class="data-tbl"><thead><tr>'
        '<th style="width:66px">#Order</th><th style="width:98px">Flags &amp; BBox</th>'
        '<th style="width:92px">Shot / Angle</th><th style="width:82px">Action Lines</th>'
        '<th style="width:84px">Depth (fg/mid/bg)</th><th style="width:96px">Artistic</th>'
        "<th>Top WD Tags</th>"
        f"</tr></thead><tbody>{''.join(tr_list)}</tbody></table>"
    )


def _render_entities_table(rec: dict[str, Any]) -> str:
    bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
    entities = [e for e in (bundle.get("entities") or []) if isinstance(e, dict)]
    if not entities:
        return '<p class="muted">Không phát hiện nhân vật (face/body) trên trang này.</p>'

    puid = str((rec.get("page") or {}).get("page_uid") or "")
    emo_by_e = {
        str(c.get("entity_id")): c
        for c in (_extract_feature_payload(rec, "chr.emotion_manpu").get("characters") or [])
        if isinstance(c, dict) and c.get("entity_id")
    }
    pose_by_e = {
        str(c.get("entity_id")): c
        for c in (_extract_feature_payload(rec, "chr.pose").get("characters") or [])
        if isinstance(c, dict) and c.get("entity_id")
    }
    e2c = _extract_feature_payload(rec, "seq.reid").get("entity_to_cluster") or {}
    if not isinstance(e2c, dict):
        e2c = {}

    tr_list: list[str] = []
    for e in entities:
        eid = str(e.get("entity_id") or "")
        kind = str(e.get("kind") or "")
        pid = str(e.get("panel_id") or "—")
        conf = _fmt_num(e.get("conf"), 2)
        cluster = e2c.get(f"{puid}:{eid}") or e2c.get(eid) or "—"

        emo_html = "—"
        em = emo_by_e.get(eid)
        if em:
            ed = em.get("emotion") if isinstance(em.get("emotion"), dict) else {}
            top_cls = ed.get("top_class") or "—"
            probs = ed.get("probs") if isinstance(ed.get("probs"), dict) else {}
            top_probs = sorted(probs.items(), key=lambda kv: float(kv[1] or 0), reverse=True)[:3]
            prob_str = ", ".join(f"{_esc(k)}:{_fmt_num(v, 2)}" for k, v in top_probs)
            manpu = em.get("manpu") or []
            manpu_parts: list[str] = []
            for m in manpu:
                if isinstance(m, str):
                    manpu_parts.append(_esc(m))
                elif isinstance(m, dict):
                    sym = m.get("symbol") or m.get("label") or m.get("name") or "?"
                    mp = m.get("p")
                    msrc = m.get("source")
                    extra = ", ".join(
                        part
                        for part in (
                            _fmt_num(mp, 2) if mp is not None else "",
                            str(msrc) if msrc else "",
                        )
                        if part
                    )
                    manpu_parts.append(f"{_esc(sym)} ({_esc(extra)})" if extra else _esc(sym))
            manpu_str = ", ".join(manpu_parts)
            emo_html = f"<b>{_esc(top_cls)}</b>"
            if prob_str:
                emo_html += f'<div class="sub">{prob_str}</div>'
            if manpu_str:
                emo_html += f'<div class="sub">manpu: {manpu_str}</div>'

        pose_html = "—"
        po = pose_by_e.get(eid)
        if po:
            ps = po.get("pose_summary") if isinstance(po.get("pose_summary"), dict) else {}
            kpts = po.get("keypoints") or []
            kp_total = ps.get("keypoint_count") if ps.get("keypoint_count") is not None else po.get("keypoint_count")
            if kp_total is None and kpts:
                kp_total = len(kpts)
            kp_vis = ps.get("visible_keypoints")
            if kp_vis is None and kpts:
                kp_vis = sum(
                    1 for kp in kpts if isinstance(kp, (list, tuple)) and len(kp) >= 3 and float(kp[2]) >= 0.30
                )
            hands_free = ps.get("hands_free") if ps.get("hands_free") is not None else po.get("hands_free")
            hands_vis = ps.get("hands_visible") if ps.get("hands_visible") is not None else po.get("hands_visible")
            chibi = (
                ps.get("chibi_prob")
                if ps.get("chibi_prob") is not None
                else po.get("chibi_prob")
                if po.get("chibi_prob") is not None
                else po.get("p_chibi")
            )
            torso = ps.get("torso_orientation")
            meta_bits: list[str] = []
            if hands_vis is not None:
                meta_bits.append(f"hands_vis={hands_vis}")
            if hands_free is not None:
                meta_bits.append(f"hands_free={hands_free}")
            if chibi is not None:
                meta_bits.append(f"chibi={_fmt_num(chibi, 2)}")
            if torso:
                meta_bits.append(f"torso={torso}")
            meta_html = f'<div class="sub">{_esc(" · ".join(meta_bits))}</div>' if meta_bits else ""
            pose_html = (
                f"vis {kp_vis if kp_vis is not None else '—'}/{kp_total if kp_total is not None else '—'}{meta_html}"
            )

        tr_list.append(
            f"<tr>"
            f'<td class="mono"><b>{_esc(eid)}</b><div class="sub">{_esc(kind)} · {_esc(pid)}</div></td>'
            f'<td class="mono">{conf}</td>'
            f'<td class="mono">{_esc(cluster)}</td>'
            f"<td>{emo_html}</td>"
            f"<td>{pose_html}</td>"
            f'<td class="mono tiny-col">{_esc(_fmt_bbox(e.get("bbox")))}</td>'
            f"</tr>"
        )

    return (
        '<table class="data-tbl"><thead><tr>'
        '<th style="width:105px">Entity (Kind / Panel)</th><th style="width:46px">Conf</th>'
        '<th style="width:68px">ReID</th><th>Emotion &amp; Manpu</th>'
        '<th style="width:136px">Pose Summary</th><th style="width:98px">BBox</th>'
        f"</tr></thead><tbody>{''.join(tr_list)}</tbody></table>"
    )


def _render_page_digest_block(rec: dict[str, Any]) -> str:
    pacing = _extract_feature_payload(rec, "cin.pacing")
    sfx_items = [s for s in (_extract_feature_payload(rec, "txt.sfx").get("sfx") or []) if isinstance(s, dict)]
    rag_text = str(_extract_feature_payload(rec, "rag.page_doc").get("doc_text") or "")
    feats = rec.get("features") or {}

    blocks: list[str] = []
    if pacing:
        comps = pacing.get("components") if isinstance(pacing.get("components"), dict) else {}
        comp_str = ", ".join(f"{_esc(k)}={_fmt_num(v, 2)}" for k, v in comps.items())
        blocks.append(
            '<div class="digest-row"><b>Pacing (<code>cin.pacing</code>):</b> '
            f"pps=<code>{_fmt_num(pacing.get('pps'), 3)}</code> · "
            f"view=<code>{_fmt_num(pacing.get('predicted_view_seconds'), 2)}s</code> · "
            f"time_dilation=<code>{_fmt_num(pacing.get('time_dilation_proxy'), 2)}</code>"
            f"{f' · {comp_str}' if comp_str else ''}</div>"
        )

    if sfx_items:
        sfx_pills = " ".join(
            f'<span class="chip">{_esc(s.get("text") or "")} (root={_esc(s.get("root") or "—")}, '
            f"int={_fmt_num(s.get('intensity'), 2)}, conf={_fmt_num(s.get('confidence'), 2)})</span>"
            for s in sfx_items
        )
        blocks.append(f'<div class="digest-row"><b>SFX (<code>txt.sfx</code>):</b> {sfx_pills}</div>')

    if rag_text:
        blocks.append(
            f'<div class="digest-row"><b>RAG Page Doc (<code>rag.page_doc</code>):</b><pre class="rag-pre">{_esc(rag_text)}</pre></div>'
        )

    # Stage status chips for ALL keys in features
    chips: list[str] = []
    extra_notes: list[str] = []
    shown_in_tables = {
        "txt.ocr",
        "txt.bubble_type",
        "txt.sfx",
        "txt.affect",
        "chr.emotion_manpu",
        "chr.pose",
        "cin.shot_angle",
        "cin.action_lines",
        "cin.depth",
        "cin.transition",
        "cin.pacing",
        "ctx.tags",
        "rag.page_doc",
    }
    for sk in sorted(feats.keys()):
        fv = feats[sk]
        if not isinstance(fv, dict):
            continue
        is_stale = bool(fv.get("is_stale"))
        mode = fv.get("mode") or fv.get("status") or "—"
        tier = (fv.get("q_summary") or {}).get("qa_gate_tier") or ""
        cls = "chip-stale" if is_stale else "chip"
        chips.append(
            f'<span class="{cls}"><b>{_esc(sk)}</b> · {_esc(mode)}'
            f"{f' · {_esc(tier)}' if tier else ''}"
            f"{' · STALE' if is_stale else ''}</span>"
        )
        if sk not in shown_in_tables and isinstance(fv.get("payload"), dict):
            payload = fv["payload"]
            summary_kv: list[str] = []
            for pk, pv in list(payload.items())[:5]:
                if isinstance(pv, (str, int, float, bool)):
                    summary_kv.append(f"{pk}={pv}")
                elif isinstance(pv, list):
                    summary_kv.append(f"{pk}=[{len(pv)}]")
            if summary_kv:
                extra_notes.append(f"<li><code>{_esc(sk)}</code>: {_esc(', '.join(summary_kv))}</li>")

    if chips:
        blocks.append(
            f'<div class="digest-row"><b>Stage status ({len(chips)}):</b><div class="chip-wrap">{"".join(chips)}</div></div>'
        )
    if extra_notes:
        blocks.append(
            f'<div class="digest-row"><b>Extra stage summaries:</b><ul class="extra-list">{"".join(extra_notes)}</ul></div>'
        )

    return "".join(blocks) if blocks else '<p class="muted">Không có dữ liệu tổng hợp cấp trang.</p>'


def render_audit_html(
    records: list[dict[str, Any]],
    *,
    page_images: dict[str, bytes] | None = None,
    page_layers: dict[str, dict[str, bytes]] | None = None,
    manga_titles_by_id: dict[str, str] | None = None,
    chapter_numbers_by_id: dict[str, str] | None = None,
    export_id: str = "single-page",
    source_label: str | None = None,
    manga_titles: list[str] | None = None,
    coords: str = "normalized",
    compact: bool = False,
    dq_report: dict[str, Any] | None = None,
    options: AuditPdfOptions | None = None,
) -> str:
    """Render self-contained print-optimized HTML + inline SVG audit report."""
    opts = options or AuditPdfOptions()
    img_map = page_images or {}
    layer_map = page_layers or {}
    mt_map = manga_titles_by_id or {}
    ch_map = chapter_numbers_by_id or {}

    total_pages = len(records)
    rendered_records = records[: max(1, opts.max_pages)]
    stats = _compute_dataset_stats(records)
    models = _collect_provenance_models(records)
    stage_versions = _collect_stage_versions(records)
    seq_rows = _collect_chapter_sequence_summary(records, ch_map)
    git_commit = next(
        (
            str((r.get("provenance") or {}).get("git_commit") or "")
            for r in records
            if (r.get("provenance") or {}).get("git_commit")
        ),
        "unknown",
    )
    gen_ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    resolved_titles = manga_titles or sorted(
        {mt_map.get(str((r.get("page") or {}).get("manga_id") or ""), "") for r in records} - {""}
    )
    titles_display = ", ".join(resolved_titles) if resolved_titles else "Không rõ tên"

    capped_banner = ""
    if len(rendered_records) < total_pages:
        capped_banner = (
            f'<div class="notice">Lưu ý: PDF hiển thị <b>{len(rendered_records)}/{total_pages}</b> trang '
            "do giới hạn <code>pdf_max_pages</code>. Toàn bộ dữ liệu đặc trưng vẫn có đầy đủ trong tệp JSON/JSONL.</div>"
        )

    missing_summary = (
        ", ".join(f"{_esc(k)} ({v})" for k, v in sorted(stats["missing_components"].items())) or "Không có"
    )

    # Models table
    models_html = (
        '<table class="data-tbl"><thead><tr><th>Model Key</th><th>License</th><th>Weights SHA-256</th></tr></thead><tbody>'
        + "".join(
            f'<tr><td class="mono fw">{_esc(m["model_key"])}</td><td>{_esc(m["license_class"])}</td>'
            f'<td class="mono">{_esc(m["weights_sha256"][:24])}{"…" if len(m["weights_sha256"]) > 24 else ""}</td></tr>'
            for m in models
        )
        + "</tbody></table>"
        if models
        else '<p class="muted">Chưa ghi nhận model weights nào trong provenance.</p>'
    )

    stage_ver_html = (
        '<div class="chip-wrap">'
        + "".join(f'<span class="chip">{_esc(k)} <code>{_esc(v)}</code></span>' for k, v in stage_versions.items())
        + "</div>"
        if stage_versions
        else ""
    )

    # Sequence overview section (Section 2)
    seq_section_html = ""
    if seq_rows:
        seq_tr = "".join(
            f"<tr><td class='fw'>{_esc(r['chapter_label'])}</td><td class='mono'>{r['pages']}</td>"
            f"<td class='mono'>{_esc(r['reid_clusters'] if r['reid_clusters'] is not None else '—')}</td>"
            f"<td class='mono'>{_esc(r['scenes'] if r['scenes'] is not None else '—')}</td>"
            f"<td class='mono'>{r['flashback_count']}</td>"
            f"<td class='mono'>{_esc(r['mnkg_nodes'] if r['mnkg_nodes'] is not None else '—')} / {_esc(r['mnkg_edges'] if r['mnkg_edges'] is not None else '—')}</td></tr>"
            for r in seq_rows
        )
        seq_section_html = (
            '<section class="section-block"><h2>2. Tổng quan cấp chương (Sequence Overview)</h2>'
            '<table class="data-tbl"><thead><tr>'
            "<th>Chương</th><th>Số trang</th><th>ReID Clusters</th><th>Scenes</th><th>Flashback Pages</th><th>MNKG (Nodes / Edges)</th>"
            f"</tr></thead><tbody>{seq_tr}</tbody></table></section>"
        )

    # Per-page sections (Section 3)
    page_sections: list[str] = []
    for idx, rec in enumerate(rendered_records, 1):
        page = rec.get("page") or {}
        curation = rec.get("curation") or {}
        bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
        feats = rec.get("features") or {}
        puid = str(page.get("page_uid") or "")
        mid = str(page.get("manga_id") or "")
        cid = str(page.get("chapter_id") or "")
        m_title = mt_map.get(mid) or (resolved_titles[0] if resolved_titles else "Manga")
        ch_num = ch_map.get(cid) or cid[:8]
        p_num = page.get("page_number") or idx
        orig_w, orig_h = _get_page_dims(rec)
        reading_dir = str(bundle.get("reading_direction") or "rtl").upper()
        cur_status = str(curation.get("effective_status") or curation.get("status") or "PENDING")
        cur_flags = ", ".join(str(f) for f in (curation.get("flags") or []))
        stale_count = sum(1 for fv in feats.values() if isinstance(fv, dict) and fv.get("is_stale"))
        comp_modes = bundle.get("component_modes") or {}
        comp_mode_str = ", ".join(f"{k}:{v}" for k, v in comp_modes.items()) if isinstance(comp_modes, dict) else ""
        miss_str = ", ".join(str(x) for x in (bundle.get("missing_components") or []))

        opt_img = _optimize_image_to_jpeg_data_url(
            img_map.get(puid),
            max_width=opts.image_max_width,
            quality=opts.image_jpeg_quality,
        )
        img_url = opt_img[0] if opt_img else None
        overlay_svg = _build_overlay_svg(
            bundle,
            coords_mode=coords,
            orig_w=orig_w,
            orig_h=orig_h,
            layers=opts.layers,
        )

        if img_url:
            orig_card = (
                '<div class="visual-col"><div class="visual-label">Ảnh gốc nguyên vẹn (Original Page)</div>'
                f'<div class="img-frame"><img src="{img_url}" alt="Original page {p_num}" /></div></div>'
            )
            ov_card = (
                '<div class="visual-col"><div class="visual-label">Lớp phủ cấu trúc SVG (Annotated Overlay)</div>'
                f'<div class="img-frame"><img src="{img_url}" alt="Annotated page {p_num}" />{overlay_svg}</div></div>'
            )
        else:
            missing_box = '<div class="missing-img">Không tải được ảnh gốc từ kho lưu trữ.</div>'
            orig_card = f'<div class="visual-col"><div class="visual-label">Ảnh gốc nguyên vẹn</div>{missing_box}</div>'
            ov_card = (
                '<div class="visual-col"><div class="visual-label">Lớp phủ cấu trúc SVG</div>'
                f'<div class="img-frame missing-svg-host" style="aspect-ratio:{orig_w}/{orig_h}">{overlay_svg}</div></div>'
            )

        visual_grid = (
            f'<div class="visual-grid">{orig_card}{ov_card}</div>'
            if opts.include_original
            else f'<div class="visual-grid single">{ov_card}</div>'
        )

        # Auxiliary layers strip
        layers_strip_html = ""
        if opts.include_layer_strips:
            pg_layers = layer_map.get(puid) or {}
            layer_cards: list[str] = []
            for lk, ltitle in AUX_LAYER_ORDER:
                opt_l = _optimize_image_to_jpeg_data_url(
                    pg_layers.get(lk),
                    max_width=opts.layer_thumb_width,
                    quality=opts.layer_jpeg_quality,
                )
                if opt_l:
                    layer_cards.append(
                        f'<div class="layer-card"><div class="layer-lbl">{_esc(ltitle)} ({_esc(lk)})</div>'
                        f'<img src="{opt_l[0]}" alt="{_esc(lk)}" /></div>'
                    )
            if layer_cards:
                layers_strip_html = f'<div class="layer-strip">{"".join(layer_cards)}</div>'

        comp_missing_parts: list[str] = []
        if comp_mode_str:
            comp_missing_parts.append(f"component_modes: {_esc(comp_mode_str)}")
        if miss_str:
            comp_missing_parts.append(f"missing: {_esc(miss_str)}")
        pg_sub_html = f'<div class="pg-sub mono">{" | ".join(comp_missing_parts)}</div>' if comp_missing_parts else ""

        stale_badge = (
            f'<span class="pill st-fail">STALE: {stale_count}</span>'
            if stale_count
            else '<span class="pill st-pass">FRESH</span>'
        )
        cur_flags_html = f" [{_esc(cur_flags)}]" if cur_flags else ""
        page_sections.append(
            f'<article class="audit-page">'
            f'<header class="pg-head">'
            f'<div class="pg-title">{_esc(m_title)} • Ch.{_esc(ch_num)} • Trang #{_esc(p_num)}</div>'
            f'<div class="pg-meta mono">'
            f"UID: {_esc(puid)} · {orig_w}×{orig_h}px · {reading_dir} · Curation: <b>{_esc(cur_status)}</b>"
            f"{cur_flags_html} · {len(feats)} stages · {stale_badge}"
            f"</div>"
            f"{pg_sub_html}"
            f"</header>"
            f"{visual_grid}"
            f"{layers_strip_html}"
            f"<h3>A. Văn bản, OCR, Bong bóng &amp; Người nói</h3>{_render_text_table(rec)}"
            f"<h3>B. Khung tranh, Điện ảnh &amp; Thẻ WD</h3>{_render_panels_table(rec)}"
            f"<h3>C. Nhân vật, Cảm xúc, Tư thế &amp; ReID</h3>{_render_entities_table(rec)}"
            f"<h3>D. Tổng hợp cấp trang &amp; Trạng thái Stage</h3>{_render_page_digest_block(rec)}"
            f"</article>"
        )

    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>Báo cáo Kiểm định AI — {_esc(export_id)}</title>
<style>
  @page {{ size: A4 portrait; margin: 10mm; }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: "Segoe UI", "Noto Sans", "DejaVu Sans", Arial, sans-serif;
    font-size: 9px;
    line-height: 1.35;
    color: #0f172a;
    background: #ffffff;
    margin: 0;
    padding: 0;
  }}
  h1 {{ font-size: 18px; margin: 0 0 6px; color: #0f172a; }}
  h2 {{ font-size: 12px; margin: 12px 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid #cbd5e1; color: #1e293b; }}
  h3 {{ font-size: 9.5px; margin: 9px 0 3px; color: #1e293b; break-after: avoid; }}
  code, .mono {{ font-family: "Consolas", "DejaVu Sans Mono", monospace; }}
  .fw {{ font-weight: 700; }}
  .muted {{ color: #475569; font-style: italic; }}
  .cover-banner {{
    border: 1.5px solid #0f172a;
    border-left: 6px solid #f97316;
    border-radius: 6px;
    padding: 12px 14px;
    background: #f8fafc;
    margin-bottom: 10px;
  }}
  .meta-line {{ font-size: 8.8px; color: #334155; margin: 2px 0; }}
  .kpi-grid {{
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    margin: 8px 0 10px;
  }}
  .kpi-card {{
    border: 1px solid #cbd5e1;
    border-radius: 5px;
    padding: 6px 8px;
    background: #ffffff;
  }}
  .kpi-val {{ font-size: 14px; font-weight: 800; color: #0f172a; }}
  .kpi-lbl {{ font-size: 7.5px; color: #475569; text-transform: uppercase; letter-spacing: 0.03em; }}
  .legend-row {{ display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0; font-size: 8.5px; }}
  .leg-item {{ display: inline-flex; align-items: center; gap: 4px; border: 1px solid #cbd5e1; border-radius: 4px; padding: 2px 6px; }}
  .swatch {{ display: inline-block; width: 10px; height: 10px; border-radius: 2px; }}
  .directive {{
    border: 1px solid #f59e0b;
    background: #fffbeb;
    border-radius: 5px;
    padding: 8px 10px;
    font-size: 8.4px;
    margin-top: 8px;
  }}
  .notice {{
    border: 1px solid #d97706;
    background: #fef3c7;
    padding: 6px 9px;
    border-radius: 4px;
    font-size: 8.4px;
    margin: 6px 0;
  }}
  .dq-summary {{ margin-bottom: 5px; display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }}
  .pill {{
    display: inline-block;
    padding: 1px 5px;
    border-radius: 3px;
    font-size: 7.6px;
    font-weight: 700;
    border: 1px solid transparent;
  }}
  .st-pass {{ background: #dcfce7; color: #166534; border-color: #86efac; }}
  .st-warn {{ background: #fef3c7; color: #92400e; border-color: #fcd34d; }}
  .st-fail {{ background: #fee2e2; color: #991b1b; border-color: #fca5a5; }}
  .audit-page {{ page-break-before: always; break-before: page; }}
  .pg-head {{
    border-bottom: 2px solid #0f172a;
    padding-bottom: 4px;
    margin-bottom: 6px;
  }}
  .pg-title {{ font-size: 12px; font-weight: 800; color: #0f172a; }}
  .pg-meta {{ font-size: 7.8px; color: #334155; margin-top: 2px; }}
  .pg-sub {{ font-size: 7.3px; color: #475569; margin-top: 1px; }}
  .visual-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-bottom: 6px;
    break-inside: avoid;
  }}
  .visual-grid.single {{ grid-template-columns: 1fr; max-width: 72%; margin: 0 auto 6px; }}
  .visual-col {{ border: 1px solid #cbd5e1; border-radius: 4px; padding: 4px; background: #f8fafc; }}
  .visual-label {{ font-size: 7.8px; font-weight: 700; color: #334155; margin-bottom: 3px; text-align: center; }}
  .img-frame {{ position: relative; width: 100%; background: #ffffff; border: 1px solid #e2e8f0; }}
  .img-frame img {{ display: block; width: 100%; height: auto; }}
  .missing-img {{ padding: 48px 12px; text-align: center; color: #64748b; border: 1px dashed #94a3b8; }}
  .missing-svg-host {{ background: #f8fafc; }}
  .layer-strip {{
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    margin-bottom: 6px;
    break-inside: avoid;
  }}
  .layer-card {{ border: 1px solid #cbd5e1; border-radius: 4px; padding: 3px; background: #f8fafc; }}
  .layer-lbl {{ font-size: 7px; font-weight: 700; color: #475569; margin-bottom: 2px; text-align: center; }}
  .layer-card img {{ display: block; width: 100%; height: auto; max-height: 150px; object-fit: contain; background: #fff; }}
  .data-tbl {{
    width: 100%;
    border-collapse: collapse;
    font-size: 7.6px;
    margin-bottom: 5px;
    table-layout: fixed;
    word-break: break-word;
  }}
  .data-tbl th {{
    background: #e2e8f0;
    color: #0f172a;
    text-align: left;
    font-weight: 700;
    padding: 3px 4px;
    border: 1px solid #cbd5e1;
  }}
  .data-tbl td {{
    padding: 3px 4px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
  }}
  .data-tbl tr {{ break-inside: avoid; }}
  .row-warn td {{ background: #fffbeb; }}
  .row-fail td {{ background: #fef2f2; }}
  .sub {{ color: #475569; font-size: 7px; margin-top: 1px; }}
  .tiny-col {{ font-size: 7px; }}
  .ocr-raw {{ color: #9a3412; font-family: "Consolas", monospace; font-size: 7.2px; }}
  .ocr-norm {{ color: #0f172a; font-weight: 600; }}
  .rem {{ color: #334155; font-size: 7px; margin-top: 1px; }}
  .digest-row {{ font-size: 7.7px; margin: 4px 0; break-inside: avoid; }}
  .rag-pre {{
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    padding: 5px 7px;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: "Consolas", "DejaVu Sans Mono", monospace;
    font-size: 7.3px;
    margin: 3px 0;
  }}
  .chip-wrap {{ display: flex; flex-wrap: wrap; gap: 3px; margin-top: 2px; }}
  .chip {{
    display: inline-block;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 3px;
    padding: 1px 4px;
    font-size: 6.9px;
    font-family: "Consolas", monospace;
  }}
  .chip-stale {{
    display: inline-block;
    border: 1px solid #fca5a5;
    background: #fee2e2;
    color: #991b1b;
    border-radius: 3px;
    padding: 1px 4px;
    font-size: 6.9px;
    font-family: "Consolas", monospace;
  }}
  .extra-list {{ margin: 2px 0 0 14px; padding: 0; font-size: 7.2px; }}
</style>
</head>
<body>
  <section class="cover-banner">
    <h1>Báo cáo Kiểm định Chất lượng Trích xuất Ngữ nghĩa (AI Audit PDF)</h1>
    <div class="meta-line"><b>Mã gói:</b> <code>{_esc(export_id)}</code> · <b>Nguồn:</b> {_esc(source_label or "—")} · <b>Manga:</b> {_esc(titles_display)}</div>
    <div class="meta-line"><b>Thời gian xuất:</b> {_esc(gen_ts)} · <b>Git commit:</b> <code>{_esc(git_commit)}</code> · <b>Coords:</b> <code>{_esc(coords)}</code> · <b>Compact:</b> <code>{compact}</code></div>
    {capped_banner}
  </section>

  <section>
    <h2>1. Tóm tắt tổng quan (Executive Summary)</h2>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-val">{stats["pages"]}</div><div class="kpi-lbl">Tổng số trang</div></div>
      <div class="kpi-card"><div class="kpi-val">{stats["total_panels"]} <span style="font-size:9px;color:#475569">(med {stats["median_panels"]})</span></div><div class="kpi-lbl">Khung tranh (Panels)</div></div>
      <div class="kpi-card"><div class="kpi-val">{stats["total_balloons"]}</div><div class="kpi-lbl">Bong bóng thoại</div></div>
      <div class="kpi-card"><div class="kpi-val">{stats["total_texts"]}</div><div class="kpi-lbl">Vùng văn bản (OCR)</div></div>
      <div class="kpi-card"><div class="kpi-val">{stats["total_faces"]} / {stats["total_bodies"]}</div><div class="kpi-lbl">Entities (Face / Body)</div></div>
      <div class="kpi-card"><div class="kpi-val">{stats["total_sfx"]}</div><div class="kpi-lbl">Hiệu ứng âm thanh (SFX)</div></div>
      <div class="kpi-card"><div class="kpi-val">{stats["stale_stages"]}</div><div class="kpi-lbl">Stage bị cũ (Stale)</div></div>
      <div class="kpi-card"><div class="kpi-val" style="font-size:9.5px">{missing_summary}</div><div class="kpi-lbl">Missing Components</div></div>
    </div>

    <div class="legend-row">
      <span class="leg-item"><span class="swatch" style="background:#f97316"></span> Khung tranh (Panels #order)</span>
      <span class="leg-item"><span class="swatch" style="background:#0ea5e9"></span> Bong bóng (Balloons + tail_tip)</span>
      <span class="leg-item"><span class="swatch" style="background:#22c55e"></span> Văn bản (Text order:id)</span>
      <span class="leg-item"><span class="swatch" style="background:#a855f7"></span> Nhân vật (Entities F#/B#)</span>
    </div>

    <h2>Cổng Kiểm định Chất lượng Tự động (DQ-01…20)</h2>
    {_render_dq_section(dq_report)}

    <h2>Mô hình &amp; Phiên bản Stage (Provenance)</h2>
    {models_html}
    {stage_ver_html}

    <div class="directive">
      <b>Hướng dẫn dành cho AI Kiểm định bên ngoài:</b> So sánh trực tiếp <b>Ảnh gốc nguyên vẹn</b> bên trái với <b>Lớp phủ SVG</b> bên phải và các bảng trích xuất A/B/C/D.
      Tập trung phát hiện: (1) bỏ sót/cắt nhầm khung, bóng thoại, lời dẫn; (2) lỗi OCR ở chữ xoay nghiêng/phông truyện tranh;
      (3) gán sai người nói/đuôi thoại; (4) lỗi phân loại cảm xúc, shot angle, SFX, RAG doc. Xem thêm <code>ai_audit_prompt.md</code> trong gói ZIP.
    </div>
  </section>

  {seq_section_html}
  {"".join(page_sections)}
</body>
</html>"""


def _render_playwright_pdf_sync(html_str: str, export_id: str) -> bytes:
    """Render HTML string to A4 PDF bytes via Playwright Chromium in a dedicated Proactor loop thread."""
    from playwright.async_api import async_playwright

    loop = asyncio.ProactorEventLoop() if sys.platform == "win32" else asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    tmp_path: Path | None = None
    try:
        html_bytes = html_str.encode("utf-8")
        use_file = len(html_bytes) >= _LARGE_HTML_THRESHOLD_BYTES
        if use_file:
            fd, raw_name = tempfile.mkstemp(prefix="semantic_audit_", suffix=".html")
            os.close(fd)
            tmp_path = Path(raw_name)
            tmp_path.write_bytes(html_bytes)

        safe_id = html.escape(export_id)

        async def _run() -> bytes:
            async with async_playwright() as p:
                browser = await p.chromium.launch(headless=True)
                try:
                    page = await browser.new_page()
                    if tmp_path is not None:
                        await page.goto(tmp_path.as_uri(), wait_until="load", timeout=120_000)
                    else:
                        await page.set_content(html_str, wait_until="load", timeout=120_000)
                    return await page.pdf(
                        format="A4",
                        print_background=True,
                        display_header_footer=True,
                        header_template=f'<div style="width:100%;font-size:7px;color:#64748b;padding:0 10mm;display:flex;justify-content:space-between;"><span>Semantic Lab AI Audit — {safe_id}</span><span>Manga-Reviews-Management</span></div>',
                        footer_template='<div style="width:100%;font-size:7px;color:#64748b;padding:0 10mm;display:flex;justify-content:space-between;"><span>Đối chiếu Ảnh gốc ↔ Lớp phủ SVG ↔ Dữ liệu trích xuất</span><span>Trang <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
                        margin={"top": "12mm", "bottom": "12mm", "left": "9mm", "right": "9mm"},
                    )
                finally:
                    await browser.close()

        return loop.run_until_complete(_run())
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
        loop.close()


def _load_unicode_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for path in candidates:
        if os.path.isfile(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def _render_pillow_fallback_pdf(
    records: list[dict[str, Any]],
    *,
    page_images: dict[str, bytes],
    manga_titles_by_id: dict[str, str],
    chapter_numbers_by_id: dict[str, str],
    export_id: str,
    source_label: str | None,
    manga_titles: list[str],
    coords: str,
    dq_report: dict[str, Any] | None,
    options: AuditPdfOptions,
) -> bytes:
    """Pure-Python Pillow multi-page A4 150-DPI PDF fallback when Chromium is unavailable."""
    W, H = 1240, 1754
    f_h1 = _load_unicode_font(28)
    f_h2 = _load_unicode_font(19)
    f_txt = _load_unicode_font(14)
    f_sm = _load_unicode_font(12)

    stats = _compute_dataset_stats(records)
    pages_pil: list[Image.Image] = []

    # Cover page
    cover = Image.new("RGB", (W, H), (255, 255, 255))
    cd = ImageDraw.Draw(cover)
    cd.rectangle([48, 48, W - 48, 170], fill=(248, 250, 252), outline=(15, 23, 42), width=2)
    cd.rectangle([48, 48, 58, 170], fill=(249, 115, 22))
    cd.text((76, 68), "Semantic Lab — AI Audit Report (Pillow Fallback)", fill=(15, 23, 42), font=f_h1)
    cd.text(
        (76, 110),
        f"Export: {export_id} | Source: {source_label or '—'} | Coords: {coords}",
        fill=(51, 65, 85),
        font=f_txt,
    )
    cd.text(
        (76, 134),
        f"Manga: {', '.join(manga_titles) if manga_titles else '—'} | Pages: {stats['pages']}",
        fill=(51, 65, 85),
        font=f_txt,
    )

    y = 210
    cd.text((48, y), "1. Executive Summary", fill=(15, 23, 42), font=f_h2)
    y += 34
    summary_lines = [
        f"Total pages: {stats['pages']} (rendered: {min(len(records), options.max_pages)})",
        f"Panels: {stats['total_panels']} (median/page: {stats['median_panels']})",
        f"Balloons: {stats['total_balloons']} | Text elements: {stats['total_texts']}",
        f"Entities: {stats['total_faces']} face / {stats['total_bodies']} body | SFX: {stats['total_sfx']}",
        f"Stale stages: {stats['stale_stages']}",
    ]
    for line in summary_lines:
        cd.text((64, y), line, fill=(30, 41, 59), font=f_txt)
        y += 24

    y += 18
    cd.text((48, y), "2. Overlay Color Legend", fill=(15, 23, 42), font=f_h2)
    y += 32
    legend_items = [
        ((249, 115, 22), "Orange: Panels (#order)"),
        ((14, 165, 233), "Cyan: Balloons (polygon + tail_tip)"),
        ((34, 197, 94), "Green: Text elements (order:text_id)"),
        ((168, 85, 247), "Purple: Entities (face/body)"),
    ]
    for col, lbl in legend_items:
        cd.rectangle([64, y + 3, 80, y + 19], fill=col)
        cd.text((92, y), lbl, fill=(30, 41, 59), font=f_txt)
        y += 26

    if isinstance(dq_report, dict):
        y += 22
        summ = dq_report.get("summary") or {}
        cd.text(
            (48, y),
            f"3. DQ Gate Summary: {summ.get('pass', 0)} PASS | {summ.get('warn', 0)} WARN | {summ.get('fail', 0)} FAIL",
            fill=(15, 23, 42),
            font=f_h2,
        )
        y += 32
        for item in (dq_report.get("results") or [])[:30]:
            if not isinstance(item, dict) or y > H - 80:
                break
            st = str(item.get("status") or "PASS")
            st_col = (185, 28, 28) if st == "FAIL" else (180, 83, 9) if st == "WARN" else (22, 101, 52)
            cd.text(
                (64, y),
                f"[{st}] {item.get('code')} — {item.get('title')}: {item.get('value')}",
                fill=st_col,
                font=f_sm,
            )
            y += 20

    pages_pil.append(cover)

    # Per-page audit sheets
    for idx, rec in enumerate(records[: max(1, options.max_pages)], 1):
        canvas = Image.new("RGB", (W, H), (255, 255, 255))
        draw = ImageDraw.Draw(canvas)
        page = rec.get("page") or {}
        bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
        puid = str(page.get("page_uid") or "")
        mid = str(page.get("manga_id") or "")
        cid = str(page.get("chapter_id") or "")
        title = manga_titles_by_id.get(mid) or (manga_titles[0] if manga_titles else "Manga")
        ch_num = chapter_numbers_by_id.get(cid) or cid[:8]
        p_num = page.get("page_number") or idx
        orig_w, orig_h = _get_page_dims(rec)

        draw.text((48, 34), f"{title} • Ch.{ch_num} • Page #{p_num}", fill=(15, 23, 42), font=f_h2)
        draw.text((48, 60), f"UID: {puid} | {orig_w}x{orig_h}px | {coords}", fill=(71, 85, 105), font=f_sm)
        draw.line([(48, 84), (W - 48, 84)], fill=(15, 23, 42), width=2)

        raw_bytes = page_images.get(puid)
        base_img: Image.Image | None = None
        if raw_bytes:
            try:
                with Image.open(io.BytesIO(raw_bytes)) as src:
                    base_img = _to_rgb_white_bg(src).copy()
            except Exception:
                base_img = None

        # Fit side-by-side images inside top region (y=100..960)
        box_w = (W - 120) // 2 if options.include_original else (W - 96)
        box_h = 840
        scale = min(box_w / orig_w, box_h / orig_h)
        disp_w = max(10, round(orig_w * scale))
        disp_h = max(10, round(orig_h * scale))

        if base_img is not None:
            resized = base_img.resize((disp_w, disp_h), Image.Resampling.LANCZOS)
        else:
            resized = Image.new("RGB", (disp_w, disp_h), (241, 245, 249))
            rd = ImageDraw.Draw(resized)
            rd.text((16, disp_h // 2), "Image unavailable", fill=(100, 116, 139), font=f_txt)

        if options.include_original:
            draw.text((48, 94), "Original Page", fill=(51, 65, 85), font=f_sm)
            canvas.paste(resized, (48, 114))
            draw.rectangle([48, 114, 48 + disp_w, 114 + disp_h], outline=(203, 213, 225), width=1)
            ov_x = 48 + box_w + 24
        else:
            ov_x = 48 + (box_w - disp_w) // 2

        ov_img = resized.copy()
        od = ImageDraw.Draw(ov_img)
        sx = disp_w / orig_w
        sy = disp_h / orig_h

        if "panels" in options.layers:
            for p in bundle.get("panels") or []:
                if isinstance(p, dict):
                    x1, y1, x2, y2 = _bbox_to_viewbox(p.get("bbox"), coords, orig_w, orig_h)
                    od.rectangle([x1 * sx, y1 * sy, x2 * sx, y2 * sy], outline=(249, 115, 22), width=3)
                    od.text((x1 * sx + 4, y1 * sy + 4), f"#{int(p.get('order', 0)) + 1}", fill=(234, 88, 12), font=f_sm)
        if "balloons" in options.layers:
            for b in bundle.get("balloons") or []:
                if isinstance(b, dict):
                    poly = b.get("polygon")
                    if isinstance(poly, list) and len(poly) >= 3:
                        pts = [
                            (px * sx, py * sy)
                            for px, py in (_point_to_viewbox(pt, coords, orig_w, orig_h) for pt in poly)
                        ]
                        od.polygon(pts, outline=(14, 165, 233), width=2)
                    else:
                        x1, y1, x2, y2 = _bbox_to_viewbox(b.get("bbox"), coords, orig_w, orig_h)
                        od.rectangle([x1 * sx, y1 * sy, x2 * sx, y2 * sy], outline=(14, 165, 233), width=2)
                    tail = b.get("tail_tip")
                    if isinstance(tail, (list, tuple)) and len(tail) >= 2:
                        tx, ty = _point_to_viewbox(tail, coords, orig_w, orig_h)
                        od.ellipse([tx * sx - 4, ty * sy - 4, tx * sx + 4, ty * sy + 4], fill=(14, 165, 233))
        if "text" in options.layers:
            for t in bundle.get("text_elements") or []:
                if isinstance(t, dict):
                    x1, y1, x2, y2 = _bbox_to_viewbox(t.get("bbox"), coords, orig_w, orig_h)
                    od.rectangle([x1 * sx, y1 * sy, x2 * sx, y2 * sy], outline=(34, 197, 94), width=2)
        if "entities" in options.layers:
            for e in bundle.get("entities") or []:
                if isinstance(e, dict):
                    x1, y1, x2, y2 = _bbox_to_viewbox(e.get("bbox"), coords, orig_w, orig_h)
                    od.rectangle([x1 * sx, y1 * sy, x2 * sx, y2 * sy], outline=(168, 85, 247), width=2)

        draw.text((ov_x, 94), "Annotated Overlay", fill=(51, 65, 85), font=f_sm)
        canvas.paste(ov_img, (ov_x, 114))
        draw.rectangle([ov_x, 114, ov_x + disp_w, 114 + disp_h], outline=(203, 213, 225), width=1)

        # Bottom structured text digest
        ty = 114 + disp_h + 24
        draw.text((48, ty), "Extracted Text & Stage Summary", fill=(15, 23, 42), font=f_h2)
        ty += 28
        for t in (bundle.get("text_elements") or [])[:18]:
            if not isinstance(t, dict) or ty > H - 140:
                break
            norm = str(t.get("normalized") or t.get("ocr_raw") or "")[:95]
            draw.text(
                (56, ty),
                f"#{t.get('global_reading_order', '?')} {t.get('text_id', '')} [{t.get('panel_id', '-')}/{t.get('balloon_id', '-')}] {norm}",
                fill=(30, 41, 59),
                font=f_sm,
            )
            ty += 19

        rag_txt = str(_extract_feature_payload(rec, "rag.page_doc").get("doc_text") or "")
        if rag_txt and ty < H - 80:
            ty += 12
            draw.text((48, ty), "RAG Doc (excerpt):", fill=(15, 23, 42), font=f_sm)
            ty += 18
            for ln in rag_txt.splitlines()[:12]:
                if ty > H - 50:
                    break
                draw.text((56, ty), ln[:110], fill=(71, 85, 105), font=f_sm)
                ty += 16

        pages_pil.append(canvas)

    buf = io.BytesIO()
    pages_pil[0].save(
        buf,
        format="PDF",
        save_all=True,
        append_images=pages_pil[1:],
        resolution=150.0,
    )
    return buf.getvalue()


async def render_audit_pdf_bytes(
    html_str: str,
    records: list[dict[str, Any]],
    *,
    page_images: dict[str, bytes],
    manga_titles_by_id: dict[str, str],
    chapter_numbers_by_id: dict[str, str],
    export_id: str,
    source_label: str | None,
    manga_titles: list[str],
    coords: str,
    dq_report: dict[str, Any] | None,
    options: AuditPdfOptions | None = None,
) -> tuple[bytes, RenderEngineUsed]:
    """Render audit PDF via Playwright Chromium (primary) or Pillow fallback."""
    opts = options or AuditPdfOptions()
    if opts.render_engine != "pillow":
        try:
            pdf_bytes = await asyncio.to_thread(_render_playwright_pdf_sync, html_str, export_id)
            if pdf_bytes and pdf_bytes.startswith(b"%PDF-"):
                return pdf_bytes, "playwright_chromium"
        except Exception as exc:
            logger.warning("Playwright Chromium PDF render failed; falling back to Pillow PDF: %s", exc)

    pdf_bytes = await asyncio.to_thread(
        _render_pillow_fallback_pdf,
        records,
        page_images=page_images,
        manga_titles_by_id=manga_titles_by_id,
        chapter_numbers_by_id=chapter_numbers_by_id,
        export_id=export_id,
        source_label=source_label,
        manga_titles=manga_titles,
        coords=coords,
        dq_report=dq_report,
        options=opts,
    )
    return pdf_bytes, "pillow_fallback"


class SemanticAuditPdfService:
    """Domain service orchestrating image fetching, HTML/SVG/PDF rendering & ZIP bundling."""

    def __init__(self, db: Any, record_svc: Any) -> None:
        self.db = db
        self.record_svc = record_svc

    async def _resolve_chapter_numbers(self, chapter_ids: set[str]) -> dict[str, str]:
        if not chapter_ids:
            return {}
        col = get_collection(self.db, "chapters")
        if col is None:
            return {}
        q_ids: list[Any] = []
        for cid in chapter_ids:
            q_ids.append(cid)
            if ObjectId.is_valid(cid):
                q_ids.append(ObjectId(cid))
        out: dict[str, str] = {}
        try:
            docs = await col.find({"_id": {"$in": q_ids}}, {"chapter_number": 1}).to_list(length=len(q_ids) + 10)
            for doc in docs:
                out[str(doc["_id"])] = str(doc.get("chapter_number") or "")
        except Exception:
            pass
        return out

    async def _resolve_manga_titles(self, manga_ids: set[str]) -> dict[str, str]:
        if not manga_ids:
            return {}
        col = get_collection(self.db, "mangas")
        if col is None:
            return {}
        q_ids: list[Any] = []
        for mid in manga_ids:
            q_ids.append(mid)
            if ObjectId.is_valid(mid):
                q_ids.append(ObjectId(mid))
        out: dict[str, str] = {}
        try:
            docs = await col.find({"_id": {"$in": q_ids}}, {"title": 1}).to_list(length=len(q_ids) + 10)
            for doc in docs:
                t = doc.get("title")
                if isinstance(t, str) and t.strip():
                    out[str(doc["_id"])] = t.strip()
        except Exception:
            pass
        return out

    async def _fetch_page_media(
        self,
        records: list[dict[str, Any]],
        *,
        include_layer_strips: bool,
        progress_tracker: Any | None = None,
        pct_start: int = 28,
        pct_end: int = 48,
    ) -> tuple[dict[str, bytes], dict[str, dict[str, bytes]]]:
        page_images: dict[str, bytes] = {}
        page_layers: dict[str, dict[str, bytes]] = {}
        total = len(records)
        emit_every = 1 if total <= 10 else max(1, total // 12)
        for idx, rec in enumerate(records, 1):
            puid = str((rec.get("page") or {}).get("page_uid") or "")
            if not puid:
                continue
            try:
                img_bytes, _ = await self.record_svc.get_page_image_bytes(puid)
                if img_bytes:
                    page_images[puid] = img_bytes
            except Exception:
                pass
            if include_layer_strips:
                bundle = rec.get("bundle") if isinstance(rec.get("bundle"), dict) else {}
                avail_urls = bundle.get("layer_urls") or {}
                pg_l: dict[str, bytes] = {}
                for lk, _ in AUX_LAYER_ORDER:
                    if avail_urls and lk not in avail_urls:
                        continue
                    try:
                        lb, _ = await self.record_svc.get_page_layer_bytes(puid, lk)
                        if lb:
                            pg_l[lk] = lb
                    except Exception:
                        continue
                if pg_l:
                    page_layers[puid] = pg_l
            if progress_tracker is not None and (idx == 1 or idx == total or idx % emit_every == 0):
                pct = pct_start + ((pct_end - pct_start) * idx / max(1, total))
                await progress_tracker.update(
                    phase="media",
                    step_label="Đang tải ảnh gốc & lớp ảnh phụ từ MinIO",
                    progress_pct=pct,
                    current=idx,
                    total=total,
                    detail=f"{idx}/{total} trang",
                )
        return page_images, page_layers

    async def build_dataset_audit_artifacts(
        self,
        records: list[dict[str, Any]],
        *,
        export_id: str,
        source_label: str | None,
        manga_titles: list[str],
        coords: CoordMode,
        compact: bool,
        dq_report: dict[str, Any] | None,
        options: AuditPdfOptions | None = None,
        progress_tracker: Any | None = None,
        progress_range: tuple[int, int] = (28, 86),
    ) -> AuditArtifactBundle:
        opts = options or AuditPdfOptions()
        p_start, p_end = progress_range
        span = max(1, p_end - p_start)
        if opts.include_pdf and opts.include_page_images:
            media_end = p_start + round(span * 0.35)
            pdf_end = media_end + round(span * 0.35)
            ov_end = p_end
        elif opts.include_pdf:
            media_end = p_start + round(span * 0.45)
            pdf_end = p_end
            ov_end = p_end
        elif opts.include_page_images:
            media_end = p_start + round(span * 0.45)
            pdf_end = media_end
            ov_end = p_end
        else:
            media_end = p_end
            pdf_end = p_end
            ov_end = p_end

        capped = records[: max(1, opts.max_pages)]
        manga_ids = {str((r.get("page") or {}).get("manga_id") or "") for r in records} - {""}
        chapter_ids = {str((r.get("page") or {}).get("chapter_id") or "") for r in records} - {""}
        mt_map = await self._resolve_manga_titles(manga_ids)
        ch_map = await self._resolve_chapter_numbers(chapter_ids)
        resolved_titles = manga_titles or sorted({mt_map[m] for m in manga_ids if m in mt_map})

        # Fetch full media for all records when bulk page images are enabled; otherwise only capped PDF pages
        media_records = records if opts.include_page_images else capped
        page_images, page_layers = await self._fetch_page_media(
            media_records,
            include_layer_strips=opts.include_layer_strips,
            progress_tracker=progress_tracker,
            pct_start=p_start,
            pct_end=media_end,
        )

        pdf_bytes: bytes | None = None
        engine_used: RenderEngineUsed | None = None
        rendered_pages = 0
        if opts.include_pdf:
            if progress_tracker is not None:
                await progress_tracker.update(
                    phase="pdf",
                    step_label="Đang dựng HTML & lớp phủ SVG cho báo cáo PDF",
                    progress_pct=media_end + 1,
                    current=0,
                    total=len(capped),
                    detail=f"{len(capped)} trang",
                )
            html_str = render_audit_html(
                records,
                page_images=page_images,
                page_layers=page_layers,
                manga_titles_by_id=mt_map,
                chapter_numbers_by_id=ch_map,
                export_id=export_id,
                source_label=source_label,
                manga_titles=resolved_titles,
                coords=coords,
                compact=compact,
                dq_report=dq_report,
                options=opts,
            )
            if progress_tracker is not None:
                await progress_tracker.update(
                    phase="pdf",
                    step_label="Đang kết xuất audit_report.pdf (Chromium / Pillow)",
                    progress_pct=media_end + max(2, round((pdf_end - media_end) * 0.4)),
                    current=len(capped),
                    total=len(capped),
                    detail=f"Đang in {len(capped)} trang PDF…",
                )
            pdf_bytes, engine_used = await render_audit_pdf_bytes(
                html_str,
                records,
                page_images=page_images,
                manga_titles_by_id=mt_map,
                chapter_numbers_by_id=ch_map,
                export_id=export_id,
                source_label=source_label,
                manga_titles=resolved_titles,
                coords=coords,
                dq_report=dq_report,
                options=opts,
            )
            rendered_pages = len(capped)
            if progress_tracker is not None:
                pdf_mb = len(pdf_bytes) / (1024 * 1024)
                await progress_tracker.update(
                    phase="pdf",
                    step_label="Đã kết xuất xong audit_report.pdf",
                    progress_pct=pdf_end,
                    current=rendered_pages,
                    total=rendered_pages,
                    detail=f"{pdf_mb:.1f} MB · engine={engine_used}",
                )

        extra_zip_files: dict[str, bytes] = {}
        image_files_count = 0
        if opts.include_page_images:
            total_rec = len(records)
            emit_every = 1 if total_rec <= 10 else max(1, total_rec // 12)
            for idx, rec in enumerate(records, 1):
                page = rec.get("page") or {}
                puid = str(page.get("page_uid") or "")
                cid = str(page.get("chapter_id") or "")
                p_num = int(page.get("page_number") or idx)
                ch_num = ch_map.get(cid, "")
                stem = format_page_file_stem(ch_num, p_num, puid)

                raw_img = page_images.get(puid)
                if raw_img:
                    ext = _detect_image_ext(raw_img)
                    extra_zip_files[f"images/original/{stem}{ext}"] = raw_img
                    image_files_count += 1

                overlay_png = await asyncio.to_thread(
                    render_annotated_overlay_bytes,
                    raw_img,
                    rec,
                    coords_mode=coords,
                    layers=opts.layers,
                )
                extra_zip_files[f"images/overlay/{stem}_overlay.png"] = overlay_png
                image_files_count += 1

                if opts.include_layer_strips:
                    pg_l = page_layers.get(puid) or {}
                    for lk, _ in AUX_LAYER_ORDER:
                        lb = pg_l.get(lk)
                        if lb:
                            l_ext = _detect_image_ext(lb)
                            extra_zip_files[f"images/layers/{stem}_{lk}{l_ext}"] = lb
                            image_files_count += 1

                extra_zip_files[f"pages_json/{stem}.json"] = json.dumps(rec, ensure_ascii=False, indent=2).encode(
                    "utf-8"
                )
                if progress_tracker is not None and (idx == 1 or idx == total_rec or idx % emit_every == 0):
                    pct = pdf_end + ((ov_end - pdf_end) * idx / max(1, total_rec))
                    await progress_tracker.update(
                        phase="overlays",
                        step_label="Đang vẽ ảnh lớp phủ & xuất JSON từng trang",
                        progress_pct=pct,
                        current=idx,
                        total=total_rec,
                        detail=f"{idx}/{total_rec} trang · {image_files_count} ảnh",
                    )

        attached_files = ["records.jsonl", "dq_report.json", "manifest.json"]
        if pdf_bytes is not None:
            attached_files.insert(0, "audit_report.pdf")
        if opts.include_page_images:
            attached_files.extend(
                [
                    "images/original/ (toàn bộ ảnh gốc giữ nguyên chất lượng)",
                    "images/overlay/ (toàn bộ ảnh đã vẽ lớp phủ khung/bóng/chữ/nhân vật)",
                    "pages_json/ (JSON đặc trưng từng trang khớp tên 1-1 với ảnh)",
                ]
            )
            if opts.include_layer_strips:
                attached_files.append("images/layers/ (lineart, screentone_map, text_mask, clean_art_lite)")

        prompt_md = build_ai_audit_prompt_markdown(
            export_id=export_id,
            source_label=source_label,
            manga_titles=resolved_titles,
            record_count=len(records),
            rendered_pages=rendered_pages,
            coords=coords,
            compact=compact,
            dq_report=dq_report,
            attached_files=attached_files,
        )
        dq_json_bytes = json.dumps(dq_report or {}, ensure_ascii=False, indent=2).encode("utf-8")
        return AuditArtifactBundle(
            pdf_bytes=pdf_bytes,
            prompt_md_bytes=prompt_md.encode("utf-8"),
            dq_json_bytes=dq_json_bytes,
            engine_used=engine_used,
            rendered_pages=rendered_pages,
            total_pages=len(records),
            extra_zip_files=extra_zip_files,
            image_files_count=image_files_count,
        )

    async def build_single_page_audit_pdf(
        self,
        page_uid: str,
        *,
        coords: CoordMode = "normalized",
        options: AuditPdfOptions | None = None,
        compact: bool = False,
        progress_tracker: Any | None = None,
    ) -> tuple[bytes, RenderEngineUsed, dict[str, Any]]:
        opts = options or AuditPdfOptions()
        if progress_tracker is not None:
            await progress_tracker.update(
                phase="records",
                step_label="Đang tổng hợp hồ sơ Page Record",
                progress_pct=12,
                current=0,
                total=1,
            )
        rec = await self.record_svc.assemble_page_record(
            page_uid,
            include_payload=True,
            coords=coords,
            compact=compact,
        )
        mid = str((rec.get("page") or {}).get("manga_id") or "")
        cid = str((rec.get("page") or {}).get("chapter_id") or "")
        mt_map = await self._resolve_manga_titles({mid} if mid else set())
        ch_map = await self._resolve_chapter_numbers({cid} if cid else set())
        resolved_titles = [mt_map[mid]] if mid in mt_map else []
        p_num = (rec.get("page") or {}).get("page_number", 1)
        ch_lbl = ch_map.get(cid, cid[:8]) if cid else ""
        src_lbl = f"Single Page · Ch.{ch_lbl} #{p_num}"

        page_images, page_layers = await self._fetch_page_media(
            [rec],
            include_layer_strips=opts.include_layer_strips,
            progress_tracker=progress_tracker,
            pct_start=25,
            pct_end=45,
        )
        if progress_tracker is not None:
            await progress_tracker.update(
                phase="pdf",
                step_label="Đang kết xuất PDF kiểm định trang (Chromium / Pillow)",
                progress_pct=60,
                current=1,
                total=1,
            )
        html_str = render_audit_html(
            [rec],
            page_images=page_images,
            page_layers=page_layers,
            manga_titles_by_id=mt_map,
            chapter_numbers_by_id=ch_map,
            export_id=f"page-{page_uid[:12]}",
            source_label=src_lbl,
            manga_titles=resolved_titles,
            coords=coords,
            compact=compact,
            dq_report=None,
            options=opts,
        )
        pdf_bytes, engine_used = await render_audit_pdf_bytes(
            html_str,
            [rec],
            page_images=page_images,
            manga_titles_by_id=mt_map,
            chapter_numbers_by_id=ch_map,
            export_id=f"page-{page_uid[:12]}",
            source_label=src_lbl,
            manga_titles=resolved_titles,
            coords=coords,
            dq_report=None,
            options=opts,
        )
        if progress_tracker is not None:
            await progress_tracker.update(
                phase="pdf",
                step_label="Đã kết xuất xong PDF kiểm định trang",
                progress_pct=82,
                current=1,
                total=1,
                detail=f"{len(pdf_bytes) / 1024:.0f} KB · engine={engine_used}",
            )
        return pdf_bytes, engine_used, rec

    async def build_single_page_audit_zip(
        self,
        page_uid: str,
        *,
        coords: CoordMode = "normalized",
        options: AuditPdfOptions | None = None,
        compact: bool = False,
        progress_tracker: Any | None = None,
    ) -> tuple[bytes, RenderEngineUsed]:
        pdf_bytes, engine_used, rec = await self.build_single_page_audit_pdf(
            page_uid,
            coords=coords,
            options=options,
            compact=compact,
            progress_tracker=progress_tracker,
        )
        if progress_tracker is not None:
            await progress_tracker.update(
                phase="package",
                step_label="Đang đóng gói audit-page.zip",
                progress_pct=90,
                current=1,
                total=1,
            )
        mid = str((rec.get("page") or {}).get("manga_id") or "")
        mt_map = await self._resolve_manga_titles({mid} if mid else set())
        prompt_md = build_ai_audit_prompt_markdown(
            export_id=f"page-{page_uid[:12]}",
            source_label=f"Single Page {page_uid}",
            manga_titles=[mt_map[mid]] if mid in mt_map else [],
            record_count=1,
            rendered_pages=1,
            coords=coords,
            compact=compact,
            dq_report=None,
            attached_files=["audit_report.pdf", "page_record.json"],
        )
        rec_bytes = json.dumps(rec, ensure_ascii=False, indent=2).encode("utf-8")
        zip_bytes = await asyncio.to_thread(
            build_audit_zip_bytes,
            {
                "audit_report.pdf": pdf_bytes,
                "page_record.json": rec_bytes,
                "ai_audit_prompt.md": prompt_md.encode("utf-8"),
            },
        )
        return zip_bytes, engine_used
