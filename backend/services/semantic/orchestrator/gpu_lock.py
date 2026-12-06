"""Redis distributed GPU mutex (`semantic:gpu_lock`) with heartbeat & translation guard (`08 §4`, AF-03)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from backend.services.semantic.registry.stage_registry import get_stage_registry
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_gpu_lock")

GPU_LOCK_KEY = "semantic:gpu_lock"
_GPU_PROFILES = {"gpu6", "gpu12", "gpu24", "external_or_gpu24"}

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

# Process-local fallback slot tracker when Redis is unavailable or None in single-node/unit runs.
_LOCAL_SLOTS: dict[str, tuple[str, float]] = {}
_LOCAL_SLOTS_GUARD = asyncio.Lock()


class GpuBusyError(RuntimeError):
    """Raised when `semantic:gpu_lock` cannot be acquired within `gpu_lock_timeout_s`."""


def stage_requires_gpu_lock(stage_key: str) -> bool:
    """Return True iff `stage_key` runs in an isolated subprocess and requires a GPU profile >= gpu6."""
    reg = get_stage_registry()
    if not reg.has(stage_key):
        return False
    spec = reg.get(stage_key)
    return spec.runtime == "subprocess" and spec.min_profile in _GPU_PROFILES


def resolve_redis_client(explicit: Any | None = None) -> Any | None:
    """Return an explicitly passed Redis client, or the active pool client on the running loop (never connects)."""
    if explicit is not None:
        return explicit
    try:
        from backend.core import redis as redis_mod

        client = getattr(redis_mod, "_redis_client", None)
        pool_loop = getattr(redis_mod, "_redis_loop", None)
        if client is None:
            return None
        try:
            curr_loop = asyncio.get_running_loop()
        except RuntimeError:
            curr_loop = None
        if pool_loop is not None and curr_loop is not None and pool_loop is not curr_loop:
            return None
        return client
    except Exception:
        return None


class SemanticGpuLock:
    """Owner-fenced Redis lease (with local fallback when `redis_client is None`) protecting GPU execution."""

    def __init__(
        self,
        *,
        redis_client: Any,
        owner: str,
        ttl_ms: int = 180_000,
        db: Any = None,
        respect_translation_gpu: bool = True,
        key: str = GPU_LOCK_KEY,
        concurrency: int = 1,
    ) -> None:
        self.redis = redis_client
        self.owner = owner
        self.ttl_ms = max(100, int(ttl_ms))
        self.db = db
        self.respect_translation_gpu = respect_translation_gpu
        self.key = key
        self.concurrency = max(1, int(concurrency))
        self.active_key: str | None = None

    def _slot_keys(self) -> list[str]:
        return [self.key if idx == 0 else f"{self.key}:{idx}" for idx in range(self.concurrency)]

    async def _translation_gpu_busy(self) -> bool:
        if not self.respect_translation_gpu or self.db is None:
            return False
        jobs_col = get_collection(self.db, "translation_jobs")
        if jobs_col is None:
            return False
        running = await jobs_col.find_one({"state": "running"})
        return running is not None

    async def _try_acquire_redis(self) -> str | None:
        assert self.redis is not None
        for skey in self._slot_keys():
            acquired = await self.redis.set(skey, self.owner, nx=True, px=self.ttl_ms)
            if acquired:
                return skey
        return None

    async def _try_acquire_local(self) -> str | None:
        now = time.monotonic()
        async with _LOCAL_SLOTS_GUARD:
            for skey in self._slot_keys():
                curr = _LOCAL_SLOTS.get(skey)
                if curr is None or now >= curr[1]:
                    _LOCAL_SLOTS[skey] = (self.owner, now + (self.ttl_ms / 1000.0))
                    return skey
        return None

    async def acquire(self, *, timeout_s: float = 10.0, poll_interval_s: float = 0.2) -> bool:
        deadline = time.monotonic() + max(0.0, timeout_s)
        logged_translation = False
        while True:
            if await self._translation_gpu_busy():
                if not logged_translation:
                    logger.info(
                        "Delaying semantic GPU lock acquire for %s: translation job running on GPU.", self.owner
                    )
                    logged_translation = True
            else:
                slot = await (self._try_acquire_redis() if self.redis is not None else self._try_acquire_local())
                if slot is not None:
                    self.active_key = slot
                    return True
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(min(poll_interval_s, max(0.01, deadline - time.monotonic())))

    async def renew(self) -> bool:
        target = self.active_key or self.key
        if self.redis is None:
            now = time.monotonic()
            async with _LOCAL_SLOTS_GUARD:
                curr = _LOCAL_SLOTS.get(target)
                if curr is None or curr[0] != self.owner:
                    return False
                _LOCAL_SLOTS[target] = (self.owner, now + (self.ttl_ms / 1000.0))
                return True
        res = await self.redis.eval(_RENEW_LUA, 1, target, self.owner, str(self.ttl_ms))
        return bool(res)

    async def release(self) -> bool:
        target = self.active_key or self.key
        if self.redis is None:
            async with _LOCAL_SLOTS_GUARD:
                curr = _LOCAL_SLOTS.get(target)
                if curr is None or curr[0] != self.owner:
                    return False
                del _LOCAL_SLOTS[target]
                self.active_key = None
                return True
        res = await self.redis.eval(_RELEASE_LUA, 1, target, self.owner)
        if res:
            self.active_key = None
        return bool(res)

    @asynccontextmanager
    async def hold(self, *, timeout_s: float = 30.0, poll_interval_s: float = 0.05) -> AsyncIterator[str]:
        """Acquire GPU lock with periodic `ttl_ms / 3` heartbeat and guaranteed release in `finally`."""
        ok = await self.acquire(timeout_s=timeout_s, poll_interval_s=poll_interval_s)
        if not ok:
            if await self._translation_gpu_busy():
                raise GpuBusyError("GPU_BUSY: active translation job holds GPU priority")
            raise GpuBusyError(f"GPU_BUSY: failed to acquire {self.key} within {timeout_s:.2f}s")

        interval = max(0.02, (self.ttl_ms / 1000.0) / 3.0)
        stop_event = asyncio.Event()

        async def _heartbeat() -> None:
            while not stop_event.is_set():
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                    return
                except asyncio.TimeoutError:
                    try:
                        await self.renew()
                    except Exception as exc:
                        logger.warning("GPU lock heartbeat renew failed for %s: %s", self.owner, exc)

        hb_task = asyncio.create_task(_heartbeat())
        try:
            yield str(self.active_key or self.key)
        finally:
            stop_event.set()
            hb_task.cancel()
            with contextlib.suppress(BaseException):
                await hb_task
            try:
                await asyncio.shield(self.release())
            except Exception as exc:
                logger.warning("Failed releasing GPU lock %s cleanly: %s", self.active_key or self.key, exc)


async def inspect_gpu_lock_status(
    *,
    redis_client: Any = None,
    db: Any = None,
    key: str = GPU_LOCK_KEY,
    concurrency: int = 1,
    respect_translation_gpu: bool = True,
) -> dict[str, Any]:
    """Read-only inspection of `semantic:gpu_lock` and translation GPU activity (`UP-09`)."""
    holders: list[str] = []
    client = resolve_redis_client(redis_client)
    slots = [key if idx == 0 else f"{key}:{idx}" for idx in range(max(1, int(concurrency)))]

    if client is not None:
        for skey in slots:
            try:
                val = await client.get(skey)
                if val:
                    holders.append(val.decode("utf-8", errors="replace") if isinstance(val, bytes) else str(val))
            except Exception:
                pass
    else:
        now = time.monotonic()
        async with _LOCAL_SLOTS_GUARD:
            for skey in slots:
                curr = _LOCAL_SLOTS.get(skey)
                if curr is not None and curr[1] > now:
                    holders.append(str(curr[0]))

    translation_busy = False
    if respect_translation_gpu and db is not None:
        jobs_col = get_collection(db, "translation_jobs")
        if jobs_col is not None:
            running = await jobs_col.find_one({"state": "running"})
            translation_busy = running is not None

    semantic_held = len(holders) > 0
    return {
        "busy": bool(semantic_held or translation_busy),
        "semantic_lock_held": semantic_held,
        "holders": holders,
        "translation_busy": translation_busy,
    }
