"""Stage `cur.t3_fusion`: explainable log-odds fusion & curation decision rules (04 §6, 07A §1)."""

from __future__ import annotations

import math
import time
from collections.abc import AsyncIterator
from typing import Any

from backend.services.semantic.curation.thresholds import (
    CurationThresholds,
    get_curation_version,
    load_effective_thresholds,
)
from backend.services.semantic.stages.base import (
    ExecutionUnit,
    Readiness,
    UnitFailure,
    UnitResult,
    ValidationIssue,
    register_stage,
)


def _as_thresholds(thresholds: Any | None) -> CurationThresholds:
    if thresholds is None:
        cfg, _ = load_effective_thresholds()
        return cfg
    if isinstance(thresholds, CurationThresholds):
        return thresholds
    if isinstance(thresholds, dict):
        return CurationThresholds.model_validate(thresholds)
    raise TypeError(f"Unsupported thresholds type: {type(thresholds)!r}")


def _winning_excluded_status(votes: dict[str, float]) -> str:
    if not votes:
        return "EXCLUDED_LOW_INFO"
    win = max(votes.items(), key=lambda kv: kv[1])[0]
    return {
        "credit": "EXCLUDED_JUNK_CREDIT",
        "tl_note": "EXCLUDED_JUNK_TL_NOTE",
        "cover": "EXCLUDED_NON_NARRATIVE_COVER",
        "fanart": "EXCLUDED_FANART_MEME",
    }.get(win, "EXCLUDED_LOW_INFO")


