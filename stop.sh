#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$APP_DIR/server.pid"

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

stop_pid() {
  local pid="$1"
  if ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi

  kill "$pid" 2>/dev/null || true
  for _ in {1..20}; do
    if ! kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
    sleep 0.2
  done

  kill -9 "$pid" 2>/dev/null || true
}

stopped=0

if [[ -f "$PID_FILE" ]]; then
  pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [[ -n "${pid:-}" ]]; then
    stop_pid "$pid"
    if ! kill -0 "$pid" 2>/dev/null; then
      stopped=1
      echo "已停止象棋服务（PID: $pid）"
    fi
  fi
  rm -f "$PID_FILE"
fi

if pid="$(find_pid_by_cwd)"; then
  stop_pid "$pid"
  if ! kill -0 "$pid" 2>/dev/null; then
    stopped=1
    echo "已停止象棋服务（PID: $pid）"
  fi
fi

rm -f "$PID_FILE"

if [[ "$stopped" -eq 0 ]]; then
  echo "象棋服务未运行"
fi