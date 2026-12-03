"""Active testing (LURE) importance-weighted unbiased risk estimator (`SF-607`)."""

from __future__ import annotations

import math
from typing import Any


def lure_risk_estimate(
    *,
    population_size: int,
    acquired_indices: list[int],
    acquisition_probs: list[float],
    observed_losses: list[float],
) -> dict[str, Any]:
    """Compute Level-Unbiased Risk Estimator (LURE) over actively sampled evaluations."""
    n_pop = int(population_size)
    m_acq = len(observed_losses)
    if n_pop <= 0 or m_acq == 0:
        return {"risk_estimate": 0.0, "acquired_count": 0, "effective_sample_size": 0.0}
    if not (len(acquired_indices) == m_acq and len(acquisition_probs) == m_acq):
        raise ValueError("acquired_indices, acquisition_probs, and observed_losses must have equal length")

    weights: list[float] = []
    weighted_losses: list[float] = []
    for step_idx, (q_m, loss_m) in enumerate(zip(acquisition_probs, observed_losses, strict=True), start=1):
        q = max(1e-6, min(1.0, float(q_m)))
        # Farquhar et al. LURE weight v_m for sampling without replacement:
        denom_remain = max(1, n_pop - step_idx)
        pool_remain = max(1, n_pop - step_idx + 1)
        v_m = 1.0 + ((n_pop - m_acq) / float(denom_remain)) * ((1.0 / (float(pool_remain) * q)) - 1.0)
        v_m = max(0.0, v_m)
        weights.append(v_m)
        weighted_losses.append(v_m * float(loss_m))

    sum_w = sum(weights)
    sum_w2 = sum(w * w for w in weights)
    risk = (sum(weighted_losses) / sum_w) if sum_w > 1e-9 else (sum(observed_losses) / m_acq)
    risk = max(0.0, min(1.0, risk))
    ess = (sum_w * sum_w / sum_w2) if sum_w2 > 1e-9 else float(m_acq)
    return {
        "risk_estimate": round(risk, 6),
        "acquired_count": m_acq,
        "population_size": n_pop,
        "effective_sample_size": round(ess, 4),
        "mean_importance_weight": round(sum_w / max(1, m_acq), 4),
        "finite_check": bool(math.isfinite(risk)),
    }
