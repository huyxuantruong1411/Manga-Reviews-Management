"""Canary hard-slice evaluation gate (`07D §10`, `SF-407`)."""

from __future__ import annotations

import json
import sys
from typing import Any


def evaluate_canary_gate(
    metrics: dict[str, float],
    baseline: dict[str, float],
    *,
    max_drop_abs: float = 0.05,
) -> dict[str, Any]:
    """Reject candidate if any key canary metric drops more than `max_drop_abs` vs baseline."""
    regressions: list[dict[str, Any]] = []
    for k, base_val in baseline.items():
        if k not in metrics:
            continue
        curr = float(metrics[k])
        drop = float(base_val) - curr
        if drop > max_drop_abs:
            regressions.append({"metric": k, "baseline": base_val, "current": curr, "drop": round(drop, 6)})
    return {"passed": len(regressions) == 0, "regressions": regressions}


def main() -> int:
    report = {
        "gate": "canary",
        "max_drop_abs": 0.05,
        "status": "ready_for_labeled_slice",
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
