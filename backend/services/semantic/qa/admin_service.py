"""Semantic Admin maintenance operations: GC, Reconcile, and Surgical Backfill (`SF-403`)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backend.services.semantic.config import REPO_ROOT
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.vector_store import VectorStore


class AdminService:
    """Safe administrative GC, head-pointer reconciliation, and single-stage backfill."""

    def __init__(
        self,
        *,
        db: Any,
        vector_store: VectorStore | None = None,
        minio_svc: Any | None = None,
    ) -> None:
        self.db = db
        self.vector_store = vector_store
        self.minio_svc = minio_svc

    async def gc_orphaned(self, *, dry_run: bool = True) -> dict[str, Any]:
        """Collect orphaned `sf_features`, dangling `sf_artifacts`, expired `sf_exports`, and record last run (`P-02`/`P-06`)."""
        from backend.services.semantic.export.record_assembler import PageRecordAndExportService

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

        exporter = PageRecordAndExportService(db=self.db, minio_svc=self.minio_svc)
        expired_exports = await exporter.gc_expired_exports(dry_run=dry_run)

        result: dict[str, Any] = {
            "dry_run": dry_run,
            "orphan_features_found": int(orphan_features),
            "orphan_artifacts_found": int(orphan_artifacts),
            "deleted_features": deleted_features,
            "deleted_artifacts": deleted_artifacts,
            "expired_exports": expired_exports,
        }
        if not dry_run:
            settings_col = get_collection(self.db, "settings")
            if settings_col is not None:
                now = datetime.now(timezone.utc)
                await settings_col.update_one(
                    {"_id": "semantic_gc_last_run"},
                    {"$set": {"last_run_at": now, "summary": result}},
                    upsert=True,
                )
        return result

    async def reconcile(self, *, dry_run: bool = True, include_vectors: bool = True) -> dict[str, Any]:
        """Detect & optionally clean dangling `sf_feature_heads` and orphaned vector rows."""
        heads = get_collection(self.db, "sf_feature_heads")
        features = get_collection(self.db, "sf_features")
        checked_heads = 0
        dangling_ids: list[Any] = []
        if heads is not None and features is not None:
            all_heads = await heads.find({}).to_list(20000)
            checked_heads = len(all_heads)
            for h in all_heads:
                fid = h.get("feature_id")
                fdoc = await features.find_one({"_id": fid}) if fid is not None else None
                if fdoc is None or fdoc.get("publish_state") != "published":
                    dangling_ids.append(h["_id"])

        removed = 0
        if not dry_run and dangling_ids and heads is not None:
            res = await heads.delete_many({"_id": {"$in": dangling_ids}})
            removed = int(getattr(res, "deleted_count", len(dangling_ids)))

        vectors_report: dict[str, Any] | None = None
        if include_vectors and self.vector_store is not None:
            from scripts.semantic.reconcile_vectors import reconcile as reconcile_vec_store

            vectors_report = await reconcile_vec_store(self.db, self.vector_store, dry_run=dry_run)

        return {
            "dry_run": dry_run,
            "checked_heads": checked_heads,
            "dangling_heads": len(dangling_ids),
            "removed_heads": removed,
            "vectors": vectors_report,
        }

    def _validate_external_dir(self, directory: str) -> Path:
        raw = str(directory or "").strip()
        if not raw:
            raise ValueError("Target backup directory cannot be empty.")
        resolved = Path(raw).expanduser().resolve()
        if resolved == REPO_ROOT or REPO_ROOT in resolved.parents:
            raise ValueError("Backups must be stored outside the repository root.")
        return resolved

    async def backup_metadata(self, *, directory: str, writers_paused: bool = False) -> dict[str, Any]:
        """Create BSON backup + SHA-256 manifest in a directory outside REPO_ROOT."""
        from pymongo import MongoClient

        from backend.config import settings
        from scripts.backup_metadata import backup as run_bson_backup

        target = self._validate_external_dir(directory)

        def _backup_sync() -> dict[str, Any]:
            client: MongoClient[Any] = MongoClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
            try:
                return run_bson_backup(client[settings.database_name], target, writers_paused=writers_paused)
            finally:
                client.close()

        return await asyncio.to_thread(_backup_sync)

    async def verify_backup(self, *, directory: str) -> dict[str, Any]:
        """Verify SHA-256 backup integrity and isolated restore drill."""
        from pymongo import MongoClient

        from backend.config import settings
        from scripts.backup_metadata import restore_drill

        target = self._validate_external_dir(directory)

        def _verify_sync() -> dict[str, Any]:
            client: MongoClient[Any] = MongoClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
            try:
                return restore_drill(client, target)
            finally:
                client.close()

        return await asyncio.to_thread(_verify_sync)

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
            return {
                "dry_run": dry_run,
                "stage_key": stage_key,
                "candidate_pages": 0,
                "missing_pages": [],
                "missing_page_uids": [],
            }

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
