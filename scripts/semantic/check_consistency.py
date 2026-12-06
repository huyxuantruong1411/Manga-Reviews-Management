"""Semantic registry, stage/runner, model, index, and VLM privacy consistency guard (`UP-10`)."""

from __future__ import annotations

import argparse
import importlib
import sys
from pathlib import Path
from typing import Any, Iterable

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _iter_subclasses(base: type[Any]) -> list[type[Any]]:
    found: list[type[Any]] = []
    stack = [base]
    seen: set[type[Any]] = set()
    while stack:
        cls = stack.pop()
        if cls in seen:
            continue
        seen.add(cls)
        found.append(cls)
        stack.extend(cls.__subclasses__())
    return found


def _import_vlm_modules() -> None:
    vlm_dir = REPO_ROOT / "backend" / "services" / "semantic" / "vlm"
    for py in sorted(vlm_dir.glob("*.py")):
        if py.name.startswith("__"):
            continue
        importlib.import_module(f"backend.services.semantic.vlm.{py.stem}")


def run_consistency_checks(
    *,
    stage_registry: Any | None = None,
    runner_keys: set[str] | None = None,
    seed_model_keys: set[str] | None = None,
    stage_model_keys: dict[str, list[str]] | None = None,
    index_tuples: Iterable[tuple[Any, ...]] | None = None,
    vlm_classes: Iterable[type[Any]] | None = None,
    expected_stage_count: int = 41,
) -> tuple[list[str], dict[str, int]]:
    """Run all semantic consistency invariants and return `(errors, stats)`."""
    errors: list[str] = []

    if stage_registry is None:
        from backend.services.semantic.registry.stage_registry import load_stage_registry

        stage_registry = load_stage_registry()

    if runner_keys is None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import _STAGE_RUNNERS

        ensure_builtin_stages_registered()
        runner_keys = set(_STAGE_RUNNERS.keys())

    if seed_model_keys is None:
        from backend.services.semantic.registry.model_registry import get_seed_model_map

        seed_model_keys = set(get_seed_model_map().keys())

    if stage_model_keys is None:
        from backend.services.semantic.registry.stage_registry import STAGE_MODEL_KEYS

        stage_model_keys = STAGE_MODEL_KEYS

    if index_tuples is None:
        from backend.database.indexes import (
            SEMANTIC_CORE_INDEXES,
            SEMANTIC_GRAPH_INDEXES,
            SEMANTIC_LABEL_SPLIT_INDEXES,
            SEMANTIC_QA_INDEXES,
        )

        index_tuples = (
            SEMANTIC_CORE_INDEXES + SEMANTIC_QA_INDEXES + SEMANTIC_GRAPH_INDEXES + SEMANTIC_LABEL_SPLIT_INDEXES
        )

    if vlm_classes is None:
        _import_vlm_modules()
        from backend.services.semantic.vlm.base import VlmBackend

        vlm_classes = _iter_subclasses(VlmBackend)

    stages = stage_registry.list_stages()
    reg_keys = {s.key for s in stages}

    # (a) Stage count & acyclic hard DAG (`requires`, plus all `requires`/`uses` refs valid)
    if len(stages) != expected_stage_count:
        errors.append(f"Expected {expected_stage_count} stages in registry, got {len(stages)}")
    try:
        stage_registry.topological_sort([s.key for s in stages], include_uses=False)
    except ValueError as exc:
        errors.append(f"Stage DAG cycle/reference error: {exc}")

    # (b) _STAGE_RUNNERS keys match stage_registry.seed.yaml stages
    missing_runners = sorted(reg_keys - runner_keys)
    extra_runners = sorted(runner_keys - reg_keys)
    if missing_runners:
        errors.append(f"Stages missing registered runners: {missing_runners}")
    if extra_runners:
        errors.append(f"Registered runners missing from stage_registry.seed.yaml: {extra_runners}")

    # (c) Canonical model keys referenced by stages/STAGE_MODEL_KEYS match model_registry.seed.yaml
    for skey, mkeys in sorted(stage_model_keys.items()):
        if skey not in reg_keys:
            errors.append(f"STAGE_MODEL_KEYS references unknown stage '{skey}'")
        for mk in mkeys:
            if mk not in seed_model_keys:
                errors.append(f"STAGE_MODEL_KEYS['{skey}'] references unknown model '{mk}'")

    for spec in stages:
        for mk in spec.model_keys:
            if mk not in seed_model_keys:
                errors.append(f"Stage '{spec.key}' model_keys references unknown model '{mk}'")

    # (d) Semantic index names in backend/database/indexes.py are unique
    seen_idx: set[str] = set()
    dup_idx: list[str] = []
    idx_count = 0
    for item in index_tuples:
        idx_count += 1
        name = str(item[2])
        if name in seen_idx:
            dup_idx.append(name)
        seen_idx.add(name)
    if dup_idx:
        errors.append(f"Duplicate semantic index names: {sorted(set(dup_idx))}")

    # (e) Concrete & base VlmBackend subclasses keep _generate_structured protected
    vlm_list = list(vlm_classes)
    for cls in vlm_list:
        if hasattr(cls, "generate_structured"):
            errors.append(f"VlmBackend class '{cls.__name__}' exposes public 'generate_structured'")
        if not callable(getattr(cls, "_generate_structured", None)):
            errors.append(f"VlmBackend class '{cls.__name__}' missing callable '_generate_structured'")

    stats = {
        "stages": len(stages),
        "runners": len(runner_keys),
        "models": len(seed_model_keys),
        "indexes": idx_count,
        "vlm_classes": len(vlm_list),
    }
    return errors, stats


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validate semantic registry, runner, model, index, and VLM invariants."
    )
    parser.parse_args(argv)
    errors, stats = run_consistency_checks()
    if errors:
        for err in errors:
            print(f"[FAIL] {err}", file=sys.stderr)
        return 1
    print(
        "[OK] Semantic consistency checks passed: "
        f"stages={stats['stages']}, runners={stats['runners']}, "
        f"models={stats['models']}, indexes={stats['indexes']}, vlm_classes={stats['vlm_classes']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
