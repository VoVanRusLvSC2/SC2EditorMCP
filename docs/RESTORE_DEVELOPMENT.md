# Restore a development checkout

Use a fresh Windows directory with Git, Node.js 24, PowerShell 7, Python 3.10+
and MSVC x64 build tools with a Windows SDK. See the [installation guide](../README.md)
for additional integrations. Install StarCraft II and Editor separately.

```powershell
git clone https://github.com/VoVanRusLvSC2/SC2EditorMCP.git
Set-Location SC2EditorMCP
npm ci
npm run build
npm run native:source
```

For the 98745 Data audit and Terrain fixes use the source build pinned in
[native-toolkit-release.json](../native-toolkit-release.json). The older
prebuilt release has different capabilities. Restart MCP and check
`editor.status` with `connect: true` against the pinned source commit,
then use `editor.tools` to enumerate the adapter methods. Recreate local
adapter paths and the client configuration for the new checkout.
The Galaxy parser and highlighting use Talv's pinned plaxtony 1.10.5.
The matching VS Code extension remains a fallback for older installations.

Before removing an old checkout, separately retain maps, mods, pending
workspace edits, transaction backups, local configuration, approved private
dependency sources and any required QA artifacts. Git does not restore these.
Keep credentials outside the repository. See [test storage](PROJECT_TESTS.md).

## Cumulative checks on 2026-12-20

The [command inventory](COMMAND_CHECKS_2026-12-20.csv) records a scenario per
command from the cumulative run through 4e602df. The hashes identify local
evidence files. Those files are not included. Several commands share one
scenario. This is historical evidence, not a clean-install certification.

- 658 offline scenarios, including simulated transports, 9 Toolkit checks
  and 15 Editor or game checks passed.
- `editor.data.audit` traversed 109 catalogs and serialized 6,516,585 values.
  Reference coverage was incomplete, including 3,031 unknown references.
- `ui.runtime_probe` returned handles even for the missing control. Actual
  template loading remains unconfirmed.
- `game.attach` failed the legacy window activation guard on Intel UHD.
  The Vulkan runtime required VK_KHR_load_store_op_none on this machine.

Repeat the three outstanding checks in isolated sessions on private test maps
before beta acceptance. Keep the existing safety guards enabled.
