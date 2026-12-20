# Authoring modules

The workspace determines which bytes a tool reads. Recovery takes an archive and optional Galaxy file under the workspace root. Data, Text and GUI authoring operate on unpacked components. Live tools act on a document already open in the native Editor. Inspect `modkit.capabilities` for the active profile before choosing a route.

## Factory Raid

The [bundled Aegis Foundry](../maps/aegis-foundry/README.md) provides the placed objects. The [mission source](../examples/authoring/factory-raid.galaxy) adds an opening briefing and two objectives. Protect the allied barracks while destroying the eastern factory, then the northern factory. Losing the barracks ends the mission in defeat even if a factory falls on the same tick.

| Object | Map ID | Owner | Role |
| --- | ---: | ---: | --- |
| Barracks | 1 | 1 | Protected building |
| Factory | 5 | 2 | First target |
| Factory | 6 | 2 | Second target |

For the complete Windows commands, start with [Build your first mission](../README.md#build-your-first-mission-on-windows).

1. Set the workspace to the repository root, or copy the map and source to a workspace retaining their relative paths. Configure the MPQ helper and set `SC2_TRIGGER_RECOVERY_ROOT` to the prepared Recovery checkout. Call `recovery.status` and record the revision.
2. Pass the contents of [factory-raid.json](../examples/authoring/factory-raid.json) as the arguments to `recovery.build`. Each trigger, variable and shared function has a named destination. The source binds to placed objects with `UnitFromId`.
3. Open the returned `candidate`. Check the opening under MAIN, both factory conditions and the loss condition under OBJECTIVE, and the shared Signal function under FUNCTIONS. Its calls should have an editable message argument.
4. Read `strictExact` and `typedComplete` in the receipt. Match `recoveredCandidateSha256` to the variant in the full report. The final archive has its own `candidateSha256` after folder organization. Compile that archive in the Editor. Play a win route and a barracks-loss route to test behavior. [Recovery and existing GUI edits](TRIGGER_MCP.md#existing-mission-edits-and-galaxy-recovery)

To reproduce both endings, place the candidate as `FactoryRaid.SC2Map` beside the [victory](../examples/authoring/factory-raid-victory.json) and [defeat](../examples/authoring/factory-raid-defeat.json) manifests. From the server checkout, replace the workspace below with that directory. Omit `--live` to inspect the plans. Each live run uses a private copy and issues ordinary attack orders to test units. Victory requires the two factories to fall. Defeat requires the protected barracks to fall. The last check reads the game's result screen.

```powershell
node scripts/run-map-tests.mjs --workspace "E:/Maps/FactoryRaid" --manifest factory-raid-victory.json --manifest factory-raid-defeat.json --live
```

## Hero batch

For a playable example, import the Factory Raid candidate from the walkthrough into a disposable component workspace. The bundled Aegis Foundry layout alone also supports Data authoring; the game fixture needs the mission script. Select those unpacked components as `SC2_UI_ROOT`. Mount the installed Core, Liberty and Liberty Campaign packages with `casc.mount` for catalog and string lookup:

```json
{"packages":["Mods/Core.SC2Mod","Mods/Liberty.SC2Mod","Campaigns/Liberty.SC2Campaign"],"kinds":["catalogs","strings"],"locales":["enUS"],"maxFiles":2000}
```

Confirm the source units, impact model and button faces in the active dependencies. [CASC](CASC.md)

Pass the text of [foundry-heroes.txt](../examples/authoring/foundry-heroes.txt) as `script` to `modkit.author`. Start with `mode="plan"`; inspect the generated operations, card slots and reported issues. Submit the same text with `mode="save"` to write the group. The Warden has an area pulse. The Scout releases a smaller, delayed flare with a warning effect. Each has a separate main actor inheriting the source presentation. For one hero as structured input use `data.unit.with_spells`. [Data recipes](DATA_MCP.md#build-a-unit-and-its-spells-in-one-call)

To exercise the failure path, use a fresh workspace and give the second spell the first spell's ID. The conflicting ID should reject the group and leave its catalog and preload files at their previous revision. Commands for different files can form separate groups; an earlier saved group remains committed. Inspect the `compilation` receipt for expanded and grouped call counts.

Export the playable map as `FoundryHeroes.SC2Map` and place the [test manifest](../examples/authoring/foundry-playtest.json) beside it. From the server checkout, replace the workspace path below with that directory. The first command checks the plan. Add `--live` to run it with the configured Game Toolkit.

```powershell
node scripts/run-map-tests.mjs --workspace "E:/Maps/FoundryTest" --manifest foundry-playtest.json
```

The test creates both heroes and two enemy targets, issues each ability and checks the executing unit, damage (80 and 110) and impact actor. Inspect the captured frame for card layout and animation separately. [Game checks](PROJECT_TESTS.md)

## Module index

| Task | Input | First tool | Result | How to check it |
| --- | --- | --- | --- | --- |
| Missions and worlds | Campaign design or saved project | `world.plan_campaign` / `mission.inspect` | [Stages and objectives](MISSION_SDK.md) | Review the planned stages. Use `world.verify` or `mission.verify` to check a built revision. |
| Galaxy and GUI | Galaxy and archive, or GUI request and components | `recovery.status` / `trigger.author` | [Editable triggers and folders](TRIGGER_MCP.md) | Check the recovery comparison, compile the candidate and play each ending. |
| Data | Unpacked catalogs and their dependencies | `data.context` | [Units, actors, spells and cards](DATA_MCP.md) | Run `data.validate`, then exercise the unit and ability in SC2. |
| Galaxy source | Unpacked script components | `script.inspect` | [Galaxy source and symbols](TRIGGER_MCP.md) | Run `script.validate` and compile the packed revision in the Editor. |
| Catalog browser | Workspace data and its dependencies | `browse.index` | [Entries, usage and related records](BROWSE_PLACEMENT_MCP.md) | Resolve the ID and inspect its source in the active dependencies. |
| Objects and regions | Placed objects in map components | `placement.scan` | [Object IDs and placement plans](BROWSE_PLACEMENT_MCP.md) | Run `placement.validate` and compare type, owner and ID to the plan. |
| UI layouts | Layout files | `ui.list_files` | [Frames and registered assets](UI_APPLY_TRANSACTION.md) | Run `ui.validate` and inspect the frame at game resolution. |
| Text and styles | Locale and style files | `text.context` | [Localized strings and font styles](TEXT_MCP.md) | Read the edited locale and inspect its rendered text. |
| Cutscenes | Scene components | `cutscene.list_files` | [Timelines and actors](CUTSCENE_MCP.md) | Blend animations, light every shot and run `cutscene.validate`. [Check joins, cuts and lighting](CUTSCENE_MCP.md#required-continuity-pass) in Director. |
| AI and waves | Custom AI component | `ai.context` | [AI definitions and attack waves](AI_MCP.md) | Run `ai.validate` and observe the wave in game. |
| Players and settings | Map settings components | `settings.inspect` | [Player slots and settings plans](SETTINGS.md) | Read back player IDs and check the active roster in SC2. |
| Documents and dependencies | Map or mod components | `document.inspect` | [Components and dependencies](DOCUMENT_CREATION.md) | Run `document.validate_plan` before creating a document and inspect it after saving. |
| Assets and catalogs | Installed packages and workspace assets | `casc.search` / `assets.search` | [Local packages](CASC.md) · [Asset preview](ASSETS_PREVIEW.html) | Confirm the resource path in the map dependencies and preview the asset. |
| Lighting | Map lighting definitions | `lighting.inspect` | [Lighting presets](TERRAIN_LIGHTING.md) | Inspect the selected preset and compare it in the Editor. |
| Terrain | Unpacked map | `terrain.inspect` | [Surface and terrain tools](TERRAIN_MCP.md) | See the terrain guide for its existing checks. |
| Map components | Unpacked map | `map.inspect` | [Component inventory and foundation](RUNTIME_AND_ARCHIVES.md) | Run `map.validate` before export. |
| Archives | Saved map or mod | `map.archive.inspect` | [MPQ import and export](RUNTIME_AND_ARCHIVES.md) | Reopen the exported archive and compare its component inventory. |
| Open Editor | Open document and native provider | `live.document.status` | [Current document and supported edits](EDITOR_LIVE.md) | Verify the document identity and inspect the receipt for the requested change. |
| Checkpoint collaboration | Saved checkpoint and a workspace | `live.connect` | [Checkpoint sessions](LIVE_EDITOR.md) | Inspect the session with `live.status` and verify the published checkpoint. |
| Tests | Packed map and versioned test manifest | `project.test.plan` | [Editor and game results](PROJECT_TESTS.md) | Read `project.test.report` for the tested map hash and each check's outcome. |
