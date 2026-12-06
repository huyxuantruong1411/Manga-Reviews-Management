"""Non-destructive 30-page real-manga character-chain A/B (`UP-04`).

Compares Heuristic Baseline (empty `semantic_models_dir`, no checkpoints) vs
Real Checkpoints (`manga109_yolo`, `manga_ocr_base`, `dwpose_onnx`, `wd_swinv2_v3`,
`dinov2_vitl14_reg`) over the exact same 30 real narrative manga pages from read-only
MongoDB + MinIO.

Note on batching (`UP-06`): `SemanticJobExecutor` currently dispatches 1 unit per
subprocess invocation (`executor.py`). To benchmark 30 real pages cleanly without 30x
cold model reloads while still exercising the exact stage runners & handlers, this A/B
batches all 30 units per stage call and records the per-stage wall timings.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


class _ReadOnlyMinioProxy:
    def __init__(self, real_minio: Any) -> None:
        self._real = real_minio
        self._mem: dict[str, tuple[bytes, str]] = {}

    def object_exists(self, key: str) -> bool:
        return key in self._mem or bool(self._real.object_exists(key))

    def get_object_stream(self, key: str) -> tuple[bytes, str]:
        if key in self._mem:
            return self._mem[key]
        return self._real.get_object_stream(key)

    def put_object_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> bool:
        self._mem[key] = (data, content_type)
        return True

    def delete_object(self, key: str) -> None:
        self._mem.pop(key, None)

    def delete_objects_by_prefix(self, prefix: str) -> int:
        doomed = [k for k in self._mem if k.startswith(prefix)]
        for k in doomed:
            self._mem.pop(k, None)
        return len(doomed)

    def get_batch_presigned_urls(self, keys: list[str]) -> dict[str, str]:
        return {k: f"http://localhost:9000/ab/{k}?X-AB=1" for k in keys}


async def _collect_results_by_uid(gen: Any, stage_label: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {}
    async for item in gen:
        if hasattr(item, "payload"):
            out[str(item.unit_id)] = item
        else:
            raise RuntimeError(
                f"Stage '{stage_label}' failed for unit={getattr(item, 'unit_id', '?')}: "
                f"{getattr(item, 'code', '?')} {getattr(item, 'message', '')}"
            )
    return out


async def _run_arm_batched(
    *,
    arm_name: str,
    pages_data: list[dict[str, Any]],
    sem_settings: Any,
    model_records: dict[str, dict[str, Any]],
    use_models: bool,
    real_minio: Any,
) -> dict[str, Any]:
    from backend.services.semantic.bundle.assemble import BunAssembleStage
    from backend.services.semantic.bundle.layers import BunLayersStage
    from backend.services.semantic.bundle.layout import BunLayoutStage
    from backend.services.semantic.bundle.links import BunLinksStage
    from backend.services.semantic.bundle.order import BunOrderStage
    from backend.services.semantic.stages.base import ExecutionUnit
    from backend.services.semantic.stages.chr_stages import ChrPoseStage
    from backend.services.semantic.stages.ctx_tags import CtxTagsStage
    from backend.services.semantic.stages.seq_reid import SeqReidStage
    from backend.services.semantic.stages.txt_ocr import TxtOcrStage
    from backend.services.semantic.stages.vis_encoders import VisDinoStage
    from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB

    db = InMemoryAsyncDB()
    proxy = _ReadOnlyMinioProxy(real_minio)
    ctx = {"db": db, "minio": proxy, "sem_settings": sem_settings, "model_records": model_records}

    print(f"[ab] Running Arm '{arm_name}' (batched, {len(pages_data)} pages)...", flush=True)
    t0 = time.perf_counter()

    # 1. bun.layout
    layout_units = [
        ExecutionUnit(
            unit_id=p["page_uid"],
            page_uid=p["page_uid"],
            manga_id=p["manga_id"],
            chapter_id=p["chapter_id"],
            content_sha256=p["sha256"],
            image_bytes=p["bytes"],
            inputs={"cur.t2_layout": p["t2_layout"]},
            context={"reading_direction": p["reading_direction"]},
        )
        for p in pages_data
    ]
    layout_res = await _collect_results_by_uid(BunLayoutStage().run(layout_units, ctx))

    # 2. bun.order
    order_units = [
        ExecutionUnit(
            unit_id=p["page_uid"],
            page_uid=p["page_uid"],
            inputs={"bun.layout": layout_res[p["page_uid"]].payload},
            context={"reading_direction": p["reading_direction"]},
        )
        for p in pages_data
        if p["page_uid"] in layout_res
    ]
    order_res = await _collect_results_by_uid(BunOrderStage().run(order_units, ctx))

    # 3. bun.layers
    layer_units = [
        ExecutionUnit(
            unit_id=p["page_uid"],
            page_uid=p["page_uid"],
            content_sha256=p["sha256"],
            image_bytes=p["bytes"],
            inputs={
                "bun.normalize": p["bun_normalize"],
                "bun.layout": layout_res[p["page_uid"]].payload,
                "bun.order": order_res[p["page_uid"]].payload,
            },
            context={"reading_direction": p["reading_direction"]},
        )
        for p in pages_data
        if p["page_uid"] in order_res
    ]
    layers_res = await _collect_results_by_uid(BunLayersStage().run(layer_units, ctx))

    # 4. txt.ocr
    ocr_units = [
        ExecutionUnit(
            unit_id=p["page_uid"],
            page_uid=p["page_uid"],
            content_sha256=p["sha256"],
            image_bytes=p["bytes"],
            inputs={
                "bun.layout": layout_res[p["page_uid"]].payload,
                "bun.order": order_res[p["page_uid"]].payload,
            },
        )
        for p in pages_data
        if p["page_uid"] in order_res
    ]
    ocr_res = await _collect_results_by_uid(TxtOcrStage().run(ocr_units, ctx))

    # 5. bun.links
    link_units = [
        ExecutionUnit(
            unit_id=p["page_uid"],
            page_uid=p["page_uid"],
            inputs={
                "bun.layout": layout_res[p["page_uid"]].payload,
                "bun.order": order_res[p["page_uid"]].payload,
                "txt.ocr": ocr_res[p["page_uid"]].payload,
            },
            context={"reading_direction": p["reading_direction"]},
        )
        for p in pages_data
        if p["page_uid"] in ocr_res
    ]
    links_res = await _collect_results_by_uid(BunLinksStage().run(link_units, ctx))

    # 6. bun.assemble
    asm_units = [
        ExecutionUnit(
            unit_id=p["page_uid"],
            page_uid=p["page_uid"],
            content_sha256=p["sha256"],
            inputs={
                "bun.layers": layers_res[p["page_uid"]].payload,
                "bun.links": links_res[p["page_uid"]].payload,
            },
        )
        for p in pages_data
        if p["page_uid"] in layers_res and p["page_uid"] in links_res
    ]
    asm_res = await _collect_results_by_uid(BunAssembleStage().run(asm_units, ctx))

    pose_res: dict[str, Any] = {}
    tags_res: dict[str, Any] = {}
    dino_res: dict[str, Any] = {}
    ran_stages = ["bun.layout", "bun.order", "bun.layers", "txt.ocr", "bun.links", "bun.assemble"]

    if use_models:
        model_units = [
            ExecutionUnit(
                unit_id=p["page_uid"],
                page_uid=p["page_uid"],
                content_sha256=p["sha256"],
                image_bytes=p["bytes"],
                inputs={"bun.assemble": asm_res[p["page_uid"]].payload},
            )
            for p in pages_data
            if p["page_uid"] in asm_res
        ]
        # Execute GPU/ORT stage batches strictly sequentially to respect 6 GB VRAM ceiling
        pose_res = await _collect_results_by_uid(ChrPoseStage().run(model_units, ctx))
        tags_res = await _collect_results_by_uid(CtxTagsStage().run(model_units, ctx))
        dino_res = await _collect_results_by_uid(VisDinoStage().run(model_units, ctx))
        ran_stages.extend(["chr.pose", "ctx.tags", "vis.dino"])

    # 7. seq.reid (per chapter)
    by_chap: dict[str, list[dict[str, Any]]] = {}
    for p in pages_data:
        if p["page_uid"] in asm_res:
            by_chap.setdefault(p["chapter_id"], []).append(p)

    reid_entities = 0
    reid_clusters = 0
    reid_violations = 0
    reid_stage = SeqReidStage()
    for cid, cpages in by_chap.items():
        cpages.sort(key=lambda d: int(d["page_number"]))
        bundle_map: dict[str, Any] = {}
        dino_map: dict[str, Any] = {}
        seq_pages: list[dict[str, str]] = []
        for p in cpages:
            uid = p["page_uid"]
            seq_pages.append({"page_uid": uid})
            bundle_map[uid] = asm_res[uid].payload
            if uid in dino_res:
                d_item = dino_res[uid]
                vec_by_slot = {v.slot: v.data for v in getattr(d_item, "vectors", [])}
                b_obj = (asm_res[uid].payload or {}).get("bundle") or {}
                panel_idx_by_id = {str(pn.get("panel_id")): idx for idx, pn in enumerate(b_obj.get("panels") or [])}
                ent_vecs: dict[str, list[float]] = {}
                for e_idx, ent in enumerate(b_obj.get("entities") or []):
                    eid = str(ent.get("entity_id") or "")
                    pid = str(ent.get("panel_id") or "")
                    if f"entity:{e_idx}" in vec_by_slot:
                        ent_vecs[eid] = vec_by_slot[f"entity:{e_idx}"]
                    elif pid in panel_idx_by_id and f"panel:{panel_idx_by_id[pid]}" in vec_by_slot:
                        ent_vecs[eid] = vec_by_slot[f"panel:{panel_idx_by_id[pid]}"]
                    elif "panel:0" in vec_by_slot:
                        ent_vecs[eid] = vec_by_slot["panel:0"]
                dino_map[uid] = {"entity_vectors": ent_vecs}

        seq_unit = ExecutionUnit(
            unit_id=f"ab-reid-{cid}",
            chapter_id=cid,
            inputs={"bun.assemble": bundle_map, "vis.dino": dino_map},
            context={"sequence_pages": seq_pages},
        )
        async for s_item in reid_stage.run([seq_unit], {}):
            pl = getattr(s_item, "payload", {}) or {}
            reid_entities += int(pl.get("entity_count") or 0)
            reid_clusters += int(pl.get("cluster_count") or 0)
            reid_violations += int(pl.get("cannot_link_violations") or 0)
    ran_stages.append("seq.reid")
    elapsed_s = round(time.perf_counter() - t0, 3)

    faces_total = 0
    bodies_total = 0
    layout_model_pages = 0
    for r in layout_res.values():
        pl = r.payload or {}
        faces_total += len(pl.get("faces") or [])
        bodies_total += len(pl.get("bodies") or [])
        if (pl.get("component_modes") or {}).get("faces") == "model":
            layout_model_pages += 1

    speaker_links_total = 0
    speaker_char_links = 0
    for r in links_res.values():
        edges = ((r.payload or {}).get("graph_edges") or {}).get("text_to_speaker") or []
        speaker_links_total += len(edges)
        for ed in edges:
            cands = ed.get("speaker_candidates") or []
            if any(str(c.get("target") or "").startswith(("face_", "body_", "ent_")) for c in cands):
                speaker_char_links += 1

    pose_chars = 0
    pose_keypoints = 0
    for r in pose_res.values():
        chars = (r.payload or {}).get("characters") or []
        pose_chars += len(chars)
        pose_keypoints += sum(len(ch.get("keypoints") or []) for ch in chars)

    wd_tags_total = 0
    wd_panels = 0
    for r in tags_res.values():
        panels = (r.payload or {}).get("panels") or []
        wd_panels += len(panels)
        wd_tags_total += sum(len(pn.get("general") or []) for pn in panels)

    return {
        "arm": arm_name,
        "pages_tested": len(pages_data),
        "stages_run": ran_stages,
        "elapsed_s": elapsed_s,
        "layout_model_pages": layout_model_pages,
        "faces_detected": faces_total,
        "bodies_detected": bodies_total,
        "speaker_links_total": speaker_links_total,
        "speaker_links_to_character": speaker_char_links,
        "pose_characters": pose_chars,
        "pose_keypoints_total": pose_keypoints,
        "ctx_panels_tagged": wd_panels,
        "wd_general_tags_total": wd_tags_total,
        "reid_entity_count": reid_entities,
        "reid_cluster_count": reid_clusters,
        "reid_cannot_link_violations": reid_violations,
    }


async def _run_ab(target_pages: int) -> dict[str, Any]:
    from motor.motor_asyncio import AsyncIOMotorClient

    from backend.config import Settings, settings
    from backend.services.minio_service import minio_service
    from backend.services.semantic.bundle.normalize import compute_bundle_normalize
    from backend.services.semantic.config import SemanticSettings
    from backend.services.semantic.curation.thresholds import load_effective_thresholds
    from backend.services.semantic.curation.tier1_stats import compute_tier1_stats
    from backend.services.semantic.curation.tier2_layout import compute_tier2_layout
    from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests

    client = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=5000)
    real_db = client[settings.database_name]

    pre_mangas = await real_db.mangas.count_documents({})
    pre_chapters = await real_db.chapters.count_documents({})

    cfg, _ = load_effective_thresholds()
    pages_data: list[dict[str, Any]] = []
    seen_mangas: set[str] = set()
    seen_chapters: set[str] = set()
    per_manga_counts: dict[str, int] = {}
    per_manga_cap = max(10, (target_pages // 3) + 2)

    print(f"[ab] Sampling {target_pages} real narrative pages across >= 3 mangas (read-only)...", flush=True)
    async for ch in real_db.chapters.find({"pages.4": {"$exists": True}}).limit(400):
        cid = str(ch["_id"])
        mid = str(ch.get("manga_id") or "")
        raw_pages = [p for p in (ch.get("pages") or []) if isinstance(p, dict) and p.get("object_key")]
        if not mid or len(raw_pages) < 5 or per_manga_counts.get(mid, 0) >= per_manga_cap:
            continue
        if not await asyncio.to_thread(minio_service.object_exists, str(raw_pages[0]["object_key"])):
            continue

        mdoc = await real_db.mangas.find_one({"_id": ch.get("manga_id")}, {"original_language": 1})
        orig_lang = str((mdoc or {}).get("original_language") or "ja").lower()
        rdir = "ltr" if orig_lang in {"en", "ko", "fr"} else "rtl"

        # Skip page 1 (often cover) so sequential story pages dominate
        for idx, p in enumerate(raw_pages[1:]):
            if per_manga_counts.get(mid, 0) >= per_manga_cap or len(pages_data) >= target_pages:
                break
            key = str(p["object_key"])
            if not await asyncio.to_thread(minio_service.object_exists, key):
                continue
            raw_bytes, _ = await asyncio.to_thread(minio_service.get_object_stream, key)
            t1 = compute_tier1_stats(raw_bytes, thresholds=cfg, expected_sha256=None)
            if not (t1.get("integrity") or {}).get("ok"):
                continue
            # Prefer non-blank narrative pages
            if "LOW_INFO" in (t1.get("flags") or []):
                continue
            uid = str(p.get("page_uid") or f"{cid}:{p.get('page_number', idx + 2)}")
            sha = str((t1.get("hash") or {}).get("sha256") or hashlib.sha256(raw_bytes).hexdigest())
            t2 = await compute_tier2_layout(raw_bytes, reading_direction=rdir)
            norm = compute_bundle_normalize(raw_bytes, t1_stats=t1, reading_direction=rdir)

            pages_data.append(
                {
                    "page_uid": uid,
                    "manga_id": mid,
                    "chapter_id": cid,
                    "page_number": int(p.get("page_number") or idx + 2),
                    "reading_direction": rdir,
                    "sha256": sha,
                    "bytes": raw_bytes,
                    "t2_layout": t2,
                    "bun_normalize": norm,
                }
            )
            seen_mangas.add(mid)
            seen_chapters.add(cid)
            per_manga_counts[mid] = per_manga_counts.get(mid, 0) + 1

        if len(pages_data) >= target_pages and len(seen_mangas) >= 3:
            break

    if len(pages_data) < target_pages:
        raise RuntimeError(f"Expected {target_pages} real narrative pages, got {len(pages_data)}")

    with tempfile.TemporaryDirectory(prefix="sf_empty_models_") as empty_models_dir:
        sem_a = SemanticSettings.from_app_settings(
            Settings(
                _env_file=None,
                semantic_enabled=True,
                semantic_profile="gpu6",
                semantic_models_dir=empty_models_dir,
            )
        )
        arm_a = await _run_arm_batched(
            arm_name="heuristic_baseline",
            pages_data=pages_data,
            sem_settings=sem_a,
            model_records={},
            use_models=False,
            real_minio=minio_service,
        )

    verified = inspect_local_verified_manifests()
    model_records = {
        mk: {
            "model_key": mk,
            "status": "verified",
            "revision": mf.get("revision"),
            "weights_sha256": mf.get("weights_sha256"),
        }
        for mk, mf in verified.items()
    }
    sem_b = SemanticSettings.from_app_settings(Settings(_env_file=None, semantic_enabled=True, semantic_profile="gpu6"))
    arm_b = await _run_arm_batched(
        arm_name="real_checkpoints",
        pages_data=pages_data,
        sem_settings=sem_b,
        model_records=model_records,
        use_models=True,
        real_minio=minio_service,
    )

    post_mangas = await real_db.mangas.count_documents({})
    post_chapters = await real_db.chapters.count_documents({})
    client.close()
    if (pre_mangas, pre_chapters) != (post_mangas, post_chapters):
        raise RuntimeError("Production MongoDB mutated during non-destructive A/B!")

    return {
        "pages_tested": len(pages_data),
        "mangas_count": len(seen_mangas),
        "chapters_count": len(seen_chapters),
        "arm_a": arm_a,
        "arm_b": arm_b,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Non-destructive 30-page real-manga character-chain A/B (`UP-04`).")
    parser.add_argument("--pages", type=int, default=30)
    parser.add_argument("--json", type=str, default=None)
    args = parser.parse_args(argv)

    summary = asyncio.run(_run_ab(args.pages))
    if args.json:
        out = Path(args.json) if Path(args.json).is_absolute() else REPO_ROOT / args.json
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
