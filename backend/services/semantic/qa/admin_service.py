"""Semantic Admin maintenance operations: GC, Reconcile, and Surgical Backfill (`SF-403`)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.vector_store import VectorStore


class AdminService:
    """Safe administrative GC, head-pointer reconciliation, and single-stage backfill."""

    def __init__(self, *, db: Any, vector_store: VectorStore | None = None) -> None:
        self.db = db
        self.vector_store = vector_store

    async def gc_orphaned(self, *, dry_run: bool = True) -> dict[str, Any]:
        """Collect orphaned `sf_features`, dangling `sf_artifacts`, and `gc=True` vectors."""
        features = get_collection(self.db, "sf_features")
        artifacts = get_collection(self.db, "sf_artifacts")

        orphan_features = await features.count_documents({"orphaned_at": {"$ne": None}}) if features is not None else 0
        orphan_artifacts = await artifacts.count_documents({"refs": {"$size": 0}}) if artifacts is not None else 0
        deleted_features = 0
        deleted_artifacts = 0
        if not dry_run:
            if features is not None and orphan_features:
                res_f = await features.delete_many({"orphaned_at": {"$ne": None}})
                deleted_features = int(getattr(res_f, "deleted_count", orphan_features))
            if artifacts is not None and orphan_artifacts:
                res_a = await artifacts.delete_many({"refs": {"$size": 0}})
                deleted_artifacts = int(getattr(res_a, "deleted_count", orphan_artifacts))

        return {
            "dry_run": dry_run,
            "orphan_features_found": int(orphan_features),
            "orphan_artifacts_found": int(orphan_artifacts),
            "deleted_features": deleted_features,
            "deleted_artifacts": deleted_artifacts,
        }

    async def reconcile(self, *, dry_run: bool = True) -> dict[str, Any]:
        """Detect & optionally clean dangling `sf_feature_heads` referencing missing/unpublished docs."""
        heads = get_collection(self.db, "sf_feature_heads")
        features = get_collection(self.db, "sf_features")
        if heads is None or features is None:
            return {"dry_run": dry_run, "dangling_heads": 0, "removed_heads": 0}

        all_heads = await heads.find({}).to_list(20000)
        dangling_ids: list[Any] = []
        for h in all_heads:
            fid = h.get("feature_id")
            fdoc = await features.find_one({"_id": fid}) if fid is not None else None
            if fdoc is None or fdoc.get("publish_state") != "published":
                dangling_ids.append(h["_id"])

        removed = 0
        if not dry_run and dangling_ids:
            res = await heads.delete_many({"_id": {"$in": dangling_ids}})
            removed = int(getattr(res, "deleted_count", len(dangling_ids)))

        return {
            "dry_run": dry_run,
            "checked_heads": len(all_heads),
            "dangling_heads": len(dangling_ids),
            "removed_heads": removed,
        }

    async def backfill_stage(
        self,
        *,
        stage_key: str,
        manga_id: str | None = None,
        dry_run: bool = True,
    ) -> dict[str, Any]:
        """Identify pages eligible for surgical single-stage backfill (without touching unrelated stages)."""
        curation = get_collection(self.db, "sf_page_curation")
        heads = get_collection(self.db, "sf_feature_heads")
        if curation is None:
            return {"dry_run": dry_run, "stage_key": stage_key, "candidate_pages": 0, "missing_pages": []}

        filt: dict[str, Any] = {"effective_eligible": True}
        if manga_id:
            filt["manga_id"] = manga_id
        eligible_docs = await curation.find(filt).to_list(10000)
        eligible_uids = [str(d["page_uid"]) for d in eligible_docs if d.get("page_uid")]

        existing_uids: set[str] = set()
        if heads is not None and eligible_uids:
            head_docs = await heads.find(
                {"subject_type": "page", "subject_id": {"$in": eligible_uids}, "stage_key": stage_key}
            ).to_list(10000)
            existing_uids = {str(h["subject_id"]) for h in head_docs}

        missing = [u for u in eligible_uids if u not in existing_uids]
        return {
            "dry_run": dry_run,
            "stage_key": stage_key,
            "manga_id": manga_id,
            "eligible_pages": len(eligible_uids),
            "existing_heads": len(existing_uids),
            "candidate_pages": len(missing),
            "missing_page_uids": missing[:200],
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }
