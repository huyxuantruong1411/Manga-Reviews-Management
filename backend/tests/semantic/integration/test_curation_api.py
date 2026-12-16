"""Integration tests for Curation background tasks & `/api/semantic/curation/*` endpoints (SF-106)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx

from backend.main import app
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_library, make_page


def _configure_semantic_settings(
    mock_settings,
    *,
    enabled: bool = True,
    thresholds_path: str = "",
    models_dir: str = "",
) -> None:
    mock_settings.semantic_enabled = enabled
    mock_settings.semantic_profile = "cpu"
    mock_settings.semantic_runtime_python_path = ""
    mock_settings.semantic_models_dir = models_dir or str(Path(tempfile.gettempdir()) / "sf_test_empty_models")
    mock_settings.semantic_lance_dir = "./lance_data"
    mock_settings.semantic_artifact_prefix = "semantic/"
    mock_settings.semantic_allow_noncommercial_models = False
    mock_settings.semantic_allow_cpu_slow = False
    mock_settings.semantic_vlm_backend = "off"
    mock_settings.semantic_vlm_allow_external_upload = False
    mock_settings.semantic_vlm_max_pages_per_job = 200
    mock_settings.semantic_max_pages_per_job = 5000
    mock_settings.semantic_max_pages_per_set = 50000
    mock_settings.semantic_confirm_pages = 1000
    mock_settings.semantic_gpu_concurrency = 1
    mock_settings.semantic_cpu_concurrency = 2
    mock_settings.semantic_respect_translation_gpu = True
    mock_settings.semantic_lease_seconds_cpu = 90
    mock_settings.semantic_lease_seconds_gpu = 180
    mock_settings.semantic_staged_ttl_min = 60
    mock_settings.semantic_artifact_warn_gb = 20
    mock_settings.semantic_auto_curate_on_import = False
    mock_settings.semantic_hitl_max_open = 50
    mock_settings.semantic_thresholds_file = thresholds_path or "backend/semantic_thresholds.local.yaml"
    mock_settings.semantic_qa_policy_file = "backend/semantic_qa_policy.local.yaml"
    mock_settings.semantic_export_ttl_days = 14
    mock_settings.semantic_qa_enabled = True
    mock_settings.semantic_psi_lock_enabled = True


class CurationApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_curation_endpoints_disabled_returns_503(self) -> None:
        with patch("backend.routers.semantic.settings") as mock_settings:
            _configure_semantic_settings(mock_settings, enabled=False)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8000",
            ) as client:
                r1 = await client.get("/api/semantic/curation/summary")
                self.assertEqual(r1.status_code, 503)
                self.assertEqual(r1.json()["detail"]["code"], "SEMANTIC_DISABLED")

                r2 = await client.post("/api/semantic/curation/scan", json={"manga_ids": ["m1"]})
                self.assertEqual(r2.status_code, 503)

    async def test_curation_scan_queue_summary_pages_override_labels_and_thresholds(self) -> None:
        lib = make_library(n_manga=1, chapters=3, pages=5, seed=42)
        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        await db.mangas.insert_many(lib["mangas"])
        await db.chapters.insert_many(lib["chapters"])
        for p in lib["pages"]:
            minio.put_object_bytes(p["object_key"], p["bytes"], "image/png")

        # Mark one page corrupt to verify 409 on force_include
        _, corrupt_raw, _ = make_page("corrupt_bytes")
        ch1 = await db.chapters.find_one({"_id": "c-syn-1-1"})
        corrupt_uid = ch1["pages"][1]["page_uid"]
        minio.put_object_bytes(ch1["pages"][1]["object_key"], corrupt_raw, "image/jpeg")

        fake_pool = MagicMock()
        fake_pool.enqueue_job = AsyncMock(return_value=MagicMock(job_id="arq-job-1"))

        with tempfile.TemporaryDirectory() as tmp:
            thr_file = str(Path(tmp) / "semantic_thresholds.local.yaml")
            empty_models = Path(tmp) / "empty_models"
            empty_models.mkdir(exist_ok=True)
            with (
                patch("backend.routers.semantic.settings") as mock_router_settings,
                patch("backend.services.semantic.config.settings", mock_router_settings),
                patch("backend.routers.semantic.get_db_safe", return_value=db),
                patch("backend.routers.semantic.minio_service", minio),
                patch("backend.routers.semantic.get_arq_pool", new=AsyncMock(return_value=fake_pool)),
            ):
                _configure_semantic_settings(
                    mock_router_settings,
                    enabled=True,
                    thresholds_path=thr_file,
                    models_dir=str(empty_models),
                )

                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://127.0.0.1:8000",
                ) as client:
                    # Extra field rejected (StrictRequestModel)
                    bad_req = await client.post(
                        "/api/semantic/curation/scan",
                        json={"manga_ids": ["m-syn-1"], "unexpected_field": 123},
                    )
                    self.assertEqual(bad_req.status_code, 422)

                    # Enqueue curation scan -> 202
                    scan_res = await client.post(
                        "/api/semantic/curation/scan",
                        json={"manga_ids": ["m-syn-1"]},
                    )
                    self.assertEqual(scan_res.status_code, 202, scan_res.text)
                    scan_data = scan_res.json()
                    run_id = scan_data["run_id"]
                    fake_pool.enqueue_job.assert_awaited()

                    # Execute the task body inline as ARQ worker would
                    from backend.services.semantic.curation.service import CurationService

                    svc = CurationService(db=db, minio_svc=minio)
                    await svc.scan_scope({"manga_ids": ["m-syn-1"]}, run_id=run_id)

                    run_status = await client.get(f"/api/semantic/curation/runs/{run_id}")
                    self.assertEqual(run_status.status_code, 200)
                    self.assertEqual(run_status.json()["state"], "completed")

                    # Summary & pages
                    sum_res = await client.get("/api/semantic/curation/summary", params={"manga_id": "m-syn-1"})
                    self.assertEqual(sum_res.status_code, 200)
                    self.assertEqual(sum_res.json()["total"], 15)

                    pages_res = await client.get(
                        "/api/semantic/curation/pages", params={"manga_id": "m-syn-1", "limit": 5}
                    )
                    self.assertEqual(pages_res.status_code, 200)
                    pdata = pages_res.json()
                    self.assertEqual(len(pdata["items"]), 5)
                    self.assertTrue(pdata["items"][0]["thumb_url"].startswith("http"))
                    self.assertNotIn("object_key", pdata["items"][0])

                    # Override corrupt page -> 409
                    ov_corrupt = await client.patch(
                        f"/api/semantic/curation/pages/{corrupt_uid}/override",
                        json={"mode": "force_include", "note": "override corrupt"},
                    )
                    self.assertEqual(ov_corrupt.status_code, 409)
                    self.assertEqual(ov_corrupt.json()["detail"]["code"], "OVERRIDE_FORBIDDEN_CORRUPT")

                    # Review queue + labels
                    rq = await client.get("/api/semantic/curation/review-queue", params={"limit": 5})
                    self.assertEqual(rq.status_code, 200)
                    self.assertGreaterEqual(len(rq.json()["items"]), 1)

                    target_uid = ch1["pages"][0]["page_uid"]
                    lbl_res = await client.post(
                        "/api/semantic/curation/labels",
                        json={"page_uid": target_uid, "label": "junk", "junk_kind": "cover", "note": "volume cover"},
                    )
                    self.assertEqual(lbl_res.status_code, 200)
                    self.assertEqual(lbl_res.json()["page"]["effective_status"], "EXCLUDED_MANUAL")

                    # GET & PUT thresholds + what_if
                    thr_get = await client.get("/api/semantic/curation/thresholds")
                    self.assertEqual(thr_get.status_code, 200)
                    thr_payload = thr_get.json()["thresholds"]
                    thr_payload["low_information"]["strict"] = True

                    what_if_res = await client.post(
                        "/api/semantic/curation/scan",
                        json={"manga_ids": ["m-syn-1"], "what_if": True, "thresholds": thr_payload},
                    )
                    self.assertEqual(what_if_res.status_code, 200)
                    self.assertEqual(what_if_res.json()["mode"], "what_if")

                    thr_put = await client.put("/api/semantic/curation/thresholds", json={"thresholds": thr_payload})
                    self.assertEqual(thr_put.status_code, 200)
                    self.assertEqual(thr_put.json()["stale_marked"], 15)
