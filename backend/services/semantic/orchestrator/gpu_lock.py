"""Redis distributed GPU mutex (`semantic:gpu_lock`) with heartbeat & translation guard (08 §4)."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from backend.services.semantic.store.artifact_store import get_collection

GPU_LOCK_KEY = "semantic:gpu_lock"

_RENEW_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("pexpire", KEYS[1], ARGV[2])
end
return 0
"""

_RELEASE_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
end
return 0
"""


class SemanticGpuLock:
    """Owner-fenced Redis lease protecting single-GPU inference on 6 GB VRAM."""

    def __init__(
        self,
        *,
        redis_client: Any,
        owner: str,
        ttl_ms: int = 180_000,
        db: Any = None,
        respect_translation_gpu: bool = True,
        key: str = GPU_LOCK_KEY,
    ) -> None:
        self.redis = redis_client
        self.owner = owner
        self.ttl_ms = ttl_ms
        self.db = db
        self.respect_translation_gpu = respect_translation_gpu
        self.key = key

    async def _translation_gpu_busy(self) -> bool:
        if not self.respect_translation_gpu or self.db is None:
            return False
        jobs_col = get_collection(self.db, "translation_jobs")
        if jobs_col is None:
            return False
        running = await jobs_col.find_one({"state": "running"})
        return running is not None

    async def acquire(self, *, timeout_s: float = 10.0, poll_interval_s: float = 0.2) -> bool:
        if self.redis is None:
            return False
        deadline = time.monotonic() + max(0.0, timeout_s)
        while True:
            if not await self._translation_gpu_busy():
                acquired = await self.redis.set(self.key, self.owner, nx=True, px=self.ttl_ms)
                if acquired:
                    return True
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(min(poll_interval_s, max(0.01, deadline - time.monotonic())))

    async def renew(self) -> bool:
        if self.redis is None:
            return False
        res = await self.redis.eval(_RENEW_LUA, 1, self.key, self.owner, str(self.ttl_ms))
        return bool(res)

    async def release(self) -> bool:
        if self.redis is None:
            return False
        res = await self.redis.eval(_RELEASE_LUA, 1, self.key, self.owner)
        return bool(res)
