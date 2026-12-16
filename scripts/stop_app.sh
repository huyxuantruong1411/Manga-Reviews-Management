#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$REPO_ROOT/.local/app-pids.json"
TIMEOUT_SEC=5

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pid-file) PID_FILE="$2"; shift 2 ;;
    --timeout) TIMEOUT_SEC="$2"; shift 2 ;;
    *)
      echo "[stop_app.sh] Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$PID_FILE" ]]; then
  echo "[stop_app.sh] No PID file found ($PID_FILE)."
  exit 0
fi

PY_BIN="python"
if command -v python3 >/dev/null 2>&1; then
  PY_BIN="python3"
fi

readarray -t PIDS < <(
  "$PY_BIN" - "$PID_FILE" <<'PY'
import json, sys
from pathlib import Path
data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
for svc in (data.get("services") or {}).values():
    pid = (svc or {}).get("pid")
    if isinstance(pid, int) and pid > 0:
        print(pid)
PY
)

for pid in "${PIDS[@]:-}"; do
  [[ -z "$pid" ]] && continue
  if kill -0 "$pid" 2>/dev/null; then
    cmd="$(ps -p "$pid" -o comm= 2>/dev/null || true)"
    case "$cmd" in
      python*|uv*|uvicorn*|arq*|node*|pnpm*)
        echo "[stop_app.sh] Stopping $cmd (PID=$pid)..."
        kill -TERM "$pid" 2>/dev/null || true
        for _ in $(seq 1 "$TIMEOUT_SEC"); do
          kill -0 "$pid" 2>/dev/null || break
          sleep 1
        done
        if kill -0 "$pid" 2>/dev/null; then
          kill -KILL "$pid" 2>/dev/null || true
        fi
        ;;
      *)
        echo "[stop_app.sh] Skipping non-matching PID=$pid ($cmd)."
        ;;
    esac
  fi
done

rm -f "$PID_FILE" "$REPO_ROOT/.local/semantic-worker-managed.json"
echo "[stop_app.sh] Cleanup complete."
