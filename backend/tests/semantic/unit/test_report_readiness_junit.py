"""Unit tests for JUnit-driven honest readiness reporting (`AF-09`)."""

from __future__ import annotations

import inspect
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from scripts.semantic import report_readiness


class ReportReadinessJUnitTests(unittest.TestCase):
    def test_no_hardcoded_verified_sets_in_script(self) -> None:
        src = inspect.getsource(report_readiness)
        self.assertNotIn("real_model_verified_stages", src)
        self.assertNotIn("Verified ", src)

    def test_parses_junit_skipped_vs_passed_and_flags_unverified_ready_stage(self) -> None:
        junit_xml = """<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="pytest" tests="4" failures="0" errors="0" skipped="1">
    <testcase classname="tests.model.test_ctx_tags_model" name="test_real_wd" time="0.01">
      <properties>
        <property name="stage" value="ctx.tags"/>
        <property name="test_kind" value="M"/>
      </properties>
      <skipped message="MODEL_NOT_INSTALLED: wd_swinv2_v3">skipped</skipped>
    </testcase>
    <testcase classname="tests.unit.test_wd_preproc_contract" name="test_preproc" time="0.01">
      <properties>
        <property name="stage" value="ctx.tags"/>
        <property name="test_kind" value="C"/>
      </properties>
    </testcase>
    <testcase classname="tests.unit.test_chr_stages" name="test_chr_pose_real" time="0.10">
      <properties>
        <property name="stage" value="chr.pose"/>
        <property name="test_kind" value="M"/>
      </properties>
    </testcase>
    <testcase classname="tests.unit.test_cur_t1_stats" name="test_stats_ok" time="0.02">
      <properties>
        <property name="stage" value="cur.t1_stats"/>
        <property name="test_kind" value="U"/>
      </properties>
    </testcase>
  </testsuite>
</testsuites>
"""
        fake_caps = SimpleNamespace(
            profile="gpu6",
            probe={"cuda": True, "gpu": "GTX 1660 Ti", "vram_mb": 6144},
            stages=[
                SimpleNamespace(
                    key="ctx.tags",
                    phase=3,
                    status="ready",
                    mode="model",
                    license_class="permissive",
                    models=[SimpleNamespace(model_key="wd_swinv2_v3", status="verified")],
                    reasons=[],
                ),
                SimpleNamespace(
                    key="chr.pose",
                    phase=3,
                    status="ready",
                    mode="model",
                    license_class="permissive",
                    models=[SimpleNamespace(model_key="dwpose_onnx", status="verified")],
                    reasons=[],
                ),
                SimpleNamespace(
                    key="cur.t1_stats",
                    phase=1,
                    status="ready",
                    mode="exact",
                    license_class="none",
                    models=[],
                    reasons=[],
                ),
            ],
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            xml_path = Path(tmpdir) / "junit.xml"
            xml_path.write_text(junit_xml, encoding="utf-8")

            with (
                patch(
                    "backend.services.semantic.registry.capabilities.evaluate_all_capabilities",
                    return_value=fake_caps,
                ),
                patch(
                    "backend.services.semantic.registry.model_manager.inspect_local_verified_manifests",
                    return_value={"wd_swinv2_v3": {"revision": "r1"}, "dwpose_onnx": {"revision": "r1"}},
                ),
            ):
                md = report_readiness.build_readiness_markdown(junit_paths=[xml_path])

        ctx_line = [ln for ln in md.splitlines() if "`ctx.tags`" in ln][0]
        pose_line = [ln for ln in md.splitlines() if "`chr.pose`" in ln][0]
        stats_line = [ln for ln in md.splitlines() if "`cur.t1_stats`" in ln][0]

        self.assertIn("C:passed(1)", ctx_line)
        self.assertIn("M:skipped(MODEL_NOT_INSTALLED: wd_swinv2_v3)", ctx_line)
        self.assertIn("UNVERIFIED_BY_TEST", ctx_line)

        self.assertIn("M:passed(1)", pose_line)
        self.assertNotIn("UNVERIFIED_BY_TEST", pose_line)

        self.assertIn("U:passed(1)", stats_line)
        self.assertIn("M:none", stats_line)
        self.assertNotIn("UNVERIFIED_BY_TEST", stats_line)
