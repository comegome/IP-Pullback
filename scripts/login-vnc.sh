#!/usr/bin/env bash
set -euo pipefail

export DISPLAY=:99
Xvfb :99 -screen 0 1366x860x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!
sleep 1
openbox >/tmp/openbox.log 2>&1 &
OPENBOX_PID=$!

cleanup() {
  kill "${X11VNC_PID:-}" "${OPENBOX_PID:-}" "${XVFB_PID:-}" 2>/dev/null || true
}
trap cleanup EXIT

vnc_args=(-display :99 -rfbport 5900 -listen 0.0.0.0 -forever -shared)
if [[ -n "${VNC_PASSWORD:-}" ]]; then
  vnc_args+=(-passwd "${VNC_PASSWORD}")
else
  vnc_args+=(-nopw)
fi
x11vnc "${vnc_args[@]}" >/tmp/x11vnc.log 2>&1 &
X11VNC_PID=$!

echo "VNC listening on container :5900 (published only on host 127.0.0.1:5900)"
node /opt/google-ip-pullback-kit/pullback.mjs --login
