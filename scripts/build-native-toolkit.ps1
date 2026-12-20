param([string]$Python = 'python')
# Build a private development runtime from the reviewed upstream revision.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pin = Get-Content -Raw -LiteralPath (Join-Path $root 'native-toolkit-release.json') | ConvertFrom-Json
$revision = $pin.sourceBuild.commit
if ($revision -cnotmatch '^[a-f0-9]{40}$' -or $pin.repository -cne 'VoVanRusLvSC2/SC2EditorToolkit') { throw 'Invalid source pin' }
$runtime = Join-Path $root '.native-toolkit-runtime'
$target = Join-Path $runtime "source-$revision"
if (Test-Path -LiteralPath $target) { throw "Runtime already present at $target. Preserve it before rebuilding." }
$stage = Join-Path $runtime ("build-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$checkout = Join-Path $stage 'src'
function Invoke-CheckedProgram([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)" }
}
Invoke-CheckedProgram 'git' @('init','--quiet',$checkout)
Invoke-CheckedProgram 'git' @('-C',$checkout,'fetch','--depth=1',"https://github.com/$($pin.repository).git",$revision)
Invoke-CheckedProgram 'git' @('-C',$checkout,'checkout','--detach',$revision)
if ((git -C $checkout rev-parse HEAD) -cne $revision) { throw 'Unexpected Toolkit revision' }
$venv = Join-Path $stage 'venv'
Invoke-CheckedProgram $Python @('-m','venv',$venv)
$py = Join-Path $venv 'Scripts/python.exe'
Push-Location $checkout
try {
    Invoke-CheckedProgram $py @('-m','pip','install','-r','requirements-build.txt')
    & ./scripts/install-mpqcli.ps1
    if ((Get-FileHash -LiteralPath 'tools/mpqcli/mpqcli.exe').Hash -ne 'efed6d68060b70b5f71b383f3dc3b87db84ff1a299f02f8e32ae6be93eb6dcfc') { throw 'Unexpected mpqcli hash' }
    & ./build.ps1 -Python $py
    & ./package.ps1 -Python $py -WithVulkan
    if ((git rev-parse HEAD) -cne $revision -or (git status --porcelain --untracked-files=no)) { throw 'Source changed during build' }
    $dist = Join-Path $checkout 'dist'
    $entry = 'SC2NativeMCP.exe'
    $receipt = [ordered]@{
        sourceCommit = $revision
        version = $pin.sourceBuild.version
        nativeProtocol = $pin.nativeProtocol
        executable = $entry
        executableSha256 = (Get-FileHash -LiteralPath (Join-Path $dist $entry)).Hash.ToLowerInvariant()
    }
    $json = $receipt | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $dist 'sc2-mcp-runtime.json'), $json, [Text.UTF8Encoding]::new($false))
    [IO.Directory]::Move($dist, $target)
    Write-Output "Installed private Toolkit $revision. Restart the MCP server to load it."
} finally { Pop-Location }
