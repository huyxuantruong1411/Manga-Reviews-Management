"""Static UX/UI budget scanner for Semantic Lab (`03_UX_UI_GUIDE_AGENT.md`)."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
BUDGET_PATH = REPO_ROOT / "scripts" / "semantic" / "ux_budget.json"
SEMANTIC_SRC_DIR = REPO_ROOT / "frontend" / "src" / "components" / "semantic"
SEMANTIC_PAGE = REPO_ROOT / "frontend" / "src" / "pages" / "SemanticLabPage.tsx"

SMALL_FONT_RE = re.compile(r"\btext-\[(?:9|10|11)px\]")
RAW_PALETTE_RE = re.compile(
    r"\b(?:bg|text|border|ring|from|to|via)-(?:emerald|amber|red|rose|sky|blue|indigo|violet|purple|green|yellow|orange|zinc|slate|gray|neutral|teal|cyan|pink|fuchsia|lime)-\d+(?:/\d+)?\b"
)
MUTATION_START_RE = re.compile(r"\buseMutation\s*(?:<[^>]+>)?\s*\(\s*\{")


def _scan_mutations_without_on_error(text: str) -> list[int]:
    lines_missing: list[int] = []
    for match in MUTATION_START_RE.finditer(text):
        brace_open = match.end() - 1
        depth = 0
        end = len(text)
        for idx in range(brace_open, min(len(text), brace_open + 6000)):
            ch = text[idx]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end = idx + 1
                    break
        block = text[brace_open:end]
        if "onError" not in block:
            lines_missing.append(text[: match.start()].count("\n") + 1)
    return lines_missing


def collect_static_metrics() -> dict[str, Any]:
    """Scan Semantic Lab TypeScript/TSX sources against static UX budgets."""
    files = sorted(list(SEMANTIC_SRC_DIR.rglob("*.tsx")) + list(SEMANTIC_SRC_DIR.rglob("*.ts")) + [SEMANTIC_PAGE])

    small_font_total = 0
    small_font_by_file: dict[str, int] = {}
    raw_palette_total = 0
    raw_palette_by_file: dict[str, int] = {}
    mutations_missing: list[str] = []
    oversized_tsx: list[dict[str, Any]] = []

    for f in files:
        if not f.is_file():
            continue
        rel = f.relative_to(REPO_ROOT).as_posix()
        txt = f.read_text(encoding="utf-8")

        sf = len(SMALL_FONT_RE.findall(txt))
        if sf:
            small_font_total += sf
            small_font_by_file[rel] = sf

        pal = len(RAW_PALETTE_RE.findall(txt))
        if pal:
            raw_palette_total += pal
            raw_palette_by_file[rel] = pal

        for ln in _scan_mutations_without_on_error(txt):
            mutations_missing.append(f"{rel}:{ln}")

        if f.suffix == ".tsx" and f != SEMANTIC_PAGE:
            n_lines = len(txt.splitlines())
            if n_lines > 600:
                oversized_tsx.append({"file": rel, "lines": n_lines})

    oversized_tsx.sort(key=lambda item: int(item["lines"]), reverse=True)
    return {
        "files_scanned": len(files),
        "small_font_classes": small_font_total,
        "small_font_by_file": dict(sorted(small_font_by_file.items(), key=lambda x: -x[1])),
        "raw_palette_classes": raw_palette_total,
        "raw_palette_by_file": dict(sorted(raw_palette_by_file.items(), key=lambda x: -x[1])),
        "mutations_missing_onerror": len(mutations_missing),
        "mutations_missing_onerror_locations": mutations_missing,
        "oversized_tsx_count": len(oversized_tsx),
        "oversized_tsx": oversized_tsx,
    }


def evaluate_budget(metrics: dict[str, Any], budget: dict[str, Any]) -> list[str]:
    failures: list[str] = []
    if metrics["mutations_missing_onerror"] > int(budget.get("max_silent_mutations", 0)):
        failures.append(
            f"mutations_missing_onerror={metrics['mutations_missing_onerror']} > {budget.get('max_silent_mutations', 0)}"
        )
    if metrics["small_font_classes"] > int(budget.get("max_small_font_classes", 0)):
        failures.append(
            f"small_font_classes={metrics['small_font_classes']} > {budget.get('max_small_font_classes', 0)}"
        )
    if metrics["raw_palette_classes"] > int(budget.get("max_raw_palette_classes", 10)):
        failures.append(
            f"raw_palette_classes={metrics['raw_palette_classes']} > {budget.get('max_raw_palette_classes', 10)}"
        )
    if metrics["oversized_tsx_count"] > 0:
        failures.append(
            f"oversized_tsx_count={metrics['oversized_tsx_count']} (> {budget.get('max_semantic_tsx_lines', 600)} lines)"
        )
    return failures


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Scan Semantic Lab frontend sources against UX budgets.")
    parser.add_argument("--json", action="store_true", help="Print JSON metrics cleanly and exit 0.")
    parser.add_argument("--strict", action="store_true", help="Fail with exit 1 if any UX budget is exceeded.")
    args = parser.parse_args(argv)

    budget = json.loads(BUDGET_PATH.read_text(encoding="utf-8"))
    metrics = collect_static_metrics()
    failures = evaluate_budget(metrics, budget)
    payload = {"metrics": metrics, "budget_failures": failures}

    if args.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0

    print(
        f"[ux-static] files={metrics['files_scanned']} "
        f"small_font={metrics['small_font_classes']} "
        f"raw_palette={metrics['raw_palette_classes']} "
        f"missing_onError={metrics['mutations_missing_onerror']} "
        f"oversized_tsx={metrics['oversized_tsx_count']}"
    )
    if failures:
        for f in failures:
            print(f"[BUDGET EXCEEDED] {f}", file=sys.stderr)
        return 1 if args.strict else 0
    print("[OK] All static UX budgets passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