def fuse_curation_signals(
    *,
    page_uid: str,
    page_number: int,
    chapter_page_count: int,
    tier1: dict[str, Any],
    dedup: dict[str, Any] | None = None,
    layout: dict[str, Any] | None = None,
    ocr_lexicon: dict[str, Any] | None = None,
    zeroshot: dict[str, Any] | None = None,
    thresholds: Any | None = None,
) -> dict[str, Any]:
    """Combine Tier 1, Dedup, Layout, gated OCR lexicon & optional zero-shot into status, reasons & flags."""
    cfg = _as_thresholds(thresholds)
    dedup_info = dedup or {}
    layout_info = layout or {}
    ocr_info = ocr_lexicon or {}

    flags = list(dict.fromkeys(tier1.get("flags") or []))
    reasons: list[dict[str, str]] = []
    rule_hits: list[dict[str, Any]] = []
    signals_missing: list[str] = []

    has_layout = isinstance(layout, dict) and bool(layout)
    if not has_layout:
        signals_missing.append("layout")
    if not zeroshot:
        signals_missing.append("zeroshot")
    if not ocr_info or not ocr_info.get("ran"):
        signals_missing.append("ocr_lexicon_unrun")

    # --- 1. Hard Tier 1 / Tier 1b Exclusions ---
    integrity_ok = bool((tier1.get("integrity") or {}).get("ok", True))
    if not integrity_ok:
        err = str((tier1.get("integrity") or {}).get("error", "decode_error"))
        reasons.append({"code": "R_CORRUPT", "source": "cur.t1_stats", "detail": f"Ảnh lỗi/cắt cụt: {err}"})
        return {
            "page_uid": page_uid,
            "status": "EXCLUDED_CORRUPT",
            "flags": flags,
            "reasons": reasons,
            "fusion": {
                "score": 1.0,
                "mode": "rules",
                "model_version": f"rules-{get_curation_version()}",
                "band": "junk",
                "rule_hits": [{"rule": "R_CORRUPT", "weight": None}],
                "signals_missing": signals_missing,
            },
        }

    img = tier1.get("image") or {}
    stats = tier1.get("stats") or {}
    w = int(img.get("width", 1000) or 1000)
    h = int(img.get("height", 1400) or 1400)
    aspect = float(img.get("aspect", w / max(1, h)))
    short_side = min(w, h)

    if short_side < cfg.image.hard_min_short_side:
        reasons.append(
            {
                "code": "R_TOO_SMALL",
                "source": "cur.t1_stats",
                "detail": f"Cạnh ngắn {short_side}px < {cfg.image.hard_min_short_side}px",
            }
        )
        return {
            "page_uid": page_uid,
            "status": "EXCLUDED_TOO_SMALL",
            "flags": flags,
            "reasons": reasons,
            "fusion": {
                "score": 1.0,
                "mode": "rules",
                "model_version": f"rules-{get_curation_version()}",
                "band": "junk",
                "rule_hits": [{"rule": "R_TOO_SMALL", "weight": None}],
                "signals_missing": signals_missing,
            },
        }

    if aspect < cfg.image.aspect.strip_max or aspect > cfg.image.aspect.banner_min:
        kind_desc = "Dải dọc webtoon" if aspect < cfg.image.aspect.strip_max else "Banner quá ngang"
        reasons.append({"code": "R_ASPECT", "source": "cur.t1_stats", "detail": f"{kind_desc} (aspect={aspect:.3f})"})
        return {
            "page_uid": page_uid,
            "status": "EXCLUDED_UNSUPPORTED_FORMAT",
            "flags": flags,
            "reasons": reasons,
            "fusion": {
                "score": 1.0,
                "mode": "rules",
                "model_version": f"rules-{get_curation_version()}",
                "band": "junk",
                "rule_hits": [{"rule": "R_ASPECT", "weight": None}],
                "signals_missing": signals_missing,
            },
        }

    lum_std = float(stats.get("lum_std", 50.0))
    white_ratio = float(stats.get("white_ratio", 0.0))
    black_ratio = float(stats.get("black_ratio", 0.0))
    if lum_std < cfg.blank.lum_std_max and (
        white_ratio >= cfg.blank.tail_ratio_min or black_ratio >= cfg.blank.tail_ratio_min
    ):
        reasons.append(
            {
                "code": "R_BLANK",
                "source": "cur.t1_stats",
                "detail": f"Trang trơn (std={lum_std:.2f}, white={white_ratio:.3f}, black={black_ratio:.3f})",
            }
        )
        return {
            "page_uid": page_uid,
            "status": "EXCLUDED_BLANK",
            "flags": flags,
            "reasons": reasons,
            "fusion": {
                "score": 1.0,
                "mode": "rules",
                "model_version": f"rules-{get_curation_version()}",
                "band": "junk",
                "rule_hits": [{"rule": "R_BLANK", "weight": None}],
                "signals_missing": signals_missing,
            },
        }

    if dedup_info.get("is_dup_in_chapter"):
        reasons.append(
            {
                "code": "R_DUP_IN_CHAPTER",
                "source": "cur.t1_dedup",
                "detail": "Trang trùng lặp trong cùng chương",
            }
        )
        return {
            "page_uid": page_uid,
            "status": "EXCLUDED_DUPLICATE",
            "flags": flags,
            "reasons": reasons,
            "fusion": {
                "score": 1.0,
                "mode": "rules",
                "model_version": f"rules-{get_curation_version()}",
                "band": "junk",
                "rule_hits": [{"rule": "R_DUP_IN_CHAPTER", "weight": None}],
                "signals_missing": signals_missing,
            },
        }

    ink_ratio = float(stats.get("ink_ratio", 0.1))
    canny_density = float(stats.get("canny_density", 0.05))
    char_count = int(ocr_info.get("char_count", 0) or 0)
    low_info = (
        ink_ratio < cfg.low_information.ink_ratio_max
        and canny_density < cfg.low_information.canny_density_max
        and char_count == 0
    )
    if low_info and cfg.low_information.strict:
        reasons.append(
            {
                "code": "R_LOW_INFO",
                "source": "cur.t1_stats",
                "detail": f"Quá ít chi tiết (ink={ink_ratio:.4f}, canny={canny_density:.4f})",
            }
        )
        return {
            "page_uid": page_uid,
            "status": "EXCLUDED_LOW_INFO",
            "flags": flags,
            "reasons": reasons,
            "fusion": {
                "score": 0.95,
                "mode": "rules",
                "model_version": f"rules-{get_curation_version()}",
                "band": "junk",
                "rule_hits": [{"rule": "R_LOW_INFO", "weight": None}],
                "signals_missing": signals_missing,
            },
        }

    # --- 2. Weighted Log-Odds Fusion (`rules`) ---
    fw = cfg.fusion.weights
    logit = -1.0  # Baseline log-odds keeps mid-chapter story pages safely ELIGIBLE (~0.269)
    votes: dict[str, float] = {}

    # Cross-chapter repeated edge credit
    doc_freq = int(dedup_info.get("cross_chapter_doc_freq", 1) or 1)
    edge_ratio = float(dedup_info.get("edge_position_ratio", 0.0) or 0.0)
    if dedup_info.get("is_credit_candidate") or (
        doc_freq >= cfg.dedup.credit_min_chapters and edge_ratio >= cfg.dedup.credit_edge_ratio_min
    ):
        logit += fw.dup_credit
        votes["credit"] = votes.get("credit", 0.0) + fw.dup_credit
        rule_hits.append({"rule": "R_REPEATED_CREDIT", "weight": fw.dup_credit})
        reasons.append(
            {
                "code": "R_REPEATED_CREDIT",
                "source": "cur.t1_dedup",
                "detail": f"Xuất hiện ở {doc_freq} chương, {round(edge_ratio * 100)}% ở biên chương",
            }
        )
    elif doc_freq >= 2 and edge_ratio < cfg.dedup.credit_edge_ratio_min and "DUPLICATE_CONTENT" not in flags:
        flags.append("DUPLICATE_CONTENT")

    # Zero-shot SigLIP2 signals (if available)
    if isinstance(zeroshot, dict) and zeroshot.get("margin") is not None:
        margin = float(zeroshot["margin"])
        if margin < cfg.zeroshot.margin_junk:
            logit += fw.zs_junk
            probs = zeroshot.get("probs") or {}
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
            rule_hits.append({"rule": "R_ZS_JUNK", "weight": fw.zs_junk})
            reasons.append(
                {
                    "code": "R_ZS_JUNK",
                    "source": "cur.t2_zeroshot",
                    "detail": f"SigLIP2 nghi lớp {best_junk} (margin={margin:.3f})",
                }
            )
        elif margin > cfg.zeroshot.margin_keep:
            logit -= fw.zs_keep
            rule_hits.append({"rule": "R_ZS_KEEP", "weight": -fw.zs_keep})

    # Gated OCR lexicon rules
    hits = ocr_info.get("hits") or {}
    if float(hits.get("credit", 0.0)) > 0.0:
        d = fw.lex_credit * float(hits["credit"])
        logit += d
        votes["credit"] = votes.get("credit", 0.0) + d
        rule_hits.append({"rule": "R_LEX_CREDIT", "weight": round(d, 4)})
        reasons.append(
            {"code": "R_LEX_CREDIT", "source": "cur.t2_ocr_lexicon", "detail": "Chứa từ khóa credit nhóm dịch"}
        )
    if float(hits.get("recruit", 0.0)) > 0.0:
        d = fw.lex_recruit * float(hits["recruit"])
        logit += d
        votes["credit"] = votes.get("credit", 0.0) + d
        rule_hits.append({"rule": "R_LEX_RECRUIT", "weight": round(d, 4)})
        reasons.append(
            {"code": "R_LEX_RECRUIT", "source": "cur.t2_ocr_lexicon", "detail": "Chứa từ khóa tuyển nhân sự dịch"}
        )
    if float(hits.get("donate", 0.0)) > 0.0:
        d = fw.lex_donate * float(hits["donate"])
        logit += d
        votes["credit"] = votes.get("credit", 0.0) + d
        rule_hits.append({"rule": "R_LEX_DONATE", "weight": round(d, 4)})
        reasons.append(
            {
                "code": "R_LEX_DONATE",
                "source": "cur.t2_ocr_lexicon",
                "detail": "Chứa link Discord/donate/nguồn tổng hợp",
            }
        )
    if float(hits.get("note", 0.0)) > 0.0:
        d = fw.lex_note * float(hits["note"])
        panel_cnt_tmp = int(layout_info.get("panel_count", 0) or 0)
        if panel_cnt_tmp == 0 and char_count >= 120:
            d += 0.6
        logit += d
        votes["tl_note"] = votes.get("tl_note", 0.0) + d
        rule_hits.append({"rule": "R_LEX_NOTE", "weight": round(d, 4)})
        reasons.append(
            {
                "code": "R_LEX_NOTE",
                "source": "cur.t2_ocr_lexicon",
                "detail": f"Trang ghi chú dịch giả ({char_count} ký tự)",
            }
        )

    panel_count = int(layout_info.get("panel_count", 0) or 0)
    bubble_count = int(layout_info.get("bubble_count", 0) or 0)
    bubble_ratio = float(layout_info.get("bubbles_in_panel_ratio", 0.0) or 0.0)

    # Front cover / TOC promotional typography on page 1
    if (
        page_number == 1
        and bubble_count == 0
        and (
            float(hits.get("cover_promo", 0.0)) > 0.0
            or ("COLOR_PAGE" in flags and panel_count <= 1 and char_count >= 8)
        )
    ):
        w_cover = 2.2
        logit += w_cover
        votes["cover"] = votes.get("cover", 0.0) + w_cover
        rule_hits.append({"rule": "R_COVER_PROMO", "weight": w_cover})
        reasons.append(
            {"code": "R_COVER_PROMO", "source": "cur.t2_ocr_lexicon", "detail": "Bìa/mục lục đầu chương không có thoại"}
        )

    # Structural rules (only when Tier-2 layout was actually computed)
    p_lo, p_hi = cfg.structure.narrative_panel_range
    if has_layout and panel_count == 0 and bubble_ratio < 0.3:
        w_struct = fw.struct_no_panel
        logit += w_struct
        rule_hits.append({"rule": "R_STRUCT_NO_PANEL", "weight": w_struct})
        if page_number > 1 and char_count == 0:
            votes["fanart"] = votes.get("fanart", 0.0) + w_struct
            if "COLOR_PAGE" in flags and page_number >= max(1, chapter_page_count - 1):
                logit += 0.8
                votes["fanart"] += 0.8
        reasons.append(
            {
                "code": "R_STRUCT_NO_PANEL",
                "source": "cur.t2_layout",
                "detail": "Không phát hiện khung truyện và bong bóng thoại",
            }
        )
    elif has_layout and p_lo <= panel_count <= p_hi and bubble_ratio >= cfg.structure.narrative_bubble_in_panel_min:
        logit -= fw.struct_narrative
        rule_hits.append({"rule": "R_STRUCT_NARRATIVE", "weight": -fw.struct_narrative})

    # Edge positional prior (distance from chapter start or chapter end)
    total_p = max(page_number, chapter_page_count, 1)
    edge_dist = min(max(0, page_number - 1), max(0, total_p - page_number))
    ep = fw.edge_prior
    prior_w = ep.e0 if edge_dist == 0 else (ep.e1 if edge_dist == 1 else (ep.e2 if edge_dist == 2 else 0.0))
    if prior_w > 0.0 and (not has_layout or panel_count <= 1):
        logit += prior_w
        rule_hits.append({"rule": "R_EDGE_PRIOR", "weight": prior_w})

    # Splash protection (R_SPLASH): 1 true framed panel, rich edges, zero scanlation/promo lexicon hits
    lex_sum = sum(float(hits.get(k, 0.0)) for k in ("credit", "recruit", "donate", "note", "cover_promo"))
    zs_ok = not isinstance(zeroshot, dict) or zeroshot.get("margin") is None or float(zeroshot["margin"]) > 0.0
    if has_layout and panel_count == 1 and canny_density >= 0.015 and lex_sum == 0.0 and zs_ok:
        logit -= fw.splash_protect
        rule_hits.append({"rule": "R_SPLASH", "weight": -fw.splash_protect})
        if "SPLASH_PAGE" not in flags:
            flags.append("SPLASH_PAGE")
        reasons.append(
            {
                "code": "R_SPLASH",
                "source": "cur.t3_fusion",
                "detail": "Bảo vệ trang toàn cảnh 1 khung giàu nét (không chữ rác)",
            }
        )

    # Blur soft penalty
    if "BLURRY" in flags:
        logit += fw.blurry
        rule_hits.append({"rule": "R_BLURRY", "weight": fw.blurry})
        reasons.append({"code": "R_BLURRY", "source": "cur.t1_stats", "detail": "Độ sắc nét thấp (Laplacian thấp)"})

    j_score = round(1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, logit)))), 6)

    if j_score >= cfg.fusion.j_hi:
        status = _winning_excluded_status(votes)
        band = "junk"
    elif j_score >= cfg.fusion.j_lo or low_info:
        status = "REVIEW"
        band = "review"
        if low_info:
            rule_hits.append({"rule": "R_LOW_INFO", "weight": 0.0})
            reasons.append(
                {
                    "code": "R_LOW_INFO",
                    "source": "cur.t1_stats",
                    "detail": f"Ít chi tiết (ink={ink_ratio:.4f}, canny={canny_density:.4f}) — cần duyệt",
                }
            )
    else:
        status = "ELIGIBLE"
        band = "keep"
        if not reasons:
            reasons.append(
                {
                    "code": "R_NARRATIVE_OK",
                    "source": "cur.t3_fusion",
                    "detail": f"Trang tự sự hợp lệ ({panel_count} khung, {bubble_count} bóng thoại)",
                }
            )

    return {
        "page_uid": page_uid,
        "status": status,
        "flags": flags,
        "reasons": reasons,
        "fusion": {
            "score": j_score,
            "mode": "rules",
            "model_version": f"rules-{get_curation_version()}",
            "band": band,
            "rule_hits": rule_hits,
            "signals_missing": signals_missing,
        },
    }


