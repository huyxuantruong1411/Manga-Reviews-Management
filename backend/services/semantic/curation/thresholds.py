"""Curation thresholds configuration, validation, local overrides & pure `what_if` evaluation (SF-102)."""

from __future__ import annotations

import copy
import hashlib
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

from backend.core.redis import delete_cache_pattern
from backend.services.semantic.config import SCHEMAS_DIR, get_semantic_settings
from backend.services.semantic.store.artifact_store import get_collection
from backend.services.semantic.store.idempotency import canonical_json


class AspectThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    strip_max: float = Field(default=0.25, gt=0.0, lt=1.0)
    banner_min: float = Field(default=2.6, gt=1.0, le=20.0)
    page_range: list[float] = Field(default=[0.45, 0.95], min_length=2, max_length=2)
    spread_range: list[float] = Field(default=[1.05, 2.2], min_length=2, max_length=2)

    @model_validator(mode="after")
    def _check_ranges(self) -> "AspectThresholds":
        if self.page_range[0] >= self.page_range[1]:
            raise ValueError("aspect.page_range[0] must be < page_range[1]")
        if self.spread_range[0] >= self.spread_range[1]:
            raise ValueError("aspect.spread_range[0] must be < spread_range[1]")
        if self.spread_range[1] > self.banner_min:
            raise ValueError("aspect.spread_range[1] must be <= aspect.banner_min")
        return self


class ImageThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hard_min_short_side: int = Field(default=400, ge=64, le=4000)
    soft_min_short_side: int = Field(default=600, ge=64, le=4000)
    max_pixels: int = Field(default=120_000_000, ge=1_000_000, le=500_000_000)
    aspect: AspectThresholds = Field(default_factory=AspectThresholds)

    @model_validator(mode="after")
    def _check_sides(self) -> "ImageThresholds":
        if self.hard_min_short_side > self.soft_min_short_side:
            raise ValueError("hard_min_short_side must be <= soft_min_short_side")
        return self


class BlankThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lum_std_max: float = Field(default=8.0, ge=0.0, le=128.0)
    tail_ratio_min: float = Field(default=0.985, ge=0.5, le=1.0)
    white_level: int = Field(default=245, ge=180, le=255)
    black_level: int = Field(default=10, ge=0, le=80)


class LowInfoThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ink_ratio_max: float = Field(default=0.003, ge=0.0, le=0.5)
    canny_density_max: float = Field(default=0.002, ge=0.0, le=0.5)
    strict: bool = False


class BlurThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lap_var_1024_max: float = Field(default=15.0, ge=0.0, le=5000.0)
    canny_density_max: float = Field(default=0.004, ge=0.0, le=0.5)


class ColorfulnessThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    color_page_min: float = Field(default=25.0, ge=0.0, le=200.0)


class DedupThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phash_hamming_near: int = Field(default=8, ge=0, le=32)
    pdq_hamming_near: int = Field(default=31, ge=0, le=128)
    pdq_quality_min: int = Field(default=50, ge=0, le=100)
    credit_min_chapters: int = Field(default=3, ge=2, le=50)
    credit_edge_ratio_min: float = Field(default=0.70, ge=0.1, le=1.0)
    edge_window: int = Field(default=2, ge=1, le=10)


class StructureThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    panel_max_sane: int = Field(default=20, ge=1, le=100)
    narrative_panel_range: list[int] = Field(default=[3, 9], min_length=2, max_length=2)
    narrative_bubble_in_panel_min: float = Field(default=0.50, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _check_panel_range(self) -> "StructureThresholds":
        if self.narrative_panel_range[0] > self.narrative_panel_range[1]:
            raise ValueError("narrative_panel_range[0] must be <= narrative_panel_range[1]")
        return self


class ZeroshotThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: Literal["auto", "off"] = "auto"
    margin_junk: float = Field(default=-0.15, ge=-1.0, le=1.0)
    margin_keep: float = Field(default=0.25, ge=-1.0, le=1.0)
    margin_ambiguous: float = Field(default=0.30, ge=-1.0, le=1.0)


class OcrGatingThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    edge_window: int = Field(default=2, ge=0, le=10)
    run_when_ambiguous: bool = True


class EdgePriorWeights(BaseModel):
    model_config = ConfigDict(extra="forbid")

    e0: float = Field(default=0.9, ge=0.0, le=5.0)
    e1: float = Field(default=0.5, ge=0.0, le=5.0)
    e2: float = Field(default=0.25, ge=0.0, le=5.0)


class FusionWeights(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dup_credit: float = Field(default=3.0, ge=0.0, le=10.0)
    zs_junk: float = Field(default=1.6, ge=0.0, le=10.0)
    zs_keep: float = Field(default=1.2, ge=0.0, le=10.0)
    lex_credit: float = Field(default=2.4, ge=0.0, le=10.0)
    lex_recruit: float = Field(default=2.4, ge=0.0, le=10.0)
    lex_donate: float = Field(default=2.0, ge=0.0, le=10.0)
    lex_note: float = Field(default=1.2, ge=0.0, le=10.0)
    struct_no_panel: float = Field(default=1.0, ge=0.0, le=10.0)
    struct_narrative: float = Field(default=1.0, ge=0.0, le=10.0)
    edge_prior: EdgePriorWeights = Field(default_factory=EdgePriorWeights)
    splash_protect: float = Field(default=1.4, ge=0.0, le=10.0)
    blurry: float = Field(default=0.3, ge=0.0, le=10.0)


class FusionThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["rules", "learned_lr"] = "rules"
    j_lo: float = Field(default=0.35, ge=0.0, le=1.0)
    j_hi: float = Field(default=0.70, ge=0.0, le=1.0)
    weights: FusionWeights = Field(default_factory=FusionWeights)

    @model_validator(mode="after")
    def _check_j_bounds(self) -> "FusionThresholds":
        if self.j_lo >= self.j_hi:
            raise ValueError("fusion.j_lo must be strictly less than fusion.j_hi")
        return self


class LearnedLrThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    min_labels_total: int = Field(default=200, ge=20, le=10000)
    min_labels_per_class: int = Field(default=40, ge=5, le=5000)
    precision_eligible_min: float = Field(default=0.97, ge=0.5, le=1.0)


class AcceptanceThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    precision_eligible_min: float = Field(default=0.95, ge=0.5, le=1.0)
    junk_recall_min: float = Field(default=0.85, ge=0.5, le=1.0)
    false_exclude_rate_max: float = Field(default=0.03, ge=0.0, le=0.5)


class SanityThresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    warn_if_excluded_or_review_ratio_over: float = Field(default=0.15, ge=0.01, le=1.0)


class CurationThresholds(BaseModel):
    """Single source of truth for all curation thresholds (04 §2)."""

    model_config = ConfigDict(extra="forbid")

    version: int = Field(default=1, ge=1)
    reference_height: int = Field(default=1024, ge=256, le=4096)
    image: ImageThresholds = Field(default_factory=ImageThresholds)
    blank: BlankThresholds = Field(default_factory=BlankThresholds)
    low_information: LowInfoThresholds = Field(default_factory=LowInfoThresholds)
    blur: BlurThresholds = Field(default_factory=BlurThresholds)
    colorfulness: ColorfulnessThresholds = Field(default_factory=ColorfulnessThresholds)
    dedup: DedupThresholds = Field(default_factory=DedupThresholds)
    structure: StructureThresholds = Field(default_factory=StructureThresholds)
    zeroshot: ZeroshotThresholds = Field(default_factory=ZeroshotThresholds)
    ocr_gating: OcrGatingThresholds = Field(default_factory=OcrGatingThresholds)
    fusion: FusionThresholds = Field(default_factory=FusionThresholds)
    learned_lr: LearnedLrThresholds = Field(default_factory=LearnedLrThresholds)
    acceptance: AcceptanceThresholds = Field(default_factory=AcceptanceThresholds)
    sanity: SanityThresholds = Field(default_factory=SanityThresholds)


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def compute_thresholds_hash(thresholds: CurationThresholds) -> str:
    return hashlib.sha256(canonical_json(thresholds.model_dump()).encode("utf-8")).hexdigest()


def load_effective_thresholds(local_path: Path | None = None) -> tuple[CurationThresholds, str]:
    """Load default YAML merged with optional local override YAML and return `(model, config_hash)`."""
    default_data = yaml.safe_load((SCHEMAS_DIR / "curation_thresholds.default.yaml").read_text(encoding="utf-8"))
    target = local_path if local_path is not None else get_semantic_settings().resolved_thresholds_file
    merged = default_data
    curation_ver = "1.0.0"
    if target.exists() and target.is_file():
        local_data = yaml.safe_load(target.read_text(encoding="utf-8")) or {}
        if isinstance(local_data, dict):
            # Allow top-level metadata `curation_version` without triggering extra="forbid"
            local_clean = copy.deepcopy(local_data)
            if "curation_version" in local_clean:
                curation_ver = str(local_clean.pop("curation_version"))
            merged = _deep_merge(default_data, local_clean)
    _ = curation_ver
    cfg = CurationThresholds.model_validate(merged)
    return cfg, compute_thresholds_hash(cfg)


def get_curation_version(local_path: Path | None = None) -> str:
    target = local_path if local_path is not None else get_semantic_settings().resolved_thresholds_file
    if target.exists() and target.is_file():
        data = yaml.safe_load(target.read_text(encoding="utf-8")) or {}
        if isinstance(data, dict) and data.get("curation_version"):
            return str(data["curation_version"])
    return "1.0.0"


def _bump_patch_version(ver: str) -> str:
    parts = ver.split(".")
    if len(parts) == 3 and all(p.isdigit() for p in parts):
        return f"{parts[0]}.{parts[1]}.{int(parts[2]) + 1}"
    return "1.0.1"


async def save_local_thresholds(
    new_thresholds: CurationThresholds,
    *,
    db: Any | None = None,
    local_path: Path | None = None,
    actor: str = "local_user",
) -> dict[str, Any]:
    """Persist thresholds atomically to local YAML, bump curation_version, and mark mismatched docs stale."""
    target = local_path if local_path is not None else get_semantic_settings().resolved_thresholds_file
    target.parent.mkdir(parents=True, exist_ok=True)
    prev_cfg, prev_hash = load_effective_thresholds(local_path=target)
    prev_ver = get_curation_version(local_path=target)
    new_hash = compute_thresholds_hash(new_thresholds)
    new_ver = _bump_patch_version(prev_ver) if new_hash != prev_hash else prev_ver

    payload_to_write = new_thresholds.model_dump()
    payload_to_write["curation_version"] = new_ver
    tmp_path = target.with_suffix(".yaml.tmp")
    tmp_path.write_text(yaml.safe_dump(payload_to_write, sort_keys=False, allow_unicode=True), encoding="utf-8")
    os.replace(tmp_path, target)

    stale_marked = 0
    curation_col = get_collection(db, "sf_page_curation")
    if curation_col is not None and new_hash != prev_hash:
        now = datetime.now(timezone.utc)
        res = await curation_col.update_many(
            {"config_hash": {"$ne": new_hash}},
            {"$set": {"is_stale": True, "stale_reason": "thresholds_changed", "updated_at": now}},
        )
        stale_marked = int(getattr(res, "modified_count", 0))

    try:
        await delete_cache_pattern("semantic:curation_summary:*")
        await delete_cache_pattern("semantic:selection_preview:*")
    except Exception:
        pass

    if db is not None:
        try:
            from backend.services.audit_service import audit_service

            await audit_service.log_event(
                entity_type="semantic_curation",
                entity_id="thresholds",
                action="semantic.curation.thresholds_changed",
                actor=actor,
                field="config_hash",
                old_value=prev_hash[:12],
                new_value=new_hash[:12],
                details={"curation_version": new_ver, "stale_marked": stale_marked},
            )
        except Exception:
            pass

    return {
        "thresholds": new_thresholds.model_dump(),
        "config_hash": new_hash,
        "curation_version": new_ver,
        "stale_marked": stale_marked,
    }


def _evaluate_doc_with_thresholds(doc: dict[str, Any], cfg: CurationThresholds) -> str:
    """Pure in-memory rule evaluation on stored tier1/dedup/tier2 signals for `what_if`."""
    t1 = doc.get("tier1") or {}
    integrity_ok = (t1.get("integrity") or {}).get("ok", True)
    if not integrity_ok:
        return "EXCLUDED_CORRUPT"

    img = t1.get("image") or {}
    stats = t1.get("stats") or {}
    w = int(img.get("width", 1000) or 1000)
    h = int(img.get("height", 1400) or 1400)
    aspect = float(img.get("aspect", w / max(1, h)))
    short_side = min(w, h)
    if short_side < cfg.image.hard_min_short_side:
        return "EXCLUDED_TOO_SMALL"
    if aspect < cfg.image.aspect.strip_max or aspect > cfg.image.aspect.banner_min:
        return "EXCLUDED_UNSUPPORTED_FORMAT"

    lum_std = float(stats.get("lum_std", 50.0))
    white_ratio = float(stats.get("white_ratio", 0.0))
    black_ratio = float(stats.get("black_ratio", 0.0))
    if lum_std < cfg.blank.lum_std_max and (
        white_ratio >= cfg.blank.tail_ratio_min or black_ratio >= cfg.blank.tail_ratio_min
    ):
        return "EXCLUDED_BLANK"

    dedup = doc.get("dedup") or {}
    if dedup.get("is_dup_in_chapter"):
        return "EXCLUDED_DUPLICATE"

    ink_ratio = float(stats.get("ink_ratio", 0.1))
    canny_density = float(stats.get("canny_density", 0.05))
    low_info = ink_ratio < cfg.low_information.ink_ratio_max and canny_density < cfg.low_information.canny_density_max
    if low_info and cfg.low_information.strict:
        return "EXCLUDED_LOW_INFO"

    # Log-odds score
    fw = cfg.fusion.weights
    logit = -1.0
    votes: dict[str, float] = {}

    if dedup.get("is_credit_candidate") or (
        int(dedup.get("cross_chapter_doc_freq", 1)) >= cfg.dedup.credit_min_chapters
        and float(dedup.get("edge_position_ratio", 0.0)) >= cfg.dedup.credit_edge_ratio_min
    ):
        logit += fw.dup_credit
        votes["credit"] = votes.get("credit", 0.0) + fw.dup_credit

    tier2 = doc.get("tier2") or {}
    zs = tier2.get("zeroshot")
    if isinstance(zs, dict) and zs.get("margin") is not None:
        margin = float(zs["margin"])
        if margin < cfg.zeroshot.margin_junk:
            logit += fw.zs_junk
            probs = zs.get("probs") or {}
            best_junk = max(
                ("credit_recruit", "cover_toc_promo", "text_only_tl_note", "fanart_meme"),
                key=lambda k: float(probs.get(k, 0.0)),
            )
            mapped = {
                "credit_recruit": "credit",
                "cover_toc_promo": "cover",
                "text_only_tl_note": "tl_note",
                "fanart_meme": "fanart",
            }[best_junk]
            votes[mapped] = votes.get(mapped, 0.0) + fw.zs_junk
        elif margin > cfg.zeroshot.margin_keep:
            logit -= fw.zs_keep

    lex = tier2.get("ocr_lexicon") or {}
    hits = lex.get("hits") or {}
    if float(hits.get("credit", 0.0)) > 0:
        d = fw.lex_credit * float(hits["credit"])
        logit += d
        votes["credit"] = votes.get("credit", 0.0) + d
    if float(hits.get("recruit", 0.0)) > 0:
        d = fw.lex_recruit * float(hits["recruit"])
        logit += d
        votes["credit"] = votes.get("credit", 0.0) + d
    if float(hits.get("donate", 0.0)) > 0:
        d = fw.lex_donate * float(hits["donate"])
        logit += d
        votes["credit"] = votes.get("credit", 0.0) + d
    if float(hits.get("note", 0.0)) > 0:
        d = fw.lex_note * float(hits["note"])
        logit += d
        votes["tl_note"] = votes.get("tl_note", 0.0) + d

    layout = tier2.get("layout") or {}
    panel_count = int(layout.get("panel_count", 0) or 0)
    bubble_ratio = float(layout.get("bubbles_in_panel_ratio", 0.0) or 0.0)
    p_lo, p_hi = cfg.structure.narrative_panel_range
    if panel_count == 0 and bubble_ratio < 0.3:
        logit += fw.struct_no_panel
        votes["fanart"] = votes.get("fanart", 0.0) + fw.struct_no_panel
    elif p_lo <= panel_count <= p_hi and bubble_ratio >= cfg.structure.narrative_bubble_in_panel_min:
        logit -= fw.struct_narrative

    blurry = (
        float(stats.get("lap_var_1024", 100.0)) < cfg.blur.lap_var_1024_max
        and canny_density < cfg.blur.canny_density_max
    )
    if blurry:
        logit += fw.blurry

    if (
        panel_count == 1
        and canny_density >= 0.015
        and sum(float(hits.get(k, 0.0)) for k in ("credit", "recruit", "donate", "note", "cover_promo")) == 0.0
        and (not isinstance(zs, dict) or zs.get("margin") is None or float(zs["margin"]) > 0.0)
    ):
        logit -= fw.splash_protect

    j_score = 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, logit))))
    if j_score >= cfg.fusion.j_hi:
        win = max(votes.items(), key=lambda kv: kv[1])[0] if votes else "low_info"
        return {
            "credit": "EXCLUDED_JUNK_CREDIT",
            "tl_note": "EXCLUDED_JUNK_TL_NOTE",
            "cover": "EXCLUDED_NON_NARRATIVE_COVER",
            "fanart": "EXCLUDED_FANART_MEME",
        }.get(win, "EXCLUDED_LOW_INFO")
    if j_score >= cfg.fusion.j_lo or low_info:
        return "REVIEW"
    return "ELIGIBLE"


def evaluate_what_if(curation_docs: list[dict[str, Any]], candidate_thresholds: CurationThresholds) -> dict[str, Any]:
    """Pure simulation of candidate thresholds against existing curation records (zero DB writes)."""
    transitions: dict[str, int] = {}
    examples: list[dict[str, Any]] = []
    changed_count = 0

    for doc in curation_docs:
        old_status = str(doc.get("status", "PENDING"))
        new_status = _evaluate_doc_with_thresholds(doc, candidate_thresholds)
        if old_status != new_status:
            changed_count += 1
            key = f"{old_status}->{new_status}"
            transitions[key] = transitions.get(key, 0) + 1
            if len(examples) < 25:
                examples.append(
                    {
                        "page_uid": doc.get("page_uid"),
                        "manga_id": doc.get("manga_id"),
                        "chapter_id": doc.get("chapter_id"),
                        "page_number": doc.get("page_number"),
                        "old_status": old_status,
                        "new_status": new_status,
                    }
                )

    return {
        "total_evaluated": len(curation_docs),
        "changed_count": changed_count,
        "transitions": transitions,
        "examples": examples,
        "candidate_config_hash": compute_thresholds_hash(candidate_thresholds),
    }
