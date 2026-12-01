"""Builtin semantic stage runner auto-registration helper."""

from __future__ import annotations

import importlib

_BUILTIN_STAGE_MODULES: tuple[str, ...] = (
    "backend.services.semantic.curation.tier1_stats",
    "backend.services.semantic.curation.dedup",
    "backend.services.semantic.curation.tier2_layout",
    "backend.services.semantic.curation.ocr_lexicon",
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
    "backend.services.semantic.stages.txt_bubble_sfx",
    "backend.services.semantic.stages.cin_stages",
)
_LOADED = False


def ensure_builtin_stages_registered(*, force_reload: bool = False) -> None:
    """Import implemented stage modules so `@register_stage` decorators populate the runner registry."""
    global _LOADED
    if _LOADED and not force_reload:
        return
    for mod_path in _BUILTIN_STAGE_MODULES:
        importlib.import_module(mod_path)
    _LOADED = True
