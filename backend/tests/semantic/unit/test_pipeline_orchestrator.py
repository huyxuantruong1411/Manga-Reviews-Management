"""Unit & router tests for Auto-Pipeline orchestrator (`SemanticPipelineService`) and index migration."""

from __future__ import annotations

import copy
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.database.indexes import SEMANTIC_PIPELINE_INDEXES
from backend.database.migrations.m_20261207_semantic_pipeline_indexes import downgrade, upgrade
from backend.routers.semantic import router as semantic_router
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.orchestrator.pipeline_service import (
    PipelineError,
    SemanticPipelineService,
    resolve_preset_stages,
)


def _match(doc: dict[str, Any], filt: dict[str, Any] | None) -> bool:
    if not filt:
        return True
    for k, v in filt.items():
        if k == "$or" and isinstance(v, list):
            if not any(_match(doc, sub) for sub in v):
                return False
            continue
        cur = doc
        for part in k.split("."):
            if isinstance(cur, dict) and part in cur:
                cur = cur[part]
            else:
                cur = None
                break
        if isinstance(v, dict):
            if "$in" in v and cur not in v["$in"]:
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


class _FakeCollection:
    def __init__(self, name: str) -> None:
        self.name = name
        self.docs: list[dict[str, Any]] = []
        self._indexes: dict[str, dict[str, Any]] = {"_id_": {"key": [("_id", 1)]}}

    def __bool__(self) -> bool:  # Mirror PyMongo/Motor behavior
        raise NotImplementedError("Collection objects do not implement truth value testing or bool()")

    async def find_one(
        self, filt: dict[str, Any] | None = None, proj: dict[str, Any] | None = None
    ) -> dict[str, Any] | None:
        for d in self.docs:
            if _match(d, filt):
                return copy.deepcopy(d)
        return None

    def find(self, filt: dict[str, Any] | None = None, proj: dict[str, Any] | None = None) -> _FakeCursor:
        matched = [copy.deepcopy(d) for d in self.docs if _match(d, filt)]
        return _FakeCursor(matched)

    async def insert_one(self, doc: dict[str, Any]) -> SimpleNamespace:
        d = copy.deepcopy(doc)
        d.setdefault("_id", f"oid-{len(self.docs) + 1}")
        self.docs.append(d)
        return SimpleNamespace(inserted_id=d["_id"])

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
        if target is None:
            if not upsert:
                return SimpleNamespace(modified_count=0)
            target = dict(filt)
            target.setdefault("_id", f"oid-{len(self.docs) + 1}")
            self.docs.append(target)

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
        return SimpleNamespace(modified_count=1)

    async def index_information(self) -> dict[str, dict[str, Any]]:
        return dict(self._indexes)

    async def create_index(self, keys: Any, *, name: str | None = None, **kwargs: Any) -> str:
        norm = [(keys, 1)] if isinstance(keys, str) else list(keys)
        idx_name = name or "_".join(f"{k}_{v}" for k, v in norm)
        self._indexes[idx_name] = {"key": norm, **kwargs}
        return idx_name

    async def drop_index(self, name: str) -> None:
        self._indexes.pop(name, None)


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
        ):
            self.cols[cname] = _FakeCollection(cname)

    def __getitem__(self, name: str) -> _FakeCollection:
        return self.cols.setdefault(name, _FakeCollection(name))

    def __getattr__(self, name: str) -> _FakeCollection:
        if name.startswith("_"):
            raise AttributeError(name)
        return self.cols.setdefault(name, _FakeCollection(name))


def _sample_caps_stages() -> list[dict[str, str]]:
    return [
        {"key": "cur.t1_stats", "status": "ready"},
        {"key": "bun.normalize", "status": "ready"},
        {"key": "bun.assemble", "status": "ready"},
        {"key": "vis.tone_motion", "status": "ready"},
        {"key": "vis.siglip2", "status": "ready"},
        {"key": "txt.bubble_type", "status": "ready"},
        {"key": "txt.sfx", "status": "ready"},
        {"key": "cin.action_lines", "status": "ready"},
        {"key": "cin.pacing", "status": "ready"},
        {"key": "cin.shot_angle", "status": "ready"},
        {"key": "chr.gaze", "status": "not_implemented"},
        {"key": "vlm.page", "status": "disabled_by_policy"},
        {"key": "seq.coref", "status": "disabled_by_policy"},
        {"key": "seq.memory", "status": "disabled_by_policy"},
    ]


