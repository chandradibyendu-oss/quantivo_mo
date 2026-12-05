#!/usr/bin/env bash
# One-time / idempotent Wave 2 install on the Vultr host. Run as root.
set -euo pipefail

REPO="${REPO:-/opt/quantivo-mobile}"
COMPOSE_DIR="${COMPOSE_DIR:-/opt/Quantivo_AI/deploy/pdl}"
PG_USER="${PG_USER:-quantivo}"
PG_DB_MOBILE="${PG_DB_MOBILE:-quantivo_mobile}"
PG_DB_PDL="${PG_DB_PDL:-quantivo_pdl}"

echo "=== Wave 2 install under $REPO ==="

if [ ! -d "$COMPOSE_DIR" ]; then
  echo "Wave 1 Compose dir missing: $COMPOSE_DIR" >&2
  exit 1
fi

id quantivo-mobile >/dev/null 2>&1 || useradd --system --home-dir "$REPO" --shell /usr/sbin/nologin quantivo-mobile
install -d -o quantivo-mobile -g quantivo-mobile -m 755 "$REPO"
install -d -o quantivo-mobile -g quantivo-mobile -m 755 "$REPO/var"
install -d -o quantivo-mobile -g quantivo-mobile -m 750 "$REPO/var/telegram"

# Create mobile database on the shared Postgres (Wave 1 Compose).
cd "$COMPOSE_DIR"
if [ -f .env ]; then
  # shellcheck disable=SC1091
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
EXISTS="$(docker compose -f docker-compose.pdl.yml exec -T postgres \
  psql -U "$PG_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${PG_DB_MOBILE}'" | tr -d '[:space:]')"
if [ "$EXISTS" != "1" ]; then
  echo "Creating database ${PG_DB_MOBILE}"
  docker compose -f docker-compose.pdl.yml exec -T postgres \
    psql -U "$PG_USER" -d postgres -c "CREATE DATABASE ${PG_DB_MOBILE} OWNER ${PG_USER};"
else
  echo "Database ${PG_DB_MOBILE} already exists"
fi

if [ ! -d "$REPO/backend" ]; then
  echo "Missing $REPO/backend — sync code first" >&2
  exit 1
fi

if [ ! -d "$REPO/.venv" ]; then
  python3 -m venv "$REPO/.venv"
fi
# shellcheck disable=SC1091
. "$REPO/.venv/bin/activate"
pip install -U pip
pip install -e "$REPO/backend[feeds,quotes]"

ENV_FILE="$REPO/backend/.env"
if [ ! -f "$ENV_FILE" ]; then
  PG_PASS="${POSTGRES_PASSWORD:-}"
  if [ -z "$PG_PASS" ] && [ -f "$COMPOSE_DIR/.env" ]; then
    PG_PASS="$(grep -E '^POSTGRES_PASSWORD=' "$COMPOSE_DIR/.env" | head -1 | cut -d= -f2-)"
  fi
  if [ -z "$PG_PASS" ]; then
    echo "POSTGRES_PASSWORD not found; write $ENV_FILE manually" >&2
    exit 1
  fi
  SECRET="$(openssl rand -base64 48 | tr -d '/+=' | head -c 48)"
  umask 077
  cat >"$ENV_FILE" <<EOF
ENVIRONMENT=development
DATABASE_URL=postgresql+psycopg://${PG_USER}:${PG_PASS}@127.0.0.1:5432/${PG_DB_MOBILE}
SECRET_KEY=${SECRET}
AUTH_PROVIDER=dev_mock
LIVE_TRADING_ENABLED=false
DEV_ACTIVATION_ENABLED=true
CORS_ORIGINS=
ACCESS_TOKEN_TTL_MINUTES=15
REFRESH_TOKEN_TTL_DAYS=30
OTP_TTL_SECONDS=300
OTP_REQUEST_LIMIT=5
OTP_REQUEST_WINDOW_SECONDS=900
OTP_MAX_ATTEMPTS=5
LOG_LEVEL=INFO
BROKER_GATEWAY_HOST=127.0.0.1
BROKER_GATEWAY_USER=root
BROKER_GATEWAY_KEY=
PDL_SWEEP_URL=http://127.0.0.1:8000/api/watchlist/pdl-sweep/live
EOF
  chown quantivo-mobile:quantivo-mobile "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "Wrote $ENV_FILE"
else
  echo "Keeping existing $ENV_FILE"
fi

cd "$REPO/backend"
set -a
# shellcheck disable=SC1091
. "$ENV_FILE"
set +a
alembic upgrade head
python -m app.seed

install -m 644 "$REPO/deploy/vultr/quantivo-mobile-api.service" /etc/systemd/system/quantivo-mobile-api.service
install -m 644 "$REPO/deploy/vultr/quantivo-mobile-feed.service" /etc/systemd/system/quantivo-mobile-feed.service
systemctl daemon-reload
systemctl enable quantivo-mobile-api quantivo-mobile-feed
systemctl restart quantivo-mobile-api
sleep 2
systemctl restart quantivo-mobile-feed
sleep 2

if ! systemctl is-active --quiet quantivo-mobile-api; then
  journalctl -u quantivo-mobile-api -n 60 --no-pager
  exit 1
fi
if ! systemctl is-active --quiet quantivo-mobile-feed; then
  journalctl -u quantivo-mobile-feed -n 60 --no-pager
  exit 1
fi

curl -fsS http://127.0.0.1:8080/health
printf '\n'
curl -fsS http://127.0.0.1:8080/ready
printf '\n'
systemctl is-active quantivo-pdl quantivo-broker-gateway quantivo-mobile-api quantivo-mobile-feed
echo "Wave 2 install OK"
echo "Phone access: ssh -L 8080:127.0.0.1:8080 root@$(hostname -I | awk '{print $1}')"
