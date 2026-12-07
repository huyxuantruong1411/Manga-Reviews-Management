"""Visual Responsive & UI Inspection Script using Playwright.

Captures screenshots across multiple device viewports (mobile, tablet, desktop)
and color schemes (light/dark) for visual QA and responsive layout verification.
"""

from __future__ import annotations

import argparse
import html
import json
import logging
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple

try:
    from playwright.sync_api import sync_playwright  # pyright: ignore[reportMissingImports]
except ImportError:
    sync_playwright = None  # type: ignore

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger("visual_responsive_check")

# Standard viewports for mobile-first & breakpoint testing
DEFAULT_VIEWPORTS: List[Tuple[str, int, int]] = [
    ("mobile_375px", 375, 812),
    ("tablet_768px", 768, 1024),
    ("laptop_1024px", 1024, 768),
    ("desktop_1280px", 1280, 720),
    ("desktop_1440px", 1440, 900),
    ("desktop_1920px", 1920, 1080),
]

ALL_APP_ROUTES: List[str] = [
    "",
    "panel-words-detector",
    "translation",
    "semantic-lab?tab=curation",
    "semantic-lab?tab=select",
    "semantic-lab?tab=extract",
    "semantic-lab?tab=runs",
    "semantic-lab?tab=library",
    "semantic-lab?tab=review",
    "semantic-lab?tab=exports",
    "semantic-lab?tab=settings",
    "analytics",
    "tags",
    "tools",
    "downloads",
    "sync",
    "datalake-pool",
    "audit-logs",
]


def _route_slug(route: str) -> str:
    clean_route = route.strip("/")
    if not clean_route:
        return "home"
    return clean_route.replace("/", "_").replace("?", "_").replace("=", "-").replace("&", "_")


