"""Stage registry loader, dependency closure, and DAG topological sort."""

from __future__ import annotations

from collections import deque
from functools import lru_cache
from pathlib import Path
from typing import Iterable

import yaml

from backend.services.semantic.config import SCHEMAS_DIR
from backend.services.semantic.stages.base import StageSpec

# Authoritative mapping from stage_key to primary model_keys required for `model`/`zero_shot` modes.
STAGE_MODEL_KEYS: dict[str, list[str]] = {
    "cur.t2_layout": ["manga109_yolo"],
    "cur.t2_zeroshot": ["siglip2_so400m_naflex"],
    "bun.layout": ["manga109_yolo"],
    "txt.ocr": ["manga_ocr_base"],
    "txt.sfx": ["manga_ocr_base"],
    "vis.siglip2": ["siglip2_so400m_naflex"],
    "vis.dino": ["dinov2_vitl14_reg"],
    "txt.embed": ["bge_m3"],
    "ctx.tags": ["wd_swinv2_v3"],
    "chr.pose": ["dwpose_onnx"],
    "chr.gaze": ["gazelle"],
    "chr.emotion_manpu": ["siglip2_so400m_naflex"],
    "cin.depth": ["depth_anything_v2_small"],
    "qa.grounding": ["siglip2_so400m_naflex"],
    "seq.reid": ["dinov2_vitl14_reg"],
}

# Stages that support CPU-slow fallback when SEMANTIC_ALLOW_CPU_SLOW=true
CPU_SLOW_CAPABLE_STAGES: set[str] = {
    "cur.t2_zeroshot",
    "vis.siglip2",
    "txt.embed",
    "ctx.tags",
}


class StageRegistry:
    """In-memory immutable stage catalog with DAG checks."""

    def __init__(self, stages: Iterable[StageSpec]) -> None:
        self._stages: dict[str, StageSpec] = {}
        for spec in stages:
            if spec.key in self._stages:
                raise ValueError(f"Duplicate stage key: {spec.key}")
            self._stages[spec.key] = spec
        self._validate_references()

    def _validate_references(self) -> None:
        for spec in self._stages.values():
            for dep in (*spec.requires, *spec.uses):
                if dep not in self._stages:
                    raise ValueError(f"Stage '{spec.key}' references unknown dependency '{dep}'")

    def get(self, stage_key: str) -> StageSpec:
        if stage_key not in self._stages:
            raise KeyError(f"Unknown stage key: {stage_key}")
        return self._stages[stage_key]

    def has(self, stage_key: str) -> bool:
        return stage_key in self._stages

    def list_stages(self) -> list[StageSpec]:
        return list(self._stages.values())

    def dependency_closure(self, requested: Iterable[str], *, include_uses: bool = False) -> set[str]:
        visited: set[str] = set()
        stack = list(requested)
        while stack:
            key = stack.pop()
            if key in visited:
                continue
            spec = self.get(key)
            visited.add(key)
            deps = list(spec.requires) + (list(spec.uses) if include_uses else [])
            for dep in deps:
                if dep not in visited:
                    stack.append(dep)
        return visited

    def topological_sort(
        self,
        target_keys: Iterable[str],
        *,
        include_uses: bool = False,
        order_uses_in_subset: bool = False,
    ) -> list[str]:
        subset = self.dependency_closure(target_keys, include_uses=include_uses)
        in_degree: dict[str, int] = {k: 0 for k in subset}
        dependents: dict[str, list[str]] = {k: [] for k in subset}

        use_edges = include_uses or order_uses_in_subset
        for k in subset:
            spec = self._stages[k]
            deps = list(spec.requires) + ([u for u in spec.uses if u in subset] if use_edges else [])
            for dep in deps:
                if dep in subset:
                    in_degree[k] += 1
                    dependents[dep].append(k)

        # Deterministic tie-breaking by YAML declaration order
        order_rank = {k: idx for idx, k in enumerate(self._stages.keys())}
        ready = sorted((k for k, deg in in_degree.items() if deg == 0), key=lambda k: order_rank.get(k, 9999))
        queue = deque(ready)
        sorted_keys: list[str] = []

        while queue:
            cur = queue.popleft()
            sorted_keys.append(cur)
            newly_ready: list[str] = []
            for nxt in dependents[cur]:
                in_degree[nxt] -= 1
                if in_degree[nxt] == 0:
                    newly_ready.append(nxt)
            if newly_ready:
                merged = sorted(list(queue) + newly_ready, key=lambda k: order_rank.get(k, 9999))
                queue = deque(merged)

        if len(sorted_keys) != len(subset):
            raise ValueError("Cycle detected in stage dependency graph")
        return sorted_keys


def load_stage_registry(yaml_path: Path | None = None) -> StageRegistry:
    path = yaml_path or (SCHEMAS_DIR / "stage_registry.seed.yaml")
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    specs: list[StageSpec] = []
    for item in raw.get("stages", []):
        key = item["key"]
        specs.append(
            StageSpec(
                key=key,
                version=str(item["version"]),
                title=item["title"],
                scope=item["scope"],
                phase=int(item["phase"]),
                runtime=item["runtime"],
                min_profile=item["min_profile"],
                requires=list(item.get("requires", [])),
                uses=list(item.get("uses", [])),
                context_keys=list(item.get("context_keys", [])),
                license_class=item.get("license_class", "none"),
                modes=list(item.get("modes", [])),
                models=list(item.get("models", [])),
                model_keys=list(item.get("model_keys", STAGE_MODEL_KEYS.get(key, []))),
            )
        )
    return StageRegistry(specs)


@lru_cache(maxsize=1)
def get_stage_registry() -> StageRegistry:
    return load_stage_registry()
