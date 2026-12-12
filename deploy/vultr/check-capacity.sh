#!/usr/bin/env bash
# Wave 2 capacity gate for live Mani Telegram on this Vultr host.
# Telegram poll RAM is small; PDL + mobile stack needs ~8 GB.

set -euo pipefail

echo "=== memory ==="
free -h
echo
echo "=== cpus ==="
nproc
echo
echo "=== units ==="
for u in quantivo-pdl quantivo-broker-gateway quantivo-mobile-api quantivo-mobile-feed; do
  printf '%-32s %s\n' "$u" "$(systemctl is-active "$u" 2>/dev/null || echo missing)"
done
echo
echo "=== unexpected AI / Mani desk ==="
systemctl list-units --type=service --all 2>/dev/null | grep -iE 'mani|quantivo-ai|ollama' || echo "(none)"
pgrep -af 'mani_desk|ollama' 2>/dev/null || echo "(no mani_desk/ollama processes)"
echo
echo "=== telegram worker login ==="
ENV=/opt/quantivo-mobile/backend/.env
if [[ -f "$ENV" ]]; then
  grep -E '^TELEGRAM_SESSION_PATH=|^TELEGRAM_API_ID=' "$ENV" || echo "(TELEGRAM_* not set in .env)"
else
  echo "(no $ENV)"
fi
SESSION_PATH=$(grep -E '^TELEGRAM_SESSION_PATH=' "$ENV" 2>/dev/null | cut -d= -f2- || true)
SESSION_PATH=${SESSION_PATH:-/opt/quantivo-mobile/var/telegram}
if [[ -f "${SESSION_PATH}.session" ]]; then
  ls -la "${SESSION_PATH}.session"
else
  echo "missing ${SESSION_PATH}.session"
fi
echo
MEM_KB=$(awk '/MemTotal:/ {print $2}' /proc/meminfo)
MEM_GB=$(awk -v k="$MEM_KB" 'BEGIN { printf "%.1f", k/1024/1024 }')
echo "MemTotal=${MEM_GB} GiB"
# ~7.5 GiB floor for Wave 2 docs (~8 GB class).
if awk -v k="$MEM_KB" 'BEGIN { exit !(k < 7500000) }'; then
  echo "RESULT: UNDERSIZED — resize to ~8 GB before relying on market-hours Wave 2 load."
  echo "Dump Postgres first; see deploy/vultr/README.md § Capacity."
  exit 2
fi
echo "RESULT: OK for Wave 2 + Equity Telegram (AI Mani desk must stay off)."
exit 0