def test_resolve_preset_stages_variants() -> None:
    stages = _sample_caps_stages()
    assert resolve_preset_stages("bundle_only", stages) == ["bun.assemble"]
    assert resolve_preset_stages("fast_cpu", stages) == [
        "bun.assemble",
        "vis.tone_motion",
        "txt.bubble_type",
        "txt.sfx",
        "cin.action_lines",
        "cin.pacing",
        "cin.shot_angle",
    ]
    full_gpu = resolve_preset_stages("full_local_gpu", stages)
    assert "vis.siglip2" in full_gpu
    assert "cur.t1_stats" not in full_gpu
    assert "chr.gaze" not in full_gpu
    assert "vlm.page" not in full_gpu

    full_vlm = resolve_preset_stages("full_with_vlm", stages, vlm_backend="gemini")
    assert all(k in full_vlm for k in ("vlm.page", "seq.coref", "seq.memory"))

    assert resolve_preset_stages("custom", stages, ["vis.siglip2", "vis.siglip2", "txt.sfx"]) == [
        "vis.siglip2",
        "txt.sfx",
    ]


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.mark.anyio
async def test_pipeline_happy_path_four_phases() -> None:
    db = _FakeDb()
    await db["mangas"].insert_one({"_id": "m-rev", "title": "Reverberation"})
    sem = SemanticSettings(enabled=True, max_pages_per_job=100)
    caps_resp = SimpleNamespace(stages=[SimpleNamespace(**s) for s in _sample_caps_stages()])

    scan_mock = AsyncMock(
        return_value={
            "run_id": "cur-1",
            "state": "completed",
            "total": 3,
            "processed": 3,
            "skipped_unchanged": 0,
            "failed": 0,
            "by_status": {"ELIGIBLE": 3},
        }
    )
    preview_responses = [
        {
            "totals": {"matched": 3, "selectable": 0, "review": 0, "blocked": 0, "not_curated": 3},
            "selectable_page_uids": [],
        },
        {
            "totals": {"matched": 3, "selectable": 3, "review": 0, "blocked": 0, "not_curated": 0},
            "selectable_page_uids": ["u1", "u2", "u3"],
        },
        {
            "totals": {"matched": 3, "selectable": 3, "review": 0, "blocked": 0, "not_curated": 0},
            "selectable_page_uids": ["u1", "u2", "u3"],
            "spec_normalized": {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-rev"]}]},
        },
    ]
    preview_idx = {"i": 0}

    async def _preview(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        res = preview_responses[preview_idx["i"]]
        preview_idx["i"] += 1
        return res

    create_set_mock = AsyncMock(return_value={"set_id": "set-rev1", "name": "rev-static"})
    plan_job_mock = AsyncMock(
        return_value=SimpleNamespace(ok=True, job_id="sfjob-1", state="queued", precondition_errors=[])
    )
    job_docs = {
        "sfjob-1": {
            "job_id": "sfjob-1",
            "name": "Auto: Reverberation",
            "state": "completed",
            "progress": {"done": 21, "reused": 0, "failed": 0},
            "totals": {"units_total": 21, "units_reused": 0},
        }
    }
    run_job_mock = AsyncMock(return_value=job_docs["sfjob-1"])
    get_job_mock = AsyncMock(side_effect=lambda jid: job_docs[jid])
    create_export_mock = AsyncMock(
        return_value={
            "export_id": "exp-1",
            "records_count": 3,
            "files": [{"name": "records.parquet"}, {"name": "manifest.json"}],
        }
    )

    worker_mgr = MagicMock()
    worker_mgr.get_status = AsyncMock(return_value={"effective_running": False, "services": {"redis": True}})
    worker_mgr.start = MagicMock()

    svc = SemanticPipelineService(
        db=db,
        sem_settings=sem,
        worker_manager=worker_mgr,
        curation_factory=lambda **_kw: SimpleNamespace(scan_scope=scan_mock),
        resolver_factory=lambda **_kw: SimpleNamespace(preview=_preview),
        page_set_factory=lambda **_kw: SimpleNamespace(create_set=create_set_mock),
        planner_factory=lambda **_kw: SimpleNamespace(plan_job=plan_job_mock),
        executor_factory=lambda **_kw: SimpleNamespace(
            run_job=run_job_mock,
            get_job=get_job_mock,
            pause_job=AsyncMock(),
            resume_job=AsyncMock(),
            cancel_job=AsyncMock(),
            retry_failed_units=AsyncMock(),
        ),
        export_factory=lambda *_a, **_kw: SimpleNamespace(create_export=create_export_mock),
    )

    enqueue_mock = AsyncMock(return_value="arq-1")
    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps_resp),
    ):
        created = await svc.create_pipeline(
            {
                "manga_id": "m-rev",
                "preset": "fast_cpu",
                "auto_export": True,
                "export_format": "parquet",
                "auto_start_worker": True,
            },
            enqueue_fn=enqueue_mock,
        )

    assert created["state"] == "queued"
    assert created["manga_title"] == "Reverberation"
    assert worker_mgr.start.called
    enqueue_mock.assert_awaited_once_with("run_semantic_pipeline", created["pipeline_id"])

    finished = await svc.run_pipeline(created["pipeline_id"])
    assert finished["state"] == "completed"
    assert finished["overall_progress_pct"] == 100
    assert finished["phases"]["curation"]["state"] == "completed"
    assert finished["phases"]["page_set"]["state"] == "completed"
    assert finished["phases"]["extract"]["state"] == "completed"
    assert finished["phases"]["export"]["state"] == "completed"
    assert finished["refs"]["page_set_id"] == "set-rev1"
    assert finished["refs"]["job_ids"] == ["sfjob-1"]
    assert finished["refs"]["export_id"] == "exp-1"
    assert finished["refs"]["export_files"] == ["records.parquet", "manifest.json"]
    assert create_set_mock.await_args is not None
    create_set_args = create_set_mock.await_args.kwargs
    assert create_set_args["kind"] == "static"
    assert create_set_args["page_uids"] == ["u1", "u2", "u3"]


