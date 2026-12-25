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
    route_paths: set[str] | None = None,
    indexed_collections: set[str] | None = None,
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
            SEMANTIC_EVAL_INDEXES,
            SEMANTIC_GRAPH_INDEXES,
            SEMANTIC_LABEL_SPLIT_INDEXES,
            SEMANTIC_OPS_INDEXES,
            SEMANTIC_PIPELINE_INDEXES,
            SEMANTIC_QA_INDEXES,
        )

        index_tuples = (
            SEMANTIC_CORE_INDEXES
            + SEMANTIC_QA_INDEXES
            + SEMANTIC_GRAPH_INDEXES
            + SEMANTIC_LABEL_SPLIT_INDEXES
            + SEMANTIC_PIPELINE_INDEXES
            + SEMANTIC_OPS_INDEXES
            + SEMANTIC_EVAL_INDEXES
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

    # (f) Semantic FastAPI router exposes all canonical API endpoints (`UP-10`)
    if route_paths is None:
        from backend.routers.semantic import router as semantic_router

        route_paths = {str(getattr(r, "path", "")) for r in semantic_router.routes}
    required_routes = {
        "/capabilities",
        "/curation/summary",
        "/curation/pages",
        "/selection/preview",
        "/page-sets",
        "/jobs",
        "/metrics/stages",
        "/pages",
        "/exports",
        "/search",
        "/qa/summary",
        "/qa/hitl",
        "/qa/hitl/{item_id}/resolve",
        "/qa/hitl/{item_id}/undo",
        "/qa/calibration",
        "/qa/drift",
        "/qa/publish-hold",
        "/qa/gold/import-csv",
        "/qa/gold/score",
        "/qa/gold/eval-runs",
        "/graph/characters",
        "/graph/neighbors",
    }
    norm_routes = {p.removeprefix("/api/semantic") for p in route_paths}
    missing_routes = sorted(required_routes - norm_routes)
    if missing_routes:
        errors.append(f"Semantic router missing canonical endpoints: {missing_routes}")

    # (g) Canonical sf_* MongoDB collections have at least one declared index (`UP-10`)
    if indexed_collections is None:
        indexed_collections = {str(item[0]) for item in index_tuples}
    required_collections = {
        "sf_artifacts",
        "sf_curation_runs",
        "sf_drift_snapshots",
        "sf_eval_runs",
        "sf_exports",
        "sf_feature_heads",
        "sf_features",
        "sf_golden_labels",
        "sf_graph_edges",
        "sf_graph_nodes",
        "sf_hitl_items",
        "sf_job_chunks",
        "sf_job_pages",
        "sf_jobs",
        "sf_labels",
        "sf_model_registry",
        "sf_ops_tasks",
        "sf_page_bundles",
        "sf_page_curation",
        "sf_page_set_items",
        "sf_page_sets",
        "sf_pipeline_runs",
        "sf_stage_runs",
    }
    missing_cols = sorted(required_collections - indexed_collections)
    if missing_cols:
        errors.append(f"Canonical semantic collections missing index definitions: {missing_cols}")

    stats = {
        "stages": len(stages),
        "runners": len(runner_keys),
        "models": len(seed_model_keys),
        "indexes": idx_count,
        "vlm_classes": len(vlm_list),
        "routes": len(norm_routes),
        "collections": len(indexed_collections),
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
        f"models={stats['models']}, indexes={stats['indexes']}, vlm_classes={stats['vlm_classes']}, "
        f"routes={stats['routes']}, collections={stats['collections']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
