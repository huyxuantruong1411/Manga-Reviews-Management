"""SSE event publisher, Redis Pub/Sub bridge & Global Activity Bus (`08 §8`, SF-201)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import threading
from collections import deque
from datetime import datetime, timezone
from typing import Any, AsyncIterator
from uuid import uuid4

from backend.core.redis import get_redis_client
from backend.core.shutdown import is_shutting_down, wait_for_queue_or_shutdown
from backend.services.semantic.store.artifact_store import get_collection

logger = logging.getLogger("semantic_events")

ACTIVITY_CHANNEL = "semantic:activity"
ACTIVITY_HISTORY_KEY = "semantic:activity:history"
ACTIVITY_HISTORY_MAX = 300
ACTIVITY_HISTORY_TTL_S = 86400


async def _publish_redis_safe(channel: str, payload_json: str) -> None:
    """Best-effort publish to Redis pub/sub; never raises into executor if Redis is unavailable."""
    client = await get_redis_client()
    if client is not None and callable(getattr(client, "publish", None)):
        await client.publish(channel, payload_json)


async def _push_activity_redis_safe(event: dict[str, Any]) -> None:
    """Best-effort persist & publish activity event via Redis list + pub/sub."""
    client = await get_redis_client()
    if client is None:
        return
    raw = json.dumps(event, default=str, ensure_ascii=False)
    try:
        if callable(getattr(client, "rpush", None)):
            await client.rpush(ACTIVITY_HISTORY_KEY, raw)
            if callable(getattr(client, "ltrim", None)):
                await client.ltrim(ACTIVITY_HISTORY_KEY, -ACTIVITY_HISTORY_MAX, -1)
            if callable(getattr(client, "expire", None)):
                await client.expire(ACTIVITY_HISTORY_KEY, ACTIVITY_HISTORY_TTL_S)
    except Exception as exc:
        logger.debug("Redis activity history push failed: %s", exc)
    try:
        if callable(getattr(client, "publish", None)):
            await client.publish(ACTIVITY_CHANNEL, raw)
    except Exception as exc:
        logger.debug("Redis activity pub/sub publish failed: %s", exc)


class SemanticEventBroker:
    """Hybrid in-process + Redis pub/sub event bus with bounded replay per job & global activity feed."""

    def __init__(self, max_history_per_job: int = 200) -> None:
        self._max_history = max_history_per_job
        self._history: dict[str, deque[dict[str, Any]]] = {}
        self._subscribers: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}
        self._activity_lock = threading.Lock()
        self._activity_history: deque[dict[str, Any]] = deque(maxlen=ACTIVITY_HISTORY_MAX)
        self._activity_subscribers: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]] = []

    def record_activity_sync(
        self,
        *,
        source: str,
        level: str = "info",
        message: str,
        run_id: str | None = None,
        pipeline_id: str | None = None,
        job_id: str | None = None,
        phase: str | None = None,
        stage_key: str | None = None,
        step: str | None = None,
        current: int | None = None,
        total: int | None = None,
        metrics: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Thread-safe record of a telemetry/log event into local replay & SSE subscribers."""
        ev: dict[str, Any] = {
            "id": uuid4().hex[:12],
            "ts": datetime.now(timezone.utc).isoformat(),
            "source": source,
            "level": level,
            "message": message,
        }
        if run_id is not None:
            ev["run_id"] = run_id
        if pipeline_id is not None:
            ev["pipeline_id"] = pipeline_id
        if job_id is not None:
            ev["job_id"] = job_id
        if phase is not None:
            ev["phase"] = phase
        if stage_key is not None:
            ev["stage_key"] = stage_key
        if step is not None:
            ev["step"] = step
        if current is not None:
            ev["current"] = current
        if total is not None:
            ev["total"] = total
        if metrics:
            ev["metrics"] = metrics

        with self._activity_lock:
            self._activity_history.append(ev)
            subs = list(self._activity_subscribers)

        for loop, q in subs:
            if loop.is_closed():
                continue

            def _put(_q: asyncio.Queue[dict[str, Any]] = q, _ev: dict[str, Any] = ev) -> None:
                try:
                    _q.put_nowait(_ev)
                except asyncio.QueueFull:
                    pass

            try:
                loop.call_soon_threadsafe(_put)
            except RuntimeError:
                pass
        return ev

    async def emit_activity(
        self,
        *,
        source: str,
        level: str = "info",
        message: str,
        run_id: str | None = None,
        pipeline_id: str | None = None,
        job_id: str | None = None,
        phase: str | None = None,
        stage_key: str | None = None,
        step: str | None = None,
        current: int | None = None,
        total: int | None = None,
        metrics: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        ev = self.record_activity_sync(
            source=source,
            level=level,
            message=message,
            run_id=run_id,
            pipeline_id=pipeline_id,
            job_id=job_id,
            phase=phase,
            stage_key=stage_key,
            step=step,
            current=current,
            total=total,
            metrics=metrics,
        )
        await _push_activity_redis_safe(ev)
        return ev

    async def get_recent_activity(self, limit: int = 120) -> list[dict[str, Any]]:
        merged: dict[str, dict[str, Any]] = {}
        with self._activity_lock:
            local_items = list(self._activity_history)
        for item in local_items:
            iid = str(item.get("id") or "")
            if iid:
                merged[iid] = item

        try:
            client = await get_redis_client()
            if client is not None and callable(getattr(client, "lrange", None)):
                raw_items = await client.lrange(ACTIVITY_HISTORY_KEY, -limit, -1)
                for raw in raw_items or []:
                    try:
                        txt = raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else str(raw)
                        parsed = json.loads(txt)
                        if isinstance(parsed, dict) and parsed.get("id"):
                            merged.setdefault(str(parsed["id"]), parsed)
                    except Exception:
                        continue
        except Exception:
            pass

        items = sorted(merged.values(), key=lambda x: str(x.get("ts") or ""))
        return items[-limit:]

    async def stream_activity_sse(
        self,
        *,
        once: bool = False,
        heartbeat_sec: float = 10.0,
        replay: int = 80,
        request: Any | None = None,
    ) -> AsyncIterator[str]:
        """Yield SSE frames for the unified global activity console (`snapshot`, `event`, `heartbeat`)."""
        initial = await self.get_recent_activity(limit=replay)
        yield f"data: {json.dumps({'type': 'snapshot', 'events': initial}, default=str, ensure_ascii=False)}\n\n"
        if once:
            return

        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=512)
        entry = (loop, queue)
        with self._activity_lock:
            self._activity_subscribers.append(entry)

        seen_ids: deque[str] = deque([str(ev.get("id") or "") for ev in initial if ev.get("id")], maxlen=600)
        seen_set: set[str] = set(seen_ids)

        async def _redis_listener() -> None:
            pubsub = None
            try:
                client = await get_redis_client()
                if client is None or not callable(getattr(client, "pubsub", None)):
                    return
                pubsub = client.pubsub()
                await pubsub.subscribe(ACTIVITY_CHANNEL)
                while not is_shutting_down():
                    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.5)
                    if msg is None:
                        await asyncio.sleep(0.15)
                        continue
                    data = msg.get("data")
                    try:
                        txt = data.decode("utf-8") if isinstance(data, (bytes, bytearray)) else str(data)
                        parsed = json.loads(txt)
                        if isinstance(parsed, dict):
                            await queue.put(parsed)
                    except Exception:
                        continue
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.debug("Redis activity SSE bridge stopped: %s", exc)
            finally:
                if pubsub is not None:
                    with contextlib.suppress(Exception):
                        await pubsub.unsubscribe(ACTIVITY_CHANNEL)
                    with contextlib.suppress(Exception):
                        await pubsub.aclose()

        bridge_task = asyncio.create_task(_redis_listener())
        try:
            while True:
                status, ev = await wait_for_queue_or_shutdown(queue, timeout=heartbeat_sec, request=request)
                if status == "stop":
                    break
                if status == "timeout":
                    hb = {"type": "heartbeat", "ts": datetime.now(timezone.utc).isoformat()}
                    yield f"data: {json.dumps(hb)}\n\n"
                    continue
                eid = str(ev.get("id") or "")
                if eid:
                    if eid in seen_set:
                        continue
                    if len(seen_ids) == seen_ids.maxlen:
                        oldest = seen_ids.popleft()
                        seen_set.discard(oldest)
                    seen_ids.append(eid)
                    seen_set.add(eid)
                frame = {"type": "event", "event": ev}
                yield f"data: {json.dumps(frame, default=str, ensure_ascii=False)}\n\n"
        finally:
            bridge_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await bridge_task
            with self._activity_lock:
                if entry in self._activity_subscribers:
                    self._activity_subscribers.remove(entry)

    async def emit(self, job_id: str, event_type: str, **fields: Any) -> dict[str, Any]:
        event: dict[str, Any] = {
            "id": uuid4().hex[:12],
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
            await _publish_redis_safe(f"semantic:job:{job_id}", json.dumps(event, default=str, ensure_ascii=False))
        except Exception as exc:
            logger.warning("Redis pub/sub unavailable while emitting semantic event (%s): %s", event_type, exc)

        # Mirror concise summary to global activity stream for Live Console
        stage = fields.get("stage_key")
        page_uid = fields.get("page_uid")
        lvl = "error" if event_type == "unit_failed" else ("warn" if event_type == "warning" else "info")
        if event_type == "job_state":
            msg = f"Job {job_id} -> {fields.get('state', 'updated')}"
        elif event_type == "stage_started":
            msg = f"Stage {stage}: bắt đầu chạy ({job_id})"
        elif event_type == "stage_finished":
            msg = f"Stage {stage}: hoàn tất ({job_id})"
        elif event_type == "unit_failed":
            msg = f"Stage {stage} lỗi trang {page_uid}: {fields.get('code', '')} {fields.get('message', '')}".strip()
        elif event_type in {"unit_done", "unit_held"}:
            msg = f"Stage {stage} xong trang {page_uid} ({event_type})"
        else:
            msg = str(fields.get("message") or f"{event_type} ({job_id})")
        with contextlib.suppress(Exception):
            await self.emit_activity(
                source="extract",
                level=lvl,
                message=msg,
                job_id=job_id,
                phase="extract",
                stage_key=str(stage) if stage else None,
            )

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
        request: Any | None = None,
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

        recent = self.get_recent_events(job_id)[-20:]
        for past in recent:
            yield f"data: {json.dumps(past, default=str)}\n\n"

        if once or (
            job_doc and job_doc.get("state") in {"completed", "partial", "failed", "cancelled", "failed_precondition"}
        ):
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        subs = self._subscribers.setdefault(job_id, [])
        subs.append(queue)
        seen_ids: deque[str] = deque([str(ev.get("id") or "") for ev in recent if ev.get("id")], maxlen=400)
        seen_set: set[str] = set(seen_ids)

        async def _redis_job_bridge() -> None:
            pubsub = None
            channel = f"semantic:job:{job_id}"
            try:
                client = await get_redis_client()
                if client is None or not callable(getattr(client, "pubsub", None)):
                    return
                pubsub = client.pubsub()
                await pubsub.subscribe(channel)
                while not is_shutting_down():
                    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.5)
                    if msg is None:
                        await asyncio.sleep(0.15)
                        continue
                    data = msg.get("data")
                    try:
                        txt = data.decode("utf-8") if isinstance(data, (bytes, bytearray)) else str(data)
                        parsed = json.loads(txt)
                        if isinstance(parsed, dict):
                            await queue.put(parsed)
                    except Exception:
                        continue
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.debug("Redis job SSE bridge stopped for %s: %s", job_id, exc)
            finally:
                if pubsub is not None:
                    with contextlib.suppress(Exception):
                        await pubsub.unsubscribe(channel)
                    with contextlib.suppress(Exception):
                        await pubsub.aclose()

        bridge_task = asyncio.create_task(_redis_job_bridge())
        try:
            while True:
                status, ev = await wait_for_queue_or_shutdown(queue, timeout=heartbeat_sec, request=request)
                if status == "stop":
                    break
                if status == "timeout":
                    hb = {
                        "type": "heartbeat",
                        "job_id": job_id,
                        "ts": datetime.now(timezone.utc).isoformat(),
                    }
                    yield f"data: {json.dumps(hb)}\n\n"
                    continue
                eid = str(ev.get("id") or "")
                if eid:
                    if eid in seen_set:
                        continue
                    if len(seen_ids) == seen_ids.maxlen:
                        oldest = seen_ids.popleft()
                        seen_set.discard(oldest)
                    seen_ids.append(eid)
                    seen_set.add(eid)
                yield f"data: {json.dumps(ev, default=str)}\n\n"
                if ev.get("type") == "job_state" and ev.get("state") in {
                    "completed",
                    "partial",
                    "failed",
                    "cancelled",
                }:
                    break
        finally:
            bridge_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await bridge_task
            if queue in subs:
                subs.remove(queue)


_GLOBAL_EVENT_BROKER = SemanticEventBroker()


def get_event_broker() -> SemanticEventBroker:
    return _GLOBAL_EVENT_BROKER
