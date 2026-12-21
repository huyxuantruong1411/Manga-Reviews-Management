#!/usr/bin/env python3
"""
Frontend UI debt ratchet guard.

Counts design-system violations in ``frontend/src/**/*.tsx`` (raw DOM controls instead of
shadcn primitives, legacy ``[var(--bg-*)]`` token classes, raw palette colours, tiny text,
hex literals, inline styles, arbitrary z-index, spinners, native dialogs, oversized files)
and compares them against the committed baseline ``frontend/ui-debt-baseline.json``.

The check fails when any metric increases. Lower the baseline after paying down debt with
``--update`` (refuses to raise a metric unless ``--force`` is passed).

Usage:
    python scripts/ci/check_ui_debt.py            # check against baseline
    python scripts/ci/check_ui_debt.py --report   # print table only
    python scripts/ci/check_ui_debt.py --update   # ratchet baseline down
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_SRC = REPO_ROOT / "frontend" / "src"
DEFAULT_BASELINE = REPO_ROOT / "frontend" / "ui-debt-baseline.json"

# Primitive wrappers are allowed to render raw DOM controls.
PRIMITIVE_DIR = ("components", "ui")

# metric name -> (regex, excluded for primitives)
PATTERNS: dict[str, tuple[re.Pattern[str], bool]] = {
    "raw_button": (re.compile(r"<button\b"), True),
    "raw_input": (re.compile(r"<input\b"), True),
    "raw_select": (re.compile(r"<select\b"), True),
    "raw_img": (re.compile(r"<img\b"), True),
    "legacy_token_class": (re.compile(r"\[var\(--(?:bg|text|border|brand)-"), False),
    "raw_palette_class": (
        re.compile(
            r"\b(?:bg|text|border|from|to|via|ring|fill|stroke|divide|outline)-"
            r"(?:gray|zinc|slate|neutral|stone)-\d{2,3}\b"
        ),
        False,
    ),
    "tiny_text": (re.compile(r"text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]"), False),
    "hex_literal": (re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b"), False),
    "inline_style": (re.compile(r"style=\{\{"), False),
    "arbitrary_z_index": (re.compile(r"\bz-\[\d+\]"), False),
    "spinner": (re.compile(r"animate-spin"), False),
    "native_dialog": (re.compile(r"window\.(?:confirm|alert|prompt)\("), False),
}

METRIC_LABELS: dict[str, str] = {
    "raw_button": "Raw <button> (use <Button>)",
    "raw_input": "Raw <input> (use <Input>/<Switch>/<Checkbox>)",
    "raw_select": "Raw <select> (use <Select>)",
    "raw_img": "Raw <img> (use <MediaImage>/<MangaCover>)",
    "legacy_token_class": "Legacy [var(--bg/text/border/brand-*)] classes",
    "raw_palette_class": "Raw gray/zinc/slate palette classes",
    "tiny_text": "text-[<=11px] tiny text",
    "hex_literal": "Hex colour literals",
    "inline_style": "Inline style={{...}}",
    "arbitrary_z_index": "Arbitrary z-[n]",
    "spinner": "animate-spin spinners",
    "native_dialog": "window.confirm/alert/prompt",
    "max_file_lines": "Largest .tsx file (lines)",
}


def _is_primitive(path: Path, src: Path) -> bool:
    rel = path.relative_to(src).parts
    return rel[: len(PRIMITIVE_DIR)] == PRIMITIVE_DIR


def collect_metrics(src: Path) -> dict[str, int]:
    """Count UI debt occurrences across all ``.tsx`` files under ``src``."""
    metrics = dict.fromkeys(PATTERNS, 0)
    max_lines = 0
    for path in sorted(src.rglob("*.tsx")):
        text = path.read_text(encoding="utf-8", errors="replace")
        primitive = _is_primitive(path, src)
        for name, (pattern, skip_primitives) in PATTERNS.items():
            if skip_primitives and primitive:
                continue
            metrics[name] += len(pattern.findall(text))
        max_lines = max(max_lines, len(text.splitlines()))
    metrics["max_file_lines"] = max_lines
    return metrics


def compare(current: dict[str, int], baseline: dict[str, int]) -> list[tuple[str, int, int]]:
    """Return ``(metric, baseline, current)`` for every metric that increased."""
    regressions: list[tuple[str, int, int]] = []
    for name, value in current.items():
        allowed = int(baseline.get(name, 0))
        if value > allowed:
            regressions.append((name, allowed, value))
    return regressions


def _load_baseline(path: Path) -> dict[str, int]:
    if not path.is_file():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    return {k: int(v) for k, v in data.get("metrics", {}).items()}


def _write_baseline(path: Path, metrics: dict[str, int]) -> None:
    payload = {
        "description": "UI debt ratchet baseline. Values may only go down. Update with "
        "`python scripts/ci/check_ui_debt.py --update`.",
        "updated": date.today().isoformat(),
        "metrics": metrics,
    }
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def _print_table(current: dict[str, int], baseline: dict[str, int]) -> None:
    print(f"{'Metric':<52} {'Baseline':>9} {'Current':>9} {'Delta':>7}")
    print("-" * 80)
    for name, value in current.items():
        base = baseline.get(name)
        delta = "" if base is None else f"{value - base:+d}"
        base_str = "-" if base is None else str(base)
        print(f"{METRIC_LABELS.get(name, name):<52} {base_str:>9} {value:>9} {delta:>7}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC, help="Frontend source root")
    parser.add_argument("--baseline", type=Path, default=DEFAULT_BASELINE, help="Baseline JSON path")
    parser.add_argument("--update", action="store_true", help="Write current metrics as the new baseline")
    parser.add_argument("--force", action="store_true", help="Allow --update to raise metrics")
    parser.add_argument("--report", action="store_true", help="Print metrics without failing")
    args = parser.parse_args(argv)

    current = collect_metrics(args.src)
    baseline = _load_baseline(args.baseline)
    _print_table(current, baseline)

    if args.report:
        return 0

    regressions = compare(current, baseline) if baseline else []

    if args.update:
        if regressions and not args.force:
            print("\nRefusing to raise baseline (use --force to override):", file=sys.stderr)
            for name, base, value in regressions:
                print(f"  {name}: {base} -> {value}", file=sys.stderr)
            return 1
        _write_baseline(args.baseline, current)
        print(f"\nBaseline written to {args.baseline}")
        return 0

    if not baseline:
        print(f"\nNo baseline at {args.baseline}; run with --update first.", file=sys.stderr)
        return 1

    if regressions:
        print("\nUI debt regression detected (metric increased above baseline):", file=sys.stderr)
        for name, base, value in regressions:
            print(f"  {METRIC_LABELS.get(name, name)}: {base} -> {value}", file=sys.stderr)
        print("Use design-system primitives/tokens instead (see .antigravity/skills/ui-ux-design.md).", file=sys.stderr)
        return 1

    print("\nUI debt guard passed (no metric increased).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
