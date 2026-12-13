# Mission authoring and extension SDK v1

SC2EditorMCP plans and builds maps. Its optional [SC2EditorToolkit backend](https://github.com/VoVanRusLvSC2/SC2EditorToolkit) runs the original Editor for native compilation, Data diagnostics, captures and save/reopen verification.

## Connect mission objectives to the map

### Plan a complete campaign before building

Start with a [version 1 campaign design](../examples/mission-sdk/last-shift.campaign.json).
Copy it into the active workspace and call `world.plan_campaign`:

```json
{"file":"last-shift.campaign.json","seed":49073}
```

An inline `design` works as well. The same input and seed determine the layout.
The response contains the editable resolved plan and three scales of drawings:
the whole operation, district routes/materials/forces, and the technical grid,
sectors and relief. Set `views:false` when you only need the plan ID and the
preflight measurements. Rendering a plan creates no map archive.

### Freeze a campaign before writing the archive

Use the optional `planning` object on `world.plan_campaign`, `world.plan` or
`world.plan_intent`. Existing calls without it retain their build behavior.
For an end-to-end run use `node scripts/world-autobuild.mjs ROOT DESIGN.json 49073 --staged`.
Choose `--layout` at planning time for the matching layout build.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `world.plan_campaign` | `{"file":"last-shift.campaign.json","seed":49073,"planning":{"throughLevel":1}}` | A concept and a revision for the selected route graph |
| `world.skeleton` | `{"planId":"<concept>","planning":{"throughLevel":2}}` | Approach geometry, courts, reservations and the three district sheets |
| `world.skeleton` | `{"planId":"<districts>","planning":{"throughLevel":3}}` | Final components, native cell data and planned placements |
| `world.skeleton` | `{"planId":"<atlas>","cell":{"x":82,"y":78}}` | Vertex heights, eight mask layers, object records, local action and route |
| `world.build` | `{"planId":"<atlas>"}` | Archive from the approved snapshot with full component readback |
| `world.verify` | `{"planId":"<atlas>","revision":"<archive hash>"}` | Identity and available audit evidence |

The cell result includes `design` (entries, landmark, reveal, action and exits)
and `passages` for every road crossing the cell. The legacy `route` and `section`
still describe the primary road. Section widths measure clearance from placed
footprints. Check terrain pathing and squad movement separately. An entry in
`reviewSightlines` identifies a planned camera line for inspection. It does
not prove a visible landmark. Events include intermediate waypoints and
return trips. The event picker starts at the objective centre when possible.
Use `Grid-5x5.html#cell=82,78` for a direct link in an exported atlas.

For campaigns with a reference policy, `stage.profile` checks each site's
declared source, role, revision and tile set against the installed catalog.
Only `measured` matches contribute to `matched`. Inspect `sites` for author
choices, unknown sources, outdated revisions and tile set mismatches.
A cell's `reference` records the design choice. Use the stage profile to
check its provenance. A complete profile carries no artistic score.

Replace placeholders with the returned hex IDs. With `planning:{}` World continues
automatically through level 3. It tries up to three distinct concepts supplied by
the composition search when a spatial check vetoes the first choice. Continuing
an explicit ID pins that choice. Unavailable resources and integrity failures
stop the operation. Set `planning.views:false` to skip drawings while keeping
the same checks. Select a scope of `full`, `layout` or `landscape` on the first
request. The scope is immutable for that chain.

Open `Grid-5x5.html`, select the 1×1 inspection mode and choose a block, then a
cell. The first row on screen is north. MCP mask values are indexed south to
north, then west to east, then by texture slot. Reserved space can be empty.
The movement mask is one input to clearance checks. Use the architecture audit
for the actual group and route. Planned events still require archive and game
evidence.

To add a light without regenerating the surface, call `world.skeleton` on an
atlas with `addLights:[{actor:"LightOmniYellow",at:{x:88,y:28},heightAboveGround:2,purpose:"Lift entry"}]`.
Use the returned revision for the next build. World resolves the actor against
the plan's dependencies, checks existing placements, repeats the movement
audit and rejects changes outside Objects and Preload.xml. The old atlas stays
available.

To test scene-wide lighting on a supported single-tileset campaign, use
`world.skeleton` with `campaignFill:{"exposure":1.5,"ambientGain":1.15}`.
This creates a map-local light preset and updates the tileset binding.
Exposure can range from 1 to 1.8. The optional ambient multiplier ranges
from 1.05 to 1.35. Omit it to preserve the previous setting. The existing
campaign lighting policy supports Agria, BelShir, Redstone, Tarsonis and
Valhalla. Compare every camera again after changing exposure, even when
only one scene looked dark.

For a paved engineered yard, set `yard.markings` to `safety`, `freight` or
`landing` in the campaign design. To add paint to an unmarked level 3 court
after reviewing its approach, call `world.skeleton` with a separate patch.

```json
{"planId":"<atlas>","markCourt":{"zone":"Lift","style":"landing"}}
```

This creates a child plan. Check `stage.courtRevision` for the number of
decals and changed components. The pair of stripes follows the final approach
and keeps the interaction disc clear. Landing brackets require support on both
sides. Confirm the floor material before explicitly marking a numbered slot.
The operation rejects missing support, repeat edits and exceeded budgets.

Each `dressing.clusters[]` can optionally specify `actors` to reserve that
cluster for particular props. Leave at least one general cluster for the
remaining actors. A cluster accepts up to 32 actor IDs. The native placement
checks still apply to every cluster.

On a natural site with an action area, set `understory: true` on a cluster to
bring small props closer to the action. Supply an explicit palette. For example,
use this cluster alongside the general clusters on a forest site.

```json
{"at":[0,0],"radius":10,"actors":["RockSmall","AgriaShrub","AgriaUnderbrush","Bush"],"understory":true}
```

The measured footprint radius must be at most 1.5 cells and the height at most
two units at the actual scale. The full footprint stays at least one cell
outside the action disc. Road clearance, terrain support and reserved positions
still apply. World places these clusters after ordinary dressing, quota
backfill, frontage and accents. They do not fill the regular zone quota.
The same small prop can appear in several clusters. Each requested cluster
needs at least one accepted placement.
If no model fits, planning reports `WORLD_UNDERSTORY_NO_SUPPORT`. Check the
site and cluster coordinates, then adjust the palette or move the cluster.

To add a measured group without moving the existing scene, pass `addGroups`
to `world.skeleton` on an architecture atlas. Each entry takes a zone ID and
the usual decor group properties. Groups run after dressing. For a relative
group, include its target in the same request. For example, a Valhalla
site named Lift can use this patch.

```json
{"planId":"<atlas>","addGroups":[{"zone":"Lift","id":"LiftApproach","placement":{"kind":"anchor","offset":{"x":-7,"y":0},"heading":90},"members":[{"actor":"LandingLights","count":2}]}]}
```

The new plan preserves the original concept and district decisions. The
solver checks the models against the existing objects, working floors and
access routes. A successful edit changes only Objects and optionally the
preload list. `stage.indexedCells` counts newly indexed cells. Older atlases
without footprint contact records receive a full index scan. Circulation
is always checked across the map. A cell can also return the IDs of groups
whose footprints cover it.

For a local material edit, call `world.skeleton` on a frozen plan with a
`paint` array of 1–32 terrain texture brushes. For example, on a Valhalla
plan whose local bank contains the selected material, use this request.

```json
{"planId":"<atlas>","paint":[{"texture":"Valhalla7","area":{"type":"corridor","points":[{"x":80,"y":28},{"x":88,"y":28}],"width":4},"strength":1,"edgeBlend":0.15}]}
```

On low graphics settings, projected decals may disappear. To preview a
textured landing strip, run
`node scripts/world-yard-inlay.mjs path/to/plan.json Lift Valhalla5 Valhalla4 Valhalla8`.
This prints a `world.skeleton` request for a level 3 plan. Substitute the site
ID and deck, lane and trim materials from its terrain bank. The template uses
the final approach tangent and checks the mask samples against the court and
gate. Use it on flat engineered yards with an approach at least six cells wide.
Review the result in the game before accepting the new plan.

The revision reports texture mask and sync changes. Check its warning codes
and compare images in the game before choosing the revision. Lighting and
painting are separate edits. Chain them by passing the new ID. To inspect
a result without rebuilding, open its grid and select a planned task, then a
cell. Its route cross-section in MCP reports the widest continuous gap between
known footprints. Terrain and actor clearance still require the movement audit.

For staged reviews, `world.critic` maps observations that need rework to
their earliest affected level. The response and saved review include the same
`repairPlan`, including camera, lighting and gameplay findings. A free-form
zone correction or a technical failure has `needsClassification: true` and
empty `levels` until the cause is known. Missing evidence alone does not
trigger an edit. `world.critic_refine` can apply an additive
lighting change directly to the chosen atlas. Other automatic composition
changes rebuild the scene and replay local paint in order. A supplied
candidate plan controls its own surface. The result still needs visual review.

The staged autobuilder saves `ArchiveReview.json` with the final archive
survey, tactical and event sheets, and the archive-to-plan comparison. It
rejects mismatched archive revisions. Runtime events require a separate
gameplay check.

The final plan owns its compressed `atlas.gz`. Keep it with `plan.json` and both
parent directories. Planning uses temporary components and creates no SC2Map.
The snapshot excludes the selectable minimap backend. Build generates that
preview and checks the packed component manifest including the selected minimap.
Two independent plans may have different generated localization IDs and native
version records. Rebuild the same frozen revision for exact content comparisons.

Use `compositionSearch.catalog` or `world.study_campaign.catalog` to select
`wol_main`, `hots_main`, `lotv_main` or `nova_main`. The default is `wol_main`.
Measured role coverage varies by campaign. Optional archive and frame verification
requires the corresponding source evidence.

For timing, run `node scripts/world-stages-benchmark.mjs --root ROOT --plan ID --x 82 --y 78 --samples 21`.
Use `--design FILE --seed 49073` in place of `--plan ID` to include campaign
planning. Optional `--lights JSON_ARRAY` and `--build` also measure local
edits and verified builds in that workspace. The first call and repeat
percentiles are separate. Peak RSS covers the MCP process. Use a disposable
workspace since each build saves evidence.

After building TypeScript, run `node scripts/world-quality-plans.mjs CONTROLS`
with a new output directory to exercise all 60 scheduled concept and district
cases. Each case records its design, decisions, source profile and resolved
specification hash. The control mission uses three fixed routes, one per seed.
Its five checkpoints cover approach, transition, reveal, interaction and finale.
The focused checkpoint gets a wider entrance. The four campaigns contribute
16 terrain palettes. The depot, woodland and settlement props come from the
Glass Orchard fixture. DominionLab has dedicated service clusters and a forest
finale moves the second service yard to the preceding checkpoint. The same source
role is pinned across the route. These inputs are intended for validation.
The report counts distinct specifications, not distinct geographies.

To continue one case in a local workspace with the game data installed, run
`node scripts/world-autobuild.mjs CONTROLS base-approach-49073.campaign.json 49073 --staged`.
This recomputes the plan with native resources, prepares the atlas, builds and
checks the archive. Keep the tests separate from the held-out gameplay captures.
Offline success cannot certify the third stage or the artistic target.

For a completed portable control set with `Builds.json`, run
`node scripts/world-quality-verify.mjs CONTROLS` with the native archive adapter.
Keep the input designs, decision files, archives and the hidden
`.sc2mcp-output/world` directory together. The check walks each plan chain,
hashes the atlas, reopens each archive and checks its components. Only the
build-time minimap is covered exclusively by the archive hash. A passing run
provides technical evidence. Independent visual review is still required.

For the Reserve Line controls, keep each playthrough in `CONTROLS/Play/CASE_ID`
with `Run.json` and the six original `Scene0.png` through `Scene5.png` captures.
Run `node scripts/world-quality-play.mjs CONTROLS` to check the five spatial
objectives, observed camera poses, hashes and the English Victory dialog.
Windows OCR reads the frames before and after the final movement. A missing
run, unavailable OCR or unconfirmed dialog leaves the result unknown.
Diagnostics can have partial coverage. The audit reports observed errors
and keeps coverage separate. The finale sample uses the final approach,
before the dialog obscures the scene. The script never launches the game.

Run `node scripts/world-quality-targets.mjs CONTROLS` to scout candidate
reference locations from role-matched groups on the same tileset. Each
radius-ten disc excludes the group used to shape the design and other
selected discs. The mission data still contributed to the source statistics.
The reference disc is centred on a cluster while the generated disc is
centred on an action. Counts of nearby doodad origins can flag sparse areas.
They do not measure screen coverage. Verify the camera in the original
mission, confirm the event phase and reserve the actual shots for review.
No reference frame or score is generated by this command.

To audit a real comparison, run
`node scripts/world-quality-pairs.mjs CONTROLS REFERENCES [ratings.json]`.
Run the targets command first. For each confirmed reference, supply
`REFERENCES/CASE_ID.png` and `REFERENCES/CASE_ID.json`. Use these fields in the
JSON file.

| Fields | Source |
| --- | --- |
| `id`, `campaign`, `mission`, `study`, `phase`, `moment` | Matching target record |
| `group` | Selected reference group ID |
| `phaseEvidence` | Observation explaining the equivalent moment in the original mission |
| `includeUI`, `sha256` | Set the first to true and use the exact PNG hash |
| `camera` | Measured `target` with `x` and `y`, plus `distance`, `pitch` and `yaw` |

The audit reopens the control archives, checks the playthroughs and compares
observed poses and frame dimensions. The two cameras can have different map
coordinates. Each must be within half a cell of its own target. An absent
reference is listed under `skipped`. Mismatched bytes or metadata are errors.
The first run produces a `ready` array. Save this array as the ratings file
and fill each `reviews` array with independent responses, each containing a
`reviewer` ID and a `score` object using the nine keys in `weights`. Keep
the supplied hashes so a changed map, frame or reference record invalidates
old votes. Rerun the same command with the ratings file. Confirm the original
source, phase meaning and reviewer independence separately.

Run `node scripts/world-quality-score.mjs` to emit the 60-case schedule. For each
case collect the candidate and reference capture hashes, archive revision, shared
camera and event phase, technical outcome and two independent absolute ratings.
Use `node scripts/world-quality-score.mjs ratings.json` for the weighted report.
The input schema and weights are in the script. Missing cases produce an unknown
result. The acceptance threshold is 95 overall and 90 in every campaign, with
no technical failures. Record A/B preference separately with
`scripts/world-blind-review.mjs`.

The [Quiet Spillway design](../examples/mission-sdk/quiet-spillway.campaign.json)
is an Agria example with a central basin, an escort around the east bank, a
rescue on the west bank and a counterattack during a hold. The preview
samples authored pools and crossings from the same water operations as
the map writer. These cells participate in the route preflight.

An outlined pool can also declare `shore` stretches. Each stretch uses a
zero-based `segment` connecting that outline vertex to the next. Give it
a purpose and an equipment or planting `pattern` with actors, a spacing
and an inset in world cells. It faces the dry side for either outline
direction. Add `pavement` with a material and width for a service bank.
The build checks water coverage, footprints and route clearance before
placing each group. The result lists the planned and fitted items.

To establish scale from an existing campaign, run
`world.survey_archive({archive:"Reference.SC2Map"})` and pass its returned path to
`world.study_campaign({referenceSurvey:"reference/Survey.json"})`. The report
measures terrain tiers, ramp density, paint weights, object density and the
annotated stages of the operation. Record the actor, successive encounters,
support base and recovery windows separately when studying the mission script.
Use `annotations.firstLook` for script-supported stops. Mark reconstructed
travel paths with `uncertain:true`. The report shows a 20-cell inventory per
base and assault, alongside the dominant owner's garrison within ten cells.
Set a site's `operationRole` to `approach`, `base`, `assault` or `exit` when its
map symbol needs an explicit role. A support base can be a side stop while the
escort follows the main march.

Use an escort beat to put that march into the playable mission. For example,
`{"kind":"escort","group":"RecoveryRig"}` in the beat's `task` sends the
named unit along the resolved road bends through each `through` site in order.
Declare a separate `lead` and place the machine as one mobile player-one unit
at the departure site. A later escort beat can pick it up at its previous
destination. Losing the machine before its final delivery ends the mission.
Reaching the destination with the lead alone does not deliver the machine.

Use `sideObjectives` for optional rescues. Give the objective an `id`, a
`site`, a `title`, a `description`, a `reward` shown in the plans, and the
site's neutral mobile `rescueGroup` with role `reserve`. To announce it after a
main stage, set `after` to that beat's ID. Otherwise the objective is active
from map start. An optional `through` array sets the infantry approach and the
terrain check verifies access. When the lead reaches the objective radius,
survivors join player one exactly once. Loss of the whole squad fails that
objective. The main mission can advance and end independently.

A hold task accepts up to three `waves` across the mission. Each wave specifies
`id`, `title`, the `from` staging site, `afterSeconds`, and `units` as
`[{ "catalogId": "Marine", "count": 3 }]`. Use `through` for intermediate sites,
`owner` for the hostile slot and `profile` for infantry or vehicle clearance.
The red approach ends at the hold site. As soon as the lead reaches the
specified continuous hold time, the wave spawns once and receives its route
as a group. Leaving the hold radius resets the hold timer. Waves that already
deployed stay deployed and their release flags remain set.

Set a wave's `minimumPassage` to require a wider approach for its formation.
The validator checks this width from the deployment point. Give the staging
site a yard and a route to the objective. A site's `lights` use local
`[across, along]` coordinates, the same basis as yard equipment. Supply a
native light Actor ID, a purpose and an optional `heightAboveGround`.

Pass the same `referenceSurvey` to `world.plan_campaign` to compare a design
before its first build. With `views:false` the planner compares measurements
without rendering sheets. After building, call `world.study_campaign` with
both `referenceSurvey` and `candidateSurvey` from the saved maps. Each criterion
includes its tolerance and a planning use. Unknown and estimated rows stay in
the total denominator. The 90% target refers to measured composition criteria.
Judge travel in SC2 and artistic readability from matched native views.

Use the study's `layoutBudget` when sizing an original design. Supply
`targetSize:[width,height]` before you have a candidate survey. By default the
budget uses the candidate size, or the reference size on its own. It gives
whole-map cell counts per tier, playable cells, ramps, placed unit records,
surface objects, dressing and occupied 5×5 sectors. These are proportional
planning estimates. Choose geometry, routes, encounter composition and scenic
clusters for the new mission. Each road through a planned court reserves its
own lane for movement and dressing clearance.

With two surveys, `reliefAdjustments` measures playable ground and the scenic
perimeter separately. Each row gives the candidate's current cell count, the
reference proportion scaled to that region's capacity and the signed change.
Bounds and cliff samples are required on both sides. A regional target is a
composition measurement. Use the mission route to decide where it belongs.

A road can carry a `flanks` array. The following item places a continuous cut on
the right of a hauling road from 26% through 70% of its length. Distances are
in SC2 cells. The setback starts at the reserved traffic edge, including stage
width overrides. A ridge uses `form:"ridge"`. Both follow the declared road
direction through its bends and compile into editable native cliff contours.

```json
{"id":"HaulCut","purpose":"Excavation beside the lower hauling road","form":"cut","side":"right","span":[0.26,0.70],"setback":5,"depth":7,"material":"Valhalla1"}
```

Add `dressing` to a flank to specify an equipment rhythm on its upper bank.
For example, use `{"actors":["SpacePlatformBarrier","Floodlight"],"spacing":4,"inset":2.1}`.
The planner shows the nominal station coordinates. The builder measures the
models and fits them locally against road clearance, existing footprints and
the baked cliff tier. The build returns the placements it could fit. Automatic
background dressing leaves the floor of a cut with this pattern clear.

For connected machinery, use a site's `decor` group with `formation:"run"`.
The first piece keeps its pivot at the group anchor. Pieces follow in list
order along the heading. The generator aligns the sides and spaces the facing
ends using the installed models' rotated horizontal bounds. Set `gap:0` for
touching bounds. Set a pipe's `alignLongAxis:true` to orient its longest
horizontal dimension along the run, then use `rotationOffset` for fine adjustment.
This models the ground plan. Inspect joint height and socket shape in the Editor.
When the design includes these groups, the technical plan also includes
`Equipment.html`. Each yard diagram shows its reserved lanes, group anchors,
headings, fit tolerance and the member order before the archive is built.

1. Define the goal, playable bounds, start and sites. Each site has a purpose and
   an observable trace of what happens there. Use absolute SC2 coordinates or a
   relative sector such as `northwest`. Positive Y is north.
2. Link the sites with roads. Supply a reason, width and any ordered bends.
   The sequence of beats supplies missing direct links; `through` reserves the
   specified intermediate sites. A service shortcut can remain narrow.
3. Give each working yard a floor, width, depth and approach. Choose an apron,
   dogleg or fork, or give it an explicit outline. Local coordinates are in SC2
   cells: positive X is right and positive Y points into the yard from the
   incoming road. The gate follows road bends across the yard rim. Place
   garrisons, buildings and workstations relative to this same frame. Use terrain
   contours for deliberate ridges and excavations; set floor materials and decor
   from the map's installed dependencies. Use `material` at the design level
   for a shared ground treatment and `mainPavement` for one continuous
   floor and shoulder along primary roads. A site or a link can override the
   finish. Sites on another tileset resolve their own materials.
   For a staged environment, set `dressing.actors` and provide local
   `clusters` with a center `at` and radius in cells. This keeps plant beds,
   workshops or storage islands grouped beside the aisle. A landmark's
   `faceZone` uses its measured model front. Supply a sourced variation rule
   in `facings` for a landmark the catalog does not cover.
4. Choose the actor and the order of playable tasks. A named `lead` selects
   one mobile player-one unit at the start. A `clear` task references an enemy
   group at the target, `hold` counts consecutive seconds at the site, and
   `reach` advances when the actor enters the radius. The actor's death ends the
   mission. Prose in `outcome` describes intent; additional scripted effects
   require corresponding gameplay logic.
5. Inspect the preflight receipt for the number of fitted forces and working
   courts, route lengths and minimum clearance by movement profile. Then pass
   the returned `planId` to `world.build`. The default full build writes the
   roster, colors, named objectives and editable triggers. Use `scope:layout`
   for placements without gameplay, or `scope:landscape` for scenery. Review
   actual Editor frames and test the objectives in the game before rating play.

### Use an existing mechanics pack

Pass an ordered `stages` list to either `world.plan_intent` or `world.plan`. This example uses four named zones connected in order. Set the start to Entry and the objective to Exit. The last stage must reference the objective.

```json
[
  {"id":"RestorePower","zone":"PowerStation","mechanic":"Power","title":"Power the crane"},
  {"id":"LoadCargo","zone":"Loader","mechanic":"Load","title":"Hold the loading point"},
  {"id":"Evacuate","zone":"Exit","mechanic":"Leave","title":"Reach extraction"}
]
```

A mechanic reserves a minimum paved approach width in map units along a shortest chain of declared links from the preceding stage. Set `via` in a stage to use an explicit sequence of intermediate zone IDs. An empty array requires a direct link. Trail samples on those links also respect the minimum. Other links keep their widths. Optional landforms shape the open objective site itself. A levelPad flattens the work surface, an overlook raises it by 1.5 world units and a sunkenYard lowers it by one. Each has a six-cell blended shoulder. Incompatible overlapping pads and river intersections are rejected. The terrain, structure clearance and route test planner consume the resulting geometry. Doors, ramps and bridge assets still need a route check in the game for the intended unit.

Each stage names one mechanic from the selected pack. The builder emits editable GUI triggers and a visible objective. The starting mission Marine must remain inside the radius for the specified consecutive one-second game ticks. Leaving or failing a condition resets that counter. Completing the last stage wins. Losing the Marine ends the mission in defeat. The example presents the loading activity as a timed objective. A separate transport, a crane animation, enemy waves and alternative endings require additional gameplay authoring.

## Supply a pack

The public entry point is `sc2editor-mcp/mission-sdk`. Build the project with `npm run build`. An external extension can install the local built checkout as a file dependency. The repository includes a [working JavaScript extension](../examples/mission-sdk/ore-yard.mjs). Choose one source per plan.

- Inline data: set `missionPack` on the spec or intent.
- Local JSON: pass workspace-relative `packFile` beside `spec` or `intent`.
- Trusted code: set the server environment variable `SC2_MISSION_PLUGINS` to a JSON object mapping IDs to absolute local module paths. For example, configure `{"OreYard":"D:/dev/SC2EditorMCP/examples/mission-sdk/ore-yard.mjs"}`. Pass `plugin: "OreYard"` beside the spec or intent. A code plugin runs with the server's permissions. Only the server operator configures these paths.

A module exports a default `defineMissionPlugin({ apiVersion: 1, id, createPack })`. The callback receives the seed, map dimensions and zone IDs. It returns a validated pack containing named mechanics and measured facings. The host freezes the resolved values in the hashed plan. Building that plan does not execute the extension again. Restart the server after changing plugin code. Independent clients can create JSON packs with `defineMissionPack` and use the same contract.

A mechanic declares `id`, `seconds`, `radius` and `approachWidth`. Optional `conditions` and `onComplete` accept typed GUI Condition and Action trees from the existing Trigger API. These compile against the installed SC2 libraries. Use immediate on-completion actions for predictable ordering. The example adds a chat notification and widens the cargo approach on larger maps. Unknown mechanics, duplicate IDs and incompatible API versions fail before the plan is saved.

## Face and mount measured models

A facing entry is keyed by exact Actor ID and variation. It supplies `frontDegrees` counterclockwise from east at native rotation zero, `standOff` in map cells, `height` in world units and a required observation source. Fixture rows can use the measured minimum wall inset and mounting height. The room dresser uses the corrected yaw when fitting and packing model bounds. Explicit fixture rotation is already a native placement rotation and takes precedence. The same Actor's other variations need their own measurements.

A mission zone landmark can set `faceZone` to another zone ID. Its measured front points toward that zone's actual generated center. Unknown front and coincident target produce a planning/build error. Without a requested direction the existing landmark behavior applies.

The initial five variation-zero profiles use numeric observations from [TeamAntioch's measured facing strip](https://github.com/TeamAntioch/sc2-adjutant/blob/69140d7e91edf27a8bfdc2765be69c051935daf6/packages/core/data/doodad-facings.json). For another model, set its rotation to zero in an Editor test scene, mark east, inspect the visible front, measure a wall offset and record the camera/evidence in the pack.

## Rebuild around manual edits

1. Keep the original `world.build` plan ID and archive revision. Edit a copy of the map. Save its workspace path and SHA-256.
2. Revise the design, keeping the seed and dimensions, and run the ordinary plan and build calls. Keep this second generator revision too.
3. Call `world.rebuild` with `basePlanId`, `baseRevision`, `planId`, `generatedRevision`, `editedArchive` and `editedSha256`. The result is a separate packed, reopened archive. Compare its receipts under `rebuild.kept` and `rebuild.updated`.
4. Run `world.verify` against the returned plan ID and merged revision. For the next iteration use the latest pure generator output as baseline and the merged, edited map as the new manual input.

The reconciler compares all eligible archive members on private copies. Disjoint doodad edits in Objects use original XML nodes and native IDs. Ambiguous IDs or concurrent changes to the same placement require review. Concurrent terrain-family or script-family changes require manual reconciliation. Changes to ground near a retained prop may still require visual and pathing checks. The world generator recomputes the candidate before merging, so this feature preserves editor work without promising incremental generation time. Archive reopen, Editor compilation and gameplay victory are recorded separately.
