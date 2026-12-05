"""Evidence-first 07B JSON Schema, prompt builder, cap & SoM validator for `vlm.page` (`SF-401`, AF-06)."""

from __future__ import annotations

from typing import Any

from backend.services.semantic.stages.base import ValidationIssue

ALLOWED_CLAIM_TYPES: frozenset[str] = frozenset(
    {"entity", "attribute", "relation", "count", "action", "expression", "text_quote"}
)
MAX_VLM_ENTITIES_PER_PAGE = 25

VLM_PAGE_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["reasoning_trace", "panels", "entities", "claims", "speaker_links"],
    "properties": {
        "reasoning_trace": {
            "type": "array",
            "minItems": 1,
            "items": {
                "type": "object",
                "required": ["step", "evidence_refs"],
                "properties": {
                    "step": {"type": "string"},
                    "evidence_refs": {"type": "array", "items": {"type": "string"}},
                },
            },
        },
        "summary": {"type": "string"},
        "panels": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["panel_id", "caption"],
                "properties": {
                    "panel_id": {"type": "string"},
                    "caption": {"type": "string"},
                    "setting": {"type": "string"},
                    "action": {"type": "string"},
                },
            },
        },
        "entities": {
            "type": "array",
            "maxItems": MAX_VLM_ENTITIES_PER_PAGE,
            "items": {
                "type": "object",
                "required": ["entity_id"],
                "properties": {
                    "entity_id": {"type": "string"},
                    "role": {"type": "string"},
                    "label": {"type": "string"},
                    "raw_conf": {"type": "number"},
                },
            },
        },
        "claims": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["id", "type", "subject_ref", "predicate", "panel_id", "box_refs"],
                "properties": {
                    "id": {"type": "string"},
                    "type": {"type": "string", "enum": sorted(ALLOWED_CLAIM_TYPES)},
                    "parent_id": {"type": ["string", "null"]},
                    "subject_ref": {"type": "string"},
                    "predicate": {"type": "string"},
                    "object": {},
                    "panel_id": {"type": "string"},
                    "box_refs": {"type": "array", "items": {"type": "string"}},
                    "verdict_hint": {"type": ["string", "null"], "enum": ["unknown", None]},
                    "raw_conf": {"type": ["number", "null"]},
                    "evidence_quote": {"type": "string"},
                },
            },
        },
        "speaker_links": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["bubble_mark", "speaker_mark"],
                "properties": {
                    "bubble_mark": {"type": "string"},
                    "speaker_mark": {"type": "string"},
                    "addressee_mark": {"type": "string"},
                    "raw_conf": {"type": ["number", "null"]},
                },
            },
        },
    },
}


def build_vlm_page_prompt(
    *,
    mark_legend: dict[str, str],
    ocr_payload: dict[str, Any] | None = None,
    context_tags: dict[str, Any] | None = None,
) -> str:
    """Construct concise evidence-first Set-of-Mark prompt matching `07B` (`AF-06`)."""
    marks_str = ", ".join(sorted(mark_legend.keys())) or "PAGE"
    ocr_lines = []
    for line in (ocr_payload or {}).get("lines") or (ocr_payload or {}).get("texts") or []:
        if isinstance(line, dict):
            txt = str(line.get("text") or line.get("ocr_raw") or "").strip()
            if txt:
                ocr_lines.append(f"{line.get('bubble_id') or line.get('text_id') or '?'}: {txt[:120]}")
    ocr_hint = "; ".join(ocr_lines[:12]) or "none"
    tags_hint = (
        ", ".join(
            str(t.get("tag") or t)
            for t in ((context_tags or {}).get("top_tags") or (context_tags or {}).get("tags") or [])[:10]
        )
        or "none"
    )
    return (
        "Analyze this manga page annotated with Set-of-Mark IDs using evidence-first ordering.\n"
        f"Valid SoM marks: [{marks_str}] (plus 'PAGE' when page-wide, or 'unknown' with verdict_hint='unknown').\n"
        f"OCR lines: {ocr_hint}\n"
        f"Visual tags: {tags_hint}\n"
        "Return strict JSON matching the schema: "
        "(1) reasoning_trace[{step, evidence_refs[]}] BEFORE panels, "
        "(2) panels[{panel_id, caption, setting, action}], "
        f"(3) entities (max {MAX_VLM_ENTITIES_PER_PAGE}), "
        "(4) atomic typed claims[{id, type, parent_id?, subject_ref, predicate, object?, panel_id, box_refs[], verdict_hint?}], "
        "and (5) speaker_links[{bubble_mark, speaker_mark, addressee_mark}]."
    )


