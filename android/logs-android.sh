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
    echo "🟢 手机端 IPv6 守护进程运行中 (PID: $PID)"
  else
    echo "⚪ 手机端 IPv6 守护进程当前未运行"
  fi
  echo "=========================================="
  tail -n 30 -f /data/local/tmp/pullback_android.log 2>/dev/null || echo "暂无日志"
'