@register_stage("cur.t3_fusion")
class Tier3FusionStage:
    """StageRunner implementation for `cur.t3_fusion`."""

    stage_key = "cur.t3_fusion"

    async def readiness(self, ctx: Any) -> Readiness:
        return Readiness(status="ready", mode="rules")

    async def run(self, units: list[ExecutionUnit], ctx: Any) -> AsyncIterator[UnitResult | UnitFailure]:
        thresholds = ctx.get("thresholds") if isinstance(ctx, dict) else getattr(ctx, "thresholds", None)
        for unit in units:
            t0 = time.perf_counter()
            inp = unit.inputs or {}
            payload = fuse_curation_signals(
                page_uid=unit.page_uid or unit.unit_id,
                page_number=int(inp.get("page_number", 1)),
                chapter_page_count=int(inp.get("chapter_page_count", 1)),
                tier1=inp.get("tier1") or {},
                dedup=inp.get("dedup"),
                layout=inp.get("layout"),
                ocr_lexicon=inp.get("ocr_lexicon"),
                zeroshot=inp.get("zeroshot"),
                thresholds=thresholds,
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            yield UnitResult(
                payload=payload,
                mode="rules",
                quality={
                    "confidence": round(max(0.5, abs(payload["fusion"]["score"] - 0.5) * 2.0), 4),
                    "warnings": [],
                    "flags": payload["flags"],
                },
                timings={"total_ms": elapsed_ms},
            )

    def validate(self, result: UnitResult) -> list[ValidationIssue]:
        issues: list[ValidationIssue] = []
        p = result.payload
        score = float((p.get("fusion") or {}).get("score", -1.0))
        if not (0.0 <= score <= 1.0):
            issues.append(
                ValidationIssue(code="SCORE_OUT_OF_RANGE", message=f"score={score} out of [0,1]", path="fusion.score")
            )
        if not p.get("reasons"):
            issues.append(
                ValidationIssue(
                    code="MISSING_REASONS", message="Curation decision must explain reasons[]", path="reasons"
                )
            )
        return issues
