"""Machine-checked inter-stage I/O contracts (`OUTPUT_SCHEMA` + `INPUT_READS`) for all 41 stages (`RD-10`).

Every registered stage runner receives `.OUTPUT_SCHEMA` (key tree describing its emitted payload)
and `.INPUT_READS` (mapping of upstream stage key -> list of dot/bracket paths consumed).
"""

from __future__ import annotations

import ast
import inspect
import textwrap
from typing import Any

# Canonical payload shape trees for all 41 stages.
# Leaf `True` means a scalar/arbitrary value; `{"[]": {...}}` describes list item fields;
# `{"*": {...}}` describes dynamic dictionary values.
STAGE_OUTPUT_SCHEMAS: dict[str, dict[str, Any]] = {
    "cur.t1_stats": {
        "integrity": {"ok": True, "decoder": True, "error": True},
        "image": {
            "width": True,
            "height": True,
            "aspect": True,
            "file_size": True,
            "format": True,
            "color_mode": True,
            "channels": True,
        },
        "hash": {"sha256": True, "md5": True, "phash64": True, "pdq_hex": True, "pdq_quality": True},
        "stats": {
            "entropy": True,
            "lum_mean": True,
            "lum_std": True,
            "white_ratio": True,
            "black_ratio": True,
            "lap_var_1024": True,
            "canny_density": True,
            "ink_ratio": True,
            "colorfulness": True,
        },
        "flags": {"[]": True},
        "rule_hits": {"[]": {"rule": True, "fired": True}},
        "mode": True,
    },
    "cur.t1_dedup": {
        "exact_clusters": {"[]": True},
        "near_clusters": {"[]": True},
        "pages": {
            "*": {
                "exact_cluster_id": True,
                "near_cluster_id": True,
                "cluster_size": True,
                "cross_chapter_doc_freq": True,
                "edge_position_ratio": True,
                "is_credit_candidate": True,
                "is_dup_in_chapter": True,
            }
        },
    },
    "cur.t2_layout": {
        "panel_count": True,
        "panel_area_ratio": True,
        "max_panel_share": True,
        "bubble_count": True,
        "bubbles_in_panel_ratio": True,
        "character_count": True,
        "layout_mode": True,
        "layout_backend": True,
        "regions": {
            "frames": {"[]": {"id": True, "kind": True, "bbox": True, "polygon": True, "confidence": True}},
            "balloons": {"[]": {"id": True, "kind": True, "bbox": True, "polygon": True, "confidence": True}},
            "texts": {"[]": {"id": True, "kind": True, "bbox": True, "polygon": True, "confidence": True}},
            "faces": {"[]": {"entity_id": True, "kind": True, "bbox": True, "conf": True}},
            "bodies": {"[]": {"entity_id": True, "kind": True, "bbox": True, "conf": True}},
        },
    },
    "cur.t2_ocr_lexicon": {
        "ran": True,
        "char_count": True,
        "hits": {"credit": True, "recruit": True, "donate": True, "note": True, "cover_promo": True},
        "matched_terms": {"[]": True},
        "reason": True,
    },
    "cur.t2_zeroshot": {
        "probs": {"*": True},
        "margin": True,
        "top_class": True,
        "model": {"model_key": True},
    },
    "cur.t3_fusion": {
        "page_uid": True,
        "status": True,
        "flags": {"[]": True},
        "reasons": {"[]": {"code": True, "source": True, "detail": True}},
        "fusion": {
            "score": True,
            "mode": True,
            "model_version": True,
            "band": True,
            "rule_hits": True,
            "signals_missing": True,
        },
    },
    "cur.t4_spread": {
        "is_double_spread": True,
        "aspect": True,
        "gutter_score": True,
        "flags": {"[]": True},
    },
    "bun.normalize": {
        "reading_direction": True,
        "is_double_spread": True,
        "geometry": {
            "orig_w": True,
            "orig_h": True,
            "canonical_target": True,
            "affine_letterbox": {"scale": True, "pad_x": True, "pad_y": True, "pad_gray": True},
            "histogram_calibration": {"p_low": True, "p_high": True, "applied": True},
            "median_stroke_width_px": True,
        },
    },
    "bun.layout": {
        "panels": {"[]": {"panel_id": True, "bbox": True, "polygon": True, "flags": True, "q": True}},
        "balloons": {"[]": {"balloon_id": True, "bbox": True, "polygon": True, "q": True}},
        "text_regions": {"[]": {"text_id": True, "bbox": True, "polygon": True}},
        "faces": {"[]": {"entity_id": True, "kind": True, "bbox": True, "conf": True}},
        "bodies": {"[]": {"entity_id": True, "kind": True, "bbox": True, "conf": True}},
        "entities": {"[]": {"entity_id": True, "kind": True, "bbox": True, "conf": True}},
        "objects": {"[]": True},
        "object_boxes": {"[]": True},
        "reused_t2_layout": True,
        "missing_components": {"[]": True},
        "component_modes": {"layout": True, "faces": True, "bodies": True},
        "layout_source": {"panels": True, "balloons": True, "text_regions": True, "faces": True, "bodies": True},
    },
    "bun.order": {
        "reading_direction": True,
        "panels": {"[]": {"panel_id": True, "order": True, "bbox": True, "polygon": True, "flags": True, "q": True}},
        "balloons": {
            "[]": {"balloon_id": True, "panel_id": True, "intra_order": True, "bbox": True, "polygon": True, "q": True}
        },
        "order_method": True,
        "order_confidence": True,
        "order_edge_margin": True,
    },
    "bun.layers": {
        "reading_direction": True,
        "is_double_spread": True,
        "geometry": {
            "orig_w": True,
            "orig_h": True,
            "canonical_target": True,
            "affine_letterbox": True,
            "histogram_calibration": True,
            "median_stroke_width_px": True,
        },
        "assets": {"text_mask": True, "clean_art_lite": True, "lineart": True, "screentone_map": True},
        "panel_artistic_signals": {
            "*": {
                "dark_ink_ratio": True,
                "screentone_coverage_ratio": True,
                "screentone_mean_density": True,
                "line_complexity_density": True,
                "white_space_ratio": True,
            }
        },
        "clean_art_patch_bbox_px": True,
        "is_color_page": True,
        "layer_modes": {"text_mask": True, "clean_art_lite": True, "lineart": True, "screentone_map": True},
    },
    "txt.ocr": {
        "texts": {
            "[]": {
                "text_id": True,
                "bbox": True,
                "panel_id": True,
                "balloon_id": True,
                "role": True,
                "script": True,
                "lang": True,
                "engine": True,
                "ocr_raw": True,
                "normalized": True,
                "normalization_steps": {"[]": True},
                "rotation_applied": True,
                "n_best": {"[]": {"text": True, "score": True}},
                "is_essential_text": True,
                "plausibility": True,
                "text_validity": True,
                "q": True,
            }
        },
        "engines": {"*": True},
        "routed_language": True,
        "reused_v3": True,
        "n_best_supported": True,
        "rejected_noise_count": True,
        "low_plausibility_count": True,
    },
    "bun.links": {
        "reading_direction": True,
        "panels": {"[]": {"panel_id": True, "order": True, "bbox": True, "polygon": True, "flags": True, "q": True}},
        "balloons": {
            "[]": {
                "balloon_id": True,
                "panel_id": True,
                "bbox": True,
                "polygon": True,
                "tail_tip": True,
                "bubble_class": True,
            }
        },
        "text_elements": {
            "[]": {
                "text_id": True,
                "panel_id": True,
                "balloon_id": True,
                "bbox": True,
                "layer_type": True,
                "is_essential_text": True,
                "essential_conf": True,
                "ocr_raw": True,
                "normalized": True,
                "lang": True,
                "script": True,
                "global_reading_order": True,
                "intra_panel_order": True,
            }
        },
        "entities": {
            "[]": {
                "entity_id": True,
                "kind": True,
                "panel_id": True,
                "bbox": True,
                "conf": True,
                "face_bbox": True,
                "body_bbox": True,
            }
        },
        "graph_edges": {
            "panel_dag": {"[]": {"from": True, "to": True, "dist_norm": True}},
            "text_to_panel": {"[]": {"text_id": True, "panel_id": True, "score": True}},
            "text_to_balloon": {"[]": {"text_id": True, "balloon_id": True, "score": True}},
            "text_to_tail": {"[]": {"text_id": True, "tail_tip": True}},
            "text_to_speaker": {
                "[]": {
                    "text_id": True,
                    "speaker_id": True,
                    "speaker_candidates": {"[]": {"target": True, "score": True}},
                    "method": True,
                    "ambiguous": True,
                }
            },
        },
        "component_modes": {"layout": True, "faces": True, "bodies": True, "tails": True},
    },
    "bun.assemble": {
        "bundle_id": True,
        "bundle_idempotency_key": True,
        "panel_count": True,
        "balloon_count": True,
        "text_count": True,
        "missing_components": {"[]": True},
        "component_modes": {"layout": True, "faces": True, "bodies": True, "tails": True, "layers": True},
        "bundle": {
            "schema": True,
            "page_uid": True,
            "content_sha256": True,
            "bundle_schema": True,
            "idempotency_key": True,
            "reading_direction": True,
            "is_double_spread": True,
            "geometry": {
                "orig_w": True,
                "orig_h": True,
                "canonical_target": True,
                "affine_letterbox": True,
                "histogram_calibration": True,
                "median_stroke_width_px": True,
            },
            "assets": {"text_mask": True, "clean_art_lite": True, "lineart": True, "screentone_map": True},
            "panels": {
                "[]": {
                    "panel_id": True,
                    "order": True,
                    "bbox": True,
                    "polygon": True,
                    "flags": True,
                    "artistic_signals": True,
                    "q": True,
                }
            },
            "balloons": {
                "[]": {
                    "balloon_id": True,
                    "panel_id": True,
                    "bbox": True,
                    "polygon": True,
                    "tail_tip": True,
                    "bubble_class": True,
                }
            },
            "text_elements": {
                "[]": {
                    "text_id": True,
                    "panel_id": True,
                    "balloon_id": True,
                    "bbox": True,
                    "layer_type": True,
                    "is_essential_text": True,
                    "ocr_raw": True,
                    "normalized": True,
                    "global_reading_order": True,
                    "intra_panel_order": True,
                }
            },
            "entities": {
                "[]": {
                    "entity_id": True,
                    "kind": True,
                    "panel_id": True,
                    "bbox": True,
                    "conf": True,
                    "face_bbox": True,
                    "body_bbox": True,
                }
            },
            "objects": {"[]": True},
            "object_boxes": {"[]": True},
            "graph_edges": {
                "panel_dag": {"[]": True},
                "text_to_panel": {"[]": True},
                "text_to_balloon": {"[]": True},
                "text_to_tail": {"[]": True},
                "text_to_speaker": {
                    "[]": {
                        "text_id": True,
                        "speaker_id": True,
                        "speaker_candidates": True,
                        "method": True,
                        "ambiguous": True,
                    }
                },
            },
            "missing_components": {"[]": True},
            "component_modes": {"*": True},
            "upstream": {"*": True},
        },
    },
    "vis.tone_motion": {
        "panels": {
            "[]": {
                "panel_id": True,
                "slot": True,
                "feat64": True,
                "named": {
                    "H_ang": True,
                    "RCI": True,
                    "parallelism": True,
                    "dominant_angle_deg": True,
                    "focus_center": True,
                    "edge_density": True,
                    "solid_ink_ratio": True,
                    "white_space_ratio": True,
                },
            }
        },
        "dim": True,
        "normalized": True,
        "gutter_darkness": True,
        "dark_ink_ratio": True,
    },
    "txt.bubble_type": {
        "balloons": {
            "[]": {
                "balloon_id": True,
                "bubble_class": True,
                "taxonomy_alias": True,
                "source": True,
                "probs": {"*": True},
                "spikiness": True,
                "convexity": True,
                "dash_ratio": True,
                "audible": True,
                "volume": True,
                "visible_to_other_characters": True,
                "channel": True,
                "remote_speaker": True,
                "evidence": {"[]": True},
                "top1_top2_margin": True,
                "q": True,
            }
        },
        "skipped_empty_balloons": True,
    },
    "txt.sfx": {
        "sfx": {
            "[]": {
                "text_id": True,
                "bbox": True,
                "text": True,
                "normalized": True,
                "root": True,
                "intensity": True,
                "sfx_type": True,
                "gloss": True,
                "confidence": True,
                "q": True,
            }
        },
        "dictionary_loaded": True,
    },
    "cin.action_lines": {
        "panels": {
            "[]": {
                "panel_id": True,
                "line_class": True,
                "speedline_score": True,
                "focus_score": True,
                "direction_deg": True,
                "focus_center": True,
                "kinetic_energy": True,
                "segment_count": True,
                "q": True,
            }
        }
    },
    "cin.pacing": {
        "pps": True,
        "predicted_view_seconds": True,
        "time_dilation_proxy": True,
        "components": {"z_panels": True, "z_action": True, "z_speech": True, "z_sfx": True, "z_detail": True},
        "formula_version": True,
        "normalization_snapshot": {"*": True},
        "q": True,
    },
    "cin.shot_angle": {
        "panels": {
            "[]": {
                "panel_id": True,
                "status": True,
                "source_mode": True,
                "shot_scale": True,
                "camera_angle": True,
                "camera_angle_reason": True,
                "horizon_tilt_deg": True,
                "is_dutch": True,
                "face_to_panel_ratio": True,
                "body_to_panel_ratio": True,
                "reasons": {"[]": True},
                "q": True,
            }
        }
    },
    "vis.siglip2": {
        "page": {"slot": True, "dim": True},
        "panels": {"[]": {"panel_id": True, "slot": True, "dim": True, "embedding": True}},
        "entity_vectors": {"*": True},
        "model": {"model_key": True, "dim": True},
        "preproc": {"*": True},
    },
    "vis.dino": {
        "panels": {"[]": {"panel_id": True, "slot": True, "dim": True, "embedding": True}},
        "entities": {"[]": {"entity_id": True, "kind": True, "slot": True, "dim": True}},
        "entity_vectors": {"*": True},
        "model": {"model_key": True, "dim": True},
        "preproc": {"*": True},
    },
    "vis.fused": {
        "panels": {"[]": {"panel_id": True, "slot": True, "dim": True}},
        "dims": {"*": True},
        "weights": {"*": True},
    },
    "txt.embed": {
        "utterances": {"[]": {"text_id": True, "slot": True, "sparse_top64": True}},
        "page": {"slot": True, "sparse_top64": True, "dim": True},
        "page_doc": {"slot": True, "sparse_top64": True, "dim": True},
        "page_text": True,
        "skipped_empty": True,
        "model": {"model_key": True},
    },
    "txt.affect": {
        "utterances": {
            "[]": {
                "text_id": True,
                "balloon_id": True,
                "bubble_class": True,
                "valence": True,
                "arousal": True,
                "speech_act": True,
                "q": True,
            }
        },
        "rule_version": True,
    },
    "ctx.tags": {
        "panels": {
            "[]": {
                "panel_id": True,
                "general": {"[]": {"tag": True, "p": True}},
                "scene": {"indoor_outdoor": True, "time_of_day": True},
                "rating": True,
            }
        },
        "characters": {"[]": {"entity_id": True, "tags": {"[]": {"tag": True, "p": True}}}},
        "tag_vocab_version": True,
        "thresholds": {"*": True},
    },
    "chr.pose": {
        "characters": {
            "[]": {
                "entity_id": True,
                "panel_id": True,
                "bbox": True,
                "keypoints": {"[]": True},
                "pose_summary": {"*": True},
                "c_hand_mean": True,
                "hands_free": True,
                "hand_object_overlap_evaluated": True,
                "chibi_prob": True,
                "q": True,
            }
        },
        "model": {"model_key": True},
    },
    "chr.gaze": {
        "gaze": {"[]": {"entity_id": True, "panel_id": True, "target": True, "vector": True}},
    },
    "chr.emotion_manpu": {
        "characters": {
            "[]": {
                "entity_id": True,
                "panel_id": True,
                "emotion": {"top_class": True, "probs": {"*": True}, "valence": True, "arousal": True, "reason": True},
                "manpu": {"[]": {"symbol": True, "p": True, "source": True}},
                "experimental": True,
                "q": True,
            }
        },
        "experimental": True,
        "note": True,
        "disclaimer": True,
    },
    "rag.page_doc": {
        "doc_text": True,
        "doc_hash": True,
        "sections": {"dialogue": True, "sfx": {"[]": True}, "tags": {"[]": True}, "vlm_summary": True},
        "included_claims": {"[]": {"claim_id": True, "subject": True, "predicate": True, "object": True}},
        "excluded_claim_count": True,
        "vlm_included": True,
    },
    "vlm.page": {
        "_feature_id": True,
        "_publish_state": True,
        "summary": True,
        "claims": {
            "[]": {
                "id": True,
                "claim_id": True,
                "subject_id": True,
                "subject_ref": True,
                "subject_mark": True,
                "predicate": True,
                "object": True,
                "verdict": True,
                "status": True,
            }
        },
        "speaker_links": {"[]": True},
        "panels": {"[]": True},
        "model": {"*": True},
        "prompt_hash": True,
    },
    "cin.depth": {
        "panels": {
            "[]": {
                "panel_id": True,
                "fg_ratio": True,
                "mg_ratio": True,
                "bg_ratio": True,
                "depth_mean": True,
                "depth_std": True,
                "vertical_gradient": True,
            }
        },
    },
    "cin.transition": {
        "transitions": {
            "[]": {
                "from_panel_id": True,
                "to_panel_id": True,
                "transition_type": True,
                "confidence": True,
                "siglip_similarity": True,
                "shared_entities": True,
                "reason": True,
            }
        },
        "panel_count": True,
    },
    "qa.vlm_consistency": {
        "claim_results": {"[]": True},
        "flags": {"[]": True},
        "passed": True,
        "contradicted_count": True,
        "verdict": True,
    },
    "qa.grounding": {
        "claims": {"[]": True},
        "grounded_ratio": True,
        "flags": {"[]": True},
    },
    "seq.coref": {
        "chains": {"[]": True},
        "mentions": {"[]": True},
        "window_size": True,
    },
    "seq.reid": {
        "clusters": {
            "[]": {"cluster_id": True, "kind": True, "members": {"[]": True}, "page_uids": {"[]": True}, "size": True}
        },
        "entity_to_cluster": {"*": True},
        "entity_count": True,
        "cluster_count": True,
        "cannot_link_violations": True,
        "gate_params": {"*": True},
        "experimental_notice": True,
    },
    "seq.scene": {
        "scenes": {"[]": {"scene_id": True, "page_uids": {"[]": True}, "start_idx": True, "end_idx": True}},
        "scene_count": True,
        "sequence_pages": {"[]": True},
        "min_scene_len": True,
        "split_penalty": True,
    },
    "seq.flashback": {
        "flashback_scenes": {"[]": True},
        "flashback_count": True,
        "scenes": {"[]": True},
    },
    "seq.mnkg": {
        "chapter_id": True,
        "nodes": {"[]": {"id": True, "type": True, "label": True, "page_uid": True}},
        "edges": {"[]": {"source": True, "target": True, "relation": True, "page_uid": True}},
        "node_count": True,
        "edge_count": True,
    },
    "seq.memory": {
        "tiers": {"panel": True, "scene": True, "chapter": True, "arc": True},
        "summary": True,
    },
}

