# Copy gateway.py to the Vultr probe and restart that service.
# Redeploy with the same command. The local app and backend/.env are not touched.
#
#   .\broker-gateway\deploy.ps1 -Key $env:USERPROFILE\.ssh\vultr
#   .\broker-gateway\deploy.ps1
#
# Omit -Key to use the SSH agent or a password prompt. The server listens on
# 127.0.0.1 only. Read /health and /egress from the SSH session this script opens.

param(
    [string]$Server = "139.84.177.175",
    [string]$User = "root",
    [string]$Key = ""
)

$ErrorActionPreference = "Stop"
$source = Join-Path $PSScriptRoot "gateway.py"
if (-not (Test-Path $source)) {
    throw "gateway.py was not found next to this script."
}

$sshArgs = @("-o", "StrictHostKeyChecking=accept-new")
if ($Key -ne "") {
    if (-not (Test-Path $Key)) {
        throw "SSH key was not found: $Key"
    }
    $sshArgs += @("-i", $Key)
}

$target = "${User}@${Server}"
& scp @sshArgs $source "${target}:/tmp/quantivo-gateway.py"
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

$remote = @'
set -euo pipefail
install -d -m 755 /opt/quantivo-broker-gateway
if ! id quantivo-gateway >/dev/null 2>&1; then
  useradd --system --home-dir /opt/quantivo-broker-gateway --shell /usr/sbin/nologin quantivo-gateway
fi
install -m 644 -o quantivo-gateway -g quantivo-gateway /tmp/quantivo-gateway.py /opt/quantivo-broker-gateway/gateway.py
rm -f /tmp/quantivo-gateway.py
cat > /etc/systemd/system/quantivo-broker-gateway.service <<'UNIT'
[Unit]
Description=Quantivo broker egress probe
After=network-online.target

[Service]
Type=simple
User=quantivo-gateway
Group=quantivo-gateway
WorkingDirectory=/opt/quantivo-broker-gateway
ExecStart=/usr/bin/python3 /opt/quantivo-broker-gateway/gateway.py
Environment=GATEWAY_BIND=127.0.0.1
Environment=GATEWAY_PORT=8010
Environment=LIVE_TRADING_ENABLED=false
Restart=on-failure
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable quantivo-broker-gateway
systemctl restart quantivo-broker-gateway
sleep 1
if ! systemctl is-active --quiet quantivo-broker-gateway; then
  journalctl -u quantivo-broker-gateway -n 40 --no-pager
  exit 1
fi
curl -fsS http://127.0.0.1:8010/health
printf '\n'
curl -fsS http://127.0.0.1:8010/egress
printf '\n'
code=$(/usr/bin/curl -sS -o /tmp/quantivo-order-refusal -w '%{http_code}' -X POST http://127.0.0.1:8010/orders -H 'Content-Type: application/json' -d '{"api_key":"kitekey12345678","access_token":"not-a-real-token-value","exchange":"NSE","tradingsymbol":"SBIN","transaction_type":"BUY","order_type":"MARKET","product":"MIS","quantity":1,"tag":"abc123","market_protection":1,"variety":"regular"}')
printf '%s\n' "$code"
if ! /bin/grep -q trading_disabled /tmp/quantivo-order-refusal; then
  /bin/cat /tmp/quantivo-order-refusal || true
  printf '\n'
  exit 1
fi
/bin/rm -f /tmp/quantivo-order-refusal
test "$code" = "403"
'@

$utf8 = New-Object System.Text.UTF8Encoding $false
$remoteFile = Join-Path $env:TEMP "quantivo-gateway-remote.sh"
[System.IO.File]::WriteAllText($remoteFile, ($remote -replace "`r", "") + "`n", $utf8)
& scp @sshArgs $remoteFile "${target}:/tmp/quantivo-gateway-remote.sh"
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
& ssh @sshArgs $target "bash /tmp/quantivo-gateway-remote.sh"
exit $LASTEXITCODE