@pytest.mark.anyio
async def test_pipeline_skip_curation_pause_if_review_and_resume() -> None:
    db = _FakeDb()
    sem = SemanticSettings(enabled=True)
    caps_resp = SimpleNamespace(stages=[SimpleNamespace(**s) for s in _sample_caps_stages()])

    scan_mock = AsyncMock()

    async def _preview(spec: dict[str, Any], **_kw: Any) -> dict[str, Any]:
        elig_mode = (spec.get("eligibility") or {}).get("mode", "eligible_only")
        if elig_mode == "include_review":
            return {
                "totals": {"matched": 4, "selectable": 4, "review": 2, "blocked": 0, "not_curated": 0},
                "selectable_page_uids": ["u1", "u2", "u3", "u4"],
                "spec_normalized": spec,
            }
        return {
            "totals": {"matched": 4, "selectable": 2, "review": 2, "blocked": 0, "not_curated": 0},
            "selectable_page_uids": ["u1", "u2"],
            "spec_normalized": spec,
        }

    create_set_mock = AsyncMock(return_value={"set_id": "set-incl", "name": "auto-incl"})
    plan_job_mock = AsyncMock(
        return_value=SimpleNamespace(ok=True, job_id="sfjob-r1", state="completed", precondition_errors=[])
    )
    get_job_mock = AsyncMock(
        return_value={
            "job_id": "sfjob-r1",
            "name": "auto-job",
            "state": "completed",
            "progress": {"done": 0, "reused": 4, "failed": 0},
            "totals": {"units_total": 4, "units_reused": 4},
        }
    )

    svc = SemanticPipelineService(
        db=db,
        sem_settings=sem,
        curation_factory=lambda **_kw: SimpleNamespace(scan_scope=scan_mock),
        resolver_factory=lambda **_kw: SimpleNamespace(preview=_preview),
        page_set_factory=lambda **_kw: SimpleNamespace(create_set=create_set_mock),
        planner_factory=lambda **_kw: SimpleNamespace(plan_job=plan_job_mock),
        executor_factory=lambda **_kw: SimpleNamespace(run_job=AsyncMock(), get_job=get_job_mock),
        export_factory=lambda *_a, **_kw: SimpleNamespace(create_export=AsyncMock()),
    )

    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps_resp),
    ):
        created = await svc.create_pipeline(
            {
                "manga_id": "m1",
                "preset": "bundle_only",
                "review_policy": "pause_if_review",
                "review_pause_threshold": 2,
            },
            enqueue_fn=AsyncMock(return_value="arq-1"),
        )

    waiting = await svc.run_pipeline(created["pipeline_id"])
    assert scan_mock.await_count == 0  # Skipped cleanly when not_curated=0 and stale=0
    assert waiting["state"] == "waiting_review"
    assert waiting["phases"]["curation"]["state"] == "waiting_review"

    resumed = await svc.resume_pipeline(
        created["pipeline_id"],
        include_review=True,
        enqueue_fn=AsyncMock(return_value="arq-2"),
    )
    assert resumed["state"] == "queued"

    done = await svc.run_pipeline(created["pipeline_id"])
    assert done["state"] == "completed"
    assert create_set_mock.await_args is not None
    assert create_set_mock.await_args.kwargs["page_uids"] == ["u1", "u2", "u3", "u4"]