# Declared upstream key paths consumed by every stage (machine-verified against STAGE_OUTPUT_SCHEMAS & registry).
STAGE_INPUT_READS: dict[str, dict[str, list[str]]] = {
    "cur.t1_stats": {},
    "cur.t1_dedup": {},
    "cur.t2_layout": {},
    "cur.t2_ocr_lexicon": {},
    "cur.t2_zeroshot": {},
    "cur.t3_fusion": {},
    "cur.t4_spread": {
        "cur.t1_stats": ["image.width", "image.height", "image.aspect", "flags"],
    },
    "bun.normalize": {
        "cur.t1_stats": ["image.width", "image.height", "flags"],
    },
    "bun.layout": {
        "cur.t2_layout": [
            "regions.frames",
            "regions.balloons",
            "regions.texts",
            "regions.faces",
            "regions.bodies",
            "layout_mode",
            "layout_backend",
        ],
    },
    "bun.order": {
        "bun.layout": ["panels", "balloons"],
    },
    "bun.layers": {
        "bun.normalize": ["geometry", "reading_direction", "is_double_spread"],
        "bun.layout": ["panels", "balloons", "text_regions"],
        "cur.t1_stats": ["flags"],
        "txt.ocr": ["texts"],
    },
    "txt.ocr": {
        "bun.layout": ["panels", "balloons", "text_regions"],
        "bun.order": ["panels", "balloons"],
    },
    "bun.links": {
        "bun.layout": ["panels", "balloons", "faces", "bodies", "component_modes"],
        "bun.order": ["panels", "balloons", "reading_direction"],
        "txt.ocr": ["texts"],
    },
    "bun.assemble": {
        "bun.layers": [
            "assets",
            "geometry",
            "panel_artistic_signals",
            "reading_direction",
            "is_double_spread",
            "layer_modes",
        ],
        "bun.links": [
            "panels",
            "balloons",
            "text_elements",
            "entities",
            "graph_edges",
            "component_modes",
            "reading_direction",
        ],
    },
    "vis.tone_motion": {
        "bun.assemble": ["bundle.panels"],
        "cur.t1_stats": ["flags"],
    },
    "txt.bubble_type": {
        "bun.assemble": [
            "bundle.balloons",
            "bundle.text_elements",
            "bundle.graph_edges.text_to_balloon",
            "bundle.geometry",
        ],
    },
    "txt.sfx": {
        "bun.assemble": ["bundle.text_elements"],
        "txt.ocr": [
            "texts[].text_id",
            "texts[].role",
            "texts[].ocr_raw",
            "texts[].normalized",
            "texts[].bbox",
            "texts[].q",
        ],
        "bun.layout": ["text_regions"],
    },
    "cin.action_lines": {
        "bun.assemble": ["bundle.panels"],
        "vis.tone_motion": ["panels[].panel_id", "panels[].named"],
    },
    "cin.pacing": {
        "bun.assemble": ["bundle.panels", "bundle.text_elements"],
        "txt.ocr": ["texts[].role", "texts[].bbox", "texts[].normalized", "texts[].ocr_raw"],
        "cin.action_lines": ["panels[].kinetic_energy"],
        "vis.tone_motion": ["panels[].named"],
    },
    "cin.shot_angle": {
        "bun.assemble": ["bundle.panels", "bundle.entities"],
        "ctx.tags": ["panels[].panel_id", "panels[].general"],
        "cin.depth": ["panels[].panel_id", "panels[].vertical_gradient"],
        "chr.pose": ["characters[].entity_id", "characters[].panel_id", "characters[].keypoints"],
    },
    "vis.siglip2": {
        "bun.assemble": ["bundle.panels"],
    },
    "vis.dino": {
        "bun.assemble": ["bundle.panels", "bundle.entities"],
    },
    "vis.fused": {
        "vis.siglip2": ["panels[].panel_id", "panels[].slot"],
        "vis.dino": ["panels[].panel_id", "panels[].slot"],
        "vis.tone_motion": ["panels[].panel_id", "panels[].feat64"],
    },
    "txt.embed": {
        "txt.ocr": ["texts[].text_id", "texts[].normalized", "texts[].ocr_raw", "texts[].text_validity"],
    },
    "txt.affect": {
        "txt.ocr": [
            "texts[].text_id",
            "texts[].balloon_id",
            "texts[].normalized",
            "texts[].ocr_raw",
            "texts[].text_validity",
        ],
        "txt.bubble_type": ["balloons[].balloon_id", "balloons[].bubble_class"],
        "chr.emotion_manpu": ["characters[].entity_id", "characters[].emotion"],
        "bun.assemble": ["bundle.graph_edges.text_to_speaker"],
    },
    "ctx.tags": {
        "bun.assemble": ["bundle.panels", "bundle.entities"],
    },
    "chr.pose": {
        "bun.assemble": ["bundle.entities", "bundle.objects", "bundle.object_boxes"],
        "bun.layout": ["objects", "object_boxes"],
    },
    "chr.gaze": {},
    "chr.emotion_manpu": {
        "bun.assemble": ["bundle.entities"],
        "ctx.tags": ["panels[].panel_id", "panels[].general", "characters[].entity_id", "characters[].tags"],
    },
    "rag.page_doc": {
        "txt.ocr": [
            "texts[].text_id",
            "texts[].normalized",
            "texts[].ocr_raw",
            "texts[].text_validity",
            "texts[].panel_id",
            "texts[].balloon_id",
        ],
        "txt.embed": ["page_text"],
        "bun.order": ["panels[].panel_id", "panels[].order", "balloons[].balloon_id", "balloons[].intra_order"],
        "bun.links": ["text_elements[].text_id", "text_elements[].global_reading_order", "graph_edges.text_to_speaker"],
        "ctx.tags": [
            "panels[].general[].tag",
            "panels[].general[].p",
            "panels[].scene.indoor_outdoor",
            "panels[].scene.time_of_day",
            "characters[].tags",
        ],
        "txt.sfx": ["sfx[].normalized", "sfx[].text", "sfx[].gloss"],
        "vlm.page": ["_publish_state", "summary", "claims"],
    },
    "vlm.page": {
        "bun.assemble": ["bundle.panels", "bundle.entities", "bundle.text_elements"],
        "txt.ocr": ["texts"],
        "ctx.tags": ["panels"],
    },
    "cin.depth": {
        "bun.assemble": ["bundle.panels"],
    },
    "cin.transition": {
        "bun.assemble": ["bundle.panels", "bundle.entities", "bundle.text_elements"],
        "vis.siglip2": ["panels[].panel_id", "panels[].slot", "panels[].embedding"],
        "chr.pose": ["characters"],
        "cin.action_lines": ["panels[].panel_id", "panels[].kinetic_energy", "panels[].speedline_score"],
    },
    "qa.vlm_consistency": {
        "vlm.page": ["_feature_id", "claims", "speaker_links", "summary"],
        "ctx.tags": ["panels"],
        "chr.pose": [
            "characters[].entity_id",
            "characters[].c_hand_mean",
            "characters[].hands_free",
            "characters[].hand_object_overlap_evaluated",
        ],
        "chr.emotion_manpu": ["characters[].entity_id", "characters[].emotion"],
        "bun.assemble": ["bundle.entities", "bundle.text_elements", "bundle.panels"],
        "txt.ocr": ["texts"],
    },
    "qa.grounding": {
        "vlm.page": ["claims"],
        "vis.siglip2": ["panels"],
    },
    "seq.coref": {
        "vlm.page": ["claims", "speaker_links"],
        "seq.reid": ["entity_to_cluster"],
        "chr.gaze": ["gaze"],
    },
    "seq.reid": {
        "bun.assemble": ["bundle.entities"],
        "vis.dino": ["entities", "entity_vectors"],
        "vis.siglip2": ["entity_vectors"],
    },
    "seq.scene": {
        "ctx.tags": ["panels"],
        "seq.reid": ["clusters"],
        "txt.ocr": ["texts"],
    },
    "seq.flashback": {
        "seq.scene": ["scenes"],
        "vis.tone_motion": ["panels", "gutter_darkness", "dark_ink_ratio"],
        "txt.ocr": ["texts"],
        "vlm.page": ["summary", "claims", "_publish_state"],
    },
    "seq.mnkg": {
        "seq.reid": ["clusters"],
        "seq.scene": ["scenes"],
        "vlm.page": ["claims", "speaker_links"],
    },
    "seq.memory": {
        "seq.scene": ["scenes"],
        "seq.coref": ["chains"],
        "seq.flashback": ["flashback_scenes"],
    },
}


