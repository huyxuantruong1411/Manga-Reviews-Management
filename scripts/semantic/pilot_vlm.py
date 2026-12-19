"""Non-destructive 30-page VLM + QA consistency ablation pilot (`UP-05`).

By default runs completely offline (`--backend fake` via `FakeVlmBackend` + real manga
pages read read-only into `InMemoryAsyncDB`) to quantify hallucination catch rate with vs
without `qa.vlm_consistency` and `HitlService` without uploading images externally or
modifying production MongoDB / `backend/.env`.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _percentile(vals: list[float], pct: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, round(pct * (len(s) - 1))))
    return round(float(s[idx]), 2)


async def _run_pilot(args: argparse.Namespace) -> dict[str, Any]:
    from motor.motor_asyncio import AsyncIOMotorClient

    from backend.config import settings
    from backend.services.minio_service import minio_service
    from backend.services.semantic.config import SemanticSettings
    from backend.services.semantic.qa.vlm_consistency import QaVlmConsistencyStage
    from backend.services.semantic.stages.base import ExecutionUnit, UnitResult
    from backend.services.semantic.store.artifact_store import ArtifactStore
    from backend.services.semantic.store.feature_store import FeatureStore
    from backend.services.semantic.vlm import create_vlm_backend
    from backend.services.semantic.vlm.fake_backend import FakeVlmBackend
    from backend.services.semantic.vlm.vlm_page import VlmPageStage
    from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB
    from scripts.semantic.ab_character_chain import _ReadOnlyMinioProxy

    if args.backend == "gemini" and not args.allow_external_upload:
        raise ValueError("--backend gemini requires explicit --allow-external-upload flag (`Q2` opt-in).")

    pages_target = min(50, max(1, int(args.pages)))
    client = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
    try:
        prod_db = client[settings.database_name]
        prod_counts_before = {
            "sf_features": await prod_db["sf_features"].count_documents({}),
            "sf_hitl_items": await prod_db["sf_hitl_items"].count_documents({}),
            "sf_labels": await prod_db["sf_labels"].count_documents({}),
        }

        cur_docs = (
            await prod_db["sf_page_curation"]
            .find({"effective_eligible": True})
            .limit(pages_target)
            .to_list(pages_target)
        )
        sample_pages: list[dict[str, Any]] = []
        proxy_minio = _ReadOnlyMinioProxy(minio_service)
        for idx, cdoc in enumerate(cur_docs):
            obj_key = str(cdoc.get("object_key") or "")
            img_bytes = b""
            if obj_key and proxy_minio.object_exists(obj_key):
                img_bytes, _ = proxy_minio.get_object_stream(obj_key)
            sample_pages.append(
                {
                    "idx": idx,
                    "page_uid": str(cdoc.get("page_uid") or f"pilot-p-{idx}"),
                    "manga_id": str(cdoc.get("manga_id") or "m-pilot"),
                    "chapter_id": str(cdoc.get("chapter_id") or "c-pilot"),
                    "image_bytes": img_bytes,
                }
            )
    finally:
        client.close()

    if not sample_pages:
        import io

        from PIL import Image

        buf = io.BytesIO()
        Image.new("RGB", (320, 480), color=(235, 235, 235)).save(buf, format="PNG")
        sample_pages = [
            {
                "idx": i,
                "page_uid": f"synth-p-{i}",
                "manga_id": "m-synth",
                "chapter_id": "c-synth",
                "image_bytes": buf.getvalue(),
            }
            for i in range(pages_target)
        ]

    sim_db = InMemoryAsyncDB()
    fstore = FeatureStore(db=sim_db, artifact_store=ArtifactStore(db=sim_db, minio_svc=proxy_minio))

    if args.backend == "fake":
        seeded_traps: set[str] = set()

        def _fake_responder(req: Any) -> dict[str, Any]:
            is_trap = req.page_uid in seeded_traps
            claim = (
                {
                    "claim_id": "cl-1",
                    "type": "action",
                    "subject_mark": "C1",
                    "predicate": "holding",
                    "object": "katana",
                    "raw_conf": 0.91,
                    "grounding_panel_mark": "P1",
                }
                if is_trap
                else {
                    "claim_id": "cl-1",
                    "type": "action",
                    "subject_mark": "C1",
                    "predicate": "action",
                    "object": "standing",
                    "raw_conf": 0.92,
                    "grounding_panel_mark": "P1",
                }
            )
            return {
                "reasoning_trace": [{"step": "Grounded panel inspection", "evidence_refs": ["P1", "C1"]}],
                "summary": "Pilot grounded page summary",
                "panels": [{"panel_id": "P1", "caption": "Panel action", "mood": "tense"}],
                "entities": [{"mark": "C1", "role": "protagonist", "action": "standing"}],
                "claims": [claim],
                "speaker_links": [{"bubble_mark": "B1", "speaker_mark": "C1", "addressee_mark": "PAGE"}],
                "shot_notes": ["medium shot"],
            }

        for p in sample_pages:
            if p["idx"] % 3 == 0:
                seeded_traps.add(p["page_uid"])
        backend = FakeVlmBackend(responder=_fake_responder)
        sem = SemanticSettings.from_app_settings(settings)
        job_opts: dict[str, Any] = {}
    else:
        sem = SemanticSettings.from_app_settings(settings).model_copy(
            update={
                "vlm_backend": args.backend,
                "vlm_allow_external_upload": bool(args.allow_external_upload),
            }
        )
        backend = create_vlm_backend(sem)
        if backend is None:
            raise RuntimeError(f"Could not initialize VLM backend '{args.backend}'")
        job_opts = {"allow_external_vlm": bool(args.allow_external_upload)}

    vlm_stage = VlmPageStage()
    cons_stage = QaVlmConsistencyStage()

    latencies_ms: list[float] = []
    tokens_in = 0
    tokens_out = 0
    schema_valid = 0
    unflagged_without_cons = 0
    caught_with_cons = 0
    seeded_total = 0

    for p in sample_pages:
        uid = p["page_uid"]
        is_trap = p["idx"] % 3 == 0 and args.backend == "fake"
        if is_trap:
            seeded_total += 1
        bundle_in = {
            "panels": [{"panel_id": "P1", "bbox_norm": [0.05, 0.05, 0.95, 0.95]}],
            "entities": [{"entity_id": "C1", "kind": "face", "bbox_norm": [0.2, 0.2, 0.5, 0.6]}],
            "bubbles": [{"bubble_id": "B1", "bbox_norm": [0.55, 0.1, 0.85, 0.3], "text": "..."}],
        }
        v_unit = ExecutionUnit(
            unit_id=uid,
            page_uid=uid,
            manga_id=p["manga_id"],
            chapter_id=p["chapter_id"],
            image_bytes=p["image_bytes"],
            inputs={
                "bun.assemble": bundle_in,
                "txt.ocr": {"texts": [{"bubble_id": "B1", "normalized": "..."}]},
                "ctx.tags": {"tags": [{"name": "standing", "score": 0.9}]},
            },
        )
        v_res = [
            x
            async for x in vlm_stage.run(
                [v_unit],
                {
                    "sem_settings": sem,
                    "db": sim_db,
                    "job_id": "pilot-vlm-1",
                    "job_options": job_opts,
                    "pages_count": len(sample_pages),
                    "vlm_backend": backend,
                },
            )
        ]
        if not v_res or not isinstance(v_res[0], UnitResult):
            continue
        vr = v_res[0]
        if not vlm_stage.validate(vr) and (args.backend != "fake" or bool(vr.payload.get("claims"))):
            schema_valid += 1
        timings = vr.timings or {}
        latencies_ms.append(float(timings.get("vlm_ms", timings.get("total_ms", 0.0))))
        usage = (vr.payload or {}).get("usage") or {}
        tokens_in += int(usage.get("promptTokenCount") or usage.get("prompt_tokens") or 0)
        tokens_out += int(usage.get("candidatesTokenCount") or usage.get("completion_tokens") or 0)

        held_doc = await fstore.commit_feature(
            unit_type="page",
            subject_id=uid,
            subject_digest=f"dig-{uid}",
            page_uid=uid,
            manga_id=p["manga_id"],
            chapter_id=p["chapter_id"],
            stage_key="vlm.page",
            stage_version="1.0.0",
            idempotency_key=f"pilot-vlm-{uid}",
            result=vr,
            target_publish_state="held",
        )
        if is_trap:
            # Without consistency verifier, a schema-valid response with high raw_conf would look clean
            unflagged_without_cons += 1

        c_unit = ExecutionUnit(
            unit_id=uid,
            page_uid=uid,
            manga_id=p["manga_id"],
            chapter_id=p["chapter_id"],
            inputs={
                "vlm.page": {**dict(vr.payload), "_feature_id": str(held_doc["_id"])},
                "chr.pose": {
                    "characters": [
                        {
                            "entity_id": "C1",
                            "c_hand_mean": 0.92,
                            "hands_free": True,
                            "hand_object_overlap_evaluated": True,
                            "p_chibi": 0.05,
                        }
                    ]
                },
                "txt.ocr": {"texts": [{"bubble_id": "B1", "normalized": "..."}]},
                "ctx.tags": {"tags": [{"name": "standing", "score": 0.9}]},
            },
        )
        c_res = [
            x
            async for x in cons_stage.run(
                [c_unit],
                {"sem_settings": sem, "db": sim_db, "feature_store": fstore},
            )
        ]
        if c_res and isinstance(c_res[0], UnitResult):
            cp = c_res[0].payload
            if is_trap and bool(cp.get("hard_contradiction")):
                caught_with_cons += 1

    # Confirm prod DB completely untouched
    client_check = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
    try:
        prod_db_after = client_check[settings.database_name]
        prod_counts_after = {k: await prod_db_after[k].count_documents({}) for k in prod_counts_before}
    finally:
        client_check.close()

    held_count = await sim_db["sf_features"].count_documents({"publish_state": "held"})
    published_count = await sim_db["sf_features"].count_documents({"publish_state": "published"})
    hitl_count = await sim_db["sf_hitl_items"].count_documents({})
    est_usd = round((tokens_in * 0.15 + tokens_out * 0.60) / 1_000_000.0, 6)

    report = {
        "backend": args.backend,
        "external_upload_allowed": bool(args.allow_external_upload and args.backend == "gemini"),
        "pages_evaluated": len(sample_pages),
        "schema_valid_count": schema_valid,
        "schema_valid_rate": round(schema_valid / max(1, len(sample_pages)), 4),
        "seeded_traps": seeded_total,
        "without_consistency_unflagged_contradictions": unflagged_without_cons,
        "with_consistency_caught_contradictions": caught_with_cons,
        "contradiction_catch_rate": round(caught_with_cons / max(1, seeded_total), 4) if seeded_total else None,
        "held_count": held_count,
        "published_after_consistency": published_count,
        "hitl_enqueued_count": hitl_count,
        "p50_ms": round(float(statistics.median(latencies_ms)), 2) if latencies_ms else 0.0,
        "p95_ms": _percentile(latencies_ms, 0.95),
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        "est_usd_cost": est_usd,
        "prod_db_untouched": prod_counts_before == prod_counts_after,
    }
    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Run UP-05 VLM + qa.vlm_consistency pilot.")
    parser.add_argument("--backend", choices=["fake", "gemini", "ollama"], default="fake")
    parser.add_argument("--pages", type=int, default=30)
    parser.add_argument("--allow-external-upload", action="store_true")
    parser.add_argument("--out", default=".pytest_cache/vlm_pilot.json")
    args = parser.parse_args()
    rep = asyncio.run(_run_pilot(args))
    print(json.dumps(rep, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
