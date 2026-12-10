# Visible Editor adapters

TypeScript requests the specific native trigger tree through paged inspection.
Pages carry the real control ID and a fingerprint of the complete tree, even
when the response contains only a subset of its rows. The caller verifies the
fingerprint across pages before binding a row or parameter.
[Live response times](../../docs/EDITOR_LIVE.md#live-response-times)

These are original project-owned optional adapters. They do not contain private
SC2GameToolkit/SC2EditorToolkit sources or replace the hidden acceptance bridge.

- `Program.cs`: exact visible Editor inventory and ordinary file-drop handoff.
  The qualified 98745 adapter can submit the same handoff from the Editor
  GUI thread after the document is released and the frame is empty.
  `npm run live:build` uses the installed .NET Framework compiler.
- `PortableDocumentRefresh.cs`: operations 25/26 use original window and menu
  messages for refresh readiness and File > Close on the verified 5.0.17.98745
  executable. It checks native dialogs, open documents, pending XML and focused
  input, and revalidates the clean frame before submitting Close.
- `PortableHistory.cs`: operations 97–99 observe and invoke the selected
  module's original Edit history menu on Editor 98745. The helper rechecks the
  exact frame, menu state and pending input before Win32 command dispatch.
- `MemoryData.cs`: bounded named-mapping IPC. Only explicit `memory-*` commands
  outside the portable refresh provider load the separate Data plugin.
- `memory_loader.cpp`: exact x64 Editor PID/start/build validation and loading of
  the immutable sibling plugin. No arbitrary DLL path or game process target.
- `memory.cpp`: GUI-thread dispatch through chained Editor-window procedures.
  The original Modify Value/inline editor remains on the 98310 adapter.
  The 98745 adapter uses Modify Value to append or remove a single exact link
  from a local Unit's ability list and verifies the full field after the edit.
- `region_create.inc`: operation 111 observes the original Regions list and
  invokes the original 98745 Add Region brush. The native command guards the
  named layer, palette, list fingerprint and original undo record.
- `region_shapes.inc`: original 98745 Region Properties supports adding,
  editing and removing individual shapes. The shape list's Delete Shapes
  command operates on one selected row. The adapter verifies the remaining
  geometry, polarity and order before original OK records the edit.
- `region_properties.inc`: original 98745 Region Properties tabs and native
  General Name field. Renaming verifies the original list fingerprint and a
  unique destination name before committing through the original dialog.
- `terrain_region.inc`: 98745 native terrain operations, isolated from the
  98310 adapter. The provider verifies the executable digest, and the plugin
  verifies the original code signatures and exact viewport binding. Pixel
  projection uses the current camera and needs no mouse movement.
- `placement_current.inc`: the original 98745 Unit/Doodad brush uses verified
  world coordinates, exact palette identity and native history registration.
- `module_inspection.inc` and `data_xml.inc`: verified 98745 Trigger tree and
  rename operations, exact catalog identity and map-local Data XML edits.
  The Data XML adapter also dispatches original Remove Unit for an exact local
  row. Direct Unit ID and `AbilArray` changes in `UnitData.xml` are guarded.
  The original 98310 operations retain their existing handling.
- `data_shortcuts.inc`: scoped 98745 `Ctrl+Z` and `Ctrl+Y` dispatch to the MCP
  Data group history while the shortcut lease is active in the bound Data window.
- `file_dialog.inc`: original 98745 Add dialogs create `CUnit`, `CEffectDamage`,
  `CAbilEffectTarget` and `CActorModel` entries in the open map. These operations
  check the filtered catalog before opening the dialog and again before original OK.
  The original 98745 Configure Condition dialog can also append the stock
  Comparison to a guarded trigger or Conditions branch.
- `document.inc`: native Terrain File > Save on the same selected document.
  The document command guards same-file Save separately from placement.
- `memory_protocol.h`: fixed versioned request layout. Operations 0–6 are inspect,
  prepare view, select field, open owned edit, read owned edit, commit, cancel.
  Operation 24 requests native File > Save; pending requests are observed, never
  automatically repeated. Data field readiness is checked before opening an edit.

`npm run live:memory:build` requires Visual Studio 2022 C++ tools and CMake. The
source fingerprint selects an immutable output directory. The ignored manifest
contains exact binary SHA-256 values; the helper verifies them before loading.
Scalar inline Data is qualified on 5.0.17.98310. The current-document paths
above are qualified separately on 5.0.17.98745 with English Data controls.

Use the public `live.memory.read/set` and `live.document.status/save` MCP tools, not raw native commands, for
authoring. TypeScript owns archive/document identity, snapshots, cross-client
leases, final readback and uncertain outcomes. The native adapter also validates
its selected source, unit, exact raw field filter and complete inline value.
Native list text may be clipped and is never treated as the complete numeric value.
Only an unchanged token/generation-owned inline editor can be cancelled; manual
input is preserved. Never dismiss unrelated save, dependency or user dialogs.

The plugin remains resident until Editor exits. MCP closes its retained helper
through EOF and does not terminate Editor or forcibly unload active DLL handlers.
Do not distribute compiled native binaries, local maps or private runtime files
in source commits. See [the live guide](../../docs/EDITOR_LIVE.md) for supported
fields, dirty-state side effects and separate checkpoint/memory evidence.
