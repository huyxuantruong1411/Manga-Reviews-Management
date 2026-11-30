"""SSE event publisher & replay broker for Semantic Jobs (`08 §8`, SF-201)."""

from __future__ import annotations

import asyncio
import json
import logging
from collections import deque
from datetime import datetime, timezone
from typing import Any, AsyncIterator

from backend.core.redis import get_redis_client
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_events")


async def _publish_redis_safe(channel: str, payload_json: str) -> None:
    """Best-effort publish to Redis pub/sub; never raises into executor if Redis is unavailable."""
    client = await get_redis_client()
    if client is not None:
        await client.publish(channel, payload_json)


class SemanticEventBroker:
    """Hybrid in-process + Redis pub/sub event bus with bounded replay per job."""

    def __init__(self, max_history_per_job: int = 200) -> None:
        self._max_history = max_history_per_job
        self._history: dict[str, deque[dict[str, Any]]] = {}
        self._subscribers: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}

    async def emit(self, job_id: str, event_type: str, **fields: Any) -> dict[str, Any]:
        event: dict[str, Any] = {
            "type": event_type,
            "job_id": job_id,
            "ts": datetime.now(timezone.utc).isoformat(),
            **fields,
        }
        hist = self._history.setdefault(job_id, deque(maxlen=self._max_history))
        hist.append(event)

        for q in list(self._subscribers.get(job_id, [])):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                pass

        try:
            await _publish_redis_safe(f"semantic:job:{job_id}", json.dumps(event, default=str))
        except Exception as exc:
            logger.warning("Redis pub/sub unavailable while emitting semantic event (%s): %s", event_type, exc)

        return event

    def get_recent_events(self, job_id: str) -> list[dict[str, Any]]:
        return list(self._history.get(job_id, ()))

    async def stream_sse(
        self,
        db: Any,
        job_id: str,
        *,
        once: bool = False,
        heartbeat_sec: float = 15.0,
    ) -> AsyncIterator[str]:
        """Yield SSE `data: {...}\\n\\n` frames starting with current job snapshot replay (`08 §8`)."""
        jobs_col = get_collection(db, "sf_jobs")
        job_doc = await jobs_col.find_one({"job_id": job_id}) if jobs_col is not None else None
        initial_event = {
            "type": "job_state",
            "job_id": job_id,
            "ts": datetime.now(timezone.utc).isoformat(),
            "state": (job_doc or {}).get("state", "unknown"),
            "counts": (job_doc or {}).get("progress", {}),
        }
        yield f"data: {json.dumps(initial_event, default=str)}\n\n"

        for past in self.get_recent_events(job_id)[-20:]:
            yield f"data: {json.dumps(past, default=str)}\n\n"

        if once or (
            job_doc and job_doc.get("state") in {"completed", "partial", "failed", "cancelled", "failed_precondition"}
        ):
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        subs = self._subscribers.setdefault(job_id, [])
        subs.append(queue)
        try:
            while True:
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=heartbeat_sec)
                    yield f"data: {json.dumps(ev, default=str)}\n\n"
                    if ev.get("type") == "job_state" and ev.get("state") in {
                        "completed",
                        "partial",
                        "failed",
                        "cancelled",
                    }:
                        break
                except asyncio.TimeoutError:
                    hb = {
                        "type": "heartbeat",
                        "job_id": job_id,
                        "ts": datetime.now(timezone.utc).isoformat(),
                    }
                    yield f"data: {json.dumps(hb)}\n\n"
        finally:
            if queue in subs:
                subs.remove(queue)


_GLOBAL_EVENT_BROKER = SemanticEventBroker()


def get_event_broker() -> SemanticEventBroker:
    return _GLOBAL_EVENT_BROKER
