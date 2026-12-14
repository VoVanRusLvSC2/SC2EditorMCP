# SC2 authoring protocol

All maintained project documentation, agent instructions and tool descriptions
use English. Preserve resource IDs, source observations and user-requested map
localization. Historical evidence is retained under `work/`; it is not agent policy.

## Offline campaign checks

Use the [offline campaign guide](OFFLINE_CAMPAIGN_AUTHORING.md) for owner-scoped Nova
waves, timeline and curve edits, model inspection, and player impact checks. Start
with the paged readers. Review the effective-source guards before forwarding a
plan to the matching apply tool. Distinguish an observed file format from native
Editor acceptance and game behavior.

## Entry points and cost

For landscape palette selection, use `terrain.visual_reference` to search the external SC2 Mapping Reference for pictured doodads, cliffs and tilesets when network access is available. Search names are visual leads, not verified catalog IDs: resolve candidates against the actual map and use local measurements, dependency and pathing checks before placement. The external catalogue may be unavailable or change format; retain the local palette workflow as the offline fallback. See [Decor visual workflow](DECOR_VISUAL_WORKFLOW.md).

Current-document application belongs to the separate `editorLive` module and
`editor-live` MCP profile. Reuse existing generators through its supported
providers. See [Editor live module](EDITOR_LIVE.md); its native API extension
requirements are not completed capabilities. Existing-template Unit duplication
and movement use the same bounded placement provider as Doodads.

