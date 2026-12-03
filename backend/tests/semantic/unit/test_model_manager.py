"""Unit & contract tests for Model Manager, VRAM budget planner, and `install_models.py` (`08 §6`, SF-300)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from backend.config import Settings
from backend.services.semantic.config import SemanticSettings
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class ModelManagerTests(unittest.IsolatedAsyncioTestCase):
    async def test_dry_run_and_license_policy_gating(self) -> None:
        from backend.services.semantic.registry.model_manager import (
            ModelManager,
            ModelPolicyError,
        )

        with tempfile.TemporaryDirectory() as tmp:
            sem_default = SemanticSettings.from_app_settings(
                Settings(
                    _env_file=None,
                    semantic_enabled=True,
                    semantic_models_dir=tmp,
                    semantic_allow_noncommercial_models=False,
                )
            )
            db = InMemoryAsyncDB()
            mgr = ModelManager(sem_settings=sem_default, db=db)

            plans = mgr.dry_run(["wd_swinv2_v3", "magi_v2", "emonet"])
            by_key = {p.model_key: p for p in plans}
            self.assertTrue(by_key["wd_swinv2_v3"].allowed)
            self.assertEqual(by_key["wd_swinv2_v3"].license_class, "permissive")
            self.assertFalse(by_key["magi_v2"].allowed)
            self.assertEqual(by_key["magi_v2"].reason, "LICENSE_NC_BLOCKED")
            self.assertFalse(by_key["emonet"].allowed)
            self.assertEqual(by_key["emonet"].reason, "LICENSE_EXCLUDED")
            # Zero files written on dry_run
            self.assertEqual(list(Path(tmp).iterdir()), [])

            # Attempting to install excluded model ALWAYS fails even with NC flags
            sem_nc = SemanticSettings.from_app_settings(
                Settings(
                    _env_file=None,
                    semantic_enabled=True,
                    semantic_models_dir=tmp,
                    semantic_allow_noncommercial_models=True,
                )
            )
            mgr_nc = ModelManager(sem_settings=sem_nc, db=db)
            with self.assertRaises(ModelPolicyError) as ctx_ex:
                await mgr_nc.install_model("emonet", acknowledge_license=True)
            self.assertEqual(ctx_ex.exception.code, "LICENSE_EXCLUDED")

            # Attempting to install NC model with env=True but without --i-understand-license fails
            with self.assertRaises(ModelPolicyError) as ctx_ack:
                await mgr_nc.install_model("magi_v2", acknowledge_license=False)
            self.assertEqual(ctx_ack.exception.code, "LICENSE_ACK_REQUIRED")

    async def test_pinned_revision_sha256_manifest_smoke_and_tamper_detection(self) -> None:
        import sys

        from backend.services.semantic.config import REPO_ROOT

        rt_dir = str(REPO_ROOT / "services" / "semantic-runtime")
        if rt_dir not in sys.path:
            sys.path.insert(0, rt_dir)

        from semantic_rt.models import MissingModelError, verify_model_ref
        from semantic_rt.protocol import ModelRef

        from backend.services.semantic.registry.model_manager import (
            ModelManager,
            ModelVerificationError,
        )

        pinned_rev = "627aef95638667ddcaa3ac8ae625e88ea5b02f51"

        def _fake_resolver(hf_id: str, requested_rev: str) -> str:
            self.assertEqual(hf_id, "SmilingWolf/wd-swinv2-tagger-v3")
            return pinned_rev

        def _fake_downloader(
            hf_id: str, revision: str, target_dir: Path, allow_patterns: list[str] | None
        ) -> list[Path]:
            self.assertEqual(revision, pinned_rev)
            (target_dir / "config.json").write_text('{"arch":"swinv2"}', encoding="utf-8")
            (target_dir / "selected_tags.csv").write_text("tag_id,name,category\n0,1girl,0\n", encoding="utf-8")
            (target_dir / "model.onnx").write_bytes(b"FAKE_ONNX_WEIGHTS_V3")
            return [
                target_dir / "config.json",
                target_dir / "selected_tags.csv",
                target_dir / "model.onnx",
            ]

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_models_dir=tmp)
            )
            db = InMemoryAsyncDB()
            mgr = ModelManager(
                sem_settings=sem,
                db=db,
                revision_resolver=_fake_resolver,
                downloader=_fake_downloader,
                smoke_verifier=lambda mk, mdir, mf: {"ok": True, "runtime": "test_smoke"},
            )
            rec = await mgr.install_model("wd_swinv2_v3")
            self.assertEqual(rec["status"], "verified")
            self.assertEqual(rec["revision"], pinned_rev)
            self.assertEqual(len(rec["weights_sha256"]), 64)

            # DB record updated
            db_doc = await db.sf_model_registry.find_one({"model_key": "wd_swinv2_v3"})
            self.assertIsNotNone(db_doc)
            assert db_doc is not None
            self.assertEqual(db_doc["status"], "verified")
            self.assertEqual(db_doc["revision"], pinned_rev)
            self.assertEqual(db_doc["weights_sha256"], rec["weights_sha256"])

            # Runtime `verify_model_ref` accepts the generated manifest
            mref = ModelRef(
                model_key="wd_swinv2_v3",
                dir=str(Path(tmp) / "wd_swinv2_v3"),
                weights_sha256=rec["weights_sha256"],
            )
            verified_dir = verify_model_ref(mref)
            self.assertEqual(verified_dir, Path(tmp) / "wd_swinv2_v3")

            # Tamper with weights file -> deep verification catches SHA mismatch
            (Path(tmp) / "wd_swinv2_v3" / "model.onnx").write_bytes(b"CORRUPTED_BYTES")
            with self.assertRaises(ModelVerificationError):
                mgr.verify_local_model("wd_swinv2_v3", verify_file_hashes=True)

            # Corrupt manifest hash -> runtime `verify_model_ref` rejects
            manifest_path = Path(tmp) / "wd_swinv2_v3" / "manifest.json"
            bad_mf = json.loads(manifest_path.read_text(encoding="utf-8"))
            bad_mf["weights_sha256"] = "0" * 64
            manifest_path.write_text(json.dumps(bad_mf), encoding="utf-8")
            with self.assertRaises(MissingModelError):
                verify_model_ref(mref)

    async def test_smoke_failure_marks_failed_never_verified(self) -> None:
        from backend.services.semantic.registry.model_manager import (
            ModelManager,
            ModelVerificationError,
        )

        with tempfile.TemporaryDirectory() as tmp:
            sem = SemanticSettings.from_app_settings(
                Settings(_env_file=None, semantic_enabled=True, semantic_models_dir=tmp)
            )
            db = InMemoryAsyncDB()
            mgr = ModelManager(
                sem_settings=sem,
                db=db,
                revision_resolver=lambda _hf, _rev: "a" * 40,
                downloader=lambda _hf, _rev, tdir, _pat: [
                    p for p in [tdir / "w.bin"] if p.write_bytes(b"123") is not None
                ],
                smoke_verifier=lambda _mk, _mdir, _mf: {"ok": False, "error": "ONNX load error"},
            )
            with self.assertRaises(ModelVerificationError):
                await mgr.install_model("wd_swinv2_v3")
            db_doc = await db.sf_model_registry.find_one({"model_key": "wd_swinv2_v3"})
            assert db_doc is not None
            self.assertEqual(db_doc["status"], "failed")

    def test_vram_budget_planner_and_cli_dry_run(self) -> None:
        from backend.services.semantic.registry.model_manager import plan_vram_execution
        from scripts.semantic.install_models import run_cli

        # 1) Ample VRAM on GTX 1660 Ti (5500 MB free vs 1450 MB model)
        fit_ok = plan_vram_execution(
            1450,
            {"cuda": True, "vram_mb": 6144, "free_vram_mb": 5500},
            batch_size=8,
            allow_cpu_slow=False,
        )
        self.assertTrue(fit_ok["ok"])
        self.assertEqual(fit_ok["device"], "cuda")
        self.assertEqual(fit_ok["batch_size"], 8)

        # 2) Tight VRAM -> halves batch size
        fit_tight = plan_vram_execution(
            1450,
            {"cuda": True, "vram_mb": 6144, "free_vram_mb": 1600},
            batch_size=8,
            allow_cpu_slow=False,
        )
        self.assertTrue(fit_tight["ok"])
        self.assertEqual(fit_tight["batch_size"], 4)
        self.assertIn("VRAM_TIGHT_BATCH_HALVED", fit_tight["warnings"])

        # 3) Insufficient VRAM with cpu_slow allowed -> falls back cleanly
        fit_cpu = plan_vram_execution(
            2200,
            {"cuda": False, "vram_mb": 0, "free_vram_mb": 0},
            batch_size=8,
            allow_cpu_slow=True,
        )
        self.assertTrue(fit_cpu["ok"])
        self.assertEqual(fit_cpu["device"], "cpu")
        self.assertEqual(fit_cpu["mode"], "cpu_slow")

        # 4) Insufficient VRAM without cpu_slow -> rejected
        fit_fail = plan_vram_execution(
            2200,
            {"cuda": False, "vram_mb": 0, "free_vram_mb": 0},
            batch_size=8,
            allow_cpu_slow=False,
        )
        self.assertFalse(fit_fail["ok"])
        self.assertEqual(fit_fail["code"], "NO_GPU")

        # 5) CLI dry-run exits 0 for permissive model, exits 2 when NC model requested without flags
        with tempfile.TemporaryDirectory() as tmp:
            code_ok = run_cli(["--models", "wd_swinv2_v3", "--dry-run", "--models-dir", tmp])
            self.assertEqual(code_ok, 0)
            code_nc = run_cli(["--models", "magi_v2", "--dry-run", "--models-dir", tmp])
            self.assertEqual(code_nc, 2)