def filter_claims_by_parent_verdict(
    claims: list[dict[str, Any]],
    rejected_ids: set[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Skip child claims whose `parent_id` (or transitive ancestor) was rejected/contradicted (`AF-06`)."""
    blocked = set(rejected_ids)
    changed = True
    while changed:
        changed = False
        for cl in claims:
            if not isinstance(cl, dict):
                continue
            cid = str(cl.get("id") or cl.get("claim_id") or "")
            pid = str(cl.get("parent_id") or "")
            if pid and pid in blocked and cid and cid not in blocked:
                blocked.add(cid)
                changed = True

    active: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    for cl in claims:
        if not isinstance(cl, dict):
            continue
        pid = str(cl.get("parent_id") or "")
        if pid and pid in blocked:
            skipped.append(cl)
        else:
            active.append(cl)
    return active, skipped


def normalize_and_validate_vlm_payload(
    payload: dict[str, Any],
    valid_marks: set[str],
    *,
    mark_legend: dict[str, str] | None = None,
) -> tuple[dict[str, Any], list[ValidationIssue]]:
    """Validate evidence-first 07B payload, enforce SoM references, and apply 25-entity page cap."""
    issues: list[ValidationIssue] = []
    legend = dict(mark_legend or {})
    allowed_targets = set(valid_marks) | set(legend.values()) | {"PAGE"}
    warnings: list[str] = list(payload.get("warnings") or [])

    # 1. Required non-empty reasoning_trace (evidence-first)
    raw_trace = payload.get("reasoning_trace")
    norm_trace: list[dict[str, Any]] = []
    if not isinstance(raw_trace, list) or len(raw_trace) == 0:
        issues.append(
            ValidationIssue(
                code="VLM_MISSING_REASONING_TRACE",
                message="Evidence-first reasoning_trace must be a non-empty list",
                path="payload.reasoning_trace",
            )
        )
    else:
        for idx, item in enumerate(raw_trace):
            if isinstance(item, str):
                step_txt = item.strip()
                refs: list[str] = []
            elif isinstance(item, dict):
                step_txt = str(item.get("step") or item.get("text") or "").strip()
                refs = [str(r) for r in (item.get("evidence_refs") or []) if r is not None]
            else:
                issues.append(
                    ValidationIssue(
                        code="VLM_INVALID_REASONING_TRACE",
                        message="reasoning_trace item must be object or string",
                        path=f"payload.reasoning_trace[{idx}]",
                    )
                )
                continue
            for r in refs:
                if r not in allowed_targets and r.lower() != "unknown":
                    issues.append(
                        ValidationIssue(
                            code="VLM_INVALID_SOM_MARK",
                            message=f"Fabricated evidence_ref '{r}'",
                            path=f"payload.reasoning_trace[{idx}].evidence_refs",
                        )
                    )
            norm_trace.append({"step": step_txt, "evidence_refs": refs})

    # 2. Panels (accept canonical `panels` or legacy `panel_descriptions`)
    raw_panels = payload.get("panels")
    if raw_panels is None:
        raw_panels = payload.get("panel_descriptions") or []
    norm_panels: list[dict[str, Any]] = []
    if not isinstance(raw_panels, list):
        issues.append(
            ValidationIssue(code="VLM_INVALID_PANELS", message="panels must be a list", path="payload.panels")
        )
    else:
        for idx, pdesc in enumerate(raw_panels):
            if not isinstance(pdesc, dict):
                continue
            pmark = str(pdesc.get("panel_id") or pdesc.get("panel_mark") or "")
            if pmark and pmark not in allowed_targets:
                issues.append(
                    ValidationIssue(
                        code="VLM_INVALID_PANEL_MARK",
                        message=f"Unknown panel mark '{pmark}'",
                        path=f"payload.panels[{idx}].panel_id",
                    )
                )
            norm_panels.append(
                {
                    "panel_mark": pmark,
                    "panel_id": legend.get(pmark, pmark),
                    "caption": str(pdesc.get("caption") or ""),
                    "setting": str(pdesc.get("setting") or ""),
                    "action": str(pdesc.get("action") or ""),
                }
            )

    # 3. Entities (deterministic 25/page cap sorted by raw_conf descending when overflowing)
    raw_entities = list(payload.get("entities") or [])
    if len(raw_entities) > MAX_VLM_ENTITIES_PER_PAGE:
        indexed_ents = list(enumerate(raw_entities))
        indexed_ents.sort(
            key=lambda pair: (
                -float((pair[1] or {}).get("raw_conf", 0.5) if isinstance(pair[1], dict) else 0.0),
                pair[0],
            )
        )
        kept_ents = [pair[1] for pair in indexed_ents[:MAX_VLM_ENTITIES_PER_PAGE]]
        if "ENTITIES_CAPPED_25" not in warnings:
            warnings.append("ENTITIES_CAPPED_25")
    else:
        kept_ents = raw_entities

    dropped_entity_refs: set[str] = set()
    if len(raw_entities) > MAX_VLM_ENTITIES_PER_PAGE:
        kept_ids = {
            str(e.get("entity_id") or "") for e in kept_ents if isinstance(e, dict) and e.get("entity_id") is not None
        }
        for e in raw_entities:
            if isinstance(e, dict) and e.get("entity_id") is not None:
                eid = str(e["entity_id"])
                if eid not in kept_ids:
                    dropped_entity_refs.add(eid)

    # 4. Atomic typed claims
    raw_claims = payload.get("claims")
    norm_claims: list[dict[str, Any]] = []
    if not isinstance(raw_claims, list):
        issues.append(
            ValidationIssue(code="VLM_INVALID_CLAIMS", message="claims must be a list", path="payload.claims")
        )
        raw_claims = []

    for idx, cl in enumerate(raw_claims):
        if not isinstance(cl, dict):
            issues.append(
                ValidationIssue(
                    code="VLM_CLAIM_NOT_OBJECT", message="claim must be dict", path=f"payload.claims[{idx}]"
                )
            )
            continue

        ctype = str(cl.get("type") or "").strip().lower()
        if ctype not in ALLOWED_CLAIM_TYPES:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_CLAIM_TYPE",
                    message=f"Claim type must be one of {sorted(ALLOWED_CLAIM_TYPES)}, got '{ctype}'",
                    path=f"payload.claims[{idx}].type",
                )
            )
            continue

        cid = str(cl.get("id") or cl.get("claim_id") or f"cl-{idx + 1}")
        verdict_hint = cl.get("verdict_hint")
        sref = str(cl.get("subject_ref") or cl.get("subject_mark") or "")
        pmark = str(cl.get("panel_id") or cl.get("grounding_panel_mark") or "PAGE")
        box_refs = [str(b) for b in (cl.get("box_refs") or []) if b is not None]

        # Allow "unknown" subject_ref when verdict_hint=="unknown" or mark explicitly UNKNOWN
        sref_is_unknown = sref.lower() == "unknown" and (verdict_hint == "unknown" or sref == "UNKNOWN")
        if sref and not sref_is_unknown and sref not in allowed_targets:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_SOM_MARK",
                    message=f"Unknown SoM mark '{sref}'",
                    path=f"payload.claims[{idx}].subject_ref",
                )
            )
        if pmark and pmark not in allowed_targets:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_PANEL_MARK",
                    message=f"Unknown panel mark '{pmark}'",
                    path=f"payload.claims[{idx}].panel_id",
                )
            )
        for bref in box_refs:
            if bref not in allowed_targets:
                issues.append(
                    ValidationIssue(
                        code="VLM_INVALID_SOM_MARK",
                        message=f"Unknown SoM box_ref '{bref}'",
                        path=f"payload.claims[{idx}].box_refs",
                    )
                )

        raw_conf_val = cl.get("raw_conf")
        norm_raw_conf: float | None = None
        if raw_conf_val is not None:
            if not isinstance(raw_conf_val, (int, float)) or not (0.0 <= float(raw_conf_val) <= 1.0):
                issues.append(
                    ValidationIssue(
                        code="VLM_CONF_RANGE",
                        message="raw_conf must be in [0, 1]",
                        path=f"payload.claims[{idx}].raw_conf",
                    )
                )
            else:
                norm_raw_conf = round(float(raw_conf_val), 4)

        if sref in dropped_entity_refs:
            continue

        norm_claims.append(
            {
                "id": cid,
                "claim_id": cid,
                "type": ctype,
                "parent_id": cl.get("parent_id"),
                "subject_ref": sref or "PAGE",
                "subject_mark": sref or "PAGE",
                "subject_id": legend.get(sref, sref or "PAGE"),
                "predicate": str(cl.get("predicate") or "other").strip().lower(),
                "object": cl.get("object"),
                "panel_id": legend.get(pmark, pmark),
                "panel_mark": pmark,
                "grounding_panel_mark": pmark,
                "box_refs": box_refs,
                "verdict_hint": verdict_hint,
                "raw_conf": norm_raw_conf,
                "evidence_quote": str(cl.get("evidence_quote") or ""),
                "status": "pending_consistency",
            }
        )

    # 5. Speaker links (`UNKNOWN` allowed; raw_conf kept metadata-only)
    norm_links: list[dict[str, Any]] = []
    for idx, link in enumerate(payload.get("speaker_links") or []):
        if not isinstance(link, dict):
            continue
        bmark = str(link.get("bubble_mark") or "")
        smark = str(link.get("speaker_mark") or "UNKNOWN")
        amark = str(link.get("addressee_mark") or "PAGE")
        if bmark and bmark not in allowed_targets:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_SOM_MARK",
                    message=f"Unknown bubble mark '{bmark}'",
                    path=f"payload.speaker_links[{idx}].bubble_mark",
                )
            )
        if smark and smark.upper() != "UNKNOWN" and smark not in allowed_targets:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_SOM_MARK",
                    message=f"Unknown speaker mark '{smark}'",
                    path=f"payload.speaker_links[{idx}].speaker_mark",
                )
            )
        raw_lk_conf = link.get("raw_conf", link.get("confidence", 0.5))
        norm_links.append(
            {
                "bubble_mark": bmark,
                "bubble_id": legend.get(bmark, bmark),
                "speaker_mark": smark,
                "speaker_entity_id": legend.get(smark, smark),
                "addressee_mark": amark,
                "addressee_id": legend.get(amark, amark),
                "raw_conf": round(max(0.0, min(1.0, float(raw_lk_conf if raw_lk_conf is not None else 0.5))), 4),
            }
        )

    # Evidence-first normalized payload dictionary key order
    out_payload = {
        "reasoning_trace": norm_trace,
        "summary": str(payload.get("summary") or ""),
        "panels": norm_panels,
        "panel_descriptions": norm_panels,
        "entities": kept_ents,
        "claims": norm_claims,
        "speaker_links": norm_links,
        "warnings": warnings,
    }
    return out_payload, issues


def validate_vlm_page_payload(payload: dict[str, Any], valid_marks: set[str]) -> list[ValidationIssue]:
    """Validate normalized/raw `vlm.page` payload against evidence-first 07B constraints."""
    legend = dict(payload.get("som_marks") or {})
    _, issues = normalize_and_validate_vlm_payload(payload, valid_marks, mark_legend=legend)
    return issues
