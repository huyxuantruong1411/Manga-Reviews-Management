"""TDD tests for incremental curation progress, naive UTC fix, stall detection/recovery, worker cleanup & activity SSE."""

from __future__ import annotations

import copy
import io
import os
import pickle
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.models.semantic import PipelineRecoverRequest
from backend.routers.semantic import router as semantic_router
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.curation.service import CurationService
from backend.services.semantic.orchestrator.events import SemanticEventBroker
from backend.services.semantic.orchestrator.pipeline_service import SemanticPipelineService
from backend.tasks.semantic_worker import recover_stuck_chunks


def _match(doc: dict[str, Any], filt: dict[str, Any] | None) -> bool:
    if not filt:
        return True
    for k, v in filt.items():
        if k == "$or" and isinstance(v, list):
            if not any(_match(doc, sub) for sub in v):
                return False
            continue
        cur: Any = doc
        for part in k.split("."):
            if isinstance(cur, dict) and part in cur:
                cur = cur[part]
            else:
                cur = None
                break
        if isinstance(v, dict):
            if "$in" in v:
                if isinstance(cur, list):
                    if not any(x in v["$in"] for x in cur):
                        return False
                elif cur not in v["$in"]:
                    return False
            if "$lt" in v:
                if cur is None or not (cur < v["$lt"]):
                    return False
        elif cur != v:
            return False
    return True


class _FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self._docs = docs

    def sort(self, key_or_list: Any, direction: int | None = None) -> _FakeCursor:
        if isinstance(key_or_list, list) and key_or_list:
            field, d = key_or_list[0]
        else:
            field, d = str(key_or_list), (direction or 1)
        self._docs.sort(key=lambda x: str(x.get(field) or ""), reverse=(d < 0))
        return self

    def limit(self, n: int) -> _FakeCursor:
        self._docs = self._docs[:n]
        return self

    async def to_list(self, length: int = 100) -> list[dict[str, Any]]:
        return copy.deepcopy(self._docs[:length])

    def __aiter__(self):
        self._idx = 0
        return self

    async def __anext__(self):
        if self._idx >= len(self._docs):
            raise StopAsyncIteration
        item = copy.deepcopy(self._docs[self._idx])
        self._idx += 1
        return item


class _FakeCollection:
    def __init__(self, name: str) -> None:
        self.name = name
        self.docs: list[dict[str, Any]] = []

    def __bool__(self) -> bool:
        raise NotImplementedError("Collection objects do not implement truth value testing or bool()")

    async def count_documents(self, filt: dict[str, Any] | None = None) -> int:
        return sum(1 for d in self.docs if _match(d, filt))

    async def find_one(
        self, filt: dict[str, Any] | None = None, proj: dict[str, Any] | None = None
    ) -> dict[str, Any] | None:
        _ = proj
        for d in self.docs:
            if _match(d, filt):
                return copy.deepcopy(d)
        return None

    def find(self, filt: dict[str, Any] | None = None, proj: dict[str, Any] | None = None) -> _FakeCursor:
        _ = proj
        return _FakeCursor([copy.deepcopy(d) for d in self.docs if _match(d, filt)])

    async def insert_one(self, doc: dict[str, Any]) -> SimpleNamespace:
        d = copy.deepcopy(doc)
        d.setdefault("_id", f"oid-{len(self.docs) + 1}")
        self.docs.append(d)
        return SimpleNamespace(inserted_id=d["_id"])

    def _apply_update(self, target: dict[str, Any], update: dict[str, Any], *, is_insert: bool = False) -> None:
        if "$set" in update:
            for k, v in update["$set"].items():
                if "." in k:
                    parts = k.split(".")
                    node = target
                    for p in parts[:-1]:
                        node = node.setdefault(p, {})
                    node[parts[-1]] = copy.deepcopy(v)
                else:
                    target[k] = copy.deepcopy(v)
        if "$setOnInsert" in update and is_insert:
            for k, v in update["$setOnInsert"].items():
                target[k] = copy.deepcopy(v)
        if "$push" in update:
            for k, v in update["$push"].items():
                arr = target.setdefault(k, [])
                if isinstance(v, dict) and "$each" in v:
                    arr.extend(copy.deepcopy(v["$each"]))
                    if "$slice" in v and isinstance(v["$slice"], int) and v["$slice"] < 0:
                        del arr[: len(arr) + v["$slice"]]
                else:
                    arr.append(copy.deepcopy(v))

    async def update_one(
        self,
        filt: dict[str, Any],
        update: dict[str, Any],
        upsert: bool = False,
    ) -> SimpleNamespace:
        target = None
        for d in self.docs:
            if _match(d, filt):
                target = d
                break
        is_insert = False
        if target is None:
            if not upsert:
                return SimpleNamespace(modified_count=0)
            is_insert = True
            target = dict(filt)
            target.setdefault("_id", f"oid-{len(self.docs) + 1}")
            self.docs.append(target)
        self._apply_update(target, update, is_insert=is_insert)
        return SimpleNamespace(modified_count=1)

    async def update_many(self, filt: dict[str, Any], update: dict[str, Any]) -> SimpleNamespace:
        cnt = 0
        for d in self.docs:
            if _match(d, filt):
                self._apply_update(d, update, is_insert=False)
                cnt += 1
        return SimpleNamespace(modified_count=cnt)


