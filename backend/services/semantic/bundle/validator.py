"""Structured Page Bundle v1 invariant validator (`06 §3`, SF-206)."""

from __future__ import annotations

from typing import Any

from backend.services.semantic.stages.base import ValidationIssue

REQUIRED_COMPONENT_MODE_KEYS = ("layout", "faces", "bodies", "tails", "layers")
CANONICAL_COMPONENTS = ("panels", "balloons", "text_elements", "faces", "bodies", "tails", "speaker_links", "layers")
PANEL_MAX_SANE_DEFAULT = 20


def _check_bbox(bbox: Any, path: str, issues: list[ValidationIssue]) -> None:
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        issues.append(ValidationIssue(code="BUNDLE_INVALID_BBOX", message=f"Invalid bbox {bbox}", path=path))
        return
    x1, y1, x2, y2 = [float(v) for v in bbox]
    if not (0.0 <= x1 < x2 <= 1.0 and 0.0 <= y1 < y2 <= 1.0):
        issues.append(
            ValidationIssue(
                code="BUNDLE_INVALID_BBOX",
                message=f"Bbox {bbox} must satisfy 0<=x1<x2<=1 and 0<=y1<y2<=1",
                path=path,
            )
        )


def _check_polygon(poly: Any, path: str, issues: list[ValidationIssue]) -> None:
    if poly is None:
        return
    if not isinstance(poly, list) or len(poly) < 3:
        issues.append(
            ValidationIssue(code="BUNDLE_INVALID_POLYGON", message="Polygon must have >= 3 vertices", path=path)
        )
        return
    for idx, pt in enumerate(poly):
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            issues.append(
                ValidationIssue(code="BUNDLE_INVALID_POLYGON", message="Invalid vertex", path=f"{path}[{idx}]")
            )
            continue
        px, py = float(pt[0]), float(pt[1])
        if not (0.0 <= px <= 1.0 and 0.0 <= py <= 1.0):
            issues.append(
                ValidationIssue(
                    code="BUNDLE_INVALID_POLYGON",
                    message=f"Vertex {pt} outside [0,1]",
                    path=f"{path}[{idx}]",
                )
            )


def compute_present_and_missing_components(bundle: dict[str, Any]) -> tuple[set[str], list[str]]:
    """Compute canonical `present` and `missing_components` (`06 §3` #4)."""
    modes = bundle.get("component_modes") or {}
    entities = bundle.get("entities") or []
    balloons = bundle.get("balloons") or []
    edges = bundle.get("graph_edges") or {}
    spk = edges.get("text_to_speaker") or []
    assets = bundle.get("assets") or {}

    present: set[str] = {"panels", "balloons", "text_elements"}
    if modes.get("faces") not in {None, "unavailable"} or any(e.get("kind") == "face" for e in entities):
        present.add("faces")
    if modes.get("bodies") not in {None, "unavailable"} or any(e.get("kind") == "body" for e in entities):
        present.add("bodies")
    if modes.get("tails") not in {None, "unavailable"} or any(b.get("tail_tip") is not None for b in balloons):
        present.add("tails")
    if entities and any(s.get("method") != "unavailable_no_entities" for s in spk):
        present.add("speaker_links")
    if assets and modes.get("layers") not in {None, "unavailable"}:
        present.add("layers")

    missing = [c for c in CANONICAL_COMPONENTS if c not in present]
    return present, missing


