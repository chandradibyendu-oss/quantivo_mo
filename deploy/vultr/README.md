# Wave 2 — quantivo_mobile on Vultr

**Host:** `139.84.177.175` (same instance as Wave 1 PDL).  
**API bind:** `127.0.0.1:8080` (uvicorn stays loopback).  
**Public HTTPS:** `https://qmo-api.dibyenduchandra.com` via nginx + Let's Encrypt (`deploy/vultr/install-qmo-api-tls.sh`).

Point Expo at:

```env
EXPO_PUBLIC_API_URL=https://qmo-api.dibyenduchandra.com
```

Auth is still `AUTH_PROVIDER=dev_mock` until a real SMS OTP provider exists. Do not treat this hostname as production identity.

Laptop SSH forward remains optional for operator work:

```powershell
ssh -i $env:USERPROFILE\.ssh\vultr -L 8080:127.0.0.1:8080 root@139.84.177.175
```

## Prerequisites

- Wave 1 running: `quantivo-pdl`, Compose Postgres/Redis, `quantivo-broker-gateway`, nginx FYERS admin.
- Prefer **~8 GB** RAM before adding mobile (plan size). The install will still run on 4 GB but leave headroom by resizing when you can.
- Dump Postgres before resize: `docker compose … exec postgres pg_dumpall -U quantivo > backup.sql`

## Install

From the laptop repo root:

```powershell
.\deploy\vultr\sync.ps1 -Install
.\deploy\vultr\sync.ps1 -Install -Key $env:USERPROFILE\.ssh\vultr
```

That packs `backend` + `deploy/vultr`, creates DB `quantivo_mobile`, venv, `.env`, runs Alembic + seed (Mani + Q Scanner → localhost PDL), and starts:

- `quantivo-mobile-api`
- `quantivo-mobile-feed`

## Day-to-day sync

```powershell
.\deploy\vultr\sync.ps1
```

Restarts the API and feed worker. Does not overwrite `.env` or Telegram sessions.

## After install

1. SSH tunnel to `:8080` and sign in (`dev_otp` in the response).
2. Grant Admin for that phone (from the laptop):
   ```powershell
   .\deploy\vultr\grant-admin.ps1 7980699083
   ```
   Then sign out and sign in on the phone so **Account → Admin** appears.
3. Create this host’s own Telegram session (see [Mani Telegram login](#mani-telegram-login)), then Admin → Mani Equity → telegram → resolve **Equity Premium SEBI Reg.**
4. Prefer a second FYERS app for mobile quotes.

Q Scanner is seeded to `http://127.0.0.1:8000/api/watchlist/pdl-sweep/live`.

## Capacity (Wave 2 + live Telegram)

Telegram itself is light. The colocated stack (PDL warmer + Postgres/Redis + mobile API/quotes + feed) needs about **8 GB**. Confirm before market hours:

```bash
bash /opt/quantivo-mobile/deploy/vultr/check-capacity.sh
```

If MemTotal is under ~7.5 GB with Wave 2 already installed:

1. Dump Postgres (already under `/root/backups/` after a prep dump, or run again):
   ```bash
   cd /opt/Quantivo_AI/deploy/pdl
   docker compose -f docker-compose.pdl.yml exec -T postgres pg_dumpall -U quantivo > /root/backups/pg_dumpall_$(date +%Y%m%d_%H%M%S).sql
   ```
2. Resize the instance in the Vultr console to an **8 GB** class. Keep IP `139.84.177.175`.
3. After reboot: `systemctl is-active quantivo-pdl quantivo-broker-gateway quantivo-mobile-api quantivo-mobile-feed` and re-run `check-capacity.sh`.

Keep Quantivo_AI Mani desk and Ollama **off** on this host.

## Mani Telegram login

Do **not** copy `api_hash` or a `.session` from Quantivo_AI. This worker owns its login (ADR-024).

On the host (interactive; needs phone OTP / 2FA or a QR scan):

```bash
export TELEGRAM_API_ID=...          # my.telegram.org for this mobile app
export TELEGRAM_API_HASH=...
# optional: export TELEGRAM_PHONE=+91...
bash /opt/quantivo-mobile/deploy/vultr/telegram-login.sh           # phone OTP prompts
bash /opt/quantivo-mobile/deploy/vultr/telegram-login.sh --qr      # Telegram → Devices → Link Desktop Device
```

Split OTP helpers (for scripted ops):

```bash
# 1) send code (stops feed briefly)
TELEGRAM_PHONE=+91... bash ... # see telegram-send-code.py
# 2) complete with the code from the phone
#    /opt/quantivo-mobile/.venv/bin/python deploy/vultr/telegram-complete-code.py CODE [2FA]
```

That writes the session beside `TELEGRAM_SESSION_PATH` (prefer `/opt/quantivo-mobile/var/telegram_user`, not a directory name). Then in `/opt/quantivo-mobile/backend/.env` (mode 600):

```env
TELEGRAM_API_ID=...
TELEGRAM_API_HASH=...
TELEGRAM_SESSION_PATH=/opt/quantivo-mobile/var/telegram_user
```

```bash
systemctl restart quantivo-mobile-feed
curl -fsS -H "Authorization: Bearer …" http://127.0.0.1:8080/api/v1/admin/telegram-login
```

`sync.ps1` never overwrites `.env` or session files. If Admin channel lookup returns `telegram_login_busy`, wait for the worker’s pass and retry. Do not leave the feed stopped after a failed login — `systemctl start quantivo-mobile-feed`.
