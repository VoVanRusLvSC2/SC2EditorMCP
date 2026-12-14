[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Package,
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-f]{64}$')][string]$ManifestSha256,
    [string]$UpdatePackage,
    [ValidatePattern('^[0-9a-f]{64}$')][string]$UpdateSha256,
    [switch]$DeveloperHost
)
$ErrorActionPreference = 'Stop'
if (!$DeveloperHost) {
    $os = Get-CimInstance Win32_OperatingSystem
    if ($os.ProductType -ne 1 -or [int]$os.BuildNumber -lt 22000 -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
        throw 'Requires Windows 11 x64'
    }
    foreach ($name in 'node','git','python','cl','msbuild','devenv') {
        if (Get-Command "$name.exe" -CommandType Application -ErrorAction SilentlyContinue) {
            throw "Clean host prerequisite failed ($name.exe present)"
        }
    }
}
if (!$UpdatePackage) {
    $UpdatePackage = $Package
    $UpdateSha256 = $ManifestSha256
}
if (!$UpdateSha256) { throw 'Trusted update digest required' }
function Confirm-TestPackage([string]$Source,[string]$Expected) {
    $packageRoot = (Resolve-Path -LiteralPath $Source).Path
    $hash = (Get-FileHash -LiteralPath (Join-Path $packageRoot 'SC2MCP-SHA256.json') -Algorithm SHA256).Hash
    if ($hash -ne $Expected) { throw 'Unexpected package digest' }
    $entries = Get-Content -Raw -LiteralPath (Join-Path $packageRoot 'SC2MCP-SHA256.json') | ConvertFrom-Json
    foreach ($name in 'SC2MCP.ps1','runtime/node.exe','manage-install.mjs') {
        $pin = $entries | Where-Object { $_[0] -eq $name }
        if (!$pin -or $pin[1] -ne (Get-FileHash -LiteralPath (Join-Path $packageRoot $name) -Algorithm SHA256).Hash) {
            throw "Bootstrap identity mismatch ($name)"
        }
    }
    return $packageRoot
}
$base = Confirm-TestPackage $Package $ManifestSha256
$next = Confirm-TestPackage $UpdatePackage $UpdateSha256
$root = Join-Path $env:TEMP ('sc2-managed-' + [guid]::NewGuid().ToString())
function Invoke-TestSlot([string]$Source,[string]$Hash,[string]$Operation) {
    $json = & (Join-Path $Source 'SC2MCP.ps1') -Action $Operation -InstallRoot $root -Package $Source -ManifestSha256 $Hash
    return ($json -join [Environment]::NewLine | ConvertFrom-Json)
}
$first = Invoke-TestSlot $base $ManifestSha256 install
$update = Invoke-TestSlot $next $UpdateSha256 update
if (!$first.id -or !$update.id -or $first.id -eq $update.id) { throw 'Missing staged update' }
$doctor = Invoke-TestSlot $next $UpdateSha256 doctor
if (!$doctor.installed) { throw 'Doctor failed' }
$repair = Invoke-TestSlot $next $UpdateSha256 repair
if (!$repair.id -or $repair.id -eq $update.id) { throw 'Repair did not switch slots' }
$rollback = Invoke-TestSlot $base $ManifestSha256 rollback
if ($rollback.id -ne $first.id) { throw 'Rollback selected the wrong slot' }
[pscustomobject]@{
    kind = $(if ($DeveloperHost) {'developer'} else {'clean-win11-x64'})
    path = $root
    distinctPackages = ($ManifestSha256 -ne $UpdateSha256)
    installed = $first.id
    updated = $update.id
    repaired = $repair.id
    rolledBack = $rollback.id
    optional = $doctor.optional
} | ConvertTo-Json -Depth 12
