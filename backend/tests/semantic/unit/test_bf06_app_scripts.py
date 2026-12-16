"""TDD tests for BF-06: safe PID/StartTime identity validation & port/graceful checks in start/stop scripts."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[4]
START_SCRIPT = REPO_ROOT / "scripts" / "start_app.ps1"
STOP_SCRIPT = REPO_ROOT / "scripts" / "stop_app.ps1"


def _query_win_proc_identity(pid: int) -> tuple[str, str]:
    cmd = (
        f"$p = Get-Process -Id {pid} -ErrorAction Stop; "
        "$obj = @{ name = $p.ProcessName; start_time_utc = $p.StartTime.ToUniversalTime().ToString('o') }; "
        "$obj | ConvertTo-Json -Compress"
    )
    res = subprocess.run(
        ["powershell", "-NoProfile", "-Command", cmd],
        capture_output=True,
        text=True,
        timeout=15,
        check=True,
    )
    data = json.loads(res.stdout.strip())
    return str(data["name"]), str(data["start_time_utc"])


@pytest.mark.skipif(os.name != "nt", reason="PowerShell scripts target Windows hosts")
class AppScriptsTests(unittest.TestCase):
    def test_stop_app_does_not_kill_recycled_pid_with_mismatched_identity(self) -> None:
        assert "$PidFile" in STOP_SCRIPT.read_text(encoding="utf-8"), (
            "stop_app.ps1 must support -PidFile before running test"
        )
        dummy = subprocess.Popen(
            ["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 30"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            with tempfile.TemporaryDirectory() as tmp:
                pid_file = Path(tmp) / "app-pids.json"
                pid_file.write_text(
                    json.dumps(
                        {
                            "schema_version": 2,
                            "services": {
                                "backend": {
                                    "pid": dummy.pid,
                                    "name": "python",
                                    "start_time_utc": "2020-01-01T00:00:00Z",
                                }
                            },
                        }
                    ),
                    encoding="utf-8",
                )
                res = subprocess.run(
                    [
                        "powershell",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                        str(STOP_SCRIPT),
                        "-PidFile",
                        str(pid_file),
                        "-DrainTimeoutSec",
                        "1",
                        "-SkipInfraCleanup",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertEqual(res.returncode, 0, msg=res.stdout + "\n" + res.stderr)
                self.assertIsNone(dummy.poll(), msg="Recycled/mismatched PID process MUST NOT be killed!")
                self.assertIn("SKIP", res.stdout)
        finally:
            if dummy.poll() is None:
                dummy.kill()
                dummy.wait(timeout=5)

    def test_stop_app_stops_matching_python_process_only(self) -> None:
        assert "$PidFile" in STOP_SCRIPT.read_text(encoding="utf-8"), (
            "stop_app.ps1 must support -PidFile before running test"
        )
        py_proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        unrelated = subprocess.Popen(
            ["powershell", "-NoProfile", "-Command", "Start-Sleep -Seconds 30"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            py_name, py_start = _query_win_proc_identity(py_proc.pid)
            with tempfile.TemporaryDirectory() as tmp:
                pid_file = Path(tmp) / "app-pids.json"
                pid_file.write_text(
                    json.dumps(
                        {
                            "schema_version": 2,
                            "services": {
                                "semantic_worker": {
                                    "pid": py_proc.pid,
                                    "name": py_name,
                                    "start_time_utc": py_start,
                                },
                                "frontend": {
                                    "pid": unrelated.pid,
                                    "name": "node",
                                    "start_time_utc": "2020-01-01T00:00:00Z",
                                },
                            },
                        }
                    ),
                    encoding="utf-8",
                )
                res = subprocess.run(
                    [
                        "powershell",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                        str(STOP_SCRIPT),
                        "-PidFile",
                        str(pid_file),
                        "-DrainTimeoutSec",
                        "1",
                        "-SkipInfraCleanup",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertEqual(res.returncode, 0, msg=res.stdout + "\n" + res.stderr)
                self.assertIsNotNone(py_proc.poll(), msg="Matching worker PID should be stopped")
                self.assertIsNone(unrelated.poll(), msg="Mismatched unrelated PID must stay alive")
                self.assertFalse(pid_file.exists())
        finally:
            for p in (py_proc, unrelated):
                if p.poll() is None:
                    p.kill()
                    p.wait(timeout=5)

    def test_start_app_refuses_when_pid_file_points_to_live_matching_process(self) -> None:
        start_src = START_SCRIPT.read_text(encoding="utf-8")
        assert "$PidFile" in start_src and "$CheckOnly" in start_src, (
            "start_app.ps1 must support -PidFile and -CheckOnly before running test"
        )
        py_proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(30)"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            py_name, py_start = _query_win_proc_identity(py_proc.pid)
            with tempfile.TemporaryDirectory() as tmp:
                pid_file = Path(tmp) / "app-pids.json"
                initial_payload = json.dumps(
                    {
                        "schema_version": 2,
                        "services": {
                            "backend": {
                                "pid": py_proc.pid,
                                "name": py_name,
                                "start_time_utc": py_start,
                            }
                        },
                    }
                )
                pid_file.write_text(initial_payload, encoding="utf-8")
                res = subprocess.run(
                    [
                        "powershell",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                        str(START_SCRIPT),
                        "-PidFile",
                        str(pid_file),
                        "-BackendPort",
                        "18991",
                        "-FrontendPort",
                        "18992",
                        "-CheckOnly",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertNotEqual(res.returncode, 0)
                self.assertEqual(pid_file.read_text(encoding="utf-8"), initial_payload)
        finally:
            if py_proc.poll() is None:
                py_proc.kill()
                py_proc.wait(timeout=5)

    def test_start_app_refuses_when_port_already_in_use(self) -> None:
        start_src = START_SCRIPT.read_text(encoding="utf-8")
        assert "$PidFile" in start_src and "$CheckOnly" in start_src, (
            "start_app.ps1 must support -PidFile and -CheckOnly before running test"
        )
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        sock.listen(1)
        bound_port = sock.getsockname()[1]
        try:
            with tempfile.TemporaryDirectory() as tmp:
                pid_file = Path(tmp) / "missing-pids.json"
                res = subprocess.run(
                    [
                        "powershell",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                        str(START_SCRIPT),
                        "-PidFile",
                        str(pid_file),
                        "-BackendPort",
                        str(bound_port),
                        "-FrontendPort",
                        "18999",
                        "-CheckOnly",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertNotEqual(res.returncode, 0)
                self.assertIn(str(bound_port), res.stdout + res.stderr)
        finally:
            sock.close()
