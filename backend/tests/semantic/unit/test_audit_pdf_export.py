"""Unit tests for Semantic AI Audit PDF & feature bundle generator (`audit_pdf.py`)."""

from __future__ import annotations

import io
import unittest
import zipfile

from PIL import Image

from backend.services.semantic.export.audit_pdf import (
    AuditPdfOptions,
    _bbox_to_viewbox,
    _point_to_viewbox,
    build_ai_audit_prompt_markdown,
    build_audit_zip_bytes,
    render_audit_html,
    render_audit_pdf_bytes,
)


def _tiny_png_bytes(w: int = 100, h: int = 140, color: tuple[int, int, int] = (240, 240, 240)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), color=color).save(buf, format="PNG")
    return buf.getvalue()


def _sample_record(
    *,
    page_uid: str = "8a567a18-a0d0-4dfc-9bae-862aff98d2a6",
    coords: str = "normalized",
) -> dict:
    return {
        "schema": "sf-page-record/1",
        "coords": coords,
        "page": {
            "page_uid": page_uid,
            "manga_id": "m-psyren",
            "chapter_id": "c-2",
            "page_number": 26,
            "content_sha256": "a" * 64,
            "width": 831,
            "height": 1200,
            "image_url": f"/api/semantic/pages/{page_uid}/image",
        },
        "curation": {
            "status": "ELIGIBLE",
            "effective_status": "ELIGIBLE",
            "eligibility_source": "computed",
            "flags": ["has_text"],
            "reasons": [],
        },
        "bundle": {
            "schema": "sf-page-bundle/1",
            "page_uid": page_uid,
            "reading_direction": "rtl",
            "is_double_spread": False,
            "geometry": {"orig_w": 831, "orig_h": 1200},
            "assets": {"text_mask": {"sha256": "b" * 64}},
            "layer_urls": {"text_mask": f"/api/semantic/pages/{page_uid}/layers/text_mask"},
            "panels": [
                {
                    "panel_id": "p1",
                    "order": 0,
                    "bbox": [0.05, 0.05, 0.95, 0.4],
                    "flags": {"bleed": False, "borderless": False, "frame_broken": False},
                    "artistic_signals": {
                        "dark_ink_ratio": 0.12,
                        "screentone_coverage_ratio": 0.08,
                        "line_complexity_density": 0.06,
                        "white_space_ratio": 0.51,
                    },
                    "q": {"raw_conf": 0.97},
                },
            ],
            "balloons": [
                {
                    "balloon_id": "b1",
                    "panel_id": "p1",
                    "bbox": [0.5, 0.08, 0.8, 0.2],
                    "polygon": [[0.5, 0.08], [0.8, 0.08], [0.8, 0.2], [0.5, 0.2]],
                    "tail_tip": [0.52, 0.23],
                    "bubble_class": "SHOUT",
                }
            ],
            "text_elements": [
                {
                    "text_id": "t1",
                    "panel_id": "p1",
                    "balloon_id": "b1",
                    "bbox": [0.53, 0.1, 0.77, 0.18],
                    "layer_type": "speech_balloon",
                    "is_essential_text": True,
                    "ocr_raw": "W-WHAT IST THIS",
                    "normalized": "W-WHAT IS THIS",
                    "lang": "en",
                    "script": "latin",
                    "global_reading_order": 0,
                    "intra_panel_order": 0,
                },
                {
                    "text_id": "t2",
                    "panel_id": "p1",
                    "balloon_id": None,
                    "bbox": [0.1, 0.1, 0.2, 0.16],
                    "layer_type": "sfx",
                    "is_essential_text": False,
                    "ocr_raw": "EEK!",
                    "normalized": "EEK!",
                    "lang": "en",
                    "script": "latin",
                    "global_reading_order": 1,
                    "intra_panel_order": 1,
                },
            ],
            "entities": [
                {
                    "entity_id": "face_0",
                    "kind": "face",
                    "bbox": [0.3, 0.12, 0.45, 0.28],
                    "conf": 0.94,
                    "panel_id": "p1",
                },
                {
                    "entity_id": "body_0",
                    "kind": "body",
                    "bbox": [0.22, 0.1, 0.52, 0.39],
                    "conf": 0.91,
                    "panel_id": "p1",
                },
            ],
            "graph_edges": {
                "panel_dag": [],
                "text_to_panel": [{"text_id": "t1", "panel_id": "p1", "score": 0.99}],
                "text_to_balloon": [{"text_id": "t1", "balloon_id": "b1", "score": 0.98}],
                "text_to_tail": [{"text_id": "t1", "tail_tip": [0.52, 0.23]}],
                "text_to_speaker": [
                    {
                        "text_id": "t1",
                        "speaker_entity_id": "face_0",
                        "method": "tail_tip_v1",
                        "score": 0.88,
                        "ambiguous": False,
                    }
                ],
            },
            "missing_components": [],
            "component_modes": {"layout": "model", "faces": "model", "bodies": "model", "tails": "heuristic"},
        },
        "features": {
            "txt.ocr": {
                "feature_id": "f1",
                "mode": "model",
                "stage_version": "1.0.0",
                "is_stale": False,
                "q_summary": {"qa_gate_tier": "T0_UNCALIBRATED"},
                "payload": {
                    "texts": [
                        {
                            "text_id": "t1",
                            "role": "speech",
                            "text_validity": "valid",
                            "ocr_raw": "W-WHAT IST THIS",
                            "normalized": "W-WHAT IS THIS",
                            "lang": "en",
                            "confidence": 0.86,
                        },
                        {
                            "text_id": "t2",
                            "role": "sfx",
                            "text_validity": "low_plausibility",
                            "ocr_raw": "EEK!",
                            "normalized": "EEK!",
                            "lang": "en",
                            "confidence": 0.72,
                        },
                    ]
                },
            },
            "txt.bubble_type": {
                "feature_id": "f2",
                "mode": "heuristic",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {"balloons": [{"balloon_id": "b1", "bubble_class": "SHOUT", "probs": {"SHOUT": 0.82}}]},
            },
            "txt.sfx": {
                "feature_id": "f3",
                "mode": "tier1_2",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "sfx": [
                        {
                            "text_id": "t2",
                            "text": "EEK!",
                            "root": "EEK",
                            "intensity": 0.78,
                            "confidence": 0.91,
                        }
                    ]
                },
            },
            "txt.affect": {
                "feature_id": "f4",
                "mode": "rules",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "utterances": [{"text_id": "t1", "valence": -0.2, "arousal": 0.8, "speech_act": "question"}]
                },
            },
            "chr.emotion_manpu": {
                "feature_id": "f5",
                "mode": "zero_shot",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "characters": [
                        {
                            "entity_id": "face_0",
                            "panel_id": "p1",
                            "emotion": {"top_class": "surprised", "probs": {"surprised": 0.71, "angry": 0.14}},
                            "manpu": [{"symbol": "sweat_drop", "p": 0.7042, "source": "tag"}],
                        }
                    ]
                },
            },
            "chr.pose": {
                "feature_id": "f6",
                "mode": "model",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "characters": [
                        {
                            "entity_id": "body_0",
                            "panel_id": "p1",
                            "pose_summary": {
                                "keypoint_count": 133,
                                "visible_keypoints": 92,
                                "hands_free": True,
                                "chibi_prob": 0.04,
                            },
                        }
                    ]
                },
            },
            "cin.shot_angle": {
                "feature_id": "f7",
                "mode": "heuristic",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "panels": [{"panel_id": "p1", "shot_scale": "MS", "camera_angle": "low", "is_dutch": True}]
                },
            },
            "cin.action_lines": {
                "feature_id": "f8",
                "mode": "exact",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "panels": [
                        {"panel_id": "p1", "line_class": "speed_lines", "speedline_score": 0.65, "kinetic_energy": 0.9}
                    ]
                },
            },
            "cin.depth": {
                "feature_id": "f9",
                "mode": "model",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "panels": [
                        {
                            "panel_id": "p1",
                            "foreground_ratio": 0.35,
                            "midground_ratio": 0.45,
                            "background_ratio": 0.2,
                            "layer_separation_score": 0.61,
                        }
                    ]
                },
            },
            "cin.pacing": {
                "feature_id": "f10",
                "mode": "proposed_formula",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "pps": 0.56,
                    "predicted_view_seconds": 8.4,
                    "time_dilation_proxy": 2.3,
                    "components": {"z_panels": 0.5, "z_action": 0.9},
                },
            },
            "ctx.tags": {
                "feature_id": "f11",
                "mode": "model",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "panels": [
                        {
                            "panel_id": "p1",
                            "general": [
                                {"tag": "monochrome", "p": 0.97},
                                {"tag": "greyscale", "p": 0.95},
                                {"tag": "shocked", "p": 0.8},
                            ],
                        }
                    ]
                },
            },
            "rag.page_doc": {
                "feature_id": "f12",
                "mode": "compose",
                "stage_version": "1.0.0",
                "is_stale": True,
                "stale_reason": "upstream_changed:txt.ocr",
                "payload": {"doc_text": "[DIALOGUE]\n[face_0] W-WHAT IS THIS\n\n[SFX]\nEEK!"},
            },
            "seq.reid": {
                "feature_id": "f13",
                "mode": "model",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {
                    "chapter_cluster_count": 3,
                    "entity_to_cluster": {f"{page_uid}:face_0": "C1"},
                    "clusters": [{"cluster_id": "C1", "page_uids": [page_uid], "member_count": 4}],
                },
            },
            "seq.scene": {
                "feature_id": "f14",
                "mode": "heuristic",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {"chapter_scene_count": 2, "scenes": [{"scene_id": "S1", "page_uids": [page_uid]}]},
            },
            "seq.flashback": {
                "feature_id": "f15",
                "mode": "heuristic",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {"is_flashback": False, "flashback_pages": []},
            },
            "seq.mnkg": {
                "feature_id": "f16",
                "mode": "compose",
                "stage_version": "1.0.0",
                "is_stale": False,
                "payload": {"chapter_node_count": 12, "chapter_edge_count": 18, "nodes": [], "edges": []},
            },
        },
        "vectors": {},
        "provenance": {
            "models": [{"model_key": "manga109_yolo", "weights_sha256": "deadbeef" * 8, "license_class": "permissive"}],
            "stage_versions": {"txt.ocr": "1.0.0", "rag.page_doc": "1.0.0"},
            "jobs": ["job-1"],
            "generated_at": "2026-12-30T14:00:00Z",
            "git_commit": "abc1234",
        },
    }