class _FakeDb:
    def __init__(self) -> None:
        self.cols: dict[str, _FakeCollection] = {}
        for cname in (
            "mangas",
            "chapters",
            "sf_pipeline_runs",
            "sf_curation_runs",
            "sf_page_curation",
            "sf_page_sets",
            "sf_page_set_items",
            "sf_jobs",
            "sf_job_pages",
            "sf_job_chunks",
            "sf_stage_runs",
            "sf_ops_tasks",
        ):
            self.cols[cname] = _FakeCollection(cname)

    def __getitem__(self, name: str) -> _FakeCollection:
        return self.cols.setdefault(name, _FakeCollection(name))

    def __getattr__(self, name: str) -> _FakeCollection:
        if name.startswith("_"):
            raise AttributeError(name)
        return self.cols.setdefault(name, _FakeCollection(name))


class _FakeRedis:
    def __init__(self) -> None:
        self.kv: dict[str, Any] = {}
        self.zsets: dict[str, dict[bytes, float]] = {}

    async def ping(self) -> bool:
        return True

    async def get(self, key: Any) -> Any:
        k = key.decode() if isinstance(key, bytes) else str(key)
        return self.kv.get(k)

    async def set(self, key: Any, val: Any, ex: int | None = None) -> bool:
        _ = ex
        k = key.decode() if isinstance(key, bytes) else str(key)
        self.kv[k] = val
        return True

    async def delete(self, *keys: Any) -> int:
        deleted = 0
        for key in keys:
            k = key.decode() if isinstance(key, bytes) else str(key)
            if k in self.kv:
                del self.kv[k]
                deleted += 1
        return deleted

    async def keys(self, pattern: str) -> list[str]:
        import fnmatch

        return [k for k in self.kv if fnmatch.fnmatch(k, pattern)]

    async def zcard(self, key: str) -> int:
        return len(self.zsets.get(key, {}))

    async def zrem(self, key: str, *members: Any) -> int:
        zs = self.zsets.get(key, {})
        removed = 0
        for m in members:
            mb = m.encode() if isinstance(m, str) else m
            if mb in zs:
                del zs[mb]
                removed += 1
        return removed


