"""`vlm.page` stage runner (`SF-401`): SoM structured extraction pinned to `HELD` until QA verified."""

from __future__ import annotations

from typing import Any, AsyncIterator

from backend.services.semantic.config import SemanticSettings, get_semantic_settings
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.vlm import create_vlm_backend
from backend.services.semantic.vlm.base import VlmError, VlmRequest
from backend.services.semantic.vlm.privacy import VlmPrivacyError
from backend.services.semantic.vlm.schema import (
    VLM_PAGE_JSON_SCHEMA,
    build_vlm_page_prompt,
    validate_vlm_page_payload,
)
from backend.services.semantic.vlm.som import render_som_image


@register_stage("vlm.page")
class VlmPageStage:
    """Structured VLM extraction via Set-of-Mark (`07B`, `07D §6.1`: NEVER directly `published`)."""

    stage_key = "vlm.page"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        sem: SemanticSettings = (ctx or {}).get("sem_settings") or get_semantic_settings()
        if (ctx or {}).get("vlm_backend") is not None:
            return Readiness(status="ready", mode="local" if sem.vlm_backend != "gemini" else "external")
        if sem.vlm_backend == "off":
            return Readiness(status="unavailable", mode="off", reasons=["VLM_BACKEND_OFF"])
        if sem.vlm_backend == "gemini" and not sem.vlm_allow_external_upload:
            return Readiness(status="disabled_by_policy", mode="off", reasons=["EXTERNAL_VLM_DISABLED"])
        return Readiness(status="ready", mode="external" if sem.vlm_backend == "gemini" else "local")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        sem: SemanticSettings = ctx.get("sem_settings") or get_semantic_settings()
        db = ctx.get("db")
        job_id = str(ctx.get("job_id") or "adhoc")
        job_options = dict(ctx.get("job_options") or {})
        pages_count = int(ctx.get("pages_count") or len(units) or 1)
        backend = ctx.get("vlm_backend") or create_vlm_backend(sem)

        for unit in units:
            if backend is None:
                yield UnitFailure(
                    unit_id=unit.unit_id,
                    code="VLM_BACKEND_OFF",
                    message="VLM backend is off; enable ollama, openai_compat, or opt-in gemini",
                    retryable=False,
                )
                continue

            bundle = dict(unit.inputs.get("bun.assemble") or {})
            ocr_payload = dict(unit.inputs.get("txt.ocr") or {})
            ctx_tags = dict(unit.inputs.get("ctx.tags") or {})

            som_bytes, mark_legend = render_som_image(unit.image_bytes or b"", bundle)
            prompt = build_vlm_page_prompt(mark_legend=mark_legend, ocr_payload=ocr_payload, context_tags=ctx_tags)
            req = VlmRequest(
                page_uid=unit.page_uid or unit.unit_id,
                som_image_bytes=som_bytes,
                prompt=prompt,
                json_schema=VLM_PAGE_JSON_SCHEMA,
            )

            try:
                resp = await backend.generate_with_gate(
                    req=req,
                    db=db,
                    sem_settings=sem,
                    job_options=job_options,
                    job_id=job_id,
                    pages_count=pages_count,
                )
            except VlmPrivacyError as exc:
                yield UnitFailure(unit_id=unit.unit_id, code=exc.code, message=exc.message, retryable=False)
                continue
            except VlmError as exc:
                yield UnitFailure(unit_id=unit.unit_id, code=exc.code, message=exc.message, retryable=exc.retryable)
                continue

            if not isinstance(resp.parsed_json, dict):
                yield UnitFailure(
                    unit_id=unit.unit_id,
                    code="VLM_INVALID_JSON",
                    message="VLM output could not be parsed as a JSON object",
                    retryable=True,
                )
                continue

            parsed = resp.parsed_json
            raw_claims = list(parsed.get("claims") or [])
            norm_claims: list[dict[str, Any]] = []
            confs: list[float] = []
            for idx, cl in enumerate(raw_claims, start=1):
                if not isinstance(cl, dict):
                    continue
                smark = str(cl.get("subject_mark") or "PAGE")
                pmark = str(cl.get("grounding_panel_mark") or "PAGE")
                cval = max(0.0, min(1.0, float(cl.get("raw_conf", 0.5))))
                confs.append(cval)
                norm_claims.append(
                    {
                        "claim_id": str(cl.get("claim_id") or f"cl-{idx}"),
                        "subject_mark": smark,
                        "subject_id": mark_legend.get(smark, smark),
                        "predicate": str(cl.get("predicate") or "other").strip().lower(),
                        "object": str(cl.get("object") or "").strip(),
                        "raw_conf": round(cval, 4),
                        "grounding_panel_mark": pmark,
                        "panel_id": mark_legend.get(pmark, pmark),
                        "evidence_quote": str(cl.get("evidence_quote") or ""),
                        "status": "pending_consistency",
                    }
                )

            norm_links: list[dict[str, Any]] = []
            for link in parsed.get("speaker_links") or []:
                if not isinstance(link, dict):
                    continue
                bmark = str(link.get("bubble_mark") or "")
                smark = str(link.get("speaker_mark") or "UNKNOWN")
                amark = str(link.get("addressee_mark") or "PAGE")
                norm_links.append(
                    {
                        "bubble_mark": bmark,
                        "bubble_id": mark_legend.get(bmark, bmark),
                        "speaker_mark": smark,
                        "speaker_entity_id": mark_legend.get(smark, smark),
                        "addressee_mark": amark,
                        "addressee_id": mark_legend.get(amark, amark),
                        "confidence": round(max(0.0, min(1.0, float(link.get("confidence", 0.5)))), 4),
                    }
                )

            norm_panels: list[dict[str, Any]] = []
            for pdesc in parsed.get("panel_descriptions") or []:
                if not isinstance(pdesc, dict):
                    continue
                pmark = str(pdesc.get("panel_mark") or "")
                norm_panels.append(
                    {
                        "panel_mark": pmark,
                        "panel_id": mark_legend.get(pmark, pmark),
                        "caption": str(pdesc.get("caption") or ""),
                        "setting": str(pdesc.get("setting") or ""),
                        "action": str(pdesc.get("action") or ""),
                    }
                )

            mean_conf = sum(confs) / len(confs) if confs else 0.75
            quality = build_quality_block(
                raw_conf=round(mean_conf, 4),
                conf_status="uncalibrated",
                qa_gate_tier="HELD",
            )
            quality["consistency_checked"] = False
            quality["vlm_backend"] = resp.backend
            quality["vlm_model"] = resp.model
            quality["is_test_only"] = resp.is_test_only

            payload = {
                "summary": str(parsed.get("summary") or ""),
                "panel_descriptions": norm_panels,
                "claims": norm_claims,
                "speaker_links": norm_links,
                "som_marks": mark_legend,
                "valid_som_marks": sorted(mark_legend.keys()),
                "vlm_meta": {
                    "backend": resp.backend,
                    "model": resp.model,
                    "is_external": resp.is_external,
                    "is_test_only": resp.is_test_only,
                    "latency_ms": resp.latency_ms,
                },
            }

            yield UnitResult(
                unit_id=unit.unit_id,
                mode=resp.backend if resp.backend in {"gemini", "ollama", "vllm"} else "ollama",
                payload=payload,
                quality=quality,
                models=[{"key": f"vlm:{resp.backend}", "id": resp.model}],
                timings={"vlm_ms": resp.latency_ms},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        valid = set(result.payload.get("valid_som_marks") or [])
        return validate_vlm_page_payload(result.payload, valid)