@pytest.mark.anyio
async def test_pipeline_multi_batch_vlm_and_privacy_gates() -> None:
    db = _FakeDb()
    sem = SemanticSettings(
        enabled=True,
        vlm_backend="gemini",
        vlm_allow_external_upload=True,
        vlm_max_pages_per_job=2,
        max_pages_per_job=100,
    )
    caps_resp = SimpleNamespace(stages=[SimpleNamespace(**s) for s in _sample_caps_stages()])

    svc = SemanticPipelineService(db=db, sem_settings=sem)
    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps_resp),
    ):
        with pytest.raises(PipelineError) as exc_vlm:
            await svc.create_pipeline({"manga_id": "m1", "preset": "full_with_vlm", "vlm_backend": "off"})
        assert exc_vlm.value.code == "VLM_BACKEND_REQUIRED"

        with pytest.raises(PipelineError) as exc_confirm:
            await svc.create_pipeline(
                {
                    "manga_id": "m1",
                    "preset": "full_with_vlm",
                    "vlm_backend": "gemini",
                    "external_upload_confirmed": False,
                }
            )
        assert exc_confirm.value.code == "EXTERNAL_VLM_NOT_CONFIRMED"

    batch_sizes: list[int] = []
    job_counter = {"n": 0}

    async def _preview(spec: dict[str, Any], **_kw: Any) -> dict[str, Any]:
        return {
            "totals": {"matched": 5, "selectable": 5, "review": 0, "blocked": 0, "not_curated": 0},
            "selectable_page_uids": ["p1", "p2", "p3", "p4", "p5"],
            "spec_normalized": spec,
        }

    async def _plan_job(*, selection_spec: dict[str, Any], **_kw: Any) -> SimpleNamespace:
        uids = selection_spec["includes"][0]["ids"]
        batch_sizes.append(len(uids))
        job_counter["n"] += 1
        return SimpleNamespace(ok=True, job_id=f"j-{job_counter['n']}", state="queued", precondition_errors=[])

    async def _run_job(jid: str) -> dict[str, Any]:
        return {
            "job_id": jid,
            "name": jid,
            "state": "completed",
            "progress": {"done": 2, "reused": 0, "failed": 0},
            "totals": {"units_total": 2},
        }

    batch_svc = SemanticPipelineService(
        db=db,
        sem_settings=sem,
        resolver_factory=lambda **_kw: SimpleNamespace(preview=_preview),
        page_set_factory=lambda **_kw: SimpleNamespace(
            create_set=AsyncMock(return_value={"set_id": "set-5", "name": "s5"})
        ),
        planner_factory=lambda **_kw: SimpleNamespace(plan_job=_plan_job),
        executor_factory=lambda **_kw: SimpleNamespace(run_job=_run_job, get_job=_run_job),
    )

    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps_resp),
    ):
        created = await batch_svc.create_pipeline(
            {
                "manga_id": "m1",
                "preset": "full_with_vlm",
                "vlm_backend": "gemini",
                "external_upload_confirmed": True,
                "auto_batch_vlm": True,
                "run_curation": False,
            },
            enqueue_fn=AsyncMock(return_value="arq-vlm"),
        )

    res = await batch_svc.run_pipeline(created["pipeline_id"])
    assert res["state"] == "completed"
    assert batch_sizes == [2, 2, 1]
    assert res["refs"]["job_ids"] == ["j-1", "j-2", "j-3"]


