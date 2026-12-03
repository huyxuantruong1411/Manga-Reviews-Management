"""QA operational summary service (`07D`, `SF-403`)."""

from __future__ import annotations

from typing import Any

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.store.artifact_store import get_collection


class QaService:
    """Computes QA gate tier breakdown, PSI lock status, calibration coverage & 4 ops metrics."""

    def __init__(self, *, db: Any, sem_settings: SemanticSettings | None = None) -> None:
        self.db = db
        self.sem = sem_settings or get_semantic_settings()

    async def get_summary(self) -> dict[str, Any]:
        features = get_collection(self.db, "sf_features")
        hitl = get_collection(self.db, "sf_hitl_items")
        cal = get_collection(self.db, "sf_calibration_tables")
        drift = get_collection(self.db, "sf_drift_snapshots")
        locks = get_collection(self.db, "sf_publish_locks")

        tier_counts: dict[str, int] = {
            "T0": 0,
            "T0_UNCALIBRATED": 0,
            "HELD": 0,
            "T1A": 0,
            "T1B": 0,
            "T2_HITL": 0,
        }
        publish_counts: dict[str, int] = {"published": 0, "held": 0, "rejected": 0, "superseded": 0}
        vlm_total = 0
        vlm_contradicted = 0

        if features is not None:
            docs = await features.find({}).to_list(10000)
            for doc in docs:
                pstate = str(doc.get("publish_state") or "")
                if pstate in publish_counts:
                    publish_counts[pstate] += 1
                q = doc.get("quality") or {}
                tier = str(q.get("qa_gate_tier") or "T0_UNCALIBRATED")
                tier_counts[tier] = tier_counts.get(tier, 0) + 1
                if str(doc.get("stage_key") or "") == "vlm.page":
                    vlm_total += 1
                    if q.get("hard_contradiction"):
                        vlm_contradicted += 1

        open_hitl = await hitl.count_documents({"status": "open"}) if hitl is not None else 0
        resolved_hitl = await hitl.count_documents({"status": "resolved"}) if hitl is not None else 0
        rejected_hitl = await hitl.count_documents({"status": "rejected"}) if hitl is not None else 0

        cal_docs = await cal.find({"active": True}).to_list(200) if cal is not None else []
        cal_ready = sum(1 for c in cal_docs if not c.get("needs_refit"))
        cal_total = len(cal_docs)

        drift_docs = await drift.find({}).sort("window_end", -1).limit(20).to_list(20) if drift is not None else []
        max_psi = max((float(d.get("psi", 0.0)) for d in drift_docs), default=0.0)
        active_lock = await locks.find_one({"lock_key": "psi_drift", "active": True}) if locks is not None else None
        publish_locked = bool((active_lock is not None) or (self.sem.psi_lock_enabled and max_psi >= 0.25))

        decided_hitl = resolved_hitl + rejected_hitl
        return {
            "tier_counts": tier_counts,
            "publish_counts": publish_counts,
            "hitl": {
                "open": int(open_hitl),
                "resolved": int(resolved_hitl),
                "rejected": int(rejected_hitl),
                "max_open": int(self.sem.hitl_max_open),
                "queue_overflow": open_hitl > self.sem.hitl_max_open,
            },
            "drift": {
                "max_psi": round(max_psi, 6),
                "publish_locked": publish_locked,
                "lock_reason": "PSI_DRIFT_LOCK" if publish_locked else None,
            },
            "operational_metrics": {
                "held_backlog": {
                    "open": int(open_hitl),
                    "limit": int(self.sem.hitl_max_open),
                    "ratio": round(open_hitl / max(1, self.sem.hitl_max_open), 4),
                },
                "contradiction_rate": round(vlm_contradicted / max(1, vlm_total), 4) if vlm_total else 0.0,
                "calibration_coverage": round(cal_ready / max(1, cal_total), 4) if cal_total else 0.0,
                "human_agreement_rate": round(resolved_hitl / max(1, decided_hitl), 4) if decided_hitl else 1.0,
            },
        }