def _make_sample_png_bytes(seed: int) -> bytes:
    img = Image.new("RGB", (600, 900), color=(245, 245, 245))
    draw = ImageDraw.Draw(img)
    draw.rectangle([40 + seed * 5, 40, 260, 420], outline=(10, 10, 10), width=4)
    draw.rectangle([280, 50, 560, 420], outline=(10, 10, 10), width=4)
    draw.rectangle([40, 450, 560, 840], outline=(10, 10, 10), width=4)
    draw.text((80, 120), f"Dialogue page {seed}", fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class _FakeMinio:
    def __init__(self, objects: dict[str, bytes]) -> None:
        self.objects = objects
        self.client = object()

    def get_object_stream(self, key: str) -> tuple[bytes, str]:
        return self.objects[key], "image/png"


@pytest.mark.anyio
async def test_curation_scan_reports_incremental_progress_and_heartbeat() -> None:
    db = _FakeDb()
    objects: dict[str, bytes] = {}
    pages = []
    for idx in range(1, 7):
        key = f"pages/m1/ch1/{idx:03d}.png"
        objects[key] = _make_sample_png_bytes(idx)
        pages.append({"page_uid": f"ch1:{idx}", "page_number": idx, "object_key": key})
    await db["chapters"].insert_one({"_id": "ch1", "manga_id": "m1", "page_count": 6, "pages": pages})

    svc = CurationService(db=db, minio_svc=_FakeMinio(objects))
    events: list[dict[str, Any]] = []

    async def _cb(payload: dict[str, Any]) -> None:
        events.append(copy.deepcopy(payload))

    with patch(
        "backend.services.semantic.curation.service.run_zeroshot_batch",
        new=AsyncMock(return_value={}),
    ):
        res = await svc.scan_scope({"manga_ids": ["m1"]}, run_id="cur-prog-1", progress_cb=_cb)
    assert res["state"] == "completed"
    assert res["processed"] == 6

    steps = {e.get("step") for e in events}
    assert "loading_images" in steps
    assert "dedup" in steps
    assert "layout_ocr_fusion" in steps
    # At least one intermediate progress update must occur before final 100%
    assert len(events) >= 4
    run_doc = await db["sf_curation_runs"].find_one({"run_id": "cur-prog-1"})
    assert run_doc is not None
    assert run_doc.get("heartbeat_at") is not None
    assert run_doc.get("current_step") == "completed"
    assert "ms_per_page" in run_doc

    # Verify cooperative cancel stops mid-scan
    cancel_calls = 0

    def _cancel_after_first() -> bool:
        nonlocal cancel_calls
        cancel_calls += 1
        return cancel_calls >= 2

    with patch(
        "backend.services.semantic.curation.service.run_zeroshot_batch",
        new=AsyncMock(return_value={}),
    ):
        res_cancel = await svc.scan_scope(
            {"manga_ids": ["m1"]},
            force=True,
            run_id="cur-cancel-1",
            cancel_check=_cancel_after_first,
        )
    assert res_cancel["state"] == "cancelled"


@pytest.mark.anyio
async def test_pipeline_serializes_naive_utc_with_timezone() -> None:
    db = _FakeDb()
    naive_start = datetime(2026, 12, 8, 4, 0, 9)
    await db["sf_pipeline_runs"].insert_one(
        {
            "pipeline_id": "pipe-tz-1",
            "name": "Auto: TZ",
            "state": "completed",
            "manga_id": "m1",
            "manga_ids": ["m1"],
            "manga_title": "TZ Manga",
            "chapter_ids": [],
            "preset": "fast_cpu",
            "resolved_stages": ["bun.assemble"],
            "config": {},
            "refs": {},
            "phases": {
                "curation": {"state": "completed", "progress_pct": 100, "started_at": naive_start},
                "page_set": {"state": "completed", "progress_pct": 100},
                "extract": {"state": "completed", "progress_pct": 100},
                "export": {"state": "skipped", "progress_pct": 100},
            },
            "overall_progress_pct": 100,
            "logs": [],
            "created_at": naive_start,
            "updated_at": naive_start,
            "started_at": naive_start,
            "finished_at": naive_start,
        }
    )
    svc = SemanticPipelineService(db=db, sem_settings=SemanticSettings(enabled=True))
    out = await svc.get_pipeline("pipe-tz-1")
    assert out["started_at"].endswith("+00:00") or out["started_at"].endswith("Z")
    assert out["phases"]["curation"]["started_at"].endswith("+00:00") or out["phases"]["curation"][
        "started_at"
    ].endswith("Z")


@pytest.mark.anyio
async def test_pipeline_stall_detection_and_recover_clears_redis_lock() -> None:
    db = _FakeDb()
    redis = _FakeRedis()
    lock_job_id = "929ce80ec0aa4533a9987c45ad542834"
    redis.kv[f"arq:in-progress:{lock_job_id}"] = b"1"
    redis.kv[f"arq:retry:{lock_job_id}"] = b"1"
    redis.kv[f"arq:job:{lock_job_id}"] = pickle.dumps(
        {"t": None, "f": "run_semantic_pipeline", "a": ("pipe-stuck-1",), "k": {}}
    )
    redis.zsets["arq:semantic"] = {lock_job_id.encode(): 1796702407683.0}

    old_hb = datetime.now(timezone.utc) - timedelta(minutes=6)
    await db["sf_curation_runs"].insert_one(
        {
            "run_id": "cur-stuck-1",
            "state": "running",
            "counts": {"total": 25, "processed": 0, "skipped_unchanged": 0, "failed": 0},
            "started_at": old_hb,
            "heartbeat_at": old_hb,
        }
    )
    await db["sf_pipeline_runs"].insert_one(
        {
            "pipeline_id": "pipe-stuck-1",
            "name": "Auto: Moshimo Tokyo",
            "state": "running",
            "manga_id": "m1",
            "manga_ids": ["m1"],
            "manga_title": "Moshimo Tokyo",
            "chapter_ids": [],
            "preset": "full_local_gpu",
            "resolved_stages": ["bun.assemble"],
            "config": {},
            "refs": {"curation_run_id": "cur-stuck-1", "job_ids": [], "active_job_id": None},
            "phases": {
                "curation": {"state": "running", "progress_pct": 0, "metrics": {}},
                "page_set": {"state": "pending", "progress_pct": 0, "metrics": {}},
                "extract": {"state": "pending", "progress_pct": 0, "metrics": {}},
                "export": {"state": "pending", "progress_pct": 0, "metrics": {}},
            },
            "overall_progress_pct": 0,
            "worker_pid": 99999999,
            "heartbeat_at": old_hb,
            "updated_at": old_hb,
            "started_at": old_hb,
            "logs": [],
        }
    )

    svc = SemanticPipelineService(db=db, sem_settings=SemanticSettings(enabled=True))
    view = await svc.get_pipeline("pipe-stuck-1")
    assert view["is_stalled"] is True
    assert view["stall_reason"]

    enqueue_mock = AsyncMock(return_value="arq-new-1")
    recovered = await svc.recover_pipeline(
        "pipe-stuck-1",
        restart=True,
        enqueue_fn=enqueue_mock,
        redis_client=redis,
    )
    assert f"arq:in-progress:{lock_job_id}" not in redis.kv
    assert f"arq:retry:{lock_job_id}" not in redis.kv
    assert lock_job_id.encode() not in redis.zsets["arq:semantic"]

    cur_after = await db["sf_curation_runs"].find_one({"run_id": "cur-stuck-1"})
    assert cur_after is not None
    assert cur_after["state"] == "failed"

    assert recovered["state"] == "queued"
    assert recovered["phases"]["curation"]["state"] == "pending"
    assert recovered["refs"].get("arq_job_id") == "arq-new-1"
    enqueue_mock.assert_awaited_once_with("run_semantic_pipeline", "pipe-stuck-1")


@pytest.mark.anyio
async def test_worker_startup_recover_stuck_chunks_cleans_orphaned_pipelines_and_locks() -> None:
    db = _FakeDb()
    redis = _FakeRedis()
    dead_jid = "deadjob123"
    redis.kv[f"arq:in-progress:{dead_jid}"] = b"1"
    redis.kv[f"arq:job:{dead_jid}"] = pickle.dumps({"f": "run_semantic_pipeline", "a": ("pipe-orphan",)})
    redis.zsets["arq:semantic"] = {dead_jid.encode(): 100.0}

    old_ts = datetime.now(timezone.utc) - timedelta(minutes=5)
    fresh_ts = datetime.now(timezone.utc)
    await db["sf_curation_runs"].insert_one(
        {"run_id": "cur-orphan", "state": "running", "started_at": old_ts, "heartbeat_at": old_ts}
    )
    await db["sf_pipeline_runs"].insert_one(
        {
            "pipeline_id": "pipe-orphan",
            "state": "running",
            "worker_pid": 99999999,
            "heartbeat_at": old_ts,
            "updated_at": old_ts,
            "refs": {"curation_run_id": "cur-orphan"},
            "phases": {"curation": {"state": "running", "progress_pct": 0}},
            "logs": [],
            "log_seq": 0,
        }
    )
    await db["sf_pipeline_runs"].insert_one(
        {
            "pipeline_id": "pipe-alive",
            "state": "running",
            "worker_pid": os.getpid(),
            "heartbeat_at": fresh_ts,
            "updated_at": fresh_ts,
            "refs": {},
            "phases": {"curation": {"state": "running", "progress_pct": 40}},
            "logs": [],
            "log_seq": 0,
        }
    )

    rep = await recover_stuck_chunks(db=db, staged_ttl_min=60, redis_client=redis)
    assert rep["recovered_pipelines"] == 1
    assert rep["recovered_curations"] == 1
    assert rep["cleared_redis_locks"] >= 1
    assert f"arq:in-progress:{dead_jid}" not in redis.kv

    orphan_after = await db["sf_pipeline_runs"].find_one({"pipeline_id": "pipe-orphan"})
    assert orphan_after is not None and orphan_after["state"] == "failed"
    cur_after = await db["sf_curation_runs"].find_one({"run_id": "cur-orphan"})
    assert cur_after is not None and cur_after["state"] == "failed"

    alive_after = await db["sf_pipeline_runs"].find_one({"pipeline_id": "pipe-alive"})
    assert alive_after is not None and alive_after["state"] == "running"


@pytest.mark.anyio
async def test_event_broker_activity_buffer_and_sse_replay() -> None:
    broker = SemanticEventBroker()
    ev = await broker.emit_activity(
        source="curation",
        level="info",
        message="Đang nạp ảnh 5/25",
        run_id="cur-1",
        step="loading_images",
        current=5,
        total=25,
    )
    recent = await broker.get_recent_activity(limit=10)
    assert any(item["id"] == ev["id"] and item["current"] == 5 for item in recent)

    frames = []
    async for chunk in broker.stream_activity_sse(once=True):
        frames.append(chunk)
    joined = "".join(frames)
    assert '"type": "snapshot"' in joined
    assert "Đang nạp ảnh 5/25" in joined


def test_activity_and_recover_router_endpoints() -> None:
    app = FastAPI()
    app.include_router(semantic_router)
    req_model = PipelineRecoverRequest(restart=True)
    assert req_model.restart is True

    fake_snapshot = {
        "worker": {"running": True, "pid": 1234},
        "active_pipelines": [],
        "active_curations": [],
        "active_jobs": [],
        "active_ops": [],
        "events": [{"id": "ev1", "source": "system", "level": "info", "message": "ok", "ts": "2026-12-08T04:00:00Z"}],
    }
    mock_pipe_svc = SimpleNamespace(
        recover_pipeline=AsyncMock(return_value={"pipeline_id": "pipe-1", "state": "queued"})
    )

    with (
        patch("backend.routers.semantic.require_semantic_enabled", return_value=None),
        patch("backend.routers.semantic.settings.semantic_enabled", True),
        patch("backend.routers.semantic.get_db_safe", return_value=_FakeDb()),
        patch("backend.routers.semantic._pipeline_svc", return_value=mock_pipe_svc),
        patch(
            "backend.routers.semantic._activity_svc",
            return_value=SimpleNamespace(get_snapshot=AsyncMock(return_value=fake_snapshot)),
        ),
    ):
        client = TestClient(app)
        snap_res = client.get("/api/semantic/activity/snapshot")
        assert snap_res.status_code == 200
        assert snap_res.json()["worker"]["pid"] == 1234

        stream_res = client.get("/api/semantic/activity/stream?once=true")
        assert stream_res.status_code == 200
        assert "text/event-stream" in stream_res.headers.get("content-type", "")

        rec_res = client.post("/api/semantic/pipelines/pipe-1/recover", json={"restart": True})
        assert rec_res.status_code == 200
        assert rec_res.json()["state"] == "queued"
        mock_pipe_svc.recover_pipeline.assert_awaited_once_with("pipe-1", restart=True)


@pytest.mark.anyio
async def test_worker_startup_recover_stuck_chunks_cleans_orphaned_jobs_and_inflight_stage_runs() -> None:
    db = _FakeDb()
    redis = _FakeRedis()
    dead_job_arq = "deadsemanticjob123"
    redis.kv[f"arq:in-progress:{dead_job_arq}"] = b"1"
    redis.kv[f"arq:job:{dead_job_arq}"] = pickle.dumps({"f": "run_semantic_job", "a": ("job-standalone-dead",)})
    redis.zsets["arq:semantic"] = {dead_job_arq.encode(): 100.0}

    old_ts = datetime.now(timezone.utc) - timedelta(minutes=10)
    fresh_ts = datetime.now(timezone.utc)
    past_lease = datetime.now(timezone.utc) - timedelta(minutes=5)
    future_lease = datetime.now(timezone.utc) + timedelta(minutes=5)

    # (a) Orphaned pipeline with active child job
    await db["sf_pipeline_runs"].insert_one(
        {
            "pipeline_id": "pipe-dead-j",
            "state": "running",
            "worker_pid": 99999999,
            "heartbeat_at": old_ts,
            "updated_at": old_ts,
            "refs": {"job_ids": ["job-child-dead"], "active_job_id": "job-child-dead"},
            "phases": {"extract": {"state": "running", "progress_pct": 10}},
            "logs": [],
            "log_seq": 0,
        }
    )
    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-child-dead",
            "name": "Child Dead Job",
            "state": "running",
            "active_stage": "bun.layout",
            "active_page_uid": "p-1",
            "heartbeat_at": old_ts,
            "started_at": old_ts,
        }
    )
    # (b) Standalone stalled running job
    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-standalone-dead",
            "name": "Standalone Dead Job",
            "state": "running",
            "worker_pid": 99999999,
            "active_stage": "txt.ocr",
            "active_page_uid": "p-2",
            "heartbeat_at": old_ts,
            "started_at": old_ts,
        }
    )
    # (c) Alive running job
    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-alive",
            "name": "Alive Job",
            "state": "running",
            "worker_pid": os.getpid(),
            "active_stage": "bun.layout",
            "active_page_uid": "p-3",
            "heartbeat_at": fresh_ts,
            "started_at": fresh_ts,
        }
    )
    # (d) Expired IN_FLIGHT stage run for dead job + active IN_FLIGHT for alive job
    await db["sf_stage_runs"].insert_one(
        {
            "job_id": "job-standalone-dead",
            "stage_key": "txt.ocr",
            "unit_id": "p-2",
            "state": "IN_FLIGHT",
            "lease_until": past_lease,
            "updated_at": old_ts,
        }
    )
    await db["sf_stage_runs"].insert_one(
        {
            "job_id": "job-alive",
            "stage_key": "bun.layout",
            "unit_id": "p-3",
            "state": "IN_FLIGHT",
            "lease_until": future_lease,
            "updated_at": fresh_ts,
        }
    )

    rep = await recover_stuck_chunks(db=db, staged_ttl_min=60, redis_client=redis)
    assert rep["recovered_jobs"] == 2
    assert rep["recovered_stage_runs"] >= 1
    assert f"arq:in-progress:{dead_job_arq}" not in redis.kv

    for dead_jid in ("job-child-dead", "job-standalone-dead"):
        jdoc = await db["sf_jobs"].find_one({"job_id": dead_jid})
        assert jdoc is not None
        assert jdoc["state"] == "failed"
        assert jdoc.get("active_stage") is None
        assert jdoc.get("worker_pid") is None
        assert jdoc.get("finished_at") is not None

    pipe_after = await db["sf_pipeline_runs"].find_one({"pipeline_id": "pipe-dead-j"})
    assert pipe_after is not None
    assert pipe_after["refs"].get("active_job_id") is None

    alive_after = await db["sf_jobs"].find_one({"job_id": "job-alive"})
    assert alive_after is not None and alive_after["state"] == "running"

    dead_sr = await db["sf_stage_runs"].find_one({"job_id": "job-standalone-dead", "unit_id": "p-2"})
    assert dead_sr is not None and dead_sr["state"] == "RETRYABLE_FAILED"
    alive_sr = await db["sf_stage_runs"].find_one({"job_id": "job-alive", "unit_id": "p-3"})
    assert alive_sr is not None and alive_sr["state"] == "IN_FLIGHT"