@pytest.mark.anyio
async def test_pipeline_pause_cancel_retry_and_migration() -> None:
    db = _FakeDb()
    up1 = await upgrade(db=db)
    assert up1["created"] == len(SEMANTIC_PIPELINE_INDEXES)
    assert up1["conflicts"] == []
    up2 = await upgrade(db=db)
    assert up2["existing"] == len(SEMANTIC_PIPELINE_INDEXES)
    down = await downgrade(db=db)
    assert down["dropped"] == len(SEMANTIC_PIPELINE_INDEXES)

    sem = SemanticSettings(enabled=True)
    caps_resp = SimpleNamespace(stages=[SimpleNamespace(**s) for s in _sample_caps_stages()])
    attempts = {"count": 0}

    async def _run_job_flaky(jid: str) -> dict[str, Any]:
        attempts["count"] += 1
        if attempts["count"] == 1:
            job_store[jid]["state"] = "failed"
            return {
                "job_id": jid,
                "name": jid,
                "state": "failed",
                "progress": {"done": 0, "reused": 0, "failed": 1},
                "totals": {"units_total": 1},
            }
        job_store[jid]["state"] = "completed"
        return {
            "job_id": jid,
            "name": jid,
            "state": "completed",
            "progress": {"done": 1, "reused": 0, "failed": 0},
            "totals": {"units_total": 1},
        }

    async def _preview(spec: dict[str, Any], **_kw: Any) -> dict[str, Any]:
        return {
            "totals": {"matched": 1, "selectable": 1, "review": 0, "blocked": 0, "not_curated": 0},
            "selectable_page_uids": ["p1"],
            "spec_normalized": spec,
        }

    job_store = {
        "j-retry": {
            "job_id": "j-retry",
            "name": "j-retry",
            "state": "failed",
            "progress": {"done": 0, "reused": 0, "failed": 1},
            "totals": {"units_total": 1},
        }
    }
    retry_units_mock = AsyncMock(side_effect=lambda jid: job_store[jid].update({"state": "queued"}))
    svc = SemanticPipelineService(
        db=db,
        sem_settings=sem,
        resolver_factory=lambda **_kw: SimpleNamespace(preview=_preview),
        page_set_factory=lambda **_kw: SimpleNamespace(
            create_set=AsyncMock(return_value={"set_id": "set-1", "name": "s1"})
        ),
        planner_factory=lambda **_kw: SimpleNamespace(
            plan_job=AsyncMock(
                return_value=SimpleNamespace(ok=True, job_id="j-retry", state="queued", precondition_errors=[])
            )
        ),
        executor_factory=lambda **_kw: SimpleNamespace(
            run_job=_run_job_flaky,
            get_job=AsyncMock(side_effect=lambda jid: job_store[jid]),
            retry_failed_units=retry_units_mock,
            pause_job=AsyncMock(),
            cancel_job=AsyncMock(),
        ),
    )

    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps_resp),
    ):
        created = await svc.create_pipeline(
            {"manga_id": "m1", "preset": "bundle_only", "run_curation": False},
            enqueue_fn=AsyncMock(return_value="arq-x"),
        )

    paused = await svc.pause_pipeline(created["pipeline_id"])
    assert paused["state"] == "paused"
    await svc.resume_pipeline(created["pipeline_id"], enqueue_fn=AsyncMock(return_value="arq-r"))

    failed = await svc.run_pipeline(created["pipeline_id"])
    assert failed["state"] == "failed"
    assert failed["phases"]["page_set"]["state"] == "completed"

    await svc.retry_pipeline(created["pipeline_id"], enqueue_fn=AsyncMock(return_value="arq-r2"))
    succeeded = await svc.run_pipeline(created["pipeline_id"])
    assert retry_units_mock.await_count == 1
    assert succeeded["state"] == "completed"

    # Cancel a queued pipeline cleanly
    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps_resp),
    ):
        q_pipe = await svc.create_pipeline(
            {"manga_id": "m1", "preset": "bundle_only", "run_curation": False},
            enqueue_fn=AsyncMock(return_value="arq-c"),
        )
    cancelled = await svc.cancel_pipeline(q_pipe["pipeline_id"])
    assert cancelled["state"] == "cancelled"


