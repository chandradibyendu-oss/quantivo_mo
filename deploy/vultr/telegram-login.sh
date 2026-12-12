#!/usr/bin/env bash
# One-shot Telethon login for the Wave 2 feed worker on this host.
# Run on Vultr as root. Creates this worker's own login (ADR-024).
# Do not copy a session from Quantivo_AI.
#
# Usage:
#   bash /opt/quantivo-mobile/deploy/vultr/telegram-login.sh           # phone OTP
#   bash /opt/quantivo-mobile/deploy/vultr/telegram-login.sh --qr      # scan with Telegram app
#
# Env (or from backend/.env):
#   TELEGRAM_API_ID / TELEGRAM_API_HASH from my.telegram.org
#   TELEGRAM_SESSION_PATH default /opt/quantivo-mobile/var/telegram
#   TELEGRAM_PHONE optional for OTP mode (+country code)
#
# After success: systemctl restart quantivo-mobile-feed
# Admin → Mani's Equity → telegram → resolve "Equity Premium SEBI Reg."

set -euo pipefail

MODE=otp
if [[ "${1:-}" == "--qr" ]]; then
  MODE=qr
fi

REPO="${QUANTIVO_MOBILE_ROOT:-/opt/quantivo-mobile}"
ENV_FILE="$REPO/backend/.env"
VENV_PY="$REPO/.venv/bin/python"

if [[ ! -x "$VENV_PY" ]]; then
  echo "Missing venv python at $VENV_PY" >&2
  exit 1
fi

if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  set -a
  # shellcheck disable=SC1091
  source <(grep -E '^TELEGRAM_API_(ID|HASH)=|^TELEGRAM_SESSION_PATH=|^TELEGRAM_PHONE=' "$ENV_FILE" || true)
  set +a
fi

SESSION_PATH="${TELEGRAM_SESSION_PATH:-$REPO/var/telegram}"
export TELEGRAM_SESSION_PATH="$SESSION_PATH"

if [[ -z "${TELEGRAM_API_ID:-}" || -z "${TELEGRAM_API_HASH:-}" ]]; then
  echo "Set TELEGRAM_API_ID and TELEGRAM_API_HASH (my.telegram.org) for this mobile worker." >&2
  echo "Do not reuse Quantivo_AI desk api_hash or session files." >&2
  exit 1
fi

install -d -m 750 -o quantivo-mobile -g quantivo-mobile "$(dirname "$SESSION_PATH")"

# Feed worker holds the session SQLite while running.
systemctl stop quantivo-mobile-feed 2>/dev/null || true
trap 'systemctl start quantivo-mobile-feed 2>/dev/null || true' EXIT

export TELEGRAM_API_ID TELEGRAM_API_HASH
export TELEGRAM_LOGIN_MODE="$MODE"
if [[ -n "${TELEGRAM_PHONE:-}" ]]; then
  export TELEGRAM_PHONE
fi

cd "$REPO/backend"
# This host ignores sudo -E; pass env explicitly.
sudo -u quantivo-mobile env \
  TELEGRAM_API_ID="$TELEGRAM_API_ID" \
  TELEGRAM_API_HASH="$TELEGRAM_API_HASH" \
  TELEGRAM_SESSION_PATH="$TELEGRAM_SESSION_PATH" \
  TELEGRAM_LOGIN_MODE="$MODE" \
  TELEGRAM_PHONE="${TELEGRAM_PHONE:-}" \
  HOME=/opt/quantivo-mobile \
  "$VENV_PY" - <<'PY'
import asyncio
import os
import sys

from telethon import TelegramClient
from telethon.errors import SessionPasswordNeededError

api_id = int(os.environ["TELEGRAM_API_ID"])
api_hash = os.environ["TELEGRAM_API_HASH"]
session = os.environ["TELEGRAM_SESSION_PATH"]
mode = os.environ.get("TELEGRAM_LOGIN_MODE", "otp")
phone = (os.environ.get("TELEGRAM_PHONE") or "").strip() or None


def _print_qr(url: str) -> None:
    print(f"QR_URL|{url}", flush=True)
    try:
        import qrcode

        qr = qrcode.QRCode(border=1)
        qr.add_data(url)
        qr.make(fit=True)
        qr.print_ascii(invert=True)
    except Exception:
        print("Install qrcode for an ASCII QR: pip install qrcode", flush=True)
        print("Or open Telegram → Settings → Devices → Link Desktop Device and paste/scan the URL.", flush=True)


async def main() -> None:
    client = TelegramClient(session, api_id, api_hash)
    await client.connect()
    if await client.is_user_authorized():
        me = await client.get_me()
        print(f"Already authorized as {getattr(me, 'username', None) or me.id}")
        await client.disconnect()
        return

    if mode == "qr":
        # One QR only. Recreating while the phone scans the old PNG is the usual failure.
        # Scan within ~60s: Telegram → Settings → Devices → Link Desktop Device.
        qr = await client.qr_login()
        _print_qr(qr.url)
        print(
            "Scan THIS code now (Telegram → Settings → Devices → Link Desktop Device). "
            "Do not wait for a refresh — this QR stays until timeout.",
            flush=True,
        )
        try:
            await asyncio.wait_for(qr.wait(), timeout=90)
        except SessionPasswordNeededError:
            pw = input("Two-step password: ")
            await client.sign_in(password=pw)
        except asyncio.TimeoutError:
            print("TIMEOUT — say qr again and scan within a minute.", flush=True)
            await client.disconnect()
            sys.exit(2)
    else:
        phone_in = phone or input("Phone (+country code): ").strip()
        await client.send_code_request(phone_in)
        code = input("Telegram login code: ").strip()
        try:
            await client.sign_in(phone_in, code)
        except SessionPasswordNeededError:
            pw = input("Two-step password: ")
            await client.sign_in(password=pw)

    me = await client.get_me()
    print(f"Authorized as {getattr(me, 'username', None) or me.id}")
    print(f"Session written: {session}.session")
    await client.disconnect()


asyncio.run(main())
PY

chown quantivo-mobile:quantivo-mobile "${SESSION_PATH}.session" 2>/dev/null || true
chmod 600 "${SESSION_PATH}.session" 2>/dev/null || true

echo
echo "Next:"
echo "  1. Confirm .env has TELEGRAM_API_ID / TELEGRAM_API_HASH / TELEGRAM_SESSION_PATH=$SESSION_PATH"
echo "  2. systemctl restart quantivo-mobile-feed   (trap already starts it)"
echo "  3. Admin → Mani's Equity → kind telegram → resolve 'Equity Premium SEBI Reg.'"
