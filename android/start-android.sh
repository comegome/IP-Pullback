#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$SCRIPT_DIR/android-pullback.env"
[ -f "$ENV_FILE" ] && source "$ENV_FILE"

ADB="${ADB_BIN:-adb}"
ADB_ARGS=()
[[ -n "${ADB_SERIAL:-}" ]] && ADB_ARGS=(-s "$ADB_SERIAL")

if ! "$ADB" "${ADB_ARGS[@]}" get-state >/dev/null 2>&1; then
  echo "❌ 未检测到已连接的 Android 设备，请检查 USB 调试与 ADB_BIN 配置。"
  exit 1
fi

"$ADB" "${ADB_ARGS[@]}" push "$SCRIPT_DIR/pullback_android.sh" /data/local/tmp/pullback_android.sh >/dev/null
if [[ -f "$ENV_FILE" ]]; then
  "$ADB" "${ADB_ARGS[@]}" push "$ENV_FILE" /data/local/tmp/android-pullback.env >/dev/null
fi

"$ADB" "${ADB_ARGS[@]}" shell '
  chmod +x /data/local/tmp/pullback_android.sh
  OLD_PID=$(cat /data/local/tmp/pullback_android.pid 2>/dev/null || true)
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "✅ 手机端 IPv6 守护进程已在运行中 (PID: $OLD_PID)"
    exit 0
  fi
  nohup /data/local/tmp/pullback_android.sh >/dev/null 2>&1 </dev/null &
  sleep 2
  NEW_PID=$(cat /data/local/tmp/pullback_android.pid 2>/dev/null || true)
  echo "🚀 已启动手机端 IPv6 守护进程 (PID: ${NEW_PID:-unknown})"
'
