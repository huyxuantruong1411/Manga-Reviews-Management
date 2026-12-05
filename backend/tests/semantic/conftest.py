"""Semantic test suite pytest hooks for JUnit readiness reporting (`AF-09`)."""

from __future__ import annotations

from pathlib import Path
from typing import Iterable

FILE_TO_STAGES: dict[str, tuple[str, ...]] = {
    "test_cur_t1_stats.py": ("cur.t1_stats",),
    "test_cur_t1_dedup.py": ("cur.t1_dedup",),
    "test_cur_t2_layout.py": ("cur.t2_layout",),
    "test_cur_t2_ocr_lexicon.py": ("cur.t2_ocr_lexicon",),
    "test_cur_t2_zeroshot.py": ("cur.t2_zeroshot",),
    "test_curation_fusion_and_service.py": ("cur.t3_fusion",),
    "test_curation_api.py": ("cur.t3_fusion",),
    "test_tier4_spread.py": ("cur.t4_spread",),
    "test_bun_layers.py": ("bun.layers",),
    "test_txt_ocr.py": ("txt.ocr",),
    "test_vis_tone_motion.py": ("vis.tone_motion",),
    "test_wd_preproc_contract.py": ("ctx.tags", "cin.shot_angle"),
    "test_ctx_tags_model.py": ("ctx.tags",),
    "test_rag_page_doc.py": ("rag.page_doc",),
    "test_vlm_page.py": ("vlm.page",),
    "test_vlm_page_schema_and_mango.py": ("vlm.page",),
    "test_cin_depth.py": ("cin.depth",),
    "test_cin_transition.py": ("cin.transition",),
    "test_vlm_consistency.py": ("qa.vlm_consistency",),
    "test_vlm_consistency_full.py": ("qa.vlm_consistency",),
    "test_qa_grounding.py": ("qa.grounding",),
    "test_seq_coref.py": ("seq.coref",),
    "test_seq_reid.py": ("seq.reid",),
    "test_seq_scene.py": ("seq.scene",),
    "test_seq_flashback.py": ("seq.flashback",),
    "test_seq_mnkg.py": ("seq.mnkg",),
    "test_seq_memory.py": ("seq.memory",),
    "test_layout_ocr_handlers_contract.py": ("bun.layout", "txt.ocr"),
}


def _infer_test_kind(item) -> str:
    marker_names = {m.name for m in item.iter_markers()}
    path = Path(str(getattr(item, "path", getattr(item, "fspath", ""))))
    parts = {p.lower() for p in path.parts}
    fname = path.name.lower()
    if "model" in marker_names or "model" in parts:
        return "M"
    if "soak" in fname or "cascade" in fname or "pipeline" in fname or "e2e" in fname:
        return "P"
    if "contract" in fname or "contract" in item.name.lower():
        return "C"
    if "integration" in parts:
        return "I"
    return "U"


def _iter_explicit_stages(item) -> Iterable[str]:
    for marker in item.iter_markers("stage"):
        for arg in marker.args:
            if isinstance(arg, str) and arg.strip():
                yield arg.strip()


def pytest_collection_modifyitems(items: list) -> None:
    """Attach `stage` and `test_kind` user_properties to each collected testcase for JUnit XML."""
    for item in items:
        props: list[tuple[str, str]] = list(getattr(item, "user_properties", []))
        existing_keys = {k for k, _ in props}
        if "test_kind" not in existing_keys:
            props.append(("test_kind", _infer_test_kind(item)))

        explicit = list(_iter_explicit_stages(item))
        if not explicit:
            fname = Path(str(getattr(item, "path", getattr(item, "fspath", "")))).name
            explicit = list(FILE_TO_STAGES.get(fname, ()))

        seen_stages = {v for k, v in props if k == "stage"}
        for stage_key in explicit:
            if stage_key not in seen_stages:
                props.append(("stage", stage_key))
                seen_stages.add(stage_key)

        item.user_properties = props
