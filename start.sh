#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$APP_DIR/server.pid"
LOG_FILE="$APP_DIR/server.log"

find_pid_by_cwd() {
  for pid in $(pgrep -f "node server.js" || true); do
    cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
    if [[ "$cwd" == "$APP_DIR" ]]; then
      echo "$pid"
      return 0
    fi
  done
  return 1
}

if [[ -f "$PID_FILE" ]]; then
  pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "${pid:-}" ]] && kill -0 "$pid" 2>/dev/null; then
    echo "象棋服务已在运行（PID: $pid）"
    exit 0
  fi
  rm -f "$PID_FILE"
fi

if pid="$(find_pid_by_cwd)"; then
  echo "$pid" > "$PID_FILE"
  echo "象棋服务已在运行（PID: $pid）"
  exit 0
fi

cd "$APP_DIR"
nohup node server.js >> "$LOG_FILE" 2>&1 &
new_pid=$!
echo "$new_pid" > "$PID_FILE"

echo "象棋服务已启动（PID: $new_pid）"
echo "日志文件：$LOG_FILE"