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
3. Create this host’s own Telegram session under `/opt/quantivo-mobile/var/telegram` and set `TELEGRAM_*` in `.env`, then Admin → Mani Equity → telegram.
4. Prefer a second FYERS app for mobile quotes.

Q Scanner is seeded to `http://127.0.0.1:8000/api/watchlist/pdl-sweep/live`.
