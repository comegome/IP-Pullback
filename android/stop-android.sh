#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$SCRIPT_DIR/android-pullback.env"
[ -f "$ENV_FILE" ] && source "$ENV_FILE"

ADB="${ADB_BIN:-adb}"
ADB_ARGS=()
[[ -n "${ADB_SERIAL:-}" ]] && ADB_ARGS=(-s "$ADB_SERIAL")

if ! "$ADB" "${ADB_ARGS[@]}" get-state >/dev/null 2>&1; then
  echo "❌ 未检测到已连接的 Android 设备。"
  exit 1
fi

"$ADB" "${ADB_ARGS[@]}" shell '
  PID=$(cat /data/local/tmp/pullback_android.pid 2>/dev/null || true)
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    sleep 1
    echo "🛑 已停止手机端 IPv6 守护进程 (PID: $PID)"
  else
    echo "ℹ️ 手机端当前没有运行中的 IPv6 守护进程。"
  fi
'
