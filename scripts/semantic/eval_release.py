"""Release & Unseen-Author subgroup evaluation gate with bootstrap CI (`07D §10`, `SF-407`)."""

from __future__ import annotations

import json
import random
import sys
from pathlib import Path
from typing import Any, Sequence

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from backend.services.semantic.evaluation.splits import select_evaluation_docs  # noqa: E402

__all__ = ["bootstrap_ci", "evaluate_release_subgroups", "main", "select_evaluation_docs"]


def bootstrap_ci(values: Sequence[float], *, n_boot: int = 500, seed: int = 42) -> tuple[float, float, float]:
    """Compute mean and 95% percentile bootstrap confidence interval."""
    vals = [float(v) for v in values]
    if not vals:
        return 0.0, 0.0, 0.0
    rng = random.Random(seed)
    n = len(vals)
    means = sorted(sum(vals[rng.randrange(n)] for _ in range(n)) / n for _ in range(n_boot))
    lo = means[max(0, int(0.025 * len(means)))]
    hi = means[min(len(means) - 1, int(0.975 * len(means)))]
    return round(sum(vals) / n, 6), round(lo, 6), round(hi, 6)


def evaluate_release_subgroups(
    subgroup_scores: dict[str, dict[str, float]],
    baseline_subgroups: dict[str, dict[str, float]],
    *,
    max_drop_abs: float = 0.05,
    max_heldout_ece: float = 0.05,
) -> dict[str, Any]:
    """Enforce subgroup delta <= `0.05` and calibrated ECE <= `0.05` on release candidates."""
    violations: list[dict[str, Any]] = []
    for grp, metrics in subgroup_scores.items():
        base = baseline_subgroups.get(grp, {})
        for k, bval in base.items():
            if k in metrics and (float(bval) - float(metrics[k])) > max_drop_abs:
                violations.append({"subgroup": grp, "metric": k, "drop": round(float(bval) - float(metrics[k]), 6)})
        if "ece" in metrics and float(metrics["ece"]) > max_heldout_ece:
            violations.append({"subgroup": grp, "metric": "ece", "value": metrics["ece"], "limit": max_heldout_ece})
    return {"passed": len(violations) == 0, "violations": violations}


def main() -> int:
    print(json.dumps({"gate": "release_subgroup", "status": "ready"}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
