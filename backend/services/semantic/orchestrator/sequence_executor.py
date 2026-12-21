"""Chapter-level SequenceExecutor with context policies & idempotent resume (`02 §5`, `07C §1`, `SF-500`)."""

from __future__ import annotations

import hashlib
from typing import Any, Sequence

from bson import ObjectId

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.registry.model_registry import load_model_records
from backend.services.semantic.registry.stage_registry import StageRegistry, get_stage_registry
from backend.services.semantic.selection.context_policy import expand_sequence_context_pages
from backend.services.semantic.stages.base import ExecutionUnit, UnitFailure, UnitResult, get_stage_runner
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.feature_store import FeatureStore
from backend.services.semantic.store.idempotency import compute_config_hash, compute_idempotency_key


def _map_policy_name(policy: str) -> str:
    norm = (policy or "window").strip().lower()
    if norm in {"selected_only", "none"}:
        return "none"
    if norm in {"chapter", "full_chapter"}:
        return "full_chapter"
    return "window"


class SequenceExecutor:
    """Executes `scope == 'sequence'` stages across eligible ordered chapter/window pages."""

    def __init__(
        self,
        *,
        db: Any,
        feature_store: FeatureStore,
        registry: StageRegistry | None = None,
        sem_settings: SemanticSettings | None = None,
        vlm_backend: Any | None = None,
        vector_store: Any | None = None,
    ) -> None:
        self.db = db
        self.feature_store = feature_store
        self.reg = registry or get_stage_registry()
        self.sem = sem_settings or get_semantic_settings()
        self.vlm_backend = vlm_backend
        self.vector_store = vector_store

    async def _compute_context_complete(
        self,
        *,
        chapter_id: str,
        selected_uids: Sequence[str],
        expanded_uids: list[str],
        policy: str,
        window: int,
    ) -> bool:
        chapters_col = get_collection(self.db, "chapters")
        if chapters_col is None:
            return True
        q: dict[str, Any] = {"_id": ObjectId(chapter_id) if ObjectId.is_valid(chapter_id) else chapter_id}
        ch = await chapters_col.find_one(q)
        if ch is None:
            ch = await chapters_col.find_one({"_id": chapter_id})
        if ch is None:
            return True

        ordered = sorted(
            [p for p in (ch.get("pages") or []) if isinstance(p, dict)],
            key=lambda x: int(x.get("page_number", 0) or 0),
        )
        all_uids = [
            str(p.get("page_uid") or f"{chapter_id}:{p.get('page_number', i + 1)}") for i, p in enumerate(ordered)
        ]
        exp_set = set(expanded_uids)

        norm_policy = _map_policy_name(policy)
        if norm_policy == "full_chapter":
            return all(u in exp_set for u in all_uids)
        if norm_policy == "none":
            return len(expanded_uids) == len(all_uids)

        sel_set = set(selected_uids)
        for idx, u in enumerate(all_uids):
            if u not in sel_set:
                continue
            lo = max(0, idx - max(0, window))
            hi = min(len(all_uids) - 1, idx + max(0, window))
            for j in range(lo, hi + 1):
                if all_uids[j] not in exp_set:
                    return False
        return True

    async def _load_sequence_inputs(
        self,
        *,
        chapter_id: str,
        sequence_uids: list[str],
        stage_keys: list[str],
    ) -> tuple[dict[str, str], dict[str, Any]]:
        heads_col = get_collection(self.db, "sf_feature_heads")
        features_col = get_collection(self.db, "sf_features")
        idem_map: dict[str, str] = {}
        per_stage_per_page: dict[str, dict[str, Any]] = {sk: {} for sk in stage_keys}
        if heads_col is None or features_col is None or not stage_keys:
            return idem_map, per_stage_per_page

        for sk in stage_keys:
            # Check sequence-level upstream first (`seq.reid`, `seq.scene`, `seq.coref`)
            is_seq = self.reg.has(sk) and self.reg.get(sk).scope == "sequence"
            if is_seq:
                h = await heads_col.find_one({"subject_type": "sequence", "subject_id": chapter_id, "stage_key": sk})
                if h is not None and h.get("feature_id") is not None:
                    fdoc = await features_col.find_one({"_id": h["feature_id"]})
                    if fdoc is not None and fdoc.get("publish_state") == "published":
                        idem_map[sk] = str(fdoc["idempotency_key"])
                        per_stage_per_page[sk] = dict(fdoc.get("payload") or {})
                continue

            sub_hashes: list[str] = []
            for uid in sequence_uids:
                h = await heads_col.find_one({"subject_type": "page", "subject_id": uid, "stage_key": sk})
                if h is None or h.get("feature_id") is None:
                    continue
                fdoc = await features_col.find_one({"_id": h["feature_id"]})
                if fdoc is None or fdoc.get("publish_state") != "published":
                    continue
                sub_hashes.append(f"{uid}:{fdoc['idempotency_key']}")
                pdata = dict(fdoc.get("payload") or {})
                if fdoc.get("vector_refs"):
                    pdata["_vector_refs"] = list(fdoc.get("vector_refs") or [])
                per_stage_per_page[sk][uid] = pdata
            if sub_hashes:
                idem_map[sk] = hashlib.sha256("|".join(sub_hashes).encode("utf-8")).hexdigest()

        return idem_map, per_stage_per_page

    async def run_sequence_stage(
        self,
        *,
        stage_key: str,
        manga_id: str,
        chapter_id: str,
        selected_page_uids: list[str],
        context_policy: str = "window",
        context_window: int = 2,
        include_review: bool = False,
        config: dict[str, Any] | None = None,
        job_id: str = "seq-adhoc",
        force: bool = False,
    ) -> dict[str, Any]:
        """Expand context, verify idempotency, execute sequence stage, and commit feature head."""
        mapped_policy = _map_policy_name(context_policy)
        expanded = await expand_sequence_context_pages(
            self.db,
            selected_page_uids,
            policy=mapped_policy,
            window=context_window,
            include_review=include_review,
        )
        seq_rows = [r for r in expanded if str(r.get("chapter_id") or "") == chapter_id]
        if not seq_rows:
            seq_rows = list(expanded)
        seq_uids = [str(r["page_uid"]) for r in seq_rows]

        context_complete = await self._compute_context_complete(
            chapter_id=chapter_id,
            selected_uids=selected_page_uids,
            expanded_uids=seq_uids,
            policy=context_policy,
            window=context_window,
        )

        spec = self.reg.get(stage_key) if self.reg.has(stage_key) else None
        dep_keys = list(dict.fromkeys((spec.requires if spec else []) + (spec.uses if spec else [])))
        up_idems, up_payloads = await self._load_sequence_inputs(
            chapter_id=chapter_id,
            sequence_uids=seq_uids,
            stage_keys=dep_keys,
        )

        seq_digest = hashlib.sha256("|".join(seq_uids).encode("utf-8")).hexdigest()
        cfg = dict(config or {})
        cfg_hash = compute_config_hash(
            {**cfg, "_context_policy": context_policy, "_context_window": context_window, "_seq_digest": seq_digest},
            {"context_complete": context_complete},
        )
        stage_version = spec.version if spec else "1.0.0"
        idem_key = compute_idempotency_key(
            subject_digest=seq_digest,
            stage_key=stage_key,
            stage_version=stage_version,
            config_hash=cfg_hash,
            upstream_keys=up_idems,
            weights_sha256=[],
        )

        heads_col = get_collection(self.db, "sf_feature_heads")
        if not force and heads_col is not None:
            head = await heads_col.find_one(
                {"subject_type": "sequence", "subject_id": chapter_id, "stage_key": stage_key}
            )
            if head is not None and head.get("idempotency_key") == idem_key:
                return {
                    "ok": True,
                    "reused": True,
                    "stage_key": stage_key,
                    "chapter_id": chapter_id,
                    "sequence_pages": seq_uids,
                    "context_complete": context_complete,
                    "idempotency_key": idem_key,
                    "feature_id": str(head.get("feature_id") or ""),
                }

        runner = get_stage_runner(stage_key)
        if runner is None:
            raise ValueError(f"Sequence stage runner '{stage_key}' is not registered")

        unit = ExecutionUnit(
            unit_id=chapter_id,
            page_uid=None,
            manga_id=manga_id,
            chapter_id=chapter_id,
            content_sha256=seq_digest,
            inputs=up_payloads,
            context={
                "sequence_pages": seq_rows,
                "context_policy": context_policy,
                "context_window": context_window,
                "context_complete": context_complete,
            },
            idempotency_key=idem_key,
        )
        ctx = {
            "db": self.db,
            "feature_store": self.feature_store,
            "vector_store": self.vector_store,
            "sem_settings": self.sem,
            "vlm_backend": self.vlm_backend,
            "config": cfg,
            "job_id": job_id,
        }

        out: UnitResult | UnitFailure | None = None
        async for yielded in runner.run([unit], ctx):
            out = yielded
            break

        if isinstance(out, UnitFailure) or out is None:
            code = out.code if isinstance(out, UnitFailure) else "EMPTY_STAGE_OUTPUT"
            msg = out.message if isinstance(out, UnitFailure) else "Sequence stage produced no result"
            raise RuntimeError(f"{code}: {msg}")

        model_records = await load_model_records(self.db)
        used_models: list[dict[str, Any]] = []
        seen_mkeys: set[str] = set()
        candidate_mkeys: list[str] = list(spec.model_keys) if spec else []
        payload_model_key = (out.payload.get("model") or {}).get("model_key") if isinstance(out.payload, dict) else None
        if isinstance(payload_model_key, str) and payload_model_key.strip():
            candidate_mkeys.append(payload_model_key.strip())
        for mk in candidate_mkeys:
            if mk in seen_mkeys:
                continue
            mrec = model_records.get(mk)
            if isinstance(mrec, dict):
                seen_mkeys.add(mk)
                used_models.append(
                    {
                        "model_key": mk,
                        "weights_sha256": str(mrec.get("weights_sha256") or ""),
                        "license_class": str(mrec.get("license_class") or "permissive"),
                    }
                )

        used_weights = sorted(str(m["weights_sha256"]) for m in used_models if m.get("weights_sha256"))
        saved = await self.feature_store.commit_feature(
            unit_type="sequence",
            subject_id=chapter_id,
            subject_digest=seq_digest,
            page_uid=None,
            manga_id=manga_id,
            chapter_id=chapter_id,
            stage_key=stage_key,
            stage_version=stage_version,
            idempotency_key=idem_key,
            result=out,
            config=cfg,
            config_hash=cfg_hash,
            upstream=up_idems,
            models=used_models,
            provenance={
                "stage_version": stage_version,
                "weights_sha256": used_weights,
            },
            run_meta={"job_id": job_id},
            stage_validator=runner.validate if hasattr(runner, "validate") else None,
            sequence_pages=seq_uids,
            context_complete=context_complete,
            target_publish_state="published",
        )
        return {
            "ok": True,
            "reused": False,
            "stage_key": stage_key,
            "chapter_id": chapter_id,
            "sequence_pages": seq_uids,
            "context_complete": context_complete,
            "idempotency_key": idem_key,
            "feature_id": str(saved["_id"]),
            "payload": saved.get("payload"),
        }