def validate_page_bundle(bundle: dict[str, Any]) -> list[ValidationIssue]:
    """Validate all 5 mandatory bundle invariants (`06 §3`)."""
    issues: list[ValidationIssue] = []

    if bundle.get("schema") != "sf-page-bundle/1":
        issues.append(
            ValidationIssue(
                code="BUNDLE_INVALID_SCHEMA",
                message=f"Expected schema 'sf-page-bundle/1', got {bundle.get('schema')}",
                path="schema",
            )
        )

    panels = bundle.get("panels") or []
    balloons = bundle.get("balloons") or []
    texts = bundle.get("text_elements") or []
    entities = bundle.get("entities") or []

    # Invariant 1: Coordinates in [0, 1], x1 < x2, y1 < y2, polygon >= 3 vertices
    for i, p in enumerate(panels):
        _check_bbox(p.get("bbox"), f"panels[{i}].bbox", issues)
        _check_polygon(p.get("polygon"), f"panels[{i}].polygon", issues)
    for i, b in enumerate(balloons):
        _check_bbox(b.get("bbox"), f"balloons[{i}].bbox", issues)
        _check_polygon(b.get("polygon"), f"balloons[{i}].polygon", issues)
        tip = b.get("tail_tip")
        if tip is not None:
            if (
                not isinstance(tip, (list, tuple))
                or len(tip) != 2
                or not (0.0 <= float(tip[0]) <= 1.0 and 0.0 <= float(tip[1]) <= 1.0)
            ):
                issues.append(
                    ValidationIssue(
                        code="BUNDLE_INVALID_TAIL_TIP",
                        message=f"Invalid tail_tip {tip}",
                        path=f"balloons[{i}].tail_tip",
                    )
                )
    for i, t in enumerate(texts):
        _check_bbox(t.get("bbox"), f"text_elements[{i}].bbox", issues)
    for i, e in enumerate(entities):
        _check_bbox(e.get("bbox"), f"entities[{i}].bbox", issues)

    # Invariant 2: `panels[].order` is permutation 0..n-1; `text_elements[].panel_id` in panels or None
    orders = [p.get("order") for p in panels]
    if sorted(int(o) for o in orders if isinstance(o, int)) != list(range(len(panels))):
        issues.append(
            ValidationIssue(
                code="BUNDLE_PANEL_ORDER_NOT_PERMUTATION",
                message=f"Panel orders {orders} must be a permutation of 0..{len(panels) - 1}",
                path="panels",
            )
        )

    panel_ids = {str(p.get("panel_id")) for p in panels}
    balloon_ids = {str(b.get("balloon_id")) for b in balloons}
    for i, t in enumerate(texts):
        pid = t.get("panel_id")
        if pid is not None and str(pid) not in panel_ids:
            issues.append(
                ValidationIssue(
                    code="BUNDLE_TEXT_DANGLING_PANEL",
                    message=f"text_elements[{i}].panel_id={pid} does not exist in panels",
                    path=f"text_elements[{i}].panel_id",
                )
            )
        bid = t.get("balloon_id")
        if bid is not None and str(bid) not in balloon_ids:
            issues.append(
                ValidationIssue(
                    code="BUNDLE_TEXT_DANGLING_BALLOON",
                    message=f"text_elements[{i}].balloon_id={bid} does not exist in balloons",
                    path=f"text_elements[{i}].balloon_id",
                )
            )

    # Invariant 4: `component_modes` complete & `missing_components ∪ present == CANONICAL_COMPONENTS`
    modes = bundle.get("component_modes") or {}
    for req_key in REQUIRED_COMPONENT_MODE_KEYS:
        if req_key not in modes:
            issues.append(
                ValidationIssue(
                    code="BUNDLE_COMPONENT_MODES_INCOMPLETE",
                    message=f"Missing component_modes.{req_key}",
                    path=f"component_modes.{req_key}",
                )
            )
    present, _expected_missing = compute_present_and_missing_components(bundle)
    declared_missing = set(bundle.get("missing_components") or [])
    if (present | declared_missing) != set(CANONICAL_COMPONENTS) or (present & declared_missing):
        issues.append(
            ValidationIssue(
                code="BUNDLE_COMPONENT_PARTITION_MISMATCH",
                message=f"present={sorted(present)} and missing={sorted(declared_missing)} do not partition canonical set",
                path="missing_components",
            )
        )

    # Invariant 5: `text_to_speaker` references existing `entity_id` (or special OFFPANEL/NARRATION in candidates) & <= 1 speaker per text_id
    entity_ids = {str(e.get("entity_id")) for e in entities}
    seen_tids: set[str] = set()
    edges = bundle.get("graph_edges") or {}
    for i, sp in enumerate(edges.get("text_to_speaker") or []):
        tid = str(sp.get("text_id", ""))
        if tid in seen_tids:
            issues.append(
                ValidationIssue(
                    code="BUNDLE_DUPLICATE_SPEAKER_TEXT",
                    message=f"Duplicate text_id={tid} in text_to_speaker",
                    path=f"graph_edges.text_to_speaker[{i}]",
                )
            )
        seen_tids.add(tid)
        sid = sp.get("speaker_id")
        if sid is not None and str(sid) not in entity_ids:
            issues.append(
                ValidationIssue(
                    code="BUNDLE_SPEAKER_DANGLING_ENTITY",
                    message=f"speaker_id={sid} not in entities",
                    path=f"graph_edges.text_to_speaker[{i}].speaker_id",
                )
            )
        for j, cand in enumerate(sp.get("speaker_candidates") or []):
            tgt = str(cand.get("target", ""))
            if tgt not in entity_ids and tgt not in {"OFFPANEL", "NARRATION"}:
                issues.append(
                    ValidationIssue(
                        code="BUNDLE_SPEAKER_DANGLING_ENTITY",
                        message=f"Candidate target={tgt} not in entities",
                        path=f"graph_edges.text_to_speaker[{i}].speaker_candidates[{j}]",
                    )
                )

    return issues
