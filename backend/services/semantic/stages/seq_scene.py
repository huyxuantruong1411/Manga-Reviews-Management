"""`seq.scene` sequence stage runner (`07C`, `SF-502`): DP narrative scene segmentation (`L_min = 2`)."""

from __future__ import annotations

import math
from collections import defaultdict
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


def _coerce_float(val: Any, default: float = 0.0) -> float:
    return float(val) if isinstance(val, (int, float)) and not isinstance(val, bool) else default


def _iter_tag_scores(t_doc: Any) -> list[tuple[str, float]]:
    """Extract normalized `(tag_name, score)` pairs from either synthetic `top_tags`/`tags` or `ctx.tags` `panels`."""
    if not isinstance(t_doc, dict):
        return []
    out: list[tuple[str, float]] = []
    for item in t_doc.get("top_tags") or t_doc.get("tags") or []:
        if isinstance(item, dict) and item.get("tag"):
            name = str(item["tag"]).strip().lower()
            if name:
                raw_score = item.get("score")
                if raw_score is None:
                    raw_score = item.get("p")
                out.append((name, _coerce_float(raw_score, 1.0)))
        elif isinstance(item, str) and item.strip():
            out.append((item.strip().lower(), 1.0))
    for pan in t_doc.get("panels") or []:
        if not isinstance(pan, dict):
            continue
        for item in pan.get("general") or []:
            if isinstance(item, dict) and item.get("tag"):
                name = str(item["tag"]).strip().lower()
                if name:
                    raw_score = item.get("p")
                    if raw_score is None:
                        raw_score = item.get("score")
                    out.append((name, _coerce_float(raw_score, 1.0)))
    return out


def _extract_page_vector(
    page_uid: str,
    tags_map: dict[str, Any],
    reid_payload: dict[str, Any],
) -> dict[str, float]:
    vec: dict[str, float] = {}
    for tname, score in _iter_tag_scores(tags_map.get(page_uid)):
        key = f"tag:{tname}"
        vec[key] = max(vec.get(key, 0.0), 0.65 * score)

    for cl in reid_payload.get("clusters") or []:
        if isinstance(cl, dict) and page_uid in (cl.get("page_uids") or []):
            cid = str(cl.get("cluster_id") or "")
            if cid:
                vec[f"char:{cid}"] = 0.85

    norm = math.sqrt(sum(v * v for v in vec.values()))
    if norm > 1e-12:
        for k in list(vec.keys()):
            vec[k] /= norm
    return vec


def segment_pages_dp(
    page_vecs: list[dict[str, float]],
    *,
    min_scene_len: int = 2,
    split_penalty: float = 0.45,
) -> list[tuple[int, int]]:
    """Optimal contiguous scene partitioning via DP minimizing spherical variance + split penalty."""
    n = len(page_vecs)
    if n == 0:
        return []
    lmin = max(1, int(min_scene_len))
    if n < 2 * lmin:
        return [(0, n - 1)]

    def _seg_cost(a: int, b: int) -> float:
        summed: dict[str, float] = defaultdict(float)
        for i in range(a, b + 1):
            for k, val in page_vecs[i].items():
                summed[k] += val
        norm = math.sqrt(sum(v * v for v in summed.values()))
        length = float(b - a + 1)
        return max(0.0, length - norm)

    inf = float("inf")
    dp = [inf] * (n + 1)
    back = [-1] * (n + 1)
    dp[0] = 0.0

    for i in range(lmin, n + 1):
        for j in range(0, i - lmin + 1):
            if dp[j] == inf:
                continue
            penalty = split_penalty if j > 0 else 0.0
            cand = dp[j] + _seg_cost(j, i - 1) + penalty
            if cand < dp[i]:
                dp[i] = cand
                back[i] = j

    bounds: list[tuple[int, int]] = []
    cur = n
    while cur > 0:
        prev = back[cur]
        if prev < 0:
            bounds.append((0, cur - 1))
            break
        bounds.append((prev, cur - 1))
        cur = prev
    bounds.reverse()
    return bounds


