[CmdletBinding()]
param(
    [Parameter(Position=0,Mandatory=$true)]
    [ValidateSet('install','doctor','update','rollback','repair')]
    [string] $Action,
    [string] $InstallRoot = (Join-Path $env:LOCALAPPDATA 'SC2EditorMCP\releases'),
    [string] $Package,
    [ValidatePattern('^[0-9a-f]{64}$')][string] $ManifestSha256
)
$ErrorActionPreference = 'Stop'
if (-not $Package) {
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'BUILD-INFO.json')) {
        $Package = $PSScriptRoot
    } else {
        $Package = Join-Path $PSScriptRoot 'release\SC2-UI-Workbench-Windows'
    }
}
$manager = Join-Path $PSScriptRoot 'scripts\manage-install.mjs'
if (-not (Test-Path -LiteralPath $manager)) { $manager = Join-Path $PSScriptRoot 'manage-install.mjs' }
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -CommandType Application).Source }
$commandArgs = @($manager,$Action,$InstallRoot,$Package)
if ($ManifestSha256) { $commandArgs += $ManifestSha256 }
& $node @commandArgs
if ($LASTEXITCODE -ne 0) { throw "SC2MCP $Action failed ($LASTEXITCODE)" }
