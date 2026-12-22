# SC2EditorMCP

[Engineering guide, workflow examples and Windows diagnostics](docs/ENGINEERING.md)


[Current engineering guide](docs/ENGINEERING.md) · [Session status and task guides](docs/ENGINEERING.md#start-a-session) · [Windows installation and rollback](docs/ENGINEERING.md#windows-lifecycle)

Build and edit StarCraft II maps and mods through an MCP client. You can turn a Galaxy mission into editable trigger folders, create heroes with native abilities, or edit a map already open in the Galaxy Editor. The server runs locally.

**Using the Windows 1.22 portable build.** Open the self-extracting EXE and choose
a destination folder. Inside the extracted folder, launch `SC2-UI-Workbench.exe`
for the browser interface or configure your MCP client to run `SC2-MCP.cmd` with
your map workspace as its argument. Both launchers use the included Node.js.
For managed installation and diagnostics, the same folder includes
`SC2MCP.ps1`. Game Toolkit is installed separately. For ModKit, run `npm run modkit:setup` to install the pinned public upstream dependencies. [ModKit setup](docs/MODKIT_INTEGRATION.md)

**[SC2 Data Helper optimizer](docs/DATA_FAMILY_LAYOUT.md)** updates automatically on Windows. Use `data.optimizer_status` to check the installed version, then preview family export, collection edits, unused records, duplicate consolidation or GameData imports from another project.

**[Localization Editor SC2 KSP](docs/LOCALIZATION.md)** automatically tracks the latest stable release. Use `text.localization_inspect` and `text.translate_map` for component folders and packed SC2Map or SC2Mod files. `text.localizer_status` checks the engine and available providers.

## Build your first mission on Windows

Factory Raid is a small playable mission. You protect a barracks and destroy two factories. The example builds a new map from the included Galaxy script and opens it in the StarCraft II Editor.

**Install once.** You need StarCraft II with its Editor, Git, Node.js **24.x**, Python 3.10+ on PATH as `python`, and Visual Studio C++ Build Tools with CMake 3.25+. Use Developer PowerShell for Visual Studio. Start in the SC2EditorMCP checkout.

```powershell
npm ci
npm run build
npm run archive:build
git clone --branch v3.2.6 --depth 1 https://github.com/VoVanRusLvSC2/SC2-Galaxy-Trigger-Recovery.git work/trigger-recovery
npm --prefix work/trigger-recovery run setup:public
```

The archive build also checks Visual Studio for CMake. To select a specific installation, set `SC2_MCP_CMAKE` to the full path of the Visual Studio CMake executable and rerun `npm run archive:build`.

**Build and open.** Run the following in the same checkout. For a custom game installation, set `SC2_CASC_ROOT` to the folder containing `StarCraft II Editor_x64.exe`.

```powershell
$env:SC2_TRIGGER_RECOVERY_ROOT = (Resolve-Path work/trigger-recovery).Path
if (!$env:SC2_CASC_ROOT) { $env:SC2_CASC_ROOT = Join-Path ${env:ProgramFiles(x86)} 'StarCraft II' }
$mission = node scripts/build-factory-raid.mjs | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$mission.candidate) { throw 'Mission build failed. Read the error above.' }
$mission | Select-Object candidate, status, strictExact, typedComplete, folders
& (Join-Path $env:SC2_CASC_ROOT 'StarCraft II Editor_x64.exe') $mission.candidate
```

**Find the triggers.** In the Editor, choose **Module > Triggers** (F6). Expand **MAIN > BRIEFING** and select **Briefing**. Its Actions list should include a **UI - Signal** call with the opening message. Look under **OBJECTIVE** for the two factories and the barracks, and under **FUNCTIONS > RADIO** for **Signal** and its message parameter.

With the optional **AI Assistant** panel, select **Briefing**, choose **+ > Add editor selection**, and ask it to list the event, actions and message passed to **Signal**. [Using the panel](docs/AI_BUTTON_MODULE.md#inspect-a-mission-trigger)

The expected receipt has `strictExact=true`, `typedComplete=true`, six moved elements and an empty `folders.issues` list. A `review` receipt with a candidate means a map is available for inspection. Open `$mission.report` for the detailed comparison. Compiling in the Editor and playing each ending are separate checks.

## Which Editor mode do I need?

| Task | Mode and components |
| --- | --- |
| Open a map and press F6 yourself | The standard StarCraft II Editor opens the generated GUI directly. |
| Inspect or edit the open document with MCP | Use `editor-live`. Build the window bridge with `npm run live:build` and the visible Editor adapter with `npm run live:memory:build`. The trigger tree and detail tools use `sc2-mcp-live-data.dll`. The optional chat panel uses `SC2AIButton.dll`. |
| Compile or test save/reopen on a private copy | Run `npm run native:setup`. The pinned Toolkit manages a hidden Editor with `SC2StartupBootstrap.dll` and `SC2NativeBridge.dll`. Use `editor.check` and poll `editor.job`. |

**Check the Editor build before starting a hidden worker.** The pinned Toolkit targets build 98310. For build 98745, use the [local Toolkit 1.2 configuration](docs/NATIVE_EDITOR.md#editor-build-98745). Opening the map manually with F6 requires no Toolkit.

For a GUI review, use `live.windows` to match the **Triggers** window to the candidate path, then read `live.trigger.tree` and `live.trigger.details`. [Visible Editor](docs/EDITOR_LIVE.md) · [Hidden checks](docs/NATIVE_EDITOR.md) · [AI Assistant](docs/AI_BUTTON_MODULE.md)

## Connect an MCP client

Install Node.js 20 or later. From a source checkout run:

```powershell
npm ci
npm run build
```

Configure your MCP client's **stdio** server with command `node`, the absolute path to `dist/index.js` as its argument, and these environment variables:

| Variable | Value |
| --- | --- |
| `SC2_UI_ROOT` | Absolute workspace directory. Use the directory containing the archive for recovery, or unpacked map components for Data edits. |
| `SC2_MCP_PROFILE` | `workflow` for saved files and task discovery, or `editor-live` for the open document. |

Connect and call **`modkit.capabilities` with `{}`**. Confirm that `selection.profile` and `selection.modules` match the task. In the workflow profile, call `modkit.author_help` with `{"section":"index"}` for the task menu. If a tool is hidden, look it up with `modkit.tools` and enable it with `modkit.enable_tools`. For archive operations configure the MPQ helper included in the Windows portable package. [Windows installation](windows/README-WINDOWS.md) · [Archive setup](docs/RUNTIME_AND_ARCHIVES.md)

## Choose a task

| Goal | Start here | Result |
| --- | --- | --- |
| Generate an original campaign map | Follow the [campaign composition walkthrough](docs/WORLD_COMPOSITION_SEARCH.md#resuming-from-a-clean-checkout) with the supplied brief and a separate output directory. | Packed map, planning decisions and a static quality report. Editor and game checks are separate. |
| Write a mission on an existing map | Read the [Factory Raid walkthrough](docs/AUTHORING_MODULES.md#factory-raid). Inspect placed IDs and define the stages and outcomes. | Mission source, shared radio function and folder assignments for a bundled map |
| Convert Galaxy to GUI | Call `recovery.status`, then `recovery.build` with the [example request](examples/authoring/factory-raid.json). | A separate editable candidate archive, its hash and the comparison report |
| Create a batch of heroes | Pass the [hero commands](examples/authoring/foundry-heroes.txt) to `modkit.author` in plan mode, then save. [Inputs and checks](docs/AUTHORING_MODULES.md#hero-batch) | Two derived units, independent actors, abilities, buttons and card bindings |

For another task, use the [module index](docs/AUTHORING_MODULES.md#module-index). It covers campaign planning, edits in the open Editor and the other supported areas. To request just one workflow from the server, pass `mission`, `galaxy` or `heroes` as the `section` of `modkit.author_help`.

## Check the result

- **Saved components.** `trigger.validate` checks the GUI graph. `data.validate` checks the active catalog. For recovered Galaxy, inspect the candidate variant's `typedComplete` and `comparison.strictExact`.
- **Native Editor.** Compile the specific candidate and read its diagnostics. Save/reopen is a separate check. [Editor backend](docs/NATIVE_EDITOR.md)
- **Game.** Use `project.test.plan`, then run the prepared checks on the packed revision. Verify the intended win/loss, ability event, damage and presentation in SC2. [Map tests](docs/PROJECT_TESTS.md)

## Where to change the code

| Path | Responsibility |
| --- | --- |
| [src/app](src/app) | Server assembly, public command help, parsing, execution modes and batch dispatch |
| [src/modules](src/modules) | Gameplay and map-component operations |
| [src/core](src/core) | Workspace, drafts, saved revisions and grouped writes |
| [src/tests](src/tests) | Regression tests for server and module behavior |

Run `npm run test:authoring` for command parsing, hero recipes and recovery-folder lookup. For the full developer suite, run `npm run test:fixtures` once in a clone with full history, build the native helpers with `npm run archive:build` and `npm run casc:build`, then run `npm test`. The CASC build downloads the pinned CascLib source. Integrations that use an external Editor or game toolkit also need their respective runtimes. Reconnect the client after rebuilding. [Test setup](docs/VERIFICATION.md#reproduce-the-authoring-checks) · [Architecture](docs/ARCHITECTURE.md) · [Repository layout](docs/REPOSITORY_STRUCTURE.md) · [Browser workbench](docs/GUI_WORKBENCH.md) · [Publication](PUBLISHING.md)

## Boss encounters on existing maps

See [encounter authoring and checks](docs/BOSS_ENCOUNTERS.md) for AI declarations,
shared Data links, an independent pulse, native GUI phases and boss bars.
Install the optional [pinned encounter libraries](docs/BOSS_ENCOUNTERS.md#offline-dependencies)
to enable ModKit entity cards, graph analysis and historical Galaxy/UI comparisons.
Source acknowledgments from the project owner: **vise** and **tavl**
(**Talv** in the existing research credits), alongside the ModKit contributors.
See [credits and source boundaries](CREDITS.md).

## License and credits

Original code: Copyright (c) 2026 **VoVanRusLvSC2**
(vladimir.lencmanis@gmail.com), under the [custom attribution license](LICENSE).
Projects using our code or modules must credit VoVanRusLvSC2 and identify
SC2Editor-MCP-Codex as their source in README, Credits or About, in addition to
retaining copyright and license notices. Surface Toolkit author: **vise**
(attribution provided by the project owner). Third-party components retain their
own licenses; see [credits](CREDITS.md) and [license scope](THIRD_PARTY_LICENSES.md).
