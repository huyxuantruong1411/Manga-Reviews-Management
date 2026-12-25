"""Calibration metrics (ECE, MCE, Brier, BSS, NLL), scalers (Temperature, Platt, Isotonic), and table store (`07D §2`)."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

import numpy as np

from backend.services.semantic.store.artifact_store import get_collection

EPS = 1e-12


def _sigmoid(x: np.ndarray) -> np.ndarray:
    x_arr = np.asarray(x, dtype=np.float64)
    return np.where(
        x_arr >= 0,
        1.0 / (1.0 + np.exp(-np.clip(x_arr, -60.0, 60.0))),
        np.exp(np.clip(x_arr, -60.0, 60.0)) / (1.0 + np.exp(np.clip(x_arr, -60.0, 60.0))),
    )


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exps = np.exp(np.clip(shifted, -60.0, 60.0))
    return exps / np.maximum(EPS, np.sum(exps, axis=1, keepdims=True))


def _extract_conf_and_acc(probs: np.ndarray, labels: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    p = np.asarray(probs, dtype=np.float64)
    y = np.asarray(labels, dtype=np.int64)
    if p.ndim == 1:
        p_clipped = np.clip(p, 0.0, 1.0)
        conf = np.maximum(p_clipped, 1.0 - p_clipped)
        preds = (p_clipped >= 0.5).astype(np.int64)
        acc = (preds == y).astype(np.float64)
        return conf, acc
    if p.ndim == 2:
        conf = np.max(p, axis=1)
        preds = np.argmax(p, axis=1)
        acc = (preds == y).astype(np.float64)
        return np.clip(conf, 0.0, 1.0), acc
    raise ValueError(f"Unsupported probability array shape: {p.shape}")


def build_reliability_diagram(
    probs: np.ndarray,
    labels: np.ndarray,
    *,
    n_bins: int = 10,
    strategy: Literal["uniform", "quantile"] = "uniform",
) -> dict[str, Any]:
    """Build reliability bin statistics for ECE/MCE and calibration reporting."""
    conf, outcome = _extract_conf_and_acc(probs, labels)
    total = len(conf)
    if total == 0:
        return {"n_bins": n_bins, "strategy": strategy, "bins": [], "ece": 0.0, "mce": 0.0}

    if strategy == "quantile":
        edges = np.quantile(conf, np.linspace(0.0, 1.0, n_bins + 1))
        edges[0] = 0.0
        edges[-1] = 1.0
    else:
        edges = np.linspace(0.0, 1.0, n_bins + 1)

    bins: list[dict[str, Any]] = []
    ece = 0.0
    mce = 0.0
    for b in range(n_bins):
        lo = float(edges[b])
        hi = float(edges[b + 1])
        if b == n_bins - 1:
            mask = (conf >= lo) & (conf <= hi)
        else:
            mask = (conf >= lo) & (conf < hi)
        cnt = int(np.sum(mask))
        if cnt > 0:
            mean_conf = float(np.mean(conf[mask]))
            mean_acc = float(np.mean(outcome[mask]))
            gap = abs(mean_acc - mean_conf)
            ece += (cnt / total) * gap
            mce = max(mce, gap)
        else:
            mean_conf = None
            mean_acc = None
            gap = 0.0
        bins.append(
            {
                "bin": b,
                "lower": round(lo, 6),
                "upper": round(hi, 6),
                "count": cnt,
                "mean_conf": round(mean_conf, 6) if mean_conf is not None else None,
                "empirical_freq": round(mean_acc, 6) if mean_acc is not None else None,
                "gap": round(gap, 6),
            }
        )

    return {
        "n_bins": n_bins,
        "strategy": strategy,
        "bins": bins,
        "ece": round(float(ece), 6),
        "mce": round(float(mce), 6),
    }


def compute_ece(
    probs: np.ndarray,
    labels: np.ndarray,
    *,
    n_bins: int = 10,
    strategy: Literal["uniform", "quantile"] = "uniform",
) -> float:
    return float(build_reliability_diagram(probs, labels, n_bins=n_bins, strategy=strategy)["ece"])


def compute_mce(probs: np.ndarray, labels: np.ndarray, *, n_bins: int = 10) -> float:
    return float(build_reliability_diagram(probs, labels, n_bins=n_bins)["mce"])


def compute_brier(probs: np.ndarray, labels: np.ndarray) -> float:
    """Brier score: `[0, 1]` for binary, `[0, 2]` sum-of-squares for multiclass (`07D §2.2`)."""
    p = np.asarray(probs, dtype=np.float64)
    y = np.asarray(labels, dtype=np.int64)
    if len(y) == 0:
        return 0.0
    if p.ndim == 1:
        return round(float(np.mean((np.clip(p, 0.0, 1.0) - y.astype(np.float64)) ** 2)), 6)
    if p.ndim == 2:
        one_hot = np.zeros_like(p)
        one_hot[np.arange(len(y)), y] = 1.0
        return round(float(np.mean(np.sum((p - one_hot) ** 2, axis=1))), 6)
    raise ValueError(f"Unsupported probability array shape: {p.shape}")


def compute_brier_skill_score(probs: np.ndarray, labels: np.ndarray) -> float:
    """Brier Skill Score `1 - BS / BS_ref` against constant marginal prevalence predictor."""
    p = np.asarray(probs, dtype=np.float64)
    y = np.asarray(labels, dtype=np.int64)
    if len(y) == 0:
        return 0.0
    bs = compute_brier(p, y)
    if p.ndim == 1:
        prev = float(np.mean(y.astype(np.float64)))
        ref = np.full(len(y), prev, dtype=np.float64)
    else:
        counts = np.bincount(y, minlength=p.shape[1]).astype(np.float64)
        prev_vec = counts / max(1.0, float(len(y)))
        ref = np.tile(prev_vec, (len(y), 1))
    bs_ref = compute_brier(ref, y)
    if bs_ref <= EPS:
        return 0.0
    return round(float(1.0 - (bs / bs_ref)), 6)


def compute_nll(probs: np.ndarray, labels: np.ndarray) -> float:
    """Negative log-likelihood (cross-entropy)."""
    p = np.asarray(probs, dtype=np.float64)
    y = np.asarray(labels, dtype=np.int64)
    if len(y) == 0:
        return 0.0
    if p.ndim == 1:
        pc = np.clip(p, EPS, 1.0 - EPS)
        yf = y.astype(np.float64)
        loss = -(yf * np.log(pc) + (1.0 - yf) * np.log(1.0 - pc))
        return round(float(np.mean(loss)), 6)
    if p.ndim == 2:
        pc = np.clip(p[np.arange(len(y)), y], EPS, 1.0)
        return round(float(-np.mean(np.log(pc))), 6)
    raise ValueError(f"Unsupported probability array shape: {p.shape}")


class TemperatureScaler:
    """Single-parameter rank-preserving Temperature Scaling (`T > 0`, minimizes NLL)."""

    def __init__(self, temperature: float = 1.0) -> None:
        self.temperature = float(temperature)

    def _nll_for_log_t(self, log_t: float, logits: np.ndarray, labels: np.ndarray) -> float:
        t = math.exp(log_t)
        scaled = logits / t
        if scaled.ndim == 1:
            yf = labels.astype(np.float64)
            loss = np.logaddexp(0.0, scaled) - yf * scaled
            return float(np.mean(loss))
        probs = _softmax(scaled)
        return float(-np.mean(np.log(np.clip(probs[np.arange(len(labels)), labels], EPS, 1.0))))

    def fit(self, logits: np.ndarray, labels: np.ndarray) -> "TemperatureScaler":
        z = np.asarray(logits, dtype=np.float64)
        y = np.asarray(labels, dtype=np.int64)
        if len(y) == 0:
            self.temperature = 1.0
            return self

        # Golden-section search on convex NLL over log(T) in [-3.0, 3.0]
        a, b = -3.0, 3.0
        gr = (math.sqrt(5.0) - 1.0) / 2.0
        c = b - gr * (b - a)
        d = a + gr * (b - a)
        fc = self._nll_for_log_t(c, z, y)
        fd = self._nll_for_log_t(d, z, y)
        for _ in range(80):
            if fc < fd:
                b = d
                d = c
                fd = fc
                c = b - gr * (b - a)
                fc = self._nll_for_log_t(c, z, y)
            else:
                a = c
                c = d
                fc = fd
                d = a + gr * (b - a)
                fd = self._nll_for_log_t(d, z, y)
        self.temperature = round(math.exp((a + b) / 2.0), 6)
        return self

    def transform(self, logits: np.ndarray) -> np.ndarray:
        z = np.asarray(logits, dtype=np.float64) / max(EPS, self.temperature)
        return _sigmoid(z) if z.ndim == 1 else _softmax(z)

    def to_params(self) -> dict[str, float]:
        return {"temperature": self.temperature}


class PlattScaler:
    """Two-parameter sigmoid calibration `sigma(a * s + b)` with Platt target smoothing (`07D §2.1`)."""

    def __init__(self, a: float = 1.0, b: float = 0.0) -> None:
        self.a = float(a)
        self.b = float(b)

    def fit(self, scores: np.ndarray, labels: np.ndarray) -> "PlattScaler":
        s = np.asarray(scores, dtype=np.float64).reshape(-1)
        y = np.asarray(labels, dtype=np.int64).reshape(-1)
        if len(y) == 0:
            return self

        n_pos = float(np.sum(y == 1))
        n_neg = float(np.sum(y == 0))
        hi_target = (n_pos + 1.0) / (n_pos + 2.0)
        lo_target = 1.0 / (n_neg + 2.0)
        targets = np.where(y == 1, hi_target, lo_target)

        a = 1.0
        b = math.log(max(EPS, (n_pos + 1.0) / max(1.0, n_neg + 1.0)))

        def _obj(pa: float, pb: float) -> float:
            z = pa * s + pb
            return float(np.sum(np.logaddexp(0.0, z) - targets * z))

        curr_loss = _obj(a, b)
        for _ in range(80):
            p = _sigmoid(a * s + b)
            diff = p - targets
            w = np.maximum(1e-8, p * (1.0 - p))

            g_a = float(np.sum(diff * s))
            g_b = float(np.sum(diff))
            if max(abs(g_a), abs(g_b)) < 1e-8:
                break

            h_aa = float(np.sum(w * s * s)) + 1e-6
            h_ab = float(np.sum(w * s))
            h_bb = float(np.sum(w)) + 1e-6
            det = h_aa * h_bb - h_ab * h_ab
            if det <= 1e-12:
                break

            da = -(h_bb * g_a - h_ab * g_b) / det
            db = -(-h_ab * g_a + h_aa * g_b) / det

            step = 1.0
            accepted = False
            while step >= 1e-6:
                cand_a = a + step * da
                cand_b = b + step * db
                cand_loss = _obj(cand_a, cand_b)
                if cand_loss <= curr_loss + 1e-10:
                    a, b = cand_a, cand_b
                    curr_loss = cand_loss
                    accepted = True
                    break
                step *= 0.5
            if not accepted:
                break

        self.a = round(float(a), 6)
        self.b = round(float(b), 6)
        return self

    def transform(self, scores: np.ndarray) -> np.ndarray:
        s = np.asarray(scores, dtype=np.float64)
        return _sigmoid(self.a * s + self.b)

    def to_params(self) -> dict[str, float]:
        return {"a": self.a, "b": self.b}


class IsotonicScaler:
    """Non-parametric Pool-Adjacent-Violators Algorithm (PAVA) monotonic calibration."""

    def __init__(self, x_knots: list[float] | None = None, y_knots: list[float] | None = None) -> None:
        self.x_knots = list(x_knots or [0.0, 1.0])
        self.y_knots = list(y_knots or [0.0, 1.0])

    def fit(self, scores: np.ndarray, labels: np.ndarray) -> "IsotonicScaler":
        s = np.asarray(scores, dtype=np.float64).reshape(-1)
        y = np.asarray(labels, dtype=np.float64).reshape(-1)
        if len(s) == 0:
            return self

        order = np.argsort(s, kind="mergesort")
        s_sorted = s[order]
        y_sorted = y[order]

        # Each block: [sum_y, count, x_min, x_max]
        blocks: list[list[float]] = []
        for xi, yi in zip(s_sorted, y_sorted, strict=True):
            blocks.append([float(yi), 1.0, float(xi), float(xi)])
            while len(blocks) >= 2:
                prev = blocks[-2]
                curr = blocks[-1]
                if (prev[0] / prev[1]) > (curr[0] / curr[1]):
                    prev[0] += curr[0]
                    prev[1] += curr[1]
                    prev[3] = curr[3]
                    blocks.pop()
                else:
                    break

        xs: list[float] = []
        ys: list[float] = []
        for sum_y, cnt, x_min, x_max in blocks:
            val = max(0.0, min(1.0, sum_y / cnt))
            xs.append(x_min)
            ys.append(val)
            if x_max > x_min:
                xs.append(x_max)
                ys.append(val)

        self.x_knots = [round(v, 6) for v in xs]
        self.y_knots = [round(v, 6) for v in ys]
        return self

    def transform(self, scores: np.ndarray) -> np.ndarray:
        s = np.asarray(scores, dtype=np.float64)
        flat = np.interp(s.reshape(-1), self.x_knots, self.y_knots)
        return np.clip(flat, 0.0, 1.0).reshape(s.shape)

    def to_params(self) -> dict[str, list[float]]:
        return {"x_knots": self.x_knots, "y_knots": self.y_knots}


class MulticlassTemperaturePriorScaler:
    """Joint Temperature + L2-regularized class-prior bias calibrator for multiclass logits (`NX-04`)."""

    def __init__(
        self,
        temperature: float = 1.0,
        bias: list[float] | None = None,
        *,
        l2_reg: float = 0.05,
    ) -> None:
        self.temperature = float(temperature)
        self.bias = list(bias or [])
        self.l2_reg = float(l2_reg)

    def _apply_logits(self, logits: np.ndarray, t: float, b: np.ndarray) -> np.ndarray:
        return (logits / max(EPS, t)) + b[np.newaxis, :]

    def fit(
        self, logits: np.ndarray, labels: np.ndarray, *, max_iters: int = 250, lr: float = 0.15
    ) -> "MulticlassTemperaturePriorScaler":
        z = np.asarray(logits, dtype=np.float64)
        y = np.asarray(labels, dtype=np.int64).reshape(-1)
        if z.ndim != 2 or len(y) == 0:
            self.temperature = 1.0
            self.bias = [0.0] * (z.shape[1] if z.ndim == 2 else 0)
            return self
        n, k = z.shape
        one_hot = np.zeros((n, k), dtype=np.float64)
        one_hot[np.arange(n), np.clip(y, 0, k - 1)] = 1.0

        log_t = 0.0
        b = np.zeros(k, dtype=np.float64)
        m_lt = 0.0
        v_lt = 0.0
        m_b = np.zeros(k, dtype=np.float64)
        v_b = np.zeros(k, dtype=np.float64)
        beta1, beta2, adam_eps = 0.9, 0.999, 1e-8

        for step in range(1, max_iters + 1):
            t = math.exp(max(-3.0, min(3.0, log_t)))
            scaled = self._apply_logits(z, t, b)
            p = _softmax(scaled)
            diff = (p - one_hot) / float(n)

            # Gradients w.r.t. bias b and log(T)
            g_b = np.sum(diff, axis=0) + self.l2_reg * b / float(n)
            g_lt = float(np.sum(diff * (-z / t))) + 0.01 * log_t / float(n)

            # Adam update
            m_lt = beta1 * m_lt + (1.0 - beta1) * g_lt
            v_lt = beta2 * v_lt + (1.0 - beta2) * (g_lt * g_lt)
            mh_lt = m_lt / (1.0 - beta1**step)
            vh_lt = v_lt / (1.0 - beta2**step)
            log_t = max(-3.0, min(3.0, log_t - lr * mh_lt / (math.sqrt(vh_lt) + adam_eps)))

            m_b = beta1 * m_b + (1.0 - beta1) * g_b
            v_b = beta2 * v_b + (1.0 - beta2) * (g_b * g_b)
            mh_b = m_b / (1.0 - beta1**step)
            vh_b = v_b / (1.0 - beta2**step)
            b -= lr * mh_b / (np.sqrt(vh_b) + adam_eps)
            # Zero-center bias to eliminate redundant shift invariance
            b -= float(np.mean(b))

        self.temperature = round(math.exp(log_t), 6)
        self.bias = [round(float(x), 6) for x in b]
        return self

    def transform(self, logits: np.ndarray) -> np.ndarray:
        z = np.asarray(logits, dtype=np.float64)
        b = np.asarray(self.bias if len(self.bias) == z.shape[1] else [0.0] * z.shape[1], dtype=np.float64)
        return _softmax(self._apply_logits(z, self.temperature, b))

    def to_params(self) -> dict[str, Any]:
        return {"temperature": self.temperature, "bias": self.bias}


def should_promote_calibration_tier(
    ece_after: float,
    n_heldout: int,
    *,
    threshold: float = 0.05,
    min_samples: int = 30,
) -> tuple[str, str]:
    """Promote out of `T0_UNCALIBRATED` ONLY when held-out ECE <= 0.05 on >= 30 real samples."""
    if int(n_heldout) >= int(min_samples) and float(ece_after) <= float(threshold):
        return ("T0", "calibrated")
    return ("T0_UNCALIBRATED", "uncalibrated")


class CalibrationTableRepository:
    """Versioned store for `sf_calibration_tables` (`03 §3`, `07D §2`)."""

    def __init__(self, db: Any) -> None:
        self.db = db

    async def save_table(
        self,
        *,
        stage_key: str,
        field_name: str,
        method: Literal["temperature", "platt", "isotonic"],
        params: dict[str, Any],
        n_samples: int,
        metrics_before: dict[str, float],
        metrics_after: dict[str, float],
        sample_manifest_hash: str = "",
    ) -> dict[str, Any]:
        col = get_collection(self.db, "sf_calibration_tables")
        now = datetime.now(timezone.utc)
        version = 1
        if col is not None:
            existing = await col.count_documents({"stage_key": stage_key, "field_name": field_name})
            version = int(existing) + 1
        table_id = f"{method}@{now.strftime('%Y-%m-%d')}#{version}-{uuid4().hex[:6]}"
        doc = {
            "table_id": table_id,
            "stage_key": stage_key,
            "field_name": field_name,
            "version": version,
            "method": method,
            "params": params,
            "n_samples": int(n_samples),
            "metrics_before": metrics_before,
            "metrics_after": metrics_after,
            "sample_manifest_hash": sample_manifest_hash,
            "active": True,
            "needs_refit": False,
            "created_at": now,
        }
        if col is not None:
            await col.update_many(
                {"stage_key": stage_key, "field_name": field_name, "active": True},
                {"$set": {"active": False}},
            )
            await col.insert_one(doc)
        return doc

    async def get_latest_table(self, stage_key: str, field_name: str) -> dict[str, Any] | None:
        col = get_collection(self.db, "sf_calibration_tables")
        if col is None:
            return None
        docs = (
            await col.find({"stage_key": stage_key, "field_name": field_name, "active": True})
            .sort("version", -1)
            .limit(1)
            .to_list(length=1)
        )
        return docs[0] if docs else None
