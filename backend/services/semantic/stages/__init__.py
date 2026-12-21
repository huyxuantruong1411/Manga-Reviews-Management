"""Builtin semantic stage runner auto-registration helper."""

from __future__ import annotations

import importlib

_BUILTIN_STAGE_MODULES: tuple[str, ...] = (
    "backend.services.semantic.curation.tier1_stats",
    "backend.services.semantic.curation.dedup",
    "backend.services.semantic.curation.tier2_layout",
    "backend.services.semantic.curation.ocr_lexicon",
    "backend.services.semantic.curation.tier2_zeroshot",
    "backend.services.semantic.curation.fusion",
    "backend.services.semantic.curation.tier4_spread",
    "backend.services.semantic.bundle.normalize",
    "backend.services.semantic.bundle.layout",
    "backend.services.semantic.bundle.order",
    "backend.services.semantic.bundle.layers",
    "backend.services.semantic.bundle.links",
    "backend.services.semantic.bundle.assemble",
    "backend.services.semantic.stages.txt_ocr",
    "backend.services.semantic.stages.vis_tone_motion",
    "backend.services.semantic.stages.vis_encoders",
    "backend.services.semantic.stages.txt_bubble_sfx",
    "backend.services.semantic.stages.txt_embed_affect",
    "backend.services.semantic.stages.ctx_tags",
    "backend.services.semantic.stages.chr_stages",
    "backend.services.semantic.stages.cin_stages",
    "backend.services.semantic.stages.cin_depth",
    "backend.services.semantic.stages.cin_transition",
    "backend.services.semantic.vlm.vlm_page",
    "backend.services.semantic.qa.vlm_consistency",
    "backend.services.semantic.qa.grounding",
    "backend.services.semantic.stages.rag_page_doc",
    "backend.services.semantic.stages.seq_reid",
    "backend.services.semantic.stages.seq_scene",
    "backend.services.semantic.stages.seq_mnkg",
    "backend.services.semantic.stages.seq_coref",
    "backend.services.semantic.stages.seq_flashback",
    "backend.services.semantic.stages.seq_memory",
)
_LOADED = False
_INITIAL_RUNNERS: dict[str, object] = {}


def ensure_builtin_stages_registered(*, force_reload: bool = False) -> None:
    """Import implemented stage modules so `@register_stage` decorators populate the runner registry."""
    global _LOADED
    from backend.services.semantic.stages.base import _STAGE_RUNNERS

    if _LOADED and not force_reload:
        for k, runner in _INITIAL_RUNNERS.items():
            if k not in _STAGE_RUNNERS:
                _STAGE_RUNNERS[k] = runner  # type: ignore[assignment]
        return
    for mod_path in _BUILTIN_STAGE_MODULES:
        importlib.import_module(mod_path)
    from backend.services.semantic.stages.io_contracts import attach_io_contracts

    attach_io_contracts(_STAGE_RUNNERS)
    _INITIAL_RUNNERS.update(_STAGE_RUNNERS)
    _LOADED = True