class AuditPdfExportUnitTests(unittest.IsolatedAsyncioTestCase):
    def test_coord_conversion_for_all_three_modes(self) -> None:
        self.assertEqual(_bbox_to_viewbox([0.1, 0.2, 0.5, 0.8], "normalized", 800, 1200), (80.0, 240.0, 400.0, 960.0))
        self.assertEqual(_bbox_to_viewbox([80, 240, 400, 960], "pixel", 800, 1200), (80.0, 240.0, 400.0, 960.0))
        self.assertEqual(_bbox_to_viewbox([100, 200, 500, 800], "lmm_1000", 800, 1200), (80.0, 240.0, 400.0, 960.0))

        self.assertEqual(_point_to_viewbox([0.5, 0.25], "normalized", 800, 1200), (400.0, 300.0))
        self.assertEqual(_point_to_viewbox([400, 300], "pixel", 800, 1200), (400.0, 300.0))
        self.assertEqual(_point_to_viewbox([500, 250], "lmm_1000", 800, 1200), (400.0, 300.0))

    def test_render_audit_html_completeness_and_no_object_key_leak(self) -> None:
        rec = _sample_record()
        puid = rec["page"]["page_uid"]
        # Inject an internal secret key in raw bundle to ensure it never leaks
        rec["bundle"]["assets"]["text_mask"]["key"] = "pages/secret_bucket_path/026.png"

        dq_report = {
            "schema": "sf-dq-report/2",
            "record_count": 1,
            "summary": {"pass": 18, "warn": 1, "fail": 1, "total": 20, "overall_status": "FAIL"},
            "results": [
                {
                    "code": "DQ-05",
                    "title": "EN space ratio",
                    "value": 0.72,
                    "status": "FAIL",
                    "detail": "Tách từ lỗi",
                    "remediation": "Kiểm tra wordninja",
                },
                {
                    "code": "DQ-17",
                    "title": "Low plausibility",
                    "value": 0.12,
                    "status": "WARN",
                    "detail": "SFX cần phân loại",
                    "remediation": "Phân loại SFX",
                },
            ],
            "baseline_export_id": "exp-prev",
            "baseline_diff": [{"code": "DQ-05", "prev_status": "FAIL", "curr_status": "FAIL", "delta": -0.02}],
        }

        html = render_audit_html(
            [rec],
            page_images={puid: _tiny_png_bytes(200, 280)},
            page_layers={puid: {"text_mask": _tiny_png_bytes(100, 140)}},
            manga_titles_by_id={"m-psyren": "Psyren"},
            chapter_numbers_by_id={"c-2": "2"},
            export_id="exp-test123",
            source_label="Psyren Ch.2",
            manga_titles=["Psyren"],
            coords="normalized",
            compact=False,
            dq_report=dq_report,
            options=AuditPdfOptions(include_layer_strips=True, include_original=True),
        )

        # Core metadata, overlay SVG elements, tables, RAG doc, sequence overview, DQ gate
        for expected in [
            "exp-test123",
            "Psyren",
            "Ch.2",
            puid,
            'viewBox="0 0 831 1200"',
            "#1",
            "p1",
            "b1",
            "<polygon",
            "<circle",
            "W-WHAT IST THIS",
            "W-WHAT IS THIS",
            "EEK!",
            "tail_tip_v1",
            "face_0",
            "body_0",
            "surprised",
            "speed_lines",
            "monochrome",
            "[DIALOGUE]",
            "DQ-05",
            "DQ-17",
            "Tổng quan cấp chương",
            "text_mask",
            "manga109_yolo",
        ]:
            self.assertIn(expected, html, f"Missing expected content: {expected}")

        # Zero MinIO secret object_key leakage
        self.assertNotIn("pages/secret_bucket_path/026.png", html)

    def test_build_ai_audit_prompt_markdown_includes_legend_checklist_and_dq(self) -> None:
        md = build_ai_audit_prompt_markdown(
            export_id="exp-abc",
            source_label="Psyren Ch.2",
            manga_titles=["Psyren"],
            record_count=25,
            rendered_pages=25,
            coords="lmm_1000",
            compact=True,
            dq_report={
                "summary": {"pass": 18, "warn": 1, "fail": 1, "total": 20, "overall_status": "FAIL"},
                "results": [
                    {
                        "code": "DQ-18",
                        "title": "Glued contractions",
                        "value": 0.08,
                        "status": "FAIL",
                        "detail": "DON'TYOU",
                        "remediation": "Tách từ rút gọn",
                    }
                ],
            },
            attached_files=["audit_report.pdf", "records.jsonl", "dq_report.json", "manifest.json"],
        )
        for token in [
            "audit_report.pdf",
            "records.jsonl",
            "#f97316",
            "#0ea5e9",
            "#22c55e",
            "#a855f7",
            "DQ-18",
            "lmm_1000",
            "bun.layout",
            "txt.ocr",
            "rag.page_doc",
        ]:
            self.assertIn(token, md)

    async def test_render_audit_pdf_pillow_fallback_and_missing_images(self) -> None:
        rec = _sample_record()
        pdf_bytes, engine = await render_audit_pdf_bytes(
            "<html><body>ignored in pillow mode</body></html>",
            [rec],
            page_images={},  # Missing image must not crash
            manga_titles_by_id={"m-psyren": "Psyren"},
            chapter_numbers_by_id={"c-2": "2"},
            export_id="exp-pillow",
            source_label="Unit Test",
            manga_titles=["Psyren"],
            coords="normalized",
            dq_report=None,
            options=AuditPdfOptions(render_engine="pillow"),
        )
        self.assertEqual(engine, "pillow_fallback")
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertGreater(len(pdf_bytes), 2000)

    def test_build_audit_zip_bytes_deterministic_and_readable(self) -> None:
        zbytes = build_audit_zip_bytes(
            {
                "audit_report.pdf": b"%PDF-1.4\nfake",
                "ai_audit_prompt.md": "# Audit\n".encode("utf-8"),
            }
        )
        self.assertTrue(zbytes.startswith(b"PK"))
        with zipfile.ZipFile(io.BytesIO(zbytes), "r") as zf:
            names = sorted(zf.namelist())
            self.assertEqual(names, ["ai_audit_prompt.md", "audit_report.pdf"])
            self.assertEqual(zf.read("audit_report.pdf"), b"%PDF-1.4\nfake")

    def test_format_page_file_stem_natural_sorting(self) -> None:
        from backend.services.semantic.export.audit_pdf import format_page_file_stem

        self.assertEqual(format_page_file_stem("2", 26, "8a567a18-a0d0-4dfc"), "ch002_p026_8a567a18")
        self.assertEqual(format_page_file_stem("12.5", 3, "abcdef12-9999"), "ch012_5_p003_abcdef12")
        self.assertEqual(format_page_file_stem("Oneshot", 1, "11112222-3333"), "chOneshot_p001_11112222")
        self.assertEqual(format_page_file_stem("", 7, "deadbeef"), "ch000_p007_deadbeef")

    def test_render_annotated_overlay_bytes_all_modes_and_missing_image(self) -> None:
        from backend.services.semantic.export.audit_pdf import render_annotated_overlay_bytes

        raw_png = _tiny_png_bytes(400, 600)
        for mode in ("normalized", "pixel", "lmm_1000"):
            rec = _sample_record(coords=mode)
            out = render_annotated_overlay_bytes(raw_png, rec, coords_mode=mode)
            self.assertTrue(out.startswith(b"\x89PNG"), f"Expected PNG for mode {mode}")
            with Image.open(io.BytesIO(out)) as im:
                self.assertEqual(im.size, (400, 600))

        # Missing base image should render cleanly onto a fallback canvas
        out_missing = render_annotated_overlay_bytes(None, _sample_record(), coords_mode="normalized")
        self.assertTrue(out_missing.startswith(b"\x89PNG"))
        with Image.open(io.BytesIO(out_missing)) as im:
            self.assertEqual(im.size, (831, 1200))

    async def test_build_dataset_audit_artifacts_with_bulk_images_and_no_pdf(self) -> None:
        from unittest.mock import AsyncMock, MagicMock

        from backend.services.semantic.export.audit_pdf import SemanticAuditPdfService

        rec = _sample_record()
        fake_db = MagicMock()
        fake_db.mangas = None
        fake_db.chapters = None
        fake_rec_svc = MagicMock()
        fake_rec_svc.get_page_image_bytes = AsyncMock(return_value=(_tiny_png_bytes(200, 300), "image/png"))
        fake_rec_svc.get_page_layer_bytes = AsyncMock(return_value=(_tiny_png_bytes(200, 300), "image/png"))

        svc = SemanticAuditPdfService(fake_db, fake_rec_svc)
        bundle = await svc.build_dataset_audit_artifacts(
            [rec],
            export_id="exp-bulk",
            source_label="Psyren Ch.2",
            manga_titles=["Psyren"],
            coords="normalized",
            compact=True,
            dq_report=None,
            options=AuditPdfOptions(
                include_layer_strips=True,
                include_page_images=True,
                include_pdf=False,
                render_engine="pillow",
            ),
        )
        self.assertIsNone(bundle.pdf_bytes)
        self.assertIsNone(bundle.engine_used)
        self.assertEqual(bundle.rendered_pages, 0)
        self.assertGreaterEqual(bundle.image_files_count, 3)  # original + overlay + layer
        keys = set(bundle.extra_zip_files.keys())
        self.assertTrue(any(k.startswith("images/original/") and k.endswith(".png") for k in keys))
        self.assertTrue(any(k.startswith("images/overlay/") and k.endswith("_overlay.png") for k in keys))
        self.assertTrue(any(k.startswith("images/layers/") and "text_mask" in k for k in keys))
        self.assertTrue(any(k.startswith("pages_json/") and k.endswith(".json") for k in keys))

    async def test_export_progress_registry_and_tracker_lifecycle(self) -> None:
        from backend.services.semantic.export.progress import get_export_progress_registry
        from backend.services.semantic.orchestrator.events import get_event_broker

        registry = get_export_progress_registry()
        registry.clear()
        broker = get_event_broker()

        tracker = registry.start_operation(
            operation_id="op-unit-1",
            kind="dataset_export",
            title="Kiểm định Test Manga",
            total=10,
            unit="trang",
        )
        active = registry.list_active()
        self.assertEqual(len(active), 1)
        self.assertEqual(active[0]["operation_id"], "op-unit-1")
        self.assertEqual(active[0]["state"], "running")

        await tracker.update(
            phase="media",
            step_label="Đang tải ảnh gốc & lớp ảnh phụ",
            progress_pct=45,
            current=5,
            total=10,
            detail="5/10 trang",
        )
        mid = registry.get_operation("op-unit-1")
        self.assertIsNotNone(mid)
        assert mid is not None
        self.assertEqual(mid["phase"], "media")
        self.assertEqual(mid["progress_pct"], 45)
        self.assertEqual(mid["current"], 5)
        self.assertEqual(mid["total"], 10)
        self.assertEqual(mid["step_label"], "Đang tải ảnh gốc & lớp ảnh phụ")

        await tracker.complete(
            message="Hoàn tất đóng gói op-unit-1",
            export_id="exp-unit-1",
            total_bytes=123456,
        )
        self.assertEqual(registry.list_active(), [])
        done = registry.get_operation("op-unit-1")
        self.assertIsNotNone(done)
        assert done is not None
        self.assertEqual(done["state"], "completed")
        self.assertEqual(done["progress_pct"], 100)
        self.assertEqual(done["export_id"], "exp-unit-1")
        self.assertEqual(done["total_bytes"], 123456)

        recent = await broker.get_recent_activity(limit=50)
        op_events = [e for e in recent if e.get("source") == "export" and e.get("run_id") == "op-unit-1"]
        self.assertGreaterEqual(len(op_events), 2)
        self.assertEqual(op_events[0]["phase"], "media")
        self.assertEqual(op_events[-1]["phase"], "done")

        # Failure path removes from active list and records error
        fail_tracker = registry.start_operation(
            operation_id="op-unit-fail",
            kind="single_page_pdf",
            title="PDF lỗi",
            total=1,
            unit="trang",
        )
        self.assertEqual(len(registry.list_active()), 1)
        await fail_tracker.fail(message="Lỗi kết xuất", error="boom")
        self.assertEqual(registry.list_active(), [])
        failed = registry.get_operation("op-unit-fail")
        self.assertIsNotNone(failed)
        assert failed is not None
        self.assertEqual(failed["state"], "failed")
        self.assertEqual(failed["error"], "boom")
        registry.clear()
