"""Unsupervised curation calibration, Li thresholding, bimodal distributions & sanity checks (SF-107, 04 §8)."""

from __future__ import annotations

import copy
import io
import math
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

import numpy as np
from PIL import Image, ImageDraw

from backend.services.semantic.curation.fusion import fuse_curation_signals
from backend.services.semantic.curation.thresholds import (
    CurationThresholds,
    compute_thresholds_hash,
    evaluate_what_if,
    load_effective_thresholds,
)
from backend.services.semantic.curation.tier1_stats import compute_tier1_stats
from backend.services.semantic.store.artifact_store import get_collection


def li_threshold(values: np.ndarray | list[float], *, max_iter: int = 100, tol: float = 1e-4) -> float:
    """Compute Li's Minimum Cross-Entropy threshold on a 1D array of non-negative scalars."""
    arr = np.asarray(values, dtype=np.float64)
    arr = arr[np.isfinite(arr)]
    if arr.size == 0:
        return 0.0
    vmin, vmax = float(arr.min()), float(arr.max())
    if vmax - vmin <= 1e-9:
        return vmin

    # Shift to strictly positive range for logarithm stability
    shift = 1.0 - min(0.0, vmin)
    pos = arr + shift
    t_cur = float(pos.mean())

    for _ in range(max_iter):
        low = pos[pos <= t_cur]
        high = pos[pos > t_cur]
        if low.size == 0 or high.size == 0:
            break
        m_low = float(low.mean())
        m_high = float(high.mean())
        if m_low <= 0.0 or m_high <= 0.0 or abs(m_high - m_low) <= 1e-9:
            break
        t_next = (m_high - m_low) / (math.log(m_high) - math.log(m_low))
        if abs(t_next - t_cur) <= tol:
            t_cur = t_next
            break
        t_cur = t_next

    return round(t_cur - shift, 6)


def compute_metric_distribution(values: list[float], *, bins: int = 12) -> dict[str, Any]:
    """Compute summary percentiles (`p1..p99`) and histogram buckets."""
    arr = np.asarray(values, dtype=np.float64)
    arr = arr[np.isfinite(arr)]
    if arr.size == 0:
        return {"count": 0, "histogram": []}

    pcts = np.percentile(arr, [1, 5, 25, 50, 75, 95, 99])
    counts, edges = np.histogram(arr, bins=min(bins, max(1, arr.size)))
    hist = [
        {
            "bin_start": round(float(edges[i]), 4),
            "bin_end": round(float(edges[i + 1]), 4),
            "count": int(counts[i]),
        }
        for i in range(len(counts))
    ]
    return {
        "count": int(arr.size),
        "min": round(float(arr.min()), 4),
        "max": round(float(arr.max()), 4),
        "mean": round(float(arr.mean()), 4),
        "p1": round(float(pcts[0]), 4),
        "p5": round(float(pcts[1]), 4),
        "p25": round(float(pcts[2]), 4),
        "p50": round(float(pcts[3]), 4),
        "p75": round(float(pcts[4]), 4),
        "p95": round(float(pcts[5]), 4),
        "p99": round(float(pcts[6]), 4),
        "histogram": hist,
    }


