#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo -n "IPv4 via mihomo: "
docker compose exec -T pullback curl -fsS -x http://mihomo:7904 https://api.ipify.org
echo
echo -n "IPv4/IPv6 via mihomo: "
docker compose exec -T pullback curl -fsS -x http://mihomo:7904 https://api64.ipify.org
echo
