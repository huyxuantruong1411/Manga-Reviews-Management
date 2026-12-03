"""Vector compression (PCA-whitening/MRL 256-d + SQ8) & scale-out specs (SF-606, SF-610)."""

from __future__ import annotations

from typing import Any

import numpy as np


def fit_pca_whiten(vectors: np.ndarray, *, out_dim: int = 256, eps: float = 1e-6) -> dict[str, Any]:
    """Fit mean-centered PCA (+ mild whitening) projection matrix from training vectors."""
    arr = np.asarray(vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] < 2:
        raise ValueError("Expected 2D array with >= 2 samples")
    mean = np.mean(arr, axis=0, keepdims=True)
    centered = arr - mean
    cov = (centered.T @ centered) / float(max(1, arr.shape[0] - 1))
    eigvals, eigvecs = np.linalg.eigh(cov.astype(np.float64))
    order = np.argsort(eigvals)[::-1]
    k = min(out_dim, arr.shape[1])
    top_vals = np.maximum(eigvals[order[:k]], eps)
    top_vecs = eigvecs[:, order[:k]]
    # Mild ZCA/PCA power=0.25 preserves angular cosine neighborhood geometry cleanly
    scale = (top_vals**-0.25).astype(np.float32)
    proj = top_vecs.astype(np.float32) * scale[np.newaxis, :]
    return {
        "mean": mean.squeeze(0),
        "proj": proj,
        "out_dim": k,
    }


def apply_pca_whiten(vectors: np.ndarray, model: dict[str, Any], *, l2_normalize: bool = True) -> np.ndarray:
    """Project vectors via fitted PCA-whitening model and optional L2 renormalization."""
    arr = np.asarray(vectors, dtype=np.float32)
    centered = arr - np.asarray(model["mean"], dtype=np.float32)
    out = centered @ np.asarray(model["proj"], dtype=np.float32)
    if l2_normalize:
        norms = np.linalg.norm(out, axis=-1, keepdims=True)
        out = out / np.maximum(norms, 1e-8)
    return out.astype(np.float32)


def sq8_quantize(vectors: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Affine scalar quantization to uint8 [0, 255] with global min/max scale."""
    arr = np.asarray(vectors, dtype=np.float32)
    vmin = float(np.min(arr))
    vmax = float(np.max(arr))
    span = vmax - vmin
    scale = (span / 255.0) if span > 1e-8 else 1.0
    q = np.clip(np.round((arr - vmin) / scale), 0, 255).astype(np.uint8)
    return q, scale, vmin


def sq8_dequantize(q_vectors: np.ndarray, *, scale: float, offset: float) -> np.ndarray:
    """Reconstruct float32 vectors from SQ8 uint8 representation."""
    return (np.asarray(q_vectors, dtype=np.float32) * float(scale)) + float(offset)


def build_qdrant_collection_spec(
    *,
    collection_name: str = "sf_vec_vis_fused_v1",
    dim: int = 256,
    on_disk: bool = True,
) -> dict[str, Any]:
    """Scale-out (>1M pages) optional Qdrant HNSW + SQ8 configuration adapter (`SF-610`)."""
    return {
        "collection_name": collection_name,
        "vectors": {"size": int(dim), "distance": "Cosine", "on_disk": bool(on_disk)},
        "quantization_config": {"scalar": {"type": "int8", "quantile": 0.99, "always_ram": True}},
        "hnsw_config": {"m": 16, "ef_construct": 128, "on_disk": bool(on_disk)},
        "status": "optional_adapter_ready",
    }
