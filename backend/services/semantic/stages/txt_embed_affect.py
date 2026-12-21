"""Stages `txt.embed` (BGE-M3 dense+sparse) and `txt.affect` (CPU rules) (`07B §2`, SF-303)."""

from __future__ import annotations

import math
import re
import time
from collections.abc import AsyncIterator
from typing import Any

import numpy as np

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
from backend.services.semantic.stages.subprocess_stage import MissingRuntimeModelError, SubprocessStageRunner

_POS_WORDS = {
    "love",
    "happy",
    "glad",
    "thanks",
    "thank",
    "great",
    "awesome",
    "nice",
    "yay",
    "wonderful",
    "win",
    "hope",
    "smile",
    "vui",
    "cảm ơn",
    "tuyệt",
    "tuyệt vời",
    "hạnh phúc",
    "thích",
    "yêu",
    "mừng",
}
_NEG_WORDS = {
    "hate",
    "kill",
    "die",
    "stop",
    "no",
    "never",
    "sorry",
    "sad",
    "pain",
    "hurt",
    "fear",
    "scared",
    "angry",
    "bastard",
    "damn",
    "hell",
    "ghét",
    "buồn",
    "đau",
    "chết",
    "sợ",
    "tức",
    "giận",
    "xin lỗi",
}
_COMMAND_VERBS_RE = re.compile(
    r"^(run|stop|look|watch|listen|wait|go|come|drop|stand|dừng|chạy|nghe|đợi|nhìn|im)\b",
    re.IGNORECASE | re.UNICODE,
)


