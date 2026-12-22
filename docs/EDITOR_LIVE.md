# Current-document editing module

[Performance evidence and reproduction for milestone 1.21](EDITOR_LIVE_PERFORMANCE.md)

## Unified routing through modkit.batch

Send one step or an ordered list. Omit target for the original exact command name.
With a target, supply the unprefixed operation and the selected provider's arguments.
This is one dispatch interface. A disk object ID, live snapshot key and runtime
handle remain different types.

| Target | Intent | Resolved command |
| --- | --- | --- |
| offline | placement.inspect | placement.scan |
| live | placement.inspect | live.placement.inspect |
| offline | placement.move | placement.move (plan) |
| live | placement.move | live.placement.move (immediate guarded edit) |
| game | status | game.status |
| auto | terrain.inspect | live.terrain.inspect when windowId is present |

Auto accepts only placement.inspect, terrain.inspect and trigger.inspect with an
explicit window. All writes require explicit routing or the original exact tool
name. A missing provider aborts preflight before dispatch. Runtime checks still
apply at execution. No fallback on a failed or uncertain write.

```json
{
  "preflight": true,
  "steps": [
    {"id":"inspect","target":"live","tool":"placement.inspect","args":{"archive":"Test.SC2Map","windowId":"123","limit":10}},
    {"id":"move","target":"live","tool":"placement.move","args":{"snapshotId":{"$from":"inspect.snapshotId"},"objectKey":"4","x":20,"y":22}}
  ]
}
```

Replace the example identities only after checking the actual document and row.
Preflight validates static schemas only. Prefer sequence.plan and sequence.apply
for mixed edits. A batch does not imply atomic undo.

## Mixed sequences on an open document

The `editor-live` profile serves its tool list and static capability description
from the build. Run `npm run build` after changing the command contracts. The
first operational request loads the providers. One workspace owns one serialized
memory transport. Providers still guard the exact process, frame and document.
Discovery does not establish that an editor is available.

1. Run `live.session.status` with no arguments to check the bridge, the local
   adapter hashes and visible windows. Run it with
   `target: {archive, windowId}` to inspect a particular open document.
   When the adapters are missing, build the local bridge with `npm run live:build`
   and the matching memory adapter with `npm run live:memory:build`.
2. Collect current frame IDs, the target path in the GUI tree and current
   placement object keys. Use the main frame for the outer target. Data and
   Trigger steps take their respective frame IDs. Keep all frames in one process.
3. Call `live.sequence.plan` with the following shape. Replace every example
   identity and the sample operations with current map values.

```json
{
  "archive": "Example.SC2Map",
  "windowId": "10",
  "operations": [
    {
      "kind": "data",
      "windowId": "11",
      "edits": [
        {"domain": "Unit", "object": "Hero", "script": "data set id=Hero path=LifeMax value=200"}
      ]
    },
    {"kind": "trigger", "windowId": "12", "path": "MAIN/Start", "script": "gather_workers"},
    {"kind": "move", "objectKey": "42", "x": 10, "y": 17.5}
  ],
  "save": false
}
```

A plan lasts 90 seconds. Limits are 16 pending plans per session, 1 MiB per
request and 50 ordered steps. Use one multiline Trigger script and one or more
Data groups in the same Data frame. Group edits by physical XML component.
Use live.data.author_group separately for native Unit ability attachments.
Overlapping groups fail preflight. Each group has separate history and rechecks
the component names and fingerprints before writing. Placement uses existing
objects on the active layer. All targets must already exist during planning.
The planner does not resolve a new object created by an earlier step.

4. Submit `{ "planId": "..." }` once to `live.sequence.apply`. The process
   lease covers the series. A provider can borrow it serially. Data fingerprints,
   the GUI owner graph and the scene identity guard writes. The next move can
   reuse a verified snapshot only while row identity is stable. Existing provider
   readbacks remain in place. A final document check precedes the optional
   single native Save. Save also affects pre-existing unsaved changes.
5. Inspect `live.sequence.status` with the same ID. Unknown, incomplete or
   interrupted outcomes require manual inspection. Earlier confirmed steps may
   remain in the document. No cross-module Undo is promised.
   `live.sequence.recover` takes the ID, archive and main window ID. It compares
   current document identity and archive state with the local receipt, without
   replaying writes. Use the reported provider IDs to inspect provider history.
   Submitted plans cannot be reused. Receipts under the OS temporary directory
   in `SC2EditorToolkit-live-memory/series` can be removed by OS cleanup.
6. `live.performance` summarizes the last 256 measured phases for this session.
   It reports p50 and p95 in milliseconds, bridge calls, bridge time and errors.
   Measure discovery separately from the first operation and repeated edits.

For model tests run `scripts/test-live-offline.ps1 -RecoveredRoot <checkout>`.
Add `-Extended` for the newer pinned model set. The suite copies only the
allowlisted inputs into a fresh build directory. It distinguishes runnable tests
from compile-only objects. Passing the 97563 model tests does not establish
98745 UI behavior.

`editorLive` is the separate module for applying MCP authoring to an already-open
SC2 Editor document. Select `SC2_MCP_PROFILE=editor-live`. It exposes the existing
`live.*` current-document tool names without the saved-checkpoint tools. The
legacy `live` profile retains explicitly requested checkpoint collaboration.

## Editor-live startup

The build captures this profile's exact SDK listing in `app/editor-live-index.json`.
Live providers start with the shared workspace. The first UI, project, compiler
or offline authoring request that needs the full project borrows the same
document session and transaction queue. Missing indexes fall back to normal
registration. Set `SC2_MCP_EAGER=1` for a baseline comparison.

Run `node scripts/benchmark-profiles.mjs editor-live` with
`SC2_BENCH_REPEATS=30` to measure startup, the first `live.capabilities`
reply and subsequent replies without connecting to any window.

## Offline performance checks

A fresh MCP process loads server changes. Rebuild the desktop bridge and the
native adapter together using `npm run live:build` and `npm run live:memory:build`
when no editor session owns them. Rebuild the archive reader with
`npm run archive:build`. Existing adapters retain the single-point, transfer-file
and single-entry paths.

For a portable build with both Live adapters, set SC2_MCP_PORTABLE_LIVE_ROOT
to the directory containing both activation manifests (normally
native/bin/windows-x64) before running npm run windows:portable. The packager
requires both verified builds, compares their inputs with this checkout and
copies only the active versions. Check bundledEditorLive in BUILD-INFO.json.
Packaging never attaches to a running Editor.

- One trigger-tree read uses a fresh identifier. The adapter retains at most
  one forward-only continuation per UI thread, bounded by 8,192 rows and six
  million UTF-16 code units (6 × 1,024 × 1,024). Reuse expires after ten
  seconds. The final cached page verifies the whole graph and all selection
  flags again. Selection-only changes invalidate this read while preserving
  the public graph fingerprint for other operations.
- Small XML snapshots can travel inline up to 24,000 UTF-8 bytes if the
  quoted response fits. Larger documents use the guarded transfer file.
  A four-entry cache with an estimated 4 MiB budget reuses one parse for
  declaration and field lookups by exact source. Every read still observes
  the native buffer. Saved cross-catalog discovery groups archive reads
  and caches at most 8,192 foreign identities from one revision. Overflow
  triggers fresh reads. Ambiguous owners remain unresolved and a candidate
  must pass the live anchor checks. Saves verify the
  archive digest, catalog contents and active document before acknowledgment.
- Seeded relief reads negotiate grouped samples with the first point. Only
  the remaining quarter-grid points are grouped. An incomplete or reordered
  reply aborts planning. Terrain edits keep their prior history boundaries.
- Text checks read up to 32 neutral archive entries or 6 MiB per group.
  The per-entry cap stays at 1 MiB. Readback checks order, sizes and locale.
- Per-call `live` counters in `.sc2mcp-telemetry/tools.jsonl` include bridge
  durations by operation, errors, pages, bytes, cache hits, owner lookups,
  files read during discovery and parse time.
  The counters exclude arguments, XML bodies and window titles.

Run `scripts/test-live-offline.ps1` in PowerShell with Visual Studio C++ tools.
Optionally pass `-RecoveredRoot <directory>` containing `97563/Modules`. Only
the reviewed test inputs listed in `scripts/live-offline/models.json` are
compiled into standalone probes. They stay outside production artifacts.
These results describe models of build 97563. Current Editor behavior and
latency require a separate run in the target build.

After the TypeScript and archive builds, run
`node --import ./scripts/test-storage.mjs scripts/live-offline/benchmark.mjs`.
The additional `scripts/live-offline/benchmark-data.mjs` benchmark runs
registered Data read and release callbacks with a simulated window. It tests
a large file-backed catalog and a record stored in a different dataspace.
The first benchmark compares parsing with declaration reuse and single with grouped reads
on a temporary synthetic map. It requires neither Editor nor game.

