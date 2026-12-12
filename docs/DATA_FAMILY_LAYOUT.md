# SC2 Data Helper optimizer

The optimizer is a separate MCP module in `src/modules/optimizer`. Its tools
share the Data profile, workspace read tracking, drafts, grouped saves and
backups. Use an **extracted** map or mod with a `Base.SC2Data/GameData`
directory. Save or discard pending drafts before analysis. Packed map editing
and the open Editor's unsaved in-memory state are outside this module.

## Automatic updates

After a normal `npm ci` and `npm run build`, start the server. On Windows,
`data.optimizer_status` or the first native operation downloads the newest
compatible portable release from [StarCraft-II-Data-Helper](https://github.com/VoVanRusLvSC2/StarCraft-II-Data-Helper/releases).
Prereleases are included because the three catalog operations first shipped in
4.0 Beta 4. No installer is launched. The loader checks the GitHub asset URL,
byte count and SHA-256, extracts a private copy and exercises all three commands
on disposable data before switching the active version. It checks again on
demand every 24 hours. An update failure keeps the last verified executable
available with a warning. A missing or altered executable cannot be a fallback.
The server does not send map data to GitHub. All analysis runs locally.

The default cache is `.data-helper-runtime` next to the server's package.json.
Set `SC2_DATA_HELPER_HOME` to an external directory if the install is read-only.
The cache can be rebuilt after a clean clone. Keep it outside the map.
The following commands force a check from the checkout directory.

```powershell
npm run optimizer:update
$env:SC2_DATA_HELPER_CHANNEL = "main"
$env:QTDIR = "C:\Qt\6.8.2\msvc2022_64"
npm run optimizer:update
```

Set `SC2_DATA_HELPER_CHANNEL=main` in the server environment to follow the
upstream main branch across restarts. This opt-in channel clones the verified
HEAD into a temporary directory, builds the probe with Git, CMake 3.24+,
Visual Studio C++ tools and Qt 6.5+ including LinguistTools, deploys Qt and
the catalog schemas, GUI bindings and rules, and runs the same self-tests. Set `CMAKE_COMMAND` to the
CMake executable if needed. Release and main caches are independent.
A local absolute path in `SC2_DATA_HELPER_PROBE` or a one-line
`.sc2-data-helper-probe` file pins a specific executable and disables automatic
downloads. The environment variable takes precedence. Keep the Qt runtime and
the complete resources directory next to a pinned executable.

## Commands

| Tool | Example arguments | Result |
|---|---|---|
| `data.optimizer_status` | `{}` | Active version, channel, update result and any fallback warning |
| `data.family_layout` | `{}` | Family catalog paths and record counts from the saved local XML |
| `data.collection_add` | `{"collection":"Hero","objects":["Actor,Hero","Button,Hero"]}` | Proposed additions to an existing Data Collection |
| `data.helper_unused` | `{}` | Unused record candidates. To select a record, use `{"objects":["Effect,OldHit"]}` |
| `data.merge_duplicates` | `{}` | Local groups with the same XML apart from the record ID |
| `data.merge_duplicates` | `{"keep":"Unit,Original","remove":["Unit,Copy"]}` | Review a particular consolidation and typed reference redirects |
| `data.merge_project` | `{"source":".sc2mcp-import/Other.SC2Map"}` | Preview an additive import from a second extracted project's GameData |

All map operations default to preview. For `data.family_layout`, use
`dryRun=false` to export a **new** Base.SC2Data tree under
`.sc2mcp-output`, including GameData.xml. The source remains untouched.
For edits, `dryRun=false` stages a group. Use `modkit.save` on a group member
to save the group, or request `dryRun=false, stage=false` to save directly
with backups. Review the plan before applying. Empty removal selections never
authorize mass deletion. DataRecord membership protects selected records.

The two merge commands are implemented by MCP. They do not require a separate
native installation or access to GitHub. Duplicate merges require explicit
identities in the same catalog with matching XML. They redirect literal typed
references in active catalogs and supported Objects, Triggers and Galaxy
consumers. Unknown references can block a merge. Dynamic game behavior and
external dependency consumers require separate verification.

For project import, place the donor in a private `.sc2mcp-import` directory,
or set `SC2_DATA_IMPORT_ROOT` to the parent folder of external donor projects
in the server environment and use a relative `source`. A donor is read-only.
Select a subset with `objects` using Catalog,ID pairs. The importer skips
identical declarations, reports excluded defaults and refuses an entire
conflicting group. It respects explicit includes. Loose file discovery is
reported as unverified. Only named local GameData records transfer. Assets,
map geometry, triggers, localization, inherited defaults and mod dependencies
are outside this import. Verify dependencies and test in the client before use.

The workflow profile exposes these tools through `modkit.batch`. Example for
`scripts/mcp-session.mjs --root <components>` over JSONL input.

```json
{"tool":"data.optimizer_status","args":{}}
{"tool":"data.family_layout","args":{}}
{"tool":"data.helper_unused","args":{}}
```

## Verification

Run the following after building. To include native tests, set
`SC2_DATA_HELPER_PROBE` to a verified executable for the test process.

```powershell
node --import ./scripts/test-storage.mjs --test dist/tests/optimizer.test.js dist/tests/familyLayout.test.js dist/tests/helperActions.test.js
```
