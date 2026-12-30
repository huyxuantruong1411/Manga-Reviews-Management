"""Integration & security tests for Page Record assembler, exports, and stale invalidation (`03 §7, §10`, `09 §6-7`, SF-210)."""

from __future__ import annotations

import hashlib
import io
import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from bson import ObjectId
from httpx import ASGITransport, AsyncClient
from PIL import Image

from backend.config import settings
from backend.main import app
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


def _tiny_png_bytes(w: int = 100, h: int = 200) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), color=(245, 245, 245)).save(buf, format="PNG")
    return buf.getvalue()


class PageRecordAndExportsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.db = InMemoryAsyncDB()
        self.minio = InMemoryMinioService()
        self.prev_enabled = settings.semantic_enabled
        settings.semantic_enabled = True

        self.chap_oid = ObjectId()
        self.chap_id = str(self.chap_oid)
        self.manga_id = str(ObjectId())
        self.page_uid = "11111111-2222-4333-8444-555555555555"
        self.sha = "a" * 64
        self.secret_obj_key = "pages/secret_internal_bucket_key/007.png"
        self.minio.put_object_bytes(self.secret_obj_key, _tiny_png_bytes(100, 200), "image/png")

        await self.db.mangas.insert_one({"_id": ObjectId(self.manga_id), "title": "Test Manga"})
        await self.db.chapters.insert_one(
            {
                "_id": self.chap_oid,
                "manga_id": self.manga_id,
                "chapter_number": "1",
                "pages_revision": 1,
                "pages": [
                    {
                        "page_uid": self.page_uid,
                        "page_number": 7,
                        "sha256": self.sha,
                        "width": 1000,
                        "height": 2000,
                        "object_key": self.secret_obj_key,
                    }
                ],
            }
        )
        await self.db.sf_page_curation.insert_one(
            {
                "page_uid": self.page_uid,
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "page_number": 7,
                "content_sha256": self.sha,
                "status": "ELIGIBLE",
                "effective_status": "ELIGIBLE",
                "effective_eligible": True,
                "eligibility_source": "computed",
                "flags": [],
                "reasons": [],
            }
        )

        # Layer artifact in MinIO
        self.layer_key = f"semantic/layers/{self.sha[:2]}/{self.sha}/text_mask.12345678.png"
        self.layer_bytes = _tiny_png_bytes(50, 100)
        self.minio.put_object_bytes(self.layer_key, self.layer_bytes, "image/png")

        self.bundle_idem = "b" * 64
        await self.db.sf_page_bundles.insert_one(
            {
                "schema": "sf-page-bundle/1",
                "page_uid": self.page_uid,
                "content_sha256": self.sha,
                "bundle_schema": "1.0.0",
                "idempotency_key": self.bundle_idem,
                "reading_direction": "rtl",
                "is_double_spread": False,
                "geometry": {"orig_w": 1000, "orig_h": 2000},
                "assets": {
                    "text_mask": {
                        "key": self.layer_key,
                        "sha256": hashlib.sha256(self.layer_bytes).hexdigest(),
                    }
                },
                "panels": [
                    {
                        "panel_id": "p0",
                        "order": 0,
                        "bbox": [0.1, 0.2, 0.9, 0.8],
                        "polygon": [[0.1, 0.2], [0.9, 0.2], [0.9, 0.8], [0.1, 0.8]],
                    }
                ],
                "balloons": [
                    {
                        "balloon_id": "b0",
                        "panel_id": "p0",
                        "bbox": [0.2, 0.25, 0.5, 0.4],
                        "polygon": [[0.2, 0.25], [0.5, 0.25], [0.5, 0.4], [0.2, 0.4]],
                        "tail_tip": [0.35, 0.45],
                        "bubble_class": "SHOUT",
                    }
                ],
                "text_elements": [
                    {
                        "text_id": "t0",
                        "panel_id": "p0",
                        "balloon_id": "b0",
                        "bbox": [0.22, 0.27, 0.48, 0.38],
                        "layer_type": "speech_balloon",
                        "is_essential_text": True,
                        "global_reading_order": 0,
                        "intra_panel_order": 0,
                    }
                ],
                "entities": [],
                "graph_edges": {
                    "panel_dag": [],
                    "text_to_panel": [{"text_id": "t0", "panel_id": "p0", "score": 0.99}],
                    "text_to_balloon": [{"text_id": "t0", "balloon_id": "b0", "score": 0.98}],
                    "text_to_tail": [{"text_id": "t0", "tail_tip": [0.35, 0.45]}],
                    "text_to_speaker": [
                        {"text_id": "t0", "speaker_candidates": [], "method": "unavailable_no_entities"}
                    ],
                },
                "missing_components": ["faces", "bodies", "speaker_links"],
                "component_modes": {
                    "layout": "heuristic",
                    "faces": "unavailable",
                    "bodies": "unavailable",
                    "tails": "heuristic",
                    "layers": "lite",
                },
                "upstream": {},
                "produced_at": datetime.now(timezone.utc),
            }
        )

        # Published features: `txt.ocr` -> downstream `cin.pacing`
        from backend.services.semantic.registry.stage_registry import get_stage_registry

        reg = get_stage_registry()
        ocr_ver = reg.get("txt.ocr").version
        pacing_ver = reg.get("cin.pacing").version
        now = datetime.now(timezone.utc)
        self.ocr_fid = ObjectId()
        self.ocr_idem = "c" * 64
        await self.db.sf_features.insert_one(
            {
                "_id": self.ocr_fid,
                "unit_type": "page",
                "subject_digest": self.sha,
                "page_uid": self.page_uid,
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "stage_key": "txt.ocr",
                "stage_version": ocr_ver,
                "idempotency_key": self.ocr_idem,
                "mode": "model",
                "quality": {"raw_conf": 0.95, "conf_status": "uncalibrated", "qa_gate_tier": "T0_UNCALIBRATED"},
                "quality_history": [],
                "payload": {
                    "texts": [
                        {
                            "text_id": "t0",
                            "bbox": [0.22, 0.27, 0.48, 0.38],
                            "ocr_raw": "GO!",
                            "normalized": "GO!",
                        }
                    ]
                },
                "vector_refs": [],
                "artifact_refs": [],
                "models": [],
                "upstream": {},
                "publish_state": "published",
                "run": {"job_id": "job-demo-1"},
                "provenance": {"stage_version": ocr_ver, "weights_sha256": []},
                "produced_at": now,
            }
        )
        await self.db.sf_feature_heads.insert_one(
            {
                "subject_type": "page",
                "subject_id": self.page_uid,
                "stage_key": "txt.ocr",
                "feature_id": self.ocr_fid,
                "idempotency_key": self.ocr_idem,
                "version": 1,
                "updated_at": now,
            }
        )

        self.pacing_fid = ObjectId()
        self.pacing_idem = "d" * 64
        await self.db.sf_features.insert_one(
            {
                "_id": self.pacing_fid,
                "unit_type": "page",
                "subject_digest": self.sha,
                "page_uid": self.page_uid,
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "stage_key": "cin.pacing",
                "stage_version": pacing_ver,
                "idempotency_key": self.pacing_idem,
                "mode": "proposed_formula",
                "quality": {"raw_conf": 0.85, "conf_status": "heuristic", "qa_gate_tier": "T0_UNCALIBRATED"},
                "quality_history": [],
                "payload": {"pps": 0.42, "formula_version": "pps-proposed-1.0.0"},
                "vector_refs": [],
                "artifact_refs": [],
                "models": [],
                "upstream": {"txt.ocr": self.ocr_idem, "bun.assemble": self.bundle_idem},
                "publish_state": "published",
                "run": {"job_id": "job-demo-1"},
                "provenance": {"stage_version": pacing_ver, "weights_sha256": []},
                "produced_at": now,
            }
        )
        await self.db.sf_feature_heads.insert_one(
            {
                "subject_type": "page",
                "subject_id": self.page_uid,
                "stage_key": "cin.pacing",
                "feature_id": self.pacing_fid,
                "idempotency_key": self.pacing_idem,
                "version": 1,
                "updated_at": now,
            }
        )

        # Create a page set containing this page for export testing
        self.set_id = "set-export-1"
        await self.db.sf_page_sets.insert_one(
            {
                "set_id": self.set_id,
                "name": "Export Set",
                "kind": "static",
                "frozen": True,
                "counts": {"total": 1, "eligible": 1, "review": 0, "blocked": 0},
                "created_at": now,
                "updated_at": now,
            }
        )
        await self.db.sf_page_set_items.insert_one(
            {
                "set_id": self.set_id,
                "order": 0,
                "page_uid": self.page_uid,
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "page_number": 7,
                "added_by": "manual",
            }
        )

    async def asyncTearDown(self) -> None:
        settings.semantic_enabled = self.prev_enabled

    async def test_page_record_coords_scaling_no_object_key_leak_and_layer_streaming(self) -> None:
        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                # 1. Extracted pages browser endpoint (`Tab 5`)
                r_pages = await client.get("/api/semantic/pages")
                self.assertEqual(r_pages.status_code, 200)
                pages_body = r_pages.json()
                self.assertEqual(pages_body["total"], 1)
                self.assertNotIn(self.secret_obj_key, json.dumps(pages_body))

                # 2. Record with normalized vs pixel vs lmm_1000 coords + uncomputed `vlm.page`
                r_norm = await client.get(
                    f"/api/semantic/pages/{self.page_uid}/record?stages=txt.ocr,cin.pacing,vlm.page&coords=normalized"
                )
                self.assertEqual(r_norm.status_code, 200)
                rec_norm = r_norm.json()
                self.assertEqual(rec_norm["schema"], "sf-page-record/1")
                self.assertNotIn(self.secret_obj_key, json.dumps(rec_norm))
                self.assertNotIn(self.layer_key, json.dumps(rec_norm))
                self.assertIn(rec_norm["features"]["vlm.page"]["status"], {"not_implemented", "unavailable"})
                self.assertEqual(rec_norm["bundle"]["panels"][0]["bbox"], [0.1, 0.2, 0.9, 0.8])

                r_px = await client.get(f"/api/semantic/pages/{self.page_uid}/record?coords=pixel")
                self.assertEqual(r_px.status_code, 200)
                rec_px = r_px.json()
                # width=1000, height=2000 -> [0.1*1000, 0.2*2000, 0.9*1000, 0.8*2000] = [100.0, 400.0, 900.0, 1600.0]
                self.assertEqual(rec_px["bundle"]["panels"][0]["bbox"], [100.0, 400.0, 900.0, 1600.0])
                self.assertEqual(rec_px["bundle"]["balloons"][0]["tail_tip"], [350.0, 900.0])

                r_lmm = await client.get(f"/api/semantic/pages/{self.page_uid}/record?coords=lmm_1000")
                self.assertEqual(r_lmm.status_code, 200)
                rec_lmm = r_lmm.json()
                self.assertEqual(rec_lmm["bundle"]["panels"][0]["bbox"], [100.0, 200.0, 900.0, 800.0])

                # 3. Feature heads, single feature detail, bundle, layer stream, and server overlay.png
                r_heads = await client.get(f"/api/semantic/pages/{self.page_uid}/features")
                self.assertEqual(r_heads.status_code, 200)
                self.assertEqual(len(r_heads.json()), 2)

                r_feat = await client.get(f"/api/semantic/features/{self.ocr_fid}")
                self.assertEqual(r_feat.status_code, 200)
                self.assertEqual(r_feat.json()["stage_key"], "txt.ocr")

                r_bun = await client.get(f"/api/semantic/pages/{self.page_uid}/bundle")
                self.assertEqual(r_bun.status_code, 200)
                self.assertNotIn(self.layer_key, json.dumps(r_bun.json()))
                self.assertIn("text_mask", r_bun.json()["layer_urls"])

                r_layer = await client.get(f"/api/semantic/pages/{self.page_uid}/layers/text_mask")
                self.assertEqual(r_layer.status_code, 200)
                self.assertEqual(r_layer.content, self.layer_bytes)

                r_ov = await client.get(f"/api/semantic/pages/{self.page_uid}/overlay.png")
                self.assertEqual(r_ov.status_code, 200)
                self.assertEqual(r_ov.headers["content-type"], "image/png")

    async def test_stale_propagation_and_non_destructive_invalidate(self) -> None:
        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                r0 = await client.get(f"/api/semantic/pages/{self.page_uid}/features")
                self.assertTrue(all(not h["is_stale"] for h in r0.json()))

                # Invalidate `txt.ocr` -> marks `txt.ocr` stale AND cascades stale detection to `cin.pacing` without deleting docs!
                r_inv = await client.post(
                    "/api/semantic/features/invalidate",
                    json={"page_uids": [self.page_uid], "stage_keys": ["txt.ocr"], "reason": "manual_recheck"},
                )
                self.assertEqual(r_inv.status_code, 200)
                self.assertEqual(r_inv.json()["invalidated_heads"], 1)

                r1 = await client.get(f"/api/semantic/pages/{self.page_uid}/features")
                by_stage = {h["stage_key"]: h for h in r1.json()}
                self.assertTrue(by_stage["txt.ocr"]["is_stale"])
                self.assertEqual(by_stage["txt.ocr"]["stale_reason"], "manual_recheck")
                self.assertTrue(by_stage["cin.pacing"]["is_stale"])
                self.assertIn("txt.ocr", by_stage["cin.pacing"]["stale_reason"] or "")

                # Feature documents MUST remain intact in `sf_features` (`09 §6`)
                self.assertIsNotNone(await self.db.sf_features.find_one({"_id": self.ocr_fid}))
                self.assertIsNotNone(await self.db.sf_features.find_one({"_id": self.pacing_fid}))

    async def test_jsonl_export_manifest_sha256_and_path_traversal_guard(self) -> None:
        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                r_create = await client.post(
                    "/api/semantic/exports",
                    json={"set_id": self.set_id, "format": "jsonl", "coords": "lmm_1000"},
                )
                self.assertEqual(r_create.status_code, 202)
                export_id = r_create.json()["export_id"]

                r_list = await client.get("/api/semantic/exports")
                self.assertEqual(r_list.status_code, 200)
                self.assertGreaterEqual(len(r_list.json()["items"]), 1)

                r_meta = await client.get(f"/api/semantic/exports/{export_id}")
                self.assertEqual(r_meta.status_code, 200)
                meta = r_meta.json()
                self.assertEqual(meta["state"], "completed")
                manifest = meta["manifest"]
                self.assertIn("git_commit", manifest)
                self.assertIn("files", manifest)

                # Download `records.jsonl` and verify SHA-256 matches `manifest.json`
                r_dl = await client.get(f"/api/semantic/exports/{export_id}/download/records.jsonl")
                self.assertEqual(r_dl.status_code, 200)
                expected_sha = next(f["sha256"] for f in manifest["files"] if f["name"] == "records.jsonl")
                self.assertEqual(hashlib.sha256(r_dl.content).hexdigest(), expected_sha)

                lines = [json.loads(ln) for ln in r_dl.text.strip().splitlines()]
                self.assertEqual(len(lines), 1)
                self.assertEqual(lines[0]["schema"], "sf-page-record/1")
                self.assertEqual(lines[0]["bundle"]["panels"][0]["bbox"], [100.0, 200.0, 900.0, 800.0])

                # Security: path traversal & unlisted filenames MUST be rejected (`09 §12`)
                for attack in ("../secret.env", "..%2F..%2Fetc%2Fpasswd", "sub/records.jsonl", "nonexistent.jsonl"):
                    r_bad = await client.get(f"/api/semantic/exports/{export_id}/download/{attack}")
                    self.assertIn(r_bad.status_code, {400, 404})

    async def test_export_metadata_enrichment_notes_partial_and_expired_status(self) -> None:
        now = datetime.now(timezone.utc)
        # Insert a legacy export document missing newer metadata fields & already expired
        await self.db.sf_exports.insert_one(
            {
                "export_id": "exp-legacy-expired",
                "source": {
                    "type": "page_set",
                    "set_id": "set-legacy-1",
                    "name": "legacy-auto-set",
                    "spec": {
                        "version": 1,
                        "includes": [{"type": "manga", "manga_ids": [self.manga_id]}],
                    },
                },
                "format": "jsonl",
                "coords": "normalized",
                "record_count": 1,
                "files": [
                    {
                        "name": "records.jsonl",
                        "sha256": "0" * 64,
                        "bytes": 2048,
                        "content_type": "application/x-ndjson",
                    },
                    {
                        "name": "manifest.json",
                        "sha256": "1" * 64,
                        "bytes": 512,
                        "content_type": "application/json",
                    },
                ],
                "manifest": {"schema": "sf-export-manifest/1"},
                "state": "completed",
                "created_at": datetime(2020, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
                "expires_at": datetime(2020, 1, 15, 0, 0, 0, tzinfo=timezone.utc),
            }
        )

        # Create a page set containing 1 valid page + 1 missing page for partial export test
        partial_set_id = "set-partial-1"
        await self.db.sf_page_sets.insert_one(
            {
                "set_id": partial_set_id,
                "name": "Partial Export Set",
                "kind": "static",
                "frozen": True,
                "counts": {"total": 2, "eligible": 2, "review": 0, "blocked": 0},
                "created_at": now,
                "updated_at": now,
            }
        )
        await self.db.sf_page_set_items.insert_one(
            {
                "set_id": partial_set_id,
                "order": 0,
                "page_uid": self.page_uid,
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "page_number": 7,
                "added_by": "manual",
            }
        )
        await self.db.sf_page_set_items.insert_one(
            {
                "set_id": partial_set_id,
                "order": 1,
                "page_uid": "missing-uid-999",
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "page_number": 999,
                "added_by": "manual",
            }
        )

        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                # 1. Create completed export with note
                note_text = "Đợt xuất đầu tiên sau khi sửa seq.reid"
                r_create = await client.post(
                    "/api/semantic/exports",
                    json={"set_id": self.set_id, "format": "jsonl", "coords": "normalized", "note": note_text},
                )
                self.assertEqual(r_create.status_code, 202)
                created = r_create.json()
                export_id = created["export_id"]
                self.assertEqual(created["note"], note_text)
                self.assertEqual(created["manifest"]["note"], note_text)
                self.assertEqual(created["state"], "completed")
                self.assertEqual(created["effective_state"], "completed")
                self.assertFalse(created["is_expired"])
                self.assertEqual(created["total_bytes"], sum(f["bytes"] for f in created["files"]))
                self.assertGreater(created["total_bytes"], 0)
                self.assertEqual(created["source_label"], "Export Set")
                self.assertEqual(created["manga_titles"], ["Test Manga"])
                self.assertEqual(created["requested_count"], 1)
                self.assertEqual(created["missing_count"], 0)
                self.assertIsNone(created["error"])

                # 2. PATCH note update, clear, and 404
                r_patch = await client.patch(
                    f"/api/semantic/exports/{export_id}",
                    json={"note": "Ghi chú mới"},
                )
                self.assertEqual(r_patch.status_code, 200)
                patched = r_patch.json()
                self.assertEqual(patched["note"], "Ghi chú mới")
                self.assertIsNotNone(patched["updated_at"])

                r_clear = await client.patch(
                    f"/api/semantic/exports/{export_id}",
                    json={"note": "   "},
                )
                self.assertEqual(r_clear.status_code, 200)
                self.assertIsNone(r_clear.json()["note"])

                r_missing = await client.patch(
                    "/api/semantic/exports/exp-does-not-exist",
                    json={"note": "Không tồn tại"},
                )
                self.assertEqual(r_missing.status_code, 404)

                # 3. Partial export (1 valid + 1 missing)
                r_partial = await client.post(
                    "/api/semantic/exports",
                    json={"set_id": partial_set_id, "format": "jsonl", "coords": "normalized"},
                )
                self.assertEqual(r_partial.status_code, 202)
                partial = r_partial.json()
                self.assertEqual(partial["state"], "partial")
                self.assertEqual(partial["effective_state"], "partial")
                self.assertEqual(partial["requested_count"], 2)
                self.assertEqual(partial["record_count"], 1)
                self.assertEqual(partial["missing_count"], 1)
                self.assertTrue(partial["error"])

                # 4. List returns newest-first and enriches legacy expired doc
                r_list = await client.get("/api/semantic/exports")
                self.assertEqual(r_list.status_code, 200)
                items = r_list.json()["items"]
                self.assertGreaterEqual(len(items), 3)
                # Ensure strictly sorted newest-first
                created_dates = [it["created_at"] for it in items]
                self.assertEqual(created_dates, sorted(created_dates, reverse=True))

                legacy = next(it for it in items if it["export_id"] == "exp-legacy-expired")
                self.assertTrue(legacy["is_expired"])
                self.assertEqual(legacy["effective_state"], "expired")
                self.assertEqual(legacy["total_bytes"], 2560)
                self.assertEqual(legacy["source_label"], "legacy-auto-set")
                self.assertEqual(legacy["manga_titles"], ["Test Manga"])

    async def test_compact_export_omits_intermediate_bun_stages_and_preserves_bundle(self) -> None:
        now = datetime.now(timezone.utc)
        bun_fid = ObjectId()
        await self.db.sf_features.insert_one(
            {
                "_id": bun_fid,
                "unit_type": "page",
                "subject_digest": self.sha,
                "page_uid": self.page_uid,
                "manga_id": self.manga_id,
                "chapter_id": self.chap_id,
                "stage_key": "bun.layout",
                "stage_version": "1.0.0",
                "idempotency_key": "e" * 64,
                "mode": "model",
                "quality": {"raw_conf": 0.9, "conf_status": "heuristic", "qa_gate_tier": "T0_UNCALIBRATED"},
                "payload": {"panels": [{"panel_id": "p0"}]},
                "vector_refs": [],
                "artifact_refs": [],
                "models": [],
                "upstream": {},
                "publish_state": "published",
                "run": {"job_id": "job-demo-1"},
                "provenance": {"stage_version": "1.0.0", "weights_sha256": []},
                "produced_at": now,
            }
        )
        await self.db.sf_feature_heads.insert_one(
            {
                "subject_type": "page",
                "subject_id": self.page_uid,
                "stage_key": "bun.layout",
                "feature_id": bun_fid,
                "idempotency_key": "e" * 64,
                "version": 1,
                "updated_at": now,
            }
        )

        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                r_cmp = await client.post(
                    "/api/semantic/exports",
                    json={"set_id": self.set_id, "format": "jsonl", "coords": "normalized", "compact": True},
                )
                self.assertEqual(r_cmp.status_code, 202)
                cmp_doc = r_cmp.json()
                self.assertTrue(cmp_doc["compact"])
                self.assertTrue(cmp_doc["manifest"]["compact"])

                r_dl_cmp = await client.get(f"/api/semantic/exports/{cmp_doc['export_id']}/download/records.jsonl")
                rec_cmp = json.loads(r_dl_cmp.text.strip())
                self.assertIsNotNone(rec_cmp["bundle"])
                self.assertIn("txt.ocr", rec_cmp["features"])
                self.assertIn("cin.pacing", rec_cmp["features"])
                self.assertNotIn("bun.layout", rec_cmp["features"])

                r_full = await client.post(
                    "/api/semantic/exports",
                    json={"set_id": self.set_id, "format": "jsonl", "coords": "normalized", "compact": False},
                )
                self.assertEqual(r_full.status_code, 202)
                r_dl_full = await client.get(
                    f"/api/semantic/exports/{r_full.json()['export_id']}/download/records.jsonl"
                )
                rec_full = json.loads(r_dl_full.text.strip())
                self.assertIn("bun.layout", rec_full["features"])

                # RD-09: compact strips raw keypoints + populates provenance.stage_versions; RD-11: DQ report persists
                self.assertIn("stage_versions", rec_cmp["provenance"])
                r_dq = await client.post(f"/api/semantic/exports/{cmp_doc['export_id']}/dq-report")
                self.assertEqual(r_dq.status_code, 200)
                dq_body = r_dq.json()
                self.assertEqual(dq_body["schema"], "sf-dq-report/2")
                self.assertEqual(dq_body["record_count"], 1)
                self.assertIn("results", dq_body)
                # Persisted on sf_exports.dq_report
                r_get = await client.get(f"/api/semantic/exports/{cmp_doc['export_id']}")
                self.assertEqual(r_get.status_code, 200)
                self.assertIsNotNone(r_get.json().get("dq_report"))

                # Missing records file returns clean 422 DQ_MISSING_RECORDS_FILE (not 500 from swapped args)
                await self.db.sf_exports.insert_one(
                    {
                        "export_id": "exp-empty-files",
                        "files": [{"name": "manifest.json", "bytes": 10, "sha256": "0" * 64}],
                        "state": "completed",
                        "created_at": now,
                        "expires_at": now,
                    }
                )
                r_missing_dq = await client.post("/api/semantic/exports/exp-empty-files/dq-report")
                self.assertEqual(r_missing_dq.status_code, 422)
                self.assertEqual(r_missing_dq.json()["detail"]["code"], "DQ_MISSING_RECORDS_FILE")

    async def test_page_image_stream_endpoint_and_record_image_url(self) -> None:
        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                r_rec = await client.get(f"/api/semantic/pages/{self.page_uid}/record")
                self.assertEqual(r_rec.status_code, 200)
                rec = r_rec.json()
                expected_url = f"/api/semantic/pages/{self.page_uid}/image"
                self.assertEqual(rec["page"]["image_url"], expected_url)

                r_list = await client.get("/api/semantic/pages")
                self.assertEqual(r_list.status_code, 200)
                self.assertEqual(r_list.json()["items"][0]["thumb_url"], expected_url)

                # Image endpoint streams real bytes without leaking MinIO object_key
                r_img = await client.get(expected_url)
                self.assertEqual(r_img.status_code, 200)
                self.assertTrue(r_img.headers["content-type"].startswith("image/"))
                self.assertGreater(len(r_img.content), 100)
                self.assertNotIn("object_key", r_rec.text)
                self.assertNotIn(f"pages/{self.manga_id}", r_rec.text)

                # Unknown page returns clean 404
                r_missing = await client.get("/api/semantic/pages/nonexistent-uid/image")
                self.assertEqual(r_missing.status_code, 404)

    async def test_audit_pdf_export_attach_and_single_page_endpoints(self) -> None:
        import zipfile

        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
            patch(
                "backend.services.semantic.export.audit_pdf._render_playwright_pdf_sync",
                side_effect=RuntimeError("Force pillow fallback in CI integration test"),
            ),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                # 1. Create audit_pdf export directly
                r_create = await client.post(
                    "/api/semantic/exports",
                    json={
                        "set_id": self.set_id,
                        "format": "audit_pdf",
                        "coords": "lmm_1000",
                        "include_layers": True,
                        "include_original": True,
                        "pdf_max_pages": 20,
                    },
                )
                self.assertEqual(r_create.status_code, 202)
                exp = r_create.json()
                export_id = exp["export_id"]
                self.assertEqual(exp["format"], "audit_pdf")
                self.assertEqual(exp["state"], "completed")
                self.assertIsNotNone(exp.get("dq_report"))
                file_names = {f["name"] for f in exp["files"]}
                self.assertEqual(
                    file_names,
                    {
                        "audit_report.pdf",
                        "audit_bundle.zip",
                        "records.jsonl",
                        "dq_report.json",
                        "ai_audit_prompt.md",
                        "manifest.json",
                    },
                )

                r_pdf = await client.get(f"/api/semantic/exports/{export_id}/download/audit_report.pdf")
                self.assertEqual(r_pdf.status_code, 200)
                self.assertTrue(r_pdf.headers["content-type"].startswith("application/pdf"))
                self.assertTrue(r_pdf.content.startswith(b"%PDF-"))

                r_zip = await client.get(f"/api/semantic/exports/{export_id}/download/audit_bundle.zip")
                self.assertEqual(r_zip.status_code, 200)
                self.assertTrue(r_zip.headers["content-type"].startswith("application/zip"))
                with zipfile.ZipFile(io.BytesIO(r_zip.content), "r") as zf:
                    znames = set(zf.namelist())
                    for core_file in (
                        "audit_report.pdf",
                        "records.jsonl",
                        "dq_report.json",
                        "ai_audit_prompt.md",
                        "manifest.json",
                    ):
                        self.assertIn(core_file, znames)
                    self.assertTrue(any(n.startswith("images/original/") for n in znames))
                    self.assertTrue(any(n.startswith("images/overlay/") for n in znames))
                    self.assertTrue(any(n.startswith("images/layers/") for n in znames))
                    self.assertTrue(any(n.startswith("pages_json/") for n in znames))

                # Verify SHA-256 of audit_report.pdf matches manifest/files metadata
                expected_pdf_sha = next(f["sha256"] for f in exp["files"] if f["name"] == "audit_report.pdf")
                self.assertEqual(hashlib.sha256(r_pdf.content).hexdigest(), expected_pdf_sha)

                # 2. Attach audit PDF onto an existing JSONL export
                r_jsonl = await client.post(
                    "/api/semantic/exports",
                    json={"set_id": self.set_id, "format": "jsonl", "coords": "normalized"},
                )
                self.assertEqual(r_jsonl.status_code, 202)
                jsonl_exp_id = r_jsonl.json()["export_id"]
                r_attach = await client.post(
                    f"/api/semantic/exports/{jsonl_exp_id}/audit-pdf",
                    json={"include_layers": True, "include_original": True, "force": False},
                )
                self.assertEqual(r_attach.status_code, 200)
                attached_names = {f["name"] for f in r_attach.json()["files"]}
                self.assertIn("audit_report.pdf", attached_names)
                self.assertIn("audit_bundle.zip", attached_names)
                self.assertIn("records.jsonl", attached_names)
                self.assertIn("ai_audit_prompt.md", attached_names)
                self.assertIn("dq_report.json", attached_names)

                # Idempotent call with force=False returns cleanly
                r_attach_again = await client.post(
                    f"/api/semantic/exports/{jsonl_exp_id}/audit-pdf",
                    json={"force": False},
                )
                self.assertEqual(r_attach_again.status_code, 200)

                # 3. Single-page audit PDF & ZIP endpoints
                r_page_pdf = await client.get(
                    f"/api/semantic/pages/{self.page_uid}/audit.pdf?coords=pixel&layers=panels,text&include_layers=true"
                )
                self.assertEqual(r_page_pdf.status_code, 200)
                self.assertTrue(r_page_pdf.headers["content-type"].startswith("application/pdf"))
                self.assertTrue(r_page_pdf.content.startswith(b"%PDF-"))

                r_page_zip = await client.get(
                    f"/api/semantic/pages/{self.page_uid}/audit-bundle.zip?coords=normalized&layers=panels,balloons,text,entities"
                )
                self.assertEqual(r_page_zip.status_code, 200)
                self.assertTrue(r_page_zip.headers["content-type"].startswith("application/zip"))
                with zipfile.ZipFile(io.BytesIO(r_page_zip.content), "r") as zf:
                    self.assertEqual(
                        set(zf.namelist()),
                        {"audit_report.pdf", "page_record.json", "ai_audit_prompt.md"},
                    )

                r_missing_pdf = await client.get("/api/semantic/pages/nonexistent-uid/audit.pdf")
                self.assertEqual(r_missing_pdf.status_code, 404)
                r_missing_zip = await client.get("/api/semantic/pages/nonexistent-uid/audit-bundle.zip")
                self.assertEqual(r_missing_zip.status_code, 404)
                r_missing_exp = await client.post("/api/semantic/exports/exp-missing/audit-pdf", json={})
                self.assertEqual(r_missing_exp.status_code, 404)

    async def test_summary_by_manga_and_bulk_manga_export_modes(self) -> None:
        import zipfile

        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
            patch(
                "backend.services.semantic.export.audit_pdf._render_playwright_pdf_sync",
                side_effect=RuntimeError("Force pillow fallback"),
            ),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                # 1. Summary grouped by manga/chapter with no object_key leakage
                r_sum = await client.get("/api/semantic/pages/summary-by-manga")
                self.assertEqual(r_sum.status_code, 200)
                body = r_sum.json()
                self.assertEqual(body["total_mangas"], 1)
                self.assertEqual(body["total_pages"], 1)
                self.assertEqual(body["items"][0]["manga_id"], self.manga_id)
                self.assertEqual(body["items"][0]["manga_title"], "Test Manga")
                self.assertEqual(body["items"][0]["chapters"][0]["chapter_id"], self.chap_id)
                self.assertEqual(body["items"][0]["chapters"][0]["page_uids"], [self.page_uid])
                self.assertNotIn(self.secret_obj_key, json.dumps(body))

                # 2. Bulk export by manga_id + chapter_ids with images ONLY (include_pdf=False)
                r_imgs_only = await client.post(
                    "/api/semantic/exports",
                    json={
                        "manga_id": self.manga_id,
                        "chapter_ids": [self.chap_id],
                        "format": "audit_pdf",
                        "coords": "normalized",
                        "include_page_images": True,
                        "include_pdf": False,
                        "include_layers": True,
                        "overlay_layers": ["panels", "text"],
                    },
                )
                self.assertEqual(r_imgs_only.status_code, 202)
                exp_imgs = r_imgs_only.json()
                self.assertEqual(exp_imgs["source"]["type"], "manga")
                self.assertEqual(exp_imgs["manga_titles"], ["Test Manga"])
                self.assertNotIn("audit_report.pdf", {f["name"] for f in exp_imgs["files"]})
                r_zip1 = await client.get(f"/api/semantic/exports/{exp_imgs['export_id']}/download/audit_bundle.zip")
                self.assertEqual(r_zip1.status_code, 200)
                with zipfile.ZipFile(io.BytesIO(r_zip1.content), "r") as zf:
                    names = set(zf.namelist())
                    self.assertNotIn("audit_report.pdf", names)
                    self.assertTrue(any(n.startswith("images/original/ch001_p007_") for n in names))
                    self.assertTrue(any(n.startswith("images/overlay/ch001_p007_") for n in names))
                    self.assertTrue(any(n.startswith("pages_json/ch001_p007_") for n in names))

                # 3. Compact 5-file ZIP (include_page_images=False, include_pdf=True)
                r_pdf_only = await client.post(
                    "/api/semantic/exports",
                    json={
                        "manga_id": self.manga_id,
                        "format": "audit_pdf",
                        "coords": "pixel",
                        "include_page_images": False,
                        "include_pdf": True,
                    },
                )
                self.assertEqual(r_pdf_only.status_code, 202)
                exp_pdf = r_pdf_only.json()
                r_zip2 = await client.get(f"/api/semantic/exports/{exp_pdf['export_id']}/download/audit_bundle.zip")
                self.assertEqual(r_zip2.status_code, 200)
                with zipfile.ZipFile(io.BytesIO(r_zip2.content), "r") as zf:
                    self.assertEqual(
                        set(zf.namelist()),
                        {
                            "audit_report.pdf",
                            "records.jsonl",
                            "dq_report.json",
                            "ai_audit_prompt.md",
                            "manifest.json",
                        },
                    )

    async def test_export_progress_events_and_operation_status_endpoints(self) -> None:
        from backend.services.semantic.export.progress import get_export_progress_registry
        from backend.services.semantic.orchestrator.events import get_event_broker

        registry = get_export_progress_registry()
        registry.clear()
        broker = get_event_broker()

        with (
            patch("backend.routers.semantic.get_db_safe", return_value=self.db),
            patch("backend.routers.semantic.minio_service", self.minio),
            patch(
                "backend.services.semantic.export.audit_pdf._render_playwright_pdf_sync",
                side_effect=RuntimeError("Force pillow fallback"),
            ),
        ):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000") as client:
                # 1. Unknown operation returns 404
                r_404 = await client.get("/api/semantic/exports/operations/op-does-not-exist")
                self.assertEqual(r_404.status_code, 404)
                self.assertEqual(r_404.json()["detail"]["code"], "EXPORT_OPERATION_NOT_FOUND")

                # 2. Bulk export with operation_id emits ordered events and stores completed status
                r_exp = await client.post(
                    "/api/semantic/exports",
                    json={
                        "manga_id": self.manga_id,
                        "format": "audit_pdf",
                        "coords": "normalized",
                        "include_page_images": True,
                        "include_pdf": True,
                        "operation_id": "op-int-1",
                    },
                )
                self.assertEqual(r_exp.status_code, 202)
                exp_id = r_exp.json()["export_id"]

                r_op = await client.get("/api/semantic/exports/operations/op-int-1")
                self.assertEqual(r_op.status_code, 200)
                op_data = r_op.json()
                self.assertEqual(op_data["state"], "completed")
                self.assertEqual(op_data["progress_pct"], 100)
                self.assertEqual(op_data["export_id"], exp_id)

                recent = await broker.get_recent_activity(limit=200)
                phases = [
                    e.get("phase") for e in recent if e.get("source") == "export" and e.get("run_id") == "op-int-1"
                ]
                for expected_phase in ("resolve", "records", "dq", "media", "pdf", "overlays", "package", "done"):
                    self.assertIn(expected_phase, phases, f"Missing phase {expected_phase} in {phases}")
                self.assertEqual(phases[-1], "done")

                # Activity snapshot exposes active_exports and clears finished job
                r_snap = await client.get("/api/semantic/activity/snapshot")
                self.assertEqual(r_snap.status_code, 200)
                self.assertEqual(r_snap.json()["active_exports"], [])

                # 3. Single-page PDF & ZIP emit progress events & expose operation status
                r_pg_pdf = await client.get(f"/api/semantic/pages/{self.page_uid}/audit.pdf?operation_id=op-pg-1")
                self.assertEqual(r_pg_pdf.status_code, 200)
                r_op_pg1 = await client.get("/api/semantic/exports/operations/op-pg-1")
                self.assertEqual(r_op_pg1.status_code, 200)
                self.assertEqual(r_op_pg1.json()["state"], "completed")

                r_pg_zip = await client.get(
                    f"/api/semantic/pages/{self.page_uid}/audit-bundle.zip?operation_id=op-pg-2"
                )
                self.assertEqual(r_pg_zip.status_code, 200)
                r_op_pg2 = await client.get("/api/semantic/exports/operations/op-pg-2")
                self.assertEqual(r_op_pg2.status_code, 200)
                self.assertEqual(r_op_pg2.json()["state"], "completed")

                recent2 = await broker.get_recent_activity(limit=200)
                self.assertTrue(any(e.get("source") == "export" and e.get("run_id") == "op-pg-1" for e in recent2))
                self.assertTrue(any(e.get("source") == "export" and e.get("run_id") == "op-pg-2" for e in recent2))
        registry.clear()
