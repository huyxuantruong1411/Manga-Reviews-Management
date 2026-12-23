"""Tests for read-only Analytics Lab Arrow delivery router and security guards."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.routers.analytics_lab import ARROW_MEDIA_TYPE
from backend.routers.analytics_lab import router as analytics_lab_router


def _build_test_client(monkeypatch: pytest.MonkeyPatch, analytics_home: Path) -> TestClient:
    monkeypatch.setenv("ANALYTICS_HOME", str(analytics_home))
    app = FastAPI()
    app.include_router(analytics_lab_router)
    return TestClient(app)


def _seed_release(home: Path, release_id: str = "rel-test-1") -> bytes:
    rel_dir = home / "releases" / release_id
    arrow_dir = rel_dir / "arrow"
    arrow_dir.mkdir(parents=True, exist_ok=True)
    payload = b"ARROW_IPC_STREAM_MOCK_BYTES"
    arrow_file = arrow_dir / "gld_taste_calibration.arrow"
    arrow_file.write_bytes(payload)
    sha = hashlib.sha256(payload).hexdigest()

    manifest = {
        "release_id": release_id,
        "snapshot_date": "2026-11-28",
        "status": "published",
        "datasets": {
            "gld_taste_calibration": {
                "name": "gld_taste_calibration",
                "enabled": True,
                "relative_path": "arrow/gld_taste_calibration.arrow",
                "rows": 10,
                "bytes": len(payload),
                "sha256": sha,
                "mime_type": ARROW_MEDIA_TYPE,
            },
            "gld_disabled_mart": {
                "name": "gld_disabled_mart",
                "enabled": False,
                "relative_path": "arrow/gld_disabled_mart.arrow",
            },
            "gld_traversal_mart": {
                "name": "gld_traversal_mart",
                "enabled": True,
                "relative_path": "arrow/../../secret.txt",
            },
        },
    }
    (rel_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    (home / "releases" / "current_release.json").write_text(
        json.dumps({"release_id": release_id, "snapshot_date": "2026-11-28"}),
        encoding="utf-8",
    )
    return payload


def test_health_no_release_returns_graceful_status(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    client = _build_test_client(monkeypatch, tmp_path / "empty_analytics")
    resp = client.get("/api/analytics-lab/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "no_release_published"

    manifest_resp = client.get("/api/analytics-lab/manifest")
    assert manifest_resp.status_code == 404


def test_serves_allowlisted_arrow_and_rejects_unlisted_or_traversal(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    home = tmp_path / "analytics_home"
    payload = _seed_release(home)
    client = _build_test_client(monkeypatch, home)

    health = client.get("/api/analytics-lab/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ready"
    assert health.json()["active_release_id"] == "rel-test-1"

    manifest = client.get("/api/analytics-lab/manifest")
    assert manifest.status_code == 200
    assert manifest.json()["release_id"] == "rel-test-1"

    arrow_resp = client.get("/api/analytics-lab/releases/rel-test-1/datasets/gld_taste_calibration.arrow")
    assert arrow_resp.status_code == 200
    assert arrow_resp.headers["content-type"].startswith(ARROW_MEDIA_TYPE)
    assert arrow_resp.headers["x-payload-sha256"] == hashlib.sha256(payload).hexdigest()
    assert "immutable" in arrow_resp.headers["cache-control"]
    assert arrow_resp.content == payload

    # Unlisted dataset -> 404
    assert client.get("/api/analytics-lab/releases/rel-test-1/datasets/unknown_mart.arrow").status_code == 404
    # Disabled dataset -> 403
    assert client.get("/api/analytics-lab/releases/rel-test-1/datasets/gld_disabled_mart.arrow").status_code == 403
    # Malicious relative_path in manifest -> 403
    assert client.get("/api/analytics-lab/releases/rel-test-1/datasets/gld_traversal_mart.arrow").status_code == 403
    # Invalid release ID / dataset name -> 422 or 404
    assert client.get("/api/analytics-lab/releases/..%2Fetc/datasets/gld_taste_calibration.arrow").status_code in (
        404,
        422,
    )
    assert client.get("/api/analytics-lab/releases/rel-test-1/datasets/BAD-NAME.arrow").status_code == 422


def test_list_releases_empty_when_no_releases(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    client = _build_test_client(monkeypatch, tmp_path / "empty_analytics")
    resp = client.get("/api/analytics-lab/releases")
    assert resp.status_code == 200
    assert resp.json() == []


def test_list_releases_sorted_with_active_flag_and_no_abs_paths(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    home = tmp_path / "analytics_home"
    releases_root = home / "releases"
    releases_root.mkdir(parents=True, exist_ok=True)

    # Older release
    r1 = releases_root / "rel-20261101-old"
    r1.mkdir()
    (r1 / "manifest.json").write_text(
        json.dumps(
            {
                "release_id": "rel-20261101-old",
                "created_at": "2026-11-01T10:00:00+00:00",
                "snapshot_date": "2026-11-01",
                "pipeline_version": "1.0.0",
                "metric_definition_version": "1.0.0",
                "status": "published",
                "datasets": {
                    "gld_taste_calibration": {"enabled": True, "rows": 10},
                },
            }
        ),
        encoding="utf-8",
    )

    # Newer active release
    r2 = releases_root / "rel-20261128-new"
    r2.mkdir()
    (r2 / "manifest.json").write_text(
        json.dumps(
            {
                "release_id": "rel-20261128-new",
                "created_at": "2026-11-28T10:00:00+00:00",
                "snapshot_date": "2026-11-28",
                "pipeline_version": "1.1.0",
                "metric_definition_version": "1.1.0",
                "status": "published",
                "datasets": {
                    "gld_taste_calibration": {"enabled": True, "rows": 20},
                    "gld_insight_feed": {"enabled": True, "rows": 5},
                },
            }
        ),
        encoding="utf-8",
    )

    # Invalid directory name and missing manifest directory — must be ignored
    (releases_root / "..bad-dir").mkdir()
    (releases_root / "rel-missing-manifest").mkdir()

    (releases_root / "current_release.json").write_text(
        json.dumps({"release_id": "rel-20261128-new", "snapshot_date": "2026-11-28"}),
        encoding="utf-8",
    )

    client = _build_test_client(monkeypatch, home)
    resp = client.get("/api/analytics-lab/releases")
    assert resp.status_code == 200
    items = resp.json()
    assert [i["release_id"] for i in items] == ["rel-20261128-new", "rel-20261101-old"]
    assert items[0]["is_active"] is True
    assert items[0]["enabled_datasets"] == 2
    assert items[0]["has_insight_feed"] is True
    assert items[1]["is_active"] is False
    assert items[1]["enabled_datasets"] == 1
    assert items[1]["has_insight_feed"] is False
    serialized = json.dumps(items)
    assert str(tmp_path) not in serialized
    assert str(home) not in serialized


def test_pipeline_status_idle_and_lists_bronze_snapshots(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    home = tmp_path / "analytics_home"
    (home / "lake" / "bronze" / "mangas" / "dt=2026-11-28").mkdir(parents=True, exist_ok=True)
    (home / "lake" / "bronze" / "mangas" / "dt=2026-12-01").mkdir(parents=True, exist_ok=True)
    (home / "lake" / "bronze" / "mangas" / "not-a-date").mkdir(parents=True, exist_ok=True)

    client = _build_test_client(monkeypatch, home)
    resp = client.get("/api/analytics-lab/pipeline/status")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "idle"
    assert data["available_bronze_snapshots"] == ["2026-12-01", "2026-11-28"]


def test_pipeline_rebuild_latest_requires_bronze_snapshot(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    home = tmp_path / "empty_analytics"
    client = _build_test_client(monkeypatch, home)
    resp = client.post("/api/analytics-lab/pipeline/run", json={"mode": "rebuild_latest"})
    assert resp.status_code == 422


def test_pipeline_run_redacts_secrets_blocks_concurrent_and_succeeds(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import io
    import threading
    import time

    from backend.services.analytics_pipeline_service import analytics_pipeline_service

    home = tmp_path / "analytics_home"
    home.mkdir(parents=True, exist_ok=True)
    release_event = threading.Event()

    class FakePopen:
        def __init__(self, *args, **kwargs) -> None:
            self._rc: int | None = None
            fake_pw = "super" + "secret"
            secret_line = f"Connecting to mongodb://{'admin'}:{fake_pw}@localhost:27017/db at {home}\n"
            lines = [
                "2026-12-23 INFO analytics.extract_bronze: Extracting mangas\n",
                secret_line,
                "2026-12-23 INFO analytics.run_pipeline: Running dbt build into manga_medallion.duckdb\n",
                "2026-12-23 INFO analytics.export_arrow: Exported gld_taste_calibration rows=10 bytes=100\n",
                "2026-12-23 INFO analytics.export_arrow: Published active release pointer -> rel-20261223-test\n",
            ]
            self.stdout = io.StringIO("".join(lines))

        def poll(self) -> int | None:
            return self._rc

        def wait(self, timeout: float | None = None) -> int:
            release_event.wait(timeout=2.0)
            self._rc = 0
            return 0

        def terminate(self) -> None:
            self._rc = -15
            release_event.set()

        def kill(self) -> None:
            self._rc = -9
            release_event.set()

    monkeypatch.setattr("backend.services.analytics_pipeline_service.subprocess.Popen", FakePopen)
    analytics_pipeline_service._reset_for_tests()

    client = _build_test_client(monkeypatch, home)
    start_resp = client.post("/api/analytics-lab/pipeline/run", json={"mode": "full", "force_extract": True})
    assert start_resp.status_code == 202
    assert start_resp.json()["status"] == "running"

    # Concurrent trigger must return 409
    dup_resp = client.post("/api/analytics-lab/pipeline/run", json={"mode": "full"})
    assert dup_resp.status_code == 409

    release_event.set()
    deadline = time.time() + 3.0
    final_data: dict = {}
    while time.time() < deadline:
        st = client.get("/api/analytics-lab/pipeline/status").json()
        if st["status"] != "running":
            final_data = st
            break
        time.sleep(0.05)

    assert final_data.get("status") == "succeeded"
    assert final_data.get("last_release_id") == "rel-20261223-test"
    logs_joined = "\n".join(final_data.get("recent_logs", []))
    assert "supersecret" not in logs_joined
    assert "mongodb://***" in logs_joined
    assert str(home) not in logs_joined


def test_pipeline_cancel_terminates_active_job(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    import threading
    import time

    from backend.services.analytics_pipeline_service import analytics_pipeline_service

    home = tmp_path / "analytics_home"
    home.mkdir(parents=True, exist_ok=True)
    stopped = threading.Event()

    class BlockingStdout:
        def __iter__(self):
            yield "2026-12-23 INFO analytics.extract_bronze: starting\n"
            stopped.wait(timeout=3.0)

        def close(self) -> None:
            stopped.set()

    class SlowPopen:
        def __init__(self, *args, **kwargs) -> None:
            self.stdout = BlockingStdout()
            self._rc: int | None = None

        def poll(self) -> int | None:
            return self._rc

        def wait(self, timeout: float | None = None) -> int:
            stopped.wait(timeout=2.0)
            return self._rc if self._rc is not None else -15

        def terminate(self) -> None:
            self._rc = -15
            stopped.set()

        def kill(self) -> None:
            self._rc = -9
            stopped.set()

    monkeypatch.setattr("backend.services.analytics_pipeline_service.subprocess.Popen", SlowPopen)
    analytics_pipeline_service._reset_for_tests()

    client = _build_test_client(monkeypatch, home)
    assert client.post("/api/analytics-lab/pipeline/run", json={"mode": "full"}).status_code == 202
    cancel_resp = client.post("/api/analytics-lab/pipeline/cancel")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["status"] in ("cancelled", "cancelling")

    deadline = time.time() + 3.0
    final_status = None
    while time.time() < deadline:
        final_status = client.get("/api/analytics-lab/pipeline/status").json()["status"]
        if final_status == "cancelled":
            break
        time.sleep(0.05)
    assert final_status == "cancelled"


def test_activate_release_validates_sha256_and_updates_pointer(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from backend.services.analytics_pipeline_service import analytics_pipeline_service

    home = tmp_path / "analytics_home"
    _seed_release(home, "rel-good-1")

    # Seed second release with valid dataset & make it active
    rel2 = home / "releases" / "rel-good-2"
    (rel2 / "arrow").mkdir(parents=True, exist_ok=True)
    p2 = b"ARROW_BYTES_V2"
    (rel2 / "arrow" / "gld_taste_calibration.arrow").write_bytes(p2)
    (rel2 / "manifest.json").write_text(
        json.dumps(
            {
                "release_id": "rel-good-2",
                "snapshot_date": "2026-12-01",
                "status": "published",
                "datasets": {
                    "gld_taste_calibration": {
                        "name": "gld_taste_calibration",
                        "enabled": True,
                        "relative_path": "arrow/gld_taste_calibration.arrow",
                        "sha256": hashlib.sha256(p2).hexdigest(),
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    # Seed corrupted release (bad sha256)
    rel_bad = home / "releases" / "rel-bad-sha"
    (rel_bad / "arrow").mkdir(parents=True, exist_ok=True)
    (rel_bad / "arrow" / "gld_taste_calibration.arrow").write_bytes(b"TAMPERED")
    (rel_bad / "manifest.json").write_text(
        json.dumps(
            {
                "release_id": "rel-bad-sha",
                "snapshot_date": "2026-12-02",
                "status": "published",
                "datasets": {
                    "gld_taste_calibration": {
                        "name": "gld_taste_calibration",
                        "enabled": True,
                        "relative_path": "arrow/gld_taste_calibration.arrow",
                        "sha256": "0" * 64,
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    analytics_pipeline_service._reset_for_tests()
    client = _build_test_client(monkeypatch, home)

    assert client.post("/api/analytics-lab/releases/rel-missing/activate").status_code == 404
    assert client.post("/api/analytics-lab/releases/rel-bad-sha/activate").status_code == 422

    ok = client.post("/api/analytics-lab/releases/rel-good-2/activate")
    assert ok.status_code == 200
    assert ok.json()["active_release_id"] == "rel-good-2"
    pointer = json.loads((home / "releases" / "current_release.json").read_text(encoding="utf-8"))
    assert pointer["release_id"] == "rel-good-2"