@pytest.mark.anyio
async def test_executor_cancel_job_force_cancels_stalled_running_job_and_keeps_cooperative_for_live() -> None:
    from backend.services.semantic.orchestrator.executor import SemanticJobExecutor

    db = _FakeDb()
    old_ts = datetime.now(timezone.utc) - timedelta(minutes=10)
    fresh_ts = datetime.now(timezone.utc)

    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-stalled",
            "state": "running",
            "worker_pid": 99999999,
            "active_stage": "bun.layout",
            "active_page_uid": "p-1",
            "heartbeat_at": old_ts,
            "started_at": old_ts,
        }
    )
    await db["sf_job_chunks"].insert_one(
        {"job_id": "job-stalled", "chunk_id": "c-1", "state": "running", "worker_id": "w-dead"}
    )
    await db["sf_stage_runs"].insert_one(
        {"job_id": "job-stalled", "stage_key": "bun.layout", "unit_id": "p-1", "state": "IN_FLIGHT"}
    )

    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-live",
            "state": "running",
            "worker_pid": os.getpid(),
            "active_stage": "bun.layout",
            "active_page_uid": "p-2",
            "heartbeat_at": fresh_ts,
            "started_at": fresh_ts,
        }
    )

    executor = SemanticJobExecutor(db=db, minio_svc=_FakeMinio({}))
    res_stalled = await executor.cancel_job("job-stalled")
    assert res_stalled["state"] == "cancelled"
    assert res_stalled.get("finished_at") is not None
    assert res_stalled.get("active_stage") is None
    assert res_stalled.get("worker_pid") is None
    chk = await db["sf_job_chunks"].find_one({"chunk_id": "c-1"})
    assert chk is not None and chk["state"] == "cancelled"
    sr = await db["sf_stage_runs"].find_one({"job_id": "job-stalled"})
    assert sr is not None and sr["state"] == "FAILED"

    # Live healthy running job stays cooperative unless force=True
    res_live = await executor.cancel_job("job-live")
    assert res_live["state"] == "running"
    assert res_live["cancel_requested"] is True

    res_live_forced = await executor.cancel_job("job-live", force=True)
    assert res_live_forced["state"] == "cancelled"


