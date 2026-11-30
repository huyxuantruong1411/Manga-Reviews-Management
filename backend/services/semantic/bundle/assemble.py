"""Stage `bun.assemble`: build, validate & persist `sf-page-bundle/1` into `sf_page_bundles` (`06 §2.6, §3`, SF-206)."""

from __future__ import annotations

import copy
import time
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from typing import Any

from pymongo.errors import DuplicateKeyError

from backend.services.semantic.bundle.validator import (
    PANEL_MAX_SANE_DEFAULT,
    compute_present_and_missing_components,
    validate_page_bundle,
)
from backend.services.semantic.qa.contract import build_quality_block
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.idempotency import compute_idempotency_key


def _rect_polygon(bbox: list[float]) -> list[list[float]]:
    x1, y1, x2, y2 = [round(float(v), 6) for v in bbox]
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


async def _collect_upstream_idems(db: Any, page_uid: str) -> dict[str, str]:
    out: dict[str, str] = {}
    heads_col = get_collection(db, "sf_feature_heads")
    if heads_col is None or not page_uid:
        return out
    for sk in ("cur.t2_layout", "bun.normalize", "bun.layout", "bun.order", "bun.layers", "bun.links", "txt.ocr"):
        h = await heads_col.find_one({"subject_type": "page", "subject_id": page_uid, "stage_key": sk})
        if h and h.get("idempotency_key"):
            out[sk] = str(h["idempotency_key"])
    return out


def assemble_page_bundle_doc(
    *,
    page_uid: str,
    content_sha256: str,
    idempotency_key: str,
    layers_doc: dict[str, Any],
    links_doc: dict[str, Any],
    upstream_idems: dict[str, str] | None = None,
    panel_max_sane: int = PANEL_MAX_SANE_DEFAULT,
) -> tuple[dict[str, Any], list[str]]:
    warnings: list[str] = []
    rdir = str(links_doc.get("reading_direction") or layers_doc.get("reading_direction") or "rtl")
    is_spread = bool(layers_doc.get("is_double_spread", False))
    geom = dict(layers_doc.get("geometry") or {})
    geom.setdefault("orig_w", 1024)
    geom.setdefault("orig_h", 1440)
    geom.setdefault("canonical_target", [1024, 1024])
    geom.setdefault("affine_letterbox", {"scale": 0.7111, "pad_x": 149.3, "pad_y": 0.0, "pad_gray": 255})
    geom.setdefault("histogram_calibration", {"p_low": 16.0, "p_high": 245.0, "applied": False})
    geom.setdefault("median_stroke_width_px", 2.0)

    artistic_by_pid = layers_doc.get("panel_artistic_signals") or {}
    panels_out: list[dict[str, Any]] = []
    raw_panels = sorted(
        [copy.deepcopy(p) for p in (links_doc.get("panels") or [])],
        key=lambda p: int(p.get("order", 0)),
    )
    for idx, p in enumerate(raw_panels):
        pid = str(p.get("panel_id") or f"p{idx}")
        bbox = [round(float(c), 6) for c in p["bbox"]]
        poly = (
            p.get("polygon") if (isinstance(p.get("polygon"), list) and len(p["polygon"]) >= 3) else _rect_polygon(bbox)
        )
        flags = dict(p.get("flags") or {})
        flags.setdefault("bleed", bool(p.get("is_bleed", False)))
        flags.setdefault("borderless", bool(p.get("is_borderless", False)))
        flags.setdefault("frame_broken", bool(p.get("is_frame_broken", False)))
        art_sig = dict(
            artistic_by_pid.get(pid)
            or artistic_by_pid.get("__page__")
            or {
                "dark_ink_ratio": 0.0,
                "screentone_coverage_ratio": 0.0,
                "screentone_mean_density": 0.0,
                "line_complexity_density": 0.0,
                "white_space_ratio": 1.0,
            }
        )
        p_conf = float((p.get("q") or {}).get("raw_conf", p.get("confidence", 0.9)))
        panels_out.append(
            {
                "panel_id": pid,
                "order": idx,
                "bbox": bbox,
                "polygon": poly,
                "flags": flags,
                "artistic_signals": art_sig,
                "q": build_quality_block(raw_conf=p_conf, conf_status="heuristic"),
            }
        )

    balloons_out: list[dict[str, Any]] = []
    for idx, b in enumerate(links_doc.get("balloons") or []):
        bbox = [round(float(c), 6) for c in b["bbox"]]
        poly = (
            b.get("polygon") if (isinstance(b.get("polygon"), list) and len(b["polygon"]) >= 3) else _rect_polygon(bbox)
        )
        balloons_out.append(
            {
                "balloon_id": str(b.get("balloon_id") or f"b{idx}"),
                "panel_id": b.get("panel_id"),
                "bbox": bbox,
                "polygon": poly,
                "tail_tip": b.get("tail_tip"),
                "bubble_class": b.get("bubble_class"),
            }
        )

    comp_modes = dict(links_doc.get("component_modes") or {})
    comp_modes.setdefault("layout", "heuristic")
    comp_modes.setdefault("faces", "unavailable")
    comp_modes.setdefault("bodies", "unavailable")
    comp_modes.setdefault("tails", "unavailable")
    comp_modes["layers"] = "lite" if layers_doc.get("assets") else "unavailable"

    # Invariant 3 (`06 §3` #3): Over-segmentation guard (> 20 panels -> warning + layout="heuristic")
    if len(panels_out) > panel_max_sane:
        warnings.append("OVER_SEGMENTED")
        comp_modes["layout"] = "heuristic"

    bundle: dict[str, Any] = {
        "schema": "sf-page-bundle/1",
        "page_uid": page_uid,
        "content_sha256": content_sha256,
        "bundle_schema": "1.0.0",
        "idempotency_key": idempotency_key,
        "reading_direction": rdir,
        "is_double_spread": is_spread,
        "geometry": geom,
        "assets": dict(layers_doc.get("assets") or {}),
        "panels": panels_out,
        "balloons": balloons_out,
        "text_elements": copy.deepcopy(links_doc.get("text_elements") or []),
        "entities": copy.deepcopy(links_doc.get("entities") or []),
        "graph_edges": copy.deepcopy(
            links_doc.get("graph_edges")
            or {
                "panel_dag": [],
                "text_to_panel": [],
                "text_to_balloon": [],
                "text_to_tail": [],
                "text_to_speaker": [],
            }
        ),
        "missing_components": [],
        "component_modes": comp_modes,
        "upstream": dict(upstream_idems or {}),
    }
    _, missing = compute_present_and_missing_components(bundle)
    bundle["missing_components"] = missing
    return bundle, warnings


