"""QA operational summary & real calibration fitting service (`07D`, `SF-403`, `SF-404`)."""

from __future__ import annotations

import hashlib
import math
from datetime import datetime
from typing import Any, Literal

import numpy as np

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.qa.calibration import (
    CalibrationTableRepository,
    IsotonicScaler,
    MulticlassTemperaturePriorScaler,
    PlattScaler,
    TemperatureScaler,
    build_reliability_diagram,
    compute_brier,
    compute_nll,
    should_promote_calibration_tier,
)
from backend.services.semantic.qa.drift import is_publish_locked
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
        publish_locked = await is_publish_locked(self.db, sem_settings=self.sem)
        if not publish_locked and locks is None:
            publish_locked = bool(self.sem.psi_lock_enabled and max_psi >= 0.25)

        overflow_count = (
            await features.count_documents({"publish_state": "held", "queue_overflow": True})
            if features is not None
            else 0
        )
        decided_hitl = resolved_hitl + rejected_hitl
        return {
            "tier_counts": tier_counts,
            "publish_counts": publish_counts,
            "hitl": {
                "open": int(open_hitl),
                "resolved": int(resolved_hitl),
                "rejected": int(rejected_hitl),
                "max_open": int(self.sem.hitl_max_open),
                "queue_overflow": bool(open_hitl >= self.sem.hitl_max_open or overflow_count > 0),
                "queue_overflow_count": int(overflow_count),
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

    async def list_calibration_tables(self, *, stage_key: str | None = None) -> dict[str, Any]:
        col = get_collection(self.db, "sf_calibration_tables")
        if col is None:
            return {"tables": [], "total": 0}
        filt: dict[str, Any] = {"stage_key": stage_key} if stage_key else {}
        docs = await col.find(filt).sort("created_at", -1).to_list(200)
        out = []
        for d in docs:
            item = dict(d)
            item.pop("_id", None)
            if isinstance(item.get("created_at"), datetime):
                item["created_at"] = item["created_at"].isoformat()
            out.append(item)
        return {"tables": out, "total": len(out)}

    async def fit_calibration(
        self,
        *,
        stage_key: str,
        field_name: str = "raw_conf",
        method: Literal["temperature", "platt", "isotonic"] = "temperature",
        scores: list[float] | None = None,
        labels: list[int] | None = None,
    ) -> dict[str, Any]:
        """Fit a versioned probability calibrator on labeled samples and evaluate held-out ECE."""
        if scores is not None and labels is not None:
            raw_scores = [float(s) for s in scores]
            raw_labels = [int(y) for y in labels]
        else:
            raw_scores = []
            raw_labels = []
            golden_col = get_collection(self.db, "sf_golden_labels")
            if golden_col is not None:
                gdocs = await golden_col.find({"stage_key": stage_key, "split": "calibration"}).to_list(10000)
                for g in gdocs:
                    if field_name in g or "raw_conf" in g:
                        raw_scores.append(float(g.get(field_name, g.get("raw_conf", 0.5))))
                        raw_labels.append(int(g.get("label", 1 if g.get("correct", True) else 0)))

        n = len(raw_scores)
        if n < 20 or len(raw_labels) != n:
            raise ValueError(f"Insufficient labeled samples for {stage_key} calibration fit (need >=20, got {n})")

        # Deterministic 70/30 train/held-out split (strided 3rd element -> heldout)
        train_idx = [i for i in range(n) if i % 10 not in {2, 5, 8}]
        val_idx = [i for i in range(n) if i % 10 in {2, 5, 8}]
        if not val_idx:
            split = max(1, int(0.7 * n))
            train_idx = list(range(split))
            val_idx = list(range(split, n))

        probs_tr = np.clip(np.array([raw_scores[i] for i in train_idx], dtype=np.float64), 1e-6, 1.0 - 1e-6)
        y_tr = np.array([raw_labels[i] for i in train_idx], dtype=np.int64)
        probs_va = np.clip(np.array([raw_scores[i] for i in val_idx], dtype=np.float64), 1e-6, 1.0 - 1e-6)
        y_va = np.array([raw_labels[i] for i in val_idx], dtype=np.int64)

        logits_tr = np.log(probs_tr / (1.0 - probs_tr))
        logits_va = np.log(probs_va / (1.0 - probs_va))

        if method == "temperature":
            scaler = TemperatureScaler().fit(logits_tr, y_tr)
            cal_va = scaler.transform(logits_va)
            params: dict[str, Any] = {"temperature": round(float(scaler.temperature), 6)}
        elif method == "platt":
            scaler_p = PlattScaler().fit(logits_tr, y_tr)
            cal_va = scaler_p.transform(logits_va)
            params = scaler_p.to_params()
        else:
            scaler_i = IsotonicScaler().fit(probs_tr, y_tr)
            cal_va = scaler_i.transform(probs_va)
            params = scaler_i.to_params()

        rel_before = build_reliability_diagram(probs_va, y_va)
        rel_after = build_reliability_diagram(cal_va, y_va)
        ece_before = round(float(rel_before["ece"]), 6)
        ece_after = round(float(rel_after["ece"]), 6)
        brier_before = round(float(compute_brier(probs_va, y_va)), 6)
        brier_after = round(float(compute_brier(cal_va, y_va)), 6)
        nll_before = round(float(compute_nll(probs_va, y_va)), 6)
        nll_after = round(float(compute_nll(cal_va, y_va)), 6)

        manifest_hash = hashlib.sha256(
            "|".join(f"{round(s, 6)}:{y}" for s, y in zip(raw_scores, raw_labels, strict=True)).encode("utf-8")
        ).hexdigest()[:16]

        repo = CalibrationTableRepository(self.db)
        saved = await repo.save_table(
            stage_key=stage_key,
            field_name=field_name,
            method=method,
            params=params,
            n_samples=n,
            metrics_before={"ece": ece_before, "brier": brier_before, "nll": nll_before},
            metrics_after={"ece": ece_after, "brier": brier_after, "nll": nll_after},
            sample_manifest_hash=manifest_hash,
        )
        _ = math.isfinite(ece_after)
        return {
            "table_id": saved["table_id"],
            "stage_key": stage_key,
            "field_name": field_name,
            "version": int(saved["version"]),
            "method": method,
            "params": params,
            "n_samples": n,
            "n_train": len(train_idx),
            "n_heldout": len(val_idx),
            "ece_before": ece_before,
            "heldout_ece": ece_after,
            "brier_after": brier_after,
            "needs_refit": False,
            "active": True,
        }

    async def fit_calibration_from_gold_labels(
        self,
        *,
        stage_key: str,
        label_type: str = "gold_panels",
        field_name: str = "raw_conf",
        method: Literal["temperature", "platt", "isotonic"] = "temperature",
        dry_run: bool = False,
    ) -> dict[str, Any]:
        """Fit calibration from real `sf_labels` (`calibration` split), evaluated on `evaluation` split (`NX-04`/`NX-10`)."""
        labels_col = get_collection(self.db, "sf_labels")
        features_col = get_collection(self.db, "sf_features")
        if labels_col is None or features_col is None:
            raise ValueError("Database collections sf_labels / sf_features unavailable")

        cal_docs = await labels_col.find({"label_type": label_type, "split": "calibration"}).to_list(20000)
        eval_docs = await labels_col.find({"label_type": label_type, "split": "evaluation"}).to_list(20000)

        # Dedicated multiclass temperature+prior calibration for `gold_emotion` (`NX-04`)
        if label_type == "gold_emotion":
            emotion_classes = (
                "neutral",
                "happy",
                "sad",
                "angry",
                "surprised",
                "scared",
                "disgusted",
                "embarrassed",
            )
            cls_to_idx = {c: i for i, c in enumerate(emotion_classes)}

            async def _pair_emotion_logits(docs: list[dict[str, Any]]) -> tuple[list[list[float]], list[int]]:
                zs: list[list[float]] = []
                ys: list[int] = []
                for d in docs:
                    uid = str(d.get("page_uid") or "")
                    eid = str(d.get("item_key") or (d.get("payload") or {}).get("entity_id") or "")
                    g_emo = str((d.get("payload") or {}).get("gold_emotion") or "").strip().lower()
                    if not uid or not eid or g_emo not in cls_to_idx:
                        continue
                    feat_docs = (
                        await features_col.find({"page_uid": uid, "stage_key": stage_key, "publish_state": "published"})
                        .limit(1)
                        .to_list(1)
                    )
                    if not feat_docs:
                        continue
                    chars = ((feat_docs[0].get("payload") or {}).get("characters")) or []
                    ch = next((c for c in chars if isinstance(c, dict) and str(c.get("entity_id") or "") == eid), None)
                    probs_map = ((ch or {}).get("emotion") or {}).get("probs") or {}
                    if not isinstance(probs_map, dict) or not probs_map:
                        continue
                    probs_vec = [max(1e-6, float(probs_map.get(c, 1e-6))) for c in emotion_classes]
                    zs.append([math.log(pv) for pv in probs_vec])
                    ys.append(cls_to_idx[g_emo])
                return zs, ys

            cal_z, cal_y = await _pair_emotion_logits(cal_docs)
            eval_z, eval_y = await _pair_emotion_logits(eval_docs)
            if len(cal_z) < 20:
                raise ValueError(
                    f"Insufficient gold_emotion calibration labels for {stage_key} (need >=20, got {len(cal_z)})"
                )
            if len(eval_z) >= 10:
                tr_z, tr_y = cal_z, cal_y
                va_z, va_y = eval_z, eval_y
                eval_source = "evaluation"
            else:
                tr_z = [cal_z[i] for i in range(len(cal_z)) if i % 10 not in {2, 5, 8}]
                tr_y = [cal_y[i] for i in range(len(cal_y)) if i % 10 not in {2, 5, 8}]
                va_z = [cal_z[i] for i in range(len(cal_z)) if i % 10 in {2, 5, 8}]
                va_y = [cal_y[i] for i in range(len(cal_y)) if i % 10 in {2, 5, 8}]
                eval_source = "calibration_holdout"

            z_tr = np.asarray(tr_z, dtype=np.float64)
            y_tr = np.asarray(tr_y, dtype=np.int64)
            z_va = np.asarray(va_z, dtype=np.float64)
            y_va = np.asarray(va_y, dtype=np.int64)
            p_va_before = np.exp(z_va - np.max(z_va, axis=1, keepdims=True))
            p_va_before /= np.sum(p_va_before, axis=1, keepdims=True)
            scaler_mc = MulticlassTemperaturePriorScaler().fit(z_tr, y_tr)
            p_va_after = scaler_mc.transform(z_va)

            ece_before = round(float(build_reliability_diagram(p_va_before, y_va)["ece"]), 6)
            ece_after = round(float(build_reliability_diagram(p_va_after, y_va)["ece"]), 6)
            brier_before = round(float(compute_brier(p_va_before, y_va)), 6)
            brier_after = round(float(compute_brier(p_va_after, y_va)), 6)
            nll_before = round(float(compute_nll(p_va_before, y_va)), 6)
            nll_after = round(float(compute_nll(p_va_after, y_va)), 6)
            acc_before = round(float(np.mean(np.argmax(p_va_before, axis=1) == y_va)), 6)
            acc_after = round(float(np.mean(np.argmax(p_va_after, axis=1) == y_va)), 6)
            counts_va = np.bincount(y_va, minlength=len(emotion_classes))
            maj_baseline = round(float(np.max(counts_va) / max(1, len(y_va))), 6)
            promoted_tier, conf_status = should_promote_calibration_tier(ece_after, len(va_y))
            params_mc = {
                **scaler_mc.to_params(),
                "classes": list(emotion_classes),
                "promoted_tier": promoted_tier,
                "conf_status": conf_status,
            }
            out_mc: dict[str, Any] = {
                "stage_key": stage_key,
                "label_type": label_type,
                "field_name": "emotion.probs",
                "method": "temperature_prior",
                "params": params_mc,
                "n_samples": len(tr_y),
                "n_heldout": len(va_y),
                "eval_split_source": eval_source,
                "ece_before": ece_before,
                "ece_after": ece_after,
                "brier_before": brier_before,
                "brier_after": brier_after,
                "accuracy_before": acc_before,
                "accuracy_after": acc_after,
                "majority_class_baseline": maj_baseline,
                "promoted_tier": promoted_tier,
                "conf_status": conf_status,
                "dry_run": dry_run,
            }
            if not dry_run:
                repo = CalibrationTableRepository(self.db)
                saved = await repo.save_table(
                    stage_key=stage_key,
                    field_name="emotion.probs",
                    method="temperature",
                    params=params_mc,
                    n_samples=len(tr_y),
                    metrics_before={"ece": ece_before, "brier": brier_before, "nll": nll_before, "acc": acc_before},
                    metrics_after={"ece": ece_after, "brier": brier_after, "nll": nll_after, "acc": acc_after},
                )
                out_mc["table_id"] = saved["table_id"]
                out_mc["version"] = int(saved["version"])
            return out_mc

        async def _pair_scores_labels(docs: list[dict[str, Any]]) -> tuple[list[float], list[int]]:
            scores: list[float] = []
            ys: list[int] = []
            for d in docs:
                uid = str(d.get("page_uid") or "")
                if not uid:
                    continue
                feat_docs = (
                    await features_col.find({"page_uid": uid, "stage_key": stage_key, "publish_state": "published"})
                    .limit(1)
                    .to_list(1)
                )
                if not feat_docs:
                    continue
                feat = feat_docs[0]
                payload = d.get("payload") or {}
                if label_type == "gold_speaker":
                    tid = str(d.get("item_key") or payload.get("text_id") or "")
                    g_spk = str(payload.get("gold_speaker") or "").strip()
                    if not tid or not g_spk or g_spk.upper() == "UNKNOWN":
                        continue
                    edges = (((feat.get("payload") or {}).get("graph_edges") or {}).get("text_to_speaker")) or []
                    edge = next((e for e in edges if isinstance(e, dict) and str(e.get("text_id") or "") == tid), None)
                    if not edge:
                        continue
                    cands = edge.get("speaker_candidates") or []
                    top_score = float((cands[0] or {}).get("score", 0.5)) if cands else 0.5
                    pred_top1 = str(edge.get("speaker_id") or ((cands[0] or {}).get("target") if cands else ""))
                    ys.append(1 if pred_top1 == g_spk else 0)
                    scores.append(max(1e-6, min(1.0 - 1e-6, top_score)))
                elif label_type == "gold_panels":
                    raw_conf = float(((feat.get("quality") or {}).get(field_name)) or 0.5)
                    g_val = str(payload.get("gold_panels") or "").strip()
                    if not g_val.isdigit():
                        continue
                    pred_n = len(((feat.get("payload") or {}).get("panels")) or [])
                    ys.append(1 if pred_n == int(g_val) else 0)
                    scores.append(raw_conf)
                else:
                    raw_conf = float(((feat.get("quality") or {}).get(field_name)) or 0.5)
                    ys.append(int(payload.get("correct", 1)))
                    scores.append(raw_conf)
            return scores, ys

        cal_scores, cal_y = await _pair_scores_labels(cal_docs)
        eval_scores, eval_y = await _pair_scores_labels(eval_docs)
        if len(cal_scores) < 20:
            raise ValueError(
                f"Insufficient gold calibration labels for {stage_key}/{label_type} (need >=20, got {len(cal_scores)})"
            )

        if len(eval_scores) >= 10:
            tr_s, tr_y = cal_scores, cal_y
            va_s, va_y = eval_scores, eval_y
            eval_source = "evaluation"
        else:
            tr_s = [cal_scores[i] for i in range(len(cal_scores)) if i % 10 not in {2, 5, 8}]
            tr_y = [cal_y[i] for i in range(len(cal_y)) if i % 10 not in {2, 5, 8}]
            va_s = [cal_scores[i] for i in range(len(cal_scores)) if i % 10 in {2, 5, 8}]
            va_y = [cal_y[i] for i in range(len(cal_y)) if i % 10 in {2, 5, 8}]
            eval_source = "calibration_holdout"

        p_tr = np.clip(np.array(tr_s, dtype=np.float64), 1e-6, 1.0 - 1e-6)
        y_tr = np.array(tr_y, dtype=np.int64)
        p_va = np.clip(np.array(va_s, dtype=np.float64), 1e-6, 1.0 - 1e-6)
        y_va = np.array(va_y, dtype=np.int64)
        z_tr = np.log(p_tr / (1.0 - p_tr))
        z_va = np.log(p_va / (1.0 - p_va))

        if method == "temperature":
            scaler = TemperatureScaler().fit(z_tr, y_tr)
            cal_va = scaler.transform(z_va)
            params: dict[str, Any] = scaler.to_params()
        elif method == "platt":
            scaler_p = PlattScaler().fit(z_tr, y_tr)
            cal_va = scaler_p.transform(z_va)
            params = scaler_p.to_params()
        else:
            scaler_i = IsotonicScaler().fit(p_tr, y_tr)
            cal_va = scaler_i.transform(p_va)
            params = scaler_i.to_params()

        ece_before = round(float(build_reliability_diagram(p_va, y_va)["ece"]), 6)
        ece_after = round(float(build_reliability_diagram(cal_va, y_va)["ece"]), 6)
        brier_before = round(float(compute_brier(p_va, y_va)), 6)
        brier_after = round(float(compute_brier(cal_va, y_va)), 6)
        nll_before = round(float(compute_nll(p_va, y_va)), 6)
        nll_after = round(float(compute_nll(cal_va, y_va)), 6)
        promoted_tier, conf_status = should_promote_calibration_tier(ece_after, len(va_y))

        result: dict[str, Any] = {
            "stage_key": stage_key,
            "label_type": label_type,
            "field_name": field_name,
            "method": method,
            "params": params,
            "n_samples": len(tr_y),
            "n_heldout": len(va_y),
            "eval_split_source": eval_source,
            "ece_before": ece_before,
            "ece_after": ece_after,
            "brier_before": brier_before,
            "brier_after": brier_after,
            "promoted_tier": promoted_tier,
            "conf_status": conf_status,
            "dry_run": dry_run,
        }
        if not dry_run:
            repo = CalibrationTableRepository(self.db)
            saved = await repo.save_table(
                stage_key=stage_key,
                field_name=field_name,
                method=method,
                params={**params, "promoted_tier": promoted_tier, "conf_status": conf_status},
                n_samples=len(tr_y),
                metrics_before={"ece": ece_before, "brier": brier_before, "nll": nll_before},
                metrics_after={"ece": ece_after, "brier": brier_after, "nll": nll_after},
            )
            result["table_id"] = saved["table_id"]
            result["version"] = int(saved["version"])
        return result
