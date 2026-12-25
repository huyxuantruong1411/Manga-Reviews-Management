"""Domain service wrapper for Semantic Export Data Quality (DQ) evaluation (`RD-11`)."""

from __future__ import annotations

import json
from typing import Any

from scripts.semantic.data_quality_report import (
    REMEDIATIONS,
    THRESHOLDS,
    build_dq_report_payload,
    compare_dq_reports,
    run,
)


def parse_jsonl_records(raw_bytes: bytes) -> list[dict[str, Any]]:
    """Parse UTF-8 JSONL export payload into page record dictionaries."""
    text = raw_bytes.decode("utf-8")
    out: list[dict[str, Any]] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        item = json.loads(stripped)
        if isinstance(item, dict):
            out.append(item)
    return out


def evaluate_export_dq(
    records: list[dict[str, Any]],
    *,
    manifest: dict[str, Any] | None = None,
    baseline_report: dict[str, Any] | None = None,
    baseline_export_id: str | None = None,
) -> dict[str, Any]:
    """Run the canonical DQ v2 gate (`scripts/semantic/data_quality_report.py`) over export records."""
    return build_dq_report_payload(
        records,
        manifest=manifest,
        baseline_report=baseline_report,
        baseline_export_id=baseline_export_id,
    )


__all__ = [
    "REMEDIATIONS",
    "THRESHOLDS",
    "build_dq_report_payload",
    "compare_dq_reports",
    "evaluate_export_dq",
    "parse_jsonl_records",
    "run",
]
