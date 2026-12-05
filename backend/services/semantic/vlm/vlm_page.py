"""`vlm.page` stage runner (`SF-401`, `AF-06`): evidence-first SoM & MANGO-lite pinned to `HELD` until QA verified."""

from __future__ import annotations

import io
from typing import Any, AsyncIterator

from PIL import Image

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
    MAX_VLM_ENTITIES_PER_PAGE,
    VLM_PAGE_JSON_SCHEMA,
    build_vlm_page_prompt,
    normalize_and_validate_vlm_payload,
    validate_vlm_page_payload,
)
from backend.services.semantic.vlm.som import render_som_image


def _crop_panel_bundle(
    image_bytes: bytes,
    panel: dict[str, Any],
    bundle: dict[str, Any],
) -> tuple[bytes, dict[str, Any]]:
    """Crop a single panel image and project overlapping entities/bubbles into panel-local [0,1] coords."""
    src_bundle = bundle["bundle"] if isinstance(bundle.get("bundle"), dict) else bundle
    pb = panel.get("bbox_norm") or panel.get("bbox") or [0.0, 0.0, 1.0, 1.0]
    px1, py1, px2, py2 = [float(pb[i]) for i in range(4)]
    pw = max(1e-5, px2 - px1)
    ph = max(1e-5, py2 - py1)
    pid = str(panel.get("panel_id") or panel.get("id") or "P1")

    with Image.open(io.BytesIO(image_bytes)) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        cx1 = max(0, min(w - 1, int(round(px1 * w))))
        cy1 = max(0, min(h - 1, int(round(py1 * h))))
        cx2 = max(cx1 + 1, min(w, int(round(px2 * w))))
        cy2 = max(cy1 + 1, min(h, int(round(py2 * h))))
        crop = rgb.crop((cx1, cy1, cx2, cy2))
        buf = io.BytesIO()
        crop.save(buf, format="JPEG", quality=85)

    def _to_local_box(box: list[float]) -> list[float]:
        lx1 = max(0.0, min(1.0, (float(box[0]) - px1) / pw))
        ly1 = max(0.0, min(1.0, (float(box[1]) - py1) / ph))
        lx2 = max(lx1, min(1.0, (float(box[2]) - px1) / pw))
        ly2 = max(ly1, min(1.0, (float(box[3]) - py1) / ph))
        return [round(lx1, 5), round(ly1, 5), round(lx2, 5), round(ly2, 5)]

    def _belongs(item: dict[str, Any]) -> bool:
        if item.get("panel_id") == pid:
            return True
        ib = item.get("bbox_norm") or item.get("bbox")
        if not isinstance(ib, (list, tuple)) or len(ib) < 4:
            return False
        cx = (float(ib[0]) + float(ib[2])) * 0.5
        cy = (float(ib[1]) + float(ib[3])) * 0.5
        return px1 <= cx <= px2 and py1 <= cy <= py2

    local_entities: list[dict[str, Any]] = []
    for ent in src_bundle.get("entities") or src_bundle.get("faces") or []:
        if isinstance(ent, dict) and _belongs(ent):
            ib = ent.get("bbox_norm") or ent.get("bbox") or [px1, py1, px2, py2]
            local_entities.append({**ent, "bbox_norm": _to_local_box(list(ib))})

    local_bubbles: list[dict[str, Any]] = []
    for bub in src_bundle.get("balloons") or src_bundle.get("bubbles") or []:
        if isinstance(bub, dict) and _belongs(bub):
            ib = bub.get("bbox_norm") or bub.get("bbox") or [px1, py1, px2, py2]
            local_bubbles.append({**bub, "bbox_norm": _to_local_box(list(ib))})

    local_bundle = {
        "panels": [{**panel, "panel_id": pid, "bbox_norm": [0.0, 0.0, 1.0, 1.0]}],
        "entities": local_entities,
        "bubbles": local_bubbles,
    }
    return buf.getvalue(), local_bundle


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

    async def _run_single_request(
        self,
        *,
        backend: Any,
        req: VlmRequest,
        db: Any,
        sem: SemanticSettings,
        job_options: dict[str, Any],
        job_id: str,
        pages_count: int,
    ) -> dict[str, Any]:
        resp = await backend.generate_with_gate(
            req=req,
            db=db,
            sem_settings=sem,
            job_options=job_options,
            job_id=job_id,
            pages_count=pages_count,
        )
        return {"resp": resp}

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        sem: SemanticSettings = ctx.get("sem_settings") or get_semantic_settings()
        db = ctx.get("db")
        job_id = str(ctx.get("job_id") or "adhoc")
        job_options = dict(ctx.get("job_options") or {})
        pages_count = int(ctx.get("pages_count") or len(units) or 1)
        backend = ctx.get("vlm_backend") or create_vlm_backend(sem)
        escalated_flag = bool(ctx.get("escalated") or job_options.get("vlm_escalated"))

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
            src_bundle = bundle["bundle"] if isinstance(bundle.get("bundle"), dict) else bundle
            panels_in = [p for p in (src_bundle.get("panels") or []) if isinstance(p, dict)]

            som_bytes, mark_legend = render_som_image(unit.image_bytes or b"", bundle)
            id_to_global_mark = {str(v): k for k, v in mark_legend.items()}

            use_mango_lite = bool(
                (escalated_flag or bool(unit.context.get("escalated"))) and panels_in and unit.image_bytes
            )
            merged_parsed: dict[str, Any] = {
                "reasoning_trace": [],
                "summary": "",
                "panels": [],
                "entities": [],
                "claims": [],
                "speaker_links": [],
            }
            total_latency_ms = 0.0
            last_resp = None
            mango_panel_count = 0

            try:
                if use_mango_lite:
                    summaries: list[str] = []
                    for pan in panels_in:
                        pid = str(pan.get("panel_id") or pan.get("id") or f"pan-{mango_panel_count + 1}")
                        crop_bytes, local_bundle = _crop_panel_bundle(unit.image_bytes or b"", pan, bundle)
                        local_som_bytes, local_legend = render_som_image(crop_bytes, local_bundle)
                        prompt = build_vlm_page_prompt(
                            mark_legend=local_legend, ocr_payload=ocr_payload, context_tags=ctx_tags
                        )
                        req = VlmRequest(
                            page_uid=f"{unit.page_uid or unit.unit_id}#panel:{pid}",
                            som_image_bytes=local_som_bytes,
                            prompt=prompt,
                            json_schema=VLM_PAGE_JSON_SCHEMA,
                        )
                        resp = await backend.generate_with_gate(
                            req=req,
                            db=db,
                            sem_settings=sem,
                            job_options=job_options,
                            job_id=job_id,
                            pages_count=pages_count,
                        )
                        last_resp = resp
                        total_latency_ms += float(resp.latency_ms or 0.0)
                        mango_panel_count += 1
                        pj = resp.parsed_json
                        if not isinstance(pj, dict):
                            continue

                        def _remap(
                            ref: str,
                            loc: dict[str, str] = local_legend,
                            gmap: dict[str, str] = id_to_global_mark,
                        ) -> str:
                            raw_id = loc.get(ref)
                            if raw_id is None:
                                return ref
                            return gmap.get(raw_id, ref)

                        if pj.get("summary"):
                            summaries.append(str(pj["summary"]))
                        for tr in pj.get("reasoning_trace") or []:
                            if isinstance(tr, dict):
                                merged_parsed["reasoning_trace"].append(
                                    {
                                        "step": str(tr.get("step") or ""),
                                        "evidence_refs": [_remap(str(r)) for r in (tr.get("evidence_refs") or [])],
                                    }
                                )
                        for pdesc in pj.get("panels") or pj.get("panel_descriptions") or []:
                            if isinstance(pdesc, dict):
                                raw_pm = str(pdesc.get("panel_id") or pdesc.get("panel_mark") or "P1")
                                merged_parsed["panels"].append({**pdesc, "panel_id": _remap(raw_pm)})
                        for ent in pj.get("entities") or []:
                            if isinstance(ent, dict):
                                raw_em = str(ent.get("entity_id") or "")
                                merged_parsed["entities"].append({**ent, "entity_id": _remap(raw_em)})
                        for cl in pj.get("claims") or []:
                            if isinstance(cl, dict):
                                sref = str(cl.get("subject_ref") or cl.get("subject_mark") or "PAGE")
                                pmark = str(cl.get("panel_id") or cl.get("grounding_panel_mark") or "P1")
                                brefs = [_remap(str(b)) for b in (cl.get("box_refs") or [])]
                                merged_parsed["claims"].append(
                                    {
                                        **cl,
                                        "subject_ref": _remap(sref) if sref.lower() != "unknown" else sref,
                                        "panel_id": _remap(pmark),
                                        "box_refs": brefs,
                                    }
                                )
                        for lk in pj.get("speaker_links") or []:
                            if isinstance(lk, dict):
                                bm = _remap(str(lk.get("bubble_mark") or ""))
                                sm = str(lk.get("speaker_mark") or "UNKNOWN")
                                am = _remap(str(lk.get("addressee_mark") or "PAGE"))
                                merged_parsed["speaker_links"].append(
                                    {
                                        **lk,
                                        "bubble_mark": bm,
                                        "speaker_mark": _remap(sm) if sm.upper() != "UNKNOWN" else sm,
                                        "addressee_mark": am,
                                    }
                                )
                    merged_parsed["summary"] = " ".join(summaries).strip()
                else:
                    prompt = build_vlm_page_prompt(
                        mark_legend=mark_legend, ocr_payload=ocr_payload, context_tags=ctx_tags
                    )
                    req = VlmRequest(
                        page_uid=unit.page_uid or unit.unit_id,
                        som_image_bytes=som_bytes,
                        prompt=prompt,
                        json_schema=VLM_PAGE_JSON_SCHEMA,
                    )
                    resp = await backend.generate_with_gate(
                        req=req,
                        db=db,
                        sem_settings=sem,
                        job_options=job_options,
                        job_id=job_id,
                        pages_count=pages_count,
                    )
                    last_resp = resp
                    total_latency_ms = float(resp.latency_ms or 0.0)
                    if not isinstance(resp.parsed_json, dict):
                        yield UnitFailure(
                            unit_id=unit.unit_id,
                            code="VLM_INVALID_JSON",
                            message="VLM output could not be parsed as a JSON object",
                            retryable=True,
                        )
                        continue
                    merged_parsed = dict(resp.parsed_json)
            except VlmPrivacyError as exc:
                yield UnitFailure(unit_id=unit.unit_id, code=exc.code, message=exc.message, retryable=False)
                continue
            except VlmError as exc:
                yield UnitFailure(unit_id=unit.unit_id, code=exc.code, message=exc.message, retryable=exc.retryable)
                continue

            if last_resp is None:
                yield UnitFailure(
                    unit_id=unit.unit_id,
                    code="VLM_INVALID_JSON",
                    message="VLM output could not be generated",
                    retryable=True,
                )
                continue

            norm_payload, _ = normalize_and_validate_vlm_payload(
                merged_parsed,
                set(mark_legend.keys()),
                mark_legend=mark_legend,
            )
            # Enforce page entity cap on MANGO-lite merged entities too
            if len(norm_payload["entities"]) > MAX_VLM_ENTITIES_PER_PAGE:
                norm_payload["entities"] = norm_payload["entities"][:MAX_VLM_ENTITIES_PER_PAGE]

            # Note: `raw_conf` is preserved as telemetry only and NEVER drives QA gate routing.
            quality = build_quality_block(
                raw_conf=0.5,
                conf_status="uncalibrated",
                qa_gate_tier="HELD",
            )
            quality["consistency_checked"] = False
            quality["vlm_backend"] = last_resp.backend
            quality["vlm_model"] = last_resp.model
            quality["is_test_only"] = last_resp.is_test_only
            if norm_payload.get("warnings"):
                quality["warnings"] = list(dict.fromkeys([*quality.get("warnings", []), *norm_payload["warnings"]]))

            payload = {
                **norm_payload,
                "som_marks": mark_legend,
                "valid_som_marks": sorted(mark_legend.keys()),
                "mango_lite": {"used": use_mango_lite, "panel_count": mango_panel_count},
                "vlm_meta": {
                    "backend": last_resp.backend,
                    "model": last_resp.model,
                    "is_external": last_resp.is_external,
                    "is_test_only": last_resp.is_test_only,
                    "latency_ms": round(total_latency_ms, 3),
                },
            }

            yield UnitResult(
                unit_id=unit.unit_id,
                mode=last_resp.backend if last_resp.backend in {"gemini", "ollama", "vllm"} else "ollama",
                payload=payload,
                quality=quality,
                models=[{"key": f"vlm:{last_resp.backend}", "id": last_resp.model}],
                timings={"vlm_ms": round(total_latency_ms, 3)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        valid = set(result.payload.get("valid_som_marks") or [])
        return validate_vlm_page_payload(result.payload, valid)
