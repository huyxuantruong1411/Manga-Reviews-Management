"""Explicit model manager, license policy gate, SHA-256 manifest builder & VRAM budget planner (`08 §6`, SF-300)."""

from __future__ import annotations

import csv
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import httpx
import numpy as np

from backend.services.semantic.config import REPO_ROOT, SemanticSettings, get_semantic_settings
from backend.services.semantic.registry.capabilities import _probe_local_hardware_cached
from backend.services.semantic.registry.model_registry import SeedModelSpec, get_seed_model_map
from backend.services.semantic.store.artifact_store import get_collection

_SHA40_RE = re.compile(r"^[0-9a-f]{40}$")
RUNTIME_DIR = REPO_ROOT / "services" / "semantic-runtime"

NON_HF_MODELS: set[str] = {"gazelle", "emonet"}

DEFAULT_ALLOW_PATTERNS: dict[str, list[str]] = {
    "wd_swinv2_v3": ["config.json", "selected_tags.csv", "model.onnx"],
    "dwpose_onnx": ["dw-ll_ucoco_384.onnx", "yolox_l.onnx"],
    "manga109_yolo": ["v2023.12.07_m_yv11/model.onnx", "v2023.12.07_m_yv11/*.json"],
    "siglip2_so400m_naflex": ["*.json", "*.safetensors", "spiece.model", "*.txt"],
    "siglip2_base_naflex": ["*.json", "*.safetensors", "spiece.model", "*.txt"],
    "dinov2_vitl14_reg": ["*.json", "*.safetensors"],
    "bge_m3": [
        "config.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "special_tokens_map.json",
        "sentencepiece.bpe.model",
        "pytorch_model.bin",
    ],
    "manga_ocr_base": ["*.json", "pytorch_model.bin", "*.safetensors", "vocab.txt"],
    "depth_anything_v2_small": ["*.json", "*.safetensors"],
}


class ModelPolicyError(PermissionError):
    """Raised when installing or enabling a model violates license or upstream policy (`08 §6`, `13 §2`)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class ModelVerificationError(RuntimeError):
    """Raised when revision pinning, SHA-256 manifest verification, or runtime smoke check fails."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class DryRunModelPlan:
    model_key: str
    hf_id: str
    license: str
    license_class: str
    vram_mb_fp16: int
    allowed: bool
    reason: str
    target_dir: str
    allow_patterns: list[str]
    vram_fit: dict[str, Any]


