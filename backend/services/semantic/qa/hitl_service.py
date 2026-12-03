"""HITL Quality Review queue service (`07D`, `SF-403`)."""

from __future__ import annotations

from datetime import datetime, timezone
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


def _serialize_hitl(doc: dict[str, Any]) -> dict[str, Any]:
    out = dict(doc)
    out["item_id"] = str(out.pop("_id", out.get("item_id", "")))
    for dt_key in ("created_at", "updated_at", "resolved_at"):
        val = out.get(dt_key)
        if isinstance(val, datetime):
            out[dt_key] = val.isoformat()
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
        if col is None:
            return {
                "items": [],
                "total": 0,
                "open_count": 0,
                "max_open": self.sem.hitl_max_open,
                "queue_overflow": False,
            }

        filt: dict[str, Any] = {}
        if status:
            filt["status"] = status
        if reason:
            filt["reason"] = reason
        if manga_id:
            filt["manga_id"] = manga_id

        open_count = await col.count_documents({"status": "open"})
        total = await col.count_documents(filt)
        docs = await col.find(filt).sort("created_at", 1).to_list(max(limit + skip, 200))
        docs.sort(key=lambda d: (int(d.get("priority", 99)), str(d.get("created_at") or "")))
        docs = docs[skip : skip + limit]
        return {
            "items": [_serialize_hitl(d) for d in docs],
            "total": int(total),
            "open_count": int(open_count),
            "max_open": int(self.sem.hitl_max_open),
            "queue_overflow": open_count > self.sem.hitl_max_open,
        }

    async def get_item(self, item_id: str) -> dict[str, Any]:
        col = get_collection(self.db, "sf_hitl_items")
        if col is None or not ObjectId.is_valid(item_id):
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")
        doc = await col.find_one({"_id": ObjectId(item_id)})
        if doc is None:
            raise HitlNotFoundError(f"HITL item '{item_id}' not found")
        return _serialize_hitl(doc)

    async def resolve_item(
        self,
        item_id: str,
        *,
        decision: Literal["accept", "edit", "reject"],
        edited_claims: list[dict[str, Any]] | None = None,
        edited_speaker_links: list[dict[str, Any]] | None = None,
        note: str = "",
        actor: str = "reviewer",
    ) -> dict[str, Any]:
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
        vlm_fid = item.get("vlm_feature_id")

        if vlm_fid and ObjectId.is_valid(str(vlm_fid)) and features is not None:
            foid = ObjectId(str(vlm_fid))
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
                    "updated_at": now,
                }
            },
        )
        if getattr(res, "modified_count", 1) == 0:
            raise HitlConflictError(f"Concurrent update on HITL item '{item_id}'")

        if labels is not None:
            await labels.insert_one(
                {
                    "label_id": f"lbl-hitl-{uuid4().hex[:12]}",
                    "page_uid": item.get("page_uid", ""),
                    "manga_id": item.get("manga_id", ""),
                    "label_type": "vlm_hitl_resolution",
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
