"""10-bin smoothed Population Stability Index (PSI) drift monitor & publish lock (`07D §5`, `SF-404`)."""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Literal, Sequence

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.store.artifact_store import get_collection

EPS = 1e-6


def compute_psi(
    expected_scores: Sequence[float],
    actual_scores: Sequence[float],
    *,
    bins: int = 10,
) -> float:
    """Compute smoothed 10-bin Population Stability Index over scores in `[0, 1]`."""
    if not expected_scores or not actual_scores:
        return 0.0
    bins = max(2, int(bins))

    def _hist(vals: Sequence[float]) -> list[float]:
        counts = [0.0] * bins
        for v in vals:
            clamped = max(0.0, min(1.0, float(v)))
            idx = min(bins - 1, int(clamped * bins))
            counts[idx] += 1.0
        total = sum(counts)
        return [(c + EPS) / (total + bins * EPS) for c in counts]

    e_dist = _hist(expected_scores)
    a_dist = _hist(actual_scores)
    psi = sum((a - e) * math.log(a / e) for e, a in zip(e_dist, a_dist, strict=True))
    return round(float(max(0.0, psi)), 6)


def classify_psi(psi: float) -> Literal["stable", "moderate_drift", "critical_drift"]:
    """Classify PSI against operational thresholds (`<0.10` stable, `>=0.25` critical)."""
    if psi >= 0.25:
        return "critical_drift"
    if psi >= 0.10:
        return "moderate_drift"
    return "stable"


async def record_drift_snapshot(
    *,
    db: Any,
    stage_key: str,
    baseline_scores: Sequence[float],
    current_scores: Sequence[float],
    bins: int = 10,
    sem_settings: SemanticSettings | None = None,
) -> dict[str, Any]:
    """Compute PSI, persist snapshot to `sf_drift_snapshots`, and engage lock + `needs_refit` when `PSI >= 0.25`."""
    sem = sem_settings or get_semantic_settings()
    psi = compute_psi(baseline_scores, current_scores, bins=bins)
    status = classify_psi(psi)
    now = datetime.now(timezone.utc)
    locked = bool(sem.psi_lock_enabled and psi >= 0.25)

    snap_doc = {
        "stage_key": stage_key,
        "psi": psi,
        "status": status,
        "bins": int(bins),
        "n_baseline": len(baseline_scores),
        "n_current": len(current_scores),
        "locked": locked,
        "window_end": now,
    }
    drift_col = get_collection(db, "sf_drift_snapshots")
    if drift_col is not None:
        await drift_col.insert_one(dict(snap_doc))

    if psi >= 0.25:
        cal_col = get_collection(db, "sf_calibration_tables")
        if cal_col is not None:
            await cal_col.update_many(
                {"stage_key": stage_key, "active": True},
                {"$set": {"needs_refit": True, "drift_flagged_at": now}},
            )
        if sem.psi_lock_enabled:
            locks_col = get_collection(db, "sf_publish_locks")
            if locks_col is not None:
                existing = await locks_col.find_one({"lock_key": "psi_drift"})
                payload = {
                    "lock_key": "psi_drift",
                    "active": True,
                    "stage_key": stage_key,
                    "psi": psi,
                    "reason": f"PSI={psi:.4f} >= 0.25 on {stage_key}",
                    "updated_at": now,
                }
                if existing is None:
                    await locks_col.insert_one(payload)
                else:
                    await locks_col.update_one({"_id": existing["_id"]}, {"$set": payload})

    return {**snap_doc, "window_end": now.isoformat()}


async def is_publish_locked(db: Any, *, sem_settings: SemanticSettings | None = None) -> bool:
    """Return True if a PSI/manual publish lock is active."""
    sem = sem_settings or get_semantic_settings()
    if not sem.psi_lock_enabled:
        return False
    locks_col = get_collection(db, "sf_publish_locks")
    if locks_col is None:
        return False
    lock_doc = await locks_col.find_one({"lock_key": "psi_drift"})
    return bool(lock_doc and lock_doc.get("active"))