def probe_vram_budget(runtime_python: str | None = None) -> dict[str, Any]:
    """Query live GPU/VRAM headroom via isolated runtime probe or `nvidia-smi` fallback."""
    py_candidates: list[str] = []
    if runtime_python and Path(runtime_python).is_file():
        py_candidates.append(runtime_python)
    venv_win = RUNTIME_DIR / ".venv" / "Scripts" / "python.exe"
    venv_posix = RUNTIME_DIR / ".venv" / "bin" / "python"
    if venv_win.is_file():
        py_candidates.append(str(venv_win))
    elif venv_posix.is_file():
        py_candidates.append(str(venv_posix))
    py_candidates.append(sys.executable)

    for py_exe in py_candidates:
        try:
            res = subprocess.run(
                [py_exe, "probe.py"],
                cwd=str(RUNTIME_DIR),
                capture_output=True,
                text=True,
                timeout=8,
                check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                data = json.loads(res.stdout.strip().splitlines()[-1])
                if isinstance(data, dict) and "vram_mb" in data:
                    return data
        except Exception:
            continue

    base = dict(_probe_local_hardware_cached())
    base.setdefault("free_vram_mb", base.get("vram_mb", 0))
    base.setdefault("onnx_providers", [])
    return base


def plan_vram_execution(
    required_vram_mb: int,
    probe: dict[str, Any] | None = None,
    *,
    batch_size: int = 8,
    allow_cpu_slow: bool = False,
    reserve_mb: int = 512,
) -> dict[str, Any]:
    """Plan device, precision, and batch size given live VRAM headroom (`08 §4`, `08 §6`)."""
    info = probe if probe is not None else probe_vram_budget()
    req = max(0, required_vram_mb)
    bsz = max(1, batch_size)
    warnings: list[str] = []

    if req == 0:
        return {
            "ok": True,
            "device": "cuda" if info.get("cuda") else "cpu",
            "dtype": "fp32",
            "batch_size": bsz,
            "mode": "exact",
            "warnings": warnings,
        }

    if not info.get("cuda"):
        if allow_cpu_slow:
            warnings.append("CPU_SLOW_FALLBACK")
            return {
                "ok": True,
                "device": "cpu",
                "dtype": "fp32",
                "batch_size": max(1, min(2, bsz)),
                "mode": "cpu_slow",
                "warnings": warnings,
            }
        return {
            "ok": False,
            "code": "NO_GPU",
            "device": "none",
            "dtype": "none",
            "batch_size": 0,
            "warnings": warnings,
        }

    total_mb = int(info.get("vram_mb", 0) or 0)
    free_mb = int(info.get("free_vram_mb", total_mb) or 0)
    usable_mb = max(0, free_mb - reserve_mb)

    if usable_mb >= req:
        return {
            "ok": True,
            "device": "cuda",
            "dtype": "fp16",
            "batch_size": bsz,
            "mode": "model",
            "usable_vram_mb": usable_mb,
            "warnings": warnings,
        }

    # Tight VRAM headroom (at least 65% of fp16 footprint available after reserve) -> halve batch
    if free_mb >= req and usable_mb >= int(req * 0.65):
        halved = max(1, bsz // 2)
        warnings.append("VRAM_TIGHT_BATCH_HALVED")
        return {
            "ok": True,
            "device": "cuda",
            "dtype": "fp16",
            "batch_size": halved,
            "mode": "model",
            "usable_vram_mb": usable_mb,
            "warnings": warnings,
        }

    if allow_cpu_slow:
        warnings.append("INSUFFICIENT_VRAM_CPU_SLOW")
        return {
            "ok": True,
            "device": "cpu",
            "dtype": "fp32",
            "batch_size": max(1, min(2, bsz)),
            "mode": "cpu_slow",
            "usable_vram_mb": usable_mb,
            "warnings": warnings,
        }

    return {
        "ok": False,
        "code": "INSUFFICIENT_VRAM",
        "device": "none",
        "dtype": "none",
        "batch_size": 0,
        "usable_vram_mb": usable_mb,
        "required_vram_mb": req,
        "warnings": warnings,
    }


def check_model_install_policy(
    spec: SeedModelSpec,
    sem_settings: SemanticSettings,
    *,
    acknowledge_license: bool = False,
) -> tuple[bool, str]:
    """Return `(allowed, reason_code)` per `08 §6` & `13 §2`."""
    if spec.license_class == "excluded":
        return False, "LICENSE_EXCLUDED"
    if spec.license_class == "noncommercial" or spec.requires_noncommercial_flag:
        if not sem_settings.allow_noncommercial_models:
            return False, "LICENSE_NC_BLOCKED"
        if not acknowledge_license:
            return False, "LICENSE_ACK_REQUIRED"
    if spec.model_key in NON_HF_MODELS:
        return False, "UPSTREAM_REPO_UNAVAILABLE"
    return True, "ALLOWED"


def compute_model_dir_hashes(model_dir: Path) -> tuple[list[dict[str, Any]], str]:
    """Compute sorted per-file SHA-256 digests and canonical aggregate `weights_sha256`."""
    if not model_dir.is_dir():
        raise ModelVerificationError("MISSING_DIR", f"Model directory missing: {model_dir}")

    entries: list[dict[str, Any]] = []
    for p in sorted(model_dir.rglob("*"), key=lambda item: item.relative_to(model_dir).as_posix()):
        if not p.is_file():
            continue
        rel = p.relative_to(model_dir).as_posix()
        if (
            rel == "manifest.json"
            or rel.startswith(".cache/")
            or rel.startswith(".git")
            or rel.endswith((".part", ".tmp", ".lock"))
        ):
            continue
        h = hashlib.sha256()
        size = 0
        with p.open("rb") as fh:
            while chunk := fh.read(1024 * 1024):
                h.update(chunk)
                size += len(chunk)
        entries.append({"path": rel, "size_bytes": size, "sha256": h.hexdigest()})

    if not entries:
        raise ModelVerificationError("EMPTY_MODEL_DIR", f"No weight/config files found in {model_dir}")

    agg = hashlib.sha256("\n".join(f"{e['path']}:{e['sha256']}" for e in entries).encode("utf-8")).hexdigest()
    return entries, agg


def _hf_headers() -> dict[str, str]:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    return {"Authorization": f"Bearer {token}"} if token else {}


def default_revision_resolver(hf_id: str, requested_rev: str) -> str:
    """Resolve `requested_rev` (e.g. `'main'`) to an immutable 40-char Hugging Face commit SHA."""
    if _SHA40_RE.match(requested_rev):
        return requested_rev
    url = f"https://huggingface.co/api/models/{hf_id}/revision/{requested_rev}"
    with httpx.Client(timeout=20.0, follow_redirects=True, headers=_hf_headers()) as client:
        resp = client.get(url)
        if resp.status_code != 200:
            resp = client.get(f"https://huggingface.co/api/models/{hf_id}")
        if resp.status_code != 200:
            raise ModelVerificationError(
                "REVISION_UNRESOLVED",
                f"Cannot resolve commit SHA for '{hf_id}' (HTTP {resp.status_code})",
            )
        sha = str((resp.json() or {}).get("sha") or "").strip().lower()
    if not _SHA40_RE.match(sha):
        raise ModelVerificationError("REVISION_UNRESOLVED", f"Invalid commit SHA '{sha}' for '{hf_id}'")
    return sha


def _matches_any(rel_path: str, patterns: list[str] | None) -> bool:
    if not patterns:
        return True
    name = Path(rel_path).name
    return any(fnmatch.fnmatch(rel_path, pat) or fnmatch.fnmatch(name, pat) for pat in patterns)


def check_disk_space_for_model(
    target_dir: Path,
    required_bytes: int,
    *,
    safety_margin_bytes: int = 512 * 1024 * 1024,
) -> None:
    """Verify sufficient free disk space exists before downloading model checkpoints (`BF-07`)."""
    probe_path = target_dir if target_dir.exists() else target_dir.parent
    while probe_path and not probe_path.exists():
        if probe_path.parent == probe_path:
            break
        probe_path = probe_path.parent
    usage = shutil.disk_usage(str(probe_path))
    needed = max(0, int(required_bytes)) + max(0, int(safety_margin_bytes))
    if usage.free < needed:
        free_mb = round(usage.free / (1024 * 1024), 1)
        needed_mb = round(needed / (1024 * 1024), 1)
        raise ModelVerificationError(
            "INSUFFICIENT_DISK_SPACE",
            f"Không đủ dung lượng đĩa tại '{target_dir}': còn {free_mb} MB, cần tối thiểu {needed_mb} MB.",
        )


def default_hf_downloader(
    hf_id: str,
    revision: str,
    target_dir: Path,
    allow_patterns: list[str] | None,
) -> list[Path]:
    """Download pinned revision files via `huggingface_hub` if installed, else streaming HTTPS."""
    target_dir.mkdir(parents=True, exist_ok=True)
    try:
        from huggingface_hub import snapshot_download  # type: ignore[import-not-found]

        snapshot_download(
            repo_id=hf_id,
            revision=revision,
            local_dir=str(target_dir),
            allow_patterns=allow_patterns,
        )
        return [p for p in target_dir.rglob("*") if p.is_file()]
    except ImportError:
        pass

    tree_url = f"https://huggingface.co/api/models/{hf_id}/tree/{revision}?recursive=true"
    downloaded: list[Path] = []
    with httpx.Client(timeout=httpx.Timeout(30.0, read=300.0), follow_redirects=True, headers=_hf_headers()) as client:
        resp = client.get(tree_url)
        if resp.status_code != 200:
            raise ModelVerificationError(
                "DOWNLOAD_TREE_FAILED",
                f"Failed to list tree for {hf_id}@{revision} (HTTP {resp.status_code})",
            )
        items = resp.json()
        file_items = [
            it
            for it in items
            if isinstance(it, dict)
            and it.get("type") == "file"
            and not str(it.get("path", "")).startswith(".git")
            and _matches_any(str(it.get("path", "")), allow_patterns)
        ]
        if not file_items:
            raise ModelVerificationError(
                "NO_MATCHING_FILES",
                f"No files matched allow_patterns={allow_patterns} in {hf_id}@{revision}",
            )

        remaining_bytes = 0
        for it in file_items:
            rel_path = str(it["path"])
            expected_size = int(it.get("size") or 0)
            dest = target_dir / rel_path
            part = dest.with_suffix(dest.suffix + ".part")
            if dest.is_file() and expected_size > 0 and dest.stat().st_size == expected_size:
                continue
            part_bytes = part.stat().st_size if part.is_file() else 0
            remaining_bytes += max(0, expected_size - min(expected_size, part_bytes))
        if remaining_bytes > 0:
            check_disk_space_for_model(target_dir, remaining_bytes)

        for it in file_items:
            rel_path = str(it["path"])
            expected_size = int(it.get("size") or 0)
            dest = target_dir / rel_path
            dest.parent.mkdir(parents=True, exist_ok=True)
            if dest.is_file() and expected_size > 0 and dest.stat().st_size == expected_size:
                downloaded.append(dest)
                continue

            dl_url = f"https://huggingface.co/{hf_id}/resolve/{revision}/{rel_path}"
            part = dest.with_suffix(dest.suffix + ".part")
            for attempt in range(6):
                existing_bytes = part.stat().st_size if part.is_file() else 0
                if expected_size > 0 and existing_bytes > expected_size:
                    part.unlink(missing_ok=True)
                    existing_bytes = 0
                if expected_size > 0 and existing_bytes == expected_size:
                    break
                req_headers = {"Range": f"bytes={existing_bytes}-"} if existing_bytes > 0 else {}
                try:
                    with client.stream("GET", dl_url, headers=req_headers) as stream:
                        if stream.status_code == 416 and expected_size > 0 and existing_bytes == expected_size:
                            break
                        if stream.status_code not in (200, 206):
                            raise ModelVerificationError(
                                "FILE_DOWNLOAD_FAILED",
                                f"Failed downloading {rel_path} (HTTP {stream.status_code})",
                            )
                        file_mode = "ab" if stream.status_code == 206 else "wb"
                        with part.open(file_mode) as fh:
                            for chunk in stream.iter_bytes(chunk_size=1024 * 1024):
                                fh.write(chunk)
                    if expected_size == 0 or part.stat().st_size >= expected_size:
                        break
                except (httpx.HTTPError, httpx.StreamError) as exc:
                    if attempt == 5:
                        raise ModelVerificationError(
                            "FILE_DOWNLOAD_FAILED",
                            f"Failed downloading {rel_path} after retries: {exc}",
                        ) from exc
                    time.sleep(min(10.0, 1.5 * (attempt + 1)))
            if expected_size > 0 and (not part.is_file() or part.stat().st_size != expected_size):
                actual_size = part.stat().st_size if part.is_file() else 0
                raise ModelVerificationError(
                    "FILE_DOWNLOAD_INCOMPLETE",
                    f"Downloaded {rel_path} size mismatch ({actual_size} != {expected_size})",
                )
            part.replace(dest)
            downloaded.append(dest)

    return downloaded


def default_smoke_verifier(
    model_key: str,
    model_dir: Path,
    manifest: dict[str, Any],
    sem_settings: SemanticSettings | None = None,
) -> dict[str, Any]:
    """Run deterministic load & forward smoke test against downloaded model weights (`08 §6`)."""
    # 1. Verify isolated runtime manifest validator accepts this directory & weights_sha256
    rt_dir = str(RUNTIME_DIR)
    if rt_dir not in sys.path:
        sys.path.insert(0, rt_dir)
    from semantic_rt.models import verify_model_ref  # type: ignore[import-not-found]
    from semantic_rt.protocol import ModelRef  # type: ignore[import-not-found]

    verify_model_ref(
        ModelRef(
            model_key=model_key,
            dir=str(model_dir),
            weights_sha256=str(manifest.get("weights_sha256") or ""),
        )
    )

    onnx_files = sorted(model_dir.rglob("*.onnx"))
    if onnx_files:
        import onnxruntime as ort

        providers = ["CPUExecutionProvider"]
        avail = ort.get_available_providers()
        if "CUDAExecutionProvider" in avail:
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]

        sess = ort.InferenceSession(str(onnx_files[0]), providers=providers)
        inp = sess.get_inputs()[0]
        out = sess.get_outputs()[0]

        if model_key == "wd_swinv2_v3":
            tags_csv = model_dir / "selected_tags.csv"
            if not tags_csv.is_file():
                return {"ok": False, "error": "Missing selected_tags.csv for wd_swinv2_v3"}
            with tags_csv.open("r", encoding="utf-8") as fh:
                tag_rows = list(csv.DictReader(fh))
            dummy = np.full((1, 448, 448, 3), 255.0, dtype=np.float32)
            probs = sess.run([out.name], {inp.name: dummy})[0]
            if not isinstance(probs, np.ndarray):
                return {
                    "ok": False,
                    "error": f"Unexpected output type from wd_swinv2_v3 smoke forward pass: {type(probs).__name__}",
                }
            if not np.all(np.isfinite(probs)):
                return {"ok": False, "error": "Non-finite output from wd_swinv2_v3 smoke forward pass"}
            if probs.shape[-1] != len(tag_rows):
                return {
                    "ok": False,
                    "error": f"Output dim {probs.shape[-1]} != selected_tags.csv count {len(tag_rows)}",
                }
            return {
                "ok": True,
                "engine": "onnxruntime",
                "providers": sess.get_providers(),
                "input_shape": list(inp.shape),
                "num_tags": len(tag_rows),
            }

        return {
            "ok": True,
            "engine": "onnxruntime",
            "providers": sess.get_providers(),
            "onnx_count": len(onnx_files),
            "primary_input": inp.name,
        }

    cfg_path = model_dir / "config.json"
    if cfg_path.is_file():
        json.loads(cfg_path.read_text(encoding="utf-8"))
    weight_files = list(model_dir.rglob("*.safetensors")) + list(model_dir.rglob("*.bin"))
    if not weight_files:
        return {"ok": False, "error": f"No .onnx/.safetensors/.bin weights found in {model_dir}"}
    return {"ok": True, "engine": "weights_manifest", "weight_files": len(weight_files)}


class ModelManager:
    """Manages explicit model installation, SHA-256 verification, and `sf_model_registry` updates."""

    def __init__(
        self,
        *,
        sem_settings: SemanticSettings | None = None,
        db: Any = None,
        revision_resolver: Callable[[str, str], str] | None = None,
        downloader: Callable[[str, str, Path, list[str] | None], list[Path]] | None = None,
        smoke_verifier: Callable[[str, Path, dict[str, Any]], dict[str, Any]] | None = None,
        probe: dict[str, Any] | None = None,
    ) -> None:
        self.sem = sem_settings or get_semantic_settings()
        self.db = db
        self._revision_resolver = revision_resolver or default_revision_resolver
        self._downloader = downloader or default_hf_downloader
        self._smoke_verifier = smoke_verifier
        self._probe = probe

    @property
    def models_dir(self) -> Path:
        return self.sem.resolved_models_dir

    def get_spec(self, model_key: str) -> SeedModelSpec:
        seed_map = get_seed_model_map()
        if model_key not in seed_map:
            raise KeyError(f"Unknown model_key '{model_key}' (not in model_registry.seed.yaml)")
        return seed_map[model_key]

    def dry_run(
        self,
        model_keys: list[str] | None = None,
        *,
        acknowledge_license: bool = False,
    ) -> list[DryRunModelPlan]:
        seed_map = get_seed_model_map()
        keys = model_keys if model_keys is not None else list(seed_map.keys())
        hw_probe = self._probe if self._probe is not None else _probe_local_hardware_cached()
        plans: list[DryRunModelPlan] = []
        for mk in keys:
            spec = self.get_spec(mk)
            allowed, reason = check_model_install_policy(
                spec,
                self.sem,
                acknowledge_license=acknowledge_license,
            )
            vram_fit = plan_vram_execution(
                spec.vram_mb_fp16,
                hw_probe,
                allow_cpu_slow=self.sem.allow_cpu_slow,
            )
            plans.append(
                DryRunModelPlan(
                    model_key=spec.model_key,
                    hf_id=spec.hf_id,
                    license=spec.license,
                    license_class=spec.license_class,
                    vram_mb_fp16=spec.vram_mb_fp16,
                    allowed=allowed,
                    reason=reason,
                    target_dir=str(self.models_dir / spec.model_key),
                    allow_patterns=list(DEFAULT_ALLOW_PATTERNS.get(spec.model_key, [])),
                    vram_fit=vram_fit,
                )
            )
        return plans

    def verify_local_model(self, model_key: str, *, verify_file_hashes: bool = False) -> dict[str, Any]:
        """Verify local `manifest.json` (and optionally recompute every file SHA-256 on disk)."""
        mdir = self.models_dir / model_key
        mf_path = mdir / "manifest.json"
        if not mf_path.is_file():
            raise ModelVerificationError("MISSING_MANIFEST", f"No manifest.json in {mdir}")
        manifest = json.loads(mf_path.read_text(encoding="utf-8"))
        if manifest.get("status") != "verified":
            raise ModelVerificationError(
                "NOT_VERIFIED",
                f"Model '{model_key}' manifest status is '{manifest.get('status')}', not 'verified'",
            )
        if not _SHA40_RE.match(str(manifest.get("revision") or "")):
            raise ModelVerificationError(
                "UNPINNED_REVISION",
                f"Model '{model_key}' revision '{manifest.get('revision')}' is not a 40-char commit SHA",
            )
        if verify_file_hashes:
            files, agg_sha = compute_model_dir_hashes(mdir)
            if agg_sha != manifest.get("weights_sha256"):
                raise ModelVerificationError(
                    "SHA256_MISMATCH",
                    f"Aggregate SHA-256 mismatch for '{model_key}': expected {manifest.get('weights_sha256')}, got {agg_sha}",
                )
            manifest["files"] = files
        return manifest

    async def _upsert_db_record(self, spec: SeedModelSpec, doc_fields: dict[str, Any]) -> None:
        if self.db is None:
            return
        col = get_collection(self.db, "sf_model_registry")
        if col is None:
            return
        base = {
            "model_key": spec.model_key,
            "hf_id": spec.hf_id,
            "license": spec.license,
            "license_class": spec.license_class,
            "requires_noncommercial_flag": spec.requires_noncommercial_flag,
            "vram_mb_fp16": spec.vram_mb_fp16,
            "dim": spec.dim,
            "source_url": spec.source_url,
            "notes": spec.notes,
            "tasks": list(spec.tasks),
        }
        base.update(doc_fields)
        existing = await col.find_one({"model_key": spec.model_key})
        if existing is None:
            await col.insert_one(base)
        else:
            await col.update_one({"model_key": spec.model_key}, {"$set": base})

    async def install_model(
        self,
        model_key: str,
        *,
        acknowledge_license: bool = False,
    ) -> dict[str, Any]:
        """Enforce license policy, pin commit SHA, download files, write SHA-256 manifest, and smoke-test."""
        spec = self.get_spec(model_key)
        allowed, reason = check_model_install_policy(
            spec,
            self.sem,
            acknowledge_license=acknowledge_license,
        )
        if not allowed:
            raise ModelPolicyError(reason, f"Policy blocked installation of '{model_key}': {reason}")

        pinned_rev = self._revision_resolver(spec.hf_id, spec.revision)
        if not _SHA40_RE.match(pinned_rev):
            raise ModelVerificationError(
                "UNPINNED_REVISION",
                f"Resolved revision '{pinned_rev}' for '{model_key}' must be a 40-char commit SHA",
            )

        target_dir = self.models_dir / spec.model_key
        est_bytes = max(int(spec.vram_mb_fp16 or 0) * 2, 256) * 1024 * 1024
        check_disk_space_for_model(target_dir, est_bytes)
        target_dir.mkdir(parents=True, exist_ok=True)
        patterns = DEFAULT_ALLOW_PATTERNS.get(spec.model_key)
        self._downloader(spec.hf_id, pinned_rev, target_dir, patterns)

        files, weights_sha256 = compute_model_dir_hashes(target_dir)
        now_iso = datetime.now(timezone.utc).isoformat()
        manifest: dict[str, Any] = {
            "schema": "sf-model-manifest/1",
            "model_key": spec.model_key,
            "hf_id": spec.hf_id,
            "revision": pinned_rev,
            "license": spec.license,
            "license_class": spec.license_class,
            "vram_mb_fp16": spec.vram_mb_fp16,
            "dim": spec.dim,
            "files": files,
            "weights_sha256": weights_sha256,
            "status": "installed",
            "verified_at": None,
            "smoke": None,
        }
        mf_path = target_dir / "manifest.json"
        mf_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

        try:
            if self._smoke_verifier is not None:
                smoke_res = self._smoke_verifier(spec.model_key, target_dir, manifest)
            else:
                smoke_res = default_smoke_verifier(spec.model_key, target_dir, manifest, self.sem)
        except Exception as exc:
            smoke_res = {"ok": False, "error": str(exc)}

        if not smoke_res.get("ok"):
            manifest["status"] = "failed"
            manifest["smoke"] = smoke_res
            mf_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
            await self._upsert_db_record(
                spec,
                {
                    "revision": pinned_rev,
                    "files": files,
                    "weights_sha256": weights_sha256,
                    "status": "failed",
                    "verified_at": None,
                },
            )
            raise ModelVerificationError(
                "SMOKE_FAILED",
                f"Smoke verification failed for '{model_key}': {smoke_res.get('error', 'unknown error')}",
            )

        manifest["status"] = "verified"
        manifest["verified_at"] = now_iso
        manifest["smoke"] = smoke_res
        mf_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

        await self._upsert_db_record(
            spec,
            {
                "revision": pinned_rev,
                "files": files,
                "weights_sha256": weights_sha256,
                "status": "verified",
                "verified_at": now_iso,
            },
        )
        return manifest

    def resolve_runtime_model_refs(self, model_keys: list[str]) -> list[dict[str, Any]]:
        """Return verified `models` entries suitable for `SubprocessStageRunner` envelope."""
        refs: list[dict[str, Any]] = []
        for mk in model_keys:
            mf = self.verify_local_model(mk, verify_file_hashes=False)
            refs.append(
                {
                    "model_key": mk,
                    "dir": str(self.models_dir / mk),
                    "weights_sha256": str(mf["weights_sha256"]),
                    "revision": str(mf["revision"]),
                }
            )
        return refs

    async def list_catalog_status(self) -> list[dict[str, Any]]:
        """Return merged 14-model catalog with local manifest status, disk size, VRAM fit, and stage links."""
        from backend.services.semantic.registry.stage_registry import get_stage_registry

        seed_map = get_seed_model_map()
        reg = get_stage_registry()
        stage_by_model: dict[str, list[str]] = {}
        for st in reg.list_stages():
            for mk in st.model_keys:
                stage_by_model.setdefault(mk, []).append(st.key)

        db_records: dict[str, dict[str, Any]] = {}
        if self.db is not None:
            col = get_collection(self.db, "sf_model_registry")
            if col is not None:
                docs = await col.find({}).to_list(length=200)
                db_records = {str(d.get("model_key")): d for d in docs if d.get("model_key")}

        hw_probe = self._probe if self._probe is not None else _probe_local_hardware_cached()
        out: list[dict[str, Any]] = []
        for mk, spec in seed_map.items():
            allowed, policy_reason = check_model_install_policy(spec, self.sem, acknowledge_license=False)
            vram_fit = plan_vram_execution(spec.vram_mb_fp16, hw_probe, allow_cpu_slow=self.sem.allow_cpu_slow)
            mdir = self.models_dir / mk
            mf_path = mdir / "manifest.json"
            mf: dict[str, Any] = {}
            if mf_path.is_file():
                try:
                    mf = json.loads(mf_path.read_text(encoding="utf-8"))
                except Exception:
                    mf = {}

            disk_bytes = 0
            if mdir.is_dir():
                for fp in mdir.rglob("*"):
                    if fp.is_file():
                        disk_bytes += fp.stat().st_size

            db_rec = db_records.get(mk, {})
            status = str(
                mf.get("status") or db_rec.get("status") or ("excluded" if mk == "emonet" else "not_installed")
            )
            if mk in NON_HF_MODELS and status == "not_installed":
                status = "unavailable" if mk == "gazelle" else "excluded"

            out.append(
                {
                    "model_key": mk,
                    "hf_id": spec.hf_id,
                    "license": spec.license,
                    "license_class": spec.license_class,
                    "requires_noncommercial_flag": spec.requires_noncommercial_flag,
                    "vram_mb_fp16": spec.vram_mb_fp16,
                    "dim": spec.dim,
                    "tasks": list(spec.tasks),
                    "source_url": spec.source_url,
                    "notes": spec.notes,
                    "stages": sorted(stage_by_model.get(mk, [])),
                    "status": status,
                    "allowed_by_policy": allowed,
                    "policy_reason": policy_reason,
                    "revision": str(mf.get("revision") or db_rec.get("revision") or spec.revision),
                    "weights_sha256": str(mf.get("weights_sha256") or db_rec.get("weights_sha256") or ""),
                    "verified_at": mf.get("verified_at") or db_rec.get("verified_at"),
                    "disk_mb": round(disk_bytes / (1024 * 1024), 2),
                    "vram_fit": vram_fit,
                }
            )
        return out

    async def uninstall_model(self, model_key: str) -> dict[str, Any]:
        """Safely remove an installed model directory inside `SEMANTIC_MODELS_DIR` and update registry."""
        spec = self.get_spec(model_key)
        base_dir = self.models_dir.resolve()
        target_dir = (base_dir / spec.model_key).resolve()
        if target_dir.parent != base_dir:
            raise ValueError(f"Refusing to remove directory outside models root: {target_dir}")
        removed = False
        if target_dir.exists():
            shutil.rmtree(target_dir)
            removed = True

        if self.db is not None:
            col = get_collection(self.db, "sf_model_registry")
            if col is not None:
                await col.update_one(
                    {"model_key": spec.model_key},
                    {"$set": {"status": "not_installed", "files": [], "weights_sha256": "", "verified_at": None}},
                )
        return {"model_key": spec.model_key, "removed": removed}


def inspect_local_verified_manifests(sem_settings: SemanticSettings | None = None) -> dict[str, dict[str, Any]]:
    """Load verified on-disk model manifests from `SEMANTIC_MODELS_DIR` without mutating DB."""
    sem = sem_settings or get_semantic_settings()
    mdir = sem.resolved_models_dir
    out: dict[str, dict[str, Any]] = {}
    if not mdir.is_dir():
        return out
    for child in mdir.iterdir():
        mf_path = child / "manifest.json"
        if not mf_path.is_file():
            continue
        try:
            mf = json.loads(mf_path.read_text(encoding="utf-8"))
            mk = str(mf.get("model_key") or child.name)
            if mf.get("status") == "verified" and mf.get("weights_sha256"):
                out[mk] = mf
        except Exception:
            continue
    return out
