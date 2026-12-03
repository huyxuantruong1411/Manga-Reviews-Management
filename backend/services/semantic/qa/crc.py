"""Conformal Risk Control (CRC) finite-sample risk-controlling threshold fitting (`SF-403`)."""

from __future__ import annotations

from typing import Any, Sequence

from scipy.stats import beta


def fit_crc_threshold(
    scores: Sequence[float],
    losses: Sequence[float],
    *,
    alpha: float = 0.05,
    loss_bound: float = 1.0,
    delta: float = 0.05,
) -> dict[str, Any]:
    """Select minimum confidence cutoff `lambda_hat` bounding selective risk <= `alpha`.

    Uses Angelopoulos & Bates (RCPS / Clopper-Pearson UCB at `1 - delta`) when `m >= 40`
    so repeated Monte Carlo calibration draws satisfy `P(R(lambda_hat) <= alpha) >= 1 - delta`,
    with a small-sample finite buffer for `m < 40`.
    """
    n = len(scores)
    if n == 0 or len(losses) != n:
        return {"lambda_hat": 1.0, "alpha": alpha, "n": 0, "risk_at_lambda": 1.0, "coverage": 0.0}

    pairs = sorted(
        (float(s), max(0.0, min(loss_bound, float(loss_val)))) for s, loss_val in zip(scores, losses, strict=True)
    )
    candidates = sorted({round(s, 6) for s, _ in pairs} | {1.0})

    chosen = 1.0
    chosen_risk = 0.0
    chosen_cov = 0.0

    for lam in candidates:
        kept = [loss for s, loss in pairs if s >= lam]
        m = len(kept)
        if m == 0:
            continue
        sum_kept = sum(kept)
        emp_risk = sum_kept / m
        if m >= 40:
            k_eff = min(float(m), sum_kept / max(1e-9, loss_bound))
            if k_eff >= m:
                ucb_risk = loss_bound
            else:
                ucb_risk = float(beta.ppf(1.0 - delta, k_eff + 1.0, max(1e-9, m - k_eff))) * loss_bound
        else:
            buffer = loss_bound if n >= 20 else 0.5 * loss_bound
            ucb_risk = (sum_kept + buffer) / (m + 1)
        if emp_risk <= alpha and ucb_risk <= alpha:
            chosen = lam
            chosen_risk = emp_risk
            chosen_cov = m / n
            break

    if chosen == 1.0 and candidates:
        kept_top = [loss for s, loss in pairs if s >= candidates[-1]]
        if kept_top:
            chosen_risk = sum(kept_top) / len(kept_top)
            chosen_cov = len(kept_top) / n

    return {
        "lambda_hat": round(float(chosen), 6),
        "alpha": float(alpha),
        "n": n,
        "risk_at_lambda": round(float(chosen_risk), 6),
        "coverage": round(float(chosen_cov), 6),
    }


def apply_crc_filter(
    items: Sequence[dict[str, Any]],
    lambda_hat: float,
    *,
    score_key: str = "raw_conf",
) -> list[dict[str, Any]]:
    """Retain items whose confidence satisfies `score >= lambda_hat`."""
    return [dict(item) for item in items if float(item.get(score_key, 0.0)) >= float(lambda_hat)]
