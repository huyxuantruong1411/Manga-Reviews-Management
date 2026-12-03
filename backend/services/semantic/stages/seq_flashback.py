"""`seq.flashback` sequence stage runner (`07C`, `SF-505`): analepsis / dream scene detection."""

from __future__ import annotations

import re
from typing import Any, AsyncIterator

from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)

_FLASHBACK_CUE_RE = re.compile(
    r"\b(years? ago|months? ago|days? ago|remember|dream|nightmare|back when|in the past|once upon|hồi đó|ngày xưa|nhớ lại|giấc mơ)\b",
    flags=re.IGNORECASE,
)


@register_stage("seq.flashback")
class SeqFlashbackStage:
    """Detects flashback / dream scenes from dark gutters, tone shifts, OCR cues & VLM hints (`SF-505`)."""

    stage_key = "seq.flashback"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="heuristic")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        _ = ctx
        for unit in units:
            scene_payload = dict(unit.inputs.get("seq.scene") or {})
            tone_map = dict(unit.inputs.get("vis.tone_motion") or {})
            ocr_map = dict(unit.inputs.get("txt.ocr") or {})
            vlm_map = dict(unit.inputs.get("vlm.page") or {})

            scenes = list(scene_payload.get("scenes") or [])
            baseline_dark = 0.0
            if tone_map:
                vals = [
                    float((t or {}).get("gutter_darkness", (t or {}).get("dark_ink_ratio", 0.0)))
                    for t in tone_map.values()
                    if isinstance(t, dict)
                ]
                baseline_dark = sum(vals) / max(1, len(vals))

            flashback_scenes: list[dict[str, Any]] = []
            scored_scenes: list[dict[str, Any]] = []

            for sc in scenes:
                if not isinstance(sc, dict):
                    continue
                p_uids = [str(u) for u in (sc.get("page_uids") or [])]
                if not p_uids:
                    continue

                dark_vals = []
                cue_hits: list[str] = []
                for uid in p_uids:
                    tdoc = tone_map.get(uid) or {}
                    g_dark = float(tdoc.get("gutter_darkness", 0.0))
                    ink = float(tdoc.get("dark_ink_ratio", 0.0))
                    dark_vals.append(max(g_dark, ink))

                    for line in (ocr_map.get(uid) or {}).get("lines") or []:
                        txt = str((line or {}).get("text") or "")
                        m = _FLASHBACK_CUE_RE.search(txt)
                        if m:
                            cue_hits.append(m.group(0).lower())

                    vdoc = vlm_map.get(uid) or {}
                    if vdoc.get("_publish_state") != "held":
                        summary = str(vdoc.get("summary") or "")
                        if re.search(r"\b(flashback|memory|dream|analepsis)\b", summary, flags=re.IGNORECASE):
                            cue_hits.append("vlm_cue")

                mean_dark = sum(dark_vals) / len(dark_vals)
                dark_gutter_signal = mean_dark >= 0.55 or (mean_dark - baseline_dark >= 0.30 and mean_dark >= 0.35)
                cue_signal = len(cue_hits) > 0
                score = min(1.0, (0.55 if dark_gutter_signal else 0.0) + (0.40 if cue_signal else 0.0))
                is_flashback = score >= 0.55

                rec = {
                    "scene_id": str(sc.get("scene_id") or ""),
                    "page_uids": p_uids,
                    "is_flashback": is_flashback,
                    "score": round(score, 4),
                    "mean_darkness": round(mean_dark, 4),
                    "cues": sorted(set(cue_hits)),
                }
                scored_scenes.append(rec)
                if is_flashback:
                    flashback_scenes.append(rec)

            yield UnitResult(
                unit_id=unit.unit_id,
                mode="heuristic",
                payload={
                    "scenes": scored_scenes,
                    "flashback_scenes": flashback_scenes,
                    "flashback_count": len(flashback_scenes),
                },
                quality=build_quality_block(raw_conf=0.76, conf_status="heuristic", qa_gate_tier="T0_UNCALIBRATED"),
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if not isinstance(result.payload.get("flashback_scenes"), list):
            return [
                ValidationIssue(
                    code="FLASHBACK_INVALID",
                    message="flashback_scenes must be list",
                    path="payload.flashback_scenes",
                )
            ]
        return []