def schema_has_path(schema: Any, path: str) -> bool:
    """Return True iff dot/bracket path (e.g. `texts[].normalized`) exists in `schema`."""
    if not path:
        return True
    cur = schema
    for raw_part in path.split("."):
        is_list = raw_part.endswith("[]")
        key = raw_part[:-2] if is_list else raw_part
        if not isinstance(cur, dict):
            return False
        if key in cur:
            cur = cur[key]
        elif "*" in cur:
            cur = cur["*"]
        else:
            return False
        if is_list:
            if isinstance(cur, dict) and "[]" in cur:
                cur = cur["[]"]
            elif cur is True:
                return True
            else:
                return False
    return True


def attach_io_contracts(runners: dict[str, Any]) -> None:
    """Attach `.OUTPUT_SCHEMA` and `.INPUT_READS` attributes to every registered stage runner."""
    for stage_key, runner in runners.items():
        cls = runner if isinstance(runner, type) else type(runner)
        out_schema = STAGE_OUTPUT_SCHEMAS.get(stage_key)
        in_reads = STAGE_INPUT_READS.get(stage_key)
        if out_schema is not None:
            cls.OUTPUT_SCHEMA = out_schema
            if not isinstance(runner, type):
                runner.OUTPUT_SCHEMA = out_schema
        if in_reads is not None:
            cls.INPUT_READS = in_reads
            if not isinstance(runner, type):
                runner.INPUT_READS = in_reads


