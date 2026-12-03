"""JSON Schema, prompt builder & strict claim/SoM validator for `vlm.page` (`SF-401`)."""

from __future__ import annotations

from typing import Any

from backend.services.semantic.stages.base import ValidationIssue

VLM_PAGE_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["summary", "panel_descriptions", "claims", "speaker_links"],
    "properties": {
        "summary": {"type": "string"},
        "panel_descriptions": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["panel_mark", "caption"],
                "properties": {
                    "panel_mark": {"type": "string"},
                    "caption": {"type": "string"},
                    "setting": {"type": "string"},
                    "action": {"type": "string"},
                },
            },
        },
        "claims": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["claim_id", "subject_mark", "predicate", "object", "raw_conf"],
                "properties": {
                    "claim_id": {"type": "string"},
                    "subject_mark": {"type": "string"},
                    "predicate": {"type": "string"},
                    "object": {"type": "string"},
                    "raw_conf": {"type": "number"},
                    "grounding_panel_mark": {"type": "string"},
                    "evidence_quote": {"type": "string"},
                },
            },
        },
        "speaker_links": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["bubble_mark", "speaker_mark", "confidence"],
                "properties": {
                    "bubble_mark": {"type": "string"},
                    "speaker_mark": {"type": "string"},
                    "addressee_mark": {"type": "string"},
                    "confidence": {"type": "number"},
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
    """Construct concise Set-of-Mark structured prompt with MANGO-lite speaker instructions."""
    marks_str = ", ".join(sorted(mark_legend.keys())) or "PAGE"
    ocr_lines = []
    for line in (ocr_payload or {}).get("lines") or []:
        if isinstance(line, dict) and str(line.get("text") or "").strip():
            ocr_lines.append(f"{line.get('bubble_id') or '?'}: {str(line.get('text')).strip()[:120]}")
    ocr_hint = "; ".join(ocr_lines[:12]) or "none"
    tags_hint = (
        ", ".join(
            str(t.get("tag") or t)
            for t in ((context_tags or {}).get("top_tags") or (context_tags or {}).get("tags") or [])[:10]
        )
        or "none"
    )
    return (
        "Analyze this manga page annotated with Set-of-Mark IDs.\n"
        f"Valid SoM marks: [{marks_str}] (plus 'PAGE' when page-wide).\n"
        f"OCR lines: {ocr_hint}\n"
        f"Visual tags: {tags_hint}\n"
        "Return strict JSON matching the schema with: summary, panel_descriptions, atomic SPO claims "
        "(subject_mark, predicate, object, raw_conf in [0,1], grounding_panel_mark), and MANGO-lite "
        "speaker_links mapping each bubble_mark (B*) to speaker_mark (C* or UNKNOWN) and addressee_mark."
    )


def validate_vlm_page_payload(payload: dict[str, Any], valid_marks: set[str]) -> list[ValidationIssue]:
    """Verify normalized VLM payload structure, SoM references, and confidence ranges."""
    issues: list[ValidationIssue] = []
    claims = payload.get("claims")
    if not isinstance(claims, list):
        issues.append(
            ValidationIssue(code="VLM_INVALID_CLAIMS", message="claims must be a list", path="payload.claims")
        )
        return issues

    allowed_targets = set(valid_marks) | {"PAGE", "UNKNOWN", ""}
    for idx, cl in enumerate(claims):
        if not isinstance(cl, dict):
            issues.append(
                ValidationIssue(
                    code="VLM_CLAIM_NOT_OBJECT", message="claim must be dict", path=f"payload.claims[{idx}]"
                )
            )
            continue
        conf = cl.get("raw_conf", 0.0)
        if not isinstance(conf, (int, float)) or not (0.0 <= float(conf) <= 1.0):
            issues.append(
                ValidationIssue(
                    code="VLM_CONF_RANGE", message="raw_conf must be in [0, 1]", path=f"payload.claims[{idx}].raw_conf"
                )
            )
        smark = str(cl.get("subject_mark") or "")
        if smark and smark not in allowed_targets:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_SOM_MARK",
                    message=f"Unknown SoM mark '{smark}'",
                    path=f"payload.claims[{idx}].subject_mark",
                )
            )
        pmark = str(cl.get("grounding_panel_mark") or "")
        if pmark and pmark not in allowed_targets:
            issues.append(
                ValidationIssue(
                    code="VLM_INVALID_PANEL_MARK",
                    message=f"Unknown panel mark '{pmark}'",
                    path=f"payload.claims[{idx}].grounding_panel_mark",
                )
            )
    return issues
