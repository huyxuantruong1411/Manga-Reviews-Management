"""Tests for the frontend UI debt ratchet guard (scripts/ci/check_ui_debt.py)."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "ci" / "check_ui_debt.py"


@pytest.fixture(scope="module")
def guard():
    spec = importlib.util.spec_from_file_location("check_ui_debt", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None, "check_ui_debt.py must exist"
    module = importlib.util.module_from_spec(spec)
    sys.modules["check_ui_debt"] = module
    spec.loader.exec_module(module)
    return module


def _write(root: Path, rel: str, content: str) -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


@pytest.fixture
def src_tree(tmp_path: Path) -> Path:
    src = tmp_path / "src"
    _write(
        src,
        "pages/Demo.tsx",
        "\n".join(
            [
                "<button onClick={x}>raw</button>",
                "<Button>ok</Button>",
                '<input type="text" />',
                "<Input />",
                "<select></select>",
                '<img src="a.png" />',
                '<div className="bg-[var(--bg-card)] text-[var(--text-primary)]" />',
                '<div className="text-zinc-400 bg-gray-100 border-slate-200" />',
                '<span className="text-[10px] text-[11px] text-[12px]" />',
                "<div style={{ color: '#ff3300' }} />",
                '<div className="z-[100] animate-spin" />',
                "window.confirm('sure?')",
            ]
        ),
    )
    # Primitives are allowed to render raw DOM elements.
    _write(src, "components/ui/button.tsx", "<button />\n<input />\n<img />\n")
    return src


def test_collect_metrics_counts_patterns_case_sensitively(guard, src_tree: Path) -> None:
    metrics = guard.collect_metrics(src_tree)

    assert metrics["raw_button"] == 1
    assert metrics["raw_input"] == 1
    assert metrics["raw_select"] == 1
    assert metrics["raw_img"] == 1
    assert metrics["legacy_token_class"] == 2
    assert metrics["raw_palette_class"] == 3
    assert metrics["tiny_text"] == 2
    assert metrics["hex_literal"] == 1
    assert metrics["inline_style"] == 1
    assert metrics["arbitrary_z_index"] == 1
    assert metrics["spinner"] == 1
    assert metrics["native_dialog"] == 1


def test_max_file_lines_tracks_largest_tsx(guard, src_tree: Path) -> None:
    _write(src_tree, "pages/Huge.tsx", "\n".join(["<div />"] * 50))
    metrics = guard.collect_metrics(src_tree)
    assert metrics["max_file_lines"] == 50


def test_compare_flags_only_increases(guard) -> None:
    baseline = {"raw_button": 10, "tiny_text": 5}
    assert guard.compare({"raw_button": 10, "tiny_text": 4}, baseline) == []
    regressions = guard.compare({"raw_button": 11, "tiny_text": 5}, baseline)
    assert [r[0] for r in regressions] == ["raw_button"]


def test_compare_treats_unknown_metric_as_zero_baseline(guard) -> None:
    regressions = guard.compare({"new_metric": 1}, {})
    assert regressions == [("new_metric", 0, 1)]


def test_cli_update_then_check(guard, src_tree: Path, tmp_path: Path) -> None:
    baseline_path = tmp_path / "ui-debt-baseline.json"

    assert guard.main(["--src", str(src_tree), "--baseline", str(baseline_path), "--update"]) == 0
    stored = json.loads(baseline_path.read_text(encoding="utf-8"))
    assert stored["metrics"]["raw_button"] == 1

    assert guard.main(["--src", str(src_tree), "--baseline", str(baseline_path)]) == 0

    _write(src_tree, "pages/Regress.tsx", "<button />\n")
    assert guard.main(["--src", str(src_tree), "--baseline", str(baseline_path)]) == 1


def test_update_refuses_to_raise_baseline_without_force(guard, src_tree: Path, tmp_path: Path) -> None:
    baseline_path = tmp_path / "ui-debt-baseline.json"
    guard.main(["--src", str(src_tree), "--baseline", str(baseline_path), "--update"])

    _write(src_tree, "pages/Regress.tsx", "<button />\n")
    assert guard.main(["--src", str(src_tree), "--baseline", str(baseline_path), "--update"]) == 1
    assert guard.main(["--src", str(src_tree), "--baseline", str(baseline_path), "--update", "--force"]) == 0


def test_repository_baseline_is_not_regressed(guard) -> None:
    baseline_path = REPO_ROOT / "frontend" / "ui-debt-baseline.json"
    assert baseline_path.is_file(), "frontend/ui-debt-baseline.json must be committed"
    current = guard.collect_metrics(REPO_ROOT / "frontend" / "src")
    baseline = json.loads(baseline_path.read_text(encoding="utf-8"))["metrics"]
    assert guard.compare(current, baseline) == []