def scan_stage_upstream_reads_ast(
    runner_cls: type[Any],
    known_stage_keys: set[str],
) -> dict[str, set[str]]:
    """AST-scan a stage runner class for `.get("literal")` reads on variables bound from `inputs.get("<stage>")`."""
    try:
        src = textwrap.dedent(inspect.getsource(runner_cls))
    except (OSError, TypeError):
        return {}
    tree = ast.parse(src)
    upstream_vars: dict[str, str] = {}
    reads: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            vname = node.targets[0].id
            for sub in ast.walk(node.value):
                if (
                    isinstance(sub, ast.Call)
                    and isinstance(sub.func, ast.Attribute)
                    and sub.func.attr == "get"
                    and sub.args
                    and isinstance(sub.args[0], ast.Constant)
                    and isinstance(sub.args[0].value, str)
                    and sub.args[0].value in known_stage_keys
                ):
                    upstream_vars[vname] = sub.args[0].value
                    reads.setdefault(sub.args[0].value, set())
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "get"
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            lit = node.args[0].value
            if isinstance(node.func.value, ast.Name) and node.func.value.id in upstream_vars:
                up = upstream_vars[node.func.value.id]
                reads.setdefault(up, set()).add(lit)
            elif lit in known_stage_keys:
                reads.setdefault(lit, set())
    return reads


