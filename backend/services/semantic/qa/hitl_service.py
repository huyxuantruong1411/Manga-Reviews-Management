"""HITL Quality Review queue service (`07D`, `SF-403`)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import uuid4

from bson import ObjectId

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.feature_store import FeatureStore


class HitlNotFoundError(LookupError):
    """Raised when an HITL item ID is not found."""


class HitlConflictError(ValueError):
    """Raised on invalid/duplicate state transitions for an HITL item."""


def _as_utc(val: Any) -> datetime | None:
    if isinstance(val, datetime):
        return val if val.tzinfo is not None else val.replace(tzinfo=timezone.utc)
    if isinstance(val, str):
        try:
            dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def _serialize_hitl(doc: dict[str, Any], *, feature_doc: dict[str, Any] | None = None) -> dict[str, Any]:
    out = dict(doc)
    out["item_id"] = str(out.pop("_id", out.get("item_id", "")))
    out.pop("pre_resolution_snapshot", None)
    for dt_key in ("created_at", "updated_at", "resolved_at"):
        val = out.get(dt_key)
        if isinstance(val, datetime):
            out[dt_key] = val.isoformat()
    if isinstance(out.get("last_undo"), dict):
        lu = dict(out["last_undo"])
        if isinstance(lu.get("at"), datetime):
            lu["at"] = lu["at"].isoformat()
        out["last_undo"] = lu
    if feature_doc is not None and not isinstance(out.get("quality"), dict):
        q = feature_doc.get("quality") or {}
        out["quality"] = {
            "raw_conf": q.get("raw_conf"),
            "calibrated_conf": q.get("calibrated_conf"),
            "u_aleatoric": q.get("u_aleatoric"),
            "u_epistemic": q.get("u_epistemic"),
            "qa_gate_tier": q.get("qa_gate_tier") or out.get("qa_gate_tier"),
            "flags": list(q.get("flags") or []),
        }
    return out


class HitlService:
    """Manages held/contradicted VLM items in `sf_hitl_items` with optimistic transitions."""

    def __init__(
        self,
        *,
        db: Any,
        feature_store: FeatureStore,
        sem_settings: SemanticSettings | None = None,
    ) -> None:
        self.db = db
        self.feature_store = feature_store
        self.sem = sem_settings or get_semantic_settings()

    async def list_items(
        self,
        *,
        status: str | None = "open",
        reason: str | None = None,
        manga_id: str | None = None,
        skip: int = 0,
        limit: int = 50,
    ) -> dict[str, Any]:
        col = get_collection(self.db, "sf_hitl_items")
        features = get_collection(self.db, "sf_features")
        overflow_count = (
            await features.count_documents({"publish_state": "held", "queue_overflow": True})
            if features is not None
            else 0
        )
        if col is None:
            return {
                "items": [],
                "total": 0,
                "open_count": 0,
                "max_open": self.sem.hitl_max_open,
                "queue_overflow": overflow_count > 0,
                "queue_overflow_count": int(overflow_count),
                "stale_held_count": 0,
                "stale_threshold_days": 30,
                "reasons_available": [],
            }

        base_filt: dict[str, Any] = {}
        if status:
            base_filt["status"] = status
        if manga_id:
            base_filt["manga_id"] = manga_id

        reason_counts: dict[str, int] = {}
        for rdoc in await col.find(base_filt, {"reason": 1, "reasons": 1}).to_list(1000):
            r_list = rdoc.get("reasons") or ([rdoc.get("reason")] if rdoc.get("reason") else [])
            for rk in r_list:
                r_str = str(rk or "").strip()
                if r_str:
                    reason_counts[r_str] = reason_counts.get(r_str, 0) + 1
        reasons_available = [
            {"reason": rk, "count": cnt} for rk, cnt in sorted(reason_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

        filt: dict[str, Any] = dict(base_filt)
        if reason:
            filt["$or"] = [{"reason": reason}, {"reasons": reason}]

        open_count = await col.count_documents({"status": "open"})
        total = await col.count_documents(filt)
        docs = await col.find(filt).sort("created_at", 1).to_list(max(limit + skip, 200))
        docs.sort(key=lambda d: (int(d.get("priority", 99)), str(d.get("created_at") or "")))
        docs = docs[skip : skip + limit]

        feature_map: dict[str, dict[str, Any]] = {}
        if features is not None and docs:
            foids = [
                ObjectId(str(d.get("hold_feature_id") or d.get("vlm_feature_id")))
                for d in docs
                if ObjectId.is_valid(str(d.get("hold_feature_id") or d.get("vlm_feature_id") or ""))
            ]
            if foids:
                for fdoc in await features.find({"_id": {"$in": foids}}).to_list(len(foids)):
                    feature_map[str(fdoc["_id"])] = fdoc

        stale_cutoff = datetime.now(timezone.utc) - timedelta(days=30)
        stale_held_count = 0
        for hdoc in await col.find({"status": "open"}, {"created_at": 1}).to_list(2000):
            cdt = _as_utc(hdoc.get("created_at"))
            if cdt is not None and cdt < stale_cutoff:
                stale_held_count += 1
        if features is not None and overflow_count > 0:
            for fdoc in await features.find(
                {"publish_state": "held", "queue_overflow": True}, {"produced_at": 1, "created_at": 1}
            ).to_list(2000):
                fdt = _as_utc(fdoc.get("created_at") or fdoc.get("produced_at"))
                if fdt is not None and fdt < stale_cutoff:
                    stale_held_count += 1

        return {
            "items": [
                _serialize_hitl(
                    d,
                    feature_doc=feature_map.get(str(d.get("hold_feature_id") or d.get("vlm_feature_id") or "")),
                )
                for d in docs
            ],
            "total": int(total),
            "open_count": int(open_count),
            "max_open": int(self.sem.hitl_max_open),
            "queue_overflow": bool(open_count >= self.sem.hitl_max_open or overflow_count > 0),
            "queue_overflow_count": int(overflow_count),
            "stale_held_count": int(stale_held_count),
            "stale_threshold_days": 30,
            "reasons_available": reasons_available,
        }

    async def ensure_held_item(
        self,
        *,
        hold_feature_id: str,
        stage_key: str,
        page_uid: str,
        manga_id: str = "",
        chapter_id: str = "",
        reasons: list[str] | None = None,
        priority: int = 2,
        escalation_tier: str = "T2_HITL",
        claims: list[dict[str, Any]] | None = None,
        speaker_links: list[dict[str, Any]] | None = None,
        contradictions: list[dict[str, Any]] | None = None,
        max_open: int | None = None,
    ) -> dict[str, Any]:
        """Idempotently enqueue every HELD/T2_HITL feature into `sf_hitl_items`, enforcing `hitl_max_open`."""
        col = get_collection(self.db, "sf_hitl_items")
        features = get_collection(self.db, "sf_features")
        fid_str = str(hold_feature_id)
        now = datetime.now(timezone.utc)
        norm_reasons = [str(r) for r in (reasons or []) if r] or ["held_for_review"]
        primary_reason = norm_reasons[0]

        if col is None:
            return {"enqueued": False, "created": False, "queue_overflow": False, "item_id": None}

        existing = await col.find_one(
            {
                "$or": [{"hold_feature_id": fid_str}, {"vlm_feature_id": fid_str}],
                "status": "open",
            }
        )
        if existing is not None:
            merged_reasons = list(dict.fromkeys([*(existing.get("reasons") or []), *norm_reasons]))
            updates: dict[str, Any] = {
                "hold_feature_id": fid_str,
                "reasons": merged_reasons,
                "reason": primary_reason,
                "priority": min(int(existing.get("priority", 99)), int(priority)),
                "qa_gate_tier": escalation_tier,
                "updated_at": now,
            }
            if claims is not None:
                updates["claims"] = list(claims)
            if speaker_links is not None:
                updates["speaker_links"] = list(speaker_links)
            if contradictions is not None:
                updates["contradictions"] = list(contradictions)
            await col.update_one({"_id": existing["_id"]}, {"$set": updates})
            return {
                "enqueued": True,
                "created": False,
                "queue_overflow": False,
                "item_id": str(existing["_id"]),
            }

        cap = int(max_open if max_open is not None else self.sem.hitl_max_open)
        open_count = await col.count_documents({"status": "open"})
        if open_count >= cap:
            if features is not None and ObjectId.is_valid(fid_str):
                await features.update_one(
                    {"_id": ObjectId(fid_str)},
                    {
                        "$set": {"queue_overflow": True},
                        "$addToSet": {"quality.flags": "HITL_QUEUE_OVERFLOW"},
                    },
                )
            return {
                "enqueued": False,
                "created": False,
                "queue_overflow": True,
                "open_count": int(open_count),
                "max_open": cap,
                "item_id": None,
            }

        oid = ObjectId()
        doc: dict[str, Any] = {
            "_id": oid,
            "hold_feature_id": fid_str,
            "vlm_feature_id": fid_str,
            "page_uid": page_uid,
            "manga_id": manga_id,
            "chapter_id": chapter_id,
            "stage_key": stage_key,
            "status": "open",
            "priority": int(priority),
            "reason": primary_reason,
            "reasons": norm_reasons,
            "qa_gate_tier": escalation_tier,
            "contradictions": list(contradictions or []),
            "claims": list(claims or []),
            "speaker_links": list(speaker_links or []),
            "created_at": now,
            "updated_at": now,
        }
        await col.insert_one(doc)
        return {"enqueued": True, "created": True, "queue_overflow": False, "item_id": str(oid)}

    async def resolve_for_promoted_feature(
        self,
        hold_feature_id: str,
        *,
        by: str = "qa.vlm_consistency",
    ) -> int:
        """Close pending HITL review item when a held `vlm.page` feature passes consistency promotion."""
        col = get_collection(self.db, "sf_hitl_items")
        if col is None or not hold_feature_id:
            return 0
        now = datetime.now(timezone.utc)
        res = await col.update_many(
            {
                "$or": [{"hold_feature_id": str(hold_feature_id)}, {"vlm_feature_id": str(hold_feature_id)}],
                "status": "open",
            },
            {
                "$set": {
                    "status": "resolved",
                    "decision": "accept",
                    "resolved_by": by,
                    "resolution_note": "Auto-resolved upon consistency promotion",
                    "resolved_at": now,
                    "updated_at": now,
                }
            },
        )
        return int(getattr(res, "modified_count", 0))

    async def get_item(self, item_id: str) -> dict[str, Any]:
        col = get_collection(self.db, "sf_hitl_items")
        features = get_collection(self.db, "sf_features")
        if col is None or not ObjectId.is_valid(item_id):
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")
        doc = await col.find_one({"_id": ObjectId(item_id)})
        if doc is None:
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")
        fdoc = None
        vfid = str(doc.get("hold_feature_id") or doc.get("vlm_feature_id") or "")
        if features is not None and ObjectId.is_valid(vfid):
            fdoc = await features.find_one({"_id": ObjectId(vfid)})
        return _serialize_hitl(doc, feature_doc=fdoc)

    async def resolve_item(
        self,
        item_id: str,
        *,
        decision: Literal["accept", "edit", "reject"],
        edited_claims: list[dict[str, Any]] | None = None,
        edited_speaker_links: list[dict[str, Any]] | None = None,
        note: str = "",
        actor: str = "reviewer",
        split: Literal["calibration", "evaluation"] = "calibration",
    ) -> dict[str, Any]:
        from backend.services.semantic.evaluation.splits import normalize_label_split

        split_norm = normalize_label_split(split, default="calibration")
        col = get_collection(self.db, "sf_hitl_items")
        features = get_collection(self.db, "sf_features")
        labels = get_collection(self.db, "sf_labels")
        audits = get_collection(self.db, "audit_logs")
        if col is None or not ObjectId.is_valid(item_id):
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")

        oid = ObjectId(item_id)
        item = await col.find_one({"_id": oid})
        if item is None:
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")
        if item.get("status") != "open":
            raise HitlConflictError(f"HITL item '{item_id}' is already {item.get('status')}")

        now = datetime.now(timezone.utc)
        target_status = "rejected" if decision == "reject" else "resolved"
        vlm_fid = item.get("hold_feature_id") or item.get("vlm_feature_id")
        heads = get_collection(self.db, "sf_feature_heads")

        snapshot: dict[str, Any] = {
            "claims": list(item.get("claims") or []),
            "speaker_links": list(item.get("speaker_links") or []),
            "feature_publish_state": "held",
            "feature_quality": {},
            "previous_head_feature_id": None,
        }
        if vlm_fid and ObjectId.is_valid(str(vlm_fid)) and features is not None:
            foid = ObjectId(str(vlm_fid))
            pre_fdoc = await features.find_one({"_id": foid})
            if pre_fdoc is not None:
                snapshot["feature_publish_state"] = str(pre_fdoc.get("publish_state") or "held")
                snapshot["feature_quality"] = dict(pre_fdoc.get("quality") or {})
                snapshot["feature_claims"] = list((pre_fdoc.get("payload") or {}).get("claims") or [])
                snapshot["feature_speaker_links"] = list((pre_fdoc.get("payload") or {}).get("speaker_links") or [])
                if heads is not None:
                    cur_head = await heads.find_one(
                        {
                            "subject_type": str(pre_fdoc.get("unit_type") or "page"),
                            "subject_id": str(pre_fdoc.get("page_uid") or pre_fdoc.get("subject_digest") or ""),
                            "stage_key": str(pre_fdoc.get("stage_key") or item.get("stage_key") or ""),
                        }
                    )
                    if cur_head is not None and cur_head.get("feature_id") is not None:
                        snapshot["previous_head_feature_id"] = str(cur_head["feature_id"])

            if decision == "reject":
                await self.feature_store.update_quality_with_history(
                    foid,
                    updates={"human_verified": True, "hard_contradiction": True, "qa_gate_tier": "T2_HITL"},
                    by=actor,
                    reason=f"hitl_reject:{note or 'rejected'}",
                )
                await features.update_one({"_id": foid}, {"$set": {"publish_state": "rejected"}})
            else:
                set_updates: dict[str, Any] = {}
                if edited_claims is not None:
                    set_updates["payload.claims"] = list(edited_claims)
                if edited_speaker_links is not None:
                    set_updates["payload.speaker_links"] = list(edited_speaker_links)
                if set_updates:
                    await features.update_one({"_id": foid}, {"$set": set_updates})
                await self.feature_store.promote_held_feature(
                    foid,
                    quality_updates={
                        "consistency_checked": True,
                        "human_verified": True,
                        "hard_contradiction": False,
                        "qa_gate_tier": "T2_HITL",
                    },
                    by=actor,
                    reason=f"hitl_{decision}:{note or 'approved'}",
                )

        final_claims = edited_claims if edited_claims is not None else list(item.get("claims") or [])
        final_links = (
            edited_speaker_links if edited_speaker_links is not None else list(item.get("speaker_links") or [])
        )
        label_id = f"lbl-hitl-{uuid4().hex[:12]}"

        res = await col.update_one(
            {"_id": oid, "status": "open"},
            {
                "$set": {
                    "status": target_status,
                    "decision": decision,
                    "claims": final_claims,
                    "speaker_links": final_links,
                    "resolution_note": note,
                    "resolved_by": actor,
                    "resolved_at": now,
                    "resolution_label_id": label_id,
                    "pre_resolution_snapshot": snapshot,
                    "updated_at": now,
                }
            },
        )
        if getattr(res, "modified_count", 1) == 0:
            raise HitlConflictError(f"Concurrent update on HITL item '{item_id}'")

        if labels is not None:
            await labels.insert_one(
                {
                    "label_id": label_id,
                    "page_uid": item.get("page_uid", ""),
                    "manga_id": item.get("manga_id", ""),
                    "label_type": "vlm_hitl_resolution",
                    "split": split_norm,
                    "decision": decision,
                    "claims": final_claims,
                    "speaker_links": final_links,
                    "by": actor,
                    "note": note,
                    "at": now,
                }
            )
        if audits is not None:
            await audits.insert_one(
                {
                    "entity_type": "semantic_hitl",
                    "entity_id": item_id,
                    "action": f"hitl_{decision}",
                    "actor": actor,
                    "note": note or f"HITL {decision}",
                    "details": {"page_uid": item.get("page_uid"), "vlm_feature_id": vlm_fid},
                    "timestamp": now,
                }
            )

        updated = await col.find_one({"_id": oid})
        return _serialize_hitl(updated or {**item, "status": target_status, "decision": decision})

    async def undo_resolution(
        self,
        item_id: str,
        *,
        reason: str = "",
        actor: str = "reviewer",
    ) -> dict[str, Any]:
        """Revert a resolved/rejected HITL decision back to `open` and restore feature/head state (`UP-08`)."""
        col = get_collection(self.db, "sf_hitl_items")
        features = get_collection(self.db, "sf_features")
        heads = get_collection(self.db, "sf_feature_heads")
        labels = get_collection(self.db, "sf_labels")
        audits = get_collection(self.db, "audit_logs")
        if col is None or not ObjectId.is_valid(item_id):
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")

        oid = ObjectId(item_id)
        item = await col.find_one({"_id": oid})
        if item is None:
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")
        if item.get("status") == "open":
            raise HitlConflictError(f"HITL item '{item_id}' is already open")

        now = datetime.now(timezone.utc)
        snap = dict(item.get("pre_resolution_snapshot") or {})
        vlm_fid = item.get("hold_feature_id") or item.get("vlm_feature_id")
        reverted_decision = str(item.get("decision") or item.get("status") or "")

        if vlm_fid and ObjectId.is_valid(str(vlm_fid)) and features is not None:
            foid = ObjectId(str(vlm_fid))
            fdoc = await features.find_one({"_id": foid})
            if fdoc is not None:
                prev_state = str(snap.get("feature_publish_state") or "held")
                set_back: dict[str, Any] = {"publish_state": prev_state}
                if "feature_claims" in snap:
                    set_back["payload.claims"] = list(snap["feature_claims"])
                if "feature_speaker_links" in snap:
                    set_back["payload.speaker_links"] = list(snap["feature_speaker_links"])
                await features.update_one({"_id": foid}, {"$set": set_back})

                pre_q = dict(snap.get("feature_quality") or {})
                q_restore = {
                    "human_verified": bool(pre_q.get("human_verified", False)),
                    "consistency_checked": bool(pre_q.get("consistency_checked", False)),
                    "hard_contradiction": bool(pre_q.get("hard_contradiction", True)),
                    "qa_gate_tier": str(pre_q.get("qa_gate_tier") or "HELD"),
                }
                await self.feature_store.update_quality_with_history(
                    foid,
                    updates=q_restore,
                    by=actor,
                    reason=f"hitl_undo:{reason or 'reverted'}",
                )

                if heads is not None:
                    head_filt = {
                        "subject_type": str(fdoc.get("unit_type") or "page"),
                        "subject_id": str(fdoc.get("page_uid") or fdoc.get("subject_digest") or ""),
                        "stage_key": str(fdoc.get("stage_key") or item.get("stage_key") or ""),
                    }
                    cur_head = await heads.find_one(head_filt)
                    if cur_head is not None and str(cur_head.get("feature_id")) == str(foid):
                        prev_hid = snap.get("previous_head_feature_id")
                        if prev_hid and ObjectId.is_valid(str(prev_hid)):
                            prev_hoid = ObjectId(str(prev_hid))
                            prev_hdoc = await features.find_one({"_id": prev_hoid})
                            await heads.update_one(
                                {"_id": cur_head["_id"]},
                                {
                                    "$set": {
                                        "feature_id": prev_hoid,
                                        "idempotency_key": str((prev_hdoc or {}).get("idempotency_key") or ""),
                                        "updated_at": now,
                                    }
                                },
                            )
                            await features.update_one({"_id": prev_hoid}, {"$set": {"publish_state": "published"}})
                        else:
                            await heads.delete_one({"_id": cur_head["_id"]})

        restored_claims = list(snap.get("claims") or item.get("claims") or [])
        restored_links = list(snap.get("speaker_links") or item.get("speaker_links") or [])
        last_undo = {
            "by": actor,
            "reason": reason,
            "at": now,
            "reverted_decision": reverted_decision,
        }
        res = await col.update_one(
            {"_id": oid, "status": {"$in": ["resolved", "rejected"]}},
            {
                "$set": {
                    "status": "open",
                    "claims": restored_claims,
                    "speaker_links": restored_links,
                    "last_undo": last_undo,
                    "updated_at": now,
                },
                "$inc": {"undo_count": 1},
                "$unset": {"decision": "", "resolved_at": "", "resolved_by": "", "resolution_note": ""},
            },
        )
        if getattr(res, "modified_count", 1) == 0:
            raise HitlConflictError(f"Concurrent undo on HITL item '{item_id}'")

        res_label_id = item.get("resolution_label_id")
        if labels is not None and res_label_id:
            await labels.update_one(
                {"label_id": res_label_id},
                {
                    "$set": {
                        "reverted": True,
                        "reverted_at": now,
                        "reverted_by": actor,
                        "revert_reason": reason,
                    }
                },
            )
        if audits is not None:
            await audits.insert_one(
                {
                    "entity_type": "semantic_hitl",
                    "entity_id": item_id,
                    "action": "hitl_undo",
                    "actor": actor,
                    "note": reason or f"Undo HITL {reverted_decision}",
                    "details": {
                        "page_uid": item.get("page_uid"),
                        "vlm_feature_id": vlm_fid,
                        "reverted_decision": reverted_decision,
                    },
                    "timestamp": now,
                }
            )

        updated = await col.find_one({"_id": oid})
        fdoc = (
            await features.find_one({"_id": ObjectId(str(vlm_fid))})
            if (features is not None and vlm_fid and ObjectId.is_valid(str(vlm_fid)))
            else None
        )
        return _serialize_hitl(updated or {**item, "status": "open"}, feature_doc=fdoc)

    async def drain_overflow_items(self, *, limit: int | None = None) -> dict[str, Any]:
        """Promote oldest `queue_overflow=True` held features into `sf_hitl_items` up to `hitl_max_open` (`P-03`)."""
        col = get_collection(self.db, "sf_hitl_items")
        features = get_collection(self.db, "sf_features")
        if col is None or features is None:
            return {"drained_count": 0, "open_count": 0, "queue_overflow_count": 0}

        open_count = int(await col.count_documents({"status": "open"}))
        slots = max(0, int(self.sem.hitl_max_open) - open_count)
        if limit is not None:
            slots = min(slots, max(0, int(limit)))

        drained = 0
        if slots > 0:
            overflow_docs = await features.find({"publish_state": "held", "queue_overflow": True}).to_list(500)
            overflow_docs.sort(
                key=lambda d: (
                    _as_utc(d.get("produced_at") or d.get("created_at")) or datetime.max.replace(tzinfo=timezone.utc)
                )
            )
            for fdoc in overflow_docs[:slots]:
                q = fdoc.get("quality") or {}
                payload = fdoc.get("payload") or {}
                res = await self.ensure_held_item(
                    hold_feature_id=str(fdoc["_id"]),
                    stage_key=str(fdoc.get("stage_key") or "vlm.page"),
                    page_uid=str(fdoc.get("page_uid") or fdoc.get("subject_id") or ""),
                    manga_id=str(fdoc.get("manga_id") or ""),
                    chapter_id=str(fdoc.get("chapter_id") or ""),
                    reasons=list(q.get("flags") or ["held_for_review"]),
                    escalation_tier=str(q.get("qa_gate_tier") or "T2_HITL"),
                    claims=list(payload.get("claims") or []),
                    speaker_links=list(payload.get("speaker_links") or []),
                    contradictions=list(q.get("contradictions") or []),
                )
                if res.get("enqueued"):
                    await features.update_one(
                        {"_id": fdoc["_id"]},
                        {
                            "$set": {"queue_overflow": False},
                            "$pull": {"quality.flags": "HITL_QUEUE_OVERFLOW"},
                        },
                    )
                    drained += 1
                elif res.get("queue_overflow"):
                    break

        new_open = int(await col.count_documents({"status": "open"}))
        new_overflow = int(await features.count_documents({"publish_state": "held", "queue_overflow": True}))
        return {
            "drained_count": drained,
            "open_count": new_open,
            "queue_overflow_count": new_overflow,
        }

    async def bulk_resolve(
        self,
        *,
        reason: str,
        decision: Literal["accept", "reject"],
        note: str = "",
        actor: str = "reviewer",
        limit: int = 100,
    ) -> dict[str, Any]:
        """Resolve multiple open HITL items matching a reason and drain overflow items into freed slots (`P-03`)."""
        col = get_collection(self.db, "sf_hitl_items")
        reason_clean = str(reason or "").strip()
        if col is None or not reason_clean:
            return {
                "resolved_count": 0,
                "failed_ids": [],
                "drained_overflow_count": 0,
                "open_count": 0,
                "queue_overflow_count": 0,
            }

        cap = max(1, min(500, int(limit)))
        filt = {"status": "open", "$or": [{"reason": reason_clean}, {"reasons": reason_clean}]}
        docs = await col.find(filt).sort("created_at", 1).to_list(cap)

        resolved_count = 0
        failed_ids: list[str] = []
        note_text = note.strip() or f"Bulk {decision} ({reason_clean})"
        for d in docs[:cap]:
            iid = str(d["_id"])
            try:
                await self.resolve_item(
                    iid,
                    decision=decision,
                    note=note_text,
                    actor=actor,
                )
                resolved_count += 1
            except (HitlNotFoundError, HitlConflictError):
                failed_ids.append(iid)

        drain = await self.drain_overflow_items()
        return {
            "resolved_count": resolved_count,
            "failed_ids": failed_ids,
            "drained_overflow_count": drain["drained_count"],
            "open_count": drain["open_count"],
            "queue_overflow_count": drain["queue_overflow_count"],
        }
