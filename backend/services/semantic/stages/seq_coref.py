"""`seq.coref` sequence stage runner (`07C`, `SF-504`): W=2 sliding-window coreference & zero-anaphora."""

from __future__ import annotations

from collections import Counter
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

_UNRESOLVED_TOKENS = frozenset({"", "UNKNOWN", "PAGE", "PRO_DROP", "NONE", "HE", "SHE", "THEY"})


@register_stage("seq.coref")
class SeqCorefStage:
    """Resolves zero-anaphora & omitted speaker subjects over a `W=2` sliding window (`SF-504`)."""

    stage_key = "seq.coref"
    version = "1.0.0"

    async def readiness(self, ctx: Any) -> Readiness:
        _ = ctx
        return Readiness(status="ready", mode="vlm_assisted")

    async def run(self, units: list[ExecutionUnit], ctx: dict[str, Any]) -> AsyncIterator[UnitResult | UnitFailure]:
        cfg = dict((ctx or {}).get("config") or {})
        window = max(1, int(cfg.get("window", 2)))

        for unit in units:
            fallback_uid = str(unit.page_uid or unit.unit_id)
            vlm_map = normalize_stage_page_map(
                unit.inputs.get("vlm.page"),
                fallback_uid,
                ("summary", "claims", "speaker_links", "_publish_state"),
            )
            reid_payload = dict(unit.inputs.get("seq.reid") or {})
            gaze_map = normalize_stage_page_map(
                unit.inputs.get("chr.gaze"),
                fallback_uid,
                ("entities", "characters", "targets"),
            )
            e2c: dict[str, str] = dict(reid_payload.get("entity_to_cluster") or {})
            seq_pages = list((unit.context or {}).get("sequence_pages") or [])
            ordered_uids = [str(p["page_uid"]) for p in seq_pages] if seq_pages else sorted(vlm_map.keys())

            # Collect active salient cluster mentions per page in reading order
            page_salient: dict[str, list[str]] = {}
            for uid in ordered_uids:
                raw_v = vlm_map.get(uid)
                vdoc = raw_v if isinstance(raw_v, dict) else {}
                raw_g = gaze_map.get(uid)
                gdoc = raw_g if isinstance(raw_g, dict) else {}
                mentions: list[str] = []
                for link in vdoc.get("speaker_links") or []:
                    if not isinstance(link, dict):
                        continue
                    sp = str(link.get("speaker_entity_id") or link.get("speaker_mark") or "")
                    if sp.upper() not in _UNRESOLVED_TOKENS:
                        mentions.append(e2c.get(sp, sp))
                for cl in vdoc.get("claims") or []:
                    if not isinstance(cl, dict):
                        continue
                    sb = str(cl.get("subject_id") or cl.get("subject_mark") or "")
                    if sb.upper() not in _UNRESOLVED_TOKENS:
                        mentions.append(e2c.get(sb, sb))
                for g_ent in gdoc.get("entities") or []:
                    if isinstance(g_ent, dict) and g_ent.get("target_entity_id"):
                        tgt = str(g_ent["target_entity_id"])
                        mentions.append(e2c.get(tgt, tgt))
                page_salient[uid] = mentions

            resolutions: list[dict[str, Any]] = []
            for idx, uid in enumerate(ordered_uids):
                raw_v = vlm_map.get(uid)
                vdoc = raw_v if isinstance(raw_v, dict) else {}
                if vdoc.get("_publish_state") == "held":
                    continue

                # Build W-page antecedent score table favoring most recent & frequent clusters
                win_scores: Counter[str] = Counter()
                start_i = max(0, idx - window)
                for p_pos in range(start_i, idx + 1):
                    dist_w = (p_pos - start_i) + 1
                    for cid in page_salient.get(ordered_uids[p_pos], []):
                        win_scores[cid] += dist_w

                if not win_scores:
                    continue
                best_cluster = win_scores.most_common(1)[0][0]

                for cl in vdoc.get("claims") or []:
                    if not isinstance(cl, dict):
                        continue
                    sb = str(cl.get("subject_id") or cl.get("subject_mark") or "")
                    if sb.strip().upper() in _UNRESOLVED_TOKENS:
                        resolutions.append(
                            {
                                "kind": "claim_subject",
                                "ref_id": str(cl.get("claim_id") or ""),
                                "page_uid": uid,
                                "original": sb,
                                "resolved_cluster_id": best_cluster,
                                "confidence": 0.78,
                            }
                        )

                for link in vdoc.get("speaker_links") or []:
                    if not isinstance(link, dict):
                        continue
                    sp = str(link.get("speaker_entity_id") or link.get("speaker_mark") or "")
                    if sp.strip().upper() in _UNRESOLVED_TOKENS:
                        resolutions.append(
                            {
                                "kind": "speaker_link",
                                "ref_id": str(link.get("bubble_id") or link.get("bubble_mark") or ""),
                                "page_uid": uid,
                                "original": sp,
                                "resolved_cluster_id": best_cluster,
                                "confidence": 0.76,
                            }
                        )

            yield UnitResult(
                unit_id=unit.unit_id,
                mode="vlm_assisted",
                payload={
                    "window": window,
                    "resolutions": resolutions,
                    "resolved_count": len(resolutions),
                },
                quality=build_quality_block(raw_conf=0.78, conf_status="uncalibrated", qa_gate_tier="T0_UNCALIBRATED"),
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if not isinstance(result.payload.get("resolutions"), list):
            return [
                ValidationIssue(code="COREF_INVALID", message="resolutions must be list", path="payload.resolutions")
            ]
        return []