def test_pipeline_router_endpoints() -> None:
    app = FastAPI()
    app.include_router(semantic_router)

    fake_svc = MagicMock()
    sample_pipe = {
        "pipeline_id": "pipe-abc123",
        "name": "Auto: Reverberation",
        "state": "queued",
        "manga_id": "m1",
        "manga_ids": ["m1"],
        "manga_title": "Reverberation",
        "chapter_ids": [],
        "preset": "fast_cpu",
        "resolved_stages": ["bun.assemble"],
        "config": {},
        "refs": {
            "curation_run_id": None,
            "page_set_id": None,
            "page_set_name": None,
            "job_ids": [],
            "active_job_id": None,
            "export_id": None,
            "export_files": [],
        },
        "phases": {},
        "overall_progress_pct": 0,
        "logs": [],
        "created_at": "2026-12-07T08:00:00+00:00",
        "updated_at": "2026-12-07T08:00:00+00:00",
    }
    fake_svc.create_pipeline = AsyncMock(return_value=sample_pipe)
    fake_svc.list_pipelines = AsyncMock(return_value={"items": [sample_pipe], "total": 1})
    fake_svc.get_pipeline = AsyncMock(return_value=sample_pipe)
    fake_svc.pause_pipeline = AsyncMock(return_value={**sample_pipe, "state": "paused"})
    fake_svc.resume_pipeline = AsyncMock(return_value=sample_pipe)
    fake_svc.cancel_pipeline = AsyncMock(return_value={**sample_pipe, "state": "cancelled"})
    fake_svc.retry_pipeline = AsyncMock(return_value=sample_pipe)

    with (
        patch("backend.routers.semantic.get_db_safe", return_value=_FakeDb()),
        patch("backend.routers.semantic._pipeline_svc", return_value=fake_svc),
        patch("backend.routers.semantic.settings.semantic_enabled", True),
    ):
        client = TestClient(app)
        assert client.post("/api/semantic/pipelines", json={"manga_id": "m1", "preset": "fast_cpu"}).status_code == 202
        assert client.get("/api/semantic/pipelines").json()["total"] == 1
        assert client.get("/api/semantic/pipelines/pipe-abc123").json()["pipeline_id"] == "pipe-abc123"
        assert client.post("/api/semantic/pipelines/pipe-abc123/pause").json()["state"] == "paused"
        assert (
            client.post("/api/semantic/pipelines/pipe-abc123/resume", json={"include_review": True}).status_code == 200
        )
        assert client.post("/api/semantic/pipelines/pipe-abc123/cancel").json()["state"] == "cancelled"
        assert client.post("/api/semantic/pipelines/pipe-abc123/retry").status_code == 200