def filter_non_empty_utterances(texts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep only valid non-empty utterances so empty/whitespace strings never emit 0-vectors (`07B §2`)."""
    out: list[dict[str, Any]] = []
    for t in texts:
        if not isinstance(t, dict):
            continue
        if t.get("text_validity") in {"rejected_noise", "low_plausibility"}:
            continue
        raw = str(t.get("normalized") or t.get("ocr_raw") or "").strip()
        if raw:
            out.append(t)
    return out


def compute_utterance_affect(
    text: str,
    *,
    bubble_class: str = "NORMAL",
    face_emotion: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Deterministic rule-based affect & speech-act analyzer (`mode='rules'`, `07B §2`)."""
    clean = text.strip()
    lower = clean.lower()

    q_count = clean.count("?") + clean.count("？")
    ex_count = clean.count("!") + clean.count("！")
    letters = [ch for ch in clean if ch.isalpha()]
    upper_ratio = (sum(1 for ch in letters if ch.isupper()) / len(letters)) if letters else 0.0

    # Speech act classification
    if bubble_class == "THOUGHT":
        speech_act = "monologue"
    elif q_count > 0:
        speech_act = "question"
    elif ex_count >= 2 or (bubble_class == "SHOUT" and ex_count >= 1):
        speech_act = "exclamation"
    elif _COMMAND_VERBS_RE.search(lower) and bubble_class != "NARRATION_BOX":
        speech_act = "command"
    elif ex_count >= 1:
        speech_act = "exclamation"
    else:
        speech_act = "statement"

    # Lexical polarity score
    pos_hits = sum(1 for w in _POS_WORDS if w in lower)
    neg_hits = sum(1 for w in _NEG_WORDS if w in lower)
    valence = 0.0
    if pos_hits or neg_hits:
        valence = max(-1.0, min(1.0, (pos_hits - neg_hits) * 0.35))

    arousal = 0.22
    arousal += min(0.35, ex_count * 0.14)
    arousal += min(0.18, upper_ratio * 0.25)
    if bubble_class == "SHOUT":
        arousal += 0.30
    elif bubble_class == "WHISPER":
        arousal -= 0.12
    elif bubble_class == "THOUGHT":
        arousal -= 0.06
    if "..." in clean or "…" in clean:
        arousal -= 0.05

    # Soft modulation from character facial emotion when present (`uses: ["chr.emotion_manpu"]`)
    if isinstance(face_emotion, dict):
        if "valence" in face_emotion:
            valence = 0.7 * valence + 0.3 * float(face_emotion["valence"])
        if "arousal" in face_emotion:
            arousal = 0.75 * arousal + 0.25 * float(face_emotion["arousal"])

    valence = round(max(-1.0, min(1.0, valence)), 4)
    arousal = round(max(0.0, min(1.0, arousal)), 4)

    return {
        "valence": valence,
        "arousal": arousal,
        "speech_act": speech_act,
        "q": build_quality_block(raw_conf=0.75, conf_status="heuristic"),
    }


@register_stage("txt.affect")
class TxtAffectStage:
    stage_key = "txt.affect"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="rules")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        for u in units:
            t0 = time.perf_counter()
            ocr = u.inputs.get("txt.ocr") or {}
            btype = u.inputs.get("txt.bubble_type") or {}
            emo_map_raw = (u.inputs.get("chr.emotion_manpu") or {}).get("characters") or []
            bundle_doc = (u.inputs.get("bun.assemble") or {}).get("bundle") or {}
            graph_edges = bundle_doc.get("graph_edges") or {}
            text_to_speaker = {
                str(lk.get("text_id")): lk.get("speaker_id")
                for lk in (graph_edges.get("text_to_speaker") or [])
                if lk.get("text_id") and not lk.get("ambiguous")
            }
            emo_by_entity = {
                str(c.get("entity_id")): c.get("emotion")
                for c in emo_map_raw
                if c.get("entity_id") and c.get("emotion")
            }
            balloon_by_id = {str(b.get("balloon_id")): b for b in (btype.get("balloons") or []) if b.get("balloon_id")}

            utterances_out: list[dict[str, Any]] = []
            for item in filter_non_empty_utterances(ocr.get("texts") or []):
                tid = str(item.get("text_id") or "")
                bid = item.get("balloon_id")
                b_info = balloon_by_id.get(str(bid), {}) if bid else {}
                b_cls = str(b_info.get("bubble_class") or "NORMAL")
                sp_id = text_to_speaker.get(tid)
                face_emo = emo_by_entity.get(str(sp_id)) if sp_id else None
                aff = compute_utterance_affect(
                    str(item.get("normalized") or item.get("ocr_raw") or ""),
                    bubble_class=b_cls,
                    face_emotion=face_emo,
                )
                utterances_out.append(
                    {
                        "text_id": tid,
                        "balloon_id": bid,
                        "bubble_class": b_cls,
                        **aff,
                    }
                )

            yield UnitResult(
                unit_id=u.unit_id,
                payload={"utterances": utterances_out, "rule_version": "rules-v1"},
                mode="rules",
                quality=build_quality_block(raw_conf=1.0, conf_status="heuristic"),
                timings={"total_ms": round((time.perf_counter() - t0) * 1000.0, 3)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        valid_acts = {"statement", "question", "exclamation", "command", "monologue"}
        for idx, it in enumerate(result.payload.get("utterances") or []):
            val = float(it.get("valence", 0.0))
            aro = float(it.get("arousal", 0.0))
            if not (-1.0 <= val <= 1.0):
                issues.append(
                    ValidationIssue(code="VALENCE_BOUNDS", message="valence out of [-1,1]", path=f"utterances[{idx}]")
                )
            if not (0.0 <= aro <= 1.0):
                issues.append(
                    ValidationIssue(code="AROUSAL_BOUNDS", message="arousal out of [0,1]", path=f"utterances[{idx}]")
                )
            if it.get("speech_act") not in valid_acts:
                issues.append(
                    ValidationIssue(code="INVALID_SPEECH_ACT", message="bad speech_act", path=f"utterances[{idx}]")
                )
        return issues


@register_stage("txt.embed")
class TxtEmbedStage:
    stage_key = "txt.embed"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="txt.embed",
            stage_version="1.0.0",
            mode="model",
            model_keys=["bge_m3"],
        )

    def readiness_sync(self, sem_settings: SemanticSettings | None = None) -> Readiness:
        return self._runner.readiness_sync(sem_settings or get_semantic_settings())

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        return self.readiness_sync(ctx_dict.get("sem_settings"))

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        ctx_dict.setdefault("sem_settings", get_semantic_settings())
        try:
            async for item in self._runner.run(units, ctx_dict):
                if isinstance(item, UnitResult):
                    u_match = next((u for u in units if u.unit_id == item.unit_id), None)
                    if u_match is not None and not item.payload.get("page_text"):
                        ocr_texts = (u_match.inputs.get("txt.ocr") or {}).get("texts") or []
                        lines = [
                            str(t.get("normalized") or t.get("ocr_raw") or "").strip()
                            for t in filter_non_empty_utterances(ocr_texts)
                        ]
                        page_text = "\n".join(ln for ln in lines if ln)
                        if page_text:
                            item.payload = {**item.payload, "page_text": page_text}
                yield item
        except MissingRuntimeModelError as exc:
            for u in units:
                yield UnitFailure(unit_id=u.unit_id, code="MODEL_NOT_INSTALLED", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        for idx, it in enumerate(result.payload.get("utterances") or []):
            sp = it.get("sparse_top64") or {}
            if len(sp) > 64:
                issues.append(
                    ValidationIssue(
                        code="SPARSE_TOO_LARGE",
                        message=f"sparse_top64 len={len(sp)} > 64",
                        path=f"utterances[{idx}].sparse_top64",
                    )
                )
        for v in result.vectors:
            arr = np.asarray(v.data, dtype=np.float32)
            if v.dim <= 0 or not np.all(np.isfinite(arr)):
                issues.append(
                    ValidationIssue(code="VECTOR_INVALID", message="non-finite or empty vector", path="vectors")
                )
            elif v.normalized and abs(math.sqrt(float(np.sum(arr * arr))) - 1.0) > 1e-2:
                issues.append(
                    ValidationIssue(code="VECTOR_NOT_NORMALIZED", message="dense vector not L2 norm", path="vectors")
                )
        return issues
