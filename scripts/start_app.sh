#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="$REPO_ROOT/.local"
LOG_DIR="$LOCAL_DIR/logs"
PID_FILE="$LOCAL_DIR/app-pids.json"
BACKEND_PORT=8000
FRONTEND_PORT=5173
AUTO_START_WORKER=false
FORCE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backend-port) BACKEND_PORT="$2"; shift 2 ;;
    --frontend-port) FRONTEND_PORT="$2"; shift 2 ;;
    --pid-file) PID_FILE="$2"; shift 2 ;;
    --auto-start-worker) AUTO_START_WORKER=true; shift ;;
    --force) FORCE=true; shift ;;
    *)
      echo "[start_app.sh] Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

mkdir -p "$LOCAL_DIR" "$LOG_DIR"

port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | grep -qE "[:.]${port}[[:space:]]"
    return $?
  elif command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
    return $?
  fi
  return 1
}

if [[ "$FORCE" == false ]]; then
  if port_in_use "$BACKEND_PORT"; then
    echo "[start_app.sh] Backend port $BACKEND_PORT already in use (use --force to override)." >&2
    exit 1
  fi
  if port_in_use "$FRONTEND_PORT"; then
    echo "[start_app.sh] Frontend port $FRONTEND_PORT already in use (use --force to override)." >&2
    exit 1
  fi
fi

if command -v docker >/dev/null 2>&1 && [[ -f "$REPO_ROOT/backend/docker-compose.yml" ]]; then
  echo "[start_app.sh] Starting Redis & MinIO via docker compose..."
  docker compose -f "$REPO_ROOT/backend/docker-compose.yml" up -d redis minio >/dev/null 2>&1 || true
fi

echo "[start_app.sh] Starting FastAPI backend on :$BACKEND_PORT..."
(
  cd "$REPO_ROOT"
  nohup uv run --project backend uvicorn backend.main:app --host 127.0.0.1 --port "$BACKEND_PORT" --timeout-graceful-shutdown 5 \
    >"$LOG_DIR/backend.out.log" 2>"$LOG_DIR/backend.err.log" &
  echo $! >"$LOCAL_DIR/.backend.pid"
)
BACKEND_PID="$(cat "$LOCAL_DIR/.backend.pid")"

echo "[start_app.sh] Starting Vite frontend on :$FRONTEND_PORT..."
(
  cd "$REPO_ROOT"
  nohup pnpm --dir frontend dev --port "$FRONTEND_PORT" \
    >"$LOG_DIR/frontend.out.log" 2>"$LOG_DIR/frontend.err.log" &
  echo $! >"$LOCAL_DIR/.frontend.pid"
)
FRONTEND_PID="$(cat "$LOCAL_DIR/.frontend.pid")"

WORKER_PID="null"
if [[ "$AUTO_START_WORKER" == true ]]; then
  echo "[start_app.sh] Starting arq:semantic background worker..."
  (
    cd "$REPO_ROOT"
    nohup uv run --project backend arq backend.tasks.semantic_worker.WorkerSettings \
      >"$LOG_DIR/semantic-worker.out.log" 2>"$LOG_DIR/semantic-worker.err.log" &
    echo $! >"$LOCAL_DIR/.semantic-worker.pid"
  )
  WORKER_PID="$(cat "$LOCAL_DIR/.semantic-worker.pid")"
fi

cat >"$PID_FILE" <<EOF
{
  "backend_port": $BACKEND_PORT,
  "frontend_port": $FRONTEND_PORT,
  "services": {
    "backend": { "pid": $BACKEND_PID, "name": "uvicorn" },
    "frontend": { "pid": $FRONTEND_PID, "name": "pnpm" },
    "semantic_worker": { "pid": $WORKER_PID, "name": "arq" }
  }
}
EOF

rm -f "$LOCAL_DIR/.backend.pid" "$LOCAL_DIR/.frontend.pid" "$LOCAL_DIR/.semantic-worker.pid"
echo "[start_app.sh] Stack started. Backend PID=$BACKEND_PID (:$BACKEND_PORT), Frontend PID=$FRONTEND_PID (:$FRONTEND_PORT), Worker PID=$WORKER_PID."