def validate_stage_io_contracts(
    *,
    stage_registry: Any,
    runners: dict[str, Any],
    output_schemas: dict[str, dict[str, Any]] | None = None,
    input_reads: dict[str, dict[str, list[str]]] | None = None,
) -> list[str]:
    """Validate all inter-stage contracts (a) paths exist in producer schema, (b) registry deps, (c) AST literals."""
    errors: list[str] = []
    specs = {s.key: s for s in stage_registry.list_stages()}
    all_keys = set(specs.keys())

    for skey, spec in sorted(specs.items()):
        runner = runners.get(skey)
        if runner is None:
            errors.append(f"[{skey}] Missing registered stage runner")
            continue
        cls = runner if isinstance(runner, type) else type(runner)
        out_schema = (
            output_schemas[skey]
            if output_schemas is not None and skey in output_schemas
            else getattr(cls, "OUTPUT_SCHEMA", None)
        )
        in_map = (
            input_reads[skey] if input_reads is not None and skey in input_reads else getattr(cls, "INPUT_READS", None)
        )
        if not isinstance(out_schema, dict):
            errors.append(f"[{skey}] Missing OUTPUT_SCHEMA")
        if not isinstance(in_map, dict):
            errors.append(f"[{skey}] Missing INPUT_READS")
            continue

        declared_deps = set(spec.requires) | set(spec.uses)
        for up_key, paths in in_map.items():
            # (b) Every upstream in INPUT_READS must be in requires ∪ uses
            if up_key not in declared_deps:
                errors.append(f"[{skey}] INPUT_READS references '{up_key}' missing from registry requires/uses")
            # (a) Every path in INPUT_READS[up_key] must exist in producer's OUTPUT_SCHEMA
            up_schema = (
                output_schemas.get(up_key)
                if output_schemas is not None
                else getattr(
                    (runners[up_key] if isinstance(runners.get(up_key), type) else type(runners.get(up_key))),
                    "OUTPUT_SCHEMA",
                    None,
                )
            )
            if not isinstance(up_schema, dict):
                errors.append(f"[{skey}] Upstream '{up_key}' missing OUTPUT_SCHEMA")
                continue
            for p in paths:
                if not schema_has_path(up_schema, p):
                    errors.append(f"[{skey}] Orphan read '{up_key}.{p}' does not exist in producer OUTPUT_SCHEMA")

        # (c) AST scan: every literal `.get("key")` on upstream variables must be declared in INPUT_READS
        ast_reads = scan_stage_upstream_reads_ast(cls, all_keys)
        for up_key, fields in ast_reads.items():
            if up_key == skey:
                continue
            if up_key not in declared_deps:
                errors.append(f"[{skey}] AST found undeclared upstream read '{up_key}' not in registry requires/uses")
            declared_paths = in_map.get(up_key) or []
            declared_top = {p.split(".", 1)[0].removesuffix("[]") for p in declared_paths}
            for fld in sorted(fields):
                if fld not in declared_top and not any(
                    p == f"bundle.{fld}" or p.startswith(f"bundle.{fld}.") or p.startswith(f"bundle.{fld}[]")
                    for p in declared_paths
                ):
                    # Allow unwrap alias `.get("bundle")` when `bundle.*` is declared
                    if fld == "bundle" and any(p.startswith("bundle.") for p in declared_paths):
                        continue
                    errors.append(
                        f"[{skey}] AST found undeclared literal key '.get({fld!r})' on upstream '{up_key}' "
                        f"(declared top keys: {sorted(declared_top)})"
                    )
    return errors
