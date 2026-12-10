# SC2EditorMCP for Windows x64

SC2EditorMCP is a server for creating and editing StarCraft II maps and mods.
Use it for procedural map generation, terrain, game Data, GUI triggers, Galaxy
scripts, cutscenes, UI and localization. [Project overview](../README.md)

The portable package uses `runtime\node.exe` with `app\dist\index.js`, or the
`SC2-MCP.cmd` launcher. Installing npm or Node.js is unnecessary for the portable
package. `SC2-UI-Workbench.exe` opens the optional browser workbench.

Build the optional toolbar/chat extension with `npm run ai-button:build` before
packaging to include `SC2EditorToolkit.exe` and `modules/ai-button`. That EXE
connects the original AI Button DLL to a selected, already-running Editor and
reuses your configured MCP. See `docs/AI_BUTTON_MODULE.md` for requirements,
the separate small module package, and package verification.

## MCP client configuration

```json
{
  "command": "C:/Tools/SC2Editor-MCP/runtime/node.exe",
  "args": ["C:/Tools/SC2Editor-MCP/app/dist/index.js"],
  "env": {
    "SC2_UI_ROOT": "K:/Maps/MyMap-components",
    "SC2_CASC_ROOT": "C:/Program Files (x86)/StarCraft II",
    "SC2_MCP_PROFILE": "workflow"
  }
}
```

Replace the package and workspace paths. The root is an unpacked component
folder or a workspace into which maps are imported. Inspect/import a packed map
with `map.archive.inspect` and `map.import`, edit its components, then export it
with `map.export`. The bundled StormLib archive backend is included.

Start with `modkit.capabilities`. The workflow profile keeps compact authoring,
batching and discovery entry points visible while retaining underlying modules.
Use `modkit.author_help` for short commands; Galaxy is the default logic mode.
The `all` profile exposes the full set of schemas. `document` focuses on creating
a document foundation; `landscape` includes terrain, CASC, settings, map, data,
browse, placement, text and UI. Existing focused profiles remain available.

CASC reads the installed game and maintains a local workspace cache. Readers
start lazily. File-based MCP operations do not require opening SC2 Editor.
Static validation does not replace actual Editor/game acceptance.

Use the `editor-live` profile to change an open map through the original Editor.
On 5.0.17.98745, Live Data can create an Ability, Effect and Actor as one group
and route `Ctrl+Z` and `Ctrl+Y` to that group in the Data window. Native Save
persists the changes in the open map. [Live Data setup and supported operations](../docs/EDITOR_LIVE.md)

For the Live profile, use a workspace containing the map archive and set
`SC2_MCP_PROFILE` to `editor-live` in the client configuration. After opening
the map, get its window ID from `live.windows` and check its saved archive and
pending editor state with `live.document.status`.
[First live edit, Save and Undo](../docs/EDITOR_LIVE.md#first-edit-in-the-open-editor)

Guides: `docs\AUTHORING_PROTOCOL.md`, `docs\TERRAIN.md`, `docs\CASC.md`,
`docs\SETTINGS.md`, and `docs\DOCUMENT_CREATION.md`. Consult capability reports
for exact supported subsets. Native terrain editing and previews are available;
engine navigation rebuilding and visual parity still require separate checks.

## Build a portable package

Install Node.js, CMake and the Visual Studio C++ toolchain for Windows x64.
From the source checkout, build the two native helpers before packaging.

```powershell
npm ci
npm run archive:build
npm run casc:build
npm run windows:portable
```

The package is written to `release\SC2-UI-Workbench-Windows`. On Windows the
build copies the Node.js executable it was run with. The GUI launcher selects
a component directory and opens `http://127.0.0.1:4312`.

## Plan a map test from the package

From the extracted package directory, point the included runner at a workspace
containing the saved map and its [test manifest](https://github.com/VoVanRusLvSC2/SC2EditorMCP/blob/main/docs/PROJECT_TESTS.md).
The command checks prerequisites and reads the plan without launching SC2.

```powershell
.\runtime\node.exe .\app\scripts\run-map-tests.mjs --workspace "C:\Maps\Trial" --manifest Playtest.json
```

Add `--live` after configuring the separately installed SC2GameToolkit and
StarCraft II. The test job runs on its own map copy and closes its game session.
