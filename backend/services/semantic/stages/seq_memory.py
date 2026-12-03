"""Hierarchical narrative memory stage: `seq.memory` (`07C`, SF-603)."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)

MEMORY_TIERS: tuple[str, ...] = ("panel", "scene", "chapter", "arc")


def build_hierarchical_memory(
    *,
    sequence_pages: list[str],
    scenes: list[dict[str, Any]],
    resolutions: list[dict[str, Any]],
    flashbacks: list[dict[str, Any]],
    chapter_id: str | None = None,
    arc_id: str | None = None,
) -> dict[str, Any]:
    """Build 4-tier (panel -> scene -> chapter -> arc) narrative memory deterministically."""
    flashback_pages = {
        str(seg.get("page_uid"))
        for seg in flashbacks
        if isinstance(seg, dict) and seg.get("is_flashback") and seg.get("page_uid")
    }

    panel_entries: list[dict[str, Any]] = []
    res_by_page: dict[str, list[dict[str, Any]]] = {}
    for item in resolutions:
        if not isinstance(item, dict):
            continue
        puid = str(item.get("page_uid") or "")
        pid = str(item.get("panel_id") or "p0")
        spk = str(item.get("resolved_speaker") or item.get("speaker") or "UNKNOWN")
        txt = str(item.get("text") or "").strip()
        is_fb = puid in flashback_pages
        entry = {
            "tier": "panel",
            "page_uid": puid,
            "panel_id": pid,
            "speaker": spk,
            "is_flashback": is_fb,
            "summary": f"{spk}: {txt}" if txt else f"{spk} present",
        }
        panel_entries.append(entry)
        res_by_page.setdefault(puid, []).append(entry)

    eff_scenes = scenes or [
        {
            "scene_id": "scene-1",
            "page_uids": list(sequence_pages) or sorted(res_by_page.keys()),
            "setting_tags": [],
        }
    ]
    scene_entries: list[dict[str, Any]] = []
    for idx, sc in enumerate(eff_scenes):
        sid = str(sc.get("scene_id") or f"scene-{idx + 1}")
        puids = [str(p) for p in (sc.get("page_uids") or []) if p]
        tags = [str(t) for t in (sc.get("setting_tags") or []) if t]
        lines: list[str] = []
        speakers: list[str] = []
        for puid in puids:
            for pe in res_by_page.get(puid, []):
                lines.append(pe["summary"])
                if pe["speaker"] != "UNKNOWN" and pe["speaker"] not in speakers:
                    speakers.append(pe["speaker"])
        contains_fb = any(puid in flashback_pages for puid in puids)
        prefix = f"[{', '.join(tags)}] " if tags else ""
        fb_tag = " (flashback)" if contains_fb else ""
        scene_entries.append(
            {
                "tier": "scene",
                "scene_id": sid,
                "page_uids": puids,
                "speakers": speakers,
                "contains_flashback": contains_fb,
                "summary": f"{prefix}{' | '.join(lines[:4])}{fb_tag}".strip() or f"{sid}{fb_tag}",
            }
        )

    chap_id = str(chapter_id or "chapter-0")
    chap_fb = any(sc["contains_flashback"] for sc in scene_entries)
    chapter_entries = [
        {
            "tier": "chapter",
            "chapter_id": chap_id,
            "scene_count": len(scene_entries),
            "page_count": len(sequence_pages) or len(res_by_page),
            "contains_flashback": chap_fb,
            "summary": " ; ".join(sc["summary"] for sc in scene_entries[:5]),
        }
    ]
    arc_entries = [
        {
            "tier": "arc",
            "arc_id": str(arc_id or f"arc-{chap_id}"),
            "chapter_ids": [chap_id],
            "contains_flashback": chap_fb,
            "summary": chapter_entries[0]["summary"],
        }
    ]
    return {
        "tiers": {
            "panel": panel_entries,
            "scene": scene_entries,
            "chapter": chapter_entries,
            "arc": arc_entries,
        },
        "llm_used": False,
    }


@register_stage("seq.memory")
class SeqMemoryStage:
    """4-tier sequence memory summarizer (`llm_summary` / deterministic local extractive fallback)."""

    stage_key = "seq.memory"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="llm_summary", reason="Hierarchical extractive memory builder ready")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        _ = ctx
        for u in units:
            t0 = time.perf_counter()
            seq_pages = [str(p) for p in ((u.context or {}).get("sequence_pages") or [])]
            if not seq_pages and u.page_uid:
                seq_pages = [u.page_uid]
            scenes = (u.inputs.get("seq.scene") or {}).get("scenes") or []
            resolutions = (u.inputs.get("seq.coref") or {}).get("resolutions") or []
            flashbacks = (u.inputs.get("seq.flashback") or {}).get("segments") or []

            mem = build_hierarchical_memory(
                sequence_pages=seq_pages,
                scenes=scenes,
                resolutions=resolutions,
                flashbacks=flashbacks,
                chapter_id=u.chapter_id,
                arc_id=(u.context or {}).get("arc_id"),
            )
            quality = build_quality_block(raw_conf=0.75, conf_status="heuristic")
            yield UnitResult(
                unit_id=u.unit_id,
                payload=mem,
                mode="llm_summary",
                quality=quality,
                timings={"total_ms": round((time.perf_counter() - t0) * 1000.0, 2)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        tiers = result.payload.get("tiers")
        if not isinstance(tiers, dict) or set(tiers.keys()) != set(MEMORY_TIERS):
            issues.append(
                ValidationIssue(
                    code="INVALID_MEMORY_TIERS",
                    message=f"Expected tiers {MEMORY_TIERS}",
                    path="tiers",
                )
            )
        return issues
