"""Content-addressed MinIO artifact store with reference-counted `sf_artifacts` GC (03 §4, §6)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any

from backend.services.semantic.config import get_semantic_settings
from backend.services.semantic.store.idempotency import compute_sha256_bytes


def get_collection(db: Any, name: str) -> Any | None:
    """Safely fetch a Mongo/in-memory collection without breaking SimpleNamespace mocks."""
    if db is None:
        return None
    if hasattr(db, name):
        return getattr(db, name)
    if hasattr(db, "__getitem__") and not isinstance(db, tuple):
        try:
            return db[name]
        except Exception:
            return None
    return None


class ArtifactStore:
    """Manages `semantic/*` MinIO objects and reference-counted `sf_artifacts` records."""

    def __init__(self, db: Any, minio_svc: Any) -> None:
        self.db = db
        self.minio = minio_svc

    @staticmethod
    def build_layer_key(content_sha256: str, kind: str, cfg8: str, ext: str) -> str:
        prefix = get_semantic_settings().artifact_prefix.rstrip("/")
        return f"{prefix}/layers/{content_sha256[:2]}/{content_sha256}/{kind}.{cfg8}.{ext}"

    @staticmethod
    def build_artifact_key(content_sha256: str, stage_key: str, idem8: str, name: str) -> str:
        prefix = get_semantic_settings().artifact_prefix.rstrip("/")
        return f"{prefix}/artifacts/{content_sha256[:2]}/{content_sha256}/{stage_key}.{idem8}/{name}"

    @staticmethod
    def build_overlay_key(image_sha256: str) -> str:
        prefix = get_semantic_settings().artifact_prefix.rstrip("/")
        return f"{prefix}/overlays/{image_sha256[:2]}/{image_sha256}.png"

    async def put_bytes(
        self,
        *,
        key: str,
        data: bytes,
        content_type: str,
        kind: str,
        ref: dict[str, str],
    ) -> dict[str, Any]:
        sha256 = compute_sha256_bytes(data)
        col = get_collection(self.db, "sf_artifacts")

        exists = await asyncio.to_thread(self.minio.object_exists, key)
        if not exists:
            ok = await asyncio.to_thread(self.minio.put_object_bytes, key, data, content_type)
            if not ok:
                raise RuntimeError(f"Failed to upload semantic artifact to MinIO: {key}")

        now = datetime.now(timezone.utc)
        if col is not None:
            existing = await col.find_one({"key": key})
            if existing is None:
                await col.insert_one(
                    {
                        "key": key,
                        "sha256": sha256,
                        "bytes": len(data),
                        "kind": kind,
                        "refs": [ref],
                        "orphan_since": None,
                        "created_at": now,
                    }
                )
            else:
                await col.update_one(
                    {"key": key},
                    {"$addToSet": {"refs": ref}, "$set": {"orphan_since": None}},
                )

        return {"key": key, "sha256": sha256, "bytes": len(data), "kind": kind}

    async def put_layer_artifact(
        self,
        *,
        content_sha256: str,
        kind: str,
        cfg8: str,
        ext: str,
        data: bytes,
        content_type: str,
        ref: dict[str, str],
    ) -> dict[str, Any]:
        key = self.build_layer_key(content_sha256, kind, cfg8, ext)
        return await self.put_bytes(key=key, data=data, content_type=content_type, kind=kind, ref=ref)

    async def remove_ref(self, key: str, ref: dict[str, str]) -> None:
        col = get_collection(self.db, "sf_artifacts")
        if col is None:
            return
        await col.update_one({"key": key}, {"$pull": {"refs": ref}})
        doc = await col.find_one({"key": key})
        if doc is not None and not doc.get("refs"):
            await col.update_one({"key": key}, {"$set": {"orphan_since": datetime.now(timezone.utc)}})

    async def get_bytes(self, key: str) -> tuple[bytes, str]:
        return await asyncio.to_thread(self.minio.get_object_stream, key)

    async def gc_orphan_artifacts(self, *, dry_run: bool = True, grace_hours: int = 24) -> dict[str, Any]:
        col = get_collection(self.db, "sf_artifacts")
        if col is None:
            return {"dry_run": dry_run, "candidates": 0, "deleted": 0, "keys": []}
        cutoff = datetime.now(timezone.utc) - timedelta(hours=grace_hours)
        docs = await col.find({"refs": []}).to_list(length=10000)
        deleted = 0
        keys: list[str] = []
        for doc in docs:
            orphan_since = doc.get("orphan_since") or doc.get("created_at")
            if orphan_since is not None:
                if orphan_since.tzinfo is None:
                    orphan_since = orphan_since.replace(tzinfo=timezone.utc)
                if grace_hours > 0 and orphan_since > cutoff:
                    continue
            keys.append(doc["key"])
            if not dry_run:
                ok = await asyncio.to_thread(self.minio.delete_cover, doc["key"])
                if ok:
                    await col.delete_one({"key": doc["key"]})
                    deleted += 1
        return {"dry_run": dry_run, "candidates": len(keys), "deleted": deleted, "keys": keys}