@register_stage("seq.scene")
class SeqSceneStage:
    """Segments chapter pages into narrative scenes with dynamic programming (`SF-502`)."""

    stage_key = "seq.scene"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="dp_heuristic")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        cfg = dict((ctx or {}).get("config") or {})
        min_len = int(cfg.get("min_scene_len", 2))
        split_penalty = float(cfg.get("split_penalty", 0.45))

        for unit in units:
            fallback_uid = str(unit.page_uid or unit.unit_id)
            tags_map = normalize_stage_page_map(
                unit.inputs.get("ctx.tags"),
                fallback_uid,
                ("top_tags", "tags", "panels", "tag_vocab_version", "thresholds"),
            )
            reid_payload = dict(unit.inputs.get("seq.reid") or {})
            ocr_map = normalize_stage_page_map(
                unit.inputs.get("txt.ocr"),
                fallback_uid,
                ("lines", "texts", "balloons", "full_raw_text"),
            )
            seq_pages = list((unit.context or {}).get("sequence_pages") or [])
            if seq_pages:
                ordered_uids = [str(p["page_uid"]) for p in seq_pages]
            elif tags_map:
                ordered_uids = sorted(tags_map.keys())
            else:
                ordered_uids = [fallback_uid]

            vecs = [_extract_page_vector(uid, tags_map, reid_payload) for uid in ordered_uids]
            bounds = segment_pages_dp(vecs, min_scene_len=min_len, split_penalty=split_penalty)

            scenes: list[dict[str, Any]] = []
            for s_idx, (a, b) in enumerate(bounds, start=1):
                sub_uids = ordered_uids[a : b + 1]
                tag_counts: dict[str, int] = defaultdict(int)
                char_ids: set[str] = set()
                for uid in sub_uids:
                    for tname, _ in _iter_tag_scores(tags_map.get(uid)):
                        tag_counts[tname] += 1
                    for cl in reid_payload.get("clusters") or []:
                        if isinstance(cl, dict) and uid in (cl.get("page_uids") or []):
                            char_ids.add(str(cl["cluster_id"]))
                top_tags = [t for t, _ in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:8]]
                line_cnt = 0
                for u in sub_uids:
                    odoc = ocr_map.get(u)
                    if isinstance(odoc, dict):
                        line_cnt += len(odoc.get("lines") or odoc.get("texts") or [])
                scenes.append(
                    {
                        "scene_id": f"{unit.chapter_id or unit.unit_id}:sc-{s_idx}",
                        "scene_index": s_idx,
                        "page_uids": sub_uids,
                        "start_page_uid": sub_uids[0],
                        "end_page_uid": sub_uids[-1],
                        "top_tags": top_tags,
                        "character_clusters": sorted(char_ids),
                        "dialogue_line_count": line_cnt,
                    }
                )

            yield UnitResult(
                unit_id=unit.unit_id,
                mode="dp_heuristic",
                payload={
                    "scenes": scenes,
                    "scene_count": len(scenes),
                    "sequence_pages": ordered_uids,
                    "min_scene_len": min_len,
                    "split_penalty": split_penalty,
                },
                quality=build_quality_block(raw_conf=0.80, conf_status="heuristic", qa_gate_tier="T0_UNCALIBRATED"),
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        scenes = result.payload.get("scenes") or []
        seq = result.payload.get("sequence_pages") or []
        if len(seq) >= 2:
            for sc in scenes:
                if len(sc.get("page_uids") or []) < 2:
                    return [
                        ValidationIssue(
                            code="SCENE_LMIN_VIOLATION",
                            message="Scene segment length must satisfy L_min >= 2 when sequence >= 2 pages",
                            path="payload.scenes",
                        )
                    ]
        return []
