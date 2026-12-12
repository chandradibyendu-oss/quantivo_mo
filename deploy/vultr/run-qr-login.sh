#!/usr/bin/env bash
# Non-interactive launcher for telegram-login.sh --qr with logging.
set -euo pipefail
chmod +x /opt/quantivo-mobile/deploy/vultr/telegram-login.sh
rm -f /tmp/tg-qr.out
# Ensure qrcode available for ASCII + PNG helpers
/opt/quantivo-mobile/.venv/bin/pip install -q qrcode pillow >/dev/null 2>&1 || true
bash /opt/quantivo-mobile/deploy/vultr/telegram-login.sh --qr | tee /tmp/tg-qr.out
# Extract URL and write PNG when present
url=$(grep -E '^QR_URL\|' /tmp/tg-qr.out | tail -1 | cut -d'|' -f2- || true)
if [[ -n "$url" ]]; then
  /opt/quantivo-mobile/.venv/bin/python /opt/quantivo-mobile/deploy/vultr/make_qr_png.py "$url" /tmp/telegram-login-qr.png || true
fi
tail -5 /tmp/tg-qr.out
