#!/usr/bin/env bash
# Install nginx site + Let's Encrypt for the mobile API hostname.
set -euo pipefail

HOST="${1:-qmo-api.dibyenduchandra.com}"
REPO="${QUANTIVO_MOBILE_ROOT:-/opt/quantivo-mobile}"
SRC="$REPO/deploy/vultr/nginx-qmo-api.conf"
DEST="/etc/nginx/sites-available/quantivo-mobile-api.conf"

if [[ ! -f "$SRC" ]]; then
  echo "Missing $SRC" >&2
  exit 1
fi

install -d -m 755 /var/www/html
install -m 644 "$SRC" "$DEST"
ln -sfn "$DEST" /etc/nginx/sites-enabled/quantivo-mobile-api.conf

ufw allow 443/tcp comment 'Quantivo mobile API TLS' || true
nginx -t
systemctl reload nginx

if ! command -v certbot >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y certbot python3-certbot-nginx
fi

certbot --nginx -d "$HOST" --non-interactive --agree-tos --register-unsafely-without-email --redirect
nginx -t
systemctl reload nginx

echo "TLS ready for https://$HOST"
curl -fsS "https://$HOST/api/v1/admin/fyers" -o /dev/null -w "probe_http=%{http_code}\n" || true