@pytest.mark.anyio
async def test_executor_retry_recovers_stalled_job_and_blocks_live_running_job() -> None:
    from backend.services.semantic.orchestrator.executor import JobStateError, SemanticJobExecutor

    db = _FakeDb()
    old_ts = datetime.now(timezone.utc) - timedelta(minutes=10)
    fresh_ts = datetime.now(timezone.utc)

    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-retry-stalled",
            "state": "running",
            "worker_pid": 99999999,
            "active_stage": "bun.layout",
            "active_page_uid": "p-1",
            "error": "previous crash",
            "heartbeat_at": old_ts,
            "started_at": old_ts,
        }
    )
    await db["sf_job_chunks"].insert_one(
        {"job_id": "job-retry-stalled", "chunk_id": "c-r1", "state": "running", "worker_id": "w-dead"}
    )
    await db["sf_stage_runs"].insert_one(
        {"job_id": "job-retry-stalled", "stage_key": "bun.layout", "unit_id": "p-1", "state": "IN_FLIGHT"}
    )
    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-retry-live",
            "state": "running",
            "worker_pid": os.getpid(),
            "heartbeat_at": fresh_ts,
            "started_at": fresh_ts,
        }
    )

    executor = SemanticJobExecutor(db=db, minio_svc=_FakeMinio({}))
    with pytest.raises(JobStateError):
        await executor.retry_failed_units("job-retry-live")

    retried = await executor.retry_failed_units("job-retry-stalled")
    assert retried["state"] == "queued"
    assert retried.get("worker_pid") is None
    assert retried.get("active_stage") is None
    assert retried.get("error") is None
    chk = await db["sf_job_chunks"].find_one({"chunk_id": "c-r1"})
    assert chk is not None and chk["state"] == "queued"
    sr = await db["sf_stage_runs"].find_one({"job_id": "job-retry-stalled"})
    assert sr is not None and sr["state"] == "PENDING"


