"""TDD unit & API contract tests for full-GUI Semantic Lab settings, worker, models, QA policy & ops."""

from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
import pytest

from backend.main import app
from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.store.vector_store import InMemoryVectorStore, VectorRow
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


def test_semantic_settings_from_magic_mock_with_new_gui_fields() -> None:
    mock_settings = MagicMock()
    mock_settings.semantic_enabled = True
    mock_settings.semantic_profile = "cpu"
    mock_settings.semantic_vlm_backend = "off"
    sem = SemanticSettings.from_app_settings(mock_settings)
    assert sem.enabled is True
    assert sem.auto_start_worker is False
    assert sem.vlm_gemini_model == "gemini-2.5-flash"
    assert sem.vlm_openai_api_key == ""


class GuiConfigAndOpsTests(unittest.IsolatedAsyncioTestCase):
    async def test_config_service_masking_secrets_env_sync_and_reset(self) -> None:
        from backend.config import Settings
        from backend.services.semantic.config_service import (
            SemanticConfigService,
            sync_semantic_settings_from_db,
        )

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            env_file = tmp_path / ".env"
            env_file.write_text("# Keep comment\nMONGO_DB=manga\nSEMANTIC_ENABLED=false\n", encoding="utf-8")

            app_cfg = Settings(_env_file=None, semantic_enabled=False, gemini_api_key="AIzaSySecretKey1234")
            db = InMemoryAsyncDB()
            svc = SemanticConfigService(db=db, env_path=env_file, app_settings=app_cfg)

            snap0 = await svc.get_effective_settings()
            self.assertFalse(snap0["enabled"])
            self.assertTrue(snap0["has_gemini_api_key"])
            self.assertTrue(snap0["gemini_api_key_hint"].endswith("1234"))
            self.assertNotIn("AIzaSySecretKey1234", str(snap0))

            updated = await svc.update_settings(
                {
                    "enabled": True,
                    "vlm_backend": "openai_compat",
                    "vlm_openai_api_key": "sk-test-secret-9988",
                    "gemini_api_key": None,
                },
                persist_to_env=True,
                actor="ui-tester",
            )
            self.assertTrue(updated["enabled"])
            self.assertTrue(updated["has_gemini_api_key"])
            self.assertTrue(updated["has_vlm_openai_api_key"])
            self.assertTrue(updated["vlm_openai_api_key_hint"].endswith("9988"))
            self.assertNotIn("sk-test-secret-9988", str(updated))

            env_text = env_file.read_text(encoding="utf-8")
            self.assertIn("# Keep comment", env_text)
            self.assertIn("MONGO_DB=manga", env_text)
            self.assertIn("SEMANTIC_ENABLED=true", env_text)
            self.assertIn("SEMANTIC_VLM_BACKEND=openai_compat", env_text)

            audits = await db["audit_logs"].find({}).to_list(20)
            self.assertTrue(audits)
            self.assertNotIn("sk-test-secret-9988", str(audits))
            self.assertNotIn("AIzaSySecretKey1234", str(audits))

            cleared = await svc.update_settings({"vlm_openai_api_key": ""}, persist_to_env=False)
            self.assertFalse(cleared["has_vlm_openai_api_key"])

            with pytest.raises(ValueError):
                await svc.update_settings({"artifact_prefix": "semantic/\nbad=1"}, persist_to_env=False)
            with pytest.raises(ValueError):
                await svc.update_settings({"runtime_python_path": str(tmp_path / "missing.exe")}, persist_to_env=False)

            fresh = Settings(_env_file=None, semantic_enabled=False)
            await sync_semantic_settings_from_db(db, target_settings=fresh)
            self.assertTrue(fresh.semantic_enabled)
            self.assertEqual(fresh.semantic_vlm_backend, "openai_compat")

            reset_res = await svc.reset_settings(persist_to_env=True)
            self.assertFalse(reset_res["enabled"])
            self.assertEqual(reset_res["vlm_backend"], "off")
            self.assertIsNone(await db["settings"].find_one({"_id": "semantic_config"}))

    async def test_config_router_accessible_when_semantic_disabled(self) -> None:
        from backend.config import Settings

        db = InMemoryAsyncDB()
        fake_settings = Settings(_env_file=None, semantic_enabled=False)
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env"
            env_file.write_text("SEMANTIC_ENABLED=false\n", encoding="utf-8")

            with (
                patch("backend.routers.semantic.settings", fake_settings),
                patch("backend.services.semantic.config.settings", fake_settings),
                patch("backend.services.semantic.config_service.DEFAULT_ENV_PATH", env_file),
                patch("backend.routers.semantic.get_db_safe", return_value=db),
            ):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000"
                ) as client:
                    res_cap = await client.get("/api/semantic/capabilities")
                    self.assertEqual(res_cap.status_code, 503)
                    self.assertEqual(res_cap.json()["detail"]["code"], "SEMANTIC_DISABLED")

                    res_get = await client.get("/api/semantic/settings")
                    self.assertEqual(res_get.status_code, 200)
                    self.assertFalse(res_get.json()["enabled"])

                    res_put = await client.put(
                        "/api/semantic/settings",
                        json={"enabled": True, "persist_to_env": False},
                    )
                    self.assertEqual(res_put.status_code, 200)
                    self.assertTrue(res_put.json()["enabled"])
                    self.assertTrue(fake_settings.semantic_enabled)

                    res_cap2 = await client.get("/api/semantic/capabilities")
                    self.assertEqual(res_cap2.status_code, 200)

    async def test_qa_policy_save_reset_and_routes(self) -> None:
        from backend.config import Settings
        from backend.services.semantic.qa.policy import (
            load_effective_qa_policy,
            reset_local_qa_policy,
            save_local_qa_policy,
        )

        with tempfile.TemporaryDirectory() as tmp:
            policy_file = Path(tmp) / "qa_policy.local.yaml"
            cfg, h0 = load_effective_qa_policy(override_path=policy_file)
            self.assertTrue(bool(h0))
            updated_payload = cfg.model_dump()
            updated_payload["routing"]["hitl_max_open"] = 85

            saved_cfg, h1 = await save_local_qa_policy(updated_payload, override_path=policy_file, db=InMemoryAsyncDB())
            self.assertEqual(saved_cfg.routing.hitl_max_open, 85)
            self.assertNotEqual(h1, h0)
            self.assertTrue(policy_file.is_file())

            reset_cfg, _ = await reset_local_qa_policy(override_path=policy_file, db=InMemoryAsyncDB())
            self.assertEqual(reset_cfg.routing.hitl_max_open, 50)
            self.assertFalse(policy_file.exists())

            db = InMemoryAsyncDB()
            fake_settings = Settings(_env_file=None, semantic_enabled=True, semantic_qa_policy_file=str(policy_file))
            with (
                patch("backend.routers.semantic.settings", fake_settings),
                patch("backend.services.semantic.config.settings", fake_settings),
                patch("backend.services.semantic.qa.policy.settings", fake_settings),
                patch("backend.routers.semantic.get_db_safe", return_value=db),
            ):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000"
                ) as client:
                    g = await client.get("/api/semantic/qa/policy")
                    self.assertEqual(g.status_code, 200)
                    self.assertIn("config", g.json())
                    self.assertIn("config_hash", g.json())

                    p = await client.put("/api/semantic/qa/policy", json={"config": updated_payload})
                    self.assertEqual(p.status_code, 200)
                    self.assertEqual(p.json()["config"]["routing"]["hitl_max_open"], 85)

                    r = await client.post("/api/semantic/qa/policy/reset")
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.json()["config"]["routing"]["hitl_max_open"], 50)

    async def test_model_catalog_and_uninstall_guard(self) -> None:
        from backend.services.semantic.registry.model_manager import ModelManager

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            sem = SemanticSettings(enabled=True, models_dir=str(tmp_path))
            db = InMemoryAsyncDB()
            mgr = ModelManager(sem_settings=sem, db=db, probe={"cuda": False, "vram_mb": 0})

            mdir = tmp_path / "wd_swinv2_v3"
            mdir.mkdir(parents=True)
            (mdir / "manifest.json").write_text(
                '{"model_key":"wd_swinv2_v3","status":"verified","revision":"'
                + ("a" * 40)
                + '","weights_sha256":"'
                + ("b" * 64)
                + '"}',
                encoding="utf-8",
            )

            catalog = await mgr.list_catalog_status()
            self.assertEqual(len(catalog), 14)
            wd_row = next(r for r in catalog if r["model_key"] == "wd_swinv2_v3")
            self.assertEqual(wd_row["status"], "verified")
            self.assertIn("ctx.tags", wd_row["stages"])

            with pytest.raises(KeyError):
                await mgr.uninstall_model("unknown_model")

            out = await mgr.uninstall_model("wd_swinv2_v3")
            self.assertTrue(out["removed"])
            self.assertFalse(mdir.exists())

    async def test_admin_reconcile_vectors_and_backup_path_guard(self) -> None:
        from backend.services.semantic.qa.admin_service import AdminService

        db = InMemoryAsyncDB()
        vs = InMemoryVectorStore()
        await vs.upsert(
            "sf_vec__test",
            [
                VectorRow(
                    vector_id="v-orphan",
                    subject_type="page",
                    page_uid="p1",
                    manga_id="m1",
                    chapter_id="c1",
                    content_sha256="a" * 64,
                    slot="vis.siglip2",
                    idempotency_key="k1",
                    vector=[0.1, 0.2],
                )
            ],
        )

        svc = AdminService(db=db, vector_store=vs)
        dry = await svc.reconcile(dry_run=True, include_vectors=True)
        self.assertEqual(dry["vectors"]["orphan_vectors"], 1)
        self.assertEqual(dry["vectors"]["deleted_orphan_vectors"], 0)

        fix = await svc.reconcile(dry_run=False, include_vectors=True)
        self.assertEqual(fix["vectors"]["deleted_orphan_vectors"], 1)

        with pytest.raises(ValueError):
            await svc.backup_metadata(directory=".", writers_paused=False)

        with tempfile.TemporaryDirectory() as ext_tmp:
            mock_client = MagicMock()
            mock_client.__getitem__.return_value = MagicMock()
            with (
                patch("pymongo.MongoClient", return_value=mock_client),
                patch("scripts.backup_metadata.backup", return_value={"collections": 0, "ok": True}) as m_bk,
            ):
                bk = await svc.backup_metadata(directory=ext_tmp, writers_paused=False)
                self.assertTrue(bk["ok"])
                m_bk.assert_called_once()
                mock_client.close.assert_called_once()

    async def test_drift_check_auto_sample_and_golden_dry_run_labels(self) -> None:
        from backend.config import Settings

        db = InMemoryAsyncDB()
        fake_settings = Settings(_env_file=None, semantic_enabled=True)
        with (
            patch("backend.routers.semantic.settings", fake_settings),
            patch("backend.services.semantic.config.settings", fake_settings),
            patch("backend.routers.semantic.get_db_safe", return_value=db),
        ):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://127.0.0.1:8000"
            ) as client:
                res_low = await client.post("/api/semantic/qa/drift/check", json={"stage_key": "txt.ocr"})
                self.assertEqual(res_low.status_code, 422)

                base_t = datetime.now(timezone.utc) - timedelta(hours=1)
                for i in range(24):
                    await db["sf_features"].insert_one(
                        {
                            "stage_key": "txt.ocr",
                            "publish_state": "published",
                            "created_at": base_t + timedelta(minutes=i),
                            "quality": {"raw_conf": 0.9 if i < 12 else 0.5},
                        }
                    )
                res_ok = await client.post("/api/semantic/qa/drift/check", json={"stage_key": "txt.ocr"})
                self.assertEqual(res_ok.status_code, 200)
                self.assertIn("psi", res_ok.json())

                await db["sf_page_curation"].insert_one(
                    {"page_uid": "p-g1", "manga_id": "m1", "chapter_id": "c1", "effective_eligible": True}
                )
                res_gold_dry = await client.post(
                    "/api/semantic/qa/golden/build",
                    json={"target_n": 10, "unseen_author_ratio": 0.2, "seed": 42, "dry_run": True},
                )
                self.assertEqual(res_gold_dry.status_code, 200)
                self.assertFalse(res_gold_dry.json()["persisted"])
                self.assertEqual(await db["sf_golden_splits"].count_documents({}), 0)

                res_lbl = await client.post(
                    "/api/semantic/qa/golden/labels",
                    json={"page_uid": "p-g1", "manga_id": "m1", "label_level": "L1", "payload": {"panel_count": 4}},
                )
                self.assertEqual(res_lbl.status_code, 200)

                res_list = await client.get("/api/semantic/qa/golden/labels")
                self.assertEqual(res_list.status_code, 200)
                self.assertEqual(len(res_list.json()["items"]), 1)

    async def test_worker_manager_and_ops_runner(self) -> None:
        from backend.services.semantic.ops_service import SemanticOpsRunner
        from backend.services.semantic.worker_manager import SemanticWorkerManager

        fake_proc = MagicMock()
        fake_proc.pid = 42424
        fake_proc.poll.return_value = None
        fake_proc.stdout = None

        mgr = SemanticWorkerManager()
        with patch("subprocess.Popen", return_value=fake_proc):
            started = mgr.start()
            self.assertTrue(started["running"])
            self.assertEqual(started["pid"], 42424)
            st = await mgr.get_status(db=InMemoryAsyncDB())
            self.assertTrue(st["running"])
            stopped = mgr.stop()
            self.assertFalse(stopped["running"])

        ops = SemanticOpsRunner()
        with pytest.raises(ValueError):
            await ops.start_task("unknown_dangerous_op", {})

        t_probe = await ops.start_task("probe_env", {})
        done_probe = await ops.wait_task(t_probe["task_id"], timeout_s=15.0)
        self.assertEqual(done_probe["state"], "succeeded")
        self.assertIn("recommended_profile", done_probe["result"])
        self.assertIn("services", done_probe["result"])

        t_check = await ops.start_task("check_consistency", {})
        self.assertEqual(t_check["kind"], "check_consistency")
        done_check = await ops.wait_task(t_check["task_id"], timeout_s=10.0)
        self.assertEqual(done_check["state"], "succeeded")

        t_head = await ops.start_task("train_linear_heads", {"head_name": "shot_angle"}, db=InMemoryAsyncDB())
        done_head = await ops.wait_task(t_head["task_id"], timeout_s=10.0)
        self.assertEqual(done_head["state"], "succeeded")
        self.assertEqual(done_head["result"]["status"], "blocked")
        self.assertEqual(done_head["result"]["code"], "INSUFFICIENT_HUMAN_LABELS")
