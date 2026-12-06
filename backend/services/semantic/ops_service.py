"""Allowlisted GUI-triggered administrative & diagnostic operations runner."""

from __future__ import annotations

import asyncio
from collections import deque
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.evaluation.splits import select_evaluation_docs
from backend.services.semantic.registry.model_manager import ModelManager
from backend.services.semantic.store.artifact_store import get_collection

ALLOWED_OPS_KINDS: frozenset[str] = frozenset(
    {
        "model_install",
        "model_verify",
        "probe_env",
        "check_consistency",
        "report_readiness",
        "pilot_vlm",
        "bench_warm_session",
        "eval_release",
        "eval_canary",
        "train_linear_heads",
    }
)


class SemanticOpsRunner:
    """Executes fixed, allowlisted diagnostic/model/benchmark tasks asynchronously for the GUI."""

    def __init__(self, *, max_history: int = 50) -> None:
        self._order: deque[str] = deque(maxlen=max_history)
        self._tasks: dict[str, dict[str, Any]] = {}
        self._async_tasks: dict[str, asyncio.Task[Any]] = {}

    def list_tasks(self, limit: int = 30) -> list[dict[str, Any]]:
        ids = list(self._order)[-limit:]
        ids.reverse()
        return [dict(self._tasks[tid]) for tid in ids if tid in self._tasks]

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        rec = self._tasks.get(task_id)
        return dict(rec) if rec is not None else None

    async def wait_task(self, task_id: str, timeout_s: float = 30.0) -> dict[str, Any]:
        fut = self._async_tasks.get(task_id)
        if fut is not None and not fut.done():
            await asyncio.wait_for(asyncio.shield(fut), timeout=timeout_s)
        rec = self.get_task(task_id)
        if rec is None:
            raise KeyError(task_id)
        return rec

    async def start_task(
        self,
        kind: str,
        params: dict[str, Any] | None = None,
        *,
        db: Any | None = None,
        sem_settings: SemanticSettings | None = None,
    ) -> dict[str, Any]:
        if kind not in ALLOWED_OPS_KINDS:
            raise ValueError(f"Unsupported ops task kind: '{kind}'")
        clean_params = dict(params or {})
        tid = f"ops-{uuid4().hex[:12]}"
        now = datetime.now(timezone.utc).isoformat()
        rec: dict[str, Any] = {
            "task_id": tid,
            "kind": kind,
            "params": clean_params,
            "state": "queued",
            "created_at": now,
            "started_at": None,
            "finished_at": None,
            "result": None,
            "error": None,
        }
        if len(self._order) == self._order.maxlen and self._order:
            evicted = self._order.popleft()
            self._tasks.pop(evicted, None)
            self._async_tasks.pop(evicted, None)
        self._order.append(tid)
        self._tasks[tid] = rec

        sem = sem_settings or get_semantic_settings()
        task = asyncio.create_task(self._execute(tid, kind, clean_params, db=db, sem=sem))
        self._async_tasks[tid] = task
        return dict(rec)

    async def _execute(
        self,
        tid: str,
        kind: str,
        params: dict[str, Any],
        *,
        db: Any | None,
        sem: SemanticSettings,
    ) -> None:
        rec = self._tasks[tid]
        rec["state"] = "running"
        rec["started_at"] = datetime.now(timezone.utc).isoformat()
        try:
            res = await self._dispatch(kind, params, db=db, sem=sem)
            rec["result"] = res
            rec["state"] = "succeeded"
        except Exception as exc:
            rec["error"] = f"{type(exc).__name__}: {exc}"
            rec["state"] = "failed"
        finally:
            rec["finished_at"] = datetime.now(timezone.utc).isoformat()

    async def _dispatch(
        self,
        kind: str,
        params: dict[str, Any],
        *,
        db: Any | None,
        sem: SemanticSettings,
    ) -> dict[str, Any]:
        if kind == "model_install":
            mkey = str(params.get("model_key") or "").strip()
            ack = bool(params.get("acknowledge_license", False))
            mgr = ModelManager(sem_settings=sem, db=db)
            manifest = await mgr.install_model(mkey, acknowledge_license=ack)
            return {
                "model_key": mkey,
                "status": manifest.get("status"),
                "revision": manifest.get("revision"),
                "weights_sha256": manifest.get("weights_sha256"),
                "file_count": len(manifest.get("files") or []),
            }

        if kind == "model_verify":
            mkey = str(params.get("model_key") or "").strip()
            verify_hashes = bool(params.get("verify_file_hashes", True))
            mgr = ModelManager(sem_settings=sem, db=db)
            manifest = await asyncio.to_thread(mgr.verify_local_model, mkey, verify_file_hashes=verify_hashes)
            return {
                "model_key": mkey,
                "status": manifest.get("status"),
                "revision": manifest.get("revision"),
                "weights_sha256": manifest.get("weights_sha256"),
                "verified_at": manifest.get("verified_at"),
            }

        if kind == "probe_env":
            from scripts.semantic.probe_env import collect_probe

            return await asyncio.to_thread(collect_probe)

        if kind == "check_consistency":
            from scripts.semantic.check_consistency import run_consistency_checks

            errs, counts = await asyncio.to_thread(run_consistency_checks)
            return {"ok": len(errs) == 0, "errors": errs, "counts": counts}

        if kind == "report_readiness":
            from backend.services.semantic.registry.capabilities import evaluate_capabilities_from_db

            caps = await evaluate_capabilities_from_db(db, sem_settings=sem)
            ready = sum(1 for s in caps.stages if s.status == "ready")
            degraded = sum(1 for s in caps.stages if s.status == "degraded")
            unavailable = sum(1 for s in caps.stages if s.status == "unavailable")
            return {
                "profile": caps.profile,
                "total_stages": len(caps.stages),
                "ready": ready,
                "degraded": degraded,
                "unavailable": unavailable,
                "warnings": caps.warnings,
            }

        if kind == "pilot_vlm":
            import argparse

            from scripts.semantic.pilot_vlm import _run_pilot

            backend_name = str(params.get("backend") or "fake")
            if backend_name not in {"fake", "ollama", "gemini"}:
                raise ValueError(f"Unsupported pilot_vlm backend '{backend_name}'")
            allow_ext = bool(params.get("allow_external_upload", False))
            if backend_name == "gemini" and not (allow_ext and sem.vlm_allow_external_upload):
                raise ValueError("Gemini pilot requires both VLM external upload policy enabled and explicit confirm.")
            ns = argparse.Namespace(
                backend=backend_name,
                pages=min(50, max(1, int(params.get("pages", 10)))),
                allow_external_upload=allow_ext,
                out="",
            )
            return await _run_pilot(ns)

        if kind == "bench_warm_session":
            import argparse

            from scripts.semantic.bench_warm_session import _main_async

            ns = argparse.Namespace(
                stages=str(params.get("stages") or "txt.embed,cin.depth"),
                chunks=min(6, max(2, int(params.get("chunks", 3)))),
                out="",
            )
            return await _main_async(ns)

        if kind in {"eval_release", "eval_canary"}:
            col = get_collection(db, "sf_golden_labels")
            labels = await col.find({}).to_list(20000) if col is not None else []
            eval_docs = select_evaluation_docs(labels)
            return {
                "gate": kind,
                "total_golden_labels": len(labels),
                "evaluation_labels": len(eval_docs),
                "status": "ready_for_baseline" if eval_docs else "awaiting_golden_labels",
                "minimum_recommended": 60 if kind == "eval_canary" else 300,
            }

        if kind == "train_linear_heads":
            from scripts.semantic.train_linear_heads import train_linear_head

            head_name = str(params.get("head_name") or "shot_angle")
            col = get_collection(db, "sf_golden_labels")
            docs = await col.find({"label_level": "L1"}).to_list(5000) if col is not None else []
            embeddings: list[list[float]] = []
            y_labels: list[str] = []
            for d in docs:
                payload = d.get("payload") or {}
                emb = payload.get("embedding")
                lbl = payload.get(head_name)
                if isinstance(emb, list) and emb and lbl is not None:
                    embeddings.append([float(x) for x in emb])
                    y_labels.append(str(lbl))
            return await asyncio.to_thread(
                train_linear_head,
                embeddings=embeddings,
                labels=y_labels,
                head_name=head_name,
                min_human_labels=300,
            )

        raise ValueError(f"Unhandled ops kind: '{kind}'")


semantic_ops_runner = SemanticOpsRunner()
