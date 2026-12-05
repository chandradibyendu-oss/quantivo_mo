# Grant the admin role on the Vultr mobile database.
# The phone must have signed in once on the app first.
#
#   .\deploy\vultr\grant-admin.ps1 7980699083
#   .\deploy\vultr\grant-admin.ps1 9876543210 -Key $env:USERPROFILE\.ssh\vultr
#
# Then sign out and sign in again on the phone so Account shows Admin.

param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Phone,
    [string]$Server = "139.84.177.175",
    [string]$User = "root",
    [string]$Key = ""
)

$ErrorActionPreference = "Stop"

$digits = ($Phone -replace "[^\d]", "")
if ($digits.Length -eq 12 -and $digits.StartsWith("91")) {
    $digits = $digits.Substring(2)
}
if ($digits.Length -ne 10) {
    throw "Pass a 10-digit Indian mobile number (with or without +91)."
}

$sshArgs = @("-o", "StrictHostKeyChecking=accept-new", "-o", "BatchMode=yes")
if ($Key -ne "") {
    if (-not (Test-Path $Key)) { throw "SSH key was not found: $Key" }
    $sshArgs += @("-i", $Key)
} elseif (Test-Path (Join-Path $env:USERPROFILE ".ssh\vultr")) {
    $sshArgs += @("-i", (Join-Path $env:USERPROFILE ".ssh\vultr"))
}

$target = "${User}@${Server}"
$remote = @"
set -euo pipefail
cd /opt/quantivo-mobile/backend
set -a
# shellcheck disable=SC1091
. ./.env
set +a
/opt/quantivo-mobile/.venv/bin/python -m app.grant_admin $digits
"@

$utf8 = New-Object System.Text.UTF8Encoding $false
$remoteFile = Join-Path $env:TEMP "quantivo-grant-admin-remote.sh"
[System.IO.File]::WriteAllText($remoteFile, ($remote -replace "`r", "") + "`n", $utf8)

& scp @sshArgs $remoteFile "${target}:/tmp/quantivo-grant-admin-remote.sh"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& ssh @sshArgs $target "bash /tmp/quantivo-grant-admin-remote.sh"
$code = $LASTEXITCODE
if ($code -eq 0) {
    Write-Host "Admin granted for $digits. Sign out and sign in on the phone, then open Account -> Admin."
}
exit $code
