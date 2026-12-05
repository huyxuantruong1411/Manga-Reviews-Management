"""Runtime stage handlers executed inside the isolated subprocess."""

from __future__ import annotations

import importlib

_HANDLER_MODULES: tuple[str, ...] = (
    "semantic_rt.stages.yolo_layout",
    "semantic_rt.stages.manga_ocr",
    "semantic_rt.stages.siglip2",
    "semantic_rt.stages.dino",
    "semantic_rt.stages.bge_m3",
    "semantic_rt.stages.wd_tagger",
    "semantic_rt.stages.dwpose",
    "semantic_rt.stages.depth",
)


def load_builtin_handlers() -> None:
    """Import available runtime stage handlers so their decorators register safely."""
    for mod in _HANDLER_MODULES:
        try:
            importlib.import_module(mod)
        except ImportError:
            # Stage files may not all exist yet during progressive phase implementation.
            continue
