"""Linear classification heads trainer for `shot_angle` and `bubble` with >=300 label gate (SF-605)."""

from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np


def _macro_f1(y_true: np.ndarray, y_pred: np.ndarray, n_classes: int) -> float:
    f1s: list[float] = []
    for c in range(n_classes):
        tp = float(np.sum((y_true == c) & (y_pred == c)))
        fp = float(np.sum((y_true != c) & (y_pred == c)))
        fn = float(np.sum((y_true == c) & (y_pred != c)))
        denom = 2.0 * tp + fp + fn
        f1s.append((2.0 * tp / denom) if denom > 0.0 else 0.0)
    return float(sum(f1s) / max(1, len(f1s)))


def train_linear_head(
    *,
    embeddings: list[list[float]],
    labels: list[str],
    head_name: str = "shot_angle",
    min_human_labels: int = 300,
    l2_reg: float = 1e-2,
    heldout_ratio: float = 0.2,
    seed: int = 42,
) -> dict[str, Any]:
    """Train a regularized linear classification head over frozen embeddings."""
    if len(embeddings) != len(labels):
        return {
            "status": "blocked",
            "code": "MISMATCHED_SAMPLES",
            "message": "embeddings and labels lengths differ",
        }
    n = len(labels)
    if n < min_human_labels:
        return {
            "status": "blocked",
            "code": "INSUFFICIENT_HUMAN_LABELS",
            "message": f"Head '{head_name}' requires >= {min_human_labels} human labels, got {n}.",
            "sample_count": n,
            "required_min": min_human_labels,
        }

    classes = sorted(set(str(lbl) for lbl in labels))
    cls_to_idx = {c: i for i, c in enumerate(classes)}
    x_arr = np.asarray(embeddings, dtype=np.float32)
    y_arr = np.asarray([cls_to_idx[str(lbl)] for lbl in labels], dtype=np.int64)

    # Stratified split
    rng = np.random.default_rng(seed)
    train_idx: list[int] = []
    val_idx: list[int] = []
    for c_id in range(len(classes)):
        idxs = np.where(y_arr == c_id)[0].copy()
        rng.shuffle(idxs)
        n_val = max(1, int(round(len(idxs) * heldout_ratio)))
        val_idx.extend(int(i) for i in idxs[:n_val])
        train_idx.extend(int(i) for i in idxs[n_val:])

    x_tr = x_arr[train_idx]
    y_tr = y_arr[train_idx]
    x_va = x_arr[val_idx]
    y_va = y_arr[val_idx]

    # Bias augmentation + multi-output L2 ridge regression
    x_tr_b = np.hstack([x_tr, np.ones((len(x_tr), 1), dtype=np.float32)])
    x_va_b = np.hstack([x_va, np.ones((len(x_va), 1), dtype=np.float32)])
    y_onehot = np.eye(len(classes), dtype=np.float32)[y_tr]
    dim = x_tr_b.shape[1]
    reg_mat = np.eye(dim, dtype=np.float32) * float(l2_reg)
    reg_mat[-1, -1] = 0.0
    weights = np.linalg.solve(x_tr_b.T @ x_tr_b + reg_mat, x_tr_b.T @ y_onehot)

    preds = np.argmax(x_va_b @ weights, axis=1)
    acc = float(np.mean(preds == y_va))
    macro_f1 = _macro_f1(y_va, preds, len(classes))
    return {
        "status": "trained",
        "head_name": head_name,
        "sample_count": n,
        "train_count": len(train_idx),
        "heldout_count": len(val_idx),
        "classes": classes,
        "class_counts": dict(Counter(str(lbl) for lbl in labels)),
        "heldout_accuracy": round(acc, 4),
        "heldout_macro_f1": round(macro_f1, 4),
        "weights_shape": [int(weights.shape[0]), int(weights.shape[1])],
        "weights": weights.tolist(),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Train semantic linear heads (requires >=300 human labels)")
    parser.add_argument("--input-json", required=True)
    parser.add_argument("--head", default="shot_angle", choices=["shot_angle", "bubble"])
    parser.add_argument("--output-json", required=True)
    parser.add_argument("--min-labels", type=int, default=300)
    args = parser.parse_args(argv)

    raw = json.loads(Path(args.input_json).read_text(encoding="utf-8"))
    res = train_linear_head(
        embeddings=raw.get("embeddings") or [],
        labels=raw.get("labels") or [],
        head_name=args.head,
        min_human_labels=args.min_labels,
    )
    Path(args.output_json).write_text(json.dumps(res, indent=2), encoding="utf-8")
    return 0 if res.get("status") == "trained" else 2


if __name__ == "__main__":
    raise SystemExit(main())
