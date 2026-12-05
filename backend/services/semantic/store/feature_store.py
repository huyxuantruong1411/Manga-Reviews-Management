"""Immutable FeatureStore with 6-step WAP commit, CAS head flipping, and quality history (03 §3.3-3.4, §6)."""

from __future__ import annotations

import inspect
import logging
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, timezone
from typing import Any

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.config import settings
from backend.services.semantic.config import get_semantic_settings
from backend.services.semantic.stages.base import UnitResult, ValidationIssue, validate_unit_result
from backend.services.semantic.store.artifact_store import ArtifactStore, get_collection
from backend.services.semantic.store.idempotency import compute_vector_id
from backend.services.semantic.store.vector_store import VectorRow, VectorStore

logger = logging.getLogger(__name__)


class StaleFenceError(RuntimeError):
    """Raised when a worker loses its chunk lease or fencing token prior to head commit."""


class StagedInFlightError(RuntimeError):
    """Raised when a matching `staged` document is actively owned by another running worker lease."""


async def _eval_fence(fence_check: Callable[[], Awaitable[bool] | bool] | None) -> bool:
    """Evaluate a sync or async lease-fencing predicate immediately before state flip."""
    if fence_check is None:
        return True
    result = fence_check()
    if inspect.isawaitable(result):
        result = await result
    return bool(result)