def evaluate_labeled_acceptance(
    curation_docs: list[dict[str, Any]],
    labels: list[dict[str, Any]],
    thresholds: CurationThresholds,
) -> dict[str, Any]:
    """Check `04 §8` item 6 acceptance criteria on user gold eligibility labels (>=100 total, >=30 junk)."""
    by_uid = {str(d.get("page_uid", "")): d for d in curation_docs}
    n_labels = len(labels)
    n_junk = sum(1 for lbl in labels if (lbl.get("value") or {}).get("label") == "junk")
    if n_labels < 100 or n_junk < 30:
        return {
            "status": "uncalibrated_insufficient_labels",
            "accepted": False,
            "n_labels": n_labels,
            "n_junk": n_junk,
            "required_labels": 100,
            "required_junk": 30,
            "precision_eligible": None,
            "junk_recall": None,
            "false_exclude_rate": None,
        }

    tp_eligible = 0
    fp_eligible = 0
    junk_caught_or_review = 0
    total_junk = 0
    true_story = 0
    false_excluded = 0

    for lbl in labels:
        uid = str(lbl.get("page_uid", ""))
        gold = (lbl.get("value") or {}).get("label")
        pred_doc = by_uid.get(uid)
        if not pred_doc:
            continue
        pred = str(pred_doc.get("effective_status", pred_doc.get("status", "PENDING")))
        if gold == "keep":
            true_story += 1
            if pred == "ELIGIBLE":
                tp_eligible += 1
            elif pred.startswith("EXCLUDED_"):
                false_excluded += 1
        elif gold == "junk":
            total_junk += 1
            if pred == "ELIGIBLE":
                fp_eligible += 1
            elif pred.startswith("EXCLUDED_") or pred == "REVIEW":
                junk_caught_or_review += 1

    precision_eligible = round(tp_eligible / max(1, tp_eligible + fp_eligible), 4)
    junk_recall = round(junk_caught_or_review / max(1, total_junk), 4)
    false_exclude_rate = round(false_excluded / max(1, true_story), 4)

    acc_cfg = thresholds.acceptance
    accepted = (
        precision_eligible >= acc_cfg.precision_eligible_min
        and junk_recall >= acc_cfg.junk_recall_min
        and false_exclude_rate <= acc_cfg.false_exclude_rate_max
    )
    return {
        "status": "calibrated_accepted" if accepted else "calibrated_below_target",
        "accepted": accepted,
        "n_labels": n_labels,
        "n_junk": total_junk,
        "precision_eligible": precision_eligible,
        "junk_recall": junk_recall,
        "false_exclude_rate": false_exclude_rate,
    }


def _build_contact_sheet(
    items: list[tuple[str, bytes]],
    out_path: Path,
    *,
    cols: int = 5,
    thumb_size: tuple[int, int] = (180, 260),
) -> str | None:
    if not items:
        return None
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rows = max(1, math.ceil(len(items) / cols))
    w, h = thumb_size
    sheet = Image.new("RGB", (cols * w, rows * (h + 24)), color=(24, 24, 28))
    draw = ImageDraw.Draw(sheet)

    for idx, (caption, raw_bytes) in enumerate(items[: cols * rows]):
        r = idx // cols
        c = idx % cols
        x0 = c * w
        y0 = r * (h + 24)
        try:
            with Image.open(io.BytesIO(raw_bytes)) as img:
                rgb = img.convert("RGB")
                rgb.thumbnail((w - 8, h - 8))
                sheet.paste(rgb, (x0 + 4, y0 + 4))
        except Exception:
            draw.rectangle([x0 + 4, y0 + 4, x0 + w - 4, y0 + h - 4], outline=(220, 80, 80), width=2)
        draw.text((x0 + 6, y0 + h + 2), caption[:24], fill=(230, 230, 230))

    sheet.save(out_path, format="PNG")
    return str(out_path)


