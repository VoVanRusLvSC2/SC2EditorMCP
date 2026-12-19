# Standalone adapter tests only. No Editor, loader, map or game is used.
[CmdletBinding()]
param([string]$BuildRoot = $env:TEMP, [string]$RecoveredRoot, [switch]$Extended)
$ErrorActionPreference = 'Stop'
$root = Join-Path $BuildRoot ('sc2-live-offline-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $root | Out-Null
$cmake = $env:SC2_LIVE_CMAKE
if (!$cmake) {
  $vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio/Installer/vswhere.exe'
  $cmake = & $vswhere -products '*' -find '**/cmake.exe' | Select-Object -Last 1
}
$options = @()
if ($Extended -and !$RecoveredRoot) { throw "Extended checks require -RecoveredRoot" }
if ($RecoveredRoot) {
  # Only reviewed inputs, isolated from other files in the external checkout.
  $models = Join-Path $root 'models'
  $source = Join-Path $RecoveredRoot '97563/Modules'
  $pins = Get-Content -Raw -LiteralPath "$PSScriptRoot/live-offline/models.json" | ConvertFrom-Json
  if ($Extended) {
    $suite = Get-Content -Raw -LiteralPath "$PSScriptRoot/live-offline/models-extended.json" | ConvertFrom-Json
    $pins = $suite.inputs
    $options += '-DEXTENDED_MODELS=ON'
  }
  foreach ($pin in $pins.PSObject.Properties) {
    $target = Join-Path $models $pin.Name
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $target))
    Copy-Item -LiteralPath (Join-Path $source $pin.Name) -Destination $target
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $pin.Value) {
      throw "Unreviewed model input $($pin.Name)"
    }
  }
  $options += '-DRECOVERED_MODELS=ON'
}
& $cmake -S "$PSScriptRoot/live-offline" -B $root -G 'Visual Studio 17 2022' -A x64 @options
if ($LASTEXITCODE) { throw 'Configure failed' }
& $cmake --build $root --config Release
if ($LASTEXITCODE) { throw 'Native build failed' }
& "$root/Release/tree-offline.exe"
if ($LASTEXITCODE) { throw 'Tree checks failed' }
if ($RecoveredRoot) {
  if ($Extended) {
    $ctest = Join-Path (Split-Path -Parent $cmake) 'ctest.exe'
    & $ctest --test-dir $root -C Release --output-on-failure --no-tests=error
    if ($LASTEXITCODE) { throw "Extended model checks failed" }
  }
  foreach ($probeName in 'tree_refresh','wave_columns','table_refresh','contracts') {
    & "$root/Release/$probeName.exe"
    if ($LASTEXITCODE) { throw "Model failed $probeName" }
    Write-Output "97563 model passed $probeName"
  }
}
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$bridge = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../native/live-editor')).Path
$probe = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'live-offline/Poll.cs')).Path
$binary = Join-Path $root 'poll.exe'
$files = 'Program.cs','MemoryData.cs','ArchiveIdentity.cs','DesktopContext.cs','PortableDocumentRefresh.cs','PortableTerrain.cs','PortableHistory.cs' | ForEach-Object {Join-Path $bridge $_}
& $csc /nologo /target:exe /main:OfflineProbe /platform:x64 /optimize+ /reference:System.Web.Extensions.dll "/out:$binary" $probe @files
if ($LASTEXITCODE) { throw 'C# build failed' }
& $binary
if ($LASTEXITCODE) { throw 'Poll checks failed' }
