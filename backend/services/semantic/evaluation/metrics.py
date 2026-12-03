"""Evaluation metrics & numerical oracles (`11 §8`, `SF-407`): CER, Retrieval, HOTA/IDF1, BCubed, Kappa."""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict
from typing import Any, Iterable, Mapping, Sequence

import numpy as np
from scipy.optimize import linear_sum_assignment

_KANJI_KANA_KANJI = re.compile(r"([\u4e00-\u9fff々])[\u3041-\u3096]{1,4}(?=[\u4e00-\u9fff々])")
_KANJI_RUBY_PARTICLE = re.compile(r"([\u4e00-\u9fff々])[\u3041-\u3096]{1,4}(?=[をがにはでへともの])")
_PAREN_RUBY = re.compile(r"[（(][\u3041-\u309f\u30a1-\u30ff]+[）)]|《[^》]+》")


def _levenshtein(a: str, b: str) -> int:
    n, m = len(a), len(b)
    if n == 0:
        return m
    if m == 0:
        return n
    prev = list(range(m + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i] + [0] * m
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[m]


def normalize_ocr_text(text: str) -> str:
    """Apply Unicode NFKC and inline Japanese furigana/ruby cleanup for normalized CER."""
    s = unicodedata.normalize("NFKC", text or "")
    s = _PAREN_RUBY.sub("", s)
    prev = None
    while prev != s:
        prev = s
        s = _KANJI_KANA_KANJI.sub(r"\1", s)
    s = _KANJI_RUBY_PARTICLE.sub(r"\1", s)
    return "".join(s.split())


def compute_cer(reference: str, hypothesis: str, *, normalize: bool = False) -> float:
    """Compute Character Error Rate = edit_distance(ref, hyp) / max(1, len(ref))."""
    ref = normalize_ocr_text(reference) if normalize else (reference or "")
    hyp = normalize_ocr_text(hypothesis) if normalize else (hypothesis or "")
    if not ref:
        return 0.0 if not hyp else 1.0
    return round(_levenshtein(ref, hyp) / len(ref), 6)


def compute_retrieval_metrics(
    queries: Sequence[Mapping[str, Any]],
    *,
    k: int = 5,
) -> dict[str, float]:
    """Compute macro Recall@k, MRR, and NDCG@k with full-pool IDCG."""
    if not queries:
        return {"recall_at_k": 0.0, "mrr": 0.0, "ndcg_at_k": 0.0}

    recalls: list[float] = []
    rrs: list[float] = []
    ndcgs: list[float] = []

    for q in queries:
        ranked = list(q.get("ranked") or [])[:k]
        rel_map: dict[str, float] = {
            str(doc_id): float(gain) for doc_id, gain in (q.get("relevance") or {}).items() if float(gain) > 0.0
        }
        if not rel_map:
            recalls.append(0.0)
            rrs.append(0.0)
            ndcgs.append(0.0)
            continue

        hits = sum(1 for doc_id in ranked if doc_id in rel_map)
        recalls.append(hits / len(rel_map))

        rr = 0.0
        for rank_idx, doc_id in enumerate(ranked, start=1):
            if doc_id in rel_map:
                rr = 1.0 / rank_idx
                break
        rrs.append(rr)

        dcg = sum(rel_map.get(doc_id, 0.0) / math.log2(rank_idx + 1) for rank_idx, doc_id in enumerate(ranked, start=1))
        ideal_gains = sorted(rel_map.values(), reverse=True)[:k]
        idcg = sum(g / math.log2(rank_idx + 1) for rank_idx, g in enumerate(ideal_gains, start=1))
        ndcgs.append((dcg / idcg) if idcg > 0.0 else 0.0)

    n = len(queries)
    return {
        "recall_at_k": round(sum(recalls) / n, 6),
        "mrr": round(sum(rrs) / n, 6),
        "ndcg_at_k": round(sum(ndcgs) / n, 6),
    }


def _box_iou(a: Sequence[float], b: Sequence[float]) -> float:
    ax1, ay1, ax2, ay2 = [float(x) for x in a[:4]]
    bx1, by1, bx2, by2 = [float(x) for x in b[:4]]
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    denom = area_a + area_b - inter
    return (inter / denom) if denom > 0.0 else 0.0


def compute_tracking_metrics(
    gt_tracks: Mapping[str, Sequence[tuple[str, Sequence[float]]]],
    pred_tracks: Mapping[str, Sequence[tuple[str, Sequence[float]]]],
    *,
    iou_threshold: float = 0.5,
) -> dict[str, float]:
    """Compute DetA, AssA, HOTA and IDF1 on frame-level bounding-box tracks (`11 §8`)."""
    frames = sorted(set(gt_tracks.keys()) | set(pred_tracks.keys()))
    tp_pairs: list[tuple[str, str]] = []
    tp = 0
    fp = 0
    fn = 0

    gt_counts: Counter[str] = Counter()
    pred_counts: Counter[str] = Counter()
    co_counts: dict[tuple[str, str], int] = defaultdict(int)

    for fr in frames:
        gts = list(gt_tracks.get(fr) or [])
        prs = list(pred_tracks.get(fr) or [])
        for gid, _ in gts:
            gt_counts[str(gid)] += 1
        for pid, _ in prs:
            pred_counts[str(pid)] += 1

        if not gts and not prs:
            continue
        if not gts:
            fp += len(prs)
            continue
        if not prs:
            fn += len(gts)
            continue

        sim = np.zeros((len(gts), len(prs)), dtype=np.float64)
        for i, (_, gbox) in enumerate(gts):
            for j, (_, pbox) in enumerate(prs):
                iou = _box_iou(gbox, pbox)
                if iou >= iou_threshold:
                    sim[i, j] = iou

        row_ind, col_ind = linear_sum_assignment(-sim)
        matched_g: set[int] = set()
        matched_p: set[int] = set()
        for r, c in zip(row_ind, col_ind, strict=True):
            if sim[r, c] >= iou_threshold:
                gid = str(gts[r][0])
                pid = str(prs[c][0])
                matched_g.add(r)
                matched_p.add(c)
                tp += 1
                tp_pairs.append((gid, pid))
                co_counts[(gid, pid)] += 1
        fn += len(gts) - len(matched_g)
        fp += len(prs) - len(matched_p)

    deta = tp / (tp + fp + fn) if (tp + fp + fn) > 0 else 0.0

    # TrackEval AssA: mean Jaccard over all TP detections
    assa_vals: list[float] = []
    for gid, pid in tp_pairs:
        tpa = co_counts[(gid, pid)]
        fna = gt_counts[gid] - tpa
        fpa = pred_counts[pid] - tpa
        denom = tpa + fna + fpa
        assa_vals.append((tpa / denom) if denom > 0 else 0.0)
    assa = (sum(assa_vals) / len(assa_vals)) if assa_vals else 0.0
    hota = math.sqrt(max(0.0, deta * assa))

    # Global bipartite match for IDF1
    gt_ids = sorted(gt_counts.keys())
    pred_ids = sorted(pred_counts.keys())
    idtp = 0
    if gt_ids and pred_ids:
        id_mat = np.zeros((len(gt_ids), len(pred_ids)), dtype=np.float64)
        for i, gid in enumerate(gt_ids):
            for j, pid in enumerate(pred_ids):
                id_mat[i, j] = float(co_counts.get((gid, pid), 0))
        ri, ci = linear_sum_assignment(-id_mat)
        idtp = int(sum(id_mat[r, c] for r, c in zip(ri, ci, strict=True)))
    total_gt = sum(gt_counts.values())
    total_pred = sum(pred_counts.values())
    idf1 = (2.0 * idtp / (total_gt + total_pred)) if (total_gt + total_pred) > 0 else 0.0

    return {
        "DetA": round(deta, 6),
        "AssA": round(assa, 6),
        "HOTA": round(hota, 6),
        "IDF1": round(idf1, 6),
        "TP": float(tp),
        "FP": float(fp),
        "FN": float(fn),
        "IDTP": float(idtp),
    }


def compute_bcubed(gt_labels: Mapping[str, str], pred_labels: Mapping[str, str]) -> dict[str, float]:
    """Compute BCubed precision, recall, and F1 over shared item keys."""
    keys = sorted(set(gt_labels.keys()) & set(pred_labels.keys()))
    if not keys:
        return {"precision": 0.0, "recall": 0.0, "f1": 0.0}
    precs: list[float] = []
    recs: list[float] = []
    for i in keys:
        gi = gt_labels[i]
        pi = pred_labels[i]
        same_g = [j for j in keys if gt_labels[j] == gi]
        same_p = [j for j in keys if pred_labels[j] == pi]
        both = sum(1 for j in same_p if gt_labels[j] == gi)
        precs.append(both / max(1, len(same_p)))
        recs.append(both / max(1, len(same_g)))
    p = sum(precs) / len(precs)
    r = sum(recs) / len(recs)
    f1 = (2.0 * p * r / (p + r)) if (p + r) > 0 else 0.0
    return {"precision": round(p, 6), "recall": round(r, 6), "f1": round(f1, 6)}


def compute_cohens_kappa(labels_a: Iterable[str], labels_b: Iterable[str]) -> float:
    """Compute Cohen's kappa agreement for test-retest annotation consistency."""
    a = list(labels_a)
    b = list(labels_b)
    n = len(a)
    if n == 0 or len(b) != n:
        return 0.0
    po = sum(1 for x, y in zip(a, b, strict=True) if x == y) / n
    ca = Counter(a)
    cb = Counter(b)
    pe = sum((ca[k] / n) * (cb[k] / n) for k in set(ca.keys()) | set(cb.keys()))
    if pe >= 1.0 - 1e-12:
        return 1.0
    return round((po - pe) / (1.0 - pe), 6)
