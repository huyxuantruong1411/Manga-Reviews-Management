"""Character stages: `chr.pose` (DWPose ONNX), `chr.gaze` (honest unavailable), `chr.emotion_manpu` (SF-305)."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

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

# Permanent EmoNet exclusion enforced here and in model_registry / capabilities:
EXCLUDED_EMOTION_MODELS = frozenset({"emonet"})

TAG_TO_EMOTION_MAP: dict[str, tuple[str, float]] = {
    "smile": ("happy", 0.75),
    "happy": ("happy", 0.90),
    "laughing": ("happy", 0.95),
    "grin": ("happy", 0.80),
    "crying": ("sad", 0.90),
    "tears": ("sad", 0.80),
    "sad": ("sad", 0.90),
    "angry": ("angry", 0.95),
    "frown": ("angry", 0.70),
    "glaring": ("angry", 0.75),
    "surprised": ("surprised", 0.90),
    "open_mouth": ("surprised", 0.55),
    "scared": ("scared", 0.90),
    "nervous": ("scared", 0.70),
    "disgusted": ("disgusted", 0.90),
    "blush": ("embarrassed", 0.80),
    "embarrassed": ("embarrassed", 0.90),
    "expressionless": ("neutral", 0.85),
}

TAG_TO_MANPU_MAP: dict[str, str] = {
    "anger_vein": "popping_vein",
    "vein": "popping_vein",
    "sweatdrop": "sweat_drop",
    "sweat": "sweat_drop",
    "teardrop": "sweat_drop",
    "heart": "heart",
    "flower": "flower_bg",
    "sparkles": "sparkles",
    "blush_stickers": "blush_lines",
    "shock": "shock_lines",
    "gloom_(expression)": "gloom_lines",
    "exclamation_mark": "exclamation",
    "question_mark": "question",
    "musical_note": "music_note",
    "steam": "steam",
}

EMOTION_TO_VA: dict[str, tuple[float, float]] = {
    "neutral": (0.0, 0.15),
    "happy": (0.80, 0.65),
    "sad": (-0.75, 0.30),
    "angry": (-0.75, 0.85),
    "surprised": (0.20, 0.85),
    "scared": (-0.80, 0.90),
    "disgusted": (-0.70, 0.60),
    "embarrassed": (-0.15, 0.65),
}


def _filter_pose_entities(entities: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for e in entities:
        if not isinstance(e, dict):
            continue
        kind = str(e.get("kind") or "").strip().lower()
        if kind == "face" and not e.get("body_bbox"):
            continue
        out.append(e)
    return out


def _filter_emotion_entities(entities: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for e in entities:
        if not isinstance(e, dict):
            continue
        kind = str(e.get("kind") or "").strip().lower()
        if kind == "body" and not e.get("face_bbox"):
            continue
        out.append(e)
    return out


def estimate_chibi_probability(
    *,
    body_bbox: list[float] | None,
    face_bbox: list[float] | None,
) -> float:
    """Estimate chibi proportion score in [0, 1] from head/body height ratio (`07B §3`)."""
    if not body_bbox or not face_bbox:
        return 0.0
    bh = max(1e-5, body_bbox[3] - body_bbox[1])
    fh = max(0.0, face_bbox[3] - face_bbox[1])
    return round(max(0.0, min(1.0, ((fh / bh) - 0.20) / 0.22)), 4)


@register_stage("chr.pose")
class ChrPoseStage:
    stage_key = "chr.pose"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="chr.pose",
            stage_version="1.0.0",
            mode="model",
            model_keys=["dwpose_onnx"],
        )

    def readiness_sync(self, sem_settings: SemanticSettings | None = None) -> Readiness:
        return self._runner.readiness_sync(sem_settings or get_semantic_settings())

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        return self.readiness_sync(ctx_dict.get("sem_settings"))

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        ctx_dict.setdefault("sem_settings", get_semantic_settings())
        cfg = dict(ctx_dict.get("config") or {})
        if "tau_hand" not in cfg:
            from backend.services.semantic.qa.policy import load_effective_qa_policy

            cfg["tau_hand"] = load_effective_qa_policy()[0].consistency.tau_hand
        ctx_dict["config"] = cfg

        non_empty_units: list[ExecutionUnit] = []
        for u in units:
            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            entities = _filter_pose_entities(bundle.get("entities") or [])
            if not entities:
                q_empty = build_quality_block(raw_conf=1.0, conf_status="uncalibrated")
                q_empty["warnings"] = ["NO_BODY_ENTITIES_IN_BUNDLE"]
                yield UnitResult(
                    unit_id=u.unit_id,
                    payload={"characters": []},
                    mode="model",
                    quality=q_empty,
                    timings={"total_ms": 0.1},
                )
            else:
                non_empty_units.append(u)

        if not non_empty_units:
            return
        try:
            async for item in self._runner.run(non_empty_units, ctx_dict):
                yield item
        except MissingRuntimeModelError as exc:
            for u in non_empty_units:
                yield UnitFailure(unit_id=u.unit_id, code="MODEL_NOT_INSTALLED", message=str(exc), retryable=False)

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        chars = result.payload.get("characters")
        if not isinstance(chars, list):
            issues.append(
                ValidationIssue(code="MISSING_CHARACTERS", message="characters list required", path="characters")
            )
            return issues
        for idx, ch in enumerate(chars):
            kpts = ch.get("keypoints") or []
            if len(kpts) not in (17, 133):
                issues.append(
                    ValidationIssue(
                        code="INVALID_KEYPOINT_COUNT",
                        message=f"Expected 17 or 133 keypoints, got {len(kpts)}",
                        path=f"characters[{idx}].keypoints",
                    )
                )
            c_hand = float(ch.get("c_hand_mean", -1.0))
            if not (0.0 <= c_hand <= 1.0):
                issues.append(
                    ValidationIssue(code="CHAND_BOUNDS", message="c_hand_mean outside [0,1]", path=f"characters[{idx}]")
                )
        return issues


@register_stage("chr.gaze")
class ChrGazeStage:
    """Honest Gaze-LLE placeholder: reports `NOT_IMPLEMENTED:gazelle_handler` until handler exists (`AF-08`)."""

    stage_key = "chr.gaze"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._runner = runner or SubprocessStageRunner(
            stage_key="chr.gaze",
            stage_version="1.0.0",
            mode="model",
            model_keys=["gazelle"],
        )

    def readiness_sync(self, sem_settings: SemanticSettings | None = None) -> Readiness:
        _ = sem_settings
        return Readiness(
            status="unavailable",
            mode=None,
            reasons=["NOT_IMPLEMENTED:gazelle_handler"],
            missing_models=[],
        )

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        return self.readiness_sync(ctx_dict.get("sem_settings"))

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        _ = ctx
        for u in units:
            yield UnitFailure(
                unit_id=u.unit_id,
                code="NOT_IMPLEMENTED",
                message="NOT_IMPLEMENTED:gazelle_handler",
                retryable=False,
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        if not isinstance(result.payload.get("gaze"), list):
            return [ValidationIssue(code="MISSING_GAZE", message="gaze list required", path="gaze")]
        return []


def _map_tags_to_emotion_manpu(tag_entries: list[dict[str, Any]]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    scores: dict[str, float] = {cls_name: 0.05 for cls_name in EMOTION_TO_VA}
    manpu: list[dict[str, Any]] = []
    seen_manpu: set[str] = set()

    for entry in tag_entries:
        tname = str(entry.get("tag", "")).lower().replace(" ", "_")
        prob = max(0.0, min(1.0, float(entry.get("p", 0.0))))
        if tname in TAG_TO_EMOTION_MAP:
            cls_name, weight = TAG_TO_EMOTION_MAP[tname]
            scores[cls_name] = max(scores[cls_name], prob * weight)
        if tname in TAG_TO_MANPU_MAP and prob >= 0.35:
            sym = TAG_TO_MANPU_MAP[tname]
            if sym not in seen_manpu:
                seen_manpu.add(sym)
                manpu.append({"symbol": sym, "p": round(prob, 4), "source": "tag"})

    total = max(1e-9, sum(scores.values()))
    probs = {c: round(v / total, 6) for c, v in scores.items()}
    top_cls = max(probs, key=lambda k: probs[k])
    val = sum(probs[c] * EMOTION_TO_VA[c][0] for c in EMOTION_TO_VA)
    aro = sum(probs[c] * EMOTION_TO_VA[c][1] for c in EMOTION_TO_VA)
    emotion = {
        "top_class": top_cls,
        "probs": probs,
        "valence": round(max(-1.0, min(1.0, val)), 4),
        "arousal": round(max(0.0, min(1.0, aro)), 4),
    }
    return emotion, manpu


@register_stage("chr.emotion_manpu")
class ChrEmotionManpuStage:
    """Character 8-class emotion + VA + manpu (`zero_shot` via SigLIP2 or `tag_mapped` via WD tags, EmoNet excluded)."""

    stage_key = "chr.emotion_manpu"

    def __init__(self, *, runner: SubprocessStageRunner | None = None) -> None:
        self._siglip_runner = runner or SubprocessStageRunner(
            stage_key="chr.emotion_manpu",
            stage_version="1.1.0",
            mode="zero_shot",
            model_key_candidates=[["siglip2_so400m_naflex"], ["siglip2_base_naflex"]],
        )

    async def readiness(self, ctx: Any) -> Readiness:
        ctx_dict = ctx if isinstance(ctx, dict) else {}
        sem = ctx_dict.get("sem_settings") or get_semantic_settings()
        rd_sig = self._siglip_runner.readiness_sync(sem)
        if rd_sig.status == "ready":
            return Readiness(status="ready", mode="zero_shot")
        return Readiness(status="degraded", mode="tag_mapped", reasons=["SIGLIP2_NOT_INSTALLED_USING_WD_TAGS"])

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        ctx_dict = dict(ctx) if isinstance(ctx, dict) else {}
        sem = ctx_dict.setdefault("sem_settings", get_semantic_settings())
        if self._siglip_runner.readiness_sync(sem).status == "ready":
            async for item in self._siglip_runner.run(units, ctx_dict):
                yield item
            return

        # Honest `tag_mapped` mode using `ctx.tags` without fabricating specialized facial landmarks
        for u in units:
            t0 = time.perf_counter()
            bundle = (u.inputs.get("bun.assemble") or {}).get("bundle") or u.inputs.get("bun.assemble") or {}
            entities = _filter_emotion_entities(bundle.get("entities") or [])
            tags_doc = u.inputs.get("ctx.tags") or {}
            char_tags_by_id = {
                str(c.get("entity_id")): list(c.get("tags") or [])
                for c in (tags_doc.get("characters") or [])
                if c.get("entity_id")
            }
            panel_tags_by_id = {
                str(p.get("panel_id")): list(p.get("general") or [])
                for p in (tags_doc.get("panels") or [])
                if p.get("panel_id")
            }

            chars_out: list[dict[str, Any]] = []
            for idx, ent in enumerate(entities):
                eid = str(ent.get("entity_id") or f"e{idx}")
                pid = str(ent.get("panel_id") or "")
                tlist = char_tags_by_id.get(eid) or panel_tags_by_id.get(pid) or []
                emo, manpu = _map_tags_to_emotion_manpu(tlist)
                top_p = float(emo["probs"][emo["top_class"]])
                chars_out.append(
                    {
                        "entity_id": eid,
                        "panel_id": ent.get("panel_id"),
                        "experimental": True,
                        "emotion": emo,
                        "manpu": manpu,
                        "q": build_quality_block(raw_conf=top_p, conf_status="uncalibrated"),
                    }
                )

            q_tag = build_quality_block(raw_conf=0.7 if chars_out else 1.0, conf_status="uncalibrated")
            q_tag["warnings"] = ["TAG_MAPPED_NOT_SPECIALIZED_EMOTION_MODEL"]
            yield UnitResult(
                unit_id=u.unit_id,
                payload={
                    "characters": chars_out,
                    "experimental": True,
                    "disclaimer": "tag_mapped_not_specialized_emotion_model",
                },
                mode="tag_mapped",
                quality=q_tag,
                timings={"total_ms": round((time.perf_counter() - t0) * 1000.0, 3)},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        chars = result.payload.get("characters")
        if not isinstance(chars, list):
            issues.append(
                ValidationIssue(code="MISSING_CHARACTERS", message="characters list required", path="characters")
            )
            return issues
        for idx, ch in enumerate(chars):
            emo = ch.get("emotion") or {}
            val = float(emo.get("valence", 0.0))
            aro = float(emo.get("arousal", 0.0))
            if not (-1.0 <= val <= 1.0) or not (0.0 <= aro <= 1.0):
                issues.append(
                    ValidationIssue(
                        code="VA_OUT_OF_RANGE", message="valence/arousal invalid", path=f"characters[{idx}]"
                    )
                )
        return issues