async def run_curation_calibration(
    *,
    db: Any,
    minio_svc: Any | None,
    manga_ids: list[str] | None = None,
    sample_n: int = 300,
    dry_run: bool = True,
    contact_sheet_dir: Path | None = None,
    run_id: str | None = None,
    seed: int = 42,
) -> dict[str, Any]:
    """Stratified calibration run reporting distributions, Li threshold proposals, what-if & sanity warnings."""
    cfg, cfg_hash = load_effective_thresholds()
    actual_run_id = run_id or f"cal-{uuid4().hex[:12]}"
    sample_cap = max(1, min(3000, int(sample_n)))
    rng = random.Random(seed)

    chapters_col = get_collection(db, "chapters")
    curation_col = get_collection(db, "sf_page_curation")
    labels_col = get_collection(db, "sf_labels")
    runs_col = get_collection(db, "sf_curation_runs")

    chap_query: dict[str, Any] = {"manga_id": {"$in": manga_ids}} if manga_ids else {}
    chap_docs: list[dict[str, Any]] = []
    if chapters_col is not None:
        chap_docs = await chapters_col.find(chap_query, {"_id": 1, "manga_id": 1, "pages": 1, "page_count": 1}).to_list(
            length=10000
        )

    # Stratified sampling by manga & chapter position (front/mid/end)
    by_manga: dict[str, list[dict[str, Any]]] = {}
    for ch in chap_docs:
        cid = str(ch["_id"])
        mid = str(ch.get("manga_id", ""))
        pages = ch.get("pages") or []
        total_p = len(pages)
        for idx, p in enumerate(pages):
            if not isinstance(p, dict):
                continue
            pnum = int(p.get("page_number", idx + 1) or (idx + 1))
            uid = str(p.get("page_uid") or f"{cid}:{pnum}")
            is_edge = pnum <= 2 or pnum >= max(1, total_p) - 1
            by_manga.setdefault(mid, []).append(
                {
                    "page_uid": uid,
                    "manga_id": mid,
                    "chapter_id": cid,
                    "page_number": pnum,
                    "chapter_page_count": max(1, total_p),
                    "object_key": p.get("object_key", ""),
                    "expected_sha256": p.get("sha256"),
                    "stratum": "edge" if is_edge else "middle",
                }
            )

    sampled: list[dict[str, Any]] = []
    if by_manga:
        manga_keys = sorted(by_manga.keys())
        rng.shuffle(manga_keys)
        edges_by_manga: list[list[dict[str, Any]]] = []
        mids_by_manga: list[list[dict[str, Any]]] = []
        for mid in manga_keys:
            pool = by_manga[mid]
            e_list = [x for x in pool if x["stratum"] == "edge"]
            m_list = [x for x in pool if x["stratum"] == "middle"]
            rng.shuffle(e_list)
            rng.shuffle(m_list)
            if e_list:
                edges_by_manga.append(e_list)
            if m_list:
                mids_by_manga.append(m_list)

        def _round_robin_take(
            buckets: list[list[dict[str, Any]]], target: int
        ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
            taken: list[dict[str, Any]] = []
            leftovers: list[dict[str, Any]] = []
            max_len = max((len(b) for b in buckets), default=0)
            for depth in range(max_len):
                for b in buckets:
                    if depth < len(b):
                        if len(taken) < target:
                            taken.append(b[depth])
                        else:
                            leftovers.append(b[depth])
            return taken, leftovers

        edge_target = min(sample_cap // 3, sum(len(b) for b in edges_by_manga))
        mid_target = sample_cap - edge_target
        edge_picked, edge_rem = _round_robin_take(edges_by_manga, edge_target)
        mid_picked, mid_rem = _round_robin_take(mids_by_manga, mid_target)
        sampled = edge_picked + mid_picked
        if len(sampled) < sample_cap:
            rem = edge_rem + mid_rem
            sampled.extend(rem[: sample_cap - len(sampled)])

    existing_map: dict[str, dict[str, Any]] = {}
    if curation_col is not None and sampled:
        uids = [s["page_uid"] for s in sampled]
        for i in range(0, len(uids), 1000):
            async for doc in curation_col.find({"page_uid": {"$in": uids[i : i + 1000]}}):
                existing_map[str(doc["page_uid"])] = doc

    spread_lo = cfg.image.aspect.spread_range[0]
    single_metrics: dict[str, list[float]] = {
        k: [] for k in ("lum_std", "lap_var_1024", "canny_density", "ink_ratio", "entropy")
    }
    spread_metrics: dict[str, list[float]] = {
        k: [] for k in ("lum_std", "lap_var_1024", "canny_density", "ink_ratio", "entropy")
    }

    evaluated_docs: list[dict[str, Any]] = []
    suspect_raw: list[tuple[str, bytes, float]] = []
    boundary_raw: list[tuple[str, bytes, float]] = []

    for item in sampled:
        uid = item["page_uid"]
        existing = existing_map.get(uid)
        raw_bytes: bytes | None = None
        t1: dict[str, Any] | None = existing.get("tier1") if existing else None

        if t1 is None and minio_svc is not None and item.get("object_key"):
            try:
                raw_bytes, _ = minio_svc.get_object_stream(item["object_key"])
                t1 = compute_tier1_stats(raw_bytes, thresholds=cfg, expected_sha256=item.get("expected_sha256"))
            except Exception:
                t1 = None

        if t1 is None:
            continue

        if (t1.get("integrity") or {}).get("ok") and isinstance(t1.get("stats"), dict):
            img_meta = t1.get("image") or {}
            stats = t1["stats"]
            aspect = float(img_meta.get("aspect", 0.7) or 0.7)
            bucket = spread_metrics if aspect >= spread_lo else single_metrics
            for mk in bucket:
                if stats.get(mk) is not None:
                    bucket[mk].append(float(stats[mk]))

        existing_tier2 = copy.deepcopy((existing or {}).get("tier2") or {})
        layout_doc = existing_tier2.get("layout")
        if layout_doc is None and raw_bytes is not None and bool((t1.get("integrity") or {}).get("ok")):
            from backend.services.semantic.curation.tier2_layout import compute_tier2_layout

            try:
                layout_doc = await compute_tier2_layout(
                    raw_bytes,
                    page_number=item["page_number"],
                    db=db,
                    content_sha256=(t1.get("integrity") or {}).get("sha256"),
                )
                existing_tier2["layout"] = layout_doc
            except Exception:
                layout_doc = None

        fused = fuse_curation_signals(
            page_uid=uid,
            page_number=item["page_number"],
            chapter_page_count=item["chapter_page_count"],
            tier1=t1,
            dedup=(existing or {}).get("dedup"),
            layout=layout_doc,
            ocr_lexicon=existing_tier2.get("ocr_lexicon"),
            zeroshot=existing_tier2.get("zeroshot"),
            thresholds=cfg,
        )
        synth_doc = {
            "page_uid": uid,
            "manga_id": item["manga_id"],
            "chapter_id": item["chapter_id"],
            "page_number": item["page_number"],
            "chapter_page_count": item["chapter_page_count"],
            "tier1": t1,
            "dedup": (existing or {}).get("dedup") or {},
            "tier2": existing_tier2,
            "status": fused["status"],
            "effective_status": (existing or {}).get("effective_status", fused["status"]),
        }
        evaluated_docs.append(synth_doc)

        score = float((fused.get("fusion") or {}).get("score", 0.5))
        if (
            raw_bytes is None
            and not dry_run
            and contact_sheet_dir is not None
            and minio_svc is not None
            and item.get("object_key")
        ):
            try:
                raw_bytes, _ = minio_svc.get_object_stream(item["object_key"])
            except Exception:
                raw_bytes = None
        if raw_bytes is not None:
            if score >= 0.7 or fused["status"].startswith("EXCLUDED_"):
                suspect_raw.append((f"{fused['status'][:14]} ({score:.2f})", raw_bytes, score))
            elif abs(score - 0.5) <= 0.2:
                boundary_raw.append((f"BND ({score:.2f})", raw_bytes, abs(score - 0.5)))

    # Propose unsupervised Li thresholds (single pages; conservative clamping, never auto-applied!)
    proposed_dict = copy.deepcopy(cfg.model_dump())
    if len(single_metrics["lum_std"]) >= 10:
        prop_lum = li_threshold(single_metrics["lum_std"])
        proposed_dict["blank"]["lum_std_max"] = round(max(3.0, min(20.0, prop_lum)), 4)
    if len(single_metrics["canny_density"]) >= 10:
        prop_canny = li_threshold(single_metrics["canny_density"])
        proposed_dict["low_information"]["canny_density_max"] = round(max(0.0005, min(0.015, prop_canny * 0.25)), 6)
    if len(single_metrics["lap_var_1024"]) >= 10:
        prop_lap = li_threshold(single_metrics["lap_var_1024"])
        proposed_dict["blur"]["lap_var_1024_max"] = round(max(5.0, min(150.0, prop_lap * 0.3)), 4)
    proposed_cfg = CurationThresholds.model_validate(proposed_dict)

    what_if_report = evaluate_what_if(evaluated_docs, proposed_cfg)

    excluded_or_review = sum(
        1 for d in evaluated_docs if str(d["status"]).startswith("EXCLUDED_") or d["status"] == "REVIEW"
    )
    excl_ratio = round(excluded_or_review / max(1, len(evaluated_docs)), 4)
    warnings: list[dict[str, Any]] = []
    if len(evaluated_docs) > 0 and excl_ratio > cfg.sanity.warn_if_excluded_or_review_ratio_over:
        warnings.append(
            {
                "code": "THRESHOLD_TOO_STRICT_WARNING",
                "message": (
                    f"Tỉ lệ EXCLUDED/REVIEW là {excl_ratio:.1%} (> {cfg.sanity.warn_if_excluded_or_review_ratio_over:.0%}); "
                    "ngưỡng hiện tại có thể quá chặt."
                ),
                "ratio": excl_ratio,
            }
        )

    labels_list: list[dict[str, Any]] = []
    if labels_col is not None:
        labels_list = await labels_col.find({"label_type": "eligibility"}).to_list(length=50000)
    acceptance_eval = evaluate_labeled_acceptance(evaluated_docs, labels_list, cfg)

    contact_sheets: dict[str, str] = {}
    if not dry_run and contact_sheet_dir is not None:
        suspect_raw.sort(key=lambda x: -x[2])
        boundary_raw.sort(key=lambda x: x[2])
        p_sus = _build_contact_sheet(
            [(c, b) for c, b, _ in suspect_raw[:15]], contact_sheet_dir / f"{actual_run_id}_suspects.png"
        )
        p_bnd = _build_contact_sheet(
            [(c, b) for c, b, _ in boundary_raw[:15]], contact_sheet_dir / f"{actual_run_id}_boundary.png"
        )
        if p_sus:
            contact_sheets["suspects"] = p_sus
        if p_bnd:
            contact_sheets["boundary"] = p_bnd

    report = {
        "run_id": actual_run_id,
        "dry_run": dry_run,
        "sample_size": len(evaluated_docs),
        "current_config_hash": cfg_hash,
        "proposed_config_hash": compute_thresholds_hash(proposed_cfg),
        "excluded_or_review_ratio": excl_ratio,
        "distributions": {
            "single_pages": {
                "count": len(single_metrics["lum_std"]),
                "metrics": {k: compute_metric_distribution(v) for k, v in single_metrics.items()},
            },
            "spread_pages": {
                "count": len(spread_metrics["lum_std"]),
                "metrics": {k: compute_metric_distribution(v) for k, v in spread_metrics.items()},
            },
        },
        "current_thresholds": cfg.model_dump(),
        "proposed_thresholds": proposed_cfg.model_dump(),
        "what_if": what_if_report,
        "acceptance": acceptance_eval,
        "warnings": warnings,
        "contact_sheets": contact_sheets,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }

    if not dry_run and runs_col is not None:
        await runs_col.update_one(
            {"run_id": actual_run_id},
            {
                "$set": {
                    "run_id": actual_run_id,
                    "kind": "calibration",
                    "state": "completed",
                    "report": report,
                    "finished_at": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )

    return report
