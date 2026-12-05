# Sync quantivo-mobile to Vultr and restart Wave 2 units.
#
#   .\deploy\vultr\sync.ps1
#   .\deploy\vultr\sync.ps1 -Key $env:USERPROFILE\.ssh\vultr
#   .\deploy\vultr\sync.ps1 -Install
#
# Copies the working tree (not git-only) so uncommitted Wave 2 work can ship.
# Does not copy backend/.env, Telegram sessions, or local secrets.

param(
    [string]$Server = "139.84.177.175",
    [string]$User = "root",
    [string]$Key = "",
    [string]$RepoDir = "/opt/quantivo-mobile",
    [switch]$Install
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$sshArgs = @("-o", "StrictHostKeyChecking=accept-new", "-o", "BatchMode=yes")
if ($Key -ne "") {
    if (-not (Test-Path $Key)) { throw "SSH key was not found: $Key" }
    $sshArgs += @("-i", $Key)
} elseif (Test-Path (Join-Path $env:USERPROFILE ".ssh\vultr")) {
    $sshArgs += @("-i", (Join-Path $env:USERPROFILE ".ssh\vultr"))
}

$target = "${User}@${Server}"
$stamp = Get-Date -Format "yyyyMMddHHmmss"
$tarName = "quantivo-mobile-sync-$stamp.tgz"
$localTar = Join-Path $env:TEMP $tarName

Write-Host "Packing $Root -> $localTar"
Push-Location $Root
try {
    & tar -czf $localTar `
        --exclude=.git `
        --exclude=node_modules `
        --exclude=.venv `
        --exclude=backend/.venv `
        --exclude=backend/.env `
        --exclude=__pycache__ `
        --exclude=.pytest_cache `
        --exclude="*.pyc" `
        backend deploy docs
    if ($LASTEXITCODE -ne 0) { throw "tar failed" }
} finally {
    Pop-Location
}

& scp @sshArgs $localTar "${target}:/tmp/$tarName"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Remove-Item $localTar -Force

$doInstall = if ($Install) { "1" } else { "0" }
$remote = @"
set -euo pipefail
REPO='$RepoDir'
TAR='/tmp/$tarName'
INSTALL='$doInstall'
install -d -m 755 "`$REPO"
tar -xzf "`$TAR" -C "`$REPO"
rm -f "`$TAR"
chown -R quantivo-mobile:quantivo-mobile "`$REPO" 2>/dev/null || true
if [ "`$INSTALL" = "1" ]; then
  bash "`$REPO/deploy/vultr/install-remote.sh"
else
  if [ -x "`$REPO/.venv/bin/pip" ]; then
    "`$REPO/.venv/bin/pip" install -e "`$REPO/backend[feeds,quotes]" -q
  fi
  if [ -f "`$REPO/backend/.env" ]; then
    set -a
    # shellcheck disable=SC1091
    . "`$REPO/backend/.env"
    set +a
    cd "`$REPO/backend"
    "`$REPO/.venv/bin/alembic" upgrade head
  fi
  systemctl restart quantivo-mobile-api
  sleep 2
  systemctl restart quantivo-mobile-feed || true
  sleep 2
  systemctl is-active quantivo-mobile-api
  curl -fsS http://127.0.0.1:8080/health
  printf '\n'
fi
"@

$utf8 = New-Object System.Text.UTF8Encoding $false
$remoteFile = Join-Path $env:TEMP "quantivo-mobile-sync-remote.sh"
[System.IO.File]::WriteAllText($remoteFile, ($remote -replace "`r", "") + "`n", $utf8)
& scp @sshArgs $remoteFile "${target}:/tmp/quantivo-mobile-sync-remote.sh"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& ssh @sshArgs $target "bash /tmp/quantivo-mobile-sync-remote.sh"
exit $LASTEXITCODE