class FeatureStore:
    """Manages `sf_features` (immutable payload) and `sf_feature_heads` (CAS current pointers)."""

    def __init__(
        self,
        db: Any,
        artifact_store: ArtifactStore,
        vector_store: VectorStore | None = None,
    ) -> None:
        self.db = db
        self.artifact_store = artifact_store
        self.vector_store = vector_store

    async def get_current_head(
        self,
        *,
        subject_type: str,
        subject_id: str,
        stage_key: str,
    ) -> dict[str, Any] | None:
        heads = get_collection(self.db, "sf_feature_heads")
        if heads is None:
            return None
        return await heads.find_one(
            {
                "subject_type": subject_type,
                "subject_id": subject_id,
                "stage_key": stage_key,
            }
        )

    async def find_reusable_feature(
        self,
        *,
        subject_digest: str,
        stage_key: str,
        idempotency_key: str,
    ) -> dict[str, Any] | None:
        features = get_collection(self.db, "sf_features")
        if features is None:
            return None
        return await features.find_one(
            {
                "subject_digest": subject_digest,
                "stage_key": stage_key,
                "idempotency_key": idempotency_key,
                "publish_state": "published",
            }
        )

    async def _cas_flip_head(
        self,
        *,
        subject_type: str,
        subject_id: str,
        stage_key: str,
        feature_id: ObjectId,
        idempotency_key: str,
        now: datetime,
        max_retries: int = 8,
    ) -> ObjectId | None:
        """Atomically point `(subject_type, subject_id, stage_key)` to `feature_id`, returning superseded id."""
        heads = get_collection(self.db, "sf_feature_heads")
        assert heads is not None

        for _ in range(max_retries):
            existing = await heads.find_one(
                {
                    "subject_type": subject_type,
                    "subject_id": subject_id,
                    "stage_key": stage_key,
                }
            )
            if existing is None:
                try:
                    await heads.insert_one(
                        {
                            "subject_type": subject_type,
                            "subject_id": subject_id,
                            "stage_key": stage_key,
                            "feature_id": feature_id,
                            "idempotency_key": idempotency_key,
                            "version": 1,
                            "updated_at": now,
                        }
                    )
                    return None
                except DuplicateKeyError:
                    continue

            prev_fid = existing.get("feature_id")
            updated = await heads.find_one_and_update(
                {
                    "subject_type": subject_type,
                    "subject_id": subject_id,
                    "stage_key": stage_key,
                    "version": existing["version"],
                },
                {
                    "$set": {
                        "feature_id": feature_id,
                        "idempotency_key": idempotency_key,
                        "updated_at": now,
                    },
                    "$inc": {"version": 1},
                },
                return_document=ReturnDocument.AFTER,
            )
            if updated is not None:
                return prev_fid if prev_fid != feature_id else None

        raise RuntimeError(f"Failed CAS head flip after {max_retries} attempts for {subject_id}/{stage_key}")

    async def commit_feature(
        self,
        *,
        unit_type: str,
        subject_id: str,
        subject_digest: str,
        page_uid: str | None,
        manga_id: str,
        chapter_id: str | None,
        stage_key: str,
        stage_version: str,
        idempotency_key: str,
        result: UnitResult,
        config: dict[str, Any] | None = None,
        config_hash: str = "",
        upstream: dict[str, str] | None = None,
        models: list[dict[str, Any]] | None = None,
        provenance: dict[str, Any] | None = None,
        run_meta: dict[str, Any] | None = None,
        eligibility_source: str = "computed",
        sequence_pages: list[str] | None = None,
        context_complete: bool | None = None,
        vector_table: str | None = None,
        stage_validator: Callable[[UnitResult], list[ValidationIssue]] | None = None,
        fence_check: Callable[[], Awaitable[bool] | bool] | None = None,
        target_publish_state: str = "published",
        allow_fake: bool = False,
    ) -> dict[str, Any]:
        """Execute strict 6-step WAP persistence (03 §3.4)."""
        if result.mode == "fake" and not allow_fake:
            raise PermissionError("Refusing to persist fake-mode feature output")
        if result.mode == "fake" and getattr(settings, "service_environment", "dev") in {"prod", "production"}:
            raise PermissionError("Fake-mode output is forbidden in production")

        features = get_collection(self.db, "sf_features")
        assert features is not None
        now = datetime.now(timezone.utc)
        tentative_oid = ObjectId()
        feature_oid = tentative_oid

        # Step 1: Write artifacts to MinIO
        artifact_refs: list[dict[str, Any]] = []
        for idx, art in enumerate(result.artifacts):
            ext = art.ext or "bin"
            key = art.key or self.artifact_store.build_artifact_key(
                subject_digest,
                stage_key,
                idempotency_key[:8],
                f"{art.kind}_{idx}.{ext}",
            )
            meta = await self.artifact_store.put_bytes(
                key=key,
                data=art.data,
                content_type=art.content_type,
                kind=art.kind,
                ref={"type": "feature", "id": str(feature_oid)},
            )
            artifact_refs.append(meta)

        # Step 2: Upsert vectors into VectorStore
        vector_refs: list[dict[str, Any]] = []
        if result.vectors:
            if self.vector_store is None or not vector_table:
                raise ValueError("VectorStore and vector_table are required when result contains vectors")
            rows: list[VectorRow] = []
            for vec in result.vectors:
                vid = compute_vector_id(idempotency_key, vec.slot)
                rows.append(
                    VectorRow(
                        vector_id=vid,
                        subject_type=unit_type,
                        page_uid=page_uid or "",
                        manga_id=manga_id,
                        chapter_id=chapter_id or "",
                        content_sha256=subject_digest,
                        slot=vec.slot,
                        idempotency_key=idempotency_key,
                        vector=list(vec.data),
                        created_at=now,
                    )
                )
                vector_refs.append(
                    {
                        "store": "lance",
                        "table": vector_table,
                        "vector_id": vid,
                        "slot": vec.slot,
                        "dim": vec.dim,
                        "gc": False,
                    }
                )
            await self.vector_store.upsert(vector_table, rows)

        # Step 3: Insert sf_features in `staged` state
        quality_doc = dict(result.quality or {})
        if target_publish_state == "held":
            quality_doc.setdefault("qa_gate_tier", "HELD")
        initial_history: list[dict[str, Any]] = []
        for esc in quality_doc.get("escalation_history") or []:
            if isinstance(esc, dict):
                initial_history.append(
                    {
                        "at": now,
                        "by": f"qa.{esc.get('tier', 'escalation')}",
                        "field": "q.escalation_history",
                        "old": None,
                        "new": esc,
                        "reason": str(esc.get("outcome") or "qa_escalation"),
                    }
                )

        doc: dict[str, Any] = {
            "_id": feature_oid,
            "unit_type": unit_type,
            "subject_digest": subject_digest,
            "page_uid": page_uid,
            "manga_id": manga_id,
            "chapter_id": chapter_id,
            "stage_key": stage_key,
            "stage_version": stage_version,
            "schema_version": 1,
            "idempotency_key": idempotency_key,
            "mode": result.mode,
            "quality": quality_doc,
            "quality_history": initial_history,
            "payload": result.payload,
            "alternatives": result.alternatives,
            "vector_refs": vector_refs,
            "artifact_refs": artifact_refs,
            "models": models or [],
            "config": config or {},
            "config_hash": config_hash,
            "upstream": upstream or {},
            "publish_state": "staged",
            "eligibility_source": eligibility_source,
            "run": run_meta or {},
            "timings": result.timings,
            "provenance": provenance or {},
            "supersedes": None,
            "produced_at": now,
        }
        if sequence_pages is not None:
            doc["sequence_pages"] = list(sequence_pages)
        if context_complete is not None:
            doc["context_complete"] = context_complete

        try:
            await features.insert_one(doc)
        except DuplicateKeyError:
            existing = await features.find_one(
                {
                    "subject_digest": subject_digest,
                    "stage_key": stage_key,
                    "idempotency_key": idempotency_key,
                }
            )
            if existing is None:
                raise
            existing_state = str(existing.get("publish_state") or "")
            if existing_state == "published":
                await self._cas_flip_head(
                    subject_type=unit_type,
                    subject_id=subject_id,
                    stage_key=stage_key,
                    feature_id=existing["_id"],
                    idempotency_key=idempotency_key,
                    now=now,
                )
                return existing
            if existing_state == "held":
                return existing
            if existing_state in {"staged", "rejected"}:
                if existing_state == "staged":
                    produced_at = existing.get("produced_at")
                    if produced_at is not None and getattr(produced_at, "tzinfo", None) is None:
                        produced_at = produced_at.replace(tzinfo=timezone.utc)
                    staged_ttl_min = int(getattr(get_semantic_settings(), "staged_ttl_min", 60) or 60)
                    existing_token = (existing.get("run") or {}).get("fencing_token")
                    new_token = (run_meta or {}).get("fencing_token")
                    if (
                        produced_at is not None
                        and (now - produced_at) < timedelta(minutes=staged_ttl_min)
                        and existing_token is not None
                        and existing_token != new_token
                    ):
                        chunks_col = get_collection(self.db, "sf_job_chunks")
                        if chunks_col is not None:
                            active_owner = await chunks_col.find_one(
                                {
                                    "fencing_token": existing_token,
                                    "state": "running",
                                    "lease_until": {"$gt": now},
                                }
                            )
                            if active_owner is not None:
                                raise StagedInFlightError(
                                    f"STAGED_IN_FLIGHT: active owner owns staged feature for {subject_id}/{stage_key}"
                                )

                reclaim_set = {k: v for k, v in doc.items() if k not in {"_id", "attempt"}}
                reclaim_set["publish_state"] = "staged"
                reclaim_set["reclaimed_at"] = now
                reclaim_set["reclaimed_from"] = existing_state
                reclaimed = await features.find_one_and_update(
                    {"_id": existing["_id"], "publish_state": {"$in": ["staged", "rejected"]}},
                    {
                        "$set": reclaim_set,
                        "$unset": {"stale_reason": "", "validation_issues": ""},
                        "$inc": {"attempt": 1},
                    },
                    return_document=ReturnDocument.AFTER,
                )
                if reclaimed is None:
                    reread = await features.find_one(
                        {
                            "subject_digest": subject_digest,
                            "stage_key": stage_key,
                            "idempotency_key": idempotency_key,
                        }
                    )
                    if reread is not None and reread.get("publish_state") == "published":
                        await self._cas_flip_head(
                            subject_type=unit_type,
                            subject_id=subject_id,
                            stage_key=stage_key,
                            feature_id=reread["_id"],
                            idempotency_key=idempotency_key,
                            now=now,
                        )
                        return reread
                    if reread is not None and reread.get("publish_state") == "held":
                        return reread
                    raise StagedInFlightError(
                        f"STAGED_IN_FLIGHT: concurrent transition while reclaiming {subject_id}/{stage_key}"
                    )

                feature_oid = reclaimed["_id"]
                doc = reclaimed
                if feature_oid != tentative_oid:
                    art_col = get_collection(self.db, "sf_artifacts")
                    for aref in artifact_refs:
                        akey = aref.get("key")
                        if akey:
                            await self.artifact_store.remove_ref(akey, {"type": "feature", "id": str(tentative_oid)})
                            if art_col is not None:
                                await art_col.update_one(
                                    {"key": akey},
                                    {
                                        "$addToSet": {"refs": {"type": "feature", "id": str(feature_oid)}},
                                        "$set": {"orphan_since": None},
                                    },
                                )
            else:
                raise

        # Step 4: Validate (WAP Audit)
        issues = validate_unit_result(result)
        if stage_validator is not None:
            issues.extend(stage_validator(result))
        if issues:
            await features.update_one(
                {"_id": feature_oid},
                {"$set": {"publish_state": "rejected", "validation_issues": [i.model_dump() for i in issues]}},
            )
            raise ValueError(f"Feature validation failed: {issues[0].code}: {issues[0].message}")

        if target_publish_state == "held":
            if not await _eval_fence(fence_check):
                await features.update_one(
                    {"_id": feature_oid},
                    {"$set": {"publish_state": "rejected", "stale_reason": "stale_fence"}},
                )
                raise StaleFenceError(f"Stale fencing token before holding {subject_id}/{stage_key}")
            await features.update_one(
                {"_id": feature_oid},
                {"$set": {"publish_state": "held"}},
            )
            doc["publish_state"] = "held"
            return doc

        # Fencing check immediately prior to CAS head flip
        if not await _eval_fence(fence_check):
            await features.update_one(
                {"_id": feature_oid},
                {"$set": {"publish_state": "rejected", "stale_reason": "stale_fence"}},
            )
            raise StaleFenceError(f"Stale fencing token before committing {subject_id}/{stage_key}")

        # Step 5: CAS flip head & clean superseded vectors
        superseded_id = await self._cas_flip_head(
            subject_type=unit_type,
            subject_id=subject_id,
            stage_key=stage_key,
            feature_id=feature_oid,
            idempotency_key=idempotency_key,
            now=now,
        )
        if superseded_id is not None:
            prev_doc = await features.find_one({"_id": superseded_id})
            if prev_doc is not None and prev_doc.get("vector_refs") and self.vector_store is not None:
                for vref in prev_doc["vector_refs"]:
                    if vref.get("table") and vref.get("vector_id"):
                        await self.vector_store.delete(vref["table"], {"vector_id": vref["vector_id"]})
                        vref["gc"] = True
            await features.update_one(
                {"_id": superseded_id, "publish_state": "published"},
                {"$set": {"publish_state": "superseded"}},
            )

        # Step 6: Mark published
        await features.update_one(
            {"_id": feature_oid},
            {"$set": {"publish_state": "published", "supersedes": superseded_id}},
        )
        doc["publish_state"] = "published"
        doc["supersedes"] = superseded_id
        return doc

    async def promote_held_feature(
        self,
        feature_id: Any,
        *,
        quality_updates: dict[str, Any] | None = None,
        by: str = "qa.vlm_consistency",
        reason: str = "consistency_verified",
    ) -> dict[str, Any] | None:
        """Promote a `held` (or re-verify `published`) feature via CAS `sf_feature_heads`."""
        features = get_collection(self.db, "sf_features")
        if features is None:
            return None
        oid = ObjectId(feature_id) if isinstance(feature_id, str) and ObjectId.is_valid(feature_id) else feature_id
        doc = await features.find_one({"_id": oid})
        if doc is None:
            return None
        if quality_updates:
            updated = await self.update_quality_with_history(
                oid,
                updates=quality_updates,
                by=by,
                reason=reason,
            )
            if updated is not None:
                doc = updated
        now = datetime.now(timezone.utc)
        unit_type = str(doc.get("unit_type") or "page")
        subject_id = str(doc.get("page_uid") or doc.get("subject_digest") or "")
        stage_key = str(doc["stage_key"])
        superseded_id = await self._cas_flip_head(
            subject_type=unit_type,
            subject_id=subject_id,
            stage_key=stage_key,
            feature_id=oid,
            idempotency_key=str(doc["idempotency_key"]),
            now=now,
        )
        if superseded_id is not None and superseded_id != oid:
            await features.update_one(
                {"_id": superseded_id, "publish_state": "published"},
                {"$set": {"publish_state": "superseded"}},
            )
        await features.update_one(
            {"_id": oid},
            {"$set": {"publish_state": "published", "supersedes": superseded_id if superseded_id != oid else None}},
        )
        return await features.find_one({"_id": oid})

    async def update_quality_with_history(
        self,
        feature_id: ObjectId,
        *,
        updates: dict[str, Any],
        by: str,
        reason: str,
    ) -> dict[str, Any] | None:
        """Controlled mutability for quality metadata only (D17): appends to `quality_history[]`."""
        features = get_collection(self.db, "sf_features")
        if features is None:
            return None
        doc = await features.find_one({"_id": feature_id})
        if doc is None:
            return None
        now = datetime.now(timezone.utc)
        old_q = dict(doc.get("quality") or {})
        set_payload: dict[str, Any] = {}
        history_entries: list[dict[str, Any]] = []
        for field_name, new_val in updates.items():
            old_val = old_q.get(field_name)
            if old_val != new_val:
                set_payload[f"quality.{field_name}"] = new_val
                history_entries.append(
                    {
                        "at": now,
                        "by": by,
                        "field": f"q.{field_name}",
                        "old": old_val,
                        "new": new_val,
                        "reason": reason,
                    }
                )
        if not set_payload:
            return doc
        for entry in history_entries:
            await features.update_one({"_id": feature_id}, {"$push": {"quality_history": entry}})
        return await features.find_one_and_update(
            {"_id": feature_id},
            {"$set": set_payload},
            return_document=ReturnDocument.AFTER,
        )

    async def gc_staged_and_versions(
        self,
        *,
        staged_ttl_min: int = 60,
        keep_n: int = 3,
        dry_run: bool = True,
    ) -> dict[str, Any]:
        """Reject expired staged docs and prune old superseded versions beyond `keep_n`."""
        features = get_collection(self.db, "sf_features")
        heads = get_collection(self.db, "sf_feature_heads")
        if features is None:
            return {"dry_run": dry_run, "staged_rejected": 0, "versions_pruned": 0}

        cutoff = datetime.now(timezone.utc) - timedelta(minutes=staged_ttl_min)
        staged_docs = await features.find({"publish_state": "staged"}).to_list(length=10000)
        staged_ids: list[ObjectId] = []
        for doc in staged_docs:
            if (doc.get("quality") or {}).get("qa_gate_tier") == "HELD":
                continue
            produced_at = doc.get("produced_at")
            if produced_at is None:
                continue
            if produced_at.tzinfo is None:
                produced_at = produced_at.replace(tzinfo=timezone.utc)
            if produced_at <= cutoff:
                staged_ids.append(doc["_id"])

        if not dry_run and staged_ids:
            await features.update_many(
                {"_id": {"$in": staged_ids}},
                {"$set": {"publish_state": "rejected", "stale_reason": "staged_ttl_expired"}},
            )
            for doc in staged_docs:
                if doc["_id"] in staged_ids:
                    for vref in doc.get("vector_refs") or []:
                        if self.vector_store is not None and vref.get("table") and vref.get("vector_id"):
                            await self.vector_store.delete(vref["table"], {"vector_id": vref["vector_id"]})
                    for aref in doc.get("artifact_refs") or []:
                        if aref.get("key"):
                            await self.artifact_store.remove_ref(
                                aref["key"], {"type": "feature", "id": str(doc["_id"])}
                            )

        # Version pruning for superseded/orphaned history beyond keep_n per (subject_digest, stage_key)
        active_feature_ids: set[Any] = set()
        if heads is not None:
            async for h in heads.find({}, {"feature_id": 1}):
                active_feature_ids.add(h.get("feature_id"))

        superseded_docs = (
            await features.find({"publish_state": "superseded"}).sort("produced_at", -1).to_list(length=20000)
        )
        by_group: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for doc in superseded_docs:
            key = (str(doc.get("subject_digest", "")), str(doc.get("stage_key", "")))
            by_group.setdefault(key, []).append(doc)

        prune_docs: list[dict[str, Any]] = []
        for group_docs in by_group.values():
            # Keep N-1 superseded alongside 1 published head = keep_n total versions
            max_superseded = max(0, keep_n - 1)
            for doc in group_docs[max_superseded:]:
                if doc["_id"] not in active_feature_ids:
                    prune_docs.append(doc)

        if not dry_run and prune_docs:
            for doc in prune_docs:
                for aref in doc.get("artifact_refs") or []:
                    if aref.get("key"):
                        await self.artifact_store.remove_ref(aref["key"], {"type": "feature", "id": str(doc["_id"])})
                await features.delete_one({"_id": doc["_id"]})

        return {
            "dry_run": dry_run,
            "staged_rejected": len(staged_ids),
            "versions_pruned": len(prune_docs),
        }