def _write_html_report(
    output_dir: Path,
    entries: List[Dict[str, Any]],
) -> Path:
    report_json_path = output_dir / "report.json"
    report_json_path.write_text(
        json.dumps({"entries": entries}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    cards_html = []
    for item in entries:
        badge_color = "#dc2626" if item.get("overflow_px", 0) > 1 or item.get("broken_images", 0) > 0 else "#059669"
        cards_html.append(
            f"""
            <article style="border:1px solid #2a2a32;border-radius:10px;padding:12px;background:#18181c;color:#e4e4e7;">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:8px;">
                <strong style="font-size:13px;">{html.escape(item["route"])} · {html.escape(item["viewport"])} ({html.escape(item["mode"])})</strong>
                <span style="font-size:11px;padding:2px 8px;border-radius:999px;background:{badge_color};color:#fff;">
                  overflow={item["overflow_px"]}px | brokenImg={item["broken_images"]}
                </span>
              </div>
              <a href="{html.escape(item["filename"])}" target="_blank">
                <img src="{html.escape(item["filename"])}" loading="lazy" style="width:100%;height:auto;border-radius:6px;border:1px solid #2a2a32;" />
              </a>
            </article>
            """
        )

    html_doc = f"""<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Visual Responsive UX Report</title>
</head>
<body style="font-family:system-ui,sans-serif;background:#0f0f11;color:#e4e4e7;margin:24px;">
  <h1 style="font-size:20px;margin-bottom:4px;">Visual Responsive & UX Audit Gallery</h1>
  <p style="color:#a1a1aa;font-size:13px;margin-bottom:20px;">Total snapshots: {len(entries)}</p>
  <section style="display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:16px;">
    {"".join(cards_html)}
  </section>
</body>
</html>
"""
    index_path = output_dir / "index.html"
    index_path.write_text(html_doc, encoding="utf-8")
    return index_path


def capture_responsive_snapshots(
    base_url: str,
    routes: List[str],
    output_dir: Path,
    viewports: List[Tuple[str, int, int]],
    full_page: bool = True,
    dark_mode: bool = False,
    wait_time_ms: int = 1500,
    html_report: bool = True,
) -> List[Path]:
    """Capture responsive screenshots across routes and viewports."""
    if sync_playwright is None:
        logger.error(
            "Playwright is not installed in the active interpreter.\n"
            "Please run with: uv run --project backend python scripts/visual_responsive_check.py"
        )
        sys.exit(1)

    output_dir.mkdir(parents=True, exist_ok=True)
    captured_files: List[Path] = []
    report_entries: List[Dict[str, Any]] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        for route in routes:
            clean_route = route.strip("/")
            route_slug = _route_slug(route)
            target_url = f"{base_url.rstrip('/')}/{clean_route}" if clean_route else base_url.rstrip("/")

            logger.info("Inspecting route: %s -> %s", route, target_url)

            for vp_name, width, height in viewports:
                context = browser.new_context(
                    viewport={"width": width, "height": height},
                    color_scheme="dark" if dark_mode else "light",
                    device_scale_factor=2,
                )
                page = context.new_page()

                try:
                    logger.info("  Loading %s (%dx%d)...", vp_name, width, height)
                    page.goto(target_url, wait_until="domcontentloaded", timeout=15000)
                    page.wait_for_timeout(wait_time_ms)

                    if dark_mode:
                        page.evaluate("() => document.documentElement.classList.add('dark')")
                        page.wait_for_timeout(200)

                    dom_metrics = page.evaluate(
                        """() => {
                            const doc = document.documentElement;
                            const imgs = Array.from(document.querySelectorAll('img'));
                            const broken = imgs.filter((i) => i.complete && i.naturalWidth === 0).length;
                            return {
                                overflow_px: Math.max(0, doc.scrollWidth - doc.clientWidth),
                                broken_images: broken,
                            };
                        }"""
                    )

                    mode_tag = "dark" if dark_mode else "light"
                    filename = f"{route_slug}_{vp_name}_{mode_tag}.png"
                    file_path = output_dir / filename

                    page.screenshot(path=str(file_path), full_page=full_page)
                    logger.info("  Saved snapshot: %s", file_path)
                    captured_files.append(file_path)
                    report_entries.append(
                        {
                            "route": route or "/",
                            "viewport": f"{vp_name} ({width}x{height})",
                            "mode": mode_tag,
                            "filename": filename,
                            "overflow_px": int(dom_metrics.get("overflow_px", 0)),
                            "broken_images": int(dom_metrics.get("broken_images", 0)),
                        }
                    )

                except Exception as err:
                    logger.error("  Failed capturing %s for %s: %s", vp_name, target_url, err)
                finally:
                    context.close()

        browser.close()

    if html_report and report_entries:
        report_file = _write_html_report(output_dir, report_entries)
        logger.info("Generated HTML visual report: %s", report_file)

    return captured_files


def main():
    parser = argparse.ArgumentParser(description="Capture responsive UI screenshots with Playwright")
    parser.add_argument(
        "--base-url",
        default="http://localhost:5173",
        help="Base URL of frontend dev server (default: http://localhost:5173)",
    )
    parser.add_argument(
        "--routes",
        nargs="+",
        default=["", "manga/1", "panel-words-detector"],
        help="Routes to inspect (e.g. '' 'panel-words-detector')",
    )
    parser.add_argument(
        "--all-routes",
        action="store_true",
        help="Inspect all application routes and all 8 Semantic Lab tabs",
    )
    parser.add_argument(
        "--output-dir",
        default="frontend/visual-snapshots",
        help="Output directory for captured PNGs",
    )
    parser.add_argument(
        "--dark",
        action="store_true",
        help="Capture in dark mode theme",
    )
    parser.add_argument(
        "--no-full-page",
        action="store_true",
        help="Capture above-the-fold viewport only instead of full scrollable page",
    )
    parser.add_argument(
        "--no-html-report",
        action="store_true",
        help="Skip generating index.html and report.json inside output directory",
    )
    parser.add_argument(
        "--wait",
        type=int,
        default=1500,
        help="Wait time in ms after networkidle before screenshot (default: 1500)",
    )

    args = parser.parse_args()
    out_dir = Path(args.output_dir)
    target_routes = ALL_APP_ROUTES if args.all_routes else args.routes

    logger.info("Starting Visual Responsive Inspection on %s", args.base_url)
    files = capture_responsive_snapshots(
        base_url=args.base_url,
        routes=target_routes,
        output_dir=out_dir,
        viewports=DEFAULT_VIEWPORTS,
        full_page=not args.no_full_page,
        dark_mode=args.dark,
        wait_time_ms=args.wait,
        html_report=not args.no_html_report,
    )
    logger.info("Successfully captured %d snapshots into %s", len(files), out_dir)


if __name__ == "__main__":
    main()
