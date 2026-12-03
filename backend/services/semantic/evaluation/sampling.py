"""Statistical sampling helpers: Cochran + Finite Population Correction & Neyman allocation (`07D §8`)."""

from __future__ import annotations

import math
from statistics import NormalDist
from typing import Sequence


def cochran_sample_size(
    *,
    population: int,
    margin: float = 0.05,
    confidence: float = 0.95,
    p: float = 0.5,
) -> int:
    """Compute Cochran sample size with finite-population correction (`ceil`)."""
    if population <= 0:
        return 0
    z = NormalDist().inv_cdf(0.5 + confidence / 2.0)
    z_rounded = round(z, 2) if abs(confidence - 0.95) < 1e-9 else z
    n0 = (z_rounded * z_rounded * p * (1.0 - p)) / (margin * margin)
    n_fpc = n0 / (1.0 + ((n0 - 1.0) / float(population)))
    return int(math.ceil(n_fpc))


def neyman_allocation(
    *,
    total_n: int,
    strata_sizes: Sequence[int],
    strata_stds: Sequence[float],
) -> list[int]:
    """Compute Neyman optimal stratified allocation using largest-remainder rounding."""
    if not strata_sizes or len(strata_sizes) != len(strata_stds) or total_n <= 0:
        return [0 for _ in strata_sizes]
    weights = [max(0.0, float(nh) * float(sh)) for nh, sh in zip(strata_sizes, strata_stds, strict=True)]
    denom = sum(weights)
    if denom <= 0.0:
        return [0 for _ in strata_sizes]
    raw = [(total_n * w) / denom for w in weights]
    floors = [int(math.floor(x)) for x in raw]
    rem = total_n - sum(floors)
    order = sorted(range(len(raw)), key=lambda i: raw[i] - floors[i], reverse=True)
    for idx in order[: max(0, rem)]:
        floors[idx] += 1
    return floors