async def override_publish_hold(
    *,
    db: Any,
    action: Literal["lock", "override"],
    reason: str,
    actor: str = "qa-admin",
) -> dict[str, Any]:
    """Manually engage or override (`Xuất bản dù sao`) the PSI publish hold with mandatory audit trail."""
    now = datetime.now(timezone.utc)
    locks_col = get_collection(db, "sf_publish_locks")
    audits_col = get_collection(db, "audit_logs")
    active = action == "lock"

    if locks_col is not None:
        existing = await locks_col.find_one({"lock_key": "psi_drift"})
        fields = {
            "lock_key": "psi_drift",
            "active": active,
            "reason": reason,
            "updated_by": actor,
            "updated_at": now,
        }
        if action == "override":
            fields["overridden_at"] = now
            fields["overridden_by"] = actor
        if existing is None:
            await locks_col.insert_one(fields)
        else:
            await locks_col.update_one({"_id": existing["_id"]}, {"$set": fields})

    if audits_col is not None:
        await audits_col.insert_one(
            {
                "entity_type": "semantic_qa_lock",
                "entity_id": "psi_drift",
                "action": "publish_hold_override" if action == "override" else "publish_hold_locked",
                "actor": actor,
                "note": reason,
                "details": {"action": action, "active": active},
                "timestamp": now,
            }
        )

    return {
        "lock_key": "psi_drift",
        "action": action,
        "publish_locked": active,
        "reason": reason,
        "actor": actor,
        "updated_at": now.isoformat(),
    }


async def list_drift_snapshots(
    db: Any,
    *,
    stage_key: str | None = None,
    limit: int = 50,
    sem_settings: SemanticSettings | None = None,
) -> dict[str, Any]:
    """List recent drift snapshots and current publish lock status."""
    col = get_collection(db, "sf_drift_snapshots")
    filt: dict[str, Any] = {"stage_key": stage_key} if stage_key else {}
    docs = await col.find(filt).sort("window_end", -1).limit(limit).to_list(limit) if col is not None else []
    serialized = []
    for d in docs:
        item = dict(d)
        item.pop("_id", None)
        if isinstance(item.get("window_end"), datetime):
            item["window_end"] = item["window_end"].isoformat()
        serialized.append(item)
    locked = await is_publish_locked(db, sem_settings=sem_settings)
    return {
        "snapshots": serialized,
        "total": len(serialized),
        "publish_locked": locked,
    }


async def check_drift_for_stage(
    *,
    db: Any,
    stage_key: str,
    baseline_scores: Sequence[float] | None = None,
    current_scores: Sequence[float] | None = None,
    bins: int = 10,
    sem_settings: SemanticSettings | None = None,
) -> dict[str, Any]:
    """Compute PSI from supplied scores or chronological auto-sampling over published `sf_features`."""
    if baseline_scores is not None and current_scores is not None:
        return await record_drift_snapshot(
            db=db,
            stage_key=stage_key,
            baseline_scores=baseline_scores,
            current_scores=current_scores,
            bins=bins,
            sem_settings=sem_settings,
        )

    feat_col = get_collection(db, "sf_features")
    docs = (
        await feat_col.find({"stage_key": stage_key, "publish_state": "published"})
        .sort("created_at", 1)
        .limit(5000)
        .to_list(5000)
        if feat_col is not None
        else []
    )
    scores: list[float] = []
    for d in docs:
        q = d.get("quality") or {}
        raw = q.get("calibrated_conf", q.get("raw_conf"))
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            scores.append(float(raw))
    if len(scores) < 20:
        raise ValueError(
            f"Cần tối thiểu 20 bản ghi có điểm tin cậy cho '{stage_key}' để kiểm tra drift PSI (hiện có {len(scores)})."
        )
    mid = len(scores) // 2
    return await record_drift_snapshot(
        db=db,
        stage_key=stage_key,
        baseline_scores=scores[:mid],
        current_scores=scores[mid:],
        bins=bins,
        sem_settings=sem_settings,
    )
