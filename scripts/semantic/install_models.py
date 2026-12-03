"""CLI for explicit Semantic Feature Extraction model inspection, dry-run & installation (`08 §6`, SF-300).

Usage examples:
  uv run --project backend python scripts/semantic/install_models.py --list
  uv run --project backend python scripts/semantic/install_models.py --models wd_swinv2_v3 --dry-run
  uv run --project backend python scripts/semantic/install_models.py --models wd_swinv2_v3 --sync-db
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Semantic Feature Extraction explicit model manager")
    p.add_argument("--list", action="store_true", help="List all registered models, licenses, VRAM & local status")
    p.add_argument("--models", type=str, default="", help="Comma-separated model_key list to inspect or install")
    p.add_argument("--dry-run", action="store_true", help="Print license/VRAM/policy plan without downloading")
    p.add_argument("--verify", action="store_true", help="Re-verify SHA-256 hashes of locally installed models")
    p.add_argument("--models-dir", type=str, default="", help="Override SEMANTIC_MODELS_DIR")
    p.add_argument(
        "--i-understand-license",
        action="store_true",
        help="Confirm non-commercial license restrictions (also requires SEMANTIC_ALLOW_NONCOMMERCIAL_MODELS=true)",
    )
    p.add_argument("--sync-db", action="store_true", help="Sync verified manifest into MongoDB sf_model_registry")
    return p


async def _run_async(args: argparse.Namespace) -> int:
    from backend.config import settings
    from backend.services.semantic.config import SemanticSettings
    from backend.services.semantic.registry.model_manager import (
        ModelManager,
        ModelPolicyError,
        ModelVerificationError,
        inspect_local_verified_manifests,
        probe_vram_budget,
    )

    sem = SemanticSettings.from_app_settings(settings)
    if args.models_dir:
        sem = sem.model_copy(update={"models_dir": args.models_dir})

    db = None
    motor_client = None
    if args.sync_db and not args.dry_run:
        from motor.motor_asyncio import AsyncIOMotorClient

        motor_client = AsyncIOMotorClient(settings.mongodb_uri, serverSelectionTimeoutMS=3000)
        db = motor_client[settings.database_name]

    try:
        probe = probe_vram_budget(sem.runtime_python_path)
        mgr = ModelManager(sem_settings=sem, db=db, probe=probe)
        requested = [m.strip() for m in args.models.split(",") if m.strip()]

        if args.list or (not requested and not args.verify):
            local_ok = inspect_local_verified_manifests(sem)
            plans = mgr.dry_run(None, acknowledge_license=args.i_understand_license)
            print(
                f"GPU Probe: cuda={probe.get('cuda')} gpu={probe.get('gpu')} "
                f"vram={probe.get('vram_mb')}MB free={probe.get('free_vram_mb')}MB"
            )
            print(f"{'MODEL_KEY':<26} {'LICENSE':<16} {'CLASS':<14} {'VRAM_MB':<8} {'POLICY':<22} {'LOCAL'}")
            print("-" * 102)
            for pl in plans:
                loc = "verified" if pl.model_key in local_ok else "not_installed"
                pol = "ALLOWED" if pl.allowed else pl.reason
                print(
                    f"{pl.model_key:<26} {pl.license:<16} {pl.license_class:<14} {pl.vram_mb_fp16:<8} {pol:<22} {loc}"
                )
            return 0

        if args.verify:
            keys = requested or list(inspect_local_verified_manifests(sem).keys())
            if not keys:
                print("No locally verified models found to verify.")
                return 3
            for mk in keys:
                mf = mgr.verify_local_model(mk, verify_file_hashes=True)
                print(f"[VERIFIED] {mk} rev={mf['revision'][:12]} sha256={mf['weights_sha256'][:16]}...")
            return 0

        plans = mgr.dry_run(requested, acknowledge_license=args.i_understand_license)
        print(
            f"GPU Probe: cuda={probe.get('cuda')} gpu={probe.get('gpu')} "
            f"vram={probe.get('vram_mb')}MB free={probe.get('free_vram_mb')}MB"
        )
        print(f"{'MODEL_KEY':<26} {'HF_ID':<40} {'LICENSE':<14} {'VRAM_MB':<8} {'DECISION'}")
        print("-" * 110)
        blocked = False
        for pl in plans:
            decision = "ALLOWED" if pl.allowed else f"BLOCKED:{pl.reason}"
            print(f"{pl.model_key:<26} {pl.hf_id:<40} {pl.license:<14} {pl.vram_mb_fp16:<8} {decision}")
            if not pl.allowed:
                blocked = True

        if blocked:
            return 2
        if args.dry_run:
            return 0

        for mk in requested:
            print(f"Installing & verifying '{mk}' into {mgr.models_dir / mk} ...")
            mf = await mgr.install_model(mk, acknowledge_license=args.i_understand_license)
            print(
                f"[OK] {mk} verified: rev={mf['revision']} "
                f"weights_sha256={mf['weights_sha256']} smoke={mf.get('smoke')}"
            )
        return 0
    except ModelPolicyError as exc:
        print(f"[POLICY BLOCKED] {exc.code}: {exc.message}", file=sys.stderr)
        return 2
    except (ModelVerificationError, KeyError) as exc:
        print(f"[VERIFICATION FAILED] {exc}", file=sys.stderr)
        return 3
    finally:
        if motor_client is not None:
            motor_client.close()


def run_cli(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    return asyncio.run(_run_async(args))


if __name__ == "__main__":
    raise SystemExit(run_cli())