The [direct mode table](#direct-mode-scope) lists supported operations and
remaining boundaries. The [live generation acceptance report](LIVE_GENERATION_ACCEPTANCE.md)
records the maps, editor builds and checks behind that coverage.

## First edit in the open editor

1. Connect the MCP client using `SC2_MCP_PROFILE=editor-live` and open the map
   in StarCraft II Editor. Use `live.windows` to get its `windowId` and
   `live.capabilities` to see the actions available on your setup.
2. Pass the archive path and window ID to `live.document.status`. Check the
   identified file, dirty state and any pending dialogs or input.
3. Use the inspection command for the module you are editing. Keep its latest
   fingerprint or snapshot ID for the edit. For example, read `live.trigger.details`
   before selecting an action by index.
4. Read back the changed item. Inspect the reported recovery state if the edit
   returned `unknown`, `stopped` or `partial`. Repeating a submitted operation
   can create a second object or overwrite a later edit.
5. To persist changes, read `live.document.status` again and pass its `sha256`
   to `live.document.save` as `expectedSha256`. Save includes manual edits.
   Use [the history mode for your operation](#undo-and-redo-in-the-open-document)
   when you need to reverse it.

## Live response times

The December 10, 2026 run compared the builds before and after the latency
changes on the same convoy map in SC2 Editor 5.0.17.98745, with the modules
already open. Times include the MCP call and the original editor response.
Each value is the median of five calls after a warm-up.

| Operation | Before | After |
| --- | ---: | ---: |
| Reuse an existing worker order | 4.72 s | 1.38 s |
| Read regions | 1.97 s | 1.11 s |
| Read trigger actions | 734 ms | 574 ms |
| Read action parameters | 1.46 s | 1.26 s |
| Inspect mission startup | 5.29 s | 4.96 s |

The trigger path requests the needed tree directly. Reusing an existing worker
order verifies the GUI row and its parameters before planning any mutation.
Component commands read full document state under the process lease. Native
editor state also affects timing. The same run measured 2.61 s for Text read
through native locale export and 1.71 s for Terrain inspection.

[Performance changes](https://github.com/VoVanRusLvSC2/SC2EditorMCP/commit/44b2cb1b86886717b17f624561a655008805ab21)

## Place a small group in the open document

`live.placement.create_group` places up to eight objects through the original
palette and properties controls without reopening the map. The compact authoring
form avoids an object array, for example:

`live placement.group archive=Current.SC2Map windowId=123 type=Barrels points="26.5,26.5;28.5,26.5"`

Use `mode=stage`. Units require `layer=Units owner=1`; Doodads are the default.
Names must be exact palette display types. Each object is verified separately,
and a failed or unknown placement stops the group without repeating it. Earlier
objects remain in the open document; this is not an atomic transaction. Save
the current file separately when requested. See [regional Terrain
brushes](#sample-original-terrain-in-the-open-document) and [direct GUI
scope](#direct-mode-scope) for other current-document operations.

For a longer series, use `live.placement.job_start` or compact
`live placement.start ... points="x,y;x,y" saveOnComplete=true` and poll
`live.placement.job_status`. The job accepts up to 50 placements but the
existing scene (8192) and matching-type (64, including newly created objects) limits still apply. The 64-object bound retains full property comparisons but may be slow; it has not yet been accepted with a native large-type placement run. The optional
same-file native Save runs once only after every placement succeeds and includes
other unsaved edits. Cancellation waits for the current placement; it cannot
interrupt a Save already submitted. Job IDs and progress belong to the current
MCP process and disappear on restart; inspect the open map after a disconnect,
never replay an uncertain series. The series preflights total and matching-type capacity and explicitly requested names against the first complete scene snapshot; duplicate names or invalid name characters stop before placement. It caches each exact palette lookup for the series, while the native create path still checks the palette hash and exact row before each placement; other errors can still leave an incomplete series. The series is not atomic.

`live.placement.inspect` pages the current scene with `offset`/`limit` and
`nextOffset`; carry `sceneHash` as `expectedSceneHash` on subsequent pages.
Use the corresponding fresh snapshot and object key with
`live.placement.inspect_object` to read one object's native coordinates and
name, even when the scene has more than 32 objects. Large-scene inventory and
one object's verified move were checked on a 406-object fixture; a palette
creation was verified on a separate 312-object fixture.
On 98745, the same native scene, palette and property workflow moved a Marine
in the open Arcade document. Save, `Undo Modify Objects` and `Redo Modify
Objects` restored the corresponding `Objects` file exactly in each direction.
Palette creation uses explicit map coordinates on 98745. Native creation and
the following properties commit create separate Edit history entries. A Marine
restored exactly after both entries were replayed. A Broken Rocks Doodad
restored its position and variation but also acquired `HeightAbsolute=1` on
native Redo. A later exact archive Undo and Redo restored a newly placed
Broken Rocks Doodad byte-for-byte, including its original height flags.
Native placement at the viewport centre and exact movement of every object
type remain unconfirmed; a failed or unknown result must not be replayed.

`live.placement.create_point` places one named Normal Point through the
original 98745 Points layer. Supply the current archive hash, a unique name
and half-unit X/Y coordinates. An existing exact match returns `unchanged`.
The original Point Properties dialog verifies the name and position. Save
separately to retain an exact archive revision for Undo and Redo.
`live.placement.move` can also reposition a uniquely named Normal Point from a
fresh Points-layer snapshot. The point keeps its name and saved ID. Original
`Undo Modify Points` and `Redo Modify Points` restored both positions while the
dependent Arcade trigger kept the same saved reference and compiled code.

`live.placement.region_rectangle` reads one uniquely named region containing
a single positive rectangle through the original 98745 Region Properties.
Supply `patch.bounds` and the clean current archive SHA-256 to move or resize
it on half-unit coordinates within the map. The original region and reference
IDs survive. An exact match returns `unchanged`. Native Undo and Redo restore
the open geometry, and native Save retains the two complete archive revisions.

`live.placement.region_circle` uses the same original dialog for one named
region with a single positive circle. Supply `patch.geometry` with `x`, `y`
and `radius` on half-unit coordinates. The tool converts radius to the native
diameter, checks the entire circle against map bounds, and reads all three
values before original OK. Native Save and both kinds of history follow the
same workflow as the rectangle tool.

`live.placement.region_diamond` reads or changes a single positive diamond's
center, width and height in the original dialog. To add a new region, call
`live.placement.regions` and supply its `sourceSha256` as `expectedSha256`
and `fingerprint` as `expectedFingerprint` to `live.placement.region_create`.
Choose a single positive circle, rectangle or diamond. The original Editor
assigns the name and ID. Check the returned final geometry and keep the name.
The original Add and geometry edit can appear as two Edit history entries.
One native Save groups the complete change in a single archived revision.
Use a new list fingerprint for each deliberate addition. An uncertain addition
requires inspection of the current list and original history before any new
request.

`live.placement.region_shapes` reads a named region's current composite
geometry in original 98745 Region Properties. Its `after` array follows the
native dialog order. Supply the returned `fingerprint` as
`patch.expectedFingerprint` and the archive hash as `expectedSha256`.
`patch.action=add` adds a circle, rectangle or diamond and `patch.negative=true`
turns it into a cutout. `patch.action=update` selects a one-based `patch.index`.
Omit geometry to change polarity alone. Provide `patch.shape` to change geometry
of the same type. The original Editor can reorder the affected row. Use the
returned `shapeIndex` and the latest fingerprint for a subsequent step.
Use `patch.action=remove` with that fingerprint and a one-based `patch.index`
to delete a single shape or cutout. At least one shape must remain. The receipt
includes `removedIndex` and the surviving shapes in native order.
The original OK commits the verified shape as one Modify Regions history step.
`live.history`, `live.undo` and `live.redo` restore that step while the map stays
open. Native Save separately retains the complete saved revisions.

`live.placement.region_rename` changes the name on the General tab of original
Region Properties. Read `live.placement.regions` first. Supply the exact current
`name`, the desired `newName`, the archive's `expectedSha256` and the list's
`expectedFingerprint`. An existing target name or a stale list refuses the
change. The original Editor records the rename as one Modify Regions edit.

`live.placement.cameras` inspects the original 98745 camera list. Capture the
current view with `patch.captureView=true`, the observed `expectedFingerprint`
and the current archive SHA-256. The Editor chooses the name. A changed list
refuses stale capture. Use `live.placement.camera` with the exact returned name
to inspect or patch target X/Y, distance, pitch or yaw. The tool leaves the
viewport in place. Set `includeOptics=true` to also inspect `fieldOfView`,
`roll`, `farClip`, `nearClip`, `shadowClip`, `heightOffset`,
`depthOfFieldAmount`, `focalDepth`, `falloffStart`, `falloffEnd`,
`falloffStartNear`, `falloffEndNear`, `bokehFStop`, `bokehCoCDiameter` and
`depthOfFieldType`. These fields can also be supplied directly in a patch.
`depthOfFieldType` uses the original DoF - Type field with the verified
numeric values 0 and 1. An inverted clip range
refuses before applying. Original Undo and Redo step through capture and edits
separately. Save for exact archive history. The native dialog can round
angles, as when a stored yaw of 179.9863 displays as 179.99.

## Sample original terrain in the open document

`live.terrain.point` samples the active Terrain viewport in the verified Editor
5.0.17.98745 build. `live.terrain.inspect` supplies the viewport dimensions.
Pass a client pixel measured from the upper-left corner of that viewport. The
result carries an original native ground point or `hit=false`, along with the
exact window, archive revision and camera-dependent pixel. It leaves the map
and camera open. Re-sample after moving the camera or resizing the viewport.

`live.terrain.raise_at` applies one original Height > Raise stroke in the clean
current document. Pass the pixel, `expectedWorld` and `expectedSha256` from
`live.terrain.point`. Supply the editable rectangle as `editableArea` using
`minX`, `minY`, `maxX` and `maxY` in world coordinates. The center must leave
five units on each side inside that rectangle and outside any `protectedAreas`.
The provider selects the original Height and Raise controls and checks Size
4.50 and Falloff 19. It uses the current original brush amplitude.

A successful call reports the original before and after ground heights and
the available **Undo Terrain Brush** action. It leaves the map dirty in the
same frame. Request `live.document.save` separately. After an uncertain reply,
read the ground point, check the document status and inspect native Edit history
before applying any further stroke. A changed archive, an unsettled point, or
an existing dirty document requires a fresh clean baseline.

`live.terrain.world_point` samples the original terrain height at map
coordinates. Use the resulting point with `coordinateSpace="world"` on
regional strokes. The test raised an off-screen point while preserving the
viewport's center readback. `live.terrain.raise_batch` accepts two to sixteen
native world samples and adds one Undo action for the group. In the Arcade
fixture, the group changed 60 height vertices and native Undo and Redo
restored the exact saved terrain in both directions.

`live.terrain.seed_plan` resolves deterministic native world samples inside an
editable rectangle and outside the supplied `protectedAreas`. `sampleCount`
selects four to sixteen samples. Omitting it retains the four-sample plan and
the corresponding saved receipt format.
Choose `landform=ridge` (the default) or `landform=basin`. Apply the returned
`stroke` through `strokeTool`, or let `live.terrain.seed_generate` apply the
group and optionally save it. `live.terrain.lower` also accepts one to sixteen
explicit world samples. It reads back the resulting height at each location.
Carry the saved `revisionId`, `intentSha256` and observed world points
as `generation` when repeating the plan. The same seed and landform return
`already_current` on the verified revision. A different seed or landform returns
`replace_baseline_required`. Restore that generation's baseline using the
verified history entry before applying the replacement. On the Arcade
fixture, `417 -> 417 -> 902 -> 417` reproduced the first seed's two height
files exactly and preserved the protected sample and non-height components.
On a 98745 fixture with 16 samples, a repeated seed 417 ridge reproduced both
saved height files after native Ctrl+Z and Ctrl+Y. Seed 902 generated a distinct
basin. The protected point, Triggers, terrain visibility flags and texture
masks were unchanged. The first native Save recalculated the height encoding.
Undo restored the original world heights within 0.000192 units, and subsequent
cycles reproduced the editor's saved height files byte-for-byte. The native
Height brush can also update doodad elevations as the ground moves.

`live.terrain.paint_at` uses the same point, archive and editable-area guards
with the original Texture > Add Texture brush. Provide `texture.set` as the
original combo-box label, `texture.slot` as its zero-based terrain slot, and
`texture.name` as the original material display name. With the Texture brush
active, `live.terrain.inspect` returns the available set labels from control
494 and its current selection. The tested Mar Sara example uses
`{"set":"1 - MarSara","slot":6,"name":"Mar Sara Concrete"}`.
The provider checks the selected material and the original Size 4.50,
Increment 250 and Falloff 19 preset before applying the stroke.

`live.terrain.paint_batch` accepts the same texture and two to sixteen distinct
`points` from `live.terrain.world_point`, each within the editable bounds and
clear of protected areas. All sample heights are checked before the first
stroke. A single native Undo covers the group. Save to persist the texture mask.

On 98745 the stroke changed 1,122 texels within 2.91 world units. Original
Undo, Redo and same-document Save restored the matching texture weights and
synchronized texture rows byte-for-byte. The in-memory ground pick stayed
identical. The native Save introduced a height-encoding difference below
0.000159 world units on the tested map.
A 16-sample Agria Crops group passed Ctrl+Z, Ctrl+Y and native Save with exact
texture mask and synchronized texture file comparisons before and after the
group. The water and terrain-cell flag files were unchanged.

`live.terrain.cliff_at` checks the same archive, point and bounds and the
displayed Cliff Type. On 98745, `action=raise` and `action=lower` applied the
original Cliff brush at Size 4.50, using the native level at the selected world
point. Responses include `levelBefore` and `levelAfter` for changed level
strokes. The saved 64×64 cliff grid changed in 16 cells for the verified
raise. Native Undo restored the entire grid byte-for-byte, and Redo
reproduced the changed grid. Lower passed the same Save and history checks.

For `action=add_ramp`, choose a point on the sloped face of the straight
cliff edge. On the tested Mar Sara face, the original editor accepted a pick
at `(34.48, 40.28)` and returned `unchanged` for the adjacent flat
ground. `action=remove_ramp` accepted a point on the old ramp. Both changes
were saved and cycled through the original Undo and Redo. A Marine crossed
the replacement ramp in both directions in the original game.

`live.terrain.vision_at` uses the original local Vision brush. On 98745,
`block` changed 20 cells and `clear` restored those cells on the same
open map. Both use the native Edit menu's generic Undo and Redo actions.
The MCP adapter captures the native mask for Redo and sends the original
change notifications after history has advanced, so File > Save persists
either version. The saved mask matched the corresponding revision byte-for-byte.
`live.terrain.vision_batch` applies the same brush at two to sixteen distinct
world samples in one original Undo group. Use `live.terrain.world_point` to
sample each location. Every point must have five units of clearance inside the
editable area and outside protected areas.
In the 98745 native fixture, each four-point Block Vision, Shrub Vision and
Unrevealable group changed 90 cells. Clear restored the original masks. Ctrl+Z
and Ctrl+Y moved the Block Vision and Unrevealable groups, and the MCP Undo and
Redo tools moved the Shrub Vision group. Native Save retained the corresponding
mask after each history step.
Clear Vision removed three overlapping masks at one, four and 16 samples.
Each edit used one native history step. Ctrl+Z restored all three masks and
Ctrl+Y reapplied the clear. The 16-sample group also passed MCP Undo and Redo
in native mode. Native Save matched all three mask payloads after each step.
An overlapping two-sample clear preserved distant Block Vision cells when
the other two masks were empty. A repeated clear kept the same history step.

`live.terrain.water_at` uses the original Water brush with seven world units
of clearance for the brush and water grid alignment. Add requires the current
material name and displayed height, such as `MarSara` and `9.00`. Remove uses
the selected point. The verified 98745 stroke added a 4×4 water plane.
Native Save, Undo and Redo preserved the exact water bytes in either state.
`live.terrain.water_batch` takes two to sixteen distinct world samples from
`live.terrain.world_point` and applies one Add Water or Remove Water group.
All samples require seven units of clearance. The original Editor can merge
adjacent tiles into larger saved rectangles. Check coverage in `t3Water`
after Save. The 98745 test added and removed three 4×4 tiles and used one
native Undo or Redo for each complete group.
Another native group added Agria water to 16 separated sites. The saved
`t3Water` rectangles covered all sample centers, and Ctrl+Z, Ctrl+Y and Save
restored the corresponding archive component byte-for-byte.
The 16-sample Remove operation also passed Undo, Redo and Save with exact
water rectangle comparisons. A fresh native save changed padding in the
original template name field while retaining that name and its geometry.

`live.terrain.select_layer` switches between the original Terrain and Pathing
toolbars in the same frame. `live.terrain.point` works with either toolbar.
`live.terrain.pathing_at` uses Add or Remove Painted Pathing at stock Size
1.00. On the tested No Pathing stroke, the archive had two changed mask bytes
inside 0.55 world units. Undo and Redo restored the complete mask. In the
original game, a native point query rejected the painted point, accepted the
neighbor and confirmed the ramp connection. A Marine crossed that ramp in
both directions.

`live.terrain.pathing_batch` applies Add or Remove Painted Pathing to two to
sixteen distinct samples from `live.terrain.world_point` in one native history
group. The original Pathing toolbar must be active. A 98745 test applied and
removed No Pathing at four positions. Native Undo, Redo and Save restored
the corresponding mask bytes for each complete group.
On the same build, the original Ctrl+Z and Ctrl+Y commands moved a four-point
No Pathing group and File > Save persisted each result. The adapter sends the
original change notifications only after the same identified attribute group
has moved in the editor's history.

`live.terrain.visibility_at` uses the original Hide Terrain Cells or Show
Terrain Cells brush in the Terrain toolbar. The tested 98745 stroke changed
only bit 0x04 in 20 cells. Native Undo, Redo and Save restored each mask
byte-for-byte. The ground projection remained available at the hidden point.
`live.terrain.visibility_batch` groups two to sixteen world samples with the same
ownership and ground checks. `after` can be `null` at a sample where the original
ground query is unavailable. Use native Save to verify the resulting cell flags.
The 98745 four-point Hide group changed only bit 0x04 in 90 cells. Ctrl+Z,
Ctrl+Y and Show restored the expected saved flags in the same open map.
At 16 samples, Block Vision and Hide each changed 400 cells on the native
fixture. Painted No Pathing changed 16 cells at the sampled positions.
Both shortcuts and Save preserved the matching masks. A protected last point
blocked the complete group before any mutation.

## Undo and redo in the open document

`live.history` reads the original Edit menu in the selected document module.
On 98745, the adapter can activate that module to refresh its Edit menu when
another module has focus. Active dialogs and uncommitted input block the handoff.
Pass the same `archive`, `windowId` and returned `historyId` to `live.undo`
for Ctrl+Z or `live.redo` for Ctrl+Y. Inspect again before each step. These use
the selected module's native history, which can include manual edits. Use the
window for the module that made the change.

On Editor 5.0.17.98745, an MCP Undo/Redo/Undo cycle restored both sampled
terrain heights in the same frame and kept the saved archive byte-for-byte.
Action coverage in other modules requires their own native checks. An uncertain
menu transition returns `unknown`. Readback gives the Editor time to finish a
brief busy state after the original command. A fresh inspection and content
readback are required before another action. Native Save is a separate command.

If `live.document.status` reports `stateComplete: false`, the native Editor
state was only partially observed. Save rechecks the same document before
issuing File > Save and requires a complete observation to confirm the result.

Native `live.document.save` also retains both complete archive revisions when
the saved bytes change. Its `revisionId` works with `live.refresh.history`
and with `live.undo` and `live.redo` in `mode="same_file_refresh"`. Omit
`revisionId` from the inspection to find retained revisions matching the
current archive. Each match reports whether it can be undone or redone. If
several revisions share the same starting archive, select the intended one by
its ID. On an Arcade map, a second MCP process used the ID to restore each exact SHA-256
in the original Editor window. An interrupted Save returns
`pendingRevisionId`. `live.document.history_recover` confirms it against
the inspected hash of the current clean archive and the original frame.
If the entire reply was lost, `live.document.history_pending` finds the
pending ID and reads the current archive hash from that same document.
An Arcade qualification terminated its MCP process after original File > Save
was dispatched. A new process discovered and confirmed the durable revision and
restored both exact archive hashes in the original Editor window.

If saved-revision Undo or Redo reports a pending operation, call
`live.refresh.recover` with its `pendingId`. When the original Close was
acknowledged, recovery waits for the same empty frame, checks both archive
hashes and completes the requested revision. If the Close acknowledgement was
lost, recovery preserves and reopens the current saved revision. Both paths
retain the original frame and avoid repeating the native Close command.
If the native Open reply times out, the same pending ID keeps observing that
one Open request until the original frame finishes loading.

A separate Arcade run activated the original Trigger Editor before every
terrain history step. One native Raise followed by Undo, Redo and Undo returned
the exact original world height after each reversal and kept the saved archive.

## Edit game options in the open document

`live.settings.options` reads the stock Map Options page in build 98745.
Use the Terrain frame and the current archive path. Pass `patch` with the
desired Boolean options and `expectedSha256` from the last read to apply
changes. The adapter verifies the stock controls before committing and leaves
the change open in the current document. Save separately and use the returned
saved-revision ID for exact archive Undo and Redo. The native page exposes 12
options.

`live.settings.player` reads one regular slot, IDs 1 through 14, from the
original Player Properties page. Pass `patch` with `control` (`User` or
`Computer`), `color`, `race`, `startLocation`, or `name`, plus `expectedSha256` from
the last read. Use the exact labels returned in `choices`. One patch can
change these fields together. The 98745 provider verifies the displayed table and
the selected color control before committing. Save separately. A native
test reopened the exact saved revision and read all four changed fields.
The earlier control-only test restored both archived versions through saved
history and confirmed the assigned start IDs and placed start points.

`live.settings.variants` inspects the original 98745 Game Variants dialog.
On an Other-genre map with default variants disabled and an empty custom
list, `patch.addCustom=true` creates the first stock Other - Custom entry.
The native model supplies the default maximum team size of 12. Inspect the
current archive hash before applying and Save separately. Existing custom
variants, general lobby fields and Battle.net lobby behavior have separate
qualification requirements.

## Edit ambient lighting in the open document

Use `live.lighting.presets` on the Terrain frame to list the current map's
lighting preset IDs and native time labels. Pass `nextOffset` back as `offset`
for the next page. Use those exact IDs and times in `live.lighting.ambient`.

`live.lighting.ambient` selects a map-local preset in the original Lighting
tool, using the current Terrain frame. Supply the catalog `preset` and a
`time` label such as `00:00:00`. Inspect first, then pass the returned
`sourceSha256` as `expectedSha256` with `patch.rgb` as three integers from
0 through 255. Native Save is separate. The exact archived revision remains
available for Undo and Redo.

Set `includeMultipliers=true` to read native Specular and Emissive values.
`patch.specularMultiplier` and `patch.emissiveMultiplier` accept 0 to 32 in
steps of 0.01 and can share one patch with ambient RGB. This path was
qualified with the original Lighting panel already open. File > Save wrote
all three fields into the same local preset and time entry.

For a single saved midnight entry, `savedRgb` reports the precise stored color
when the slider display can be reconciled with it. Native reload can show one
lower step in channels whose stored float rounds down. Applying the same saved
color returns `unchanged` and retains the current file.

## Whole-map height field in the open document

`live.terrain.flatten_all` uses the original Editor's **Modify Height Field**
dialog to set one height across the entire current map. Both `entireMap=true`
and `clearUndo=true` are mandatory: the Editor warns that this operation cannot
be undone and clears all existing Undo history. Call it only when the user has
explicitly authorized those consequences. It can affect cliffs, ramps, terrain
paths and manual sculpting. A matching original warning is accepted once; other
or manually changed dialogs are left alone. The dialog acknowledgement does not
independently verify the resulting terrain, rendering or pathing. Save separately
when requested. This does not implement a regional brush.

On the tested Editor 98745 adapter the whole-map request stopped with
`LIVE_TERRAIN_BUILD_OPERATION_UNSUPPORTED`. Regional brush checks on that
build cover different operations. With Editor 97563 the QA copy opened, but
the adapter failed during document status before the whole-map command could
be submitted. Neither run established a uniform height across a saved map.

## Rename an existing GUI item

`live.trigger.tree` pages the current Trigger Editor tree, returning at most
128 nodes per call. Pass `nextOffset` and the first page's `tree.fingerprint`
as `expectedFingerprint` to reject a changed tree between pages. Native
selection and edits use a fingerprint of the complete tree, up to 8192 nodes.
Labels beyond the native bound or trees deeper than 16 levels are refused. Use
`live.trigger.rename` with an exact slash-separated path such as
`MAIN/Wave Start` and a new name to invoke the Editor's own Rename command.
The path must identify a unique child at each level; sibling name collisions,
inaccessible inline editors and trees over 8192 nodes refuse. The native tree is
checked after the command, and the map is saved separately when requested.
For variables, use the name as displayed in the tree, including any type suffix;
the original inline editor receives only the new name. The native suffix is
preserved and verified on readback.

On 98745, MCP opened the Trigger Editor for the current Arcade map, renamed an
existing trigger and verified its native Undo and Redo on that module's frame.
Native Save preserved the Objects and terrain components. The same saved trigger
and localization components were reproduced after the Redo.
For an existing trigger, `live.trigger.append_action` can append the built-in
`skip_remaining` action or `wait` with an explicit `seconds` value in Game Time.
It uses the original Action and Real dialogs, checks the new action is last,
and verifies the Wait parameter separately. If parameter editing stops after the
action was created, the result is partial: inspect the existing action, never
append it again blindly. Other action and event types, general graph edits,
compiled runtime behavior and localization remain separate capabilities.
An explicitly selected `builtin_default` action uses the exact built-in name,
optionally its category, and `useDefaults=true`. Its default parameters may be
incomplete or invalid; inspect, configure and validate them before relying on
the action. A successful insertion returns `needs_parameters` and stops a
compact batch before later mutations or Save. Custom Script is rejected.
`live.trigger.append_event` also supports `event=periodic seconds=...` in Game
Time, configuring and verifying the interval in the original Real dialog.
`live.trigger.details section=events` supplies 1-based indices and a guarded
fingerprint for `live.trigger.set_periodic` to edit an existing interval.
An exact built-in event by name can instead use `useDefaults=true`; it returns
`needs_parameters`. Native GUI readback is distinct from runtime registration.
`live.trigger.append_numeric` combines insertion with one named literal Real
or Integer parameter in a single call, for actions and events. Its compact form:

`live trigger.append_numeric archive=Current.SC2Map windowId=456 path="MAIN/Start" kind=action name="Set Global Time Scale" parameter="Time Scale" numberType=real value=2.5`

If other parameters exist, it returns `needs_parameters` and stops a batch
before Save. If setup fails after insertion, inspect the existing item and do
not repeat the insertion. Compilation and gameplay are separate checks.
`live.trigger.details` pages existing direct actions with 1-based indices;
`live.trigger.set_wait` requires that page's `detailFingerprint` as
`expectedDetailHash` and changes the duration of one existing literal Game Time
Wait through the original Real dialog without adding another action. Variable,
expression and non-Game-Time waits are refused. Neither command saves the map.

`live.trigger.parameters` lists direct parameters of an action or event selected
by the 1-based index and guarded detail fingerprint from
`live.trigger.details`. For a direct literal number, use its index and the
returned parameter fingerprint with `live.trigger.set_real` or
`live.trigger.set_integer`, matching the parameter type. The original editor
dialog is used. Existing nested expression leaves can be selected with
`parameterPath`; replacing an expression, variable source or mismatched numeric
type is refused. After a single submission the editor tree is checked;
an uncertain result is never retried automatically. Save separately when
requested. For example, Set Global Time Scale has been edited in the open
editor, as has the Integer count of a Create Units action. This does not
establish compilation or gameplay for arbitrary actions.

`live.trigger.set_unit` uses the same detail and parameter fingerprints to set
one direct literal Unit Type through the original Game Link dialog. Supply the
exact displayed unit name. If the current catalog contains multiple identical
names, the operation refuses rather than guessing; this workflow verifies a
unique displayed selection and GUI readback, not a requested catalog ID. A
saved fixture confirmed the chosen Murloc Marine link. Variables, expressions
and other link kinds still require separate support.

`live.trigger.set_point` uses the same guarded workflow to select one existing
named map point through the original Point dialog. Names must uniquely identify
a displayed point; duplicates and missing points refuse. It does not create
points or accept arbitrary coordinates. On a saved fixture, GUI readback and
the persisted point reference were verified; compilation and gameplay remain
separate checks. Save the current map separately when requested.

## Nested GUI branches and expression leaves

The existing live commands resolve an AI/Terrain/Triggers window to the same
open document's Trigger Editor. The AI panel and existing unsaved changes do
not require closing, a checkpoint copy or a preliminary Save.

`details` accepts `section=actions|events|conditions`. Optional `groupPath`
walks one-based child indexes from that section, for example `3/1/1/2` into a
Then branch. Each returned item has `hasChildren`. Pass the fresh
`detailFingerprint` as `expectedDetailHash` on the next edit. Paths refer to
that snapshot, not permanent identities; inspect again after changes.

`append_action` can append inside a supported Actions/If-Then-Else body with
`groupPath` and a required `expectedDetailHash`. A compound built-in such as
If Then Else adds one subtree, including its native If, Then and Else groups.
The verifier compares structure, labels and sibling order; the Editor may
rebuild/recycle all tree handles after creating a condition. Existing sibling
changes and insertion in another branch still fail verification.

`append_condition` selects the exact name in the original Configure Condition
dialog. Supply `conditionName`, `useDefaults=true` and an optional category.
Use `live.trigger.picker_choices` with `kind=action`, `event` or `condition` to
read names, categories and origins available at the selected insertion point.
`query` filters those three columns. Pass `nextOffset` as `offset` for the
next page. For an existing nested group, pass `groupPath` and the current
`expectedDetailHash`. The tool closes its own native picker after reading it.
`live.trigger.usage` reads the original View Usage list for a declaration path
in the current map. It returns the displayed State filter and pages its rows.
Read the current root first if a specific `expectedTreeHash` is required.
Use `source: "dependencies"` with either `live.trigger.tree` or
`live.trigger.usage` to inspect definitions in Built-In and the current
map's dependencies. Pass fingerprints from the same tree. The native usage
table can include references inside dependencies as well as local triggers.
Its State filter and Count column matter when interpreting multiple uses.
To find a path by name, pass `query: "gather nearby"` and
`source: "dependencies"` to `live.trigger.tree`. Matching ignores case
and ranks exact names before substrings. Pass a hit's `path`, the same
source and `tree.fingerprint` (as `expectedTreeHash`) to `live.trigger.usage`.
A null path indicates an ambiguous or unrepresentable path. For a search,
`tree.total` counts matches and `tree.count` counts all nodes. Page through
matches with the same query and source, using `nextOffset` and
`expectedFingerprint`. Omit the query to browse the original GUI order.
For a single request, pass `query: "gather nearby"` directly to
`live.trigger.usage` with `source: "dependencies"`. It uses a unique
exact name first, then a unique substring, and returns the resolved path.
For ambiguous names use the tree search to choose a qualified path.
`live.trigger.hint` reads a definition's current Hint Text and fingerprint.
Pass that fingerprint as `expectedHintHash` to `live.trigger.hint_set` to
replace a single line of Hint Text. Use the original same-file Save to persist
the change. A single-line Hint Text edit can share grouped keyboard history
with other live trigger edits.
For a custom condition, add the exact `origin` shown by the picker. To attach
a custom event, use `append_event event=definition_default` with its exact
`eventName`, `origin` and `useDefaults=true`. Global definitions appeared as
`Global` in the tested English editor. Use `section=conditions`, or use
`section=actions` with `groupPath`
for an existing If/Conditions branch. For the Conditions branch inside And,
pass its guarded `groupPath`. The operation returns
`needs_parameters` for native defaults. Use `live.trigger.binding_options`
and `live.trigger.bind` to configure the inserted node. New self-contained
libraries can include custom Boolean conditions and their callers. See the
[timer and signal example](../examples/triggers/custom-gui-functions.json).

On 98745, an owned open map accepted And, Not and Within Bounds as separate
native insertions and Or inside And's Conditions branch. A single
`live.trigger.patch` also inserted And, its nested Or, and Not in the same
open map. It returned `needs_validation` for their defaults. With
`groupHistory=true`, one Ctrl+Z removed all three insertions and one Ctrl+Y
restored all three, including Or inside And. The adapter verified three native
history steps in each direction without saving or reopening the archive.
The same grouped shortcuts also passed for a new function, condition, Comparison
operator preset and numeric operand, including both native function entries.
See [grouped keyboard history](LIVE_TRIGGER_PATCH.md#grouped-keyboard-history).

The same build set an Integer operand, listed compatible operator presets and
changed `==` to `!=` in an existing Comparison. Native Save retained `1 != 0`
in the generated Galaxy of the same archive.

On 98745, the native Function source also bound a newly created Integer
function to an existing Comparison operand. The same build verified sibling
reordering and deletion inside If Then Else, and guarded transfer from Then to
Else with clipboard restoration.
Native member creation, numeric global/local initializers, and binding the new
function parameter in a Return action also passed on 98745. Original Save retained
those declarations and the parameter reference in the same archive.
`declaration_set` also supports the native `array`, `dimensions` and `size`
controls when enabled, with `allowShapeChange=true`. Read a fresh declaration
fingerprint after each shape change. `size` selects its one-based `dimension`.
On 98745 original Save generated the expected one-past-highest-index capacities
for a four-dimensional global Integer array and a two-dimensional local array.
On 98745, `new_declaration` also created a folder and named condition/event
definitions, a preset type and a record inside it. The native tree verified the
parent and sibling identities. The declaration receipts retain native defaults
for subsequent configuration.
`member_list` reads `preset_value` and `record_field` members with their current
detail fingerprint. `member_create` uses that fingerprint to invoke New in the
original pane, and `live.trigger.patch` can create both kinds in one command
sequence. Native Save retained the generated preset constants and record fields.
`declaration_set view=preset_value field=default_enabled` selects the native
default for a preset member. `view=record_field` can change its type and numeric
or Boolean initializer through the usual declaration controls. Rename accepts
both views and keeps the original native member IDs.

`parameters` accepts the same `groupPath` plus an optional `parameterPath`
relative to the selected item's parameter root. This walks an existing nested
function, not a new custom script. For example, after inspecting the branch:

`live trigger.parameters archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions groupPath=3/1/1/2 itemIndex=1 parameterPath=2 expectedDetailHash=<fresh-detail-hash>`

The response lists children of that parameter container. `set_integer`,
`set_real`, `set_unit`, `set_point` and `configure` retain both paths. A numeric
leaf inside `(30 + (Round * 10))` can change to 42 while its parent expression,
variable references and unrelated siblings are preserved. `configure` names
are relative to the selected parameter container; append/configure helpers
retain the selected nested action group. User paths are bounded to 16 child
steps and full native tree reads to 8192 nodes.

Existing parameters now also support `binding_options` and `bind` as described
below. Atomic whole-library/map-root replacement, comprehensive signature/reference
migration and translated trigger content are separate capabilities. Native GUI readback,
same-file Save, native compilation and gameplay are distinct checks.

### Acceptance on 2026-11-14

An owned original Editor 5.0.17.98310 verified the following on a private fixture:

- Edit 30 to 42 inside `BaseReward = (30 + (Round * 10))`.
- Bind that leaf to the current local Round, replace it with an Arithmetic
  function, inspect its children and replace the function with the literal 42.
- Change a native Comparison operand to Real and configure `5.5 > 4.5`,
  including the operator preset and dependent second operand.
- Reorder siblings, transfer an entire nested loop with its branches/array and
  local references into another Then branch and back, and delete an If subtree.
- Restore the native clipboard after each transfer. An injected lost observation
  was cancelled and another was completed using the original pendingId; neither
  recovery repeated Cut.
- Save through the original File/Save to the same archive and confirm all related
  modules clean. The archive SHA-256 changed from `1a14da18...` to `bb65f9e5...`.
- Compile that exact saved fixture with the original generator/compiler, with
  zero compiler errors. Its exported Galaxy contains both
  `lv_BaseReward = (42 + (lv_Round * 10));` and `if ((5.5 > 4.5))`.

The focused regression suite passed 320 tests, including stale snapshots,
collateral edits, handle recycling, source/type validation, nested selectors,
transfer recovery and uncertain outcomes without replay. TypeScript and C++/C#
adapters built successfully. These are editor/model/persistence/compiler checks;
whole-map gameplay and universal semantic equivalence are not claimed. The owned
Editor was stopped afterward. No user document was changed or reopened.

## Start a mission from one GUI trigger

Use `live.trigger.startup_inspect` with the open archive and window ID to see
which GUI declarations reference Map Initialization. It reads the original
View Usage table with its All filter, including disabled references. For each
uniquely named map trigger on the page it reports the declaration flags,
direct initialization events and direct Run Trigger calls in action order,
including the condition-check and wait settings. A call target path is a
match by map name. Duplicate names remain unresolved. Follow `nextOffset`
for additional references. Inspection reads the open document without saving.

Set `includeNested=true` to also inspect Run Trigger actions inside the native
If/Then/Else structure. Each `nestedCalls` entry includes its one-based
`groupPath` and `index`, suitable for `live.trigger.details` and
`live.trigger.edit` (use `itemIndex` for the edit). Its `branches` list runs
from the outermost conditional to the innermost and reports each branch's
condition labels and checkmarks. `enabledByRows` checks the call and its
enclosing action rows. Actual execution also depends on the trigger, events,
conditions and game state. This inspection covers GUI calls in these branches;
custom Galaxy registrations and other control-flow structures are outside its scope.
The native enabled-state check supports up to 64 eligible rows per trigger.

```text
live trigger.startup_inspect archive=Current.SC2Map windowId=456 includeNested=true
```

`live.trigger.gather_workers` appends Liberty's **Order Workers to Gather Nearby Resources**
to an existing GUI trigger. For example, target `ECONOMY/StartMining` and let the mission
dispatcher run that trigger once. The default order covers player 1 across the entire map.
The map must already provide the Liberty action. The editor checks the inserted action and
its region and player parameters. A second call appends another order by default.

For repeatable startup setup, pass `ifMissing=true` to the standalone command.
It inspects direct actions in the selected branch. A single enabled row with the matching
GUI label, parameter names and literal values returns `already_current` and its one-based
`itemIndex`. This preserves grouped history and skips saving, including when
`saveOnComplete=true`. A disabled match or several matches raise an error for inspection.
A matching order in another branch leaves the selected branch eligible for insertion.

Set `player` (1–15) or supply an exact, unique `regionName` to limit the order.
The region lookup reads the open Regions layer before insertion. Use `groupPath` to insert
inside an existing action branch. The standalone command groups unsaved changes for Ctrl+Z
and Ctrl+Y by default. To save after verification, pass `saveOnComplete=true`.
Inside a `live.trigger.patch` script the same command takes this form:

```text
gather_workers path=ECONOMY/StartMining player=2 regionName="Region 001"
```

Pass `startupTriggers` to `live.trigger.patch` to set up an ordered startup
sequence in the open English Trigger Editor. Supply the open archive and window
as usual. For example:

```json
{
  "path": "MISSION/InitializeMission",
  "startupTriggers": ["MISSION/StartEscort", "ECONOMY/StartMining", "FIELD_RELAY/BriefSignalCrew"],
  "groupHistory": true
}
```

To find other uses before or after changing the dispatcher, call
`live.trigger.usage` with `source: "dependencies"` and
`path: "Built-In/Game/Game Settings/Map Initialization"`. Read all pages
with the State filter set to All. On the convoy map the original usage
window listed InitializeMission as Enabled and the internal dependency
trigger `_Map Initialization` as Disabled. Adding a second event to StartMining
appeared immediately. Disabling that event changed its reported state to
Disabled, and removing it removed its row, all before Save. The usage table
reports GUI references and does not enumerate hand-written Galaxy registrations.
Looking up `Liberty/Unit/Order Workers to Gather Nearby Resources` in the
same session identified one enabled call in StartMining for player 1 on the
entire map. The definition tree is reused while its native fingerprint
matches. Every lookup reads the usage rows again from the Editor.

The listed triggers must exist and have unique displayed names. The dispatcher
can be new or can already call any subset of the listed triggers. MCP adds
missing calls and moves existing ones into the requested order. Each Run
Trigger action checks conditions and waits for completion. If an existing
call uses Ignore Conditions or Don't Wait, the patch changes just those
parameters in the original call before moving it. The dispatcher
receives one Map Initialization event. Direct Map Initialization events are
removed from the listed triggers. Other events on those triggers and startup
behavior outside the list are preserved.

Before returning `already_current`, MCP reads the original trigger menu for
each selected declaration. The dispatcher must be Enabled and Initially On.
Each worker must be Enabled. A dormant declaration reports its path and flag
before any edit. Set `activateStartupTriggers: true` to include the necessary
flag changes in the same patch and undo group. Workers keep their individual
Initially On settings for any other events they receive.

The request is rejected before editing if the dispatcher has unrelated events,
conditions or actions, calls the same trigger twice, or calls a trigger omitted
from the requested list.
Changes use the ordinary patch journal. An unsaved startup request enables
grouped Undo and Redo by default. Save separately.
The dispatcher event and its direct Run Trigger actions must also be enabled.
A disabled row reports its owner, section, one-based index and label.
`activateStartupTriggers: true` enables that same row in place before
reordering calls. If duplicate Map Initialization events exist, an enabled
one is retained when available. `startupVerified` checks the resulting
declaration flags, event and ordered calls in the open GUI.

For a point edit, read `live.trigger.details` with `includeEnabled: true`.
Each paged item includes its original Data > Enabled checkbox state. Use
`live.trigger.edit` with `operation: "enable"` or `"disable"`, its section,
item index and fresh detail hash. This supports direct events, conditions
and actions in a trigger with up to 64 direct rows in total. The same edits
can be grouped with `live.trigger.patch`.

For a condition in If or an action in Then or Else, use `section: "actions"`
and a `groupPath` from the detail tree. Each pair selects an action and then
its branch (1 for If, 2 for Then, 3 for Else). For example, `1/2/2/3`
selects the second conditional's Else inside the first conditional's Then.
The one-based `itemIndex` selects the row within that branch. The flag is
the row's own checkbox. A disabled enclosing action still gates the branch.
A nested edit watches up to 64 direct and conditional rows combined, including
sibling branches. Grouped Undo and Redo verify the watched flags at each step.

On a saved test map, a single Ctrl+Z and Ctrl+Y reverted and reapplied a
three-row edit spanning an If condition, a Then action and a nested Else
action. Disabling a compound action also suppressed both of its branches
while preserving the child checkboxes. Enabling it again restored both the
saved Triggers XML and the generated Galaxy script byte for byte.

On Editor 5.0.17.98745, rebuilding the convoy map's dispatcher took eleven
native GUI commands. One Ctrl+Z removed the group and one Ctrl+Y restored it.
After Save, the map's generated Galaxy script matched the original byte for
byte. It registered one Map Initialization event, then called StartEscort,
StartMining and BriefSignalCrew with both condition checking and waiting
enabled. The map retained its library list, placed objects and terrain.

On the convoy test map, repairing a StartMining call set to Ignore Conditions
and Don't Wait took two parameter edits. One Ctrl+Z restored both settings
and Ctrl+Y reapplied both edits. After Save, the Triggers XML and generated
Galaxy matched the original mission byte for byte.

On the same editor build, swapping two adjacent calls, moving the first call
to the end, and moving the last call to the front each took one native move.
Ctrl+Z restored the prior order and Ctrl+Y reapplied each change. After each
save, only the order of the three calls changed in the generated Galaxy script.
Restoring a missing StartMining call between StartEscort and BriefSignalCrew
took four commands in one undo group. The resulting Galaxy script matched
the original convoy map byte for byte.

With InitializeMission initially off, StartMining disabled and its call missing,
the default request reported the inactive dispatcher before editing. Explicit
activation repaired both settings and restored the call in six native history
entries. One Ctrl+Z reverted the group and one Ctrl+Y restored it. The saved
Galaxy script again matched the original convoy map byte for byte.

On the same build, disabling the StartMining call left its GUI caption intact
and removed its execution from the saved Galaxy. Disabling Map Initialization
also removed its event registration. Explicit activation repaired both original
rows in a single undo group. After Ctrl+Z, Ctrl+Y and Save, the generated
Galaxy matched the original map byte for byte. A separate direct edit disabled
and restored the `ProgressStage == 0` condition in RelayArrival; the other
condition rows retained their labels and flags.

## Existing parameter sources, types and GUI block edits

For a logical multi-step edit, prefer [current-document command patches](LIVE_TRIGGER_PATCH.md):
`live.trigger.patch` supplies fresh native hashes, a shared cursor and one process
lease while reusing the operations below. The compact heredoc block avoids JSON
operation arrays. It is not complete declarative graph reconciliation or atomic
native Undo; pending validation prevents its automatic same-file Save.

### Declarations, parameters and custom functions

`live.trigger.declaration` reads a global variable by exact display path or unique
name, including its native type choices and `declarationFingerprint`. Use
`view=return_type` on a custom function to inspect its return type. Original
controls supply the choices. Long subtype lists report `optionsTotal` and an
`optionsTruncated` preview. The original ComboBox still checks the exact
name and uniqueness across its supported entries when setting the subtype.

`view=local|parameter member=Name` addresses a declaration inside its owning
trigger/function `path`. Definition bodies have separate original controls from
ordinary triggers; the provider resolves the current pane rather than reading a
hidden or stale trigger pane. Parameter sources use `source=parameter`, with the
exact compatible name/origin supplied by the original chooser.

`live.trigger.declaration_set` accepts that fingerprint as
`expectedDeclarationHash`, a `field` and `value`. Supported global fields are
`type`, `subtype`, `constant`, `array`, `dimensions`, `size` and `initial`.
`dimension=1..4` selects a dimension's literal size. Sizes use the original
single-dimension edit or individual Array Size dialogs, including the duplicated
native control ID used for dimension three. Initial values support Integer,
Real, Boolean and String literals.
Size values retain the original Editor's bounds semantics: the retained
`3/4/2/5` fixture generates Galaxy dimensions `[4][5][3][6]`, not four requested
element counts. Literal zero bounds are not qualified by this provider.
Changing type/subtype requires `allowTypeReset=true`; changing the array shape
requires `allowShapeChange=true`. These changes return `needs_validation` and
stop a compact batch before subsequent edits or Save: compatible references,
defaults and compilation need review. The native field and other main-tree
declarations are checked; full reference-graph preservation is not claimed.

`live.trigger.new_declaration` accepts an existing folder/library `path` or
`path=/` to add an item directly to the current map's Trigger tree,
`kind=variable|function|action_definition`, a `name` and a fresh `expectedTreeHash`.
It invokes original New, commits the new inline name once and verifies a single
new sibling. `kind=trigger` creates an ordinary trigger in the same way. Native
defaults return `needs_parameters`, never implied gameplay readiness. A non-void
function must contain a valid Return action before Save.

After viewing a dependency, the map tree can highlight a folder while the
details pane still shows the previous trigger or library action. Before invoking
New, the adapter focuses the map tree and checks the destination. If needed,
it clears and reselects the folder so the Editor can update its details pane.
For `path=/`, it checks that the map tree has no selected row. If the destination
remains unconfirmed, the command returns `stopped` with `submitted: false`.
A patch releases this stopped step once the archive hash and trigger graph
match their pre-command values.

On Editor build 98745, Redo can restore a newly created map-root trigger at
the start of the tree even when New originally appended it. For a grouped
patch containing just that creation, history checks the complete graph in
this position after native Redo. Every other row must retain its order and
parent. `live.trigger.patch_history action=status` reports
`redoRootPosition: "first"` when the Editor uses this placement.

`live.trigger.member_create` adds one `kind=local|parameter` using the owning
`path`, exact `name` and fresh `expectedDetailHash`. A journal is reserved before
original New. If submission or observation is uncertain, retain its `pendingId`
and call `member_verify`; never repeat creation. Native completion markers survive
immutable adapter upgrades. Verification compares the entire root/body, including
enabled/disabled state images, and permits only the original generated grammar's
new parameter. Custom grammar must remain unchanged.

Local declarations support the same enabled type/shape/initial controls as globals.
Parameters additionally expose `subtype`, `default_enabled` and
`field=option option=...` with exact native option names. Three-state flags distinguish false, true and
indeterminate. Disabled controls refuse before mutation. GUI option verification
does not certify generated semantics: the retained Integer Use Reference test
still generated a value parameter, and its Array control was disabled.
The Trigger callback example passes a named trigger through a typed custom
action. On 98745 a Record argument generated a `structref` formal with
both settings of the native Use Reference option. Other by-reference cases
and arbitrary typed initializers remain open.

Existing nested action/binding tools also edit custom definition bodies. To call
a custom action, use `append_action action=definition_default actionName=...`
with exact `origin=...` and `useDefaults=true`, then configure its arguments.
`builtin_default` continues to require the Built-In source. See the complete
[remaining scope](LIVE_TRIGGER_COMPLETION.md).

`live.trigger.declaration_rename` accepts the same declaration scope/member,
fresh `expectedDeclarationHash` and new `name`. Original Rename edits the existing
object; no replacement declaration is created. Same-scope collisions refuse,
including parameter/local collisions. Readback checks the decorated name and
topology/state images and reports changed display labels; `needs_validation`
retains the need to inspect uses and compile. A lost reply never repeats Rename.
Comprehensive use inventory and safe deletion remain separate work.

These operations retain the current document and do not save or reopen it. Save
status now accepts a Trigger window and can open the same document's Terrain
module when necessary; this does not reload the archive. Native error dialogs
are included in status diagnostics. Existing dialogs/manual input remain
protected; an unknown Save is inspected, never replayed automatically.

The declaration fixture was saved and reopened, then compiled by the original
generator/compiler with zero compiler errors. Exported Galaxy includes
`const bool gv_liveBooleanProbe = true`, a four-dimensional Integer array,
the Real initializer `4.25` and two native void function definitions. A later
Real edit to `4.5` and same-file Save passed with exactly one Save submission,
stable saved bytes and all related modules clean. These observations do not
qualify gameplay.

A subsequent function fixture also passed same-file Save, reopen and the original
generator/compiler with zero errors. Its exported function returns
`((lp_base * lp_factor) + lv_bonus)` with `lv_bonus = 5`; an ordinary Map
Initialization trigger calls it with `(7, 4)` and passes a local to a custom action.
An injected lost local-creation reply was recovered after an adapter version
change with exactly one original New submission. These observations qualify the
tested declarations, bodies, bindings and recovery; not arbitrary GUI content.

Renaming that referenced local, parameter and called function subsequently passed
native Save/reopen/compilation. The saved `Triggers` component was byte-identical;
only three existing name values changed in English TriggerStrings. Resource keys
and reference IDs were retained. The original generator emitted the renamed
function and updated call with the same expression. This bounded fixture proves
identity preservation separately from the in-memory label check.

`live.trigger.binding_options` opens the original parameter chooser, selects
`source=variable|parameter|function|preset`, returns at most 32 compatible choices and
cancels the chooser without committing. Use `query` to match a displayed name,
category, or origin, and use `offset` to page through the filtered results.
Names and origins come from the open
Editor, including current locals and committed unsaved definitions. Preserve
`groupPath`, `parameterPath`, `itemIndex`, `parameterIndex` and both snapshot
fingerprints. A single-step compact path may be a number, such as
`parameterPath=2`; deeper paths use slash-separated indexes.

`live.trigger.bind` selects an exact compatible name/origin. Duplicate names
without a distinguishing origin refuse. Functions include native and existing
custom functions exposed by the Editor's current type filter; their default
arguments return `needs_parameters` and must be configured afterward. The
Custom Script source is never selected. `source=value value=42` changes a
numeric literal or replaces an existing function/variable subtree with a number.
Native Integer and Real bounds apply; this does not write arbitrary source text.

An optional `type` uses the original type chooser only where the Editor enables
it. `allowTypeReset=true` is required because changing a generic parameter's
type can reset dependent parameters. The receipt returns `needs_parameters`
and `dependentParametersUnverified=true`; inspect/configure the remaining
parameters before Save. A native default Comparison can therefore be converted
from Owner of Triggering unit == 1 into a typed comparison such as 5.5 > 4.5.
Changing a declaration or callback signature is outside this parameter operation.
On 98745, an original Comparison was verified with `source=value`,
`type=Integer` and `allowTypeReset=true` on a function operand. After binding,
read both operands and the operator again before saving. Choose operands that
are valid for the trigger's event. Map Initialization has no triggering unit.

`live.trigger.edit operation=delete|up|down` uses original Clear/Move Up/Move Down
on one complete action, condition or event subtree. Structural groups themselves
are protected. The entire resulting tree is checked, including unchanged siblings
and all descendants. Clipboard contents are not needed for sibling reordering.

`live.trigger.move` transfers a complete subtree to a compatible branch of the
same trigger. Source selectors are `section/groupPath/itemIndex`; destination
selectors are `destinationSection/destinationGroupPath`. Omit `afterIndex` to
append, or use zero to place it first. Cycles and action/condition/event kind
mismatches refuse before Cut. For example:

`live trigger.move archive=Current.SC2Map windowId=456 path="MAIN/Rounds" section=actions itemIndex=3 expectedDetailHash=<fresh-detail> destinationGroupPath=6/2`

The original Cut/Paste handlers can defer model updates or preserve the source
until insertion. The adapter observes each stage. If Paste exposes a copy, it
clears the original only after verifying the complete expected duplicate graph.
A native clipboard snapshot is restored after completion; unknown non-HGLOBAL
formats, oversized data or an unavailable clipboard refuse before Cut. Clipboard
payloads are never returned to the client or written into reports. New clipboard
content from another process is preserved instead of being overwritten. Clipboard
restoration and the expected GUI graph each have a separate receipt field.

A pending/unknown transfer returns `pendingId`. Call
`live.trigger.move_recover action=finish|cancel` with that same token, never start
another Cut. Cancellation restores only a confirmed original/Cut state; manual
edits or mismatched state refuse. Other native writes are blocked while a
transfer is pending. Native Undo history is retained, but this multi-command
workflow does not promise one atomic Undo step. Save remains a separate command.

## Configure several existing GUI parameters

`live.trigger.configure` composes the existing literal setters into one guarded
operation for an existing action or event. Use `live.trigger.details` first and
pass its item index and detail fingerprint. The compact `edits` string accepts up
to eight semicolon-separated assignments, for example:

`live trigger.configure archive=Current.SC2Map windowId=456 path="MAIN/Start" section=actions itemIndex=2 expectedDetailHash=<fingerprint> edits="integer:Count=6;unit:Type=Murloc Marine;point:Point=MCP Spawn Point"`

Types are `integer`, `real`, `unit` and `point`. Parameter names must be unique;
unit and point values use unique displayed names and retain the limitations of
their individual setters. Every assignment is validated and every parameter
located before changing the map. Each verified edit returns the fresh editor
fingerprints that guard the next edit. A partial or unknown result must be
inspected without replay. Unedited parameters produce `needs_parameters`, not
an assertion that their defaults are correct. The call does not save or compile.
A real Editor fixture confirmed the three assignments and same-file persistence;
other actions, runtime behavior and gameplay remain separate checks.

`live.trigger.append_configured` also inserts a built-in action or event once,
then applies the same compact assignments to it. It validates the assignments
before inserting; an unknown or partial result may already have created the item
and must never be retried as another insertion. A real Editor fixture verified
insertion and the three assignments above, with two default parameters still
reported as unverified. The separate native Save confirmed persistence; compiler
and gameplay results were not assessed.

## Begin with an authorized same-file Save

When the user has requested saving, `live.refresh.begin` with
`mode=same_file_refresh` and `saveIfDirty=true` observes the original document,
saves existing manual edits once if dirty, confirms its related native modules
and saved revision, then prepares the same-file refresh session. A clean document
does not receive a redundant Save. The `saveIfDirty` default is false; a dirty
document then returns `save_required` without mutation. Dialogs, pending inline
input and unknown saves stop the workflow without repeating native commands.
The returned Save receipt is retained even if later preparation fails. A guarded
identity/revision comparison prevents preparing a different process or revision
after the initial observation. `live.refresh.prepare` remains available directly
for a clean document. These checks do not establish rendered or gameplay quality.
The same operation is available as the compact command
`live refresh.begin archive=Current.SC2Map windowId=123 mode=same_file_refresh saveIfDirty=true`
in `modkit.author` stage mode. Compact live receipts retain session/recovery IDs,
save outcomes and retry guards. A batch stops before later mutations when a live
Save or refresh is unresolved. A single resource change can use
`live refresh.resource sessionId=... action=add path=Assets/Art/New.dds source=Textures/New.dds`;
the detailed resource tool accepts an atomic multi-file group.
For a single MCP call, a compact script can reference an earlier refresh session
with `sessionId=@s1.sessionId` and supply multiple existing authoring commands in
a `<<TAG` block. The reference must point to an earlier begin/prepare/resume
step. The original batch dispatcher preserves sequential guards and stops after
an unresolved live result; separate command groups are not an all-or-nothing
transaction. The final apply is invoked only after prior authoring succeeds.

In `live.refresh.author`, pass `expectedPreparedSha256` from
`live.refresh.changes` to pin the starting saved component set. Set
`includeChanges=true` to receive `prepared.changes` and the resulting
`prepared.preparedSha256`, which can pin the separate apply. Check
`prepared.draftCount` before applying.
If the native Close was acknowledged while the frame was still busy,
`live.refresh.recover` can continue the same publication once that frame is
empty, the file is released and both archive digests still match. A lost
acknowledgement keeps the original archive as the recovery target.

The prepared workspace can combine `ui` changes with `text localized` and
`cutscene edit` in one script. A `text localized` block maps locale IDs to
translations for one key. A `cutscene edit` block takes the same JSON
operation array as `cutscene.apply`. `cutscene register` updates the native
document manifest when registration is needed. The first `bookmark.add`
creates the native bookmark track when the scene has one recognized Director.
The script edits prepared
files. They enter the open map through the guarded same-file refresh.

```text
text localized key=Mission/Title <<LANGUAGES
{"enUS":"Briefing","deDE":"Einsatzbesprechung"}
LANGUAGES
cutscene edit file=Base.SC2Data/Cutscenes/Briefing.SC2Cutscene <<TIMELINE
[{"op":"bookmark.add","name":"Start","time":"0"}]
TIMELINE
cutscene register
```

The native fixture first edited a UI buffer, confirmed that the default no-save
mode refused, then saved and prepared through `begin`; a subsequent text change
was refreshed in the same file and Editor frame. Eight previously observed UI
template/include errors appeared when that fixture opened its UI module; the
diagnostic snapshots and limits are recorded in the
[refresh-begin evidence](verification/editor-live-refresh-begin-2026-11-08.json).

## Resources in a same-file refresh batch

After `live.refresh.prepare`, `live.refresh.resources` accepts up to 32 changes
under `Assets/<folder>/`: `action=add`, `replace` or `remove`, with `path` and a
workspace `source` for additions/replacements. `expectedSha256` optionally pins
the existing target. One journalled transaction applies the complete group to the
prepared components; the current Editor document is unchanged until the usual
`live.refresh.apply`. The bound is 64 MiB per input/old file and 128 MiB total.
Source and destination bytes are checked again during commit. Executable and
tooling source files are rejected, including PE payloads with disguised extensions.
This operation does not repair Data references, prove that the Editor registered
the imported resource, or establish rendered/gameplay behavior.

The bounded native qualification replaced an existing resource, removed another
that was present in the original Import tree, added a third, and observed the
result in the same Editor process/frame and saved archive. A separate batch also
combined resources with localized text. Eight UI template/include errors were
present before this qualification's preparation and match earlier retained
reports. A Cutscenes invalid-data warning was timestamped during refresh; its
cause is unresolved. The diagnostic comparison began after application, so it
does not establish that the reload was warning-free. See
[resource refresh evidence](verification/editor-live-resource-refresh-2026-11-08.json).
The later [resource-policy check](verification/editor-live-resource-policy-2026-11-08.json)
extends source-code extension exclusions without replaying that native test.

Before closing the current map, package preparation now checks every emitted
component against the complete prepared tree. Original map export may add its
known Editor-load prerequisites; their exact expected bytes are independently
recomputed. Missing, unexpected or concurrently changed components abort before
Close. Reopening the packed archive is required; this check concerns bytes and
does not replace native model, rendering or gameplay verification.

## Ownership and application

`src/modules/editorLive/workspace.ts` owns the direct Data, placement, GUI-library,
UI, localized Text, resource imports, scalar, Save and same-file refresh backends
through one provider list, mutual exclusion, lifecycle and
capability report. The files in
`src/modules/live` retain checkpoint sessions and compatibility exports. Both
routes share the same current-document backend; they cannot create competing
copies of it within one workspace.

Direct Data commands and recipes prepare a working catalog, then submit it
through original Commit XML Changes. Working XML in tool-owned temporary storage
is allowed. Replacing the open map archive with an offline writer, importing a
checkpoint, reopening another map or starting another Editor is not part of this
direct-mode application path. The explicitly accepted same-file refresh variant
instead prepares complete components, releases the original document and reloads
the same path; it does not replace a locked open archive. See its lifecycle below.

Every native write retains exact process/window/document and source guards. A
native acknowledgement, native readback, same-file persistence, rendered result
and gameplay result are separate states. Unknown writes never replay. Native Save
includes the current unsaved user edits and remains a separate operation.

Each active same-file refresh project holds a process-scoped marker in the local
temporary directory in addition to its per-project lease. The updated Editor AI
panel checks these markers before automatically reloading its MCP configuration:
live process markers defer reload, and a failed reload is not marked as complete.
Marker creation and the panel's check/reload request use the same cross-process
workspace lock, closing the race in which a new refresh begins between the check
and reload. If that lock implementation is unavailable or busy, the panel defers
the update rather than guessing it is safe. This coordination requires both
processes to use the same temporary directory and current compatible code.
Owned original Editor tests prepared a text edit through MCP, including one
in-memory staged edit not yet saved to the component workspace. The panel guard
deferred a simulated reload request; after explicit save and same-file apply, the
edit was preserved in the same frame and the guard allowed the simulated request.
See [reload guard evidence](verification/editor-live-reload-guard-2026-11-12.json).
This does not test the actual Codex app-server reload or arbitrary staged binary
and multi-component drafts.
This prevents that automatic panel reload from closing a marked refresh session
and discarding its in-memory drafts. It does not prevent manual shutdown, process
crashes, reloads from other clients, or loss of snapshots from other providers;
older MCP processes without markers are not protected. Markers contain no map
content, dead process markers are ignored, and PID reuse can conservatively delay
an update. The updated panel and MCP must both be running for the guard to apply.

## Direct-mode scope

| Component | Available application | Remaining boundary |
| --- | --- | --- |
| Data | Current map-local XML through existing MCP recipes, including grouped edits across standard catalog files. Guarded Unit scalars, native Unit creation, removal and ability links. First entries and grouped history for [supported catalogs](#grouped-data-catalogs-in-the-open-editor) | Additional catalog types, arbitrary deletion and history rebinding across unrecognized native Save rewrites remain to be qualified |
| Objects | Native filtered-palette Doodad/Unit creation; duplication, coordinates/names and bounded original Clear | Direct deletion checks visible properties in layers up to 32 objects, but does not inspect GUI, Galaxy or other references; whole-document object serialization preservation remains unresolved |
| Save | Original File > Save, same archive, related module captions/XML buffers and stable disk checks | Native errors, pending inline edits, dialogs and unknown outcomes must be retained |
| Terrain | Bounded original height, texture, cliff/ramp, vision, water, painted pathing and visibility brushes on 98745, plus the whole height-field Flatten dialog. Original height, texture, vision, water, pathing and visibility groups accept up to sixteen world samples. | Broader brush families, additional cliff profiles and contours beyond the direct group limit remain open for direct authoring. Component plans can author larger contours. |
| GUI triggers | Original Import Library and export verification for new libraries. Inspect, bind, configure and move supported existing subtrees, including through journalled `live.trigger.patch`. | Atomic whole-graph replacement, broader localization and map-instance reference migration remain open. Reviewed full-graph import is available for map components. |
| UI | Original Add Layout, Rename Layout and Remove Layout, current map-local XML buffers, typed UI operations and grouped compact commands | Whole-layout rename and removal use saved revision history. Additional linked Text/style/import files remain separate work. Buffer readback alone does not qualify persistence or rendering |
| Text | Original locale export/import, native create, edit and remove for map-owned `DOCSTR_` entries in the active locale, and create map-local font styles or edit their font, alignment, flags, numeric fields and RGB swatches. Native same-file Save verifies the resulting locale. | One exportable locale per batch. Cross-locale mutations in one action, unexported strings and linked component groups remain open. |
| Cutscenes | Open the original module, create a named empty scene or activate one from Document Files. Read its camera, preview time, speed and timeline. Play, pause, restart, step frames, seek in the paused preview, or adjust playback speed. Add supported stock nodes, palette models and sounds, or new animation layers on model actors. Edit actor flags, facing and height offset, and rename, reorder or remove nodes on the timeline. | General node property editing and animation block editing remain open. |
| Imports | Original Import Files adds or replaces resources under Assets. Original Remove Files removes one exact saved Assets file. Native Save verifies the requested bytes or the removed path's absence. | Flat staging, 16 files/16 MiB each/64 MiB total. Linked application remains open. |

For Units, explicitly select `live.placement.prepare layer=Units` before inspection.

For a larger layer where direct deletion refuses, the accepted same-file refresh
route can use the compact `objects remove ids=101,102` command after identifying
the exact component IDs using paged `placement.scan` (`offset`/`limit`) inside
the prepared session. The Editor's live `objectKey` is a list-view key and must
not be treated as the component ID. Removal does not rewrite Trigger/Galaxy
references; inspect those separately. Automated component tests now page a
66-object fixture through the actual registered tool, remove 40 exact IDs through
compact authoring, and check the untouched source nodes and custom fields. This
does not itself exercise the refresh lifecycle or an original Editor. A separate
native Editor test used the same-file refresh on a private 1,128-object map and
removed 40 exact Doodad IDs. The original frame and process reopened the same
file, all remaining object records matched, and Triggers bytes were unchanged:
[large removal evidence](verification/editor-live-large-removal-2026-11-12.json).
This evidence does not validate original Editor per-instance readback, visual
appearance, gameplay, collisions, or references to the removed IDs.
For candidate placed-unit IDs, `objects unit_refs ids=101,102` (or
`placement.gui_unit_references`) checks explicit typed unit literals in the
selected `Triggers` component. It reports the owning GUI element and reads
staged text. This is a read-only, partial check: Galaxy, Custom Script, other
libraries, dynamic IDs, Doodad references and other representations remain
uncovered. Zero results do not prove deletion is safe; the tool does not rewrite
references. Batch planning and placement apply refuse a Unit removal if they find
one of these exact GUI literals. Apply checks again in the transaction and records
the Triggers read as a dependency, so an intervening change also blocks a later
staged save. This guard does not cover the other reference forms above. Run the
read-only check in the prepared refresh session using `live.refresh.author` to
inspect known references, then assess the uncovered forms separately.
Two separate original Editor captures of the saved before/after revisions show
one tree disappearing while a nearby conifer remains. Both use the same verified
camera; the visible tree was not tied to an individual component ID. See
[render evidence](verification/editor-live-large-removal-render-2026-11-12.json).
The same snapshot/instance/property workflow duplicates or moves a Unit and
preserves its owner. The final native qualification created a ninth Unit from an
existing Odin, confirmed `(24, 24)` and saved the same archive. Earlier properties
timeouts were retained; after changing message handling, the targeted case passed.
This qualifies the existing-template path, not arbitrary Unit types, every Unit
property, rendered animations or gameplay. See the
[scoped verification record](verification/editor-live-module-2026-11-07.json).

The Doodad input guard now distinguishes input directed at the owned properties
dialog from unrelated pointer movement. The delayed baseline still preserves
early field input and later property fingerprint changes. An empty or nonnumeric
coordinate is not accepted as zero. Only the visible active layer is reported;
cached hidden layer controls do not establish context.

## New types from the original palette

Call `live.placement.prepare` with the desired layer, then `inspect`. Use that
fresh snapshot in `live.placement.catalog query=...`. The returned rows are exact
original display names, not Data IDs; active Editor filters still apply. Pages
contain at most 16 matches and a whole-palette stale guard. Selecting List style
changes UI presentation only.

For existing objects in large scenes, `live.placement.inspect` accepts exact
`type` and `name` filters. Set `details=true` and `limit` at most 32 to read
native properties for a page of matches. The returned scene hash still pins
the entire layer, and `matchingCount` reports the number of filtered rows.

Pass the snapshot, exact `catalogRow`, `catalogHash`, `type`, half-grid `x/y` and
unique `name` to `live.placement.create`. Units require an explicit `owner`;
Doodads reject it. The original palette/owner controls select the native brush.
The palette response lists available owners. `expectedId` can additionally pin
the native brush's catalog ID before creation, independently of its display name;
the returned `nativeCatalogId` is not a Model ID. Unknown native IDs remain null.
One click creates the object, existing properties are compared, and original
properties set/verify its coordinates and name. No existing instance of that
type is required. It uses no clipboard or map archive writer.

The Editor can adjust Doodad coordinates for its native footprint/grid rules.
Requested `(26, 26)` for Barrels read back as `(26.5, 26.5)` in the native test.
That receipt correctly remained `verification_failed`. A fresh snapshot of the
same instance confirmed the legal half-cell coordinates before native Save;
creation was never replayed. Do not convert such mismatches into a success or
create another object. A lost/ambiguous creation also remains unknown/partial.

The native qualification created a previously absent Zergling for owner 1 at
`(6, 26)` and a previously absent Barrels Doodad, preserving every prior placed
object in both native-saved archives. Models, animation and gameplay retain
their separate acceptance requirements.
See the [live catalog evidence](verification/editor-live-catalog-2026-11-08.json).

## Bounded native deletion

`live.placement.delete snapshotId=... objectKey=...` consumes a fresh active-layer
snapshot. The original Clear command requires one exact selected Doodad/Unit,
matching source row/type/name, scene hash, process and saved archive. Layers over
32 objects refuse before properties are opened. Every surviving instance's
visible native properties are compared as a multiset, because rows can reindex.
Unknown results never replay, and native confirmation dialogs remain untouched.
The operation does not save or reopen the map.

Before Clear, MCP matches layer, catalog type, position and available owner to
the saved Objects component. It checks matching IDs in MapScript.galaxy,
typed GUI parameters and Custom Script. A known literal reference blocks
deletion even with an acknowledgement. Dirty documents, ambiguous matches,
dynamic references and unreadable components require manual review and a
fresh snapshot with `acknowledgeUncheckedReferences=true` after review. The review
does not inspect unsaved GUI memory or external includes. A row key never
identifies a saved instance. See `referenceSafety` and `referenceReview` for scope.

The owned fixture removed exactly its selected Zergling and Barrels, and native
Save persisted those two removed IDs. All other active-layer property fingerprints
matched; Triggers, UI and localized text stayed byte-equivalent. The saved Objects
comparison nevertheless found four changed surviving nodes. The exact pre-run
Objects component was not retained, so these differences are not dismissed as
formatting or attributed conclusively to inspection versus native serialization.
Whole-document object preservation remains unaccepted. Future targeted native
checks retain both component versions; do not recreate/delete the passing targets
just to renew evidence. See [deletion evidence](verification/editor-live-delete-2026-11-08.json).

## Current GUI library application

`live.trigger.create` reports context, preparation, application and total
milliseconds in `timingMs`. Single requests use the typed planner directly.
The current MCP session shares its CASC reader, and a cached Core trigger
library is reused only when the installed build metadata and the pinned SHA-256
match. An absent or damaged cache falls back to the installed game data.
Plain `kind: "text"` values in live creation are emitted as native `StringToText`
calls with an inline string argument. This keeps ordinary messages independent
of a separate localization resource. Explicit translated values still require
localized authoring. Native re-export remains part of application verification.

Game Link literals now use the same document's original Data lists, rather than
an empty generator workspace or a mirror of last-saved catalog XML. The adapter
temporarily selects the native catalog, All Data and raw-ID search, requires an
exact unique ID and source, then restores its owned filters. `live.trigger.catalog`
accepts up to 32 domain/ID references and an AI/Terrain/Triggers/Data window ID.
Pass `includeMissing=true` to survey a mixture of existing and proposed IDs
in one call. The result lists confirmed identities with their sources in
`references` and absent domain/ID pairs in `missing`. A missing ID requires
complete scans of the requested table with a stable row count across at least
two seconds. A stale header, unreadable list or ambiguous ID cannot authorize
creation. Trigger import always requires every referenced ID to resolve.
Loaded dependencies and committed unsaved local objects qualify. Pending XML,
inline edits, changed filters, unavailable native domain views and unresolved IDs
stop without dismissing input or submitting a trigger import.
An abandoned lookup expires after 30 seconds without a native lookup read.
The next lookup in the same frame restores the previous filters when the
expired request still owns them. Manual filter changes become the new baseline.

`live.trigger.create` binds only these verified identities to the existing typed
generator, including batch planning. It rechecks the live identities before native
Import Library; disappearance/source changes refuse as stale. No fake Data entries
or game assets are added to its component workspace. Evidence covers exact identity
and source, not effective field values, model playback, native compile or gameplay.
These checks do not provide an authoritative engine document/revision lock against
concurrent human edits. Catalog views not exposed by this English native Data UI
remain unsupported. The same-ID case is significant (`move` differs from `Move`).

The retained native check resolved Unit, Ability and Effect identities from loaded
dependencies and from newly committed, unsaved local XML. A generated GUI library
then retained those custom Unit/Effect initializers plus a native Marauder creation
action. Original re-export omitted redundant `ValueType.GameType` attributes; the
comparison now normalizes them only when the owning VariableType or exact Core
ParamDef independently establishes that same single domain. Wrong/unknown domains
still differ. Verification was recovered on the already imported library, without
replaying import. The saved archive changed and its original generated Galaxy
retained the library, custom initializers and Marauder creation. The Save receipt
remained unknown because the semantically committed Data XML still had its native
modified flag; Save was not replayed. Clean-document acknowledgement, native
compilation and game execution are not claimed by this check.

On 98745, MCP read the local Marine from the exact Data module and committed
two health fields through the original XML editor. After Save, MCP compared
the complete committed buffer with the stable saved Unit catalog before
acknowledging the retained XML modified flag. The saved revision can be used
with same-file revision history. Native Data `Undo Typing` is XML text history.

Use `live.data.list` on English x64 Editor 5.0.17.98745 to discover IDs before
reading or authoring a record. Supply the open archive, its window ID and the
dataspace domain (for example `Objective`). The tool can select the original
Data XML view. It reads map-local declarations, including committed changes
before Save. A manual uncommitted XML buffer blocks the view switch.

Optional `text` matches ID, XML type or parent, ignoring case. Results follow
declaration order. Each item reports its own type and domain, including mixed
dataspaces. An ID-less declaration has `id: null`. Inherited records from other
sources are outside this list. For another page, pass `nextOffset` as `offset`
and `catalogRevision` as `expectedRevision`, with the same window, domain and
filter. A changed revision requires a new first page. Listing creates no
writable snapshot and does not save the map.

A 98745 editor check compared 46 dataspaces in a mission map.
Twelve contained local records and 34 were empty. Adding two Objectives
increased the live count from one to three. Undo restored one, Redo restored
three, and the archive SHA-256 stayed the same throughout.

`live.data.read` accepts the current Terrain or Data window and resolves the
original Data module for that same document. Use `unit=Marine` for an existing
local Unit, or `domain=Weapon` with an exact `object` ID for an existing local
Weapon on 98745. A qualified Weapon edit changed the original Missile Turret's
range and saved it through the native XML commit path. The stable archive
comparison uses the corresponding catalog component before acknowledging a
saved buffer.

On 98745, use a domain from `anchorCatalogs` in `live.capabilities` with an
exact map-local ID in that catalog.
When the selected domain opens a different XML view, MCP can use a supported
saved catalog file to locate the owning dataspace. It then verifies the
requested entry in a fresh native XML read. For this case the response returns
the requested object as `requestedAnchor` and the selected local entry as
`anchor`. This lookup has been exercised after a native Save.

For mixed XML before Save, pass `dataspace` from `live.data.list` and the
item's own `domain` and `id` (as `object`) to `live.data.read`. For example,
an Effect declared in ObjectiveData.xml uses `domain=Effect dataspace=Objective`.
The snapshot reports the logical record as `anchor` and the XML file as
`component`. A missing or ambiguous record refuses the read. A confirmed
MCP group can also locate an unsaved foreign-domain record automatically.
Both routes verify the current native XML. For these snapshots,
`live.data.author` and `live.data.append_xml` enable native model verification
by default and register confirmed changes in Data group Undo and Redo.

A native 98745 mission-map check added a damage Effect in ObjectiveData.xml
and read its amount before Save. Changing 7 to 13, undoing and redoing
the edit, then saving kept the Effect in ObjectiveData.xml. Reconnecting
retained both history directions. Opening the saved test map in a fresh
editor also allowed discovery, editing and Undo with no earlier MCP journal.
A second foreign Effect appended through a dataspace snapshot disappeared
after Ctrl+Z and returned after Ctrl+Y. The first Effect retained its edited
amount throughout that keyboard check.

`live.data.create_unit` adds a standard `CUnit` directly through the 98745
Data Editor. Use the Terrain window ID, current archive SHA-256 and a unique `unit.id`,
`unit.name`, and `unit.race` (`Terran`, `Protoss`, `Zerg`, or `Neutral`).
The Data module checks both dependency and map-local IDs before Add and
confirms the new entry belongs to the current map. Committed unsaved changes
can stay in the document. Use the separate native Save for persistence.
The native Add uses the standard `CUnit` parent. Actor, custom parent, and
other catalog types require their own authoring steps.

`live.data.remove_unit` calls original Remove Unit on one exact map-local ID.
Supply the Terrain window ID, `id` and the current archive SHA-256. The tool
selects the map's own Data Source and verifies the row and its removal in the
original Unit catalog. An inherited Unit stays available from its dependency.
For standalone Add or Remove, pass `mode=native` and the returned `dataWindowId`
as `windowId` to `live.history`. Pass the same mode and the fresh `historyId`
to `live.undo` or `live.redo`. Resolve pending MCP Data group recovery before
using these native edits or stepping the original Data history.

The 98745 fixture verified native Undo and Redo for Add and Remove, rejected
removal of the dependency Marine, then recreated and removed the same local
ID before the first Save. Save retained neither the deleted Unit nor its name
key. All operations used the same open map in the original Editor process.

`live.data.attach_unit_ability` appends one loaded Ability to a map-local Unit
through original 98745 Modify Value. `live.data.detach_unit_ability` removes one
exact link. Supply the Terrain window ID, current archive SHA-256, `unit` ID and
`ability` ID. The tools read the full ordered list after commit. Repeating an
attachment or removing an absent link returns `unchanged`. Use the returned
Data window ID and `mode=native` for Undo and Redo, then Save separately.
The acceptance map created a Unit and a second Ability before Save, appended
to the populated list, removed its first and last links, and observed native
Undo and Redo for appending and removal. Save wrote both links in order to
`UnitData.xml` in the same editor process. The direct field tools support
plain ability IDs.

`live.data.create_damage_effect` creates a map-local `CEffectDamage` through
the original Add Effect dialog. Supply the clean current archive SHA-256,
`effect.id` and `effect.name`. The Editor checks the ID in All Data and
selects the standard Damage parent. Save separately. Use the resulting
map-local ID as an anchor for later field editing with `live.data.author`.

`live.data.create_entry` creates a targeted Ability (`CAbilEffectTarget`) or
a model Actor (`CActorModel`) through the original 98745 Add dialog. Supply
the current archive SHA-256 and `entry.type`, `entry.id`, and `entry.name`.
It checks All Data for a duplicate and confirms the local source after Add.
Use the returned `dataWindowId` to inspect and invoke native Add Object history.
The 98745 fixture verified Undo and Redo for each first entry before saving.
One original Save created `AbilData.xml` and `ActorData.xml` in the same frame.
An Add receipt with `unsavedAnchor=true` also lets `live.data.author_group`
use the new local ID in the same Data window before Save, even when its catalog
file is absent from the archive. This is available for the supported original
Unit, Damage Effect, Ability and Actor Add commands. The provider verifies
the exact native class and ID in the current XML. An unconfirmed Add cannot
supply an unsaved anchor.

Adding a linked ability to a Unit through a direct `UnitData.xml` reload ended
two 98745 editor sessions, before and after the original Save. Changes to a
Unit's `AbilArray` through that file are rejected before any group write.
The 98745 guard check left all four XML buffers unchanged before Save and
stopped the same group after Save in the same editor process.
Unit balance scalars remain available. The tested shared XML dataspace path
supports linked Unit abilities. Grouped Ability, Effect and Actor creation
uses the native catalogs before Save.
The 98745 fixture started without `AbilData.xml`, `EffectData.xml` and
`ActorData.xml`. The first Adds, MCP reconnect, linked configuration, Undo
and Redo all completed before the archive changed. Original Save retained
the three catalogs and linked fields, and MCP still offered group history.
In the game the saved ability dealt 13 damage and registered the exact Actor.
The Add actions and the subsequent configuration group have separate history.
In that frame a subsequent group wired the first Ability to the first Damage
Effect and the first Actor to the Effect's Start event. Group Undo and Redo
passed before Save. The saved files retained the links, damage amount and
Actor model. Original Save omitted the explicit `Kind=Spell` field while the
current XML view retained it. In this case MCP verified the same-process
Save receipt and exact live XML, then Undo and Redo passed after Save.
Another group attached the Ability to a test Unit in that same open map.
In the game the saved ability dealt 13 damage and the engine reported the
exact impact Actor. Its rendered appearance was not tested.

Existing in-memory Data authoring accepts `data apply operations='[...]'`
with the structured operations of `data.apply`. The selected XML snapshot
pins the target file. This supports operations such as adding Actor event
nodes with the normal XML writer.

To read a value before editing, pass `fields` with the anchor to
`live.data.read`. For example, read `RequiredCount` on an Objective or
`ObjectiveArray` and `Location` on a Map record. Each `declaredFields` result
contains the requested path and the exact field XML from the captured buffer.
A null XML value means the path has no local declaration. Dependency defaults
and inheritance require a separate effective-value lookup. The read accepts
up to 12 paths and 16 KiB of field XML. Indexed selectors such as
`CardLayouts[1].LayoutButtons` and zero-based ordinal selectors such as
`AbilArray[#1]` also work on pending typed XML.

`live.data.append_xml` adds 1–64 new entries in one `live.data.read` snapshot.
Start from an existing local catalog anchor. To create a linked group on 98745,
supply one `<Catalog>` with the new entries and set `verifyModel=true`.
The original catalog lists check for duplicate IDs before the commit and
confirm every new local object afterward. An existing modified XML buffer
blocks this grouped path.

Use the returned Data window for `live.history`, then `live.undo` or
`live.redo`. One native Undo removes the linked group. For group Redo on
98745, MCP reapplies the verified XML through the original Commit XML Changes
command in the same document. Save separately. Gameplay and effects on screen
require separate checks.

The 98745 acceptance fixture created a targeted Ability, a Damage Effect and
a model Actor triggered by that Effect. Native catalog readback verified all
three after creation and Redo and their absence after Undo. The archive hash
stayed fixed until native Save. After Save, the saved XML retained both
references, the open document had no pending XML, and the original Editor
load and full Galaxy compile passed on a private copy of that saved revision.
An additional live commit attached the ability to a test Unit. In the saved
test fixture, one native ability order completed and the enemy Supply Depot
went from 400 to 391 life. The engine reported a data-bound creation event for
the exact impact Actor ID. Screen visibility of the model was not checked.
The same grouped creation workflow also verified new Behavior, Upgrade and
Validator entries. All six records disappeared together after Undo, returned
together after Redo and were present in the saved catalog. This case verifies
creation and history for those catalog identities.

Use `live.data.author verifyModel=true` to apply a typed edit to existing
records in a clean snapshot and group those records in MCP history. The
receipt lists changed catalog IDs. It verifies the complete native XML and
local catalog identities before registering the group. For an edit, both MCP
history directions use the corresponding verified XML and the native Commit
XML Changes command. The 98745 test changed Ability range, Effect damage and
Actor scale together and read back all three fields after both directions.
Only the selected XML dataspace belongs to the group.
After the edited group was saved, one in-game cast lowered the target from 400
to 389 life and produced the exact impact Actor creation event again.

When a typed field introduces a reference outside the captured XML, Live Data
can confirm that exact domain and ID in the open document's original catalog.
It reports the observed source in `catalogReferences` and checks the same
source again before Commit. This lookup requires a clean XML buffer. Parent
class and inheritance checks still require their catalog definitions. The
98745 fixture replaced the impact Actor's model with `Marauder` from
`Liberty.SC2Mod`, grouped it with two numeric edits and verified Undo, Redo
and native Save. The saved ability then dealt 12 damage in the game and
produced the exact impact Actor creation event.

A separate 98745 test committed Effect damage in `EffectData.xml` and Weapon
range in `WeaponData.xml` with two Live Data calls. Both edits remained
readable in the same open document before the archive changed, and one native
Save persisted both files.

### Grouped Data catalogs in the open Editor

Use `live.data.author_group` for one MCP history action across distinct supported
standard catalog files. Supply the original open map and window, and one
existing map-local anchor with a compact Data script or add-only `<Catalog>`
XML for each file. The supplied order allows an Effect to be created before
a new Ability or Actor links to it.
The group checks every catalog before registering the transition. A rejected
inherited ID leaves the previous Undo and Redo history available. An uncertain
native commit retains its group recovery ID.

For a mixed dataspace, pass the row's `domain` and `id` (as `object`), together
with the `dataspace` from `live.data.list`, on that edit. For example, an
Effect inside ObjectiveData.xml uses `domain=Effect dataspace=Objective`.
Each edit can use its own script or add-only XML. Edits naming the same
dataspace share one staged buffer and one native commit. File order follows
first appearance and edit order within each file follows the request. A later
edit can address a record added earlier in that file. Each anchor must resolve
to exactly one matching domain and ID in the live or staged XML. This works
with committed, unsaved records, including files absent from the archive and
MCP history. A first-entry edit (`catalog=true`, no `object`) can start the
batch for its domain. Following edits naming that dataspace can refine the new
records before the first native commit.

To apply the version you reviewed, set each edit's `expectedFingerprint` to
the `fingerprint` from the list, read or group's preview. The preview returns
one `dataspaces` item per file with its domain, component path and fingerprint.
The fingerprint covers the complete XML buffer, including records omitted by
a list filter. A mismatch rejects the group before its first native write.
Use `catalogRevision` separately for list pagination.

A 98745 editor check interleaved four edits across ObjectiveData.xml and
MapData.xml. The group committed each file once. Ctrl+Z restored the prior
damage and objective count and removed the new Effect. Ctrl+Y restored all
three final values, including the damage set on the newly added Effect.
Native Save preserved those values in their original dataspaces. A separate
group created and refined the first entries in both AlertData.xml and
EffectData.xml. One Undo returned both catalogs to zero local entries.

To operate exclusively on the group stack, pass `mode=data_group` to
`live.history`, then pass the returned mode, Data window ID and history ID to
`live.undo` or `live.redo`. An unavailable group stack rejects the request.
With an existing `object`, `catalog=true` uses the full map-local Data Source
view for the domain's standard file. MCP verifies the complete live XML against
the retained history or saved file and checks that it contains the named object.
Supply `unitAbility` with the `unit` and `ability` IDs to attach an Ability
created by this group to an existing map-local Unit in its own `UnitData.xml`.
The original Modify Value command appends the new ID. Undo detaches the link
before removing the catalog entries. Redo restores the entries before attaching
the link. MCP verifies the complete ordered Unit ability list at each step.
Native Add Unit can supply the Unit before the first Save. Use a separate
operation for XML edits to `UnitData.xml`.
To create the Unit in the group as well, supply `createUnit` with `id`, `name`
and `race`. Its `id` must match `unitAbility.unit`. The group creates the Unit
through native Add Unit before applying XML, then attaches the Ability last.
Undo detaches the Ability, reverts the catalog changes and removes the stock
Unit through native Remove Unit. Redo recreates the same ID, name and race.
MCP verifies the local record, display name and ordered ability list before
removing a group-created Unit. An independent change to that Unit must be
undone before reversing its creation group.
In 98745, `Ctrl+Z` removed the new Unit, Ability, Effect and Actor before
Save, and `Ctrl+Y` recreated them. The original Save persisted the Unit's
name, race and link as well as all three catalogs. The same open document
also passed the Undo and Redo tools after Save. Recovery after an interrupted
verification observed the previously created Unit and finished the group
without submitting Add Unit again.
In 98745, one group created the three absent catalog files and attached the
new Ability to an unsaved Unit. The Undo and Redo tools moved the entire group
before and after native Save. The Data window's `Ctrl+Z` and `Ctrl+Y` also
moved the entire group after Save in the same process, including the Unit link.
A subsequent key cycle passed before saving a second group. Undo kept the
Unit's first ability in place, and Redo appended the new link again.
For an empty map-local catalog, use `catalog=true` with `domain` and add-only
`xml`. Omit `object`. `firstEntryCatalogs` in `live.capabilities` lists the
supported domain IDs. `anchorCatalogs` also includes existing Units.
The original XML view is bound to the map's own Data Source and must be empty
before preparation.

A 98745 group created the first Item Class, Item Container, Item, Loot,
Target Sort, Target Find and Kinetic entries in one open map. Ctrl+Z and Ctrl+Y
moved all seven entries, and native Save retained the Item's class and
container references, the Loot class and the tested targeting and rotation fields.
Another group created a Button, Hero, Hero Ability, Hero Statistic, Talent,
Talent Profile and Alert in the same map. It passed both shortcuts and native
Save. The saved Talent referenced the new Button, and the Hero Ability kept
its icon. The preceding group's seven files still matched their saved bytes.
A third group created the first Accumulator, Player Response, Data Collection,
Race and User Type entries. The same Editor session restored history after the
preceding Save, passed both shortcuts and saved all five files. A separate
anchored edit changed the existing Item Container's `ModelWidth` from 125 to
160 and saved that change in the same open map.

Campaign Data on 98745 also supports Army Category, Army Unit, Army Upgrade,
Bank Condition, Campaign, Character, Commander, Conversation, Conversation
State, Location, Map and Objective. A seven-catalog group linked an army
roster, location and objective to a mission record and referred to that record
from a bank condition. A five-catalog group added a conversation with a local
speaker. Both groups passed keyboard Undo, Redo and same-file Save. The
second Save preserved the first group's seven catalog files byte for byte.

For environment settings, use `Light`, `Camera`, `FoW`, `PhysicsMaterial`,
`TerrainTex`, `Texture` and `TextureSheet`. For example, create a
`CPhysicsMaterial` and use its ID as the `PhysicsMaterial` of a new
`CTerrainTex` in the same group. These operations edit catalog definitions.
Painting the texture on the map is a separate terrain operation.

On build 98745, native Save writes material friction, terrain texture height
scale and camera maximum distance with six decimal places. Live Data recognizes
exact zero padding for these fields when checking the saved group history.
Use integers from 0 through 3 for a fog-of-war record's `BlendSpeed`.
On a test map the editor serialized −1 as 0 and 4 as 3. For an explicit 2
it omitted the field. Live Data checks changed integer literals in both XML
forms during preview and before applying a script, an XML addition or a group.
In a group it checks the final staged value for each dataspace. An out-of-range
value identifies the offending record and leaves the previous Undo available.
A 98745 test rejected all three authoring paths. The rejected group also
contained a valid camera edit, and its maximum distance stayed at 44. Ctrl+Z
restored the preceding fog speed of 1, Ctrl+Y restored 3, and native Save
retained 3. Camera data, triggers, placed objects, MapInfo and terrain still
matched their original bytes.

A separate seven-catalog edit changed these settings together. Ctrl+Z and
Ctrl+Y restored the preceding and edited field values in the open editor.
Native Save retained the new lighting start time, camera distance, material
friction, terrain texture height scale, texture prefix and texture sheet row
count. It omitted the fog record's explicit `BlendSpeed=2` field. A new MCP
connection listed all seven records and found the group's Undo available.
A subsequent edit set `BlendSpeed=1`; native Save retained that value.
Eighteen other components matched their original bytes, including the river
catalog, terrain, placed objects and triggers.

Water remains outside the supported Live Data catalog list. On build 98745,
a test map already contained a local water record used by a river. The editor
accepted a second water record in a multi-catalog group, then exited during
Undo before MCP could confirm the Water XML readback. The saved map retained
its original hash.

This form records the first creations themselves in the group. Undo can
restore the empty views and Redo can recreate the entries without Add dialogs.
When a commit temporarily disables the Data frame with the original Activity
dialog, MCP retries readback in the same window and preserves pending recovery
if the expected XML cannot be confirmed.
The 98745 fixture verified that one Undo removed the first Ability, Effect and
Actor from the original Data catalog lists. One Redo restored all three.
The archive stayed unchanged until native Save, which wrote all three files.
The saved ability dealt 13 damage in the game and the engine reported its
exact impact Actor after a separate group attached the ability to a test Unit.

A four-file 98745 run created the first Damage Effect, Behavior, Validator
and Upgrade in separate catalogs in the same open map. One Ctrl+Z removed
all four local IDs and one Ctrl+Y restored them. Native Save wrote the four
files and retained the Behavior's periodic Effect, the Validator's Behavior
reference and the Upgrade's reference to the damage amount. `live.data.read`
then resolved each of the three new catalog anchors in the same Data window.
The next group edited the Behavior duration, the Validator count and the
Upgrade's damage increment in those files without reopening. One MCP Undo
and Redo moved all three edits. The next Save retained the changed values
and their references. The retained history accepts the original Save's
omission of the explicit `Target` default for this Validator class.

A separate 98745 run created the first `CWeaponLegacy` and `CButton` in the
same group as a Damage Effect and a targeted Ability. The Weapon and Ability
used the Damage Effect, and the Ability used the new Button face. Ctrl+Z and
Ctrl+Y moved all four records before Save. The next group changed the Weapon
range from 6 to 7 and replaced the Button icon. Undo, Redo and a second native
Save retained the edited values and links in the same original document.

On 98745, MCP created a Model inheriting the dependency Marine Model together
with a new Damage Effect and an Actor that referenced both. The map initially
had no local files for those three catalogs. Ctrl+Z removed all three local IDs
and Ctrl+Y restored them. Native Save retained the Model parent and the Actor
references, and `live.data.read` resolved the local Model in the same document.

A five-file group created the first Effect, Model, Button, Ability and Actor
in one MCP operation. Ctrl+Z removed all five local entries and Ctrl+Y restored
them in the same Data window. Native Save retained the Ability's Effect and
Button links, the Model parent and the Actor's Model and Effect references.

A separate 98745 group created the first entries in Effect, Upgrade,
Requirement Node, Requirement and Ability. The Ability command's
`Requirements` field referred to the map-local Requirement, which used a
`CRequirementCountUpgrade` node to check for the completed Upgrade. Ctrl+Z
removed every entry and Ctrl+Y restored all five in the original Data window.
Native Save retained the link at each step and both requirement catalogs could
be read again in the original document.
An owned game fixture derived from that Save added test units and a normal
Research command. The Ability command was disabled before research and
the target stayed at 400 life. After research the command became available
and reduced the target's life to 385, including the Upgrade's damage bonus.

A four-catalog 98745 group created the first local entries in Mover,
Footprint, Sound and Turret. Ctrl+Z removed all four entries and Ctrl+Y
restored them in the original Data window while the archive stayed unchanged.
Native Save wrote all four catalogs and preserved the Mover phase, the Footprint
and Sound parents, and their edited fields. It compacted the Mover phase and
Footprint shape into attributes and stored the requested Turret yaw rate of 64
as 63.9843. MCP recognized those Save rewrites in the same open document and
the previous group remained in history when a second edit requested a yaw rate
of 72. Both shortcuts moved that edit. MCP recovered the interrupted Save
receipt from the verified archive without repeating Save. A third edit requested
65 and the next Save confirmed the stored 64.8632, acknowledged the original
XML buffer and retained all three groups.

The same build also applied `CardLayouts[0].LayoutButtons[0]` to a new native
Unit with a linked Ability. The command card retained its Button face and
Ability command through MCP Undo and Redo. Native Save writes the first
layout and button without their explicit zero indices. MCP recognizes that
form when confirming Save or recovering its receipt, with other card values
and catalog content checked against the saved archive.
For a new Unit that should inherit a working stock configuration, the
verified group set its parent to `Marine` with `object.setParent`, removed its
redundant local `Race` with `field.remove`, and suppressed the inherited weapon
with a removed `WeaponArray[0]` entry. Ctrl+Z and Ctrl+Y moved those Unit edits
together. Native Save retained the parent, the linked Ability and the command
card. In the owned game, the visible command cell accepted a native click and
entered target selection. A separate normal order for the same Ability reduced
the target's life from 400 to 388.

`apply=false` prepares every candidate. `apply=true` applies the verified
edits through the original XML controls while holding one process lease.
Use the returned Data window for `live.history`, `live.undo` and `live.redo`.
The history retains up to 32 consecutive Data groups in the same window,
including across MCP reconnects. A successful new group after Undo replaces
the redo branch. Rolling back an interrupted new group preserves that branch.
To use Ctrl+Z and Ctrl+Y from that Data window on 98745, call
`live.data.shortcuts` with `action=start`, the archive, and the Data `windowId`.
Keep the MCP connection open. `action=status` reports a pending or completed
step, and `action=stop` releases the binding. Each captured shortcut checks
the bound group against fresh native XML and uses the same history step as
the MCP commands. Original text fields and pending manual XML keep their
native keyboard handling. Save separately.
`live.data.author` and `live.data.append_xml` with `verifyModel=true` join the
same history when the physical catalog file can be confirmed. They return a
group ID and the Undo and Redo depths. Commits without model verification use
the original single-file history.
Save remains separate. After a Save the history remains available when all
affected archived files match the verified position in the history. When a
confirmed Save from the same Editor process rewrites the catalog, history can
continue if the original live XML still matches exactly and every saved XML
difference matches a supported rewrite. `savedCatalogOmissions` names files
with simple scalar omissions. `savedCommandCardNormalizations` names files
where Save expanded one explicitly indexed command on a Unit's first card
into unchanged command fields preceded by default empty buttons.
`savedCatalogFieldNormalizations` names files where Save compacted the driver,
gravity and flight time of a single `CMoverMissile` phase or the radius of a
`CFootprint` shape. It also names files where Save serialized a whole-degree
`CTurret` yaw rate from 0 to 359 on its fixed-angle grid. The
archived angle must match that grid step at the editor's decimal precision.
For `CAlert.Fade`, the saved six-digit fraction must represent the exact
original decimal value.
MCP uses the same field comparison to acknowledge a saved, tool-owned grouped
XML buffer. The original XML fingerprint must still match at acknowledgement.

A 98745 fixture verified one history containing a standalone damage change,
a two-file damage and range group, and a standalone ability addition. Three
MCP Undo calls and three Redo calls moved the changes in order, through an
intermediate native Save and MCP reconnect. Switching catalogs for readback
preserved the history and required exact ownership of the committed buffer.

If a native acknowledgement is interrupted, `live.history` returns the pending
group ID. Call `live.data.group_recover` with that ID and `restore=before` or
`restore=after`. The provider verifies the current XML and catalog identities
and submits only the changes still needed. Unrecognized or pending manual XML
blocks recovery. Interrupted groups report the phase, affected component when
known, and native operation state when the bridge reports a timeout. State
`0` means the request was waiting to enter the editor and `1` means it entered
the native handler. Use recovery to observe the current state before retrying
any part of the group. The 98745 fixture verified grouped Undo and Redo for the
Effect and Weapon files before and after original Save. This is MCP history
over the native commits.
Another 98745 run created a targeted Ability, a Damage Effect and an impact
Actor in separate `AbilData.xml`, `EffectData.xml` and `ActorData.xml`
files in the same open map. One MCP Undo removed all three native identities,
one Redo restored them, and original Save retained both Effect references in
their respective files.
A test Unit later used this saved three-file ability in the game. The target
went from 400 to 383 life, and the engine reported creation of the exact
impact Actor. The appearance of that Actor on screen remains unverified.

A separate automated Ctrl+Z and Ctrl+Y run started with all three files
absent. Undo removed the three exact local identities. Redo restored them
before the first Save wrote the files in the same editor process and map window.
The keyboard cycle also passed after Save in the same Data window, with the
saved archive staying byte-identical throughout both history steps.

The 98745 balance fixture applied two groups to the same Effect and Weapon
files. After Undo of the second group it saved the intermediate values and
reconnected MCP. The first group could then be undone, and both groups could
be redone in order. The original Editor window remained open for every step.

A 98745 hero fixture added a Unit, its Actor, a targeted Ability, a timed
Behavior and its Effects to an existing shared XML dataspace in the current
map. The original Data model confirmed the new identities. One MCP Undo
removed the hero and Behavior, one Redo restored the complete group, and
the original Editor saved it without reopening the map. In the game, the
saved hero moved and cast the new ability. Its timed Behavior dealt seven
damage once per game second for three ticks. The engine reported the exact
impact Actor. The captured frame did not establish its appearance.
Another run saved the hero first, then used the retained MCP history in the
same Data window. Undo removed the linked records, and Redo restored their
original identities. Both steps left the archive unchanged until another
native Save. The first Save rewrote the button array and omitted two simple
fields, which were reported in the history receipt.

An isolated 98745 test saved and played the same hero across `UnitData.xml`,
`AbilData.xml`, `EffectData.xml` and `ActorData.xml`. Repeated tests also
exposed editor exits when direct XML added, removed or restored the Unit ID.
MCP rejects those identity changes before any group file changes. Use a
verified shared XML dataspace for a linked hero, or the original Add Unit
for standalone creation. Existing Unit fields remain editable.

A grouped edit may name an object by its catalog domain even when a different
catalog file contains it. For example, `domain=Unit` and `object=LiveFieldWarden`
select the map's `EffectData.xml` in this fixture. Use a class-qualified script
selector such as `id=CUnit:LiveFieldWarden` when the actor shares that ID.
The provider resolves the physical file from the verified current group history
or the saved catalog, then confirms both identities in the original XML view.
One group accepts a physical file once, including when two anchors refer to it.
The 98745 fixture verified a hero LifeMax edit through Undo, Redo and original
Save. It also created a new Ability and edited its range by ID before any Save.

### Create a GUI system in one call

For new self-contained GUI systems prefer `live.trigger.create`. Pass
`trigger` with its `name`, optional `folder`, and separate `events`,
`conditions`, and `actions` lists. Each list entry has a `function` and
optional typed `args` and `children`. Pass `definitions` to create reusable
GUI functions, conditions, actions, or events in the same new library.
You can create definitions by themselves or call them from a trigger in the
same request. The full inline `plan` (one typed request or a batch) is also
available. Use `live.trigger.patch` for several coordinated edits to existing
triggers, or an individual tool for a precisely targeted change.

Set `groupHistory: true` to use MCP-managed shortcuts for the new library.
Keep the Trigger Editor and MCP session open and check that
`groupedHistory.status` is `armed`. One Ctrl+Z removes the library through
the original Undo command. One Ctrl+Y imports the exact verified library
again. `live.trigger.patch_history` reports when each step is verified.
The shortcut binding ends on intervening editor input or an unverified
state. Use File > Save separately when the changes are ready.

On Editor 5.0.17.98745, stock redo restored the library to `Triggers` while
the subsequent native Save retained the previous `MapScript.galaxy` and
`TriggerStrings.txt`. In this case, `live.document.save` reports
`triggerArtifacts.status: incomplete` even though the archive was written.
The receipt checks the newly saved library's Galaxy initializer and enUS
name.

```json
{
  "archive": "Current.SC2Map",
  "windowId": "123",
  "name": "Round Setup",
  "groupHistory": true,
  "trigger": {
    "name": "InitializeRound",
    "folder": "MAIN",
    "events": [{ "function": "TriggerAddEventMapInit" }],
    "conditions": [{ "function": "custom:CanStart" }],
    "actions": [{
      "function": "PlayerModifyPropertyInt",
      "args": {
        "p": { "kind": "literal", "type": "int", "value": 1 },
        "prop": { "kind": "preset", "name": "Minerals" },
        "operation": { "kind": "preset", "name": "Add" },
        "val": { "kind": "call", "function": "custom:RewardAmount" }
      }
    }]
  },
  "definitions": [
    { "name": "CanStart", "kind": "Condition", "returns": { "kind": "literal", "type": "bool", "value": true } },
    { "name": "RewardAmount", "kind": "Function", "returnType": { "type": "int" }, "returns": { "kind": "literal", "type": "int", "value": 25 } }
  ]
}
```

The tool accepts the current
AI, Terrain or Triggers window, resolves the same process/document's Trigger
Editor, and opens that native module when necessary. Existing unsaved work and
the open AI panel do not require an advance Save. Genuine blocked native dialogs
still refuse without dismissing user input. No external plan file, workspace
change, map copy or reopen is needed.

For periodic mineral income, use a single compact command:

```text
live trigger.income archive="K:/Maps/Current.SC2Map" windowId=<current-window> player=1 every=5 amount=100 name="Mineral Income"
```

The recipe uses the shared typed generator for a game-time periodic event and
an Add Minerals action. It does not save implicitly. For requested same-file
saving, follow with `live.document.status` and `live.document.save` using the
returned archive hash. Preserve `planId` and verification status on uncertain
results; never repeat an import to recover missing acknowledgement.

On 98745, native library import and re-export verified the GUI rows for an
income event every two seconds and an action adding 25 minerals. The same
Editor process saved the map with the compiled Galaxy calls. On the exact
saved archive, original game job `2416ed0d-ff19-4df4-9040-bc79be34a285`
reported 100 minerals for player 1 at 9.75 seconds.

The separate staged workflow uses the exact current **Triggers** window from
`live.windows`. `live.trigger.inspect` reads bounded original root labels.
`live.trigger.prepare archive=... windowId=... name="Round system"
planFile=plans/rounds.json` (or inline `plan`) reuses `trigger.plan_file`, `trigger.apply` and
`trigger.save` in a tool-owned component workspace. The saved plan contains one
existing typed GUI request or a batch, with no new map archive. Its generated
folders, events, actions, functions and variables remain ordinary editable GUI.

`live.trigger.apply planId=...` consumes the prepared library before native
submission, invokes the original Import Library file dialog and re-exports the
uniquely named new library. The native import file is SHA-256 checked and held
read-only while the original command runs. Only the tool-owned unchanged dialog
may be submitted/cancelled. User dialogs and manual input remain protected.

The library transfer embeds English display names. Currently only self-contained
root graphs and implicit `Ntve` references qualify; custom script, map-instance
references, translated strings and other localization forms refuse before import.
This adds a new native library; it does not replace existing map-root or library
graphs. The existing graph compiler/converter remains the generator, not a second
trigger implementation inside the live adapter.

The Editor reorders element definitions and unique scalar metadata on export.
Verification normalizes those known changes while retaining executable reference
list order, IDs, all field values and meaningful literal whitespace. The initial
native receipt retained `verification_failed`; `live.trigger.verify` checked the
same already-imported library after the comparison correction. Import was not
replayed. This recovery tool selects and exports a named current library against
a saved expected component file without changing map content.

The qualification imported two GUI triggers, a shared integer, native map-init
and periodic events, assignment and arithmetic into real `MAIN`/`GAMEPLAY`
folders. Original re-export matched, then `live.document.save` saved the same
open fixture archive. Native compilation, game execution and arbitrary existing
graph edits are separate requirements. See the
[GUI library evidence](verification/editor-live-gui-library-2026-11-08.json).

## Current UI layout application

Use the current archive, layout name and corresponding **UI** or **Terrain**
window with `live.ui.create`. MCP opens the original UI module for that document
when necessary, then uses its Add Layout command. This
native command opens its name dialog asynchronously. Its token/input guard stays
alive across that deferred opening, protects early manual input, and releases
only its own hooks after closure. Unknown submissions never replay. Existing
layout names refuse before creation.

`live.ui.remove` uses the original Remove Layout command on one saved
map-local layout. Pass the exact layout name and current archive SHA-256 from
`live.document.status`. It requires a clean editing session, verifies the
remaining layout roots and leaves Save separate. The original Remove Layout
command has no native Ctrl+Z/Ctrl+Y. A confirmed `live.document.save` returns a
`revisionId` for `live.undo` and `live.redo` in `same_file_refresh` mode, which
restore the corresponding saved archive at the same path.
In the 98745 fixture, Save removed the selected file and its DescIndex entry,
updated the layout version and document header, and kept all other component
bytes unchanged.

`live.ui.rename` uses the original Rename Layout command on one saved
map-local layout. Pass `layout`, an unused `name`, and the current archive
SHA-256 from `live.document.status`. The clean-editor guard and the original
name in the dialog pin the selected file. Readback checks the new root and its
unchanged XML. Save separately to persist the file name and DescIndex entry.
Stored revision history also covers this operation. References from other
layouts or map components require separate verification.

`live.ui.read` snapshots the current layout XML, including pending typed content.
It selects the map-only source filter or another layout only if that preserves
manual XML. An already selected pending buffer is captured without moving focus
or selecting the tree again. Whole-buffer, archive, window and process guards
apply before `live.ui.author` writes once. `live.ui.release` drops unused tokens.

`live.ui.author` reuses the existing UI writer/schema/transaction engine. Omit
`file=` inside this scope. `apply=false` prepares; `apply=true` submits the
candidate to the original XML editor. Ordinary commands are concise:

```text
ui frame type=Frame name=Panel width=360 height=100 left=48 top=48
ui frame type=Label name=Status parentPath=Panel width=340 height=40
ui property framePath=Panel/Status property=Visible value=true
ui anchor framePath=Panel/Status side=Top pos=Min offset=8
ui remove framePath=Panel/Status
```

Advanced typed operations use `ui.apply operations=...` with the existing
operation schema, including clone, state-group and animation operations.
Adjacent compatible commands coalesce up to 100 operations into one original
atomic `ui.apply` and one component save. Result references, explicit source
guards, command-scoped aliases and alias paths retain their boundaries. Invalid
groups leave no earlier partial UI candidate saved. Additional component files
refuse before a native XML write. The common layout writer now expands native
self-closing `<Desc/>`/`<Frame .../>` containers by replacing only their own span;
it preserves unrelated attributes, comments and sibling bytes.

A `buffer_applied` result proves native XML readback, not rendered appearance or
full native model acceptance. Native File > Save flushes the UI model. The
qualification then checked the saved registered layout against the prepared XML
and inspected its native Frame/Label tree. Original Add Layout created the
`DescIndex.SC2Layout` Include without an offline archive edit. Fifty further
distinct frame operations used one typed UI group and persisted to the same map;
existing Objects and Triggers remained byte-equivalent. The work used one Editor,
with no application-time map copy/reopen. See the
[UI evidence](verification/editor-live-ui-2026-11-08.json).

Current bounds: 1 MiB per XML buffer, four 10-minute snapshots, 128 local layout
roots and ASCII layout names up to 80 characters. Linked Text, styles and imports
remain unsupported in the same batch; native visuals/gameplay remain separate.

## Current localized Text application

`live.text.locale` reads the active locale and the available locale codes from
the original **Map → Locale** menu. To switch the active locale of the open
document, pass `select={locale: "ruRU", expectedActive: "enUS"}` using the
value returned by the read. The switch requires a clean map and uses the
original menu command. MCP verifies the active locale, the same native window
and the unchanged archive hash. A pending text operation can be verified before
switching the UI to another locale. On 98745, switching from `ruRU` to `enUS`
and back retained the native Remove Text history and its Undo restored the
original Russian value.

Use the current **Terrain** or **Text** window and an existing locale with
`live.text.read`. It finds the same document's original Text window and
exports original local text, including GUI names/hotkeys, without saving the map.
`live.text.author` runs the existing Text writer in a component workspace. Compact
`text set key=DocInfo/Name value="Map title"` defaults to the captured locale;
`table=TriggerStrings` or `table=GameHotkeys` chooses another native text table.
Literal value whitespace, rich text and other tables are preserved. The merge
import accepts one locale's text edits. Use `live.text.remove` for a native
single-key removal.

`apply=true` returns **import_submitted**, not verified text. The original
locale exporter continues to read its previous cache until original File > Save.
Repeating import against that cache can overwrite pending work. The adapter
therefore reserves a bounded shared pending record before submission. It blocks
further Text snapshots/writes across MCP sessions, retaining unknown outcomes.
After an explicitly requested `live.document.save`, call `live.text.verify` with
the returned `pendingId`. It compares a fresh native export, checks the same
clean changed archive and resolves the guard without replaying import. A
conflicting manual result remains `verification_failed`; it is not normalized
into success. Component source bytes and exact owned parent/child file dialogs
are guarded, including their locale checkboxes and deferred transitions.
A refused locale choice closes the owned dialog when its original fingerprint
still matches. On 98745, an export request for an unavailable locale was
followed by successful English and Russian exports from the same document.

Native qualification changed a map name, GUI trigger name and hotkey, plus a
second locale, then confirmed actual saved text tables. A further clean-document
case checked dirty-state transition, same-file Save, cross-session pending guard
and native re-export. Objects, GUI graph and existing UI layout stayed
byte-equivalent. No application-time map copy or reopen occurred. Unreferenced
strings absent from native export, visual rendering and gameplay remain outside
this evidence. See [Text evidence](verification/editor-live-text-2026-11-08.json).

On 98745, MCP changed the English `DocInfo/Name` to `Kestrel Relay Live` and
verified both native re-export and the saved text table. The saved-history
Undo and Redo restored the complete exact archive on its original path in the
same frame. A separate duplicate trigger parameter key was discarded from its
non-owning table by the original serializer and returned a verification failure.

### Create a map-local text key

Use `live.text.create` in a clean saved map, with its current archive hash
from `live.document.status` and the active locale. Pass a name such as
`Mission/Arrival` and a single-line value. The original Text Editor creates
the entry and its `DOCSTR_Mission/Arrival` ID. The adapter verifies the inline
ID and guards the submission with the usual Text pending record.

A `groupedHistory: true` receipt enables one Ctrl+Z to remove the newly added
entry and one Ctrl+Y to restore its ID and value while the original Text list
and its creation selection remain active. `live.history` with `mode: "native"`
shows the same creation step for `live.undo` and `live.redo`. An intervening
edit or a change of window or selection returns control to the stock history.
When the value is the original `Insert Text` placeholder, the Editor records
only Add and Change ID. The receipt returns `groupedHistory: false` and those
two actions remain individually available.

Use native File > Save, then verify the complete locale export with
`live.text.verify` and the returned `pendingId`.

### Edit a map-local text value

Use `live.text.set` with the exact key, including `DOCSTR_`, the active locale,
the clean archive hash, and a single-line literal value. MCP selects the exact
row and edits the original Text Entry control. An identical value returns
`unchanged`. The native history can undo and redo the edit from the Text list.

Use native File > Save followed by `live.text.verify` with the returned
`pendingId`. Verification checks the saved active `GameStrings.txt` and the
other locales' text files alongside the original locale export.

### Remove a map-local text key

Use `live.text.remove` with the exact key, including `DOCSTR_`, the active
locale, and the clean current archive hash from `live.document.status`. The
adapter checks the full native ID before submitting **Data → Remove Text**.
It confirms the row disappeared and the original **Undo Remove Text Item**
action is available. Removing a key with several translations removes the active
locale's value. The other locales keep their own values.

Ctrl+Z restores the row and Ctrl+Y removes it again in the Text list. Use
native File > Save followed by `live.text.verify` with the returned `pendingId`
to compare the complete locale export with the original export minus that key.
Verification also checks the active `GameStrings.txt` in the archive and compares
the saved text files in the other locales by content hash.
On 98745, `live.undo` with native history also restored the original ID and
Unicode value after the deletion had been saved in the same open document.

### Map-local font styles

Use `live.text.style_create` with the open map, a new style `id`, and the saved
map's `expectedSha256`. Optionally give an exact `template` ID from the native
Style Properties dialog. Omitting it selects **(None)**. Once MCP finds the
new style in the map's Font Styles list, the result is `created`. The native
**Add Font Style** action supports Ctrl+Z and Ctrl+Y. Use Save separately to
persist the new style, then read or edit it with `live.text.style`. Saving the
first style also creates the map's own `FontStyles.SC2Style` component.

Use `live.text.style` with the archive, a window ID for the same document, and
the exact saved style `id`. It selects the original Font Styles tab, the current
map's Data Source and the matching row. The read returns numeric `fields`,
RGB `colors`, the native list `choices`, the style `flags`, whether each
supports editing, and the fingerprints.

To edit, pass `change={property,value,expectedSha256,expectedStyleHash}` using
the fingerprints from the read. `height`, `shadowOffset` and `outlineWidth`
take numbers. Colors use six RGB hex digits without a prefix. Pick either end
of the text, disabled, highlight, hotkey or hyperlink gradient, such as
`textColorStart` or `textColorEnd`. `glowColor` has one swatch. Each color
change uses the native **Color** dialog and verifies the resulting swatch.

For `font`, `horizontalJustify` or `verticalJustify`, pass the exact string from
that control's `options`. Use a boolean for a flag such as `bold`, `italic`,
`outline` or `shadow`. The native Editor applies any relationships between
hinting flags. Read the style again after Save to see the resulting state.

Use a clean saved document with the standard map stylesheet. The adapter checks
the saved ID against the native source and selection because the 98745 list can
abbreviate names. Save through the original **File → Save** command to persist
the edit. The Editor can write resolved style values into the map on Save.

## Preview a cutscene in the open document

Use `live.cutscene.preview` with `action="open"` to open the original Cutscenes
module from the current map. With the module already open, `action="inspect"`
reads its scene name, active camera, displayed time in milliseconds and bounded
scene and timeline trees. The `playing` field reflects the stock preview
button and is `null` when its state is unavailable. Supply the returned `scene` and `timeMs` as
`expectedScene` and `expectedTimeMs` with `next_frame`, `previous_frame` or
`restart`. A changed scene or preview time requires reading again.

Use `play` or `pause` with the exact `expectedScene` to set playback in the
open timeline. A repeat request returns `unchanged` if the preview already has
the requested state. In the Editor `5.0.17.98745` fixture, Play advanced the
scene clock and Pause kept it at the same time across successive reads.
The map archive hash stayed the same throughout.

For `action="speed"`, read `playbackSpeed` from the active preview and pass
it as `expectedSpeed` with `expectedScene` and `expectedSha256`. Use
`speedCommand=increase|decrease` for one stock 0.01× step, or
`slower|slow|normal|fast|faster` for the Game Speed presets from 0.60× through
1.40×. The result verifies both the displayed multiplier and the checked preset.
This changes playback state without changing the saved scene or map.

For `action="seek"`, pause the preview and supply `targetTimeMs` along with
`expectedScene` and `expectedTimeMs`. The Editor's GUI thread runs the original
frame commands and confirms each step on its clock. MCP reports `timeMs` and
`framesMoved` when the preview reaches within 20 ms of the target. A request can
return `partial` with a verified intermediate time at 150 frames or 27 seconds.
Read the preview before continuing from that time. Starting playback manually
interrupts an active seek. Inspect the preview after an `unknown` result.

An `opening` or `unknown` result means the command was issued. Inspect the
same module before taking another action. Scene editing and saving are separate
operations.

Set `action="activate"` and give the exact `scene` label from **Document Files**
to make that scene active. The command can open the Cutscenes module first.
It verifies the selected document scene and the new timeline in the same window.
If the module first returns `opening`, wait for `inspect` to show the scene tree
before requesting activation. An `unknown` result requires reading the active
scene before deciding whether to issue another command.

## Read the native XML of an open cutscene

Activate and pause a scene under **Document Files**. Call `live.cutscene.export`
with `expectedScene`, `expectedTimelineFingerprint` and `expectedSha256`
from `live.cutscene.preview`. `source` contains the Editor's exported XML,
including unsaved changes and property keys. `sceneSha256` hashes that export.
An export is bounded to 1 MiB. The map archive stays open for subsequent edits
and Save.

The original **File > Export > Export Cutscene** handler writes into a private
transfer directory using the active scene's filename. The Editor can change
the active scene caption when exporting with a different basename.

In Editor 98745, Export returned an unsaved model rename, a static height
offset value and the initial Blend To Terrain key while the preview stayed
at 0.99 seconds. Ctrl+Z and Ctrl+Y reverted and reapplied the rename. The
original Save persisted it in the document scene. A separate export also
returned a valid empty scene.

## Create a named scene in the open map

Read `live.cutscene.preview` and pass `sceneTree.fingerprint`
and `sha256` as `expectedSceneTreeFingerprint` and `expectedSha256` to
`live.cutscene.create`. Supply a new `name` with up to 64 characters. Begin
with an ASCII letter and use letters, digits, spaces, hyphens or underscores.
The original **Add Cutscene** handler creates the document scene. The original
timeline editor names it and MCP verifies that this is the active scene.

`created` leaves the new scene in memory until a separate `live.document.save`.
`draft_created` returns the Editor's generated name if naming could not finish.
Inspect a draft or an `unknown` result before taking another action. A repeated
request with a stale scene tree is rejected.
Undo for the combined creation and initial naming operation remains open.

In the Editor 98745 fixture, two new scenes were created before one Save in
a map without a cuts component. The archive contained both scene files and
the Editor's cuts registration. Objects, Triggers and MapInfo matched the
original bytes.

## Read or change actor flags

`live.cutscene.actor_flag` reads or sets one Boolean on a uniquely named
top-level model in the open document scene. Pass the actor label as `node`,
then `flag=enabled|locked|followTerrain` and the current scene, timeline
fingerprint and archive SHA-256 from `live.cutscene.preview`. Omit `value` to
read. Setting the current value returns `unchanged`.

The original actor menu determines the values. Lock inspection requires the
visible Properties pane to verify the model, and a locked actor exposes its
lock command in a reduced menu. Unlock it before changing its other flags.
On Editor 98745, Ctrl+Z and Ctrl+Y reverted and reapplied `enabled` and
`locked`. Disabling the model also disabled its child animation layer.
**Toggle Follow Terrain** changes `blendToTerrain` and produced no Undo entry
in the native test. Set the previous Boolean explicitly to restore it. Save
the active map separately to persist the flags.

## Add a named animation layer to a live model

`live.cutscene.animation_layer_add` uses the original actor **Add Animation
Layer** command. Pass a top-level actor label as `actor` and an unused sibling
name as `layerName`. Include `expectedScene`, `expectedTimelineFingerprint`
and `expectedSha256` from `live.cutscene.preview action=inspect`. MCP checks
the new layer under the requested actor and compares the remaining timeline.
Save separately. Inspect a `layer_created` or `unknown` result before another
mutation. The editor can seed the layer with the model's default animation.
On the 98745 Marine fixture it added a looping Stand block. Naming the layer
and adding it are separate native Undo/Redo steps.

## Add a property track to a live model

Use `live.cutscene.property_layer_add` with the exact top-level `actor`, the
original **Add Property Layer** menu label as `property` and the current
scene, timeline fingerprint and archive SHA-256 from `live.cutscene.preview`.
For `property="Object - Blend To Terrain"`, the Editor inserts **Property -
Blend To Terrain** beneath the actor. The tool verifies the new branch and
the order of the existing timeline rows. The native export includes the
default property key at time zero. Save separately
and inspect an `unknown` result before another edit.

In Editor 98745, Save persisted two **Blend To Terrain** tracks under
different models and a **Height Offset** track under the second model.
Ctrl+Z and Ctrl+Y removed and restored the second model's tracks. The first
addition just after scene activation had no available Undo entry. Check
`live.history` in the Cutscenes window before issuing a history command.

## Open the editor for an existing property curve

Use `live.cutscene.curve_open` with the exact top-level model `actor` and
the displayed property `layer`. Supply `expectedScene`,
`expectedTimelineFingerprint` and `expectedSha256` from
`live.cutscene.preview`. Keep the native **Properties** pane visible to verify
the selection. The stock **Curve Editor** opens on that track and the tool
returns `curveWindowId`. A repeat request returns `already_open` while the
same track is selected. An open Curve Editor on a different selection needs
to be closed before opening the requested track. Native key editing is a
separate capability.

In Editor 98745, **Property - Blend To Terrain** opened under each of two
different models with that layer name. A repeat reused the existing window.
The saved map SHA-256 stayed the same throughout.

## Add a stock node to the live Cutscenes timeline

Activate the scene under **Document Files** and read it with
`live.cutscene.preview action=inspect`. Pass `scene`, `timeline.fingerprint`
and `sha256` as `expectedScene`, `expectedTimelineFingerprint` and
`expectedSha256` to `live.cutscene.node_add`.

Select one `kind` per call. Supported kinds are `game_camera`,
`target_camera`, `director`, `path`, `fog`, `render_to_target` and
`halo_controller`. Lighting kinds are `omni_light`, `spot_light` and
`environment_light`. The other kinds are `folder`, `text`, and `sound_group`.
The original **Object > Add Node** command adds the node under the scene root
with the Editor defaults. The tool verifies that the new node is
selected and that the previous bounded timeline still has the same rows.

Use the returned Cutscenes `windowId` for `live.history mode=native`. Use a
fresh read after each edit or history step. Save the current map separately
with `live.document.save`. An `unknown` result requires inspecting the current
scene before deciding what to do next.

Editor 98745 fixtures verified native Ctrl+Z and Ctrl+Y in two sequences of
seven and three additions. Save wrote the expected node classes to the active
scene, including distinct Omni and Spot light types. A third fixture created
a sound group, a text node and a folder. The original Editor can narrow the
timeline to a new node after Redo. Use `live.cutscene.preview action=activate`
with the current scene to restore its full timeline. Native keyboard shortcuts
and MCP history both restored the three insertions. The other scene, Objects,
Triggers and MapInfo matched the original bytes in each fixture.

## Add a model from the live Cutscenes palette

Activate a scene under **Document Files** and keep the **Models** palette
visible. Read the timeline with `live.cutscene.preview action=inspect`. Call
`live.cutscene.model_add` with the exact displayed `model` label and the
returned `scene`, `timeline.fingerprint` and `sha256` as `expectedScene`,
`expectedTimelineFingerprint` and `expectedSha256`.

MCP filters the original palette, selects the matched model, and runs its
**Add** button with the scene root selected. It verifies the new model subtree
and keeps the palette filter visible. If it returns `model_choices`, choose
one of the returned `catalogPaths` and pass that array as `catalogPath`. The
model and its animation layer use the original Editor defaults. Save the map
separately after the insertion.

In the 98745 fixture, `Marine` and `Marine Corpse` each added an actor and its
animation layer. Native Ctrl+Z and Ctrl+Y removed and restored both actors.
Save wrote the links `Marine` and `MarineCorpse` to the scene and preserved
the other scene, Objects, Triggers and MapInfo. A separate run inserted the
same model twice and returned `model_not_found` for an absent label.

## Add a sound from the live Cutscenes palette

Activate a scene under **Document Files** and read it with
`live.cutscene.preview action=inspect`. Call `live.cutscene.sound_add` with the
exact displayed `sound` label, `expectedScene`,
`expectedTimelineFingerprint` and `expectedSha256`. MCP selects the original
**Sounds** tab, filters the palette and activates **Add** at the scene root.

For `sound_choices`, supply one of the returned `catalogPaths` as
`catalogPath`. An absent label returns `sound_not_found`. The insertion
uses the Editor's default timing and sound settings. When a clip extends the
scene, the Editor can also extend existing blocks locked to the scene end.
Use a fresh timeline read before further edits and save the map separately.

In Editor 98745, `Marine02_Fidget` and `Marine02_Talk` were added, undone and
restored with the original shortcuts. Save persisted both `soundLink` values
and kept the other scene, Objects, Triggers and MapInfo byte-identical.
The existing end-locked text block extended from 5 to 5.333 seconds, as it
did when using **Sounds > Add** manually. After opening the saved scene in a
fresh Editor session, a stock export reported asset durations of 5.333 and
5.033 seconds for the two clips. Audible playback remains open.

## Read or rotate a model in the live Cutscenes timeline

Activate the scene under **Document Files**, keep the **Properties** pane
visible, and read the timeline with `live.cutscene.preview action=inspect`.
Use `live.cutscene.node_rotate` with the exact top-level model label in
`node`, plus `expectedScene`, `expectedTimelineFingerprint` and
`expectedSha256`. Set `direction=inspect` to read the native Facing display
or `direction=left` / `direction=right` to turn the model by 45 degrees.

The tool reads the displayed angle again after the original **Object**
command. Use native Ctrl+Z and Ctrl+Y in the Cutscenes window and Save
separately. In the 98745 fixture, `Marine` turned from −90 to −135 degrees
and `Marine Corpse` turned from −90 to −45 degrees. Both directions were
undone and restored, and the original Save wrote both exact angles.

## Adjust the height offset of a live Cutscenes model

Activate the scene under **Document Files**, show **Properties** and read
`live.cutscene.preview action=inspect`. Pass the exact top-level model label
as `node` to `live.cutscene.node_height_offset`, along with `expectedScene`,
`expectedTimelineFingerprint` and `expectedSha256` from the preview.

Use `direction="inspect"` to read `heightOffset`. Each `raise` or `lower`
changes **Height Offset** by 0.2. The Editor stores this as `followTerrainOffset`.
On Editor build 98745, each command creates two native history entries of 0.1.
Press Ctrl+Z or Ctrl+Y twice in the Cutscenes window to reverse or restore the
full 0.2. Save the map separately to persist the offset.

## Reorder a branch in the live Cutscenes timeline

Activate a scene under **Document Files** and read it with
`live.cutscene.preview action=inspect`. Pass the exact top-level `node`, its
adjacent `expectedNeighbor`, and `direction="up"` or `direction="down"` to
`live.cutscene.node_move`. Use `scene`, `timeline.fingerprint` and `sha256` from
the read as `expectedScene`, `expectedTimelineFingerprint` and `expectedSha256`.

The original **Object** menu moves the node and its descendants by one
position. MCP checks the complete resulting order. If the neighbor or
fingerprint has changed, read the timeline again. Use the Cutscenes window for
native undo and redo. Save the map separately to persist the order.

## Remove a node from the live Cutscenes timeline

Activate the current scene under **Document Files** and read it with
`live.cutscene.preview action=inspect`. Call `live.cutscene.node_remove`
with the exact top-level `node` label, `expectedScene`,
`expectedTimelineFingerprint` and `expectedSha256`. The native
**Object > Remove Object** command removes the target and its subtree.
MCP checks the remaining rows and reports the number of removed rows.

Use native Ctrl+Z and Ctrl+Y in the Cutscenes window, or use `live.history`
and `live.undo` / `live.redo` with that window ID. Save the open map
separately. Read the timeline before further changes. When the original
Editor focuses a restored folder after Undo, run
`live.cutscene.preview action=activate` with the same scene to show the full
timeline again.

Editor 98745 fixtures removed one model with its animation layer and one
folder with a nested camera. Native shortcuts and MCP history restored and
removed the branches again. Save preserved the other scene, Objects,
Triggers and MapInfo in both fixtures.

## Rename a node in the live Cutscenes timeline

Activate a scene with `live.cutscene.preview action=activate`, then read it
with `action="inspect"`. Pass its `scene`,
`timeline.fingerprint` and `sha256` as `expectedScene`,
`expectedTimelineFingerprint` and `expectedSha256` to `live.cutscene.rename`.
Use the exact existing node label as `from` and the new label as `to`. The
node name must be unique within the current timeline. The scene root is
outside this command's scope.

The original inline editor changes the active timeline. The tool reads the full bounded
timeline again and confirms that the intended label changed. For native Undo
or Redo through MCP, use `live.history` with `mode="native"` and the returned
Cutscenes `windowId`. Use a fresh `historyId` for each step. The original
Ctrl+Z and Ctrl+Y shortcuts remain available in the Cutscenes window.
Check `live.history` for the available actions. In the native fixture, the
first rename after activating a saved scene could change its timeline while
the original Undo menu stayed disabled. The same behavior occurred with F2
in the original Editor.

Save separately with `live.document.save` on the same map. An imported scene
can appear in **Document Files** before its XML has been written to the map.
Use the saved archive entry to verify the result. In the native fixture, an
import followed by a timeline rename and Save wrote the scene under
`Base.SC2Data/Cutscenes/`.

## Immutable helper lifecycle

`npm run live:build` builds the C# bridge into a source-tagged immutable
`native/bin/windows-x64/live-bridge/<tag>/sc2-mcp-live.exe`, then activates a pinned
`sc2-mcp-live-bridge.json`. Existing helper clients keep their loaded version;
another chat's locked EXE does not require killing it or the Editor. A new client
verifies the activated binary hash. An invalid manifest never silently falls
back to the stale fixed-path helper. Legacy installations without a manifest
and the explicit `SC2_LIVE_BRIDGE` override retain compatibility.

The separately versioned native adapter remains under `live-memory/<tag>`.
Portable packaging copies only the activated helper/native versions with their
manifests. The panel's runtime fingerprint includes both manifests and current
provider modules so the next supported connection refresh can observe updates;
editing source alone does not prove an already-running chat has reconnected.

## Current resource imports

Use `live.import.prepare archive=... windowId=... prefix=Assets/MyEffects/`
with `files=[{source: "resources/Glow.dds", name: "Glow.dds"}]` in the exact
**Import** window. Sources must be regular workspace resource files. The adapter
checks both the complete bounded native Document Files tree and saved archive
entries, then stages only the resource bytes in a unique tool-owned directory.
It does not copy or replace the open map archive.

`live.import.apply snapshotId=...` consumes that snapshot and opens the original
Import Files dialog, selects the staged directory through its original folder
picker, verifies the checked files and target prefix, and submits once. Native
read handles pin all staged bytes and their SHA-256 manifest until the original
handler returns. Manual input or stale component/process/archive state refuses.
New paths and preservation of prior visible paths are checked separately.

To replace saved resources in place, set `replaceExisting=true` on
`live.import.prepare`. Each destination must exactly match a saved file and
its native Document Files entry. Use a clean document for replacement.
MCP confirms the original Import Files warning only when it lists every
requested destination and no other paths. Existing links keep the same asset
paths. Use the same Save and verification commands as for an addition.

Keep the returned `pendingId`, including after unknown submissions. The shared
pending-component journal also serves localized Text without changing its
existing record format. It serializes against the original Editor process lease
and survives MCP session closure. Request native same-file Save separately, then
call `live.import.verify` with the exact Import window and pendingId. Verification
compares the saved resource bytes; it never repeats the import. A clean saved
conflict remains `verification_failed`, rather than being overwritten.

The native qualification imported one new text resource through public MCP,
observed the new original tree path and pending-save state, saved the same map,
and verified exact bytes. Objects, Triggers, t3Terrain.xml, the tested UI layout
and three English text tables were byte-equivalent before/after. This is resource
persistence evidence, not rendered model, terrain geometry or gameplay evidence.
No existing fixture is replayed to renew this result. See
[resource-import evidence](verification/editor-live-imports-2026-11-08.json).

On 98745, MCP selects and verifies the staged folder before reading its file
tree. In the native resource fixture, Terrain and Import were clean after Save
while the background Triggers caption still showed a modified marker. After
the archive was stable, MCP activated the related module and reread the native
state. The original Editor cleared its own marker and MCP verified the exact
resource bytes and retained a saved-history revision.

Current limits are 16 flat files, 16 MiB each/64 MiB total, 128 native tree nodes and
four ten-minute snapshots. Destination prefixes stay under `Assets/<folder>/`.

On 98745, `live.import.remove` uses Data > Remove Files in the original Import
module. Pass the exact saved `Assets/…` file path and `expectedSha256` from
`live.document.status`. After `remove_submitted`, pass the returned `pendingId`
as `pendingImportRemovalId` to `live.document.save`. Save checks the pending record
against the process, archive and revision. It requires the exact asset to disappear
and still checks every other nonempty component. Save a layout change separately.
Use the same `pendingId` with `live.import.verify` to confirm absence from the archive. Use the saved
revision for archive history. Check references from layouts, Data and triggers
before removing a resource they use.

On Editor 98745, the alternate Data menu uses 191 for Remove Files and 188
for Import Files. The adapter checks the surrounding menu, exact label, enabled
state, tree revision and selection before dispatch. Rebuild the native bridge
with `npm run live:memory:build` after updating.

Two isolated SDK cycles added and removed the same 3244-byte WAV. Both
verified the saved resource and its later absence. Supplying the first removal
receipt on the second cycle failed before Save even with identical archive bytes.
Both cycles restored the starting archive SHA-256
`f0fa49f29edbab4b548099e4418e73443e0905ffcebf64cce2b3b2a99b00fb3b`.
This covers resource persistence. Playback was not tested.

Direct replacements, reserved components, larger files and linked UI/Data/Text
application retain their existing boundaries. `live.import.release` can release
an unused addition snapshot. A submitted operation keeps its pending receipt.

## Same-file refresh with existing generators

The user accepts updating the same map file followed by the original Editor's
external-change refresh/OK confirmation. That explicitly permits this alternate
application path when native reload, unsaved-buffer preservation and component
readback are proven. It does not authorize another working map or blindly
dismissing save/dependency/error dialogs. The original direct-document providers
remain available independently.

The first controlled packed-map probe attempted an export with unchanged
component content to the current `Qualification.SC2Map`. Original `map.import`
and `map.export` were used through MCP; the dry run required no placement-load
changes. Publication failed with `EPERM` at the atomic rename. A separate
non-writing read/write-open probe returned `EBUSY`, and Windows Restart Manager
identified the same SC2Edit process as the locking owner. The saved source hash
stayed unchanged. No external change was applied, no reload notification was
qualified, and no dialog was automatically accepted. Local evidence is retained
under `work/live-placement-20261107/SAME_FILE_*`.

The follow-up native source-release probe succeeded. The adapter checked a clean
document, no pending writable XML buffers or focused inline editor, and a fresh
native frame fingerprint. Original File > Close released the map while preserving
the same Editor process and empty Terrain frame. A non-writing read/write-open
then confirmed the archive was no longer locked. The existing native file-drop
handoff reopened the same path in the same frame/process; the source hash stayed
unchanged. This qualifies clean release/reopen only: it did not publish changed
components, prove dirty-buffer recovery, or create public refresh authoring tools.
See [source-release evidence](verification/editor-live-refresh-2026-11-08.json).

The implemented `same_file_refresh` provider now reuses all existing component
generators. Select this mode when the user accepts reloading the same file; that
acceptance persists in the conversation. It is distinct from direct memory edits
and from the separately requested checkpoint workflow. There is no need to ask
again for every package. The current implementation uses original Close/Open to
release the archive lock; it does not depend on an external-change notification.
It resets native Undo and requires one clean current map/mod document. Native
dialogs remain visible; save, dependency and error prompts are never auto-accepted.

1. Call `live.refresh.prepare` with the current archive, exact Terrain window and
   `mode="same_file_refresh"`. It captures the source revision and extracts a
   private component workspace without changing or closing the visible document.
2. Use `live.refresh.author` for repeated compact command batches, or
   `live.refresh.call` for existing detailed authoring/query tools. Data, Terrain,
   placements, GUI, UI, Text, settings, lighting and resources reuse their existing
   writers and validation. No new working map, nested live session or test worker
   is created. Commit complete component groups before applying.
   Use `live.refresh.changes` to inspect saved component hashes, staged drafts
   and source archive drift while the selected map stays open.
   Use `live.refresh.author mode=plan` to run the compact planners without
   committing component groups. Use `mode=save` (the default) after reviewing
   the plan. Check the saved diff and pass its `preparedSha256` as
   `expectedPreparedSha256` to apply. If the prepared files have changed, apply
   stops before native Close. Pending drafts require a separate save.
3. Call `live.refresh.apply` once. It validates and packs first, rechecks source,
   process, native frame and pending buffers, retains an internal rollback archive
   and shared recovery journal, then closes the original document, atomically
   publishes to the same path and opens that path in the same Editor/frame.
4. Inspect the returned status, changed components and actual native readback.
   `refreshed` establishes same-file publication and loading, not visual/gameplay
   acceptance of every generator or a promise that the Editor will remain stable.

A confirmed publication returns a `revisionId` and retains exact internal
before and after archives. `live.refresh.history` checks that revision against
the clean open map and works after reconnecting. With the same `archive`,
`windowId`, `revisionId` and `mode="same_file_refresh"`, `live.undo` restores
the preceding archive and `live.redo` restores the published archive. Both use
the original Close/Open path and require the expected saved digest plus a clean
document. A later manual Save with a different digest prevents either operation
from replacing it. An uncertain reopen uses `live.refresh.pending` and
`live.refresh.recover` with its returned `pendingId`.

`publication` reports the observed on-disk revision (`original`, `candidate`,
`conflict`, or `unknown` after a failed inspection). `sourcePublished=true` can
accompany `pending_open` or `pending_native`: the file contains the prepared
package while the Editor is still loading or requires attention. A matching clean
title alone is insufficient; native clean-document inspection must also pass
before `refreshed` is returned. Saved revisions are rechecked after inspection.

If the MCP session ends during preparation, `live.refresh.resume` takes the
preserved `preparedDirectory` and exact current Terrain target. It validates the
original source hash and refuses a live prepared-project owner. It preserves
completed commands instead of generating them again. Release unused sessions with
`live.refresh.release`; their component files remain available.
Prepared-project ownership and stale-owner reclamation use the existing shared
workspace lock, independently of the per-Editor native lease. Two Editors or MCP
connections cannot concurrently reclaim one abandoned preparation.

Package validation and staging live in `refreshPackage.ts`; session coordination
remains in `refresh.ts`, native state transitions in `refreshTransfer.ts`, and
prepared ownership in `refreshProject.ts`. When the workspace and original map
are on different volumes, a verified internal package is staged in a unique
`.sc2mcp-refresh-*` directory beside the map before any native Close. Publication
then remains a same-volume rename. `Staging.json` records this internal artifact;
it is never opened as a working map. Same-volume workflows avoid this extra copy.
An existing valid rollback from a failed pre-close reservation is reused after
hash verification; conflicting rollback bytes are retained and refuse application.

After an uncertain native apply, use `live.refresh.recover` with `pendingId`.
If the apply response was lost, `live.refresh.pending` reads the ID and archive
revision using the original `archive` and `windowId`. It works while the
Terrain frame is empty. The per-Editor lease can be reclaimed after the owning
MCP process exits. An active owner or a legacy lease without an owner PID
continues to block conflicting operations.
The [Live generation acceptance](LIVE_GENERATION_ACCEPTANCE.md) fixture
verified this recovery on a published archive in Editor 5.0.17.98745 after
deliberately ending the MCP process before its apply reply.
Recovery never repeats Close or publication. It compares the exact original
process/frame and archive hashes; a persistent opening marker permits only one
original file-open request. Conflicting documents, dialogs and manual edits stay
untouched. Prepared edits and `OriginalArchive.rollback` survive failed refreshes;
this recovery artifact is not another user working map. Source handles are never
force-closed. A replaced process/frame requires explicit further recovery work.

A public MCP package of 55 commands applied 50 UI frames, Unit health, a bounded
height edit, localized text and one Marine placement to the same file. The final
settings command was a no-op. Original UI XML and Unit health were read back after
reloading in the same process/frame. A later placement-layer inspection timed out
and the Editor process disappeared; its graphics log records a DirectX error but
the termination cause is not established. Scene, terrain-native and gameplay
acceptance therefore remain separate incomplete checks. Historical source-release
evidence above is retained unchanged.

See [mixed-package evidence](verification/editor-live-refresh-package-2026-11-08.json).
A subsequent read-only launch reported that the graphics device was unavailable,
before scene inspection could proceed. No application package was repeated and
other game processes were preserved. The fresh MCP contract exposes API
`editor-live-2026-11-08-refresh` and seven refresh tools. An older attached
connection still reported `editor-live-2026-11-08-gui-library`; it must reconnect
to expose current tools. Panel runtime fingerprints and authoring guidance now
include refresh providers, but this does not hot-reload an already-running chat.

Subsequent native inspection confirmed ten Units, including the added Marine at
`(8, 12)` for player 1. The actual viewport displayed Marine/Odin models, ground
textures and point lights; this is bounded visual evidence, not every terrain
cell or gameplay. The saved archive remained byte-identical. A real three-document
case refused refresh before preparation; the clean qualification document was
closed and the original dirty document restored without Save. Original `-loadfile`
can forward to an existing Editor instead of creating another instance, so test
setup must not assume a new PID owns the opened document. See
[resumed readback evidence](verification/editor-live-refresh-readback-2026-11-08.json).

A later native before/after camera comparison used the retained original and
result of that same package, with matching map hashes and identical confirmed
camera parameters. The after image visibly shows the local raised surface.
This establishes bounded rendering evidence, not navigation, exact numerical
height, or all terrain operations. See
`verification/editor-live-terrain-render-2026-11-08.json`.
On the same saved result, an owned game test also observed a Marine reaching
the raised area's center `(22, 10)` and returning to `(19, 10)` after normal
move orders. The intermediate route was not sampled; this single unit and
location do not establish navigation for all terrain edits. See
`verification/editor-live-terrain-movement-2026-11-08.json`.

The resumed case also exposed a binding gap: long filenames can leave only
`/directory/basename` after the title's ellipsis. That gap is now addressed for
local `.SC2Map` archives by the shared `documentIdentity.ts` boundary. Exact and
guarded multi-directory captions keep their existing route. A shorter map caption
is only a candidate: the helper additionally requires the exact archive to be
owned by the same Editor PID/creation time and exactly one matching name in the
original Window menu. It rechecks the frame and document list after inspection.
Windows Restart Manager is used only for read-only ownership discovery; no restart
or shutdown API is declared. No Save As dialog, application input, hidden test DLL
or title-only cache is used. Scalar, Data, placements, GUI, UI, Text, imports,
document Save and refresh recovery share this guard.

Short Mod captions, duplicate names, missing ownership, mismatched roots/suffixes
and changed frames refuse. These checks do not provide a native document/revision
ID. Original descriptor schemas stay unchanged. The immutable C# bridge now builds
`ArchiveIdentity.cs` alongside its existing sources; old connections retain their
loaded binary and need a supported reconnect to observe the new manifest. Public
MCP accepted the real long-name map and rejected an unowned same-name file in
another matching-suffix directory without altering the source. Writable XML-buffer
and broader component-native acceptance remain incomplete.
See [document-identity evidence](verification/editor-live-document-identity-2026-11-08.json).

Refresh refusal reports `LIVE_REFRESH_SINGLE_DOCUMENT_REQUIRED` for a multi-document
case and `LIVE_REFRESH_NATIVE_DIALOG_PRESENT` for native dialogs. Remaining dirty
or pending buffers retain `LIVE_REFRESH_SAVE_PENDING_BUFFERS_FIRST`. A staged
package that becomes stale preserves `LIVE_REFRESH_STALE_DOCUMENT` with its cause;
do not keep saving to work around an open-document-count restriction.

## Component process context and persisted UI buffers

`transferDirectory.ts` resolves UI, Data, GUI-library, locale and resource-import
transport under the selected Editor's reported per-user `.sc2mcp/transfer` store.
The client may have a different TEMP/TMP, including an SDK-owned private Editor.
AppData writes from a packaged Codex client can also be redirected into its own
LocalCache, making them invisible to the original Editor. The shared physical
store is outside that redirection and keeps original dialog paths below MAX_PATH,
including the longest accepted import filename. The pinned adapter's read-only
operation supplies the paths; no application desktop is switched. Fixed
namespaces, regular directories, realpath and native parent/file reparse guards
remain enforced. Native file I/O uses extended Windows paths; original dialogs
retain their normal display paths. Arbitrarily long user-profile paths refuse
before the dialog instead of pretending legacy Shell controls support them.

Native File > Save can persist UI source while its Scintilla modified flag stays
set. `savedUiBuffer.ts` reads only the selected map-local layout, compares exact
bytes to the stable saved archive, then acknowledges that buffer's savepoint.
The final original native command rechecks the source fingerprint and clean
window. It changes no source or Undo history. Different, unknown or concurrently
edited buffers are preserved. `live.document.save`, including `already_clean`,
reports these observations separately from archive persistence. A reconciliation
error never turns a known saved archive into an invented failed Save or permits
automatic replay.

The isolated pending-UI fixture qualified refusal without changing its pending
source or saved archive. A later same-file package introduced a real GUI folder,
trigger/variable, linked timer layout/styles/DescIndex, player color and text,
then reloaded in the same PID/frame. Native UI XML and tree readback are separate
from rendering and gameplay. See the
[transfer-context verification record](verification/editor-live-transfer-context-2026-11-08.json);
the earlier historical reports retain their original sources and limitations.
Current physical-store/native-export and deployment observations are recorded in
[shared-transport evidence](verification/editor-live-shared-transport-2026-11-08.json).

`documentState.ts` is the shared observation boundary for status, Save decisions
and post-Save acceptance. Native inspection includes hidden related module frames
and writable XML buffers of the same document, rather than trusting Terrain's
caption alone. Read-only generated code and unmodified search controls are not
pending edits. A focused native inline value or modified text input refuses Save
until that existing edit is completed. An outdated native state response refuses
instead of silently falling back to a clean-looking caption. Original File > Save
is requested once; acceptance requires stable same-file bytes and clean related
modules, with exact saved-UI reconciliation where applicable.

The related-module fixture imported a new native GUI library, saved the original
archive and re-exported the same graph. Both Terrain and Triggers were dirty in
that native run; the clean-Terrain/dirty-related-frame boundary is covered by the
adapter regression, not claimed as an additional native observation. Library
file dialogs can enter their modal loop before the initialization timer has
observed them. Matching token/root requests wait for that initialization without
reopening or resubmitting import. The original failed, pre-submission attempt and
its guarded owned-fixture cancellation remain in the evidence.
See [document-state evidence](verification/editor-live-document-state-2026-11-08.json).

The final shared-store qualification added a resource through original Import
Files, saved to the same archive and verified exact saved bytes and preservation
of previous native import paths. Fresh native UI, Data XML and localized Text
exports also use the shared physical store. The Data initializer now observes
the original list selection before changing view and restores that same anchor
once if XML View cleared it; a new manual XML buffer prevents reselection.
Native module initialization can outlast an adapter observation deadline. Inspect
the same owned frame and pending operation; never request another module opening
or restart an Editor merely because the observation expired.

The workflow/checkpoint compatibility facade exposes the current refresh route,
UI/GUI/Text/import capabilities and transfer context at top level. Its current
document provider is the authority for application scope; legacy checkpoint
defaults must not hide same-file refresh. Panel runtime fingerprints include
composition and CASC hydration changes as well as live providers. Rebuilding
does not hot-reload a previously attached stdio server: inspect its API version.

## Native document API extension

The compact same-file batch route has been exercised in an owned native Editor:
one MCP author request prepared the open document, applied 50 localized text
changes and reopened the same path in the same window and process. The saved
trigger and object components and a sampled imported asset retained their exact
bytes. This establishes the tested text batch, not universal component fidelity,
rendering, gameplay or a native undo-preserving in-memory edit. See
`verification/editor-live-compact-batch-2026-11-08.json` for the evidence.

Applying a prepared session with no component changes returns `unchanged`,
releases its project lease and consumes the session without closing the Editor.
A subsequent edit can prepare a new session. This lifecycle is covered by the
refresh adapter regression test; it is not a separate native Editor observation.

A further bounded same-file refresh appended a typed action to the existing
`RefreshLinkedInit` trigger in an owned test map. The same frame/process reopened
the same path; its saved GUI XML retained the trigger ID and original action,
contained two actions, and the Objects component remained byte-identical. The
Triggers module opened and its root tree was readable, but the modified action
tree, native compilation, regenerated runtime and gameplay were not checked.
The existing MapScript may therefore need regeneration before the edit can be
considered playable. See
`verification/editor-live-existing-gui-refresh-2026-11-08.json`.

An unchanged runtime has now been confirmed in that fixture. Before native Close,
`live.refresh.apply` refuses changed `Triggers` when `MapScript.galaxy` still
matches the baseline, keeping the preparation available. For supported graphs,
use `live.refresh.call` with `trigger.generate_runtime` (`dryRun=false`,
`stage=true`), then save its coupled group in the prepared session. Unsupported
graphs need a separately qualified native regeneration path; do not replace a
map's script blindly. This hash guard is conservative: it can refuse non-executable
GUI-only changes, and different runtime bytes alone do not prove correspondence,
successful compilation or gameplay.

In the existing-trigger fixture the local runtime emitter refused the graph with
`GUI_RUNTIME_LIBRARY_ROOT`. Original Editor compilation on an isolated copy
passed and exported Galaxy containing both the previous assignment and the new
assignment; the source archive was unchanged. The native diagnostics snapshot
was not complete in that compile result, and no gameplay or automatic adoption
of the exported script into a refresh session was verified. See
`verification/editor-live-gui-native-runtime-2026-11-08.json`.

The native bridge now exposes an internal full-map compilation proof: it accepts
only a successful unscoped compile/export job, rechecks the source archive and
reads the exact job-owned Galaxy artifact with its recorded hash and size. A
scoped compile, changed archive, altered output or unknown job refuses. This is
an integration boundary; by itself it does not insert anything into the map.

`live.refresh.compile_snapshot` now exports a checked, internal test archive from
the current prepared session and records its component manifest. It never closes
or publishes the user's open document. The stale-runtime guard is bypassed only
for this test snapshot, not for `live.refresh.apply`. The snapshot is not a new
working map; compilation, checking its correspondence to the still-current
prepared components, and adoption are separate steps. The snapshot handle is
currently session-local, so reconnect requires preparing a new snapshot.
After an unscoped `editor.check` compile job in the same MCP process,
`live.refresh.adopt_compiled` checks its full-map proof, snapshot path and hash,
and the entire prepared component manifest before a journalled MapScript write.
It does not touch the open document; use `live.refresh.apply` afterward. This
path has now passed one end-to-end native qualification on an owned fixture:
an existing trigger gained an action, the isolated snapshot compiled, its exact
native Galaxy was adopted, and the same map reopened in the same Editor frame.
Saved GUI and Galaxy retained both old and new actions; Objects stayed byte-equal.
The changed action tree and gameplay were not observed. See
`verification/editor-live-compiled-adoption-2026-11-08.json`.

For fewer calls, `live.refresh.compile_begin` prepares the snapshot and queues
one owned native compilation; `live.refresh.compile_finish` observes that job and
adopts its verified result when complete. It waits up to 20 seconds by default
(`waitMs=0` for an immediate check; maximum 30000) without repeated MCP calls.
`compile_pending` stops a surrounding
batch before any later apply. Repeated calls in the same MCP process observe the
same job/receipt; unknown submission or adoption is not replayed. These shortcut
bindings are process-local and capped at 128 runs. At capacity, a terminal
successful or failed run is evicted only if its prepared session was consumed or
released; pending and uncertain runs are retained. After reconnect inspect the
retained native report and resume the prepared workspace. The new bridge does not
automatically trust or adopt a previous process's job; prepare a new snapshot and
compile again only after the earlier job is known to be terminal.
The shortcuts now also have native end-to-end evidence on a resumed prepared
fixture: repeated begin/finish observed the same job and receipt, and the same
map reopened with both GUI actions and their generated Galaxy assignments. The
first native export failed with an SDK job-history access error; the prepared
session was retained and resumed without creating the trigger again. See
`verification/editor-live-compile-shortcut-2026-11-08.json`.

For a concise agent-facing workflow call `modkit.author_help` with
`section=live`. Its guidance also survives compact `modkit.batch` responses;
the currently connected MCP process must be restarted to load new tool schemas.
The compile-and-apply workflow was introduced with marker
`editor-live-2026-11-08-compile-apply`. The current marker is
`editor-live-2026-11-12-gui-catalog`; reconnect an older process before
relying on the new multi-parameter trigger tools. Inspect actual tools as well:
a marker alone does not verify the editor or a particular operation.
Compact `live.capabilities` responses preserve this marker, the limitations of
direct editing and the same-file refresh route in both `editor-live` and
`workflow` profiles. A fresh workflow stdio process has been checked for these
fields; existing attached processes do not change their schemas in place.

If prepared components change after adoption, `compile_finish` reports
`compile_stale` and stops a batch; call `compile_begin` to snapshot and compile
the changed session again. An unchanged adopted session reuses its receipt.
Concurrent requests cannot submit duplicate jobs; an unknown submission or
adoption is never retried automatically. An owned native Editor test compiled
two successive GUI edits, blocked the stale result and refreshed the same path,
frame and process, preserving the original action and Objects. This single
fixture did not verify gameplay, the visual GUI action tree or diagnostics.
See `verification/editor-live-repeat-compile-2026-11-08.json`.
After a confirmed `compile_failed`, correct the prepared components and use
`live.refresh.compile_begin` with `retryFailed=true` to submit a new job.
The retry is explicit and unavailable for an unknown submission or outcome.
When the native job reports compiler messages, `compile_finish` returns up to
eight bounded messages with available line and file information and the full
report path. Missing diagnostics remain unknown; a generated line is not
automatically mapped to a GUI element.
The compact result was verified against a read-only replay of an actual native
failure report; see `verification/editor-live-compiler-diagnostics-replay-2026-11-08.json`.
Failure recovery also has one native qualification: the Editor reported one
compiler error, the failed job was not automatically repeated, and an explicit
retry after correcting the test fixture compiled and refreshed the same path and
frame. Gameplay and the visual action tree were not checked. See
`verification/editor-live-failure-retry-2026-11-08.json`.
When saving was requested, `live.refresh.compile_apply` combines observing and
adopting an already-started compilation with the existing guarded same-file
apply. Pending, failed, stale and unknown compilation states do not apply; an
uncertain application requires `live.refresh.recover`, never blind repetition.
An owned native Editor run observed pending compilation, then the shortcut
compiled and refreshed the same path, frame and process with its original GUI
action and Objects preserved. Gameplay, visual action tree and independent
diagnostics were not checked in this run. See
`verification/editor-live-compile-apply-2026-11-08.json`.
An owned native probe could not establish a compiler failure: its handcrafted
Custom Script was absent from exported Galaxy. This is not evidence of general
Custom Script behavior; see `verification/editor-live-failure-retry-probe-2026-11-08.json`.

Applying after any prepared component changes following compiled adoption refuses
until a fresh compilation. The session writes and flushes an append-only
attestation before writing the prepared runtime; resume validates its identity and
restores the guard. A partial newest record refuses resume. A native qualification
reconnected MCP, deliberately changed an owned fixture's prepared Triggers file,
observed refusal, restored the exact fixture bytes and applied in the same Editor
frame. A Cutscenes invalid-data warning appeared between native diagnostics; its
cause is not established. See
`verification/editor-live-durable-attestation-2026-11-08.json`.
Independently changed runtime bytes are not by themselves proof of GUI/runtime
correspondence.

A subsequent isolated game launch matched the final archive hash, and the
original Trigger Debugger recorded `gt_RefreshLinkedInit_Func` running at map
initialization. The final variable value was not directly read, so this confirms
trigger invocation rather than the effect of its new action. Diagnostics coverage
was partial. The separate pre-existing user game remained running. See
`verification/editor-live-compiled-adoption-game-2026-11-08.json`.

A separate observable-action fixture appended a native GUI action setting
player 1 minerals to 613, compiled and adopted it through the compact workflow,
and refreshed the same map. A private game launch matched that saved archive
hash; the debugger recorded the trigger firing and the game reported 613 minerals.
This confirms the tested action in that fixture, not arbitrary trigger semantics.
Game diagnostics coverage was partial; an Editor Cutscenes warning also appeared
during refresh with cause unestablished. See
`verification/editor-live-observable-action-2026-11-08.json`.

Compact batches stop before subsequent operations when native authoring reports
`preparation_failed`, or refresh reports `not_published` or `context_changed`.
For a compiler failure, the compact receipt retains the failed step and a bounded
error, including whether a native mutation was attempted. These are dispatcher
regressions; they do not establish native rendering or gameplay acceptance.

For refresh steps whose session ID references an earlier result, the dispatcher
preflights the remaining static fields using the session ID's UUID contract.
Invalid static arguments therefore stop the batch before an earlier `begin` can
save a dirty document. Compact `modkit.author` also compiles nested refresh
command syntax and checks the component-only policy before beginning. The actual
child registry still validates tool schemas and executes against the prepared
component workspace; this early syntax check is not semantic or native validation.

The module is the application boundary for existing generators. Broader live
coverage needs original Editor operations behind this boundary, rather than
another terrain generator or raw writes to guessed process addresses. The next
provider contract should supply:

1. `document.inspect`: authoritative document ID, revision, current path and dirty
   state, independent of abbreviated window titles.
2. `document.snapshot`: requested current components, including unsaved edits,
   exported into bounded tool-owned storage with their source revisions.
3. `document.apply`: component deltas against the expected document revision,
   using native creation/change/deletion and an explicit undo group. Each
   component must declare supported operations and atomicity. Partial application
   is reported per operation; a command batch alone does not imply rollback.
4. Object application registers instances, actors/models and scene changes.
   Terrain application invalidates/rebuilds the appropriate native geometry and
   navigation state. Data, GUI and UI application updates their native registries,
   references, strings and dependencies.
5. `document.readback` and native diagnostics establish the applied model state;
   `document.save` uses the same current document. Rendering and gameplay require
   their own observations.

These are extension requirements, not implemented native endpoints. Existing
generators should produce the delta once and dispatch through a supported live
provider. Unsupported components refuse before native application. Private
Toolkit sources, instrumented games, maps, assets and binaries remain excluded
from source publication.

### Map font styles in the open Editor

Use `live.refresh.author` in a same-file refresh session to create or edit the map's
`Base.SC2Data/UI/FontStyles.SC2Style` with a command such as

```text
text style id=ConvoyRadio create=true template=StandardExtendedTemplate height=20
```

Apply the prepared revision and open **Text → Font Styles** with the map selected as
the data source. Normal map export adds the native font component and its version
marker when missing. Existing native version markers are preserved. The change
can be reversed with the same-file refresh history.

### Saving an intentional UI layout rename or removal

After a verified `live.ui.rename` or `live.ui.remove`, pass the returned
`expectedLayoutChange` unchanged to `live.document.save` with the original archive SHA-256.
Save one layout change at a time. The saved index must reflect exactly that change.
A rename must preserve the layout bytes. Unsupported indexes, conflicting names and
missing source layouts block the operation before native Save. Without this option,
a missing layout still counts as component loss. If verification fails after Save,
keep the backup and inspect the saved archive and pending history before any retry.

Local regression evidence (2026-12-21, isolated RelayProof02.SC2Map, SDK client)

| Operation | Native result | Save ms | Archive SHA-256 |
| --- | --- | ---: | --- |
| Create RelaySignal | created | 2307 | ed86bdb0206bd25b10cb3a8469662544881d18cf1cbb1674bc82190d36dfe01e |
| Rename to RelayMonitor | renamed | 2303 | b885262f2b1b3c984346d2686379306b030162b6e5f85bd2f539ec20ce76529b |
| Read, release and remove RelayMonitor | removed | 2675 | d88df480a97172638bdfd7c8cc5001e7510439b50729a1fb133b41fa3fa62163 |

Both destructive changes returned verifiedLayoutChange with 33 components checked.
The read after rename returned 74 bytes with SHA-256
`d7adc5335c2ee656df284db95040329837c0eab40b7f59dbeba5ea8c6e04f84e`.
Timings cover the save call only. This run did not verify gameplay or a cold reopen.

### Text Entry confirmation on Editor 98745

A value change can expose enabled Text Entry Undo (83) instead of module Undo (80).
Both require the exact Undo caption, a dirty document, the original selection and
the requested replacement in the same row. Removal requires enabled Undo (80 or 83)
with the exact Undo Remove Text Item caption and an empty filtered list. Rebuild the native adapter with
`npm run live:memory:build` before using the updated check.

If readback times out, inspect `waitingFor` and preserve `pendingId`. Do not repeat
the mutation. Inspect the document and resolve the pending verification first.
A submitted edit still requires explicit save and `live.text.verify`.

On an isolated test map, the previously ambiguous edit reported `undo_action`.
Native history showed enabled command 83. After rebuilding, changing the same
entry from Relay confirmed to Relay linked returned `set_submitted` with
`nativeValueVerified`. Explicit save, native text verification, GameStrings comparison
and a fresh SDK read agreed. The saved SHA-256 was
`9ef20ea000623698b3c2543021394e57edbb4d7607640119abb13e0ede81eeff`.
The initial removal attempt returned `not_submitted`. The original Data menu
used Remove Text ID 217 instead of 214. For 217, the adapter requires the same
menu and ordered IDs 216–219 for Add Text, Remove Text, Duplicate Text and
Change Text ID. The normal row identity, enabled state and focus checks still apply.

After rebuilding, the SDK observed seven entries before removal and six after
save. The removed key was absent on a fresh read. Native verification, active
GameStrings and preservation of other locale files all passed. Archive SHA-256
was `f468d3c83087de1948760f80ba4918dbff537e5ef973345025d9bf7614b44be6`.
One removal took 3483 ms plus 2354 ms for explicit save.

On the same isolated copy, `live.text.author` previewed and imported a short
description. Post-save verification and readback agreed. Creating RelayHeading
and editing its end color persisted 3C91E5. The old style hash was rejected by
`LIVE_FONT_STYLE_STALE_OR_READ_ONLY` with the document still clean.

### Native member recovery on an initially clean library

On Editor 98745, creating a trigger local can append a dirty marker to the owning
library caption. Recovery accepts that one transition only for a unique owner.
The complete root graph, other captions, ancestry, ordering and state images must
still match. Reuse the pending ID with `live.trigger.member_verify` after a lost
response. Do not send New again. A verified default integer still requires the
author to review its initial value.

In the isolated SDK run, a pending RelayAmount local was recovered without a
second creation. The native chooser offered it as a local integer. Reading back
the mineral action confirmed 43 → RelayAmount → 43. Deleting the unused variable
and creating SignalCount on a clean library produced the expected saved Galaxy
declaration. The resulting script still added 43 minerals every 8.5 game seconds.
The archived SHA-256 was
`ae04fdfd39c2dd6a76061df7f69c7cd4fca3b57105dbd0cceeac9be965566ff9`.
These checks cover the GUI and saved script. Gameplay remains unverified.

### Verified defaults in native GUI batches

An existing numeric literal that already matches the requested value still
requires a type check and unchanged detail and parameter fingerprints after
closing the dialog. Verified unchanged values now carry both fingerprints into
the next assignment. An unverified value stops the batch.

On the isolated 98745 fixture, the default Player 1 previously stopped a
two-assignment insertion before changing the amount from 1000 to 5. The existing
row was repaired via configure without repeating the insertion. A separate
append_configured set Player 1 and Value 9, leaving two untouched defaults
reported as needs_parameters. A two-edit patch and a native single-step Undo
and Redo were checked through fresh detail reads. The saved Galaxy script
contained five actions in the verified order, including both time-scale calls.
Archive SHA-256 was
`b417cc4f94456e6cb3be72ef87a5355ef89367b1da6c46aa5ee57df70354b815`.
The two-edit patch took 14.49 seconds in this run. No gameplay claim follows.