For mission startup, inspect references with `live.trigger.startup_inspect`
before adding or repairing the dispatcher. Use `startupTriggers` in
`live.trigger.patch` to set the startup order. Use the standalone
`live.trigger.gather_workers` with `ifMissing: true` to retain one enabled
matching order when repeating setup.
[Mission startup commands](EDITOR_LIVE.md#start-a-mission-from-one-gui-trigger)
Self-contained new GUI libraries now use the existing typed generator and the
original current-document Import Library path. Prefer `live.trigger.create` with
an inline typed plan (`live.trigger.income` for periodic mineral income).
Game Links are checked against the same document's original Data lists and
rechecked before import, including committed unsaved local objects. Pending XML
is not committed implicitly. Use `live.trigger.catalog` for exact-ID discovery;
this verifies identity, not complete Data semantics or gameplay. `prepare/apply`
remains available for separately staged creation;
use `live.trigger.verify` to recover graph verification without replaying import.
This does not qualify existing-graph editing or arbitrary localized trigger text.
Current map-local UI layouts use `live.ui.create/read/author`. Their current XML
buffers, including pending manual content, feed the existing typed UI operations.
Compatible `ui frame/property/anchor/remove/template` commands group atomically;
omit file= in a live snapshot. Native buffer readback precedes separate same-file
Save, saved-model and rendering acceptance. Text/style/import dependencies remain
separate unsupported live components, never silently dropped from a batch.

Use `live.import.prepare/apply` for resource files in the current Import
window. Stage workspace resources under `Assets/<folder>/`, preserve the shared
pendingId, request native same-file Save separately, then `live.import.verify`
checks exact saved bytes. Use `replaceExisting=true` to replace exact saved paths
in a clean document through the original overwrite warning. The provider is bounded;
larger or linked groups can use the accepted same-file refresh path below. Never
replay unknown imports.

Visible Editor work defaults to the current document with no new map copy. Use
`live.document.status` and explicit `live.document.save` for native same-file
saving after authorized changes. Never substitute checkpoint authoring for an
unsupported direct-memory operation; report the actual scope. Checkpoints require
explicit user selection. Native saving includes all current unsaved user edits.

## Undo and redo

For native Edit history in the open map, read `live.history` in the exact
module and step once with `live.undo` or `live.redo`. A confirmed same-file
refresh or a native Save that changes the archive returns a distinct
`revisionId`. Use `live.refresh.history` to inspect it and pass
`mode="same_file_refresh"` with that ID to Undo or Redo the entire saved
package. When the receipt is unavailable, inspect without a revision ID to
find matching revisions from the current archive. Both routes require the original map identity and preserve pending
work when their preflight refuses.

For saved text or binary component transactions in the workspace, use
`project.history`, then `project.undo` or `project.redo` with the returned
`revisionId`. A saved group includes its exact before and after file contents,
including creation and deletion. Changes to any file in the group and pending
drafts cause the whole operation to refuse before writing. Retained revisions
survive MCP restart and use `.sc2mcp-history` outside the map export content.
For uncommitted component work, use `project.history mode=draft` and pass
the fresh undo or redo revision ID with `mode=draft` to the same commands.
This restores one text or binary draft group, including its original staged
binary transaction ID. It checks the current bases and leaves file contents
on disk unchanged. Draft history is scoped to the current workspace session
and retains up to 24 changes within its 64 MiB snapshot budget. A single larger
group retains its own Undo and uses the budget for older groups.
Use the live document workflow for archives open in the native Editor.

## Same-file authoring

When the user accepts refreshing the same file (including an Editor OK step),
if the user requested saving, use `live.refresh.begin mode=same_file_refresh
saveIfDirty=true`; it saves existing manual changes once if needed and prepares
the confirmed same document. Otherwise use `live.refresh.prepare` on a clean
document. Send compact `live.refresh.author` or detailed `live.refresh.call`
operations, then `live.refresh.apply`. Preserve pending input, dialogs and
unknown Save outcomes without replay.
To issue that sequence as one `modkit.author` stage request, use a
`live refresh.author sessionId=@s1.sessionId <<TAG` block after the initial
begin step and refer to `@s1.sessionId` again for apply. The reference must
identify an earlier begin/prepare/resume result; nested compact authoring and
the final native refresh keep their own existing validation and recovery guards.
Existing generators prepare complete component groups before original Close,
atomic same-path publication and original Open in the same Editor/frame. This
requires one clean document, resets native Undo and retains an internal rollback
archive, without another working map. Native dialogs/manual buffers are protected.
Use `live.refresh.resources` in that session to add, replace or remove a group of
workspace resource files under `Assets/<folder>/`; then apply the combined batch
once. Groups use the existing journalled file transaction and guard both source
and prepared target bytes. Linked references, native resource loading, visual
appearance and gameplay still need their own checks.
Resume preserved preparation after reconnect; recover uncertain native application
with pendingId instead of repeating authoring, close, publication or opening.
Same-file loading is not proof of every component's native model or appearance.

Existing Doodads or Units use `live.placement.prepare` to select the original layer
(`layer=Units` for Units), then
`live.placement.inspect` and `live.placement.duplicate/move`. Keys belong to one
short-lived scene snapshot, not permanent map tags. Complete before/after
properties and native coordinate readback guard this bounded workflow. Preserve
ambiguous/partial creation; never compensate with another placement, arbitrary
row, global Undo or a checkpoint copy.

For new types use `live.placement.catalog` on that snapshot, then
`live.placement.create` with the exact palette row/display type/hash and explicit
Unit owner. Original UI filters apply. Native footprint/grid adjustments must
remain failed coordinate verification until the same instance is inspected;
never replay creation to compensate. Full current-document component coverage
remains the target; missing providers are unfinished work.

When a local Data ID is unknown, use `live.data.list` with the dataspace domain
and optional search text. It can read committed edits before Save. Use the
returned ID and record domain for the subsequent `live.data.read`. Pass the
list response's `dataspace` to read the record in that exact XML source,
including foreign-domain declarations before the first Save.
Use those same selectors per edit in `live.data.author_group` for several
files in one Undo step. Pin a reviewed list, read or group preview with each
edit's `expectedFingerprint`.

For broader live Data changes use `live.data.read/author`: existing compact Data
commands prepare one catalog, then original Commit XML Changes applies it to the
current document. Omit file= inside this authoring scope. Snapshot the complete
current XML, including pending typed changes, and keep archive/process/buffer
guards. Other component changes refuse before application. Full native XML is
not rendered/model/gameplay proof. Save separately in the same file. Scalar
reads additionally require the value-panel header to match the requested Unit;
an object-list selection with stale fields must refuse. See the live guide.

For visible Editor connectivity tests, first inspect `live.windows` and
`live.capabilities` or `live.memory.capabilities`. No `live.connect`, save or field
mutation is needed for this check; unsaved work does not prevent inspection.
If discovery returns no `live.memory.*`, report an unavailable connection/profile
and reload the MCP connection rather than asking for a save to unlock memory edits.
For explicitly requested visible Editor collaboration, see [Live Editor](LIVE_EDITOR.md).
`live.author` reuses the compact commands in a persistent session project;
`live.publish` exports a separate checkpoint and can request opening it in the
same visible window. This saved-checkpoint backend is distinct from direct
in-memory edits and from the private hidden native acceptance bridge. Preserve
the user's unsaved work, exact document/process identity and both conflicting
versions. Never automatically answer the Editor's save or dependency dialogs.

Explicit direct-memory authoring uses `live.memory.read` followed by
`live.memory.set`, separately from checkpoint sessions. This opt-in visible
Data adapter currently supports existing map-local Unit numeric fields only.
It operates on the current document, including unsaved values, without archive
replacement. Complete native inline values, process/document/source identity and
single-use snapshots guard writes. Native control inspection can mark a document
dirty; never clear that flag manually or silently save. Unknown commits require
fresh inspection, not replay. See the live guide for the supported scope.

Use a persistent MCP session. Start with `modkit.author_help`, then send compact
commands through `modkit.author`. Query only the needed catalog page or function
signature. Batch related work, validate once per logical change, and request full
evidence only when investigating a failure. Full catalog dumps are unnecessary.
The reusable `scripts/mcp-session.mjs --root <components-directory>` client keeps
one workflow process alive for sequential requests. Do not start a fresh process
for each small edit. Use Data timing stages to diagnose slow calls; keep parent
and nested durations separate. Discovery parameters are `text` and `domains`;
unknown query/context parameters reject instead of dropping filters.

Use one scoped call for each of these operations.

- **GUI triggers.** Use `trigger.author` with an inline typed request or a JSON
  plan file. An ordered array can define variables and triggers together. In
  `modkit.author`, use `gui author file=TriggersPlan.json`. Both default to
  planning and accept an explicit stage or save mode. The live importer uses
  one private staged build and verifies the graph by re-exporting the library.
- **Data.** Use `data.peek` for identities. Request fields and inheritance
  only where needed. Use `data.context` for the wider dependency and reference view.
- **Text styles.** Use `text.context` with `response=compact` for discovery and
  `text.inspect_styles` for inherited values on multiple styles in the same file.
  Request consumer scans when checking use sites. Put compatible `text style`
  lines in one authoring request to share validation and save.
- **Terrain surface.** Use `terrain.surface.sample` for up to 32 probes against
  one revision. Supply each sample in its native coordinate domain. Raw
  pathing paint and texture weights retain their original evidence and units.

For common Data work request `modkit.author_help` with `section=data` once. Prefer
`data unit` (derived Unit plus independent main Actor) and `data spell`
(damage/pulse/line/ring/burn/projectile with effects, presentation, optional command card and
preloads) over hand-written operation arrays. Put compatible same-catalog commands
in one call so they share final-graph validation and one grouped save. Creation
does not overwrite existing IDs. Unit copies intentionally share native mechanics;
spell Button labels/icons/hotkeys inherit the chosen face. Use inspected real
`cast`, `channel` and `finish` sequences in the same recipe for main-unit animation.
Author custom text and unsupported mechanics explicitly. See the compound
recipes in [Data MCP](DATA_MCP.md#compact-compound-recipes).

Use `data unit.configure` and `data spell.configure` for subsequent supported
scalar balance edits. Omitted parameters and manual fields remain unchanged.
Compatible adjacent Text, Settings, Terrain and single-object Placement commands
also share candidates and saves. Reads, external result references, differing
options/files and advanced guards preserve boundaries. The `compilation` receipt
counts commands, expanded/grouped calls and declared scopes; actual file changes
and validation results remain in the module receipts. This is call accounting,
not a measurement of model tokens or a guarantee of whole-map elapsed time.

Keep map authoring in the public MCP tools. Reserve Editor DLL calls for final
acceptance of a complete authoring batch unless the user explicitly requests a
native inspection. Prepare Data and editable GUI changes through MCP first;
do not use repeated Editor DLL calls as the authoring loop. A failed final test
returns to an MCP correction and a targeted final retest of the changed scope.

Native GUI triggers are the default source for new gameplay logic. Use `gui plan`,
`trigger.plan` and real GUI folders; Custom Script wrappers do not satisfy that
default. Hand-authored Galaxy requires an explicit request. Existing Galaxy is
preserved during targeted repairs, not silently converted. Legacy explicit
`logic file/function/body` and `galaxy file/function/body` commands still accept
Galaxy source through guarded `script.plan`; they do not convert it into GUI.

Place the known starting bases, resources, armies and permanent guards in `Objects`
through Placement tools. Initialization binds to those placed identities rather
than creating the same roster again. Runtime creation is appropriate for actual
waves, reinforcements, summons and other dynamic spawns. Never add disposable
editor-only copies to conceal a runtime-only roster. Check `placement.scan` and
`placement.validate` unit counts before delivery: zero placed units is different
from missing Actor models or hidden Editor layers. Preload repair cannot turn a
runtime spawn into a placed object.

When the user requests a graphical organization, create real `Triggers`
categories and place executable elements there with `trigger.organize` or
`trigger.plan.create.folder`. Filesystem Galaxy folders are not a substitute.
Choose the actual map genre. Abilities, effect graphs, energy costs, cooldowns,
command-card buttons and XP/level progression belong in native Data by default.
Triggers coordinate the match, objectives, UI and persistence, issue native
ability orders and read/restore native veterancy. Do not implement a second
ability cooldown, damage or level system in periodic trigger code.

GUI plans and validation return a bounded `nativeProfile` review. Resolve known
original-generator risks before claiming full GUI readiness. `no_known_issues`
and XML `valid:true` do not establish native compilation. Named-library variable
types retain explicit TypeElement library bindings. Keep reusable library state
library-owned or pass arguments; a library's direct read of map globals can fail
because the original generator declares those globals later. A single literal
zero array bound collapsed to a scalar in the observed generator; an additional
Array tag did not repair it. New zero-bound declarations use a dedicated visible
global integer constant of zero for each dimension, in the same library. This
preserves the one-cell range for globals, fields and locals; it does not reuse or
change an existing user constant. Inspect `nativeProfile.loweredZeroBounds` and
verify the native result. Editing a generated helper produces a review finding,
not an automatic overwrite. Imported graphs are reviewed without this rewrite.
Do not silently relocate
existing variables/callbacks or replace their logic to obtain a passing test.
Expose hero abilities through native Data command cards. Do not duplicate them
with trigger Dialog buttons, automatic targeting or periodic cooldown displays
unless the user explicitly requests a separate ability interface.

Use an ASCII Galaxy identifier for every explicit GUI `Identifier`; keep the
localized display label separate. A trigger-valued Param uses `ValueType` plus
`ValueElement Type="Trigger"`, rather than a standalone `Trigger` child.

Use explicit level indices when overriding inherited per-level ability arrays.
For example, the instant/target recipe's `castIntroTime`, `castOutroTime` and
`finishTime` write the corresponding native timing at index0; an unindexed child
timing may append a later level while the
current ability keeps its parent timing. Unindexed arrays used deliberately for
native append semantics are a separate case. Ability phase timings do not create
a channeled effect; keep native effect lifetime/cancellation separate from cast
and finish duration.

Player-facing abilities and effects include native visual Actor/Model feedback
by default: cast, travel/movement, hit or area cues as appropriate, and matching
sound when useful. Intentionally invisible helpers/passives are explicit
exceptions. Damage or teleport mechanics alone are incomplete presentation.
Reuse verified native bindings, including Start/Stop timing, source/target host,
site operations and animation lifecycle. Validate model links separately from
actual native playback; do not call an effect visually verified from XML alone.

Point effects need a location-bearing actor event. Do not automatically add
`At Target`: it filtered out all 28 visual actors in the retained point-search
case, despite valid Data and working damage. An unscoped effect Start with
`SOpShadow` produced 28 visible triangles. This is a scoped native observation,
not a ban on `At Target` for unit effects. `data.presentation.check` reports
declared TargetPoint/At Target combinations for review without rejecting them.
For an attached module, bind its creation to the main unit actor lifecycle and
verify its selectable host, measured attachment and rendered position.

Configure the unit's main `CActorUnit` as well: retain native movement, attack,
death and other required lifecycle animation handling. Bind custom ability
cast/channel/recovery animation where the model supports it, with appropriate
start, interruption and completion behavior. A separate impact or area Model is
not unit animation. Verify available model sequences and actual playback instead
of guessing animation names or creating a second primary unit actor for a spell.

When duplicating a connected unit graph, remap actual owned references and Actor
tokens such as `unitName`, `effectAttack` and `effectImpact`. Include
the matching Action Actors even when their only effect binding is a root
`effectAttack` token rather than an explicit `On Terms="Effect..."` event.
Otherwise the copied weapon may deal damage without its native attack feedback.
Explicitly preserve
shared Model/Sound assets whose native defaults derive from `##id##`; a renamed
Action Actor must not invent missing launch/impact assets. A guard's references
to foreign abilities or state markers do not mean that those foreign systems
should be duplicated. Keep them shared unless the owned mechanics create them.
Include morph/merge forms in ownership, XP routing and pooled count limits; a
Gateway/WarpGate or transport/phasing transition must not bypass a build/army cap.
Private command faces retain standard icons and correct localized hotkey links;
rebind tooltip Data references when the duplicated objects have different stats.

When rebuilding a concrete Actor on a generic parent, compare effective movement
animation fields with the original, including `WalkAnimMoveSpeed`. A different
inherited value can slow the walk cycle even when unit speed is unchanged. Review
the effective `On` array indices, Terms, Send and Target together: unindexed entries
can merge with inherited events and retain an unrelated Target. Clear custom cast
animations on completion and interruption so they do not mask walking or attacks.
Append contiguously after the actual effective inherited range: sparse high
indices can create empty events and repeated native engine warnings. The bounded
`DATA_ACTOR_WALK_SPEED_REVIEW`, `DATA_ACTOR_EVENT_MERGE_REVIEW` and
`DATA_ACTOR_EVENT_SPARSE_REVIEW`
findings depend on available source declarations; silence is not proof of
equivalence. Compare the original and duplicate in recorded game playback.

When duplicating a unit and its Data graph, first inventory the Unit, Actor,
weapons, abilities, effects, behaviors, models and upgrades. Establish an
explicit old-to-new ID map for each component that is actually duplicated,
then update the links and Actor event terms that point to those copies, including
weapon events, upgrade effects and ability phases. Audit backlinks and inherited
references after the transaction. Preserve deliberately shared native dependencies
and their IDs; changing every string or cloning every referenced asset can break
shared effects, models, abilities and upgrades. A single `object.clone` only
copies one entry and does not remap its dependency graph. Verify the live Actor
and actual ability phases, including opening and closing animation, in the game;
damage and a weapon's own animation do not prove the unit's transformation played.

Before adding an ability button, inspect the inherited card as well as local
entries with `data.card.check`. Instant/target recipes enforce known inherited
slot, cell and shared-face conflicts; use `card.conflictReason` only for an
intentional conditional binding and test the condition in the native UI. Unknown
merge semantics remain unverified. Two visible abilities must not accidentally reuse one hotkey-bearing
Button face. Use a distinct Button/hotkey and accurate tooltip when mechanics
differ. Native user hotkey profiles still require runtime review. Measure effect
scale against the unit and intended area; enlarging a model is not an art pass.
Compare native camera target readback with the requested target: map bounds can
clamp an apparently successful camera call. A visible conflict warning or clipped
effect remains an unresolved UI/presentation finding even when Data mechanics pass.

## Logic ownership

For missions, these five top-level systems are a recommended starting point:

```text
FUNCTIONS
MAIN
GAMEPLAY
OBJECTIVES
CINEMATICS
```

Five is a recommendation, not a required count or a maximum. Use fewer or more
folders and genre-appropriate names when the map needs them. Explicit folder
lists override the template; preserve established organization. Do not add empty
systems just to reach five. Use English UPPER_SNAKE_CASE subfolders only when needed. Shared helpers belong
in FUNCTIONS; startup and coordination in MAIN; mechanics, waves and gameplay UI
in their owning GAMEPLAY system; native tasks in OBJECTIVES; scenes and their
dialogue in CINEMATICS. Dedicated helpers and state stay with their system. Local
variables stay inside their trigger/function. No MISC/OTHER catch-all folders.

`project.organize genre=mission` defaults to native GUI folders and preserves
existing executable logic. Explicit `target=galaxy` retains the legacy script
scaffolding and versioned ownership manifest. That scaffold is not connected to
InitMap until initialization is implemented and explicitly connected.
Other genres start with FUNCTIONS, MAIN and GAMEPLAY, adding necessary systems.

For GUI, `trigger.organize` accepts nested folder paths and exact element IDs.
Its order requests reorder exact folder members. It preserves executable XML and external libraries, reuses categories and
localizes new category names. Existing unrelated folders are reported rather
than silently reassigned. `trigger.plan.create.folder` assigns the new trigger
and newly created global declarations/helpers to the same system. Set create.genre for a non-mission map. Legacy
`create.category` remains compatible and reuses existing folders.

Native GUI event declarations and runtime `TriggerAddEvent*` registration are
different operations. Runtime registration needs an explicit target `trigger`
expression and must preserve the original call, argument order and evaluation
timing; do not move it into initialization or force an event-only function into
an ordinary action. Preserve reference parameters, `structref`, nested arrays and
callback semantics without adding unsolicited checks. Unsupported representation
must remain an explicit limitation. See [GUI preservation requirements](TRIGGER_MCP.md#conversion-preservation-requirements).

The complete supplied convention is in [TRIGGER_ORGANIZATION_PROTOCOL.md](TRIGGER_ORGANIZATION_PROTOCOL.md).

## Terrain composition

For a new map described in one brief, use `world.plan_intent` with its zones,
relative positions, connections, style and gameplay roles. Use the detailed
`world.plan` when the design specifies exact geometry. Keep the same intent
when comparing seeds.
See [procedural world generation](WORLD_GENERATION.md#generate-from-one-brief).

Design in this order before the first full build.

1. Define the gameplay idea, the purpose of each zone and what the player
   should recognize on approach.
2. Plan the spatial architecture and major relief together. Fit bases,
   courtyards, terraces, walls and crossings to the terrain and reserve the
   circulation that connects them. Use `world.skeleton` to review the silhouette,
   elevation changes and access before judging the finished scene.
3. Assign materials to surfaces by purpose. Choose focal structures, related
   equipment and smaller decor that follow the terrain and circulation. Use
   the resolved plan ID with `world.build` and review the result in the Editor.

Set the playable boundary in the brief before fitting the terrain. Give
outside landforms and scenery a distinct visual purpose. For example, use an
irregular wooded fringe in a jungle and broken rock banks in a canyon. Keep
the background materials in the same biome and use the visible terrain
contour to explain the boundary. Reserve routes, ramp landings, mineral
approaches, spawn pads and objective circles before placing scenery. Place
forces at the bases, posts and approach points that explain what they do.
Review the boundary and route readability in overview and gameplay views.
Give forested backdrops canopy along all sides with irregular depth. Choose
different decor for cliff ledges, wet banks, occupied sites and ruins. Place
small stones and roots around actual cliff faces, and check that native cliffs
in a basin leave enough open water to read as islands or a rocky shoreline.

Turn a reference-derived rule into a plan field when the generator can enforce
it. Use [linked decor groups](WORLD_GENERATION.md#linked-decor-groups)
to connect equipment and storage. Use an unpainted passage where the terrain
itself defines the approach. When the main silhouette, access or connection to
the relief reads poorly in the generated frame, revise the layout and landforms
before revisiting detailed decoration.

For generated missions, apply the [landscape composition rules](WORLD_GENERATION.md#landscape-composition-rules).
In generation briefs, identify natural land as `biome: natural`. Use the
campaign landscape and ask the generator for a `ravine` or `massif` where
rock walls should shape the scene. Describe the region and reserved approach
and let the seeded planner draw the cliff contour. Use straight edges where
they serve engineered pads, roads or retaining walls. Include the material
transition, shore or valley-floor detail, and functional decor clusters in
the first generation brief. Use broad blends on natural ground and thin
physical edges at engineered material changes. When a scene includes an
important cliff, inspect its base and adjacent floor in a close original
Editor frame before delivering the first version.

Give each base or sanctuary floor a continuous primary material. Use secondary
materials for specific spaces such as a vehicle lane, landing or work bay.
Blend exposed soil and foliage over irregular shoulders. Align hard seams with
a built edge or intentional markings. Review apparent stripes or repeated seams
in native close-ups at two viewing angles and at full image resolution. Compare
the texture masks and height data before deciding whether the pattern comes from
the generated terrain or the renderer.

For a campaign-style facility, choose the stock biome lighting and review
mission-local fog overrides before painting the first pass. Give dirt, concrete,
and metal distinct roles. Feather natural materials and break up broad bare
ground with terrain-appropriate wear, such as MarSaraDirtCracked on dry ground.
Give manufactured pads a narrow, deliberate edge. Follow that edge with
white lane decals, a curb, or low functional props where the reference supports
them. On Mar Sara, the stock Decal Actor variation 3 is the white stripe.
Its long axis is local Y. Align it with the edge before placing a run.
Leave a deliberate gap at the gate and align the approach marks with travel.
Lay pipes out as connected runs with fittings and keep them clear of entrances.
Review the material seam, gate, and pipe junctions in the native close-up.

For a Mar Sara holdout, define a new circulation diagram and reserve both
crossings before carving channels. Vary cliff widths along their course and
inset upper shelves. Group rock, scree and vegetation at bends. Lay a readable
worn road through the exterior yards and separate the fort into service pads
with trim, light and low equipment. Block out infestation and abandoned yards
as distinct pockets. Include the whole-map view and a close defensive view in
the first delivery. Sample the roads on the exported map. Retain the terrain
profiles, road control points, fog and random seed as reusable recipe inputs.

For early Wings of Liberty scenery, choose a focal structure and recurring decor
families before setting the unique Actor budget. Group industrial props by use:
put loading equipment beside cargo, utility props beside machinery, and defense
props by access lanes. Resolve compatible Actors through the installed game and
use the [world generation guide](WORLD_GENERATION.md) to define those relationships.

For early Wings of Liberty, use the [opening-mission composition study](WOL_OPENING_COMPOSITION.md)
to select the anchor, recurring decor families and placement runs before setting
the unique Actor budget. Track stock roster coverage across campaign locations.

Describe tileset/biome, zone function, architecture, condition and gameplay
constraints separately. Operational, abandoned, damaged, destroyed and absent
are different states. Variety alone does not justify wreckage or fire.

1. Reserve routes, gates, resources, building pads and exclusion masks.
2. Build major heights, native cliffs and ramps, then inspect connectivity.
3. Paint functional texture regions, local transitions and accents.
4. Place anchored structures and measured infrastructure groups.
5. Add irregular vegetation clusters and quieter clearings.
6. Add supported foliage and surface markings separately.
7. Resnap after height edits and inspect overview/gameplay-camera previews.
8. After final landscape edits, use `map.minimap.rebuild` with its default native
   backend. `dryRun=false` queues an owned original Editor full-map render. Poll
   `editor.job`, then repeat the rebuild with `jobId` and `dryRun=false` to stage
   its textured image; save with `map.save`, then export. The explicit
   `backend=overview` is a draft gray ModKit image, not final minimap acceptance.
   A foundation's neutral preview is not an updated landscape overview. Verify
   the standard textured minimap in game, with unit dots/camera alignment and
   normal fog/vision. Do not reveal terrain or change fog to conceal an image bug.
   Ordinary save/reopen need not rebuild Minimap.tga.

Distinguish full terrain dimensions, visible camera area and MapInfo playable
bounds before placing gameplay units or selecting spell test points. Supported
MapInfo bounds use left/bottom inclusive, right/top exclusive coordinates.
New Unit pivots and moves outside them reject by default. An explicit
`outsidePlayableReason` records intentional staging, but does not prevent the
engine from clamping a unit. Missing/unsupported MapInfo remains unverified.
Compare requested and observed positions before diagnosing effect radius/range.

For organic ground, use a related material base and regional
`materials.patches` where appropriate. Patches can retain an existing background,
blend coherent soil/litter/grass shapes and apply declared height/slope filters.
Keep functional roads and pads readable. Long solid strips and overlapping
canopy masks need a visual review even when their counts and spacing are valid.

Use `terrain.catalog` to inspect tileset sections and source location candidates.
Use `terrain.texture.copy_region` to plan a texture-only rectangular transfer.
Pass the minimum native cell coordinates and dimensions in cells. The target
bank must already define all used material IDs. Leave `donorDirectory` out to
copy within the current plan, including earlier brush edits in that plan.
Explicit donor directories are checked again before apply and save.
Use `terrain.vision.inspect/paint/fill/copy_region` for authored line-of-sight
and unrevealable masks. Paint one mode or clear all three in a selection.
Use `terrain.creep.inspect/paint/fill/copy_region` for the permanent and
growth-disallowed masks. Add/remove edits permanent creep. Allow/disallow
edits growth restrictions and preserves permanent creep beneath them.
Use `terrain.pathing.brush` to add or remove one of the seven Editor pathing
types. An area covers whole cells. Use `cells[].mask` for exact native coverage
bits. Movement types replace each other at the painted bits. No Building and
No Burrowing can coexist with them. `terrain.pathing.inspect` samples masks,
`terrain.pathing.fill_region` fills a connected area, and `terrain.pathing.copy_region`
copies all seven masks. The raw ModKit tools keep the old `clearPathing` spelling
for the `Pcl` mask, which the Editor names Cliff Blocking.
Mask fills follow four-connected cells with the same saved cliff, pathing,
vision or creep value. A regional copy includes zeroes and preserves other
components. Legacy painted-layer files stay byte-identical. Geometry hiding
uses `terrain.hide/show`.
Use `terrain.style` to retrieve one profile and a bounded Actor shortlist checked
against the target catalog. Actor, Model, TerrainObject and TerrainTex are separate
namespaces; a foliage Model cannot be placed as an Actor doodad.
Pass the location's `condition` when choosing its style shortlist. Automatic
composition excludes named wreckage for operational/abandoned defaults; explicit
asset choices remain reviewable. Use bounded target `browse.search` when the
observed tileset references omit an otherwise compatible prop, then measure it.

`terrain.compose` supports named forest/natural clusters and explicit measured
anchor-relative groups for base entrances, service yards and ruins. Polygon
decoration areas can follow irregular terrain; rectangular/circular exclusions
reserve routes and work areas. Forest density uses seeded clusters, spacing,
water, hole, slope and protection checks. Constructed recipes accept explicit measured members. For ready groups, use
`terrain.prefab` / `terrain.assemble`: geometry measurements generate those
members with reserved routes. Inspect `terrain.measure` and
`terrain.palette_preview` before choosing objects. See
[Measured decor and visual palettes](DECOR_VISUAL_WORKFLOW.md).

Composition state stores seed, parameters and owned object fingerprints. Repeating
a composition replaces its owned objects without duplicating them. Manual edits
to an owned object stop replacement. Unrelated objects remain independent.
Objects, component registration and ownership state are saved as one transaction;
terrain/dependency changes invalidate a staged save.

Owned woodland locations can use explicit `config.clusterCount` and
`config.clusterRadius` to reuse the scatter clustering already available in
`terrain.compose`. Reserve routes first, then give canopy and understory their
own spacing and grouping. Unspecified clustering retains the established uniform
layout; it is not automatically added to every biome or infrastructure zone.
Clustering controls object centers and does not establish engine collision or
art quality. Impossible density rejects instead of silently becoming uniform.

For incremental location terrain and decoration, use the named intent form of
`terrain.landscape.plan` or `terrain landscape file=...` in the compact interface.
Bind an existing relevant test suite with `intent.routeSource` and an explicit
`clearWidth` before adding decor around established gameplay routes. Test
tolerances are not design widths. This reserves positive route and formation
lanes without painting them; blocked crossings and native pathing stay separate.
Declare real overlay dependencies; repeated definitions are no-ops, and parent
changes rebuild their dependants. Preserve the ownership record with the complete
Terrain transaction. See [incremental locations](LANDSCAPE_OWNERSHIP.md) for the
supported channels and remaining native/art-review limits.

For intended building locations already declared by exact `game.pads` checks,
bind `intent.padSource` with the test file and explicit per-pad `clearWidth` and
`clearHeight`. This reserves decoration space through the same owned transaction.
Do not infer an engine footprint from a rendered Model or turn a diagnostic
nearby candidate into an exact authored pad. Resolve unselected owned conflicts
by reviewing the named zones, preserve unrelated/manual work, then export and
run the native placement suite. Reservation alone is not a predicate/build-order
or navigation verdict.

## Evidence and limits

Original Editor checks are available through the optional pinned
[SC2NativeToolkit integration](NATIVE_EDITOR.md): `editor.check` queues saved
archive load/Data diagnostics, native GUI compilation and save/reopen comparison;
poll `editor.job`. `editor.capture` is the separate original-render check.
`map.preview` remains the fast ModKit preview. These are explicit native jobs,
not automatic effects of offline validation or authoring plan mode. Unknown
diagnostics stay unknown; original Editor acceptance does not prove gameplay.

Before normal-order tests, compare the live player roster from `game.attach` or
`game.status` with every tested unit owner. A placed unit can exist for a player
whose live type is `None`; finding the unit does not establish a playing owner.
Configure intended participants through Settings and keep deliberate neutral or
inactive-owner cases explicit. Order submission alone does not prove execution.

Record pass, fail, not_checked or not_applicable with actual evidence. Static
checks do not prove visual cliff closure, unit navigation, buildability or runtime
performance. Use `project.check` and module validation, then actual preview images.
SC2 Editor/game validation is reported only when performed or confirmed by the user.

Read `game.diagnostics` immediately after every test launch and again after the
tested ability or action. Follow returned continuations without skipping to the
latest cursor; retain coverage, dropped entries and unavailable sources. Read
the owned Editor Messages/Console after native checks. Missing visual models
still require actor/asset and rendered-frame investigation when no error is
reported. Empty partial diagnostics do not prove that all subsystems are clear.

### Regression review before delivery

Apply this review to changed scope. Reuse relevant retained evidence; these rows
do not require replaying accepted fixtures or launching an unauthorized test.

| Reproduced failure | Future authoring and acceptance rule |
| --- | --- |
| Objects listed but invisible in the Editor | Preserve the native placement/preload contract through `map.prepare_editor`/`map.export`. Review actual 3D visibility when changed; a list entry, in-game spawn or manually inserted refresh object does not establish generator acceptance. |
| Black or gray/white minimap despite vision | Use the default native `map.minimap.rebuild` workflow and review actual terrain textures, dots and camera alignment. Preserve intended fog/vision; extra reveal is not an image repair. |
| Damage works but the visual model is absent | Review `data.presentation.check`, including point-effect `eventScopeReview`, native actor lifetime and rendered frames. Actor counts and damage alone do not establish visible playback. Preserve main-unit animations and verify attachment hosts/site operations where changed. |
| A silent console is treated as success | Read launch/action diagnostics and original Editor Messages/Console. Follow continuations; retain warnings and partial/unavailable coverage. |
| The same generated defect returns on another map | Fix the reusable writer/recipe or authoring rule, retain a focused regression where meaningful, then apply the map repair through MCP. Keep remaining native/art limits explicit. |

The [textured minimap and point-effect observation](verification/native-textured-minimap-2026-10-26.json)
is the retained control for these two repaired cases, not proof of every future
map, model, fog transition or viewport.

The catalog's 32x32 counts are broad source observations or authored suggestions,
not quotas. Catalog location fragments are reference candidates. The current
composition adapter does not reconstruct the native foliage distribution engine
or certify engine collision footprints. Geometry dimensions and visual
connection candidates are available through the measured decor tools.

Even native placement searches need explicit result review. The verified SC2
profile can snap an off-grid request to a different center with range0. Preserve
both requested and returned coordinates. Default placement tests enforce the
observed power/creep restrictions, while explicit tests=0 can bypass them; do not
make that override a silent default or call a nearby candidate exact placement.
Placement predicates do not by themselves check build orders, costs or tech.

For a ground-topology question, declare explicit `game.pathing` passable/connected
checks and `game.nativeProbe` timing. Keep point passability, point connectivity,
placement and unit arrival distinct. An occupied endpoint may remain connected
while not passable. A native false result is not a timeout, a diagnosis of its
cause or a unit-footprint test. The private query pass closes before ordinary
gameplay, so its state is not silently combined with later movement evidence.

For supported compact spells, commit inspected main-unit `cast`/`channel`/`finish`
sequences with mechanics, effect Actors, command card and preloads in one
`data spell` group. Use `data.unit.presentation` to shortlist unresolved main
Actors/Models and stale weapon selectors; declared links remain separate from
asset and native playback evidence. After native tests, `project.test.review`
reuses hash-confirmed frames without replay. Inspect the actual pixels and record
concrete image-bound findings with `project.test.observe`. These agent notes do
not constitute human approval, visual certification or an automatic repair.

## Standard unit presentation

A model assignment alone does not copy the native unit panel or attack events.
For derived player-facing units, use `data unit` with its native source Actor;
retain UnitIcon, HeroIcon, GroupIcon, Wireframe, LifeArmorIcon and applicable shield
icons along with the main Actor's attack, movement and death presentation. Keep
source asset identity tokens bound to the source; remap only the actual duplicated
catalog identities. A custom unit must not acquire an invented texture path.

Inspect `data unit.presentation unit=Hero` and resolve selection/armor/attack
review findings before delivery. Ordinary Data validation also warns about a
narrow generic-parent clone missing presentation declared by its native source.
Existing stripped Actors can be repaired explicitly with
`data unit.presentation.repair unit=Hero actor=HeroActor sourceActor=Marine`.
The selected native UI groups are replaced; missing native attack handlers are
added while custom spell events, models, scales and attached modules remain.
Intentional custom icons or invisible helpers are explicit exceptions. Existing
conflicting manual attack handlers and unsupported source layers require review;
static Data restoration does not prove native animation playback.
