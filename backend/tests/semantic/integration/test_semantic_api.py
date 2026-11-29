"""Integration tests for Semantic Lab router skeleton & 503 disabled guard (SF-009)."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import httpx

from backend.main import app
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class SemanticApiSkeletonTests(unittest.IsolatedAsyncioTestCase):
    async def test_returns_503_when_semantic_disabled(self):
        with patch("backend.routers.semantic.settings") as mock_settings:
            mock_settings.semantic_enabled = False
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8000",
            ) as client:
                res = await client.get("/api/semantic/capabilities")
                self.assertEqual(res.status_code, 503)
                body = res.json()
                self.assertEqual(body["detail"]["code"], "SEMANTIC_DISABLED")

                res2 = await client.get("/api/semantic/stages")
                self.assertEqual(res2.status_code, 503)

    async def test_capabilities_and_stages_when_enabled(self):
        db = InMemoryAsyncDB()
        with (
            patch("backend.routers.semantic.settings") as mock_settings,
            patch("backend.routers.semantic.get_db_safe", return_value=db),
        ):
            mock_settings.semantic_enabled = True
            mock_settings.semantic_profile = "cpu"
            mock_settings.semantic_runtime_python_path = ""
            mock_settings.semantic_models_dir = "./semantic_models"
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
            mock_settings.semantic_thresholds_file = "backend/semantic_thresholds.local.yaml"
            mock_settings.semantic_qa_policy_file = "backend/semantic_qa_policy.local.yaml"
            mock_settings.semantic_export_ttl_days = 14
            mock_settings.semantic_qa_enabled = True
            mock_settings.semantic_psi_lock_enabled = True

            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8000",
            ) as client:
                cap_res = await client.get("/api/semantic/capabilities")
                self.assertEqual(cap_res.status_code, 200, cap_res.text)
                cap = cap_res.json()
                self.assertEqual(cap["profile"], "cpu")
                self.assertEqual(len(cap["stages"]), 41)
                self.assertTrue(all(s["status"] != "ready" for s in cap["stages"] if s["key"] == "vis.siglip2"))

                stg_res = await client.get("/api/semantic/stages")
                self.assertEqual(stg_res.status_code, 200, stg_res.text)
                stages = stg_res.json()
                self.assertEqual(len(stages), 41)
                keys = {s["key"] for s in stages}
                self.assertIn("cur.t1_stats", keys)
                self.assertIn("seq.mnkg", keys)
