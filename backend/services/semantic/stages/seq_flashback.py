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
    normalize_stage_page_map,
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
            fallback_uid = unit.page_uid or unit.unit_id
            scene_payload = dict(unit.inputs.get("seq.scene") or {})
            tone_map = normalize_stage_page_map(
                unit.inputs.get("vis.tone_motion"),
                fallback_uid,
                ("panels", "gutter_darkness", "dark_ink_ratio", "mean_luma", "motion_energy"),
            )
            ocr_map = normalize_stage_page_map(
                unit.inputs.get("txt.ocr"),
                fallback_uid,
                ("lines", "texts", "balloons", "full_raw_text"),
            )
            vlm_map = normalize_stage_page_map(
                unit.inputs.get("vlm.page"),
                fallback_uid,
                ("summary", "claims", "speaker_links", "_publish_state"),
            )

            def _extract_darkness(tdoc: dict[str, Any]) -> tuple[float, float]:
                g_val = tdoc.get("gutter_darkness")
                i_val = tdoc.get("dark_ink_ratio")
                if g_val is None and i_val is None:
                    panels = tdoc.get("panels") or []
                    ink_samples: list[float] = []
                    for p in panels:
                        if not isinstance(p, dict):
                            continue
                        named = p.get("named")
                        if isinstance(named, dict) and named.get("solid_ink_ratio") is not None:
                            ink_samples.append(float(named["solid_ink_ratio"]))
                        elif isinstance(p.get("feat64"), list) and len(p["feat64"]) > 2:
                            ink_samples.append(float(p["feat64"][2]))
                    if ink_samples:
                        i_val = sum(ink_samples) / len(ink_samples)
                return float(g_val if g_val is not None else 0.0), float(i_val if i_val is not None else 0.0)

            scenes = list(scene_payload.get("scenes") or [])
            baseline_dark = 0.0
            if tone_map:
                vals = [max(*_extract_darkness(t)) for t in tone_map.values() if isinstance(t, dict)]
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
                    raw_t = tone_map.get(uid)
                    tdoc = raw_t if isinstance(raw_t, dict) else {}
                    g_dark, ink = _extract_darkness(tdoc)
                    dark_vals.append(max(g_dark, ink))

                    raw_o = ocr_map.get(uid)
                    odoc = raw_o if isinstance(raw_o, dict) else {}
                    for line in (odoc.get("lines") or []) + (odoc.get("texts") or []):
                        if not isinstance(line, dict):
                            continue
                        txt = str(line.get("text") or line.get("normalized") or line.get("text_raw") or "")
                        m = _FLASHBACK_CUE_RE.search(txt)
                        if m:
                            cue_hits.append(m.group(0).lower())

                    raw_v = vlm_map.get(uid)
                    vdoc = raw_v if isinstance(raw_v, dict) else {}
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
