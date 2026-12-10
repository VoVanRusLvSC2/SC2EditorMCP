# SC2EditorMCP for StarCraft II Maps and Mods

SC2EditorMCP is a Model Context Protocol server for building and editing StarCraft II maps and mods with the Galaxy Editor. It generates mission, melee ladder and arcade maps and edits terrain, water, objects, game Data, GUI triggers and Galaxy scripts, cutscenes, UI, and localized text.

**Project roles.** SC2EditorMCP is the main authoring server. The [SC2 Editor Toolkit](https://github.com/VoVanRusLvSC2/SC2EditorToolkit) is its optional native Editor backend for compilation, diagnostics, rendering and save/reopen checks. For mission stage design, editor-facing model placement, revision reconciliation and external mechanics, see the [mission SDK and example](docs/MISSION_SDK.md).

An MCP client can work with unpacked components, import and export `.SC2Map` and `.SC2Mod` archives, and use supported tools on the open Editor document. The browser workbench and Editor toolbar chat are optional interfaces.

[Generate a map](#build-a-map-through-mcp) · [Connect an MCP client](#quick-start) · [Explore all capabilities](#capabilities-and-confirmation) · [Edit the open map](#edit-the-current-editor-document)

## Build a map through MCP

For a procedural **mission, ladder or arcade** map, describe the zones, connections and style to your MCP client. Use `world.plan_intent` for a structured brief or `world.plan` for a detailed specification, then build the plan with `world.build` and check the packed revision with `world.verify`. A different seed varies the route, crossing and facility layout. The generator supports up to 64 ground textures across eight regional palettes, blended forests, paneled laboratory floors, measured decoration, walls, automatic gates and water crossings. [World specification and working example](docs/WORLD_GENERATION.md)

Choose a mission purpose, a terrain profile and a seed. Use `mission.layout` to inspect routes, clearings and reserved areas before `mission.build` writes a packed map candidate. Layout patterns include a fork around a basin, an expedition with a side objective, a central defense hub and a river valley.

For campaign comparisons, `world.survey_archive` reads a stock or authored map,
`world.skeleton` shows the proposed architecture before export, and
`world.compare_plans` creates a paired three-level atlas. Operational courts
let plans reserve vehicle approaches, fit themed stations and check surfaces
and garrisons against the packed revision. [Campaign base composition](docs/CAMPAIGN_BASE_COMPOSITION.md)

- **70 campaign style choices.** `mission.styles` lists 24 Wings of Liberty, 17 Heart of the Swarm, 20 Legacy of the Void and 9 Nova Covert Ops campaign–tileset combinations. They cover 69 distinct tilesets. Select a campaign and tileset to use its palette on an original layout. The chosen tileset must resolve through installed dependencies.
- **Automatic terrain generation.** For an existing map, `terrain.generate` offers 10 base recipes covering forest, desert, city, snow, jungle, swamp, volcanic, badlands, coastal and platform terrain. The mission builder can shape continuous heights, fit supported cliff tiers and ramps, blend ground and trail textures, and reserve space for bases and routes.
- **Water and bridges.** The river-valley layout carves a winding channel through a native water strip and checks submerged cross sections and dry banks. An optional bridge spans two dry landings. The bridge is a visual doodad. Unit traversal needs separate pathing and a gameplay test.
- **Materials and decoration.** `mission.materials` identifies texture roles such as soil, trail, rock and floor. Campaign decoration uses measured models to place vegetation and props around routes, banks and bases. Use `mission.decor_density` to compare density with campaign maps.
- **Mission revisions.** Inspect an existing map, plan and apply supported edits, resume the saved revision across sessions, or restore a named checkpoint. The mission workflow also covers gameplay setup, dependent Data mods and verification of a specific packed revision.

[Mission workflow and parameters](docs/MISSION_MCP.md) · [Terrain tools](docs/TERRAIN_MCP.md) · [Water materials](docs/TERRAIN_WATER.md)

## Quick start

Install Node.js 20 or later. From the project directory, run the following in PowerShell.

```powershell
npm ci
npm run build
$env:SC2_UI_ROOT = "C:\Maps\Arena.components"
$env:SC2_MCP_PROFILE = "workflow"
node dist/index.js
```

For optional headless Galaxy and UI diagnostics, plus Trigger, Data, Text and
dependency inspection, see [Galaxy Toolkit validation](docs/GALAXY_TOOLKIT.md).

For offline component edits, point `SC2_UI_ROOT` at an unpacked map or mod. Use `map.import` to unpack an existing archive. For packed mission projects, point it at the workspace containing the map. Configure your MCP client with the same entry point and environment variables. The server uses stdout for MCP messages.

Choose a focused profile such as `landscape`, `data`, `map-builder` or `editor-live`. Use `modkit.capabilities` to see which modules and runtimes are available in your session. `SC2_MCP_MODULES` overrides profile selection.

The built server's MCP `tools/list` reports **625 tools** with the `all`
profile, **35** with `workflow`, and **245** with `editor-live` using each
profile's default modules. The `editor-live` profile includes **59**
`live.trigger.*` tools and **15** `live.cutscene.*` tools.

Start the optional browser workbench with `npm run gui` and open `http://127.0.0.1:4312`. For a portable Windows package, use `npm run windows:portable`. [Windows setup](windows/README-WINDOWS.md) · [Workbench guide](docs/GUI_WORKBENCH.md)

## Capabilities and confirmation

| Area | What you can do |
| --- | --- |
| Map generation | Create mission, melee ladder and arcade map layouts. Generate biome transitions, variable-width trails, river crossings and functional rooms. Pack and verify the generated `.SC2Map`. [World generation](docs/WORLD_GENERATION.md) |
| Data Editor | Create or clone units and link weapons, damage effects, abilities and Actors. Configure vitals, armor, costs, cooldowns, hero progression, command cards and supported animation events. Inspect catalog references and review presentation in game. [Data guide](docs/DATA_MCP.md) |
| GUI triggers and Galaxy | Create and edit GUI triggers, folders, variables, conditions and actions. Import a reviewed full GUI graph into map components with its generated Galaxy and localized labels. Original Editor compilation is available through the native toolkit. [Triggers](docs/TRIGGER_MCP.md) · [Galaxy](SCRIPT-GUIDE.md) |
| Terrain, water and lighting | Shape ground, paint materials, edit visibility and pathing masks, and build native cliff contours and ramps. Paint cliffs on a two-cell grid and create flat water on a four-cell grid from rectangles, circles, polygons or corridors. Configure water materials and lighting. [Terrain](docs/TERRAIN_MCP.md) · [Water](docs/TERRAIN_WATER.md) · [Lighting](docs/TERRAIN_LIGHTING.md) |
| Objects, regions and scenery | Place units and doodads individually or in batches, edit regions, vary models and snap objects to terrain. Compose outposts and woodland scenes with measured groups, exclusions and clear routes. Regenerate owned zones with conflict checks. [Placement](docs/BROWSE_PLACEMENT_MCP.md) · [Composition](docs/SCENE_COMPOSITION.md) |
| Maps, mods and components | Import and export MPQ archives, create supported map or mod foundations, compare reopened entries, edit component manifests, document metadata and ordered dependencies. [Archives](docs/MAP_MCP.md) · [Foundations](docs/DOCUMENT_CREATION.md) · [Component editing](docs/COMPONENT_EDITOR_PARITY.md) |
| Players, lobby and AI | Set supported player properties, slot ranges, lobby variants and game flags. Edit CustomAI metadata and validate its references. [Player settings](docs/SETTINGS.md) · [CustomAI](docs/AI_MCP.md) |
| UI and localization | Edit frames, anchors, properties, dialog templates, states and animations. Preview dialogs and manage localized strings, font styles and rich text. [UI authoring](docs/CODEX_GUIDE.md) · [Text](docs/TEXT_MCP.md) |
| Catalogs and assets | Search installed Blizzard CASC data and mounted dependencies. Resolve catalog IDs, inspect models, measure decoration and preview supported models, textures and audio. [CASC](docs/CASC.md) · [Authoring catalog](resources/authoring-catalog/README.md) |
| Cutscenes and captures | Compose cameras, shots and tracks, preview scenes and render frames. The native toolkit supports Editor screenshots and tested silent MP4 export. [Cutscenes](docs/CUTSCENE_MCP.md) · [Native Editor](docs/NATIVE_EDITOR.md) |
| Gameplay tests | Launch SC2 with the separately configured GameToolkit, issue orders, exercise abilities, capture observations and run repeatable project tests against a map revision. [Native game tools](docs/NATIVE_GAME.md) · [Project tests](docs/PROJECT_TESTS.md) |

## Edit the current Editor document

The open Terrain module can generate a seeded ridge or basin, paint one material across several locations in one Undo step, and remove an individual shape or cutout from a composite region. [Terrain and regional editing](docs/EDITOR_LIVE.md#sample-original-terrain-in-the-open-document)

Use the `editor-live` profile for the open map. Supported tools operate through the original Editor controls for placement, Data XML, GUI triggers, layouts, localized text, resource imports and same-file Save. The optional AI toolbar button opens a chat connected to your configured MCP server. [Current-document tools](docs/EDITOR_LIVE.md) · [AI button setup](docs/AI_BUTTON_MODULE.md)

Start with `live.windows` and identify the window for your open map. Then use
`live.document.status` to check the archive and pending edits. After authoring,
read the changed items back in the same module. Use native Save when you are
ready to persist the document, including any manual edits already in memory.
[First edit, Save and Undo](docs/EDITOR_LIVE.md#first-edit-in-the-open-editor)

- **Terrain.** Editor 5.0.17.98745 has verified native regional brushes for height, textures, cliffs and ramps, vision, water, painted pathing and ground visibility. Native grouped edits verified three 4×4 water tiles and four painted pathing positions with one Undo or Redo per group. Use component authoring for larger contours. [Native terrain tools and evidence](docs/LIVE_GENERATION_ACCEPTANCE.md#regional-water-pathing-and-visibility)
- **Live triggers.** Use `live.trigger.create` to build a complete GUI trigger, reusable definitions, or both in one call. Set `groupHistory: true` to remove or restore a new library with one Ctrl+Z or Ctrl+Y. Use `live.trigger.patch` for batches of edits to the existing graph and individual tools for targeted changes. On Editor 5.0.17.98745, one Ctrl+Z and one Ctrl+Y verified a function return, condition order, a preset and a numeric argument in one patch inside a trigger library. A separate library patch verified the same shortcuts for creating `Text Message` and binding a new localized key. Original Save persisted both tests in their open maps. [Live Trigger creation](docs/EDITOR_LIVE.md#create-a-gui-system-in-one-call) · [Live Trigger patches](docs/LIVE_TRIGGER_PATCH.md) · [Verified coverage and remaining work](docs/LIVE_TRIGGER_COMPLETION.md)
- **Live cutscenes.** Create or activate a map scene and rename or remove timeline nodes. Add cameras, lights, folders, text nodes and sound groups, plus models and sound clips from the native palettes. Turn a model by 45 degrees in either direction. Original Ctrl+Z, Ctrl+Y and Save were verified for the node and model additions. [Live Cutscenes](docs/EDITOR_LIVE.md#preview-a-cutscene-in-the-open-document)
- **Same-file refresh.** Prepare broader component changes and reload the same archive in the same Editor window. Reloading resets native Undo. [Component support and refresh procedure](docs/COMPONENT_EDITOR_PARITY.md)

For mission startup, inspect the existing `Map Initialization` references and
order the startup triggers with `live.trigger.patch`. Use the stock worker
gathering command with `ifMissing: true` so repeating setup reuses the same
order. [Startup and worker orders](docs/EDITOR_LIVE.md#start-a-mission-from-one-gui-trigger)

### Live Data

- **Linked abilities and catalogs.** On Editor 5.0.17.98745, `live.data.author_group` can create a targeted Ability, a Damage Effect and an Actor in one operation while the map stays open, including when all three catalog files are absent. Set `unitAbility` to attach the new ability to a map-local Unit in `UnitData.xml`. Set `createUnit` to include native creation of that Unit in the same group. For the current catalog list, see `firstEntryCatalogs` in `live.capabilities` and the [Live Data guide](docs/EDITOR_LIVE.md#grouped-data-catalogs-in-the-open-editor).
- **Group history.** Start `live.data.shortcuts` on the Data window to route `Ctrl+Z` and `Ctrl+Y` to MCP groups. One step moves the whole group. The linked Ability, Effect and Actor were verified before and after the first Save. Use `live.history`, `live.undo` and `live.redo` for the same grouped history through MCP.
- **Units and balance.** `live.data.create_unit` and `live.data.remove_unit` use the original Editor commands. `live.data.attach_unit_ability` and `live.data.detach_unit_ability` update the Unit's ability list in place and preserve link order. Guarded balance changes such as health are supported. Use `mode=native` with the returned Data window ID for native Unit history. The direct `UnitData.xml` guard prevents the Editor exits reproduced when reloading changes to `AbilArray`. [Live Data instructions and limits](docs/EDITOR_LIVE.md) · [Acceptance results](docs/LIVE_GENERATION_ACCEPTANCE.md)

## Verification and limits

Review the plan and diff, then save the complete group of related changes. Supported workflows check source revisions and dependencies, preserve unrelated XML, and provide backups or recovery records. Four-height cliff junctions remain outside the authoring profile. Native water body and wave payloads are preserved as opaque data. Review visuals in the Editor and test navigation, combat and triggers in SC2. [Authoring protocol](docs/AUTHORING_PROTOCOL.md) · [Transactions](docs/ARCHITECTURE.md#transactions) · [Verification matrix](docs/VERIFICATION.md)

SC2EditorMCP can use the optional native Editor integration for compilation, diagnostics and captures. [SC2EditorToolkit](https://github.com/VoVanRusLvSC2/SC2EditorToolkit)

## Documentation

| What you want to do | Where to start |
| --- | --- |
| Connect an MCP client on Windows | [Installation and profiles](windows/README-WINDOWS.md) |
| Edit the open map and save or undo changes | [Live Editor](docs/EDITOR_LIVE.md#first-edit-in-the-open-editor) |
| Create gameplay and mission logic | [Data](docs/DATA_MCP.md) · [Triggers](docs/TRIGGER_MCP.md) · [Live trigger patches](docs/LIVE_TRIGGER_PATCH.md) |
| Build worlds and place units or scenery | [World generation](docs/WORLD_GENERATION.md) · [Terrain](docs/TERRAIN_MCP.md) · [Placement](docs/BROWSE_PLACEMENT_MCP.md) |
| Work on presentation | [Cutscenes](docs/CUTSCENE_MCP.md) · [UI layouts](docs/UI_APPLY_TRANSACTION.md) · [Localized Text](docs/TEXT_MCP.md) |
| Understand the implementation and verified scope | [Architecture](docs/ARCHITECTURE.md) · [Repository layout](docs/REPOSITORY_STRUCTURE.md) · [Verification](docs/VERIFICATION.md) |

## Development

```powershell
npm run build
npm run architecture:check
npm run docs:check-language
npm run catalog:verify
npm test
npm run lint
```

Use `npm run build:release` for distribution. Rebuild and reconnect the client after server changes. [Repository structure](docs/REPOSITORY_STRUCTURE.md) · [Publication checklist](PUBLISHING.md)

## License and credits

Original code: Copyright (c) 2026 **VoVanRusLvSC2**
(vladimir.lencmanis@gmail.com), under the [custom attribution license](LICENSE).
Projects using our code or modules must credit VoVanRusLvSC2 and identify
SC2Editor-MCP-Codex as their source in README, Credits or About, in addition to
retaining copyright and license notices. Surface Toolkit author: **vise**
(attribution provided by the project owner). Third-party components retain their
own licenses; see [credits](CREDITS.md) and [license scope](THIRD_PARTY_LICENSES.md).