@register_stage("bun.assemble")
class BunAssembleStage:
    stage_key = "bun.assemble"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="exact")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        db = ctx_dict.get("db")
        bundles_col = get_collection(db, "sf_page_bundles")

        for u in units:
            t0 = time.perf_counter()
            try:
                layers_doc = u.inputs.get("bun.layers") or {}
                links_doc = u.inputs.get("bun.links") or {}
                sha = str(u.content_sha256 or "0" * 64)
                puid = str(u.page_uid or u.unit_id)
                up_idems = await _collect_upstream_idems(db, puid)

                idem = u.idempotency_key or compute_idempotency_key(
                    subject_digest=sha,
                    stage_key="bun.assemble",
                    stage_version="1.0.0",
                    weights_sha256=[],
                    config_hash="",
                    upstream_keys=up_idems,
                )

                bundle, warnings = assemble_page_bundle_doc(
                    page_uid=puid,
                    content_sha256=sha,
                    idempotency_key=idem,
                    layers_doc=layers_doc,
                    links_doc=links_doc,
                    upstream_idems=up_idems,
                )

                issues = validate_page_bundle(bundle)
                if issues:
                    yield UnitFailure(
                        unit_id=u.unit_id,
                        code=issues[0].code,
                        message=f"{issues[0].path}: {issues[0].message}",
                        retryable=False,
                    )
                    continue

                bundle_id = idem
                if bundles_col is not None:
                    existing = await bundles_col.find_one({"idempotency_key": idem})
                    if existing is None:
                        doc_to_insert = dict(bundle)
                        doc_to_insert["produced_at"] = datetime.now(timezone.utc)
                        try:
                            ins = await bundles_col.insert_one(doc_to_insert)
                            bundle_id = str(getattr(ins, "inserted_id", idem))
                        except DuplicateKeyError:
                            found = await bundles_col.find_one({"idempotency_key": idem})
                            if found is not None and "_id" in found:
                                bundle_id = str(found["_id"])
                    elif "_id" in existing:
                        bundle_id = str(existing["_id"])

                ms = round((time.perf_counter() - t0) * 1000.0, 3)
                q_block: dict[str, Any] = {"raw_conf": 0.92, "conf_status": "heuristic"}
                if warnings:
                    q_block["warnings"] = warnings

                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={
                        "bundle_id": bundle_id,
                        "bundle_idempotency_key": idem,
                        "panel_count": len(bundle["panels"]),
                        "balloon_count": len(bundle["balloons"]),
                        "text_count": len(bundle["text_elements"]),
                        "missing_components": bundle["missing_components"],
                        "component_modes": bundle["component_modes"],
                        "bundle": bundle,
                    },
                    mode="exact",
                    quality=q_block,
                    timings={"total_ms": ms},
                )
            except Exception as exc:
                yield UnitFailure(unit_id=u.unit_id, code="BUN_ASSEMBLE_ERROR", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        bundle = result.payload.get("bundle")
        if not isinstance(bundle, dict):
            return [ValidationIssue(code="MISSING_BUNDLE_DOC", message="payload.bundle missing", path="bundle")]
        return validate_page_bundle(bundle)
