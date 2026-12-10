# Live generation acceptance

The release target is a generated playable map in the current SC2 Editor
document, followed by a second generation request against that document.
Run the same scenarios once with same-file refresh and once with direct
application. Record the exact Editor and game build for each observed result.

For the commands available in a running editor, see the
[current-document support table](EDITOR_LIVE.md#direct-mode-scope).
[Live response times](EDITOR_LIVE.md#live-response-times) record MCP and editor
latency on one fixture. Generation acceptance below tracks map contents,
saved revisions and gameplay separately.

| Component | Prepared same-file refresh | Direct current document | Acceptance still required |
| --- | --- | --- | --- |
| Height and textures | Terrain plans and named ownership. A local raised surface was observed in the Editor and crossed by one Marine. | `live.terrain.raise_at` passed direct native Save, Undo and reply-loss recovery in one 98745 frame. `live.terrain.paint_at` passed native Save, Undo, Redo and viewport readback. | Qualify additional materials, maps and full repeat generation through a direct workflow. |
| Cliffs and ramps | Supported native geometry writers and owned topology with protected halos. | Regional Cliff Raise, Lower, Remove Ramp and Add Ramp passed native Save, Undo and Redo in one 98745 frame. The replacement ramp passed movement in both directions in game. | Qualify additional cliff sets, map shapes and protected corridors. |
| Water, pathing and visibility | Writers for flat water, painted pathing and supported visibility masks. | Block/Clear Vision, Add/Remove Water, Painted Pathing and Hide/Show Ground passed native Save, Undo and Redo on 98745. One Add or Remove group covered three 4×4 water tiles. Original game queries confirmed the painted point was impassable and the neighboring ground and ramp stayed passable. | Qualify larger water contours, wider pathing barriers and other map profiles. |
| Units, doodads and map markers | Placement and owned scenery plans. A mixed refresh showed the new Marine in the native scene. | 98745 Unit movement, placement deletion, linked Normal Point movement, region creation and editing with composite geometry and negative shapes, region renaming, and saved camera capture and pose edits passed original Edit history and separate persistence checks. | Qualify native Doodad Redo fidelity and broader placement across map profiles. |
| Data | Existing Data recipes. The mixed refresh reread changed Unit health. | 98745 verified shared MCP Undo and Redo for standalone edits and multi-file balance groups. The original dialogs created the first local Unit, Damage Effect, targeted Ability and model Actor. Standalone Unit Add, Remove, Undo and Redo passed before Save in one map window, including same-ID recreation and protection of a dependency Unit. Two empty-catalog groups passed Ctrl+Z, Ctrl+Y and original Save. One created Ability, Effect and Actor across three files. The other created Effect, Behavior, Validator and Upgrade across four files. A hero in a shared XML dataspace passed grouped history before and after original Save, including the native command-card rewrite. The hero dealt three timed damage ticks in game. | Qualify more catalog types, linked deletion among existing records and history for edits without model verification. Direct Unit identity changes in a separate `UnitData.xml` are guarded after repeated editor exits. |
| GUI and Galaxy | Typed outpost mission recipe binds goals to a stable placed guard. The complete mission was published and moved using the same open archive path. | 98745 trigger rename, typed Wait and Periodic Event insertion, numeric parameters and original library import with reusable Action, Condition, Event and Function definitions passed original Save and compilation. The original game verified the named signal, income and navigation. | Qualify additional existing-graph operations, typed bindings and library dependencies on 98745. |
| UI and localization | Existing UI and Text writers with retained native readbacks. | 98745 native Add Layout and verified Frame/Label XML, plus a native enUS map-name change. Same-window Save and exact saved-revision Undo and Redo passed for both. | Qualify more current-build locale keys, linked in-game UI and resource rendering. |
| Resources, settings and lighting | Arcade published player-slot and lighting changes, then a later same-file revision replaced two linked DDS files and verified the image change in game. | 98745 original Import Files, Map Options, player control, first stock custom variant and local ambient color passed same-window Save and exact saved-revision history. The original game displayed a directly imported DDS used by a directly imported GUI trigger. | Qualify direct resource replacement, additional player fields, broader lobby settings and lighting properties. |
| Cutscenes | Same-file publication registered and added an authored scene. The original 98745 Cutscene Editor loaded the exact saved scene bytes. Same-frame archive Undo and Redo passed. | Native Cutscene model editing remains open. | Qualify native timeline playback, rendering and game-triggered playback. |

With the Terrain layer already open, `live.terrain.inspect` reads the original
viewport dimensions, visible controls and the current pointer label. The portable
provider passed on Editor 5.0.17.98745 in the owned SDK desktop. The pointer
label remained `Point: None` during synthetic hover probes on that desktop.
The focused probe confirmed that the Terrain viewport owned keyboard focus
and still observed `Point: None` at four different viewport coordinates.
`reconnect-regression/FocusedTerrain/NativeFocusedTerrainProbe.json` retains
the readback and unchanged archive digest. A separate probe selected the
original Height brush and its Raise operation through their native controls.
The focused viewport remained clean after a synthetic click, so the probe
did not establish an edit or Undo. `reconnect-regression/HeightRaiseClick`
retains the selection and click receipt.
An owned 98745 clipboard probe reached Terrain Selection Mode and issued
the original Select All with the saved archive unchanged. Selection stayed
empty, and Copy and Select All Special stayed disabled. The probe did not
access the system clipboard. `reconnect-regression/TerrainClipboardSelection`
retains the native job receipt.
Read-only inspection of a separate owned 98745 process identified the
original Terrain viewport class procedure. Its movement branch passes client
coordinates to a viewport method. Its button branches dispatch events using
the viewport state. The original window procedure obtains that viewport object
through an internal lookup. The private fixture had neither window user data nor
a window property identifying the object. These observations locate an input
boundary. `reconnect-regression/NativeTerrainWindowPin` holds the viewport
receipt. A subsequent owned 98745 probe called the original terrain projection
routine with five viewport pixels. It returned five distinct ground positions,
matched the saved terrain heights, and repeated the center result exactly.
The archive and current frame remained unchanged.
`reconnect-regression/NativeGroundPoint/NativeGroundPointReceipt.json` retains
the observations. The project-owned `live.terrain.point` adapter was then run
on the same fixture. It returned five distinct ground positions, repeated the
center and rejected an out-of-viewport request without changing the open map.
`reconnect-regression/NativeGroundPointMcpFinal/NativeGroundPointReceipt.json`
retains the public MCP qualification. An owned 98745 height diagnostic then used the original Raise
brush and Undo manager with an explicit world point. The center pick rose from
8.00009155 to 8.16991997. The frame acquired `Undo Terrain Brush`, native File >
Save published the brush without reopening the document, and Undo restored the
original center pick exactly. The first native Save also serialized omitted
object defaults and the terrain descriptor. From the resulting native baseline,
a Redo/Save/Undo/Save cycle in the same frame restored both height components
and the terrain descriptor byte-for-byte. The water, texture masks, object
placements and triggers retained their native baseline bytes. The brush
changed 20 visual height vertices within 2.71 world units of its center. The
canonical Undo restored all sampled heights and vertex masks exactly. The receipts
are `reconnect-regression/NativeHeightUndo/NativeHeightStrokeReceipt.json` and
`reconnect-regression/NativeHeightUndoCanonical/NativeHeightStrokeReceipt.json`.
`reconnect-regression/NativeHeightUndoCanonical/TerrainFootprintReceipt.json`
retains the saved vertex comparison.
The public `live.terrain.raise_at` then passed the original Raise, File > Save,
Edit > Undo, second Save and native height readback on the same 98745 frame.
It rejected a stale archive, a protected-area overlap, a stale ground point and
a repeated request against the dirty document. The test changed 20 visual
vertices within 2.58 world units and restored the exact live center height.
On that run the native serializer changed height quantization after opening the
fixture. The saved visual Undo differed by at most 0.000167 world units and the
synchronized height by one raw step. Terrain descriptor properties other than
height quantization, object and trigger bytes, water, masks, and cliff and cell
flags matched the baseline.
`reconnect-regression/NativeHeightStrokeMcpNativeUndo` retains the public MCP
and saved-footprint receipts.

A forced disconnect stopped the fixture MCP process after its native bridge
confirmed the Raise and before the tool returned a reply. A new MCP process
read the same unsaved height in the original Editor process and frame. The old
archive hash still matched. The duplicate request was refused while that map
was dirty and the sampled height stayed unchanged after the refusal. Native
Save and Undo then passed on that same frame. The run is retained under
`reconnect-regression/NativeHeightStrokeMcpReconnect`.

The saved archive from that same direct MCP run, SHA-256
`31c941275cba15713d25b5f5717df82417be3ce8e7e055e4e1d07968ae4b385b`, passed the
original 98745 game test. A Marine crossed both the edited region and retained
ramp in both directions. The original outpost capture, counterattack spawn and
arrival, and victory all passed. Both camera views were captured. The result is
`reconnect-regression/NativeHeightStrokeMcpReconnect/DirectHeightGameplayIsolatedRun.jsonl`.
An earlier route used an approach exposed to the authored units and stopped on
combat interference. The passing run reused the previously qualified isolated
ramp approach on the unchanged archive.

The public `live.history`, `live.undo` and `live.redo` tools passed a native
Undo/Redo/Undo cycle on 98745. Ground readback alternated between 8.169685 and
8.339571 in the same Editor frame. An unavailable Redo and a consumed history
ID refused. The saved archive digest stayed unchanged through all three edits.
`reconnect-regression/NativeMcpUndoRedo/NativeMcpHistoryVerified.json` retains
the same-frame receipt.

On 98745, public `live.terrain.paint_at` used the native Add Texture brush to
apply Mar Sara Concrete. The saved visual mask changed 1,122 texels within
2.91 world units. A mismatched palette label, protected-area overlap and
duplicate request on the dirty map refused. Native Save, MCP Undo and MCP Redo
preserved the same frame and restored the original and painted texture weights
and synchronized texture rows byte-for-byte. Water, cliffs, cell flags,
objects and triggers retained their original bytes. The in-memory ground
pick matched, and saved height encoding differed by at most 0.000159 world
units. Three original viewport captures and the mask comparison are recorded
in `reconnect-regression/NativeMcpTexturePaintUndoRedo/NativeGroundPointReceipt.json`.
The first saved paint archive, SHA-256
`a50dba3abc244c591acef54d895c3c01ef8dd42bc6a0b428db9566d2690de00c`, also passed
the original 98745 game test. Both Marine routes, the native terrain view,
capture, wave and victory passed in
`reconnect-regression/NativeMcpTexturePaintPalette/DirectTextureGameplayRun.jsonl`.

The original 98745 Cliff brush raised the selected point from level 1 to 2
and lowered it from 2 to 1 through public `live.terrain.cliff_at`. The middle
pixel's sampled height changed from 8.169939 to 10.161283 on Raise. Its native
Save changed 16 cells within 2.568 world units. Undo restored the complete
saved cliff grid byte-for-byte. Redo restored the edited grid. Water, objects
and triggers matched through both strokes. The test readbacks are
`reconnect-regression/NativeMcpCliffRaiseUndoRedoExact` and
`reconnect-regression/NativeMcpCliffLowerUndoRedoExact`.

The same open 98745 document removed the ramp centered at `(34, 29)` and
added one centered at `(34, 40)`. Both tools produced the exact expected
saved ramp entries after Save, Undo and Redo. Removal and addition receipts
are `reconnect-regression/NativeMcpRampRemoveUndoRedo` and
`reconnect-regression/NativeMcpRampAddUndoRedoEdge`. The latter contains
`DirectRampGameplayRun.jsonl`. Its source SHA-256
`f8745c45534e1966fe4b665ae1ba9b950f26f0bca9e8dca72ca2bbea0604e975`
passed both Marine routes in both directions, camera captures at the new
and former locations, outpost capture, counterattack and victory.

On a new private 98745 copy, public `live.terrain.vision_at` changed 20
vision cells within 2.579 world units. The original generic native history
changed the live mask but omitted the save notification, and the attribute
entry had no captured Redo state. MCP now captures the native Redo values for
the qualified attribute entry and keeps the original document's save state
in sync after its history cursor moves. Block and Clear both completed
native Save, Undo, Save, Redo and Save in one frame. Their saved masks match
both revisions byte-for-byte. The receipts are
`reconnect-regression/NativeMcpVisionBlockUndoRedoExact` and
`reconnect-regression/NativeMcpVisionClearUndoRedoExact`.

The original 98745 Water brush added one MarSara plane over
`[16,20] × [44,48]` and then removed it in the same frame.
`reconnect-regression/NativeMcpWaterAddUndoRedo` and
`reconnect-regression/NativeMcpWaterRemoveUndoRedo` hold the native stroke,
same-file Save and byte-exact Undo/Redo receipts. The water material rendered
in original Editor capture `b70bcba8-8dc1-4759-8482-7b2292dc09b5` under
`live-direct-terrain-topology-1201-native/jobs`. The fixture uses a single
water tile on level ground. Its original-game revision passed both Marine
routes, capture, counterattack and victory. The corrected camera was inside
the map bounds and captured the water in
`reconnect-regression/NativeMcpWaterAddUndoRedo/DirectWaterGameplayCameraInBoundsRun.jsonl`.

The original Map Editor switched to Pathing without changing the map hash
and painted No Pathing at the selected point. Two mask bytes changed within
0.549 world units. Save, Undo and Redo reproduced the exact mask for both
Add and Remove. The original-game test observed an impassable painted point,
a passable neighboring point, and a connected ramp that a Marine crossed in
both directions. See `reconnect-regression/NativeMcpPathingAddUndoRedo` and
`reconnect-regression/NativeMcpPathingRemoveUndoRedo`.

Hide and Show Terrain Cells changed only bit `0x04` in 20 cells within
2.572 world units on the maintained Mar Sara fixture. Native Save, Undo and
Redo preserved the exact flag map. The original terrain projection still
returned the same ground point. See
`reconnect-regression/NativeMcpTerrainHideUndoRedoVerified` and
`reconnect-regression/NativeMcpTerrainShowUndoRedoVerified`.

Whole-package history also passed on 98745. A public same-file refresh changed
25 height vertices and returned a durable revision ID. A new MCP process used
that ID to restore the original SHA-256 `237c7d9d8a74aca935de830941bcb3f8ae24b2207d8f393a5293ece9e8ece169`
and then restore the published SHA-256 `3774e139aefa855bd0be540f8fe7384bdaa2be21beac6abc93388d015258bcc3`.
The original path, process and frame matched after Undo and Redo. A second
Undo against the restored revision refused before Close.
`reconnect-regression/NativeSameFileUndoRedoRecovery/NativeGroundPointReceipt.json`
retains the original Editor observations.

Ordinary `live.document.save` also returns a durable history revision for
changed archives. A direct Height Raise on Arcade recorded the original
archive SHA-256 `c5af47cf0e78f53306d37737544fae5c73a39c80aad88c5309be6ee5883f3ec2`
and the native saved SHA-256 `2414f8fd5bef68d25fe667bebbd881000ab90eb14523a41949dbe9327deac81c`.
A second MCP process used the returned revision ID to Undo and Redo those
exact bytes in the original Editor frame. See
`reconnect-regression/DirectSaveDurableHistory/DurableDirectSaveReceipt.json`.

The original model raised the off-screen Arcade point `(53.25, 42.5)`
from 3.999966 to 4.169864. The camera's center readback stayed identical.
A native group of four off-screen Raise strokes changed 60 vertices
within 2.5 world units of one of their centers. One Undo restored all four
original heights and the complete saved visual height grid. One Redo
reproduced the exact edited visual height grid. See
`reconnect-regression/DirectOffscreenWorldHeightVerified` and
`reconnect-regression/DirectGroupedWorldHeight`.

The retained local terrain and mixed-package results are linked in
[Editor Live](EDITOR_LIVE.md#same-file-refresh-with-existing-generators).
They cover their recorded fixtures and operations.

| Native operation | Recorded build and scope | Fixture evidence |
| --- | --- | --- |
| Terrain refresh and navigation | Original Editor viewport before and after the mixed same-file refresh. A separate original game run observed one Marine reach the raised area. | [Viewport result](verification/editor-live-terrain-render-2026-11-08.json), [movement result](verification/editor-live-terrain-movement-2026-11-08.json) |
| Direct Unit and Doodad palette creation and deletion | Editor 5.0.17.98310. Creation used the native palette. Deletion passed active-layer readback and native Save. Some surviving object IDs changed in the deletion fixture. | [Palette result](verification/editor-live-catalog-2026-11-08.json), [deletion result](verification/editor-live-delete-2026-11-08.json) |
| Direct Unit scalar edits | Native Editor readback of a changed map-local Unit health value and a second guarded write restoring its initial value. | [Unit scalar result](verification/live-memory-data-2026-11-07.json) |
| Direct GUI library import and GUI runtime compilation | Editor 5.0.17.98310 read back the imported library and saved the same archive. The existing-trigger fixture had a separate native compile and export run. | [Library result](verification/editor-live-gui-library-2026-11-08.json), [native runtime result](verification/editor-live-gui-native-runtime-2026-11-08.json) |
| Direct UI layout and localized text | Editor 5.0.17.98310 read back native layout and string data and saved the same file. | [UI result](verification/editor-live-ui-2026-11-08.json), [text result](verification/editor-live-text-2026-11-08.json) |
| Resources | Editor 5.0.17.98310 exercised direct add-only import. The refresh fixture exercised grouped resource add, replacement and removal. | [Direct import result](verification/editor-live-imports-2026-11-08.json), [resource refresh result](verification/editor-live-resource-refresh-2026-11-08.json) |

## Bel'Shir basin, grouped material painting and cutout removal

On Editor 5.0.17.98745, all three cases used the same open Terrain frame on
an 88 × 80 Bel'Shir test map. The tests used public MCP calls and the original
Editor Save. The map stayed open throughout.

- Region ID 3 contained a circle, a circular cutout, a rectangle and a diamond.
  Removing row 2 deleted only the cutout. Ctrl+Z restored all four shapes and
  Ctrl+Y restored the three survivors in order. The saved region XML preserved
  the other region IDs and geometry. Objects, GUI triggers and compiled map
  script matched their original bytes. A stale fingerprint and an attempt
  to remove the only shape of another region both stopped before commit.
- Seed 6721 lowered four ground samples from 3.73–3.97 to −2.53–−0.23.
  Ctrl+Z restored all four original elevations in one step and Ctrl+Y
  restored all four lowered elevations. The protected sample stayed at
  4.025267. Repeating the saved generation returned `already_current`.
  Changing the requested landform to a ridge required the original baseline.
- One `live.terrain.paint_batch` applied Bel'Shir Bricks Small at (22, 29),
  (38, 40) and (55, 48). Its saved weight increased in 1,156 texels at
  each location. The furthest affected texel was 2.92 world units from a
  sample. Native Undo and Redo via MCP restored the respective saved
  `t3TextureMasks` and `t3SyncTextureInfo` byte-for-byte.
- A fourth case lowered one point from 4.002757 to 0.002757, then removed
  the positive diamond from region ID 3 before saving. Two Ctrl+Z presses
  restored the diamond and then the original elevation. Two Ctrl+Y presses
  restored both edits in order. A single native Save persisted both changes.
  The archive digest stayed unchanged until this Save.

## Native tool qualification by operation

Editor evidence applies to the listed instance, operation and build. A
verification that reads a saved component establishes persistence. Native
model, rendering, navigation and gameplay each need their own observations.

| Registered tool family | Recorded operations | Release checks still open |
| --- | --- | --- |
| `live.windows`, `live.capabilities`, `live.memory.capabilities` | Inventory reached the original Editor. Archive ownership and ambiguous or abbreviated captions have [separate identity evidence](verification/editor-live-document-identity-2026-11-08.json). | Revalidate build-specific features against the actual connected Editor. |
| `live.document.status`, `live.document.save`, `live.history`, `live.undo`, `live.redo` | The same 98745 frame preserved native Edit history for qualifying regional terrain and placement. Original File > Save captured durable revisions. Restart and cross-module cases regained the exact state without repeating the native command. | Qualify more native module histories and grouped document writes across additional profiles. |
| `live.terrain.inspect`, `live.terrain.flatten_all` | Terrain panel readback and native regional Edit history were observed on 98745. The [whole-map command](EDITOR_LIVE.md#whole-map-height-field-in-the-open-document) has an explicit clear-Undo contract. Saved archive history retains the before and after revisions. | Qualify the exact whole-map dialog wrapper per build and expand the regional material and topology profiles. |
| `live.placement.prepare`, `inspect`, `inspect_object`, `catalog`, `create`, `create_group`, `duplicate`, `move`, `delete` | [Current-document placement evidence](verification/editor-live-module-2026-11-07.json) includes a duplicate saved at an exact coordinate. [Native palette creation](verification/editor-live-catalog-2026-11-08.json) and [bounded deletion](verification/editor-live-delete-2026-11-08.json) have separate receipts. The [placement scope](EDITOR_LIVE.md#place-a-small-group-in-the-open-document) records 406-object inventory and movement and 312-object palette creation. | Same-file rendering, reference stability across larger groups, and repeat/move in place with automatic generation on the current document. |
| `live.placement.job_start`, `job_status`, `job_cancel` | Adapter regressions cover order, bounded progress, stop-on-failure and no repeated placement. | Original Editor qualification at the supported scene and matching-type bounds, including reconnect after a partial run. |
| `live.memory.read`, `set`; `live.data.read`, `author`, `append_xml`, `author_group`, `group_recover`, `release`, `create_unit`, `create_damage_effect` | [98310 Unit scalar writes](verification/live-memory-data-2026-11-07.json) read back the selected live value. Original 98745 Data XML changes covered map-local Unit health, Weapon range and Effect damage through same-window Save, archive history and gameplay. Stock Add Unit and Add Effect created the first map-local `CUnit` and `CEffectDamage` in open Arcade maps. MCP Undo and Redo covered consecutive Effect and Weapon groups through an intermediate Save and a reconnect. A separate three-file group created a new Ability, Effect and Actor. Native Save retained the edited values and linked records. A test Unit used the linked ability and emitted the exact damage and Actor creation events. | Additional Data classes, initial entries without an anchor, and mixed history across standalone Data and groups. |
| `live.trigger.prepare`, `apply`, `verify`, `release`; `inspect`, `tree`, `details`, `parameters`, `catalog`, `binding_options` | The [98310 GUI library](verification/editor-live-gui-library-2026-11-08.json) passed native import and re-export. On 98745 a reusable GUI Action, Condition, Event and Function group passed native re-export, Save, reopening, compilation and in-game signaling. | Broader library, declaration, catalog and dependency fixture coverage. |
| `live.trigger.rename`, `append_action`, `append_event`, `append_condition`, `append_numeric`, `append_configured`, `configure`, `create`, `income`, `edit`, `move`, `move_recover`, `bind`, `set_integer`, `set_real`, `set_unit`, `set_point`, `set_wait`, `set_periodic` | [98310 native nested-graph cases](EDITOR_LIVE.md#acceptance-on-2026-11-14) verified expression leaves, type changes, sibling moves, branch transfer/recovery and deletion. On 98745, original Configure Condition appended a Comparison and the original numeric editor changed its right operand. | Qualify each remaining parameter source and insertion family on its own native fixture. Full generated mission replacement in the current document remains open. |
| `live.trigger.declaration`, `declaration_set`, `declaration_rename`, `new_declaration`, `member_create`, `member_verify`, `patch`, `patch_recover` | The [98310 GUI patch fixture](LIVE_TRIGGER_PATCH.md#bounded-native-acceptance) verified multiple edits and reconnect under one guarded session. Separate [declaration notes](EDITOR_LIVE.md#declarations-parameters-and-custom-functions) record the tested native controls and defaults. | Enumerate fixture coverage for every declaration operation and verify the resulting reference graph and native Undo. |
| `live.ui.create`, `read`, `author`, `release`; `live.text.read`, `author`, `verify`, `release` | [Native layout](verification/editor-live-ui-2026-11-08.json) and [locale text](verification/editor-live-text-2026-11-08.json) passed scoped 98310 edits. The 98745 Arcade cases passed native layout and enUS text persistence and archive history. The integrated Arcade game displayed the authored HUD and badge. | Qualify more locale fields and reference-driven UI updates. |
| `live.import.prepare`, `apply`, `verify`, `release`; `live.refresh.resources` | The original 98745 editor imported an asset used by a directly imported GUI trigger. A separate same-file refresh changed two linked DDS files and the original game showed the expected changed badge. | Qualify direct replacement and removal, plus additional linked resource types. |
| `live.refresh.begin`, `prepare`, `resume`, `call`, `author`, `changes`, `apply`, `pending`, `recover`, `release` | The 98745 same-file route has mission, Ladder, Arcade, repeat generation and forced restart evidence. Original direct regional editing also passed restart and native Undo. | Extend interruption and recovery checks to additional grouped changes. |
| `live.refresh.compile_snapshot`, `adopt_compiled`, `compile_begin`, `compile_finish`, `compile_apply` | [Compiled adoption](verification/editor-live-compiled-adoption-2026-11-08.json) and [compile/apply](verification/editor-live-compile-apply-2026-11-08.json) bind exported Galaxy to the source revision. Same-file mission and direct terrain/placement and reusable GUI fixtures passed original compilation and gameplay on 98745. | Qualify additional generated graph families and mixed component workflows. |

`world.route_current` plans a named seeded road against the saved target's
playable bounds and active terrain palette. The receipt includes declared
dependencies and the positions of selected protected objects. This operation
paints the road and reserves its corridor for owned scenery planning. Terrain
elevation, native navigation and in-game movement require their own operations
and checks.

Inside a prepared refresh session, use `mode=plan` to review the road and
`mode=save` to commit the Terrain plan to the prepared files.

```text
world route_current zone=approach points='[{"x":14,"y":35},{"x":50,"y":35}]' texture=BelShirDirtDark seed=17 protect='[{"id":100,"radius":4}]'
```

An identical request can be repeated after publication. To change an existing
road, read the owned zone's `requestHash` through `terrain.landscape.inspect`
and pass it as `expectedRequestHash`. The transaction restores paint from the
old road footprint and applies the new route. It rejects edits to the prior
owned terrain before writing.

Supply `outpost.plateau`, `outpost.ramp` and `outpost.defenders` to generate the
road and defended site in the same owned transaction. The road must pass
through the ramp center and the defenders need positions and clearance on
the plateau, away from the reserved road. The Mar Sara fixture protected a
previously placed Command Center at `(14,22)`. The first version placed
the entrance at `(34,33)` and the defender at `(45,41)`. The next
revision moved them to `(34,29)` and `(46,40)`, retaining the defender's
object ID. The automated ownership test also rejects a manually moved defender.

Both outpost versions passed the private game check on build 5.0.17.98745.
The command center remained at its original coordinates, the authored defender
was found at each expected position, and a Marine crossed the ramp in both
directions within 11 seconds. The same camera showed the moved ramp and road.
On the moved revision the hidden original Editor also passed load,
Save and reopen. The Objects, terrain descriptor and ownership ledger retained
their hashes across that Save. Native Save removed an empty GameData index and
updated other archive metadata. Game diagnostics coverage was partial.
Replanning from the native-saved archive reused the defender ID and reported
zero final height and texture changes. Only a refresh of the ownership ledger
was proposed after native Save changed the catalog input.

`world.outpost_mission` plans editable GUI against a saved owned guard slot and
a preplaced human scout. Supply the current zone hash, the scout object ID, the
guard slot, a unique prefix and the wave description and spawn. Stage with
`trigger.apply`, generate Galaxy with `trigger.generate_runtime`, and commit with
`trigger.save`. The recipe reads the guard position at map initialization and
uses the guard's persistent object ID for capture. Relocating the named guard
preserves these bindings. The initial scout and wave spawn have explicit positions.

The test fixture kept guard ID 2 and moved it from `(42,37)` to `(42,33)`. The
two archives have byte-identical GUI and generated Galaxy. The original Editor
5.0.17.98745 loaded and compiled both archives. In both game runs, guard death
triggered two Zerglings about 1.94 game seconds later. Each run observed a
wave member within five world units of the goal. After the move the observed
member was more than seven world units from the former goal. Both native game
captures show the `VICTORY!` dialog and both completed objectives. The native
frame-tree inspector did not expose the victory title, so the automatic verdict
for that check was inconclusive. The visual confirmation remains bound to the
captured revision.

| Mar Sara mission fixture | Game report and result image directory | Original Editor compile report |
| --- | --- | --- |
| Original | `5aa1791d-8fac-458b-a855-421ee193cae7` | `a0d7aee4-92e4-45b0-9379-c85c5623238f` |
| Relocated | `dcdfb1fc-2010-4ba3-9a7d-eabed444ecb5` | `c9b3dbbf-3f75-402e-abd8-f217de624bd2` |

These runs are under `.sc2mcp-output/project-tests` in the
`live-generation-mar-sara-1130` test workspace. Each job has `result.json`.
The game jobs also contain `CounterattackResult.png`. The original game result
image has SHA-256 `a7c5ad899dba5c66785046cd3d925d416f8a8e4f23c4bab4a7144f03578e669a`.
The relocated result image has SHA-256
`c41ac3506f99da2f71eee364092a1163077cfa316140dccce096c4657764c635`.

The original Editor 5.0.17.98745 rendered a seeded Mar Sara road after
`live.refresh.apply` reloaded the same fixture archive. In the first run the
planner changed 9,980 texture pixels. The Messages window showed an
invalid-data Cutscenes warning. The fixture had no hand-placed base or raised
site. The relocation regression now checks that replanning an identical road
from a second extracted workspace leaves the component bytes unchanged.

The private game suite loaded archive revision
`7edb0444d01d5a91fa9f6e1c9b25edecaa97204332d04e2741f9dc6d953e156f`.
A Marine reached both endpoints within the 20-second deadlines, at 14.03
seconds forward and 13.25 seconds in reverse. The in-game frame shows the road
texture. The movement suite checks the two endpoints. The exact curved
centerline and full diagnostics coverage remain pending.

## Complete outpost on the same open archive path

The owned original Editor 5.0.17.98745 opened a Mar Sara map with an existing
road and Command Center. One prepared refresh added the plateau, ramp, guard,
scout, objectives and Galaxy runtime. An outdated reviewed package hash was
refused before native Close. The real apply published once to the original
archive path. Recovery confirmed that the same Editor reopened that archive.
The native Terrain capture showed the road, ramp, plateau and placed objects.
The Command Center row matched the source row byte for byte.

Preparing the same recipe from the reopened map changed no height vertices,
texture pixels or Objects bytes. The only proposed change was the ownership
ledger's catalog fingerprint. The repeat uncovered an Objects rewrite that moved
an unchanged guard behind a hand-placed neighbor. Rebuilt rows now retain their
original XML positions. On relocation, Objects changed only the guard's position.
The existing GUI and Galaxy were byte-identical across the two published archives.
In a separate preparation, a manual move of guard 2 caused regeneration to
refuse with `LANDSCAPE_OWNED_OBJECT_CHANGED` before any publication.
The exact-repeat plan took 18.84 seconds in the new preparation. The relocation
plan took 3.03 seconds using the warmed catalog, and the second publication
completed in 25.77 seconds. These are elapsed times from the recorded fixture.

The initial and relocated native captures use the same verified camera.
Capture jobs `2276a6c8-a7fb-4aba-9d05-4f8e765e0e49` and
`6c5c0865-5151-4b22-82ed-7d210b9ed1cb` are under
`live-outpost-refresh-full-1130/jobs`. The archive comparison receipts are
`OutpostPublishedArchiveReceipt.json` and
`OutpostPublishedMovedArchiveReceipt.json` in the fixture workspace.

The game suite can use English Windows OCR when the native frame inspector
cannot read the victory title. The check confirms the requested title and the
stock Score Screen and Return to Game controls after the hold. It compares
hash-bound native captures before and after the scenario. Both published
revisions passed on game build 5.0.17.98745. Reports retain movement through
the ramp in both directions, guard death, wave timing, arrival and
`counterattack_victory_visual.json`. The relocated movement check starts at
`(27,29)` to keep its probe clear of the preplaced scout's attack range.

| Same-file publication | Game report ID | Original Editor compile report ID |
| --- | --- | --- |
| Initial | `19d0fe4b-1840-4cef-ace7-5a05d2a0cf5f` | `661cab66-549a-495a-b239-9379413b50d9` |
| Relocated | `1aee61f9-73f0-4a78-8d1c-f034414bbe13` | `48a0c60c-3c13-4c92-8167-3b600c9e65f4` |

## Seeded relief in the current file

One owned Mar Sara document retained the relocated outpost and a separately
authored shallow depression at `(19,49)`. The new `north_dry_wash` zone
generated height and mixed desert soil inside its polygon. The recipe used
`protectedEdgeBlend: 3.2` outside the marked depression. Earlier native
captures exposed a sharp ring at the protection boundary. The revised 98745
captures at the same camera show a softer transition and different contours
east of the depression for the two seeds.

| Change on the same Editor path and frame | Height vertices changed | Texture texels changed | Result |
| --- | ---: | ---: | --- |
| Reference to seed `417` | 123 | 4673 | Published SHA-256 `10a241b9b60d29333af2ac2ae623f809ab085b23321696f30898c8fce96dd4a6`. |
| Repeat seed `417` | 0 | 0 | `unchanged`; the exact archive stayed open. |
| Seed `417` to `902` | 125 | 4679 | Published SHA-256 `5ffd2dc579793d481bde71ad379a74e2d6678f1db0b91eee151953053ceb586e`. |
| Seed `902` back to `417` | 125 | 4679 | The entire archive matched the first published `417` revision byte for byte. |

The archive audit compared every height vertex and every active weight of each
texture texel. The protected depression and all samples outside the zone
matched the reference. Objects, Triggers, Galaxy, playable settings, cliffs,
water and cell flags also matched. `reconnect-regression/LiveSoftRelief` holds
`LiveReliefReceipt.json` and `LiveReliefArchiveComparison.json`.
The original Editor frame jobs are `96d0db74-cb74-4903-a43d-1e23c740a65f`
and `88410115-34f4-419e-b69f-8ce11b729e0d`.
The original game passed bidirectional Marine movement both through the new
relief and across the retained ramp, then confirmed capture, wave arrival
and victory on both exact archive hashes. The game reports are
`bf9c446e-5c78-4ec0-ba1d-c340f4e1dd6c` and
`730342e5-7118-41b2-87ff-cab8a1f1619c` under the fixture's
`.sc2mcp-output/project-tests` directory.

A separate native stale-plan test prepared seed `902` over `417`, then made a
manual Map Properties edit in the original Editor. Apply refused while the
document was dirty and refused after native Save changed its source digest.
The same frame held the saved manual revision and both refusals left the
recovery journal empty. `reconnect-regression/LiveReliefStale` holds the receipt.

Use `live.refresh.prepare` on the confirmed archive and Terrain window. In the
prepared session, use `terrain.landscape.plan` for a new owned zone, then
`terrain.landscape.inspect` and `terrain.landscape.zone.plan` for a new seed on
that zone. The edit pins `expectedRequestHash` and replaces `changes.config.seed`.
Commit the reviewed Terrain plan with `terrain.apply` and `terrain.save`, inspect
`live.refresh.changes`, and apply the reviewed digest through `live.refresh.apply`.
Keep `pendingId` if the original reload needs recovery.

### Seeded relief in the open Editor

`live.terrain.seed_plan` plans four overlapping native Height Raise strokes
against the current archive, an editable rectangle and protected rectangles.
It prepares exact world samples for `live.terrain.raise_batch`. Save the group
with `live.document.save` and retain the revision, intent digest and observed
points. A repeated seed verifies the exact saved revision and current points
before it returns `already_current`. A different seed on that revision returns
`replace_baseline_required`. Restore the baseline before planning another group.

`live.terrain.seed_generate` runs those existing steps under one Editor lease.
With `save=true`, it returns `generation` for subsequent seed checks and a saved
revision for Undo and Redo. `DirectArcadeSeedGenerateEndToEnd/SeedGenerateReceipt.json`
confirms an exact repeat with no write and an archive Undo and Redo in the
original 98745 frame. The first Save in a fresh process changed ordering of
two existing object groups. All object records and the protected components
matched. The protected point differed by at most 0.000098 world units across
the two restored archive revisions due to native height quantization.

`DirectSeededLandscapeRepeat/NativeSeededReliefReceipt.json` records
`417 -> 417 -> 902 -> 417` in the same original 98745 Arcade window. Native Undo
restored the baseline between seeds. Seed `902` changed the height fields,
and the final `417` reproduced the first `417` visual and synchronized height
files byte for byte. The protected point at `(59, 15)` retained height
`3.868945`. Objects, Triggers, Galaxy, textures, cliffs, cell flags and water
retained their component digests throughout the sequence.

`DirectMixedArcadeRegion/CurrentMixedGenerationReceipt.json` records four
native height strokes, a move of the existing `Live Native River Beacon`
and the creation of circle region ID 3 in a single native Save. The circle's
center is `(32.5, 24)` and radius is `4`. The saved archive preserves the
other region records and the checked trigger, texture, cliff and water
components. A repeated seed performed no write. After the original Close
acknowledgements, recovery completed both Undo and Redo in the same frame and
restored the exact baseline and final hashes. The final SHA-256 is
`ffaad458c41816de8f11d0d5c21a6b3a0c8f17f84a5a5becec05fdc00e049488`.
Original Vulkan job `91188c60-cafc-4bcb-9f14-6ce7c146c402` compiled and ran
that exact archive. Both directions of the road traversal and the combat and
marker scenarios passed.

### Unit properties in the open Editor

`DirectArcadePlacementMove/CurrentPlacementReceipt.json` records the original
Units layer and its Marine palette. MCP read both native Marine property dialogs,
moved player one's Marine from `(15, 28)` to `(17.5, 29.5)`, and saved the map in
the same 98745 frame. The native Edit menu reported `Undo Modify Objects` and
`Redo Modify Objects`. Native Undo plus Save reproduced the original `Objects`
bytes, and Redo plus Save reproduced the moved `Objects` bytes. The other
Marine, all Doodads and points, terrain, Triggers and Galaxy retained their
verified records or component digests.

`DirectArcadePlacementCreateUnitExact` placed a new Marine directly at
`(49.5, 41.5)` from the stock palette. Its owner was 1 and the original
instances retained their records. Native `Undo Modify Objects` and `Undo Add
Objects` removed the creation; the corresponding Redo steps restored the
exact saved `Objects` bytes. `DirectArcadePlacementCreateDoodadExact` placed
`BrokenRocks` at `(52.5, 42.5)` with variation 7 and restored the original
object roster after Undo. Native Redo restored the same ID, name, position
and variation and added `HeightAbsolute=1` to that Doodad. An attempt to use
its durable revision published the requested exact archive bytes, but the
original frame did not confirm reopening the file. The pending native receipt
and both exact archives are retained in the fixture workspace.

After the original GUI-thread Open handoff was verified, the
`DirectArcadeNativeDoodadDurable/CurrentPlacementHistoryReceipt.json` run
created a second Broken Rocks Doodad and saved it in the original frame.
Saved-revision Undo and Redo reproduced both complete archive hashes and exact
Objects bytes, including variation, position and height flags. The retained
edited revision is `7710fc353c13e0296cf85e3c63ce660bbba9161898292a6cc126f9cdd77f0639`.

The direct Ladder duplication probe opened a stock Rock from the 100-object
Doodads layer and reached the clipboard stage. Editor 98745 refused the
legacy placement command with `LIVE_TERRAIN_BUILD_OPERATION_UNSUPPORTED`.
The source archive stayed unchanged. The retained failure is
`DirectDoodadDuplicateProfiles/CurrentLadderDoodadDuplicateReceipt.json`.

`DirectArcadeNativeUnitDeleteUnreferenced/CurrentPlacementHistoryReceipt.json`
records deletion of one new, named Marine in the same 98745 frame. The
post-Save object roster lacked only that instance. Stock `Undo Remove Objects`
and `Redo Remove Objects` restored the corresponding rosters, including its
instance ID, and preserved the terrain, Triggers and Galaxy components. On the
same map, trying to remove a referenced Marine surfaced the original
`Objects In Use` confirmation and left it open. The fixture canceled it
without changing the original archive.

`DirectArcadeNativeNormalPoint/CurrentNormalPointReceipt.json` records the
original Points brush and Point Properties creating `Live Native River Beacon`
at `(31.5, 23.5)`. The original editor displayed the named Normal Point before
Save. An exact repeat returned `unchanged` and the same name at another
position was refused. Save retained all earlier object properties and left
MapInfo, Attributes, Triggers, Galaxy and UnitData byte-identical. The new
point kept native object ID `1447062622` through exact saved-revision Undo and
Redo in the same frame. The final archive SHA-256 is
`2394f3cfac4cb57c797d4bcd0c44121f47d9a78b4d918cc1e21ac9239abe40b0`.

### Points, regions and GUI references in one same-file revision

`SameFileArcadeMarkersVerified/CurrentMarkerRegionReceipt.json` records a
normal point, rectangle, circle and GUI trigger prepared against one open
map. The original Editor compiled the exact graph using both
`PointFromId` references and the `RegionFromId` reference. Publication kept
the same archive path, process and frame. Exact archive Undo and Redo
reproduced both packages and retained their marker IDs.

The original Region Properties dialog confirmed the circle center
`(49.5, 37.5)` and diameter 6. The original serializer also established the
rectangle coordinate order `minX,minY,maxX,maxY`. The point and region reward
earned 75 vespene when the points were inside the rectangle and 0 after
moving the rectangle outside them. The edited region kept the same ID, and
the two archives contained the same compiled Galaxy. Both original game
runs passed their road, combat and marker reward checks. The receipts are
`MarkerInRegionGameplayRun.jsonl`, job `97cb52f3-ad77-4356-ab05-aecd8fade47f`,
and `MarkerOutsideRegionGameplayRun.jsonl`, job
`e4d3e6eb-b83e-456c-8819-340f18311c1b`.

`DirectArcadeNativeRegionRectangle/CurrentRectangleRegionReceipt.json` records
the corresponding edit through the original 98745 Region Properties dialog.
It moved and resized the existing `Live River Rally Zone` rectangle from
`(30,22)-(36,27)` to `(38.5,33)-(43,39.5)`. The tool refused the circle,
stale archive and out-of-map bounds, and an exact repeat returned `unchanged`.
Stock `Undo Modify Regions` and `Redo Modify Regions` restored the open geometry.
Native Save preserved the region ID, the other region, Objects, MapInfo,
Attributes, Triggers, Galaxy and both height components. Exact saved-revision
Undo and Redo restored both archive hashes on the same frame. The final archive
SHA-256 `6339d02b06f5083076305f7695ebb97988edd1a4a29f23257165a9491b740071`
passed original Editor compilation and game job
`827b48a3-a989-44f8-8a9d-594f1af7ff9b`, including the expected 0 vespene,
original weapon behavior and road traversal in both directions.

`DirectArcadeNativeRegionCircle/CurrentCircleRegionReceipt.json` records
`live.placement.region_circle` on the existing `Live Lookout Ring` (region ID
2). The original 98745 dialog changed center `(49.5,37.5)` and radius `3` to
`(32.5,24)` and radius `3.5`. Exact repeats, stale archive, out-of-map bounds
and cross-shape requests were checked. Native `Undo Modify Regions` and Redo
restored both geometries before Save. The persisted changes were `Regions`,
its version marker and the original document header. The rectangle, map
objects, terrain and compiled trigger references retained their bytes or
record identities. Saved-revision Undo and Redo restored the complete exact
archives in the same frame.
The original compiler and game passed on the before and after revisions. Job
`94a62cc0-db88-4a3e-a582-32c3f00e0dc7` observed 0 vespene with both reference
points outside the circle. Job `06d0700b-1f80-441e-a985-51b049422041` observed
75 vespene with both points inside the moved circle. The after archive is
`0681f9b7e57588696df3bb2c7cf58a559cc08253fa7904fd65bcb8d55ba87b1b`.
Triggers and Galaxy matched between the two runs.

`DirectArcadeNativeRegionCreation/CurrentNativeRegionCreationReceipt.json`
records one current-document `live.placement.region_create` call each for a
circle, rectangle and diamond. The stock layer named the additions
`Region 001`, `Region 002` and `Region 003`, with persistent IDs 3, 4 and 5.
All three calls verified their exact requested geometry with original Region
Properties before one native Save. Reusing the previous list fingerprint
refused without adding again. The original Edit menu stepped through the
diamond's Add and Modify entries separately. Saved-revision Undo and Redo
restored the exact two-region and five-region archives in the same frame.
The native Save changed only `Regions`, `Regions.version` and `DocumentHeader`.
The final archive SHA-256 is
`d2e55e4fc05ff7101cf9a4e0e91f6eaecac63703fc1edc6df31f8cf62dd726b4`.
For game job `5e4ae6f9-a494-4417-a3a4-8f23c7df905b`, a test-only archive
changed the two existing trigger bindings and their compiled calls to new
region ID 3. The original compiler and game passed SHA-256
`7bbfd328e74dfe09f877cc64ac4ff0ca08a004c27c02231f036ec07e0aeb2561`.
Both reference points were inside the new circle and the player received
75 vespene.

`DirectArcadeCompositeRegions/CurrentCompositeRegionReceipt.json` records
`live.placement.region_shapes` adding a rectangle, a diamond and a negative
circle to that same region ID 3 in original 98745 Region Properties. Separate
native Undo and Redo pairs covered a shape addition, a negative cutout, a
polarity-only update and a geometry update. Both saved-revision directions
restored the exact archives in the same process and frame. The cutout revision
changed only `Regions`, `Regions.version` and `DocumentHeader`, preserving the
existing region IDs, neighboring shapes, points and trigger bytes. Its saved
circle at `(41.5,35.5)` has radius `1` and the original `<negative/>` element.
The positive and cutout archive SHA-256 values are
`561d719d45347f8311878f148f89e1b4725d911a3c719461a51386d1dffeaa1c` and
`6b675af7dc19cd5204ad3ee82b4a747ecafb65f80523e5522c1968ce50c041ee`.
Original Vulkan jobs `67c0556f-e1e3-4f6b-88f7-9769fbf8c04f` and
`893c1a0a-3eb2-47a6-bfbc-0ad9a913fabe` compiled those exact archives. The
moved marker was outside the original circle and inside the added rectangle.
It yielded 75 vespene before the cutout and 0 after the cutout. The second
marker and the linked trigger were identical in both archives.

`DirectArcadeNativeRegionName/CurrentRegionNameReceipt.json` records renaming
`Region 001` to `Составной регион` on the original General tab. Stale and
duplicate names refused. Original Undo and Redo restored the corresponding
names with all three shapes intact. Saved-revision Undo and Redo restored the
exact archives in the same frame and process. Save retained region ID 3 and
the trigger bytes. Original Vulkan job `0d590c00-a7fc-4a13-b0f5-e2bc9b31141a`
compiled the renamed archive
`2ae8f1d8baef8e3b7f435253920a7484b88936bda0b033bcdb692b8325f73c13` and the
existing trigger still awarded 75 vespene.

`DirectArcadeNativeMapCamera/CurrentMapCameraReceipt.json` records camera capture
from the current viewport, followed by a pose change to target `(27.5,32.5)`,
distance `29` and pitch `62`. Repeating a stale capture request refused. Stock
`Undo Add Cameras` and `Undo Modify Cameras` restored the native states, and
both Redos repeated them. Save kept `Camera 001` as object ID `1114635530` and
preserved the other object records and checked components. Exact package Undo
removed the camera and Redo restored the complete archive. The final SHA-256 is
`c306a418273bb385e674412417c49ca80612c92df2a7eb649a7fe4b0962d5c48`.
`SavedNativeCameraCapture.json` retains the 98745 saved-camera render and
native readback from job `a29cfed6-b850-43e5-ab49-fe2923e991de`. The original
Editor read target `(27.5,32.5)`, pitch `62`, distance `29` and yaw `179.99`.

`DirectArcadeNativeCameraOptics/CurrentCameraOpticsReceipt.json` records a
field of view of 40, roll of 12.5, near/far/shadow clip distances of
1/480/92, and target Z offset of 3.5. Original Undo and Redo restored the
requested optical fields and their predecessors. Original Undo rounded the
displayed yaw to 179.97. Save preserved the camera ID, the stored yaw value
and every neighboring object record. Exact saved-revision Undo and Redo
matched both archive hashes in the same frame and process. The optics
archive SHA-256 is
`0af5913e73d838fe89b72777b9617d2487ae561bf67f4eecceec7ab4c38f803b`.
Original Editor capture job `c7bf2200-573f-414c-b62c-6e3ab7cdc59d` selected
that camera by ID and read 40 for field of view and 12.5 for roll. It captured
a different native frame for the same target. Clipping and target Z offset
were checked in the saved properties dialog.

`DirectArcadeNativeCameraDepth/CurrentCameraDepthReceipt.json` records a
second edit to the same camera. The amount, focus depth, four falloff
values and both Bokeh values passed original Undo/Redo, Save and exact
saved-revision Undo/Redo. Save changed only `Objects`, `Objects.version`
and `DocumentHeader`. Its SHA-256 is
`c0968b7aed5ae70e57beffa065c80f026c1b166f9b5b69f99772b8b76a960812`.

A later native 98745 test changed `depthOfFieldType` from 0 to 1 and
`focalDepth` from 14 to 17 in one Camera Properties edit. One original Undo
restored both values and one original Redo reapplied them. Save kept the same
camera ID and every neighboring object record. The saved camera contained
`DoFType=1` and `FocalDepth=17`. Undo and Redo of the saved revision restored
both exact archive hashes in the same editor frame. The final SHA-256 is
`eb5936282385243faddba02ecdbafea9e84aba22c1bf67d7af6a58c5237f305d`.

### GUI trigger rename in the open Editor

`DirectArcadeTriggerRename/CurrentTriggerReceipt.json` records native module
selection from the original Terrain frame and its Trigger Editor in the same
98745 process. MCP renamed `MAIN/WorldControlSetup` and observed the exact
result in the current tree. The first native Save canonicalized order, UTF-8
BOM and line endings in `TriggerStrings.txt`. Only the intended localized
record changed semantically. Native Undo restored the old tree and localized
record. Redo plus Save reproduced the renamed `Triggers` and `MapScript.galaxy`
component digests and complete `TriggerStrings.txt` bytes. Objects and terrain
retained their exact component digests across each revision.

`DirectArcadeNativeTriggerWait/CurrentTriggerWaitHistoryReceipt.json` records
an original `Wait 0.25 Game Time seconds` appended to `MAIN/WorldControlSetup`.
MCP selected the original GUI action and committed the Real parameter through
its native dialog. File > Save generated `Wait(0.25, c_timeGame);`; Objects,
textures, both height fields and cell flags remained byte-identical.
Saved-revision Undo and Redo restored both exact archive hashes in the
original frame. Original compiler and game job
`257393b1-d1d9-4eb4-a4a1-2fc723d3bd00` passed on SHA-256
`a5ddfbefa188a5d0ee100730b88c8afa324d9284cbd7297365f2d37ff26a53a9`,
including the starting roster, both road directions and the requested view.

`DirectArcadeNativeLibraryEventHistory/CurrentLibraryEventHistoryReceipt.json`
records original GUI library import and a second original Periodic Event
configured to three Game Time seconds. One native Save retained both operations
in a single revision. Undo and Redo restored the complete baseline and edited
archives in the original frame. Runtime job
`7b4e965c-ac34-497f-948e-cd8ede777226` tested exact SHA-256
`497b53ee0d72b85e597744a067a9705dd7e88c1707de64c9ac261df248ca49bd`.
At game time 12.75, player 1 had 250 minerals. Six two-second events and four
three-second events each added 25 minerals.

Original Editor compilation and game job
`2bb0f816-24de-4a2c-af33-aeaea6f29717` passed on the first renamed archive
`e34fa85f11a5ccdfae66749f6dcf4979bd357354cd25b1ab41c42a82e03a455a`.
The original game observed both the moved and the new player-one Marines at
their authored positions, passed both directions of the movement route and
captured the new placement area.

### New GUI trigger in the open Editor

`DirectArcadeNativeLibrary/CurrentLibraryReceipt.json` records native import,
re-export and same-window Save of the `Live Income Acceptance` GUI library on
98745. The library added 25 minerals to player 1 every two seconds of game time.
The original root tree labels remained present. The exact saved archive
`d557ab1cf8955a34f6868fb95c893aa0f2cd81e3a2b69dc9febdbf709dfa8f44`
retained the same Objects, UnitData and height components. Original Editor
compilation and game job `2416ed0d-ff19-4df4-9040-bc79be34a285` passed. Native
resource readback at 9.75 seconds reported 100 minerals for player 1.

`DirectArcadeNativeRelayVerified/CurrentReusableTriggerRelayReceipt.json`
records direct import of the two typed plans in
`examples/triggers/custom-gui-functions.json`. Both custom events keep their
implicit trigger argument and the hidden native registration definitions.
Original re-export matched the prepared graph after normalizing default `void`
metadata and independent native flag order. The original process and frame
passed one native Save, exact archive Undo and Redo, and a clean reopen.
Original compile and game job `db35f5e4-6612-4bf5-982e-7a0b3c0c9191` passed
on `8642cfbddc944a73d43ebc05bd1ce5a13a5767490980beb8071f4b7487cf7b90`.
The named event paid 15 vespene per three-second pulse and stopped at 45.
The earlier diagnostic transfer omitted the hidden Root items. Its saved
GUI graph retained unresolved references and its original reopen was refused.

`DirectArcadeNativeCondition/CurrentNativeConditionReceipt.json` records
stock Comparison creation and original integer editing in the open 98745
Trigger Editor. The two existing region checks retained their IDs. The stock
default uses `EventUnit`, which the game rejected under Map Initialization.
`CurrentNativeConditionLiteralReceipt.json` records `live.trigger.bind`
changing that operand to a verified Integer literal, followed by a guarded
edit of the other operand. The original Save produced `1 == 0` and `1 == 1`
in Galaxy while preserving all three condition IDs. The archives have SHA-256
`56be651b344ce1d8907d256e771705a0ffc3c42e365ea7dcb5724d5d289cd6ad` and
`d365d72d9f2f03bea878189f1925a4f3e406c66ba36e0277a6cb394700880e86`.
Original Vulkan jobs `d859b855-3916-4577-870c-943c77a8c076` and
`dd53565d-e593-41e2-9d3c-ede9a8e75aeb` compiled those exact archives and
observed 0 and 75 vespene for player 1, respectively.

### Data catalog and saved XML acknowledgement

The original 98745 Data lists verified local `Unit:Marine` and dependency
`Abil:move` from the exact open map. `DirectArcadeNativeDataSaved/CurrentDataReceipt.json`
records a direct `LifeMax` and `LifeStart` change from 45 to 62 and the stable
saved archive SHA-256 `1f58f6e36e412d25250ad628743e07940ee2025f0ede0083700ae4dea5068e70`.
The original Editor retained an XML modified flag after saving. MCP matched the
complete committed Unit catalog to the saved component before acknowledging the
native savepoint and retaining the archive revision. The original Data XML menu
reported `Undo Typing`; native Data model Undo coverage remains open.
Original game job `02cfb079-d1e1-4f87-8bca-10b74b6b1fab` observed both authored
player-one Marines with 62 life on the exact saved archive.

`DirectArcadeNativeWeaponData/CurrentWeaponDataVerifiedReceipt.json` records
the original local `Weapon:RenegadeLongboltMissile` XML edit. MCP committed
range 7 to 11 in the original Data module, checked the complete saved
`WeaponData.xml` and acknowledged the original XML modified state. Exact
archive Undo and Redo used the same frame and preserved Triggers, Galaxy,
Objects, MapInfo and the checked terrain components. The final SHA-256 is
`45a2e67ebf78cee916809c00672e743b5cb64c56331a91a6118021e32ef8917a`.

Original games `5e9b1f6c-a38d-4cd6-a0fc-c5dc1fbae68b` and
`9fdbdd3c-c25d-4a30-9db4-c1dad454ed25` used a stationary turret and an Overlord
at the same positions, 10.5 world units apart. The Overlord lost 0 or 71.1968
life over 4.25 verified game seconds on the respective revisions.

`DirectArcadeNativeEffectData/CurrentEffectDataReceipt.json` follows the
original linked `RenegadeLongboltMissile` weapon, launcher and impact effect to
`Effect:RenegadeLongboltMissileU`. MCP used the original Effect catalog to
commit local `Amount` from 12 to 4, matched the full saved `EffectData.xml`,
and verified exact package Undo and Redo. The before and after original-game
jobs `6bf2d871-f98c-4598-b6db-2e26fb9b4a3b` and
`9b357e40-d46f-49d3-a1a6-1a044b818d85` repeated the same turret and Overlord
positions. The target lost 95.1455 and 31.1455 life over 4.125 game seconds.
Both archives passed original compile and gameplay checks.

`DirectArcadeNativeUnitDataFromTerrain/CurrentUnitDataFromTerrainVerifiedReceipt.json`
started the original Data inspection with the active Terrain window ID and
resolved the matching Data frame. The native Unit edit changed the local
Marine's starting and maximum health from 45 to 71. Save, Undo and Redo
retained the original map frame and exact archives. The prior Weapon catalog
matched its baseline bytes.

`DirectArcadeFirstNativeUnit/CurrentFirstNativeUnitReceipt.json` starts with
no local `UnitData.xml` and calls `live.data.create_unit` from the exact Terrain
window. The original Data Editor created the Terran `CUnit` `LiveCatalogProof`
with the display name `Live Catalog Proof`. The first native Save stored the
single entry and its localized name. The second native Save committed 75
starting and maximum health through `live.data.author`, preserving the checked
terrain, placement, region and trigger components. The final SHA-256 is
`629e2627a5e66fea00aec864a8fcb83509efaa1dc4448f6126ecedfc43bd62b5`.
Original Vulkan job `6d6a1205-b778-4bbc-beb1-bbf3ae2d3368` compiled that exact
archive and spawned `LiveCatalogProof` alive for player 1, with its saved name
and 75 life. A separate fresh run in
`DirectArcadeFirstNativeUnitHistory/CurrentFirstNativeUnitReceipt.json` undid
the health edit, then the creation, and redid both. It verified all three
exact archive states, including the absence of `UnitData.xml` after Undo Add,
and kept the original Terrain frame and process. The final archive there is
`107c41d09134b173bb12ee8a480a58b203672239f4e5ee611dd9b840cf161b19`.

`DirectArcadeNativeDataDamageEntry/CurrentFirstNativeDamageEffectReceipt.json`
starts with no local `EffectData.xml`. Stock Add Effect created
`LiveDirectImpact` as `CEffectDamage`. The provider refused an inherited
duplicate ID and a stale source hash. Native Undo Add Object removed the new
ID and Redo restored it. Save created the local catalog and localized name
without changing the checked terrain, Objects, Regions or trigger bytes.
Exact saved-revision Undo and Redo matched both archive hashes in the same
frame and process. The saved SHA-256 is
`f83d6ecacda2ffb837ad2b3b5f5342182a7a4203dde0036a748d3deff0f443e4`.
Original Vulkan job `1ac922dd-c235-49f7-933c-b39be540a4af` compiled and loaded
that archive and repeated the existing region reward scenario. Gameplay that
invokes the new Damage Effect remains open.
The same build created a standard Unit afterward. The original Undo removed
the Unit while the Editor was briefly busy. The subsequent native readback and
fresh Undo/Redo pair confirmed both states and preserved the saved archive.
The retained evidence is
`DirectArcadeNativeDataDamageEntry/NativeUnitCompatibilityReceipt.json`.

### UI layout in the open Editor

`DirectArcadeNativeUi/CurrentUiReceipt.json` records native UI module selection,
Add Layout and a typed Frame/Label edit in build 98745. The original clean
archive at SHA-256 `992f317fe0ee6fa8d27d91c4845caa251d1ca5962ab79fa271106a6c68b578a0`
contains the exact edited layout and its native `DescIndex.SC2Layout` Include.
Objects, Triggers, UnitData and both height fields match their prior bytes.

`DirectArcadeNativeUi/CurrentUiHistoryReceipt.json` records a complete
saved-revision Undo and Redo with Terrain, UI, Data and Triggers frames open in
one process. Both exact archive hashes reopened in the original Terrain frame.
The provider posts the file handoff from the original Editor GUI thread on
98745. A confirmed busy response before dispatch leaves a recoverable waiting
state. An already submitted or uncertain Open retains its one-shot marker.

`DirectArcadeIntegratedComponents/CurrentIntegratedUiFinalReceipt.json`
records two successive native Saves on the same Arcade map, first for the
layout and then for a GUI trigger library. The original process and frame
survived Undo twice and Redo twice, with the three full archive hashes
reproduced in sequence. The final archive SHA-256 is
`8ea322251fc0e594a134c82e968d901cf1626818ef7e2397cb65823e6bd0496f`.
The original Editor compiled it. The original game passed the 71-health
Marine guard, two-way road traversal and the extended missile-range test.
The game's HUD-inclusive `Game.png` shows the new `LIVE MCP READY` label
from the map-local layout alongside the imported DDS. The clean visual run is
`DirectArcadeIntegratedComponents/DirectIntegratedGameplayVisualRun.jsonl`,
job `ff858546-c39e-43c0-a4ce-d38cffdc534f`. An earlier optional UI inspector
produced a diagnostic overlay and was omitted from the visual run.

### Localized Text in the open Editor

`DirectArcadeNativeTextSaved/CurrentComponentReceipt.json` records native
enUS export, original localized-text import, same-window Save and exact
re-export of `DocInfo/Name=Kestrel Relay Live` in 98745. Objects and terrain
retained their component digests. The same workspace's
`CurrentComponentHistoryReceipt.json` confirms exact before and after archive
hashes after Undo and Redo in the original frame. An earlier attempt to edit a
duplicate trigger parameter in a non-owning text table was rejected by
verification after the original serializer dropped the duplicate.

### Asset import in the open Editor

`DirectArcadeNativeImportAutoSave/CurrentComponentReceipt.json` records native
Import Files, original tree readback and native same-window Save of
`Assets/Acceptance/LiveAcceptanceSecondAsset.txt`. The saved bytes matched the
staged asset. Objects, Triggers, Galaxy and both height fields matched their
prior component bytes. The Save acknowledged a stale background Triggers
caption through original module activation after the archive became stable.
`DirectArcadeNativeImportClean/CurrentComponentHistoryReceipt.json` confirms
exact saved-revision Undo and Redo for the first asset in the original frame.

In a later 98745 test, `live.import.remove` rejected a stale archive digest,
submitted the original Remove Files command for one saved Assets path and
reported pending verification before Save. The original Save removed the
exact path and reproduced the complete pre-import archive SHA-256
`5a7fa84305f8af83ce836434f05f2b36b4f397083f684d0b14795c927c915c21`.
The saved archive passed `live.import.verify`.
Saved-revision Undo reopened the exact imported archive in the original frame
and reproduced the saved resource bytes. Redo restored the complete archive
without the resource. The native reopen remained pending, so the Redo editor
state still requires verification.

The binary archive reader later matched the full payloads of neutral Assets
entries of 2,097,167 and 16,777,216 bytes, including zero and CR/LF bytes.
This verifies the larger resource readback path. Original-dialog import of a
resource at the new size limit has a separate acceptance check.

`DirectArcadeNativeAssetRendering/CurrentAssetRenderingHistoryReceipt.json`
records original Import Files for `Assets/Acceptance/MapBadgeLiveAcceptance.dds`
and native GUI library import for `ShowLiveMapBadge`. The saved texture matched
the staged BC1 DDS exactly. Both edits shared one archived Undo and Redo, which
restored the exact files and original Editor frame. Game job
`e7d593ac-eee5-41e8-a99e-28dbdf1c7ac4` compiled and loaded exact SHA-256
`10130f2666daf38b3b469158654765940ed06283e0f403cafe5f457f6f419113`.
Its UI-inclusive `Game.png` contains the badge, and `NativeAssetPixelReceipt.json`
records the four texture colors in its screen rectangle. `NativeAssetCard.png`
is a crop of that native frame.

In that first grouped test, the original Save completed while the active
Triggers frame retained its old dirty caption. Original module activation
cleared the caption, and history recovered the same Save without repeating it.
`DirectArcadeNativeAssetAutoSave/CurrentAssetAutoSaveReceipt.json` then passed
automatic confirmation on another grouped import and GUI edit. The original
Triggers frame refreshed its caption, Save returned a durable revision, and
the two exact archives reopened through Undo and Redo.

`LiveRenderedResourceReplace/CurrentResourceReplacementReceipt.json` records
two already-referenced DDS replacements in one same-file refresh. A stale
archive hash was refused before writing. The two DDS payloads were the only
changed components, and Undo and Redo reopened the exact before and after
archives in the same frame. Game job `7c441612-fb0a-483b-b4c3-b5596a84590a`
compiled and played SHA-256
`c0cfac1ffb99baab63f34a730321686b7ad4681afd6142b1f16d7bb978c54728`.
The before and after native frames show the same 93 by 115 pixel badge changing
from `#F7AE18` to `#FFFFFF`. The HUD text, reusable trigger reward of 45 vespene,
movement and combat checks also passed on the replacement archive.

### Cutscene publication through same-file refresh

`LiveCutsceneSameFile/CurrentCutsceneReceipt.json` records a prepared
`cutscene.compose` and `cutscene.register_document` for a 3.5-second Marine
briefing. Publication changed only `ComponentList.SC2Components` and the new
scene file. The original cuts version marker stayed byte-identical. Undo and
Redo returned both exact archives in the original Terrain frame. After Redo
the original 98745 Cutscene Editor loaded the scene extracted from the saved
archive and listed `Patrol Camera`. Native frame job
`098560f1-6464-4e9a-89f5-7a94f616f975` stopped advancing before one second.
Frame job `1f1492f6-ed37-48ed-9110-82f2c3e479e0` confirmed the initial camera
and time, and the renderer returned an empty frame.
Game job `53154dee-4481-404c-9a5b-7af2c530e634` compiled the edited archive
`fbcf03ff1781735935160ae3683e6b5b37a75ef1ca6bc75769842cf4f8941ec4`
in the original Editor. The same saved archive passed both road directions,
combat, the HUD capture and the 45 vespene reward in the game. The run covered
the existing gameplay path and yielded partial general game diagnostics.

A follow-up compact batch changed a HUD layout, wrote the same key in `enUS`
and `deDE`, and added the scene's first bookmark track under its existing
Director. The verified prepared archive contained exactly four changed files
and no cutscene backup entry. The original Editor acknowledged Close, but the
source file remained locked after the frame became empty. Same-file publication
stayed pending and the source retained its SHA-256. A separate original 98745
worker opened the prepared archive at SHA-256
`8e08452b27b220bda66856f21b70338b6b170a340c58a70e62c120d3fb3e6542`. The saved
layout, both locale tables and the bookmark matched the prepared package.

### Player configuration and lighting through same-file refresh

`SameFileArcadeSettingsLighting/CurrentSettingsLightingReceipt.json` records
one same-file publication containing player 2 as Computer and the new
`LiveRelayDusk` lighting preset. The original source resolved the stock
Bel'Shir lighting through the installed dependencies. Saved-revision Undo and
Redo returned the exact before and after archive hashes in the original Editor
frame. Objects, Triggers, Galaxy and both height fields remained byte-identical.

The before and after original-Editor captures used identical camera settings
(native jobs `5c9c7ae6-d4ed-437a-b4ae-0850c0d122f4` and
`b2b633fc-f80b-48e9-92a9-3800a8c712a4`). `LightingComparison.png` shows the
change in illumination at fixed geometry. The original game loaded the exact
saved SHA-256 `2bcf0ed10abd489f8d558e3af9bc68873ab11232d04cd6d9b3de705be025acc4`,
reported player 2 as Computer, and passed original compilation, the starting
roster, Marine route traversal in both directions and the requested view. The
combined test is job `e0d2564e-0768-4d9f-ae24-fa8be80c4de2` in
`SettingsLightingGameplayRun.jsonl`.

`DirectArcadeNativeMapOptionsVerified/CurrentMapOptionsReceipt.json` records
the direct `live.settings.options` read and update through the original 98745
Map Options page. The native dialog reread both changed controls. Before Save,
the archive kept its original hash. The resulting MapInfo contained the
requested `disableReplay` and `showCountdown` flags and retained its player
table. Saved-revision Undo and Redo restored the exact archives in the original
frame. The final SHA-256 is
`e7e3510f471bdbd02458a9c6c0ff91e78273c02b79e588488e0594a55d404376`.

`DirectArcadeNativeMapPlayerVerified/CurrentMapPlayerHistoryReceipt.json`
records native Player Properties, player 2 Computer to User, original Save and
exact archived Undo and Redo after a separate MCP connection. With the receipt
ID omitted, `live.refresh.history` discovered the correct available operation on
both archived states. The original Editor confirmed the West and East start
assignments after both reopens. Original serialization reordered player records
and dropped the fixture's supplemental registered-start list. It preserved
each player's assigned start ID, the placed start objects and the rest of the
MapInfo tail. Objects, Triggers, Galaxy and both height fields remained
byte-identical. Game job `c2b5423d-2b27-427a-81a6-4ca54170d262` compiled
and ran exact SHA-256 `e50c3668c0749f3f39cf78b65bf51bfb42fb23e125abcc8ceb210e50fea52c70`.
The second User slot was unoccupied in the solo game, where the previous
Computer revision reported an active computer for player 2.
`DirectArcadeNativeComputerSlot/CurrentMapPlayerReceipt.json` records the
reverse native update and exact archive Undo and Redo. On this normalized
baseline, the complete player start assignments survived without further
changes to the supplementary list. Original game job
`4fda6cd6-8c46-4dc6-929b-01872804cf63` reported player 2 as an active computer.

A later 98745 test rejected an unavailable race before editing and applied
`Computer`, `Blue`, `Protoss` and `(Random)` to player 2 in one native dialog
commit. A concrete player color uses a swatch in the list. The adapter verifies
it against the selected native color control. Native Save preserved the
other persisted player records, Objects, Triggers, Galaxy and the checked
terrain files. The original Editor reopened exact SHA-256
`7880df0af884ac585c77ec7c1368746efb3b62f23935e3b28acb3389a86571fa`
and read all four settings back. The four-field patch has separate outstanding
history and game checks.

A follow-up 98745 test changed the displayed name of player 2 in the open map.
The original dialog read the new name and the prior controller, color, race and
start location. Native Save wrote the new name to the English string table at
archive SHA-256 `24698a7afb9f2e667b039b896aed941677735e328511213b89bd526a18d8c0e8`.

`DirectArcadeNativeLobbyVariantProbe/CurrentGameVariantsReceipt.json` records
creation of the first stock Other - Custom variant via the original Game
Variants Add and OK controls. The captured Attributes entry has native ID 1,
Mode ID 1 and maximum team size 12. An exact repeat returned `unchanged`.
Saved-revision Undo and Redo restored the complete archives in the original
frame. Native game job `669d2d6f-6e8e-49bb-8e58-95ebca4255e4` compiled and ran
the exact edited archive, including the original road and combat checks.
Online lobby selection and additional variant fields remain open.

`DirectArcadeNativeHistoryAcrossModulesVerified/CurrentFocusHistoryReceipt.json`
captures original Triggers focus before each Terrain history action. MCP read
the original Terrain Edit context and completed Undo, Redo and Undo for the
native height stroke. Every world height matched the corresponding state, the
original frame stayed open, and the archive digest stayed fixed until a
separate Save.

### Ambient color in the open Editor

`DirectArcadeNativeLightingAmbientVerified/CurrentLightingReceipt.json`
records the original 98745 Lighting tool change of one map-local midnight
entry to RGB `[110, 145, 185]`. File > Save persisted the normalized six-decimal
channels `0.431373,0.568627,0.725490` in `LightData.xml`. The other resolved
lighting properties, MapInfo, Objects, Triggers, Galaxy and all checked terrain
components remained unchanged. Undo and Redo reloaded both complete archive
hashes in the original frame. The reloaded sliders showed `[110, 144, 184]`;
the confirmed saved color remained `[110, 145, 185]` and a repeated request was
an observed no-op. The edited SHA-256 is
`d2cf7f246f604acaaced54671b0dd4de74fbbc0ea43b6a32fbf8826ccfe5acec`.

Original screenshots of the direct color change use the same verified camera
and are retained in `DirectArcadeNativeLightingAmbientVerified/LightingComparison.png`.
Original game job `f7336a74-c115-4938-9e66-1de26596116d` compiled and loaded
that exact edited archive, checked the starting roster and traversed the road
in both directions. The original inspector and retained archives document the
lighting changes independently of the screenshots.

In a subsequent 98745 test with the original Lighting panel open, one patch
set the midnight ambient RGB to `[110, 145, 185]`, Specular to `1.25` and
Emissive to `1.5`. The original controls read back all three changes before
Save. The saved `ToDInfoArray` contained the new `AmbientColor`,
`HDRSpecMultiplier` and `HDREmisMultiplier` values. Objects, Triggers,
Galaxy and the checked terrain components matched the initial bytes. The
original editor reopened the exact saved revision and read back all three
changes. Applying those same values again returned `unchanged`. The saved
SHA-256 was `bbdfd5250fb8e696f579602449fc19a4c78d186ebfdb56e4caebe498f1f9c44d`.
The saved-revision Undo test reached a pending original reopen and did
not complete the archive-history cycle on this fixture.

The follow-up `live.lighting.presets` test listed the map-local `LiveRelayDusk`
preset and its midnight row from the original 98745 Lighting tree. The returned
ID and time read back the saved Specular and Emissive multipliers through
`live.lighting.ambient`, with the same archive digest.

## Regional water, pathing and visibility

A derivative of the relocated Mar Sara fixture added a shallow basin, a
four-sided pathing barrier and 16 ground-hidden cells. The saved visibility
comparison checked all 4,096 cells, including the immediately adjacent cells.
Only bit 0x04 changed inside the selected 4×4 rectangle. Placed objects, GUI,
Galaxy, cliff levels and the terrain descriptor retained their archive hashes.

The first game capture exposed visual interference where the water level
matched the flat bank. Lowering the local water material from 8 to 7.45 produced
a visible shoreline and dry ground around it. The game still rendered the
ground-hidden rectangle. The final archive revision is
`e39645554a1d778218e9dcc37f81dd80fb3da5975b03a58cfa7982061a1773c6`.

On game build 5.0.17.98745, native queries confirmed that the wall was impassable,
the courtyard floor and dry approach were passable, the closed courtyard was
disconnected, and the ramp was connected. An ordinary Marine crossed the ramp
in both directions on the final archive. The visual check is job
`57eb42ce-4426-431c-9e1a-abf339d262dc`. The pathing and movement check is job
`a96efc1d-5914-402a-9432-70ed64981291`. The archived cell comparison is
`OutpostTerrainParityShoreArchiveReceipt.json` in the fixture workspace.
This fixture used the prepared component pipeline. The regional direct tests
above cover local water, painted pathing and ground-visibility strokes on
the same map family.

A later native 98745 test sampled three world positions and added exactly
three 4×4 MarSara water tiles. The original adjacent tile remained intact.
One native Undo removed all three additions, and one Redo restored the
complete coverage. A separate Remove Water group removed those same three
tiles, and both history directions and Save passed again in the same frame.
The saved water bytes were repeatable for both native states in that session.
The first Save re-quantized existing terrain heights by at most 0.000155
decoded world units and rewrote unused bytes after the water template name.
Later saves kept the re-quantized height files and the protected components.
A stale third sample refused before any edit.

On 98745, four world samples in one Add Painted Pathing group changed eight
exact mask bytes across two rows. One native Undo and Save restored the
original mask, and one Redo and Save restored the changed mask. A separate
Remove Painted Pathing group returned those cells to their baseline and
passed both history directions and Save. The inspected water, terrain masks,
cliff, cell flag, object, trigger and Galaxy files stayed byte-identical.

## Map-profile qualification

The empty Mar Sara road archive contains zero placed objects and passed a
two-way Marine traversal on game build 5.0.17.98745. The current-map Ladder
and Arcade fixtures began with 142 and 69 placed objects respectively. A
regional road changed 3,596 and 2,499 texture pixels. Both repeated plans
reported zero changed vertices and texture pixels. The source and result archive
comparison retained Objects, MapInfo, DocumentInfo, Attributes, Triggers,
MapScript, height data, cliff levels, water and visibility byte for byte.

| Fixture | Game evidence in the fixture workspace |
| --- | --- |
| Empty Mar Sara | `5270796a-e5cf-45ec-a672-3b448c1922d0` |
| Manually edited Mar Sara mission | `19d0fe4b-1840-4cef-ace7-5a05d2a0cf5f` and `1aee61f9-73f0-4a78-8d1c-f034414bbe13` |
| Bel'Shir Ladder | `61585304-4e1a-4785-ad99-d3768b6a7d05` |
| Bel'Shir Arcade | `e01fe2c0-f010-41ed-be8f-dbc8a564e705` |

Both Bel'Shir runs passed original game startup, starting-unit readback and
Marine traversal along the generated road in both directions. The original
Ladder MeleeInit script and Arcade triggers remained in the saved archives.
`QualificationArchiveReceipt.json` retains source and result digests. Each
road was also published from its original seed in one clean 5.0.17.98745
Editor process and frame. The final Ladder and Arcade archive hashes matched
their corresponding original-game-tested revisions byte for byte. Ladder
briefly returned `pending_native` and completed through `live.refresh.recover`.
Arcade returned `refreshed` directly. `reconnect-regression/LadderNative` and
`reconnect-regression/ArcadeNative` hold the native profile and setup receipts.

The direct Height Raise then passed native Save, Undo and Redo on both
Bel'Shir maps in their original 98745 windows. The first Save normalized
object order, coordinates and omitted defaults. The recorded object IDs
survived. From the normalized baseline, the next cycle preserved Objects,
Triggers, Galaxy, textures, cliffs and cell flags byte-for-byte. The saved
edited revisions passed original-game roster, two-way road traversal and
camera capture. The reports are
`reconnect-regression/DirectReleaseLadderVerified/DirectLadderGameplayRun.jsonl`
and `reconnect-regression/DirectReleaseArcadeVerified/DirectArcadeGameplayRun.jsonl`.

The bounded mixed runs applied seed `417` and created or moved a named Normal
Point before one native Save in the original window. All three verified exact complete archive
Undo and Redo, retained the native point ID, and returned `already_current` for
the saved seed. The alternate seed required the original baseline. The largest
saved visual height difference in each protected rectangle was 0.000104 world
units or less. Placed unit IDs, owners and positions survived.

| Profile | Native mixed receipt | Exact published archive and game job |
| --- | --- | --- |
| Bel'Shir Ladder | `DirectMixedLadderVerified/CurrentMixedGenerationReceipt.json` | `ce7ca0cbc78180b9d5419b394aa61718add53b405cc1887a2817e440d74e7219`, job `9051cda5-f316-47b5-b33c-f7d5c3d13be2`. The starting roster and traversal in both directions passed. |
| Mar Sara mission | `DirectMixedMissionVerified/CurrentMixedGenerationReceipt.json` | `812c7977567c77e785e21389ce9023fc4d501f0a29fff5a76f29a501cb0048c6`, job `c47cb62d-2db7-489f-a0fd-f36ab1c43f87`. Both routes passed in both directions. Capture, counterattack spawn, arrival and victory passed. |
| Bel'Shir Arcade | `DirectMixedArcadeVerified/CurrentMixedGenerationReceipt.json` | `10159db6dcac0fb698e517dc569110720c6e7188bdfb6e5bac7253285d217ce0`, job `2423b175-04a2-4844-9b1f-87650a6cdc69`. Compilation, combat and both routes passed. The same referenced point moved outside the reward region, so the game reported 0 vespene. |

The mission's first native Save serialized the Command Center rotation, terrain
format and 22 synchronized texture slots along the earlier road. Visual texture
masks, cliff levels, cell flags, water, Triggers and Galaxy remained byte-identical.
The ramp retained its numeric geometry and passed traversal. Exact package history
keeps the original and the serialized revision intact. Arcade native Undo and Redo
also restored `(31.5,23.5)` and `(41.5,35.5)` for the existing point ID
`1447062622` before Save. The other point, region and compiled code stayed intact.

The 98745 portable adapter now routes a guarded Save through the original
File menu. The runtime build and document/refresh regression suite pass.
An owned Mar Sara copy became dirty after an original Map Properties edit.
`live.document.save` persisted the new description to the same archive with
zero copies and no reopen. The original process and frame remained, the
document became clean, and the saved archive contained the exact localized
`DocInfo/DescLong` value. `reconnect-regression/DirtySave/NativeDirtySaveReceipt.json`
retains the native and archive receipts.

A Windows subprocess regression killed an MCP lease owner, raced two new
acquisitions and verified that only one could proceed. The refresh adapter
regression found the pending ID with the original Terrain frame empty and
restored the original revision without repeating Close. On Editor
5.0.17.98745, an owned Mar Sara copy was also published with 25 regional height
vertices changed. The MCP process was killed after publication and before its
reply. A new process discovered the pending candidate, recovered the exact
published SHA-256 `3774e139aefa855bd0be540f8fe7384bdaa2be21beac6abc93388d015258bcc3`
in the original Editor process and frame, and verified a clean document and
cleared recovery journal. `ForcedReconnectReceipt.json` records the native
round trip in the fixture's `reconnect-regression/NativeFixture` directory.

| Roadmap stage | Required evidence |
| --- | --- |
| 1. Capability inventory | The operation table maps tool families to scoped native fixtures and lists the missing per-operation evidence. |
| 2. Plan on the current map | The Mar Sara plan resolved the current terrain palette, playable bounds, dependencies and protected Command Center. Independent prepared and Live runs on the same Bel'Shir source and seed produced identical Ladder and Arcade archive hashes. |
| 3. Apply and test through refresh | The Mar Sara outpost and mission reopened on the same archive path. Native captures, original Command Center bytes, and gameplay on the published revision are recorded above. |
| 4. Direct document application | Public 98745 regional Raise passed native readback, Save, Undo, stale and protected-area refusal, and recovery after MCP reply loss while the map stayed open. Texture and cliff brushes also saved and used native history in place. The persisted height, texture and ramp revisions passed original-game navigation and the mission outcome. |
| 5. Regional terrain parity | Direct regional height, textures, cliffs, ramps, vision masks, water, painted pathing and visual ground flags passed native Save and history on Mar Sara. The game captured water, rejected a blocked pathing point and accepted neighboring ground and traversal of the new ramp in both directions. |
| 6. Repeat generation | Same-file relocation kept the guard ID and neighboring rows. The prepared `417 -> 417 -> 902 -> 417` sequence reproduced the original generated archive bytes. The direct native Arcade sequence produced an observed no-op, alternate relief and exact recovery of both height components after returning to `417`. Both sequences retained protected manual terrain. |
| 7. Playable mission | Both same-file publications passed the full gameplay scenario, including automated victory recognition. |
| 8. Release qualification | Same-file publication and original gameplay passed on mission, Ladder and Arcade profiles. The mission passed a forced reconnect in both application routes. All three profiles also passed bounded direct seeded relief and marker authoring before one native Save, exact archive history, and original gameplay. Arcade qualified native GUI timing, player control, placement, Data, UI, Text, imports and ambient lighting at the levels recorded above. The broader direct component matrix remains open. |

The two terrain profile tests use
[`cliff-saddle-reference.json`](../tests/fixtures/terrain-native/cliff-saddle-reference.json),
measured from the installed original `thanson01.SC2Map`. The six Data class
controls use
[`native-class-load-controls-98745.json`](../tests/fixtures/data/native-class-load-controls-98745.json).
Each catalog came from an independently checked archive and was loaded by the
original 98745 Data editor. Ordinary `CWeapon` produced the expected abstract
scope diagnostic. The named weapon default, concrete weapon, and all three
Effect controls passed. Catalog and native report hashes identify each control.

The optional ModKit terrain suite uses
[`native-cardinal-reference-98745.json`](../tests/fixtures/terrain-native/native-cardinal-reference-98745.json)
for the v115/SMAP102 branch. Its five exact component payloads came from the
native-saved direct mission archive `812c7977…`. The original game traversed
its ramp in both directions. The 35 registered vertices and 16 side-cap
cutouts cover transfer of the saved offsets and independent cell flags. The
suite still uses the separate native city donor for v114 compatibility.
The optional MCP restart scenario passed on a private test archive assembled
from all 54 verified Smash and Grab components in the installed game CASC.

The December 1 configured Windows regression run passed 2,384 of 2,385 tests
with zero failures. The shell-fixture archive test was skipped by its Windows
guard. The run used an isolated copy of the current sources with historical
test fixtures, the pinned ModKit and Galaxy Toolkit, and the optional campaign
restart input. The original Editor and game receipts above are separate checks.

## Remaining work for complete direct generation

| Priority | Missing direct operations | Completion test |
| --- | --- | --- |
| 1. Regions and placement | Extend camera depth-of-field region operations. Qualify 98745 native doodad duplication and Redo across profiles. | Read original properties, preserve neighboring object IDs, verify saved component diffs and capture the resulting original Editor view. |
| 2. Data | Extend verified first-entry creation beyond standard `CUnit` and `CEffectDamage`. Qualify additional XML anchors and Data types. Extend grouped edits to more XML dataspace combinations and dependency references created in the same group. Verify linked deletion and load dependency definitions for recipes that need inheritance and effective fields. | Read native effective values and inherited sources, verify exact changed catalogs and linked references after Save, then check the corresponding ability, behavior or visible Actor in the game. |
| 3. GUI triggers | Extend verified native Comparison creation and integer editing to more condition forms, source bindings and declaration operations on 98745. Extend signature and ownership edits with verified caller migration. | Compare the original exported graph, prove that unrelated nodes and IDs survive, compile the exact saved revision, and exercise positive and negative gameplay outcomes. |
| 4. Settings and presentation | Extend player attributes, lobby variants, lighting states and locales. Add replacement and removal of existing assets through the original Import module. | Verify native readback and saved byte changes, then check player slots and variants where applicable and compare named UI and asset captures. |
| 5. Terrain profiles | Expand direct coverage to more cliff sets and map shapes, larger water contours, wider pathing barriers, and seeded mixed height and material generation. | Keep manual areas protected, reproduce the same results from the same seed, verify native geometry and texture channels after Save, and check bidirectional traversal and blocked neighbors in the game. |
| 6. Cutscenes | Add direct scene model editing and qualify the timeline and rendering. The prepared scene opens in the original editor. One-second seek and a nonempty first frame still need a working native case. | Select the same named camera at two qualified times, capture nonempty frames with the intended scene change, and verify a game trigger plays the saved cutscene. |
| 7. Mixed changes and recovery | Extend one-Save direct runs beyond the verified relief and marker pairs. Cover native writes, Save and archive reopen after an interrupted MCP call. | Run mission, Ladder and Arcade profiles with component groups above. Verify original map identity, both history directions, exact archived revisions and gameplay. Run the release regression gate on the resulting sources. |

Every direct write needs current-document and stale-state guards, original
readback, and a checked Save. Check native Edit history where the original
module supplies it. Saved-revision Undo and Redo must restore the exact before
and after archives. Record persistence, compilation and gameplay separately.

For the Region, Unit, Comparison and history changes, the release fixture
overlay passed 2,383 tests in the bulk run and three in the isolated stdio run.
One test was skipped. The logs are `FullSuiteAfterNativeLiteral98745.log` and
`LiveStdioFinal98745.log` in `ReleaseFixtureOverlay`.

After the composite Region changes, `FullSuiteComposite98745.log` and
`CompositeStdio98745.log` recorded 2,387 passes and one skip.
