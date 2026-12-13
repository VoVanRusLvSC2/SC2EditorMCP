# Windows PowerShell, bundled Node and the trusted portable directory.
[CmdletBinding()]
param([switch] $Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object Windows.Forms.Form
$form.Text = 'SC2EditorMCP Setup and diagnostics'
$form.ClientSize = New-Object Drawing.Size(740,540)
$form.MinimumSize = $form.Size
$form.StartPosition = 'CenterScreen'
function Add-SetupControl($Type,$Title,$X,$Y,$Width,$Height) {
    $control = New-Object ('Windows.Forms.' + $Type)
    $control.Text = $Title
    $control.SetBounds($X,$Y,$Width,$Height)
    $form.Controls.Add($control)
    return $control
}
$null = Add-SetupControl Label 'Install directory' 16 21 135 22
$root = Add-SetupControl TextBox (Join-Path $env:LOCALAPPDATA 'SC2EditorMCP\releases') 155 18 564 22
$null = Add-SetupControl Label 'Trusted manifest SHA' 16 55 139 22
$pin = Add-SetupControl TextBox '' 155 52 564 22
$null = Add-SetupControl Label 'Verified archive cache' 16 89 139 22
$cache = Add-SetupControl TextBox '' 155 86 564 22
$kits = Add-SetupControl CheckBox 'Install pinned Editor and Game Toolkits plus ModKit and SC2 IDA (authorized files required)' 16 119 700 23
$kits.Checked = $true
$output = Add-SetupControl TextBox 'Private validation build. Doctor checks installed files without opening a map.' 16 202 703 317
$output.Multiline = $true
$output.ReadOnly = $true
$output.ScrollBars = 'Vertical'
$output.Anchor = 'Top,Bottom,Left,Right'
$index = 0
foreach ($action in 'install','update','doctor','repair','rollback') {
    $button = Add-SetupControl Button $action (16 + 143*$index) 154 131 34
    $button.Add_Click({
        param($sender,$eventArgs)
        $command = $sender.Text
        try {
            $form.Enabled = $false
            $output.Text = 'Verifying files. Please wait.'
            $form.Refresh()
            $options = @{ InstallRoot = $root.Text; Action = $command }
            if ($command -in @('install','update')) {
                if ($pin.Text -notmatch '^[a-fA-F0-9]{64}$') { throw 'Enter the manifest SHA-256 from the trusted distribution.' }
                $options.ManifestSha256 = $pin.Text.ToLowerInvariant()
            }
            if ($kits.Checked -and $command -in @('install','update','repair')) {
                $options.Toolkits = $true
                if ($cache.Text) { $options.ArchiveCache = $cache.Text }
            }
            $output.Text = (& (Join-Path $PSScriptRoot 'SC2MCP.ps1') @options 2>&1 | Out-String)
        } catch { $output.Text = $_.Exception.Message } finally { $form.Enabled = $true }
    })
    $index++
}
try { if (!$Check) { $null = $form.ShowDialog() } } finally { $form.Dispose() }