@pytest.mark.anyio
async def test_full_local_gpu_excludes_vlm_dependent_qa_stages_and_retry_prunes_stale_stages() -> None:
    from backend.services.semantic.registry.capabilities import evaluate_all_capabilities
    from backend.services.semantic.registry.model_registry import get_seed_models
    from backend.services.semantic.registry.stage_registry import get_stage_registry

    sem = SemanticSettings(enabled=True, profile="gpu6", vlm_backend="off")
    verified_models = {
        m.model_key: {"model_key": m.model_key, "status": "verified"}
        for m in get_seed_models()
        if m.license_class == "permissive"
    }
    caps = evaluate_all_capabilities(
        sem_settings=sem,
        model_records=verified_models,
        probe={"cuda": True, "vram_mb": 6144},
    )
    cap_by_key = {s.key: s for s in caps.stages}
    assert cap_by_key["qa.vlm_consistency"].requires_ok is False
    assert cap_by_key["qa.grounding"].requires_ok is False
    assert any("MISSING_REQUIRED_STAGE:vlm.page" in r for r in cap_by_key["qa.vlm_consistency"].reasons)
    assert any("MISSING_REQUIRED_STAGE:vlm.page" in r for r in cap_by_key["qa.grounding"].reasons)

    resolved_gpu = resolve_preset_stages("full_local_gpu", list(caps.stages))
    for banned in ("vlm.page", "qa.vlm_consistency", "qa.grounding", "seq.coref", "seq.memory"):
        assert banned not in resolved_gpu

    reg = get_stage_registry()
    closure = reg.dependency_closure(resolved_gpu, include_uses=False)
    for dep in closure:
        assert cap_by_key[dep].status in {"ready", "degraded"}

    # Retry on a failed pipeline that had stale VLM-dependent QA stages prunes them automatically
    db = _FakeDb()
    await db["sf_pipeline_runs"].insert_one(
        {
            "pipeline_id": "pipe-stale-qa",
            "name": "Auto: Bamboo",
            "state": "failed",
            "manga_id": "m-bamboo",
            "manga_ids": ["m-bamboo"],
            "preset": "full_local_gpu",
            "resolved_stages": ["bun.assemble", "qa.vlm_consistency", "qa.grounding"],
            "config": {"vlm_backend": "off"},
            "refs": {"curation_run_id": "cur-1", "page_set_id": "set-1"},
            "phases": {
                "curation": {"state": "completed", "progress_pct": 100},
                "page_set": {"state": "completed", "progress_pct": 100},
                "extract": {"state": "failed", "progress_pct": 0},
                "export": {"state": "pending", "progress_pct": 0},
            },
            "logs": [],
            "log_seq": 0,
        }
    )
    svc = SemanticPipelineService(db=db, sem_settings=sem)
    with patch(
        "backend.services.semantic.orchestrator.pipeline_service.evaluate_capabilities_from_db",
        new=AsyncMock(return_value=caps),
    ):
        retried = await svc.retry_pipeline("pipe-stale-qa", enqueue_fn=AsyncMock(return_value="arq-clean"))

    assert retried["state"] == "queued"
    assert retried["phases"]["curation"]["state"] == "completed"
    assert retried["phases"]["page_set"]["state"] == "completed"
    assert retried["phases"]["extract"]["state"] == "pending"
    assert "qa.vlm_consistency" not in retried["resolved_stages"]
    assert "qa.grounding" not in retried["resolved_stages"]
    assert "bun.assemble" in retried["resolved_stages"]


def test_pipeline_create_request_accepts_audit_pdf_format() -> None:
    from backend.models.semantic import PipelineCreateRequest

    req = PipelineCreateRequest(
        manga_id="m-psyren",
        auto_export=True,
        export_format="audit_pdf",
        export_coords="lmm_1000",
    )
    assert req.export_format == "audit_pdf"
    assert req.export_coords == "lmm_1000"