@pytest.mark.anyio
async def test_activity_service_annotates_stalled_active_jobs() -> None:
    from backend.services.semantic.activity_service import SemanticActivityService

    db = _FakeDb()
    old_ts = datetime.now(timezone.utc) - timedelta(minutes=8)
    fresh_ts = datetime.now(timezone.utc)

    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-act-stale",
            "name": "Stale Job",
            "state": "running",
            "heartbeat_at": old_ts,
            "started_at": old_ts,
            "created_at": old_ts,
        }
    )
    await db["sf_jobs"].insert_one(
        {
            "job_id": "job-act-live",
            "name": "Live Job",
            "state": "running",
            "worker_pid": os.getpid(),
            "heartbeat_at": fresh_ts,
            "started_at": fresh_ts,
            "created_at": fresh_ts,
        }
    )

    fake_wm = SimpleNamespace(get_status=AsyncMock(return_value={"running": True, "effective_running": True}))
    svc = SemanticActivityService(db=db, sem_settings=SemanticSettings(enabled=True), worker_manager=fake_wm)
    snap = await svc.get_snapshot(event_limit=10)
    by_id = {j["job_id"]: j for j in snap["active_jobs"]}
    assert by_id["job-act-stale"]["is_stalled"] is True
    assert by_id["job-act-stale"]["stall_reason"]
    assert by_id["job-act-stale"]["seconds_since_heartbeat"] >= 180
    assert by_id["job-act-stale"]["heartbeat_at"].endswith("+00:00") or by_id["job-act-stale"]["heartbeat_at"].endswith(
        "Z"
    )
    assert by_id["job-act-live"]["is_stalled"] is False
