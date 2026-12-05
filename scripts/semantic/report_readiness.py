"""Generate `docs/semantic/readiness-report.md` from live registry, manifests & JUnit XML test results (`AF-09`)."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

TEST_KINDS: tuple[str, ...] = ("U", "C", "I", "P", "M")


@dataclass
class KindStats:
    passed: int = 0
    failed: int = 0
    skipped: int = 0
    skip_reasons: list[str] = field(default_factory=list)

    def format_compact(self, kind: str) -> str:
        if self.failed > 0:
            return f"{kind}:failed({self.failed})"
        if self.passed > 0:
            return f"{kind}:passed({self.passed})"
        if self.skipped > 0:
            reason = self.skip_reasons[0] if self.skip_reasons else "skipped"
            return f"{kind}:skipped({reason})"
        return f"{kind}:none"


@dataclass
class StageTestSummary:
    by_kind: dict[str, KindStats] = field(default_factory=lambda: {k: KindStats() for k in TEST_KINDS})

    @property
    def total_passed(self) -> int:
        return sum(s.passed for s in self.by_kind.values())

    @property
    def total_failed(self) -> int:
        return sum(s.failed for s in self.by_kind.values())

    def has_passed_model_or_pipeline(self) -> bool:
        return self.by_kind["M"].passed > 0 or self.by_kind["P"].passed > 0

    def format_summary(self) -> str:
        return ", ".join(self.by_kind[k].format_compact(k) for k in TEST_KINDS)


def _clean_reason(raw: str) -> str:
    txt = " ".join(str(raw or "").split())
    if len(txt) > 64:
        return txt[:61] + "..."
    return txt or "skipped"


def parse_junit_reports(junit_paths: Iterable[Path]) -> dict[str, StageTestSummary]:
    """Parse JUnit XML files produced with `junit_family = xunit2` into per-stage test summaries."""
    summaries: dict[str, StageTestSummary] = defaultdict(StageTestSummary)

    for raw_path in junit_paths:
        path = Path(raw_path)
        if not path.exists():
            continue
        root = ET.parse(path).getroot()
        for tc in root.iter("testcase"):
            stages: list[str] = []
            test_kind = "U"
            props_el = tc.find("properties")
            if props_el is not None:
                for prop in props_el.findall("property"):
                    pname = prop.attrib.get("name", "")
                    pval = prop.attrib.get("value", "").strip()
                    if pname == "stage" and pval:
                        stages.append(pval)
                    elif pname == "test_kind" and pval in TEST_KINDS:
                        test_kind = pval

            if not stages:
                continue

            failure = tc.find("failure")
            error = tc.find("error")
            skipped = tc.find("skipped")

            for stage_key in stages:
                bucket = summaries[stage_key].by_kind[test_kind]
                if failure is not None or error is not None:
                    bucket.failed += 1
                elif skipped is not None:
                    bucket.skipped += 1
                    reason = _clean_reason(skipped.attrib.get("message") or skipped.text or "skipped")
                    if reason not in bucket.skip_reasons:
                        bucket.skip_reasons.append(reason)
                else:
                    bucket.passed += 1

    return dict(summaries)


def _run_pytest_for_junit(cache_dir: Path) -> list[Path]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    main_xml = cache_dir / "readiness-main-junit.xml"
    model_xml = cache_dir / "readiness-model-junit.xml"

    env = dict(os.environ)
    env["PYTHONPATH"] = str(REPO_ROOT)

    cmds = [
        [
            sys.executable,
            "-m",
            "pytest",
            "backend/tests/semantic",
            "-m",
            "not gpu and not real_library and not real_mongo and not model",
            f"--junitxml={main_xml}",
            "-q",
        ],
        [
            sys.executable,
            "-m",
            "pytest",
            "backend/tests/semantic",
            "-m",
            "model",
            f"--junitxml={model_xml}",
            "-q",
        ],
    ]
    for cmd in cmds:
        proc = subprocess.run(cmd, cwd=str(REPO_ROOT), env=env, capture_output=True, text=True, check=False)
        # Exit code 0 (all pass) or 5 (all skipped) both emit valid JUnit XML; non-zero test failures also emit XML.
        if proc.returncode not in (0, 1, 5):
            raise RuntimeError(f"pytest failed unexpectedly ({proc.returncode}): {proc.stderr or proc.stdout}")
    return [p for p in (main_xml, model_xml) if p.exists()]


def build_readiness_markdown(junit_paths: list[Path] | None = None) -> str:
    from backend.config import settings
    from backend.services.semantic.config import SemanticSettings
    from backend.services.semantic.registry.capabilities import evaluate_all_capabilities
    from backend.services.semantic.registry.model_manager import inspect_local_verified_manifests

    if junit_paths is None:
        junit_paths = _run_pytest_for_junit(REPO_ROOT / ".pytest_cache")

    junit_summary = parse_junit_reports(junit_paths)

    sem = SemanticSettings.from_app_settings(settings)
    verified = inspect_local_verified_manifests(sem)
    records = {
        mk: {
            "model_key": mk,
            "status": "verified",
            "revision": mf.get("revision"),
            "weights_sha256": mf.get("weights_sha256"),
        }
        for mk, mf in verified.items()
    }
    caps = evaluate_all_capabilities(sem_settings=sem, model_records=records)

    lines: list[str] = [
        "# Semantic Feature Extraction — Readiness Report",
        "",
        f"> **Hardware Profile**: `{caps.profile}` · **CUDA**: `{caps.probe.get('cuda')}` · **GPU**: `{caps.probe.get('gpu')}` · **VRAM**: `{caps.probe.get('vram_mb', 0)} MB`",
        f"> **Local Manifests**: `{', '.join(sorted(verified.keys())) or 'none'}`",
        f"> **JUnit Inputs**: `{', '.join(p.name for p in junit_paths) or 'none'}`",
        "",
        "| Stage | Phase | Status | Mode | License | Models | Tests (U/C/I/P/M) | Gate / Honest Reason |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for st in caps.stages:
        models_str = ", ".join(f"{m.model_key}({m.status})" for m in st.models) if st.models else "—"
        summary = junit_summary.get(st.key, StageTestSummary())
        tests_col = summary.format_summary()

        flags: list[str] = []
        if st.status == "ready":
            if st.models and not summary.has_passed_model_or_pipeline():
                flags.append("UNVERIFIED_BY_TEST")
            elif not st.models and summary.total_passed == 0:
                flags.append("UNVERIFIED_BY_TEST")
        if summary.total_failed > 0:
            flags.append("TEST_FAILED")

        reasons = list(st.reasons or [])
        if flags:
            gate_note = "; ".join(flags + reasons)
        elif reasons:
            gate_note = "; ".join(reasons)
        elif st.status == "ready":
            if summary.has_passed_model_or_pipeline():
                gate_note = "JUnit M/P passed"
            else:
                gate_note = "CPU/rule JUnit passed (no M/P)"
        else:
            gate_note = "Fallback / unavailable"

        lines.append(
            f"| `{st.key}` | P{st.phase} | `{st.status}` | `{st.mode or '—'}` | `{st.license_class}` | {models_str} | {tests_col} | {gate_note} |"
        )
    lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate honest JUnit-backed 41-stage readiness report")
    parser.add_argument("--out", type=str, default="docs/semantic/readiness-report.md")
    parser.add_argument(
        "--junit-xml",
        action="append",
        dest="junit_xml",
        default=None,
        help="Path to JUnit XML file (repeatable). If omitted, runs pytest into .pytest_cache.",
    )
    args = parser.parse_args(argv)
    junit_paths = (
        [Path(p) if Path(p).is_absolute() else REPO_ROOT / p for p in args.junit_xml] if args.junit_xml else None
    )
    out_path = REPO_ROOT / args.out
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(build_readiness_markdown(junit_paths=junit_paths), encoding="utf-8")
    print(f"Wrote readiness report -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
