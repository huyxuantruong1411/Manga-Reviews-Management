"""Local OpenLineage-compatible JSONL provenance exporter (`SF-608`)."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

OPENLINEAGE_SCHEMA_URL = "https://openlineage.io/spec/2-0-2/OpenLineage.json#/$defs/RunEvent"
PRODUCER_URI = "https://github.com/Manga-Reviews-Management/semantic-features"


def _parse_dataset(uri: str) -> dict[str, Any]:
    if "://" in uri:
        ns, rest = uri.split("://", 1)
        return {"namespace": ns, "name": rest}
    return {"namespace": "local", "name": uri}


def build_openlineage_events(
    *,
    job_id: str,
    job_name: str,
    input_datasets: list[str],
    output_datasets: list[str],
    model_provenance: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Build OpenLineage `START` and `COMPLETE` RunEvent dicts with model provenance facet."""
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    inputs = [_parse_dataset(u) for u in input_datasets]
    outputs = [_parse_dataset(u) for u in output_datasets]
    run_facets = {
        "semanticFeatureProvenance": {
            "_producer": PRODUCER_URI,
            "_schemaURL": OPENLINEAGE_SCHEMA_URL,
            "models": list(model_provenance or []),
        }
    }
    base_job = {"namespace": "semantic-pipeline", "name": job_name}
    base_run = {"runId": job_id, "facets": run_facets}
    return [
        {
            "eventTime": now_iso,
            "producer": PRODUCER_URI,
            "schemaURL": OPENLINEAGE_SCHEMA_URL,
            "eventType": "START",
            "run": base_run,
            "job": base_job,
            "inputs": inputs,
            "outputs": [],
        },
        {
            "eventTime": now_iso,
            "producer": PRODUCER_URI,
            "schemaURL": OPENLINEAGE_SCHEMA_URL,
            "eventType": "COMPLETE",
            "run": base_run,
            "job": base_job,
            "inputs": inputs,
            "outputs": outputs,
        },
    ]


def write_openlineage_jsonl(path: Path, events: list[dict[str, Any]]) -> Path:
    """Write OpenLineage events atomically to a local JSONL file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = "\n".join(json.dumps(ev, ensure_ascii=False, separators=(",", ":")) for ev in events) + "\n"
    path.write_text(text, encoding="utf-8")
    return path
