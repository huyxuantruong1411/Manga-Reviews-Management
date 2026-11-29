"""Model registry seed definitions and DB synchronization helpers."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, Field

from backend.models.semantic import LicenseClass
from backend.services.semantic.config import SCHEMAS_DIR


class SeedModelSpec(BaseModel):
    model_key: str
    hf_id: str
    revision: str = "main"
    license: str
    license_class: LicenseClass
    requires_noncommercial_flag: bool = False
    vram_mb_fp16: int = Field(default=0, ge=0)
    dim: int | None = None
    tasks: list[str] = Field(default_factory=list)
    source_url: str = ""
    notes: str = ""


@lru_cache(maxsize=1)
def get_seed_models(yaml_path: Path | None = None) -> list[SeedModelSpec]:
    path = yaml_path or (SCHEMAS_DIR / "model_registry.seed.yaml")
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    return [SeedModelSpec(**item) for item in raw.get("models", [])]


def get_seed_model_map() -> dict[str, SeedModelSpec]:
    return {m.model_key: m for m in get_seed_models()}


async def ensure_model_registry_seeded(db: Any) -> int:
    """Insert missing seed entries into `sf_model_registry` without overwriting local install state."""
    col = getattr(db, "sf_model_registry", None)
    if col is None and hasattr(db, "__getitem__"):
        col = db["sf_model_registry"]
    if col is None:
        return 0
    inserted = 0
    for spec in get_seed_models():
        existing = await col.find_one({"model_key": spec.model_key})
        if existing is not None:
            continue
        await col.insert_one(
            {
                "model_key": spec.model_key,
                "hf_id": spec.hf_id,
                "revision": spec.revision,
                "files": [],
                "weights_sha256": "",
                "license": spec.license,
                "license_class": spec.license_class,
                "requires_noncommercial_flag": spec.requires_noncommercial_flag,
                "vram_mb_fp16": spec.vram_mb_fp16,
                "dim": spec.dim,
                "status": "not_installed",
                "verified_at": None,
                "source_url": spec.source_url,
                "notes": spec.notes,
                "tasks": list(spec.tasks),
            }
        )
        inserted += 1
    return inserted


async def load_model_records(db: Any) -> dict[str, dict[str, Any]]:
    """Fetch current `sf_model_registry` records keyed by `model_key`."""
    if db is None:
        return {}
    col = getattr(db, "sf_model_registry", None)
    if col is None and hasattr(db, "__getitem__"):
        col = db["sf_model_registry"]
    if col is None:
        return {}
    docs = await col.find({}).to_list(length=500)
    return {d["model_key"]: d for d in docs if "model_key" in d}
