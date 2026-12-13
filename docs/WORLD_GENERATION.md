# Procedural world generation

The MCP client turns the user's description into a versioned world specification. The server resolves installed palettes and compiles the layout, materials, structures, objects, lobby and triggers into a packed SC2Map. Use a profile with the mission module enabled.

For a new campaign, use [the campaign design workflow](MISSION_SDK.md#plan-a-complete-campaign-before-building).
One `world.plan_campaign` call fits the intended route, functional yards and forces, checks their clearance and draws three plan scales before the first map build.

Add [staged planning](MISSION_SDK.md#freeze-a-campaign-before-writing-the-archive) to freeze the
surface, objects and mission components before export. A `planning` object
opts in. Use `world.skeleton` to resume a level, inspect a native cell or
create a local revision. In this mode only level 3 is buildable. Without
that object the existing command flow below is unchanged.

## Seeded freight interception mission

Call `world.plan` with the following input, then call `world.build` with its returned `planId`. The client supplies no previous map, railway points, or zone coordinates.

```json
{"spec":{"generator":"rail-interception","name":"Ashswitch Junction","seed":812941,"width":208,"height":152}}
```

The brief supports widths 208–256 and heights 152–256 in increments of eight. Each district reserves terrain before the planner routes independent rail lines, ramp approaches and streets. The player commands the blue Terran depot and the opposing Terrans hold the customs fort and armored depot. Bring a Marine to each of the three marked crossings while a train passes. Losing the headquarters ends the mission.

The default `drainage: "dry"` carves the cuts and paints their beds. Request `"flooded"` explicitly for a water-bearing scenario. The build reopens the archive and reads the water table and player slots. Its `interceptions` list contains the marked positions and walking distances along the generated street graph. These distances exclude combat delays and off-road shortcuts.

Rail districts fit a rock cutting, freight yard and repair site around the three interception approaches. Buildings and industrial debris follow the track frontage. The build receipt lists placed actors in `tarsonisQuarters.railScenes`. Floor arrows are reserved for incoming train terminals, with at most one per entrance. The archive check verifies each placed arrow against its planned position and heading.

Freight signals occupy buildable decks overlooking the crossing whenever there is room. The high-cut objective requires a native ramp and an upper signal post. The Marine operates the post while the engine is detected independently on its own track. The generator keeps the walk from the street to the post clear, paints the service floors in concrete and calculates terrain shade from adjacent ruins and higher ground.

Dry freight districts blend dirt and dry grass over open ground, expose weathered concrete on streets, and reserve ballast for the tracks. Freight missions use a local Tarsonis lighting preset with the campaign exposure, color grading and directional colors. Dry freight yards attenuate terrain diffuse lighting to account for their exposed concrete. Fog height follows the generated rail bed elevation.

In a freight mission the single blue starting base has a Factory. Two Dominion garrisons control the opposing bases. The generator fits a separate neutral service station with a supply depot and two workers beside an open road. Nearby streets can receive additional freight and maintenance yards within the original decor budget. See `tarsonisControl.neutralStation` and `districtVerification.neutralStation` in the build receipt.

Dry freight bases finish their occupied upper decks and the upper approaches in
`TarsonisConcrete` slabs. Paint follows the bevels of the cliff footprint and
feathers inward at its edge. Loose `TarsonisRubble` belongs on the lower ground,
around ruined structures and under tracks.

Dry districts reserve the north and south backdrop for measured ruined
frontages. Before terrain and decoration, the freight planner checks both
gates of each base against the resolved street network. It compares pairs of
repair and transfer yards using complete footprints for a building, vehicle,
utility equipment and entrance light. Each candidate reserves a drive from a
specific street and records the connected base. The planner selects a pair on
the requested seed. If the original dry cuts block a rail or street corridor,
the planner checks smaller cut envelopes on the same seed before committing
the route layout.

The same footprint grades and paints the court and its drive, excludes cliff
strokes and keeps unrelated decoration out of the approach. Required props use
the reserved positions and are checked against resolved model geometry.
`freightArchitecture` reports the fit and the placed groups.

Ruined street blocks use a paved frontage, measured building slots and a
native cliff at the back or shoulder. A short loading apron meets the turning
verge, with a wreck or rubble on the upper level where the native crest fits
the model. A compact block fits the center when a
full street front would cover a route. The repair and transfer sectors expand
along the yard's own street or through a shared junction. Relief, paving and
decoration all use the same block outline. Archive verification checks required
props, raised cliff cells, native base ramps and drive clearance before
returning the map.

## Reference photo and detailed monochrome scheme

Use editor.capture in map mode to obtain a full-map Editor PNG. Keep its
completed editor.job receipt alongside the PNG. Call world.reference_scheme
with photo, receipt, and title. The generator verifies the photo hash and
renders its monochrome view at the native image resolution. The output PNG
retains visible rock edges, roads, buildings, and shadows. Scheme.json
records source provenance underneath .sc2mcp-output/reference-schemes.

Optional reviewed zones and links are kept in JSON for analysis. Each zone
has id, title, kind, column and row. Rows run north to south.
Supported kinds are fort, approach, crossing, ravine, infestation and yard.
Links contain from and to zone IDs. Map construction is a separate operation.

## Construction drawings for authored maps

Generate an engineering drawing after exporting and reopening an owned map.
Read physical heights and cliff levels from its saved terrain, and draw the
route axes, platform boundaries, and key placements from the authored plan.
Show the axis scale, elevation datum, separate cliff and contour lines, and
two sections through the important relief. Keep the numerical terrain grid
and object coordinates alongside the drawing so the author can reuse them.

### Green tactical briefing

Organize campaign comparisons into three zoom levels. Use the same orientation
and coordinate origin across levels. Each subject has one primary sheet.

| Level | Contents | Ready when |
| --- | --- | --- |
| 1. Mission concept | One overview image with the starting position, objective, factions, key locations and main progression. Pair maps on the same image for a comparison. | A reader can trace the mission from the start to its objective and explain the purpose of the main detour. |
| 2. Zone layout | Three maps show entrances and terrain, the two prevailing materials in each 25-cell sector, and concentrations of placed units and buildings by owner. | A reader can trace an approach, identify how its surface changes, and locate the forces at a destination. |
| 3. Technical atlas | Five-cell material blocks and mask weights, elevations and cliff sets, route profiles, units and owners, scenery and terrain objects. For archive analysis add a common map of points, regions and cameras. A separate scene map links conditions to targets and effects. | A reader can locate the object or block, retrieve its coordinates and properties, and trace each documented event to a source or identify its design-only status. |

`world.tactical_scheme` with architecture style returns the three district
sheets as `layoutPreview`, `districtMaterials` and `districtForces`.
The receipt lists available files in `planLevels`. Regional counts of zero
describe the saved map and are valid for a terrain-only campaign draft.
For level three call `world.trigger_scheme` with the matching archive.
`anchors` puts all three native types on one map, `preview` shows their use by
events, and `scenes` opens the searchable ID and source catalog. Use
`inventory` for separate type layers when symbols overlap. Show missing
or unresolved source data explicitly. A static script reference and observed
gameplay are separate evidence.

Region footprints retain their component shapes under one native ID. Read
circles from center and radius, rectangles from native quad bounds, and
diamonds from center, width and height. Both maps use the same outlines.
A negative shape cuts the fill out of its own region and has a dashed rim.
The catalog lists each part and identifies unrecognized shape types.

The briefing uses the ModKit world renderer's amber region outlines and yellow
selection accent. Start and objective tags identify the mission endpoints.
Event markers and their cards share a symbol: red diamonds for one-off events,
yellow frames for cinematics and blue circles for AI and gameplay. A reviewed
event can set `presentation` to `once`, `cinematic` or `gameplay`.
The movement sheet shows saved doodad positions within six cells of a terrain
object's bounds, with a scaled detail of the most decorated object. The margin
is a drawing convention. Travel widths come from the separate movement audit.

Call `world.compare_plans` with `reference` and `candidate`, each containing
an `archive` and its matching `survey`. The output directory has a portable
HTML report, a JSON manifest, paired PNGs (reference on the left), numeric
inspectors and per-map evidence. No external renderer service or image model
is involved. The overview selects surveyed road axes near the starting
position, bases and objective, points them toward their destinations and
prints endpoint coordinates. District force rings describe placed objects.
For scenario interpretation, either supply reviewed `events` or use the
automatic literal Galaxy bindings. Mark design-only events with an explicit
map position and an empty source list.

`world.survey_archive` reads a saved map into the same validated survey
format. It records the archive hash and indicates whether each layer is
archived, interpreted or missing. Roads and mission annotations can be
supplied in `annotations`. The reader retains unresolved water as unknown
and leaves legacy `MapInfo` bounds unavailable when their layout is
unsupported. Archived maps in `world.compare_plans` can omit the survey
path to run this reader automatically. A pre-build candidate still supplies
the survey from its saved `world.skeleton`.

The comparison reports connected cliff and water components and the mix of
buildings, workers, mobile forces and resources around paired bases. Where
both stops can be paired and the reference has a footprint and measured
roster, `Base-Targets.json` proposes `scaleTarget` values. Review the
dominant owner on each map and the suggested tolerances before authoring
them. The file proposes rules from the reference measurements.

Use `architecture.scenes` to describe a scene once with its phase, site,
condition, effect and event marker. `architecture.actorJourney` attaches
an ordered list of scene IDs to a planned journey. The skeleton and packed
survey can populate the event sheet directly. An explicit comparison event
list or observed archive script takes precedence. Design scenes and routes
carry design evidence and do not create Galaxy code.

For comparable native views, pass `nativeFrames` to `world.compare_plans`.
Each entry has an ID, title, purpose, and reference and candidate `photo`
and `receipt` paths from `editor.capture`. Both files have to match the
archive revision and verified frame hash. Viewport captures use the same
backend, pitch, yaw, roll, camera distance and field of view. The report
includes paired images, per-region contrast and brightness measurements,
and pending artistic review. A full-map pair can have different map sizes.
The generated architecture report also includes proposed terrain camera
requests for authored sites with a view.

When `world.plan_intent` has declared layout variants and a court or base
scale requirement, it checks candidates in seeded order and retains the
rejected variant IDs and causes. These are attempts within one call at the
same seed. A catalog, archive or configuration error still stops the call.
See the [campaign research source register](CAMPAIGN_RESEARCH_SOURCES.md) for
the external techniques and their local verification paths.

Call `world.tactical_scheme` with `survey` set to the workspace path of the
authored map's terrain survey JSON. Use `version: 1`, `name`, `width`, `height`,
and `source.gridOrigin: "southwest"`. Give `heightRows` and `cliffLevels` one
sample per vertex (`height + 1` rows by `width + 1` columns). Give
`cliffMeshCells` one flag per cell (`height` by `width`). Optional `roads`
map route IDs to `[x, y]` polylines. Optional `features` supply a `title`
and `xy` or `outline`. Optional `placements` supply `kind`, `id`,
`x`, `y`, and available `rotation` (radians) and `scale`.

The renderer derives hillshade, contours and cliff edges from the terrain
samples and adds map markers using the authored coordinates. It returns a PNG
and JSON receipt under `.sc2mcp-output/tactical-schemes`. Review the overview
before delivery and edit the source plan if a route or marker needs moving.

Set `style: "architecture"` on `world.tactical_scheme` to show the
five-cell grid, route widths, walls, ramp directions and playable boundary.
The survey can specify `roadWidths` by route ID, `walls` as polylines,
`ramps` as uphill segments, `platforms` as outlines, `playable` as a bounds
rectangle, and a `role` for each indexed site. Pass `style: "architecture"`
to `world.skeleton` to derive those layers from a world plan. Supply an
optional `brief` with `goal`, ordered `stages`, and `zones` keyed by zone ID.
The first sheet shows the structure of the mission. The interactive grid
and its JSON cover the entire map in 5×5 blocks, including partial edge
blocks, with terrain levels, materials and relationships to routes and zones.
Keep the editable survey beside the three zoom levels.

The detailed plan shows a material swatch for each map cell. A color
represents the dominant texture at that cell's center. The mixture uses
the sum of saved mask weights from all 8×8 texels per cell and keeps the
count of texels shared by several textures. Block entries include indexed
objects with catalog IDs, owners and placement centers. Zone entries link
to their blocks and summarize the material and object counts. An archive
survey can populate the same fields from saved placements, including native
terrain objects. The viewer identifies known terrain-object masks that cover
the selected block. A skeleton reports the placements resolved during planning.

Select a block to see its material mosaic at its coordinates on the map.
The coverage toggle colors the entire plan and displays the material key.
When the survey supplies material cells, the export also includes
`Materials.png`, which overlays those cells on the detailed plan. Optional
`coverageMarkers` entries with `at: [x, y]` and `title` label up to four
blocks on that image.

The atlas groups the detailed plan into 25×25 sectors aligned to the
southwest origin, including partial sectors at the edges. Each sector records
the role and area of its zones, texture weights, placements grouped by
catalog ID and owner, tier areas, slope classes, ramp IDs, and route segments.
Use the sector inspector or switch to 5×5 for placement centers. Numbered
routes include the axis coordinates, length, elevation profile, and the
planned corridor bounds when the input supplies its width.

`Sectors-25x25.png` marks units and buildings by owner. `Relief.png`
shows 8–22° slopes, slopes of 22° or more, and cells crossed by a native
tier boundary.
Numbered upper landings are four-connected same-tier surfaces of at least
nine cells above the lowest positive dry playable tier. The inventory counts
these separately from cliff cells and ramps. When the flat native water
table and local catalog state are available, the water layer shows painted
cell centers below the default plane. Painted cells without a resolved
plane are shown separately.

The optional `cliffTiles` survey layer retains the native 2×2 tile origin,
cliff set ID, flags and variant. The sector and block inspectors list the
set, cliff and ramp tile counts, and the range of measured height differences
across the cliff tiles. The sector image and viewer color the cliff sets
separately. These type counts and height differences complement the
geometric tier boundary and raised-platform measurements.

An agent can read `Concept.json` for the mission goal, `Grid-5x5.json` for
the per-zone and per-block plan, `Atlas.json` for the sector and route
measurements, and `Survey.json` for terrain vertices,
route axes and placement coordinates. Keep the world spec with the survey
to rebuild an authored layout using the same generator.

The installed Nova Covert Ops visual references can be located through CASC.
Search `ui_nova_storymode_briefing_01_map.dds` and
`ui_nova_storymode_briefing_06_map_quadrant_01.dds` under
`mods/novastoryassets.sc2mod/base.sc2assets/assets/textures/`. Use the hierarchy
of dark shaded relief, edges, routes and landmarks as reference for original
schematics. Generate the preview from the authored map's survey.

## Generate from one brief

Open Mar Sara campaign missions can use `artRole: "industrial"` on a zone
connected by road. Where space allows, the planner fits a working court with
a graded service drive, crane or garage, equipment and lighting. The same
component lays out the repair and loading courts in dry Tarsonis freight
missions. Shared reservations protect the pavement, approach and props during
relief and decoration. Mar Sara uses a dirt apron and locally worn concrete.
Tarsonis uses concrete with an equipment plate. The build returns the
planned and placed groups in `workYards` and `builtWorkYards`, and checks the
placed objects and approach against the reopened map.

For seeded alternatives to the entire composition, add `layoutVariants` to a
`world.plan_intent` brief. The existing zones and links define the `base`
layout. Each named variant can move independent zones to new `sectors` and
replace the `links` or `basins`. An empty variant basin list removes the base
basins. Keep the same zone IDs and roles so objectives and actors follow the
chosen layout. The planner uses the seed to order the choices, tries the next
layout if the preferred one cannot fit, and returns `layoutVariant` with the
plan ID. Several seeds can choose the same layout. Build the returned plan ID
to use the exact terrain shown by `world.skeleton`.

The MCP client translates the user's description once into the input for
`world.plan_intent`. Describe map size and mode, relative zone positions,
biomes and tilesets, the links between zones, and start/objective roles. For
a constructed site, describe its purpose and the rooms it needs. The developer
tool schema accepts that design directly. The client makes the plan and build
calls in the same workflow and returns the build receipt and previews.

### Build from a tactical skeleton

Use `world.plan` for a skeleton with authored zone anchors, route `waypoints`,
landform roles and engineered terraces. Use `world.plan_intent` when the brief
specifies relative directions. Pass the returned `planId` to `world.skeleton`
to draw the green tactical preview before packing a map. Its survey contains
the compiled heights, native cliff grid, route axes and highlighted sites.
The twelve preview markers prioritize starts and the objective. The survey
preserves all route polylines.

Call `world.build` with the same `planId` to add materials, gameplay and measured
scenery to that design. Compare `geometrySha256` in the preview and build
receipts. It pins the saved height, cliff and cell-flag bytes. For an as-built
briefing with object positions, sample the exported map and call
`world.tactical_scheme` on that survey.

To test a generated map directly from an archive, call
`world.replay_archive` with `{"archive":"MyMap.SC2Map"}`. It looks up the
archive SHA-256 in the workspace's generated build receipts and reruns the
saved plan. Keep the original build receipt and plan in the same workspace.
The result compares the packed height and cliff data, ramps, texture slots
and masks, and placed doodads. It reports archive-byte equality separately
and leaves the input archive intact. Replay requires a matching generated
build receipt and a plan compatible with the current generator and installed
inputs.

The packed candidate includes a 256×256 minimap. The default terrain
overview uses the texture masks, relief and basins of the compiled world.
Pass `minimap: "native"` to `world.build` to use a verified full-map export
from the configured SC2 Editor. The build waits for the owned capture before
packing, and its receipt records the minimap backend, size and SHA-256.

### Tarsonis railways

Set `railways` on a Tarsonis `world.plan` specification or `world.plan_intent`
brief. Each entry has an `id` and an ordered array of two or more `{x, y}` map
waypoints. Keep the waypoints clear of base decks and native cliff transitions.
Crossing service roads can share the level rail corridor.

The generator fits each curve, grades and paints the rail bed, and reserves
the corridor during decor placement. Each curve becomes one
native `TarsonisRail` group in `t3HardTile`. The tactical skeleton shows the
route axes, and the build receipt records group lengths, placement counts and
the component hash. Ruin groups reserve measured space along the map rim and
rail shoulders before small decor is filled in. The build records the minimum
clearance of each group from rail and road corridors. Each rail has named Entry
and Exit points and fitted portal scenery. Defended sites dress ramp shoulders
using the same reservations.

For a Tarsonis campaign mission, enable `railTraffic` to run a repeating native GUI
timetable with a locomotive, freight car and caboose on each supplied route.
The vehicles share player vision and track the generated centerline, which
keeps them independent of ground-unit route shortcuts. Enable `railInterchanges`
with traffic to place the native multi-level train portals at perimeter ends
and fit high concrete approach decks where ground clearance permits. Rail traffic
defaults to the Wings of Liberty campaign dependencies.
Portal approaches use the Tarsonis dock, utility lighting, yard markings and
grouped damaged buildings. Staggered ruined frontages fill the outer districts
before ground clutter. The generator fits flooded service cuts in the remaining
spaces, with native Tarsonis water and dry access to bases, roads and rail beds.
It reserves explicitly requested landforms before fitting these cuts. Where a
southern basin has an uninterrupted dry setback, fit a winding channel across
its available pocket. Basin and channel water share the same native tile
coverage. Neither the cut nor its banks interrupt roads or rail beds.
On wider maps, the same city plan reserves stepped parcels beside the basins,
raises and paints their dry foundations, and fits quay walls and damaged
buildings against the actual shore. Each parcel uses measured model extents
and keeps the rail and road reservations open. Up to six abandoned installations
use separate anchor and support palettes. The build lists the fitted lots,
bank objects and basin outlines for review. The perimeter alternates ruined
frontages in built-up sectors with woodland in natural sectors. Separate
baseline routes into controlled approaches and neutral crossings before
dressing them. Terran gates can fit a bunker with a Marine detail, Zerg gates
can fit a roach and nearby zerglings, and clearings remain open at selected
rail intersections. The receipt records the assigned faction and live-unit
placements at each post, together with the neutral clearing locations.
The lighting pass binds the stock Tarsonis CLight and
the campaign fog color, density and falloff. The fog origin follows the rail
bed elevation. Verify live motion and the portal animation in SC2.

### Mission architecture

Use the optional `architecture` field with `world.plan` or `world.plan_intent` for any theme. Provide an authored
goal and phase sequence, zone roles, route intent and tradeoffs, reserved action
areas, camera-to-landmark pairs, retreat and economy points, landform purposes,
and fixed versus seed-variable constraints. Sites refer to the regular zone IDs.
Route descriptions refer to unordered endpoint pairs; journeys describe ordered
zone IDs and can override the exact approach checkpoints. Their alternatives
share the same first and last zones. The builder still creates the normal terrain,
resources and props from the world spec.

`world.plan` resolves the mission architecture before the surface pass.
`world.skeleton` with architecture style draws its concept above the planned
terrain. `world.build` reserves the action areas during placement, applies
local prop caps to automatic dressing, and writes the resolved concept, measured
detail, and one field sheet for movement, encounters, views and archive layers. The
field data retains native cameras and points, available painted exclusions,
route evidence, annotations and a checklist for reference-map inspection.
The builder also exports materials, sectors, relief and the interactive grid
from the finished terrain and placements. Output is deterministic for the
same authored input and terrain/catalog resources, and uses the built-in
renderer. `architecture.journeys[].requiredProfiles` can gate publication
on selected movement profiles. Use it for mandatory design choices and leave
other profiles visible for assessment.

Before automatic dressing, the build checks the compiled terrain, pathing masks
and stationary footprints against declared court capacity, approaches and
stations, required journey profiles, detours and ramp access. The build returns
an `architecturePreflight` report with the measurements from this stage. A
failed required check stops before dressing and export. Automatic dressing
uses the measured clearance surplus as the footprint budget for each operating
court. It can fit equipment while retaining the declared usable area. The
final archive check uses the same rules with the added decor reservations.

A facility terrace defaults to native tier 2. Set `level: 3` for a higher
yard reached from tier 2, and use `stairs[].faceAt` for a ramp on an inset,
grid-aligned side of a polygon. A continuous terrace can serve headquarters in
other zones through `sharedBaseSites`. The archive checks the actual ramp tiers
and the level under each headquarters.

The half-cell walk model combines native cliff/ramp data, painted exclusions,
water and the available placement reservations. It estimates clearance along a
trace and checks terrain sight lines, local action area, and resource access.
Nominal travel time assumes three tiles per second with no orders or fighting.
Engine navigation, textured camera readback, combat balance and the described
mission phase transitions need separate evidence. The architecture fields do
not create mission triggers.

Use `world.trigger_scheme` with a saved SC2Map archive to produce a
trigger diagram, a complete point/region/camera inventory and a searchable
technical scene catalog. An optional matching tactical survey supplies an
already reviewed backdrop. The inventory includes unreferenced objects and
uses the same color for each entity kind across mission roles. It retains
native region shapes and camera parameters. Reviewed event cards identify
conditions and actions and group their anchors by kind. The tool indexes
literal Galaxy references and camera blend times, records source lines and
refuses archive mismatches or anchors absent from the cited routines.

### Port Zion scenery

Use the detailed world plan with `landscape: "custom"`, a single PortZion
tileset, and `portLandscape.floors`. Give the six base sites named zones and
assign four scrap yards their own footprints and equipment anchors. A port
build produces terrain, water and doodads, with the empty document trigger
bootstrap.

Set `articulatedYards: true` in the port profile to inset service bays into long
yard edges. The planner protects ramps, road shoulders and upper decks. Give
edge floors an `industry` of `drydock`, `foundry`, `tankFarm`, `sorter` or
`warehouse` to fit equipment rows, large structures and paving to their
footprints. Shore and rim cliffs step back from the circulation reserve.
`world.skeleton` checks the resulting road strips against the native cliff
mask before scenery placement, and `world.build` checks the measured
equipment footprints against the same roads.
The yard edge planner also reserves the support cells around declared surface
objects so a different seed cannot cut a service bay through their decks.

Set `garrisons.colors` to populate the player yards, the fort and the neutral
exchange with Terran groups in the requested palette. Base structures and
resources reserve space before decor placement. The four scrap sites receive
stock salvage objects, and the trigger bootstrap remains empty.
`garrisons.outposts` can turn the breaking yard, mine or pump station into
fort-owned mineral bases. Each entry supplies an ID, site, preferred location
and mineral count. The generator fits a command center, barracks and mineral
arc on the site's authored cliff level, checks connections to the deposits and
a road, then reserves worker space before fitting the scenery.
`referenceDoodads` distributes additional equipment along industrial aprons
until the requested density is met or the clear placements are exhausted.

Use `drains` to deepen selected outlined pools to native cliff level zero.
Each entry identifies the pool by its zero-based index and sets a rock or
bulkhead bank and the inset at which the continuous floor begins. The site
planner keeps the connected floor clear of road shoulders. This profile
paints dirt on low haul routes and uses grating at the actual native ramps.
An optional `machinery` point on a scrap floor reserves space before salvage
placement and requires a measured crane, elevator or compactor near that
point.

`world.port_concept` accepts a Port Zion world spec and assembles two planning inputs:
the major sites and route graph in `Port-Concept.json`, and the 5×5 assignment
grid in `Port-Grid-5x5.json`. Its returned `planId` builds directly. The
returned `Port-WorldSpec.json` embeds the editable grid, so it can also be
fed back to `world.plan` after refining individual cells. Exact road and
cliff geometry keeps priority over the grid. Cells guide local grade,
surface detail and decoration density across the whole map.

Set `uniformFinish` on a Port Zion deck to keep one floor material, including
the roads inside its outline. It accepts `Tiles`, `Grating`, `Mesh`, or
`Dirt`. The 5×5 grid reserves the chosen finish and the builder applies it
after local terrain strokes. The deck blends into adjacent terrain at its
edge, and automatic rows of floor markings are skipped.

Set `lighting: "districts"` to give the landing yard, pumping station, fort,
and exchange their own lighting within the PortZion preset. The world build
blends the areas into native `LightingMap.tga` weights.
Use `lighting: "campaign"` for the installed PortZion preset, campaign depth
fog, and the stock deep-water reflection settings. Generated basins keep
their own water surface elevation.

Use `frontages` to connect a Port Zion industrial yard to a route. Give each
connection an ID, a named source yard, the `[from, to]` route, an ordered
`trace` from the yard floor to the road, and a width, finish and equipment
use. The 5×5 assignment records the apron, the route cells it crosses and
the join ID. The build lays continuous paving and fits equipment beside the
lane. It records the actual equipment positions in the build receipt.
An optional frontage `outline` gives the working floor its own shape while
keeping the handling strip on its trace.

Mark a rim deck as `sceneryOnly: true` to reserve it as visible industrial
background. The builder blocks ground pathing inside its outline while
protecting planned road shoulders. The 5×5 grid records scenery and the
playable bounds separately from the deck's finish.

Give each drain an `id` and `purpose` when laying out shore routes. A
`shoreRoutes` entry ties a named basin and a concrete route point to a maximum
distance from the dry edge. Use `approaches` to state the ordered bends,
forecourts, ramps and arrivals for each base route. The planner checks these
positions against the resolved route and native ramp plans. The 5×5 sheet
includes the named basins and nearby approach stages.

Use Port Zion `districts` for the detailed plan of individual working areas.
Each district has an outline, main finish, optional narrow edge strip, and
optional measured equipment groups with anchors and a bearing. Mark a district
`low: true` to require its interior to stay on the common ground level. The
5×5 sheet stores district IDs alongside route and yard assignments, and the
build receipt includes the positions of the placed equipment.
Use a district's `waterfront` field to bind its service edge to a named
basin. The planner checks that the specified point lies on dry ground
inside the district and within the allowed setback from the shore.
`servicePairs` fits smaller utility props beside the district's main
equipment anchors. The 5×5 plan retains the basin ID for waterfront cells.
Use `access` on a working district to identify a route, its entrance and a
separate working point. The planner checks that the entrance touches that
route and the equipment side stays beyond the road reserve. A district
`grade` can gently raise or lower the apron. It tapers to zero at the
district edge and along the road reserve and adds no cliff levels.

Use `shorePassages` where a Port Zion road runs between a named basin and a
level-two terrace before entering a working district. The plan projects the
neck and opening onto that route. It fits an attached retaining ledge on
the side opposite the water and reserves the declared minimum dry width.
Low districts, other decks, roads and ramps limit the ledge. The native
terrain pass verifies the width and checks that the opening widens into the
yard. The 5×5 plan marks the neck, ledge and opening. Yard paving widens
with the opening and leaves the route grade intact.

Use Port Zion `surfaceWorks` for service and machinery decks along working
routes. Each entry names a stock grid floor, an even center and the
direction and material of its apron. The square and round grid-floor
variants use the observed native 8×8 cutout at their catalog cliff level.
The fit excludes native 8×8 water tiles so liquid stays below the shore
without showing through a dry equipment grate.
The build checks the whole rim, reserves the footprint from decor and
traffic, and exports both the terrain object and its preload. Use an
ordinary walkable route alongside these equipment surfaces.

Use Port Zion `floorWear` for material changes aligned to the machinery
and operating edges of non-uniform yards. The material follows the yard's
function and keeps a setback from the road. When a decor budget is set,
the same profile fits compact service fittings, salvage or rock groups to
the working margins after placing the larger objects. `garrisons.reinforced` adds
workers, defensive squads and small industrial outposts. It keeps the
compound's three headquarters and reserves paths to its resource nodes for
workers.

`arrivalTilesOnly` reserves the large Port Zion plates for the player's
level-one arrival court. The final texture pass fits a Grating/Junk apron
to the placed mineral line and transfers stray plate weights outside the
court to Grating. Optional garrison `patrols` declare a faction, position,
cliff level and roster. Patrols fit around roads, resources, other units
and native terrain cutouts.

Use Port Zion `finishing.runs` for line-based details. Each run has an
outline trace and a role (`stripe`, `bay`, `pad`, `fence`, `utilities`,
`scrap`, or `shore`). `rampMarkings` derives short stripes across the two
upper shoulders of existing ramps. Props use the measured footprint pass.
Decals fit to dry paved surfaces and respect equipment clearance. The 5×5
plan records the runs, and the build receipt records each accepted position.

The `compound` profile has three staffed bases. Use `approachScenes` on
the routes between those sites for independent inspection, transfer,
drainage and checkpoint groups. Their measured footprints fit on the
shoulders without occupying the road.

### Bel'Shir jungle missions

Use a uniform natural BelShir campaign palette. Main paths keep readable
treads, while service and trail links have subdued, interrupted shoulders.
For a mission with distinct destinations, set the optional jungleSite field
to expedition, garrison, ruins or sanctuary. The generator fits each
destination and its approach against the surrounding roads, pools and other
sites. Expedition and garrison yards sit on elevated ground with one native
ramp each. The land opens from the entrance into a working yard with a
separate resource flank. A campaign can contain multiple garrisons.
For a full-size base, set jungleBaseSize on an expedition or garrison
zone. Width and depth are in terrain cells and must be multiples of four
from 24 to 48. The planner requires those dimensions, fits the production
buildings and economy to the raised ground, and keeps the gate lane open.
Where the surrounding terrain has room, it fits a lower forecourt to the
entry ramp. The materials distinguish the approach, workshops and mineral
arc using the placed buildings and resources.
Large Protoss garrisons use staggered outer shelves, a narrow gate and a
reserve for a paved interior gallery and shrine court. The economy fitter
keeps the shrine and passage clear of production structures and defenses.
Provide zone anchors and connections with world.plan when a large base
needs a specific approach.
Set stoneRoad to true on a BelShir campaign road to lay connected masonry,
fit wall courts along dry shoulders, and widen junctions where multiple
stone roads meet. The existing route remains the reserved travel lane.
Ruins group masonry, vegetation and a Xel’Naga watchtower. A sanctuary builds
a stepped stone deck with a native four-cell ramp and a paved approach.
Mark the sanctuary zone as the objective to put arrival on its upper landing.
Use the reservoir shape for four straight banks or the terraced shape for
polygonal water courts. Terraced banks fit masonry promenades and landmark
groups onto dry ground. A broad court joins a nearby stone road when there
is a clear, level approach. Use the default shape for a natural shore.
Use `shape: "temple"` for a single BelShir compound with two courts sharing a
paved quay. The compiler fits it to a long dry bank, reserves an entrance on a
nearby `stoneRoad`, and packs measured wall sections with painted ground pathing
along their footprints. The chosen bank needs room for the whole compound and
its approach. The build reports the actual courts, wall courses and entrance.
Uniform BelShir campaign worlds with a main road use the installed BelShir light
and the starting fog settings of Welcome to the Jungle. The rain-driven light
transition is a mission event. Zone density controls where the canopy fills in. Natural ground
uses the same seeded grove patches as the canopy, with darker grass below
dense crowns and lighter grass in the glades. Use a passage for a route through
a clearing that should leave the existing ground visible. A site can specify
its own ground material, and painted roads retain their authored materials.
Author playableBounds with room for the landings. Natural BelShir missions
paint ground movement outside those bounds closed and plant an irregular forest
margin across the boundary. The canopy reservation keeps roads and fitted courts open.

Review these worlds using the full overhead Editor export at 4096 pixels plus
a closer native Terrain viewport for each focal area. Full-map export renders
the entire terrain independently from the viewport's boundary overlays.

### Mar Sara defense and evacuation maps

Assign `artRole` in `world.plan_intent` or `world.plan` for relevant Mar Sara
zones. Use `terran` for supply and defensive fixtures, `zerg` for infestation
scenery and dark organic ground, `industrial` for pumps and freight yards, and
`grove` for clustered trees, understory and scree. A Mar Sara mission intent
assigns its start zone the `terran` art role by default. These labels describe
the scene. In open Mar Sara campaign layouts containing both Terran and Zerg
roles and only road connections, the world generator enables `fortifiedBases`.
It raises the town halls together with their economy, fits two native Terran
ramps and one per Zerg site, bends the roads through their landings and reserves
worker lanes. A bounded solver fits a snapped mineral fan within the playable
bounds. The renderer and builder use the same sites, gates and mineral positions.
The builder preplaces the town halls, resources, workers and supporting units.
Other mission forces and objectives can be authored through Placement and Triggers.
Use `fortifiedBases: false` for an open art-only encounter with these roles.
Agria and Redstone fortified missions can list two to four zone IDs in
`campaignRelays`. A Marine must enter any listed relay zone before the final
objective can finish. The briefing pings every choice, and the uplink is
marked when the first relay comes online. A string is a relay activated on
arrival. An object with `id` may also set `holdSeconds` or list mobile Zerg
`defenders`. A timed hold starts over if every Marine leaves. Guarded relays
require all their placed defenders to be defeated. Set `reinforcements` to a
list of Terran infantry types for a nearby relief squad. When that relay
comes online, its surviving infantry joins the player. Relay and objective regions
must be separate. Omit the field for a mission with a single destination.
For a relay on a zone with `zergGarrison: true`, set `captureGarrison: true`
on its relay object. The relay uses the existing troops and defensive
crawlers on that plateau as its guards. Enter the capture area with a Marine
after clearing those units. Capture can be combined with a timed hold or
survivor transfer. Multiple capture relays let the player choose the approach.

Agria and Redstone campaign worlds can opt into `fortifiedBases: true` with
Terran and Zerg art roles. Their headquarters use the same native ramp and
mineral-fan planner, with tileset-specific gate lighting, ground textures and
support structures. Road edges and mineral lanes reserve space from scenery. Redstone road turns
round where there is enough clearance from cliffs, landings and lava. Natural
Redstone roads blend into the shoulder at subcell resolution. On open fortified
campaign maps, the generator fits broken ridges along the main road and extends
clear sides of raised base decks into connected natural rock. It reserves ramp
axes, road shoulders, liquid basins and objective clearings. The skeleton and
build receipts list the ridges. Compact missions with fitted shore roads
can add small rocky shelves to exposed base edges. The original deck,
landing axes and economy stay clear, and the shelves are listed under
`regionalBaseContours`. Broken contours also follow the fitted valley walls
without reducing the reserved road width. Local rock dressing counts toward the
existing decor budget. Set
`paint: true` and `material` on a composition pocket to paint a bounded
pad under its scenery. The generator fits listed actors on painted pads before
filling the area's scenery budget. A panel pocket beside a dirt route keeps the industrial
surface within the yard.
Open fortified Agria and Redstone missions also get seeded hills, folds and
hollows between sites. Foot slopes taper near roads, yards, farm plots and
water. Selected hills and dry gullies use native cliff levels when the
available area fits them, with upper tiers inside wider hilltops. Skeleton
and build receipts report their centers and sizes.
Where the ground between two natural hilltops allows it, the generator
joins them into a broader winding range, or extends an existing terrace
towards a nearby hill. It leaves the reserved road and
ramp approaches open and tests each join on the two-cell cliff grid before
painting native cliffs. The same range footprints shape the material
transition and appear in both receipts.
On larger maps, connected ranges also grow uneven flanks into safer adjacent
ground. The widest available ridge becomes the main upland, with room left
for lower valleys and secondary hills. Growth stays connected on the native
cliff grid, the plateau interior keeps shallow folds, and both receipts
report the uplands' anchors and cliff brush cell counts. On compact maps
without a suitable range, the largest open terrain pockets can grow around
existing natural terraces. The generator fits broad, irregular flanks,
reserves space for open ground and checks the native cliff skirt as it grows.
In compact fortified regional briefs with basin routing, the road planner
can bend one open stretch to make room for a principal massif. It holds the
base approaches and any fitted shoreline road, limits the detour, and
reserves the connected native cliff footprint before placing crop plots and
objective yards. Roads bound for the same open site can meet outside it and
share the final stretch. The skeleton and build receipts record the road,
any junction, and the plateau brush rows as `regionalMassif`. Late cliff
spurs also leave the field beds and access lanes clear.
Regional base decks keep a straight cliff shoulder beyond each native ramp
cap before the deck turns or bevels. This preserves the visible ground beside
the ramp and keeps the entrance at its planned location.
In those worlds, give a Zerg zone `zergBase: "stronghold"` for a Lair on a
larger deck with two ramps and defensive structures. Connect it to roads
coming from different sides so both ramps serve the layout. Use
`zergBase: "satellite"` for a compact Hatchery with one ramp, five mineral
fields and a Spine Crawler. An unspecified Zerg role keeps the default
Hatchery and eight mineral fields. Use `zergBase: "relay"` for a medium
Hatchery with six mineral fields and Spine Crawlers by two entrances. Route
roads through both entrances so squads can cross the plateau on a loop.
Use `zergBase: "brood"` for a mid-sized Lair with two road approaches,
with a Roach Warren, a Roach, a Spore Crawler and Spine Crawlers guarding the
ramps. The planner fits the garrison outside the gate and mining lanes and
reports the units on the tactical scheme before building the archive.
Regional Zerg decks use separate contours for strongholds, brood sites,
satellites, and through-routes. The solver first reserves the gate approaches,
mineral fan and support footprints. It then shapes cliff edges around them.
Terran production buildings share a paved service apron, and the defensive
structures fit on the gate shoulders. Include the base roles in the WorldSpec
before calling `world.skeleton`, so the scheme and archive share the same
footprints and access.

Agria and Redstone campaign landscapes place base scenery during
`world.build`. Terran stores and service equipment fit beside production
buildings, with checkpoints on open ramp shoulders. Agria Zerg sites place
woodland shelters and rocky forest edges. Redstone distinguishes volcanic
outposts, fractured stronghold rims and brood sites that have taken over
abandoned equipment. The generator checks measured actor bounds against
dry ground, unit reservations, ramp approaches, roads and mineral lanes.
A complete group is placed only if its members can all fit. Base scenery
shares the existing map decoration budget, and the build receipt lists
the placed groups as `regionalBaseScenes`.

Regional campaigns with capture relays fit a landmark at the edge of an
unassigned natural objective clearing. Agria places farm service equipment;
Redstone places an industrial pressure station. The surface planner looks for
a side yard clear of roads, base approaches, crop plots and water, then
preserves it while grading hills and lowlands. A measured focal model sits
ahead of its support props. The group reserves its full footprint before
general scenery and leaves the objective radius and every road open.
`regionalObjectiveLandmark` reports the fitted group, missing catalog assets,
or insufficient clear ground.

The same build paints a Terran service apron from the command and production
footprints and connects it to the fitted stores. Rough ground weathers the
edge and the approach to mineral fields. Redstone panels can carry rows of
stock warning decals where the clear portion of the apron is long enough.
Agria uses rough earth at its concrete edge. Zerg cover follows the rocks or
understory and Redstone broods can retain weathered panels beneath reclaimed
machinery. The pass retains the terrain heights and native ramps and reports
its changed texels, material weights and placed markings in `regionalBaseYards`.

Compact Agria and Redstone briefs can also fit a rural workshop or an ore
transfer station beside a central road junction. The build tests measured
model bounds and stock rectangular pathing footprints against the roads,
cliff levels, ramps, pools, farm plots and mission sites. The surface under
the fitted group follows its footprint with a weathered shoulder. A level
approach joins the yard to the road
where its full width clears the cliff rim and existing scenery. The archive
receipt records the group and its painted ground in `regionalRouteLandmark`
and `regionalRouteYard`.
Compact Redstone corridors can use a smaller ore-transfer group on the same
measured roadside approach when the conveyor and its full yard cannot fit.

Open regional landscapes shape the native cliff outline before placing the
base decks and ramps. Long natural walls get seeded recesses and spurs
where the terrain has room for a continuous shoulder. Broad shelves can
also carry an optional higher summit. The planner reserves roads, bases,
farms, basins and the valley passage. Skeleton and archive receipts expose
the changed contours and summit locations in `naturalEscarpments`.

On compact fortified maps up to 120 cells per side, short outcrops occupy
suitable strips between larger terrain forms. Their contours vary by seed,
and freestanding shapes retain clipped corners and uneven edges.
The planner checks the full two-cell cliff skirt for safe joins and leaves
roads, ramps, basins, crop plots and objective yards clear. The outcrops share
the existing rock-to-ground material transition and appear in skeleton and
build receipts as `regionalOutcrops`.

Compact Agria missions with fitted shore roads can grow seeded wooded crests
around the playable valley on two native cliff tiers. Lower shoulders support
the upper groves and keep the crests clear of ramps, roads, basins and fields.
Foliage masks merge the groves into the surrounding ground. Skeleton and build
receipts report the fitted landforms as `agriaForestCrests`.
The forest shelves and compact Redstone canyon beds break long straight
edges with seeded recesses. Forest shoulders can also grow small spurs where
there is room. Shaping keeps the footprint connected and respects the road,
base and water reservations.
When a forest shoulder recedes, the upper shelf can follow it. The fit
retains the connected crown and the lower collar supporting its cliff mesh.
Compact Agria fronts, upper shelves and base shoulders also measure long
runs on the native vertices covered by the brush rows. A recess or spur
must break those runs on the painted terrain and respect the same ground
clearance and support checks.

Compact Agria woodland fits more canopy trees into established groves with
varied crown sizes. Compact fortified valleys with fitted shore roads use
seeded woodland belts across the playable interior. Planting passes fill
those belts before using the outer scenery, with the existing budget and
clearance checks for roads, ramps, fields and liquid. A second canopy pass
extends established stands with smaller trees before adding ground cover.
Narrow clearings can
carry smaller crop parcels with
their own road access and a feathered crop bed. The fitted valley style
reserves more clearings for cultivation and plants closer rows within
those beds while retaining the full road and base reservations. The tactical
scheme draws the fitted crop-bed outlines. A shortage of farm sites can
reshape the outer part of a fitted massif
around the beds and their entrances. The massif must retain a connected
center and sufficient area. Where measured space permits,
a water tank or irrigation fixture marks the edge of the field
access. Compact Redstone scenes fit broadened canyon shoulders where the
terrain can support an upper summit with a complete lower collar. On 80- to
96-cell maps with fitted shore roads, the surface reserves up to two separated
two-tier mesas after the main canyons and before smaller terraces and hollow
floors. It uses the fitted routes, gates, lava, mineral lines and objective
pads as constraints. After grading and shaping the other ridges, it installs
the reserved mesas whose full cliff skirts still clear the canyon floors and
existing crowns. The finishing pass can also fit a shorter mesa or an upper
crown on an existing rock shoulder. The planner rejects upper footprints
with long straight faces.
Broken rock edging and talus follow the finished native cliff feet.
On smaller fortified Redstone sites, the landmark recipe can fall back to
smaller local rock models when the usual volcanic formation exceeds the
measured clear ground. Each alternative follows the same placement checks.
Each talus patch uses the same location for its textured fan and nearby
stone and plant decor. Placement checks slopes and reserves road shoulders,
liquid, base yards and the objective. Skeleton and build receipts report
the fitted patches as `redstoneTalus`.

Automatically placed dry regional hollows reserve their footprint while
nearby ridges are fitted. The terrain then sculpts a rocky bed on continuous
ground, feathered into the nearby cliff feet. Explicit ravines and water or
lava basins follow their own terrain and liquid rules. Dry hollows respect
the native liquid-tile height floor, including the corners beyond the
visible shoreline. The skeleton and
archive report `regionalDryFloors`.

Open Redstone campaigns also grade broad volcanic lowlands through the
native level-one heightfield. Roads descend with the surrounding ground and
cracked volcanic soil gains weight in the deepest parts of the dry basins.
The fracture material fades inside the playable boundary, leaving the graded
landform continuous. Base decks, ramp landings, cliff feet, objectives and
the registered lava tiles are protected. Skeleton and archive receipts report
`volcanicLowlands`.

Compact open Redstone briefs can also fit connected dry canyon floors on
native cliff level zero. The planner reserves roads, base approaches and
whole native lava tiles before cutting the canyon, then leaves a collar
of the surrounding level between the cut and higher ridges. Rough basalt,
fractures and measured debris dress the exposed floor. If the main road
detour leaves enough room for a deep canyon, Redstone uses that reserved
land for the principal cut. On 80- to 96-cell maps the finishing pass can
fit a dry side canyon or extend an existing floor. The lower skirt can use
the land beyond the playable boundary while enough of the new floor stays
in play. This pass runs after the other cliffs and grades are set, so it
keeps their footholds and the native lava footprint. The tactical survey
and archive receipts report the painted rows in `redstoneCanyons`,
including the playable and adjoining cells of a side cut. A map-local
depth haze keeps the exposed basalt visible.

Open Agria campaigns share a seeded habitat field between ground materials
and supplemental planting. The same openings select bare and rough soil,
thin the tree canopy and favor small rocks. Ribbons of vegetation follow
wet basin shores. The regional blend feeds into road painting, so existing
yards, crop plots and paths retain their own material rules.

Fortified Agria campaigns with a regional decor budget can reserve additional
fields during layout planning. Individual fields fit the dry openings and
follow nearby road headings. Each new bed has planted rows, a short dirt
track and verge space for farm supplies. Field reservations guide the
terrain, texture and decoration passes. Explicit farm plots retain their
configured radius, and the skeleton and archive list the fitted plots.

Open fortified Agria and Redstone roads use their fitted centerline and
variable widths to paint worn tracks, compacted ground and a broken
shoulder. Secondary routes have a narrower shoulder. The Redstone
travel surface wears over the background fractures. Yards, water,
explicit material recipes and the underlying route geometry keep
their own rules.

Open fortified Agria and Redstone missions build a map-local light
derived from their installed terrain preset. Agria uses softer daylight
on wooded approaches. Redstone uses a warmer fill to expose the base
and dark gullies, with additional HDR highlight headroom for lava.
The archive receipt reports the local preset and its parent in
`terrainLighting`.

The terrain catalog stores depth fog separately from the light preset.
Agria uses the effective WoL fog after Liberty inheritance. Redstone keeps
the mission tint and uses a lower, lighter haze on the generator's lower
terrain so cliff shoulders and crossings remain readable. The archive
contains both the active light binding and the explicit fog fields.

Natural planting in Agria and Redstone selects stock model variants by
seed and location. Clearance is checked with the selected model's
measured bounds. The archive receipt lists the placed variants in
`landscapeVariants`.

Set `zergGarrison: true` on a fortified Agria or Redstone Zerg zone in
`world.plan_intent` or `world.plan` for a military site. It has no local mineral
line, workers or geyser. Gate-side Zerglings screen a role-specific reserve of
Roaches and Hydralisks. They start on the raised ground as placed hostile units.
The base retains its ramp count and protects circulation between both entrances.
Garrisons and mining bases can be mixed in one mission. With `zergEconomy: true`,
a regional Zerg base also reserves an arc of mineral patches, workers and a
neutral Vespene geyser on its deck. The fitter may use four patches in a tight
site and preserves the gate corridor and the mineral approaches. This option
can be combined with `zergGarrison: true`.

Set `pools` on an Agria or Redstone campaign spec to carve seeded basins. Each
entry takes absolute `x`, `y`, `radiusX` and `radiusY` in cells or an
ordered, non-self-intersecting `outline` of absolute points with a `bankWidth`.
Use concave outlines for channels that wrap around land. Set `defensePost: true`
on a regional campaign zone to place a bunker on a level road shoulder. The bank
gently blends into the adjacent terrain. Agria basins render water and Redstone
basins use native lava. The compiler rejects basins across planned roads or
base decks and blocks ground pathing through the submerged area. On a natural
mission zone, set `terrainOnly: true` with a landform for a ridge or basin
between routes. Give connections to the gameplay zones around the landform.
For an imported mission, `world.defense_layout` consumes its terrain plus a brief
with base centers, incoming roads and optional fixed or relocatable footprints.
Apply its cliff operations before its ramps, then use its positions and routes.
A fortified mission selects the road with the greatest center-weighted length.
Set `central: true` on one road to select it explicitly. The seeded centerline
bends between fixed ramp approaches. Use `width` for formation clearance and
`paintWidth` for the visible track. For an already painted Mar Sara import, apply
`reclaimMaterials` before `materials` to blend the former track into the shoulder.
Generated Terran workers start gathering from distinct nearby fields on map initialization.

Set `fortifiedAccess` on a Mar Sara world spec, or `access` on the imported-map
defense brief, to add a crossing and a rescue objective. Use two aligned bank
points in `crossing.from` and `crossing.to`, an outcrop `rock` with its center
and radius, and a `rescue` point outside the base near the east approach.
The central road keeps the banks on its centerline and routes around the rock
with room for the formation. A south gate receives a quarry approach, and the
east gate receives concrete and barriers. The optional secondary objective adds
two Marines and a Medic. Approaching with a player unit transfers surviving
members once using native GUI triggers.
Small spurs grow from surveyed canyon walls away from the protected corridors.
The terrain check floods the ground grid and verifies the native ramp records,
both landings, the ramp axes and the mineral positions. Runtime orders and
mining still need an in-game test.

Mar Sara missions with art roles default to `decorTarget: 1000` from 10,240
terrain cells, with both dimensions between 96 and 160 and positive scene
density. Set `decorTarget` explicitly to change the count or use it on a smaller
map. The generator reserves gameplay terrain first, then fills the remaining
amount with smaller scenic groups on stable ground. The receipt reports the
actual Doodad count separately from units. A shortfall is reported if the
footprints cannot fit within the existing reservations.

Campaign worlds using Agria or Redstone can opt into `decorTarget`. Set
`playableBounds` when the intended play area is smaller than the terrain grid.
Both sizes are preserved in the exported MapInfo. The exported ground-pathing
mask also blocks the terrain outside explicit `playableBounds` for any
tileset. Keep gameplay zones and road centerlines inside those bounds.
Terrain-only landforms, background water and scenery can extend beyond them.
The generator reserves the actual start, mineral footprints and objective
sites before scenery placement. Targets allow up to 5000 decorative objects.
Redstone density follows exposed slopes and basin shores.

To match the decor density of a studied map in Mar Sara, Agria or Redstone,
provide `referenceDensity` with its full terrain grid `width`, `height` and
total `doodads`. The planner scales that count by the ratio of terrain areas
and rounds to the nearest object. At the same size, the target equals the
reference count. Supply the new map's zones and connections as usual. The plan
reports `decorTarget`, and the build receipt reports the actual count separately.
The derived target must be between 100 and 5000 and agree with any explicit
`decorTarget`.

For Agria, the generator plants
crop rows in composition pockets with the `AgriaCrops` material. It clusters
tree canopies and places understory on stable ground outside roads, buildings
and the river. In small campaign missions, explicitly requested landforms fit
the available zone scale.

For agricultural stretches without hand-placed fields, set
`farmPlot: { radius: 8 }` on a natural `plain` zone in an Agria
campaign plan with a decor target. The planner fits the plots to the zone,
outside reserved roads, base platforms, wetland banks and authored pockets.
The plots appear in the tactical scheme before the build. The builder aligns
the crop rows with the nearest road, blends the cultivated ground and
reports how many crops fit in each plot.

The normal build weathers unmarked routes outside the engineered pads, draws
natural shelf rims on the two-cell cliff grid, and fits groups in gaps between
the reserved routes, zone centers, facilities and occupied spaces. The build
receipt reports actual accepted groups by role in `marsaraDetails`. Verify the
overview and a defense-scale view. Look for planted groups in the ravines,
clear route shoulders, distinct silhouettes at the two factions' sites, and
paving that ends at a work pad or a deliberate joint.

For a defended high-ground site, plan the ramp landings and connections before
the cliff stroke. Use an accessible `facility.terraces` platform in `world.plan`
when the full base needs a raised deck. Use an even `cornerCut` in terrain cells
for a single-tier deck with clipped corners. Keep cardinal ramp landings on the
straight faces. Put the approach bends outside the ramp rails. Give each important enemy approach a distinct origin. A forward
infestation can use the `zerg` art role on a smaller site while the main nests
use separate markers and gameplay rosters.

For an authored map, `world.marsara_art_plan` accepts physical route polylines,
site centers and optional relief shapes. It produces terrain brush operations
and deterministic prop candidates. Use `paved` only for short engineered
segments, such as crossings and entries. Sample prop pivots and footprints
against the final terrain before applying them. Regenerate the tactical survey
from the reopened archive after publishing terrain and placement together.

### Design and generation responsibilities

The LLM designs the map from the brief and the available reference evidence.
It chooses what each zone is for, what the player sees first, which approach
connects the zones, where the player can pause and which materials and props
belong together. A style supplies compatible assets and compositional defaults.
The LLM can select a different layout or override individual defaults when the
brief calls for it. For a reference-led scene, consult the original composition
and carry its spatial relationships into an original plan.

Use `world.plan_intent` when the brief gives relative positions and room or
route roles. Use `world.plan` for authored terrain features, landmark offsets,
group boundaries, supporting materials and road details. A decor pocket can
contain a list of Actor IDs, a dominant `material` at their pivots and a common
`facing` in degrees. A mission road can contain `markings` bound to the final
course and a painted material. A `world.plan_intent` road link accepts the same
marking rule before route coordinates are known. These options describe spatial
relationships before placement. They remain available independently of the
style preset.

The generator resolves the installed assets, calculates routes, reserves
passages, paints the terrain, and fits the specified objects. It checks ground
height, dominant materials, clearances and decor budgets. The client builds the
plan and evaluates native frames. When a scene lacks visual hierarchy or feels
empty, the LLM revises the plan for the affected area and the generator rebuilds
it. A seed provides repeatability and variation inside one design. A different
layout or visual hierarchy can be expressed by revising the design itself.

### Linked decor groups

For a landscape with an environmental story, attach a `landscapeScene` to a
zone in either planning entry point. Query `world.materials` for the tileset
first. Its texture descriptions, uses, roles and evidence come from the same
catalog used by the mission tools. A scene can request ground, road and trim
by role. Resolution uses the zone's available texture bank, including shared
palette restrictions. An explicit texture ID takes precedence. An unavailable
requested role fails at planning time.

```json
{
  "landscapeScene": {
    "purpose": "A loading apron beside an abandoned dock",
    "trace": "Two supply barrels were left on the loading side of the road",
    "clueGroups": ["Supplies"],
    "surfaces": {"ground": "floor"}
  },
  "decorGroups": [{
    "id": "Supplies",
    "placement": {"kind":"anchor", "offset":{"x":8,"y":4}},
    "members": [{"actor":"BraxisAlphaBarrels","count":2}]
  }]
}
```

The story names a visible clue. Reference its zone-local group ID to bind that
clue to the placement fitter. Relative targets, required floor, orientation
and clearance keep the composition reusable across tilesets. Supply compatible
actor IDs for each pack. Ladder retains its symmetric placement constraints.
Inspect the planned purpose and trace in the architecture grid. After build,
compare the receipt's `landscapeStories` (clue actors, catalog roles, suggested
companions and clearance guidance) with its placed `decorGroups` and
the compiled survey in `landscapeAtlas` (mission architecture uses
`architecture.atlas`). Build with `minimap: "native"` for a verified Editor
frame. The receipt's `visualQuality` records the source and frame hashes,
tonal spread and local edge contrast across nine image-space regions. Use
these measurements to review lighting and visual hierarchy against the brief.
Terrain previews leave this check pending. To measure a visible part of the
finished archive independently, use `editor.capture` with `mode: "viewport"`.
A verified terrain frame includes `visualQuality` in the completed job.

In mission and arcade modes, `world.plan` and `world.plan_intent` accept `decorGroups` on
each zone. Use one `anchor` group for the focal equipment and name related
groups through `relative` placement. IDs are unique within a map. A link can
reference a group in another zone when there is room for its own members to
fit inside their zone. Relative placement uses the target group's heading to
interpret `front`, `back`, `left` and `right`.

For example, give `Crane` an anchor offset of `{ "x": 8, "y": 10 }`
and a `heading` of 270 degrees. Set
`Loading` to `{ "kind": "relative", "target": "Crane", "side": "front",
"distance": 10 }`. A `Cargo` group can target `Loading` on its `left` side.
`members` specifies Actor IDs, variants and counts. A member can apply a
model-specific `rotationOffset`. `formation` selects a row or grid,
`facing` selects whether the group matches, faces toward, or faces away from
its target, and `material` specifies the required dominant floor texture at
each object pivot. The anchor offset uses map tiles relative to its zone center.

The generator resolves targets before dependents. Each group fits as a whole
using measured model bounds, occupied space, supported surfaces, and a bounded
search around the requested location. A missing asset, cycle or group that
cannot fit fails the build explicitly. The receipt records measured placement
as group centers, headings, member counts and actual target distances.

Use a `passage` connection when a hillside gap, natural clearing or yard needs
an accessible route without a painted road. It reserves clear travel width and
keeps the original surface palette. Cliff shapes, terrace elevations and yard
surfaces remain independent of the decor links. The same group chain can run
along a canyon rim, fit onto a broad apron or turn around a basin.

For example, request a medium campaign mission with a dense Bel'Shir forest
in the south, a trail across a river, and an active Umojan laboratory in the
north with a raised work bay. Keep the two palettes within 16 texture slots.
The client can submit:

```json
{
  "seed": 197,
  "intent": {
    "version": 1, "name": "Forest and Laboratory",
    "mode": "mission", "width": 144, "height": 144, "textureBudget": 16,
    "zones": [
      {"id": "Forest", "biome": "natural", "tileSet": "BelShir", "sector": "south"},
      {"id": "Lab", "biome": "engineered", "tileSet": "UmojaEx3",
       "sector": "north", "layout": "lab", "raised": true,
       "rooms": ["lab", "storage", "command", "production"]}
    ],
    "links": [{"from": "Forest", "to": "Lab", "kind": "bridge"}],
    "starts": ["Forest"], "objective": "Lab"
  }
}
```

Use `world.build` with the resulting `planId`. For variations, reuse the same
intent and pass another seed. Compare the plotted route, bridge location and
room adjacency in the returned plan before reviewing surface and native Editor
views. `textureBudget` caps the distinct texture IDs in the selected banks.
The build reports the IDs actually painted. Supported authored composition profiles
default to 45–65 scenic Actor IDs in mission mode. Other intent designs use stock
references when no explicit decor target is given. Set `decorReference` to select
an original map ID, or set `decorBudget` or per-zone `distinctActors` for explicit
targets. The build
receipt includes elapsed milliseconds for each stage.

- Organic routes can wind and change width. Forest terrain blends across each
  trail's shoulders. A mission bridge between natural and engineered ground
  places a cardinal crossing and reserves both landings before laying out the
  site. One independent river is supported by the mission planner.
- An engineered Umojan site defaults to a laboratory. An engineered city-style
  site defaults to a city. Either purpose can be requested explicitly. A lab has
  a wider gallery and direct or service passages between functional rooms. A
  city reserves a main street, a public courtyard and adjoining functional lots
  with wider public space and narrower service links. Style and tile set drive
  ground and decor. UmojaEx3 has fitted walls, perimeter and purpose-specific
  fixtures. Its generated storage room uses a two-depth freight group with a
  landing light at an outer corner. Manual facilities can use the same
  [cargo bay presets](CAMPAIGN_BASE_COMPOSITION.md#world-generator-input).
  BlackopsLab_A adds Dominion joints, matched wall banks, a raised analysis
  deck and independently seeded service links. The city profiles align facades
  to the street and group frontage, plaza and utility fixtures. Aiur4City and
  Slayn use fitted base perimeters and distinct floor trim. Garden and ritual
  rooms use separate fixture palettes. See the [campaign composition evidence](CAMPAIGN_BASE_COMPOSITION.md#korhal-district-and-slayn-citadel-profiles).
- In a ladder brief, pair opposite zones with `mirrorOf` and specify matching
  links. A zone in the center can serve as a shared waypoint. Starts and
  expansions use the existing symmetric melee generator.
- Arcade accepts paired starts and an objective and uses the existing point
  control rules. Automatic facility interiors and raised work bays use mission
  mode. Active sites are supported by the intent planner. The detailed
  `world.plan` remains available for authored geometry and assets.

### Room passports

The automatic mission facility turns each room role into a passport. The brief can
override a room's activity, operating condition, density, preferred placement and
aisle width. Room names keep their existing shorthand form.

```json
{
  "rooms": [
    {"role":"lab","activity":"containment","placement":"upper","density":"busy"},
    {"role":"command","activity":"briefing","placement":"island","density":"busy"},
    {"role":"storage","activity":"sorting","aisleWidth":3.5},
    "production"
  ]
}
```

Activities are `research`, `containment`, `briefing`, `sorting`, `power`,
`checkpoint`, `circulation`, `habitation`, `ritual`, `garden`, `plaza` and `frontage`. Placement accepts `auto`, `wall`,
`island` and `upper`. Request one upper room per automatically shaped facility.
Aisle widths range from 2 to 6 cells. Door approaches use the available door width.
`abandoned` skips active accent lighting. `damaged` adds a localized damage
candidate when the selected palette supports it. Automatic rooms default to
`operational`.

The plan shows each passport, door and reserved interior aisle. The seed changes
rooms, wings and fixture positions within those reservations. The build measures
a primary station and its supporting assets against the map dependencies, terrain
heights and free room area. Stations have reserved working space. Spacious
rooms can fit a second functional group away from the main station. Raised
containment rooms keep the chamber, sample bench and one wall-side console on
the lower floor. Prefer a rear bay along a sidewall for the containment chamber
and face it inward. Put sample preparation across the room and group support
fixtures with the sample bench.
Fit a row of up to five matching specimen stations in busy rooms. Shift the
row along the approach-facing wall when doors or equipment occupy the center.
Fit sample equipment and supplies nearby. Pack two or three full-size analysis
panels along the upper deck using measured widths and a narrow seam. Reduce
the shared scale slightly when needed to fit the run. Prefer variations of the
same Actor with compatible depths. Use compact monitors at the flanks and keep
the operator aprons open.
Missing models or insufficient clearance appear in `roomCompositions[].missing`.
The receipt records the fitted Actor IDs and positions. Check that the expected
primary station is present before presenting a room as ready.

Supporting equipment aligns with its station. Cargo uses tighter rows around
loading and storage points. Floor lights follow the edge of reserved interior
aisles at a fixed spacing. Gallery lamps line up across the two shoulders
beyond the painted road. Skip the whole pair where either side intersects a
door, wall or slope. Pair low lights at stair landings and room approaches.
A gallery post gets matching service supplies and a dedicated floor decal when
the palette supplies one. Built upper decks keep both sides of the stair opening
on the same straight retaining line, with the cap fronts facing the upper deck.
The build receipt records the light runs, paired lights, post outline and fitted
Actor variations.

Operator stations face their reserved working area. Independent station
footprints on the same floor have at least three cells of clear space.
Panels in the same analysis bank share a dense row with an open front. Closely opposing
stations on the same axis are rejected. Door approaches reserve the first four
cells inside ordinary rooms. Curated palettes keep their control and light
choices when the fitter searches for smaller alternatives.

Automatic Umojan facilities trace a thin fitted line at visible hard floor
transitions. This includes gallery edges and any contrasting inlay on the
upper work deck. The trace follows the painted boundary on flat ground. Native
cliff faces and walls cover transitions along height breaks and enclosure rims.

The [room recipe JSON](../resources/authoring-catalog/style_rules/room_composition.json)
defines fitting order and themed options. It includes Umoja, DominionLab, Castanar
and Black Ops palettes. Other tilesets draw matching role candidates from their
catalog packs. For an authored `world.plan` facility, a passport is the
`roomComposition` object with an `activity`, `tileSet` and `side`, plus the
optional fields above. Existing `focus` and `support` compositions remain valid.

## Forest and laboratory

Pass this input to `world.plan`. Anchors run west to east and south to north. The generator assigns each 8 × 8 terrain block to a zone. Influence changes the amount of land a zone attracts. Optional `areaBlocks.min` and `max` reject layouts outside the requested budget.

```json
{
  "spec": {
    "version": 1, "name": "Forest and Umojan Laboratory", "mode": "mission",
    "landscape": "campaign", "seed": 42, "width": 144, "height": 144,
    "zones": [
      {"id":"Forest","biome":"natural","tileSet":"BelShir","anchor":{"x":0.363,"y":0.137},"density":0.65},
      {"id":"Entry","biome":"engineered","tileSet":"UmojaEx3","anchor":{"x":0.363,"y":0.565},
       "wallActor":"UmojanLabGlassWallPanel","room":{"width":26,"height":24,"floor":"UmojaEx3_1","trim":"UmojaEx3_4"}},
      {"id":"Laboratory","biome":"engineered","tileSet":"UmojaEx3","anchor":{"x":0.774,"y":0.565},
       "wallActor":"DOM_LabGlassWalls","room":{"width":32,"height":28,"floor":"UmojaEx3_5","trim":"UmojaEx3_4","doorActor":"UmojanLabDoors02"}}
    ],
    "connections": [
      {"from":"Forest","to":"Entry","kind":"bridge","bankBoundary":true,"raisedBank":true},
      {"from":"Entry","to":"Laboratory","kind":"door","width":6}
    ],
    "starts":["Forest"], "objective":"Laboratory"
  }
}
```

1. Inspect the plan's palettes, zone areas, room entrances and crossings. Change the seed to vary the result or move anchors to constrain it.
2. Pass the returned `planId` to `world.build`. The receipt includes the archive path, SHA-256 revision, painted texture IDs, distinct placed actors per zone and two diagnostic preview PNGs.
3. Pass `planId` and `revision` to `world.verify`. Add `editor: true` for load, compilation and save/reopen. Add `game: true` for ground-route checks. Set `run: true` to execute a ready test plan and use `project.test.status` and `project.test.report` to read the outcome. Native checks require configured local runtimes. The terrain previews show height and texture distribution. Game camera captures use the native testing workflow.

## Compact facilities

A 64×64 mission with an open approach and a four-room facility on the same
tileset can generate three circulation shapes. Labs and bases choose a
longitudinal gallery, a cross hall, or a central court from the seed. A city uses
a main street with adjacent plots. The approach sector rotates the site and its
entry together. Each room connects to the common circulation space through its
own opening. A compact facility can request one upper work bay. The deck fits against the
wall opposite the entry, with an aligned native stair and enough room for its
landing. Bridge approaches use the standard facility planner.

Room groups use their activity palette and measured footprints. The rear wall
is selected from the doorway, equipment rows use uninterrupted wall spans, and
paired entry lights fit beside the usable doorway. Ground joints follow the
finished rooms and connections. Assembly records actual catalog IDs and applies
the requested decor budget after placement. On small maps, a shortfall can use
additional small props from the same palette and the same clearance checks.

Perimeter spans share a course when their measured support is level. Aiur's
perimeter can use the dedicated cliff corner actor where both adjoining spans
reach the vertex. A gate that cuts the vertex keeps the corner clear. Paired
entry fixtures can move together to a fitting position around the opening.

Natural mission decoration tries small groups around already placed trees,
rocks and landmarks. Candidates still pass terrain support, path and clearance
checks before the existing dispersed fallback is used.

### Relief and usable space

- Engineered park terraces and bases use one horizontal datum for each facade.
  Align repeated spans and keep the ramp opening square and symmetric. A native
  ramp can have beveled side caps. Inspect them from the approach and fit a
  straight facing and matched jambs when the native cap interrupts the facade.
  Keep terrain steps where the facility functions justify them.
- Large laboratories can use different elevations for different activities.
  Use a level deck for analysis or monitoring and retain clear access to the
  experiment floor. Fit each work group against the room edges with clearance
  for operators, stairs and doors. A busy room adds appropriate bench modules,
  console banks, racks or utility lines on free wall spans.
- Keep a strong landform, a readable path and a small number of accents. Place
  a habitat pool or a ceremonial depression in open ground beside the route
  when it supports the setting. Ground the banks with rock, vegetation or
  fittings drawn from the same theme. For constructed terraces use continuous
  material edges. Use broad blends on natural shores.
- For a dry natural rift, use the [scenic rift recipe](../src/modules/world/scenicRift.ts)
  to paint default cliff level 1 down to native level 0. Join bands on the native
  two-cell lattice with shared edges. Keep a buffer from routes, water, ramps
  and higher cliff tiers. Level 0 is the deep native cut, so place scenery on
  the solid rim and check the bottom and wall silhouettes in the Editor.
- Use the [scenic basin recipe](../src/modules/world/scenicBasin.ts) to form an
  irregular bowl. Water surfaces use eight-cell bounds, with the waterline
  shaped by the terrain. Check the full footprint and adjacent routes for
  unintended flooding. Audit placed objects against the sampled waterline.
  On an open Agria or Redstone mission, `world.plan_intent` accepts
  `basins: [{ sector: "southeast", radiusX: 10, radiusY: 8 }]`. The planner
  reserves all basin sites near their sectors before growing curved shorelines.
  On larger maps it fits long channels and shorter inlets into the space between
  roads, base decks, farms and neighboring basins. On maps up to 120 cells
  across the shorter side, an elongated basin can fit a tight site by checking
  its actual shoreline and interior with a dry margin around them. The fitted
  outline controls the bed, liquid and shore dressing.
  When the ordinary compact fortified layouts exhaust the shore clearance,
  the planner can move the sites on the affected side inward and fit the
  original basin requests against the resulting ramp and road layout.
  The route planner checks ramp frame clearance before committing the
  layout, using the same footprint test as native insertion.
  In tight valleys, ramps can slide along their deck faces to separate the
  native frames. The layout also reserves their low landing cells beyond
  neighboring deck skirts. At 88 cells across or less, procedural brood
  decks leave an extra two cells of room on their north and south faces.
  Compact fortified briefs with elongated basins can rotate and extend these
  outlines within the reserved terrain. Agria favors wide bends and wetland
  coves. Redstone uses narrower throats between wider lava lobes. The planner
  tests the full outline and interior against the roads, bases and adjacent
  basins before accepting either profile.
  The intent also enables `shoreRoads`. When the bank has room for the road at
  its widest point, one stretch can bend along it while keeping junctions and
  native ramp approaches in place. Plan, skeleton and build receipts identify
  the selected road and report the length within the bank's dry approach.
  Where a basin borders a road and the opposite shoulder has enough room, the
  surface generator fits a continuous cliff there. It prefers to join existing
  high ground and uses the native cliff grid to keep the lane, base approaches
  and other roads open. The skeleton and build receipts report the dry passage,
  water-side sample, crest and cliff footprint.
  Ground folds near liquid tile boundaries stay above the waterline outside the
  carved bed. Agria groups understory plants along dry banks and filters foreign vegetation from
  its automatic decor candidates. Authored actor selections retain priority.
  Briefs also accept diagonal sectors, regional base roles, farm plots,
  playable bounds and reference decor density.
- Change route shape, landform position or arrangement of functional spaces
  across variants. Repeat fixture families within a facility where a common
  function calls for them. Keep focal points legible from the editor overview,
  and review transitions and vertical structure from a closer angle.

## Campaign composition

Automatic missions with both dimensions from 128 to 160 cells use campaign composition by default. Set `landscape: "campaign"` to select it explicitly on other supported sizes. Set `landscape: "custom"` for the existing terrain and decor controls. Specs with explicit `actors` or `distinctActors` keep custom composition unless opted in.

The campaign registry maps each tileset to a landscape profile. A zone can select another profile with `style`, such as `lava`, `forest`, `interior` or `zerg`. The plan reports material roles, reserved connections, native cliff features and required decor roles. Natural profiles blend ground and use tapered cliff strokes on the native two-cell grid. Engineered profiles use defined floor seams. Mixed profiles combine pads with blended exterior material. Decorative shelves stay outside the required ground route, room entrances and water crossings.

A natural campaign zone can choose a `landform` in either the brief or the
world specification. `plain` keeps the ground level. `hill` and `basin`
sculpt rounded terrain, with a blended accent at the basin floor. `ravine`
cuts to native cliff level 0 and `massif` builds a level 2 shoulder with a
level 3 crest. Plans reserve the full footprint away from routes and buildings
and fail when the requested form cannot fit. An omitted choice uses the tileset
profile.
Zone-level `materials` overrides select ground, road, trim and scatter from the
resolved bank. Use them to limit a natural scene to soil and rock when the bank
also contains metal panels or pavement.
Set `materials.continuousGround: true` on adjoining zones with the same
tileset and ground palette to carry soil, relief and trail shoulders across the
zone boundary. A built pad can use `composition.pavingTexture` with
`pavingRadius` for a uniform floor and a narrow trim edge.

### Reference decor coverage

For automatic coverage, the planner looks up the zone's exact tileset first, then
related palettes and finally its composition style. Campaign missions, challenges,
evolution maps and other playable stock samples contribute to this lookup. Within
the first applicable group, the map with the most eligible types sets the reference.
Closely related maps can contribute candidates even when another map sets the
reference. A plan returns the chosen map, its raw count, its eligible count, the
matching level and any contributing challenge or evolution sources per zone.

Eligible types have a recognized scenic placement role and match the zone's natural
or engineered theme. Technical markers, unresolved roles, temporary effects and
condition-specific damage are tracked in the inventory. They contribute zero to
the automatic minimum. The map-level minimum is the largest eligible reference
count across its zones. Campaign composition uses a floor of 45 and normally aims
for at least 55. A custom palette with no stock match returns a null reference.
Types are unique Actor IDs across the map. Repeated pieces and numbered variations
count once. A hybrid map can meet the shared floor with different types in different
zones. The reference figures describe whole stock maps.

The generator orders compatible candidates by role and reference evidence, measures
them against the target map dependencies, and fits them around reserved routes and
structures. Natural profiles place scenery near ridges or related plant groups.
Fixture and light candidates fit into service edges or authored pockets. Wall runs,
gates, cargo bays and floor markings use their layout-specific authoring paths.
The build reports placed eligible Actor IDs and role counts for the verified
archive. A build that cannot meet the minimum returns
`WORLD_DECOR_REFERENCE_SHORTFALL` with its reference and actual count.

Use `decorReference: "zevolutionroach"` to compare explicitly with the roach
evolution mission. To set a fixed range of 38–65 for a compact showcase, specify
`decorBudget` without `decorReference`. Detailed custom specs keep explicit
palette and quota controls. Replan after changing the generator or its reference
data. See [the decor inventory and composition rules](DECOR_VISUAL_WORKFLOW.md#stock-mission-decor).

## Landscape composition rules

For bases with several independent courts, rooms and service links, specify a
zone `facility`. See [campaign base composition](CAMPAIGN_BASE_COMPOSITION.md)
for the stock placement evidence, authoring sequence and input fields.

- Paint campaign forest trail shoulders with continuous ground, understory and
  dirt weights on both sides. Keep the material field continuous across terrain
  cells and use irregular trail edges at forest scale. Use rounded natural
  shelves and leave space between canopy groups so the route and relief read
  clearly.
- Give engineered interiors room-sized footprints. A zone's optional `room`
  specifies an even `width` and `height` in terrain cells, a tileset-native
  `floor` and an optional hard-edged `trim`. Walls bound the footprint and
  connections determine the openings. Each floor or trim texel uses one material.
- For an open mission site, a zone's optional `landmark` names an installed
  doodad `actor` and an `offset` from the zone center in terrain coordinates.
  The build sets the landmark on the terrain and reserves its measured
  footprint from procedural decor. Use an offset to leave the arrival point
  and its approach free.
- Run corridors between room openings. Use optional connection `waypoints` in
  absolute terrain coordinates for orthogonal segments and turns. The zone
  anchors determine the ends. Corridor paint stops at each room footprint.
- For an elevated mission facility across water, use `raisedBank: true` on a
  straight campaign `bridge` with `bankBoundary: true`. The engineered shore rises
  on both sides of the landing, and a native ramp aligns with the crossing.
  A single raised level with a wall actor uses one straight face at the
  waterline. Continue the same trim on both sides and around the ramp entrance.
  Use `bankRise: 2` for a compact double ledge at the waterline. Put the two
  faces four terrain cells apart on either side of the bridge. Set both ramps
  back within the central opening so their native meshes have room to join.
  Keep the first room behind the upper ramp. One raised shore is supported
  per map.
- Dress engineered cliff faces with measured, tileset-compatible wall modules.
  `bankWallActor` fits the continuous retaining panels around the bridge opening.
  `bankCliffActors` adds wall fixtures to the vertical faces on both levels.
  Align these props with the finished cliff height and the face normal.
  Cap the exposed material join at the crest and finish the bridge landing with
  a hard-edged paving material. Assign the framed single ramp's river band to
  the facility's original palette so the same road material reaches the bridge.
  Keep the ramps and landings clear of furniture.
- Use `bankLift` for a modest additional height on the top terrace and grade
  it into the existing native ramp. `materials.roadEdge` paints a narrow border
  along both edges of engineered travel lanes, including the ramp approach.
- Resolve the facility floor, walls and decor from installed tilesets and
  compatible actor families. Keep doors and raised access clear of props.
  Give rooms distinct floor materials and prop groupings. Umoja interiors can
  use the light `UmojaEx3_1` and `UmojaEx3_3` and the dark `UmojaEx3_5`
  surface from the same tileset. Optional `room.doorActor` fits a decorative
  door to the room's door openings. This visual door has no scripted behavior.
  Rooms without that override use the normal generated gate.

## Whole-facility layout recommendations

Review the full dry footprint of a facility before adding props. Each sector
needs a function, an approach, a boundary and a silhouette visible in the Editor
overview. Use the same perimeter construction and floor palette across the
facility. Vary the room depth, courtyard shape and equipment groups by function.

### KSP Empire comparison

The local *KSP Empire, Mission 1* reference uses Tarsonis and BattleStation
palettes. Its object layer contains 89 `DOM_GroundTrims`, 30
`BattleStation_Line_Decals` and 104 `SpacePlatformBarrier` instances. Most
of the ground trims and line decals are aligned to the principal axes, with
several concentrations in the southern industrial band. The platform modules
also concentrate in that band. Use runs of walls, floor edges and recurring
infrastructure to connect new layouts, with wider spaces at the destinations.

The current Deity Bel'Shir–Umoja visual study is 144 × 144. Entry, Research and
Observation occupy 2,288 of the 12,040 dry terrace cells (19%). The route
envelopes add 479 cells outside the rooms, for 23% combined coverage. The
40-cell-wide strip west of Entry is open terrace with freestanding props
and provides space for a service and logistics wing. The bridge, raised
edge and marked approach define the arrival. Organize the rest of the terrace
into distinct buildings, working yards, connectors and open spaces.

### Proposed Bel'Shir–Umoja campus

| Position | Architectural role | Composition |
| --- | --- | --- |
| South edge and bridgehead | Arrival court and security | Keep the one-level retaining wall and the marked ramp. Open the approach into a shallow forecourt. Frame the sightline with two compact service volumes and put the airlock on the far side. |
| West | Logistics and maintenance | Use a long bay and a shorter annex to form an L-shaped loading court. Run a side lane to the rear. Group crates, utility equipment and canopy supports along the bays. |
| Centre | Concourse and distribution | Lead the marked approach to one clear junction. Give it a route to the research wing, a route to logistics and a narrower service connection to the back. Keep a direct sightline from the entrance to this junction. |
| East | Research and testing | Pair the dark, deeper research hall with a pale support room and a contained outdoor test court. Connect buildings through door thresholds or a short gallery. Use equipment and lighting to distinguish the court and hall. |
| North | Observation and utilities | Use a shallow observation gallery overlooking the court, with a compact utility yard behind it. Join the rear service route to the west wing so the north reads as part of the facility. |
| South of the river | Bel'Shir approach | Use two canopy groups, an irregular path and an open view of the bridge. Use riverside vegetation and rock groups to frame the forest shore. Keep the forest and engineered sides distinct in material and shape. |

For this prototype, start the dry-terrace review at roughly 40% building
footprints, 30% purposeful exterior yards, 20% paths and perimeter access,
and 10% quiet margins. These are composition targets for this map. A loading
court or open test field counts as a designed place when its edges, access and
anchor equipment make its role legible. Keep the largest clearings at the
bridgehead and within the working courts.

### Facility condition and replacement surfaces

Default the whole facility to `operational` unless the brief specifies another
condition. Apply it across the plan, including service yards, secondary
entrances, perimeter infrastructure and the rear service route. Show the
facility in operation through readable work zones, lighting at doors and
junctions, equipment positioned for its purpose, and clear loading and
maintenance routes. Give each open area a role in that network. Use the same
condition when selecting assets for its wings and courts. Apply an explicitly
requested abandoned or damaged condition coherently across the site.

Give a catalog `TerrainObject` or structural doodad a replacement
footprint when its mesh forms the visible floor, deck or platform. Place and
align the module first. Derive the hide mask from the surface it covers at
its final position, orientation and scale. Select complete terrain cells
inside that coverage using the finished mesh outline and support seams.
Plain props standing on a floor use the ordinary ground placement workflow.

Use `terrain.hide` or `surface.hide` to set the authored ground-visibility flag
for the replacement footprint. Use `terrain.show` to restore that footprint
where its coverage ends after a move or removal. Retain the cutouts owned by other active replacements. Track
the module and its cutout together so a move or regeneration updates both.
Inspect the mask with `terrain.visibility.inspect` and check the module from above and at
a low angle for exposed holes, overlapping surfaces and perimeter gaps.
Validate walking and collision separately with the intended game profile.
See [terrain operation details](TERRAIN_MCP.md#operation-batch).

Plan the site in this order.

1. Choose the facility condition. Draw the usable outline, arrival route,
   junction, rear service loop and terrace margins. Give each large free area
   a role relative to those routes.
2. Fit building shells and courtyard edges. Use connected wings, annexes and
   bays with at least one change in massing along each principal sightline.
3. Assign the Umoja floor hierarchy. Use pale shared circulation, a dark
   research interior, distinct work surfaces at courts and a consistent
   border on continuous routes. Fit cliff fixtures and architectural trim to
   the same alignment as the walls and door openings.
4. Place large equipment and set pieces by room or yard role. Use smaller
   props around those anchors and leave working clearances. Budget 45–65
   unique decor types across the map and reuse related assets where they
   establish a consistent facility.
5. Sketch a footprint overlay for the spec and check it against the rooms,
   routes and palette blocks returned by `world.plan`. Use named area budgets
   and measured doorway and approach clearances. For future generator work,
   include each sector's role, dimensions, connections and coverage in the
   plan. Review the whole facility in the Editor, then check the bridgehead,
   junction and both wings at closer scale.


## Slayn and Tal'darim landscape review

Use the installed campaign maps *Steps of the Rite* (`ptaldarim01`) and
*Rak'Shir* (`ptaldarim02`) as references for relief and composition. Their
original minimaps show irregular shelves, cuts in the plateau and narrow
connections between larger areas. Both maps use Slayn as the main tileset.

| Map | Terrain size | Native ramps | Registered cliff cells | Doodad types |
| --- | --- | ---: | ---: | ---: |
| Steps of the Rite | 200 × 200 | 10 | 3,321 | 54 |
| Rak'Shir | 200 × 160 | 13 | 1,503 | 56 |
| Crimson Rift, first visual study | 144 × 144 | 0 | 76 | 55 |

Use these counts as comparative evidence. The original maps have different
dimensions and playable layouts. The two original maps each contain over
180 instances of `Slayn_RockCliffTall`, plus repeated cliff spires, grasses
and architectural trim. The Crimson Rift overview reads as a broad flat
shore, followed by one sharply bounded fork in the paving and mostly isolated
props. Its map-sized relief and the edge of the river dominate the silhouette.

For an original, base-free Tal'darim exploration map, set the composition
in this order.

1. Shape two or three connected elevations and leave a substantial visible
   cut or ravine. Fit passes to the terrain and give the arrival, side visits
   and final sanctuary distinct heights or enclosures.
2. Reserve the main trail from the forest and use branches of different
   lengths and character. Let a ridge conceal each destination until its
   approach opens out. Use the route to reveal a landmark from a controlled
   sightline. Keep the bridge or crossing short and integrate its landings
   into the surrounding rock profile.
3. Build landmark silhouettes from clusters of relevant scenery. Fit dark
   pillars, cliff modules and tall rocks to the cliff edges. Group grasses,
   rubble and small fittings at their bases. Leave the route and the centre
   of ceremonial clearings legible.
4. Use earth and rock for continuous exterior ground. Place Slayn brick
   floors, inlays and aligned trim at thresholds and ritual areas. Use
   restrained red accents at the sanctuary, with a separate colour cue
   for the terrazine site. Reserve the largest architectural silhouette
   for the objective.
5. Review the whole map in the Editor with the prop layer visible and
   inspect the arrival, side sites and last approach at player scale.
   Use the route's height changes, enclosure and sightlines to judge the
   composition. Track the number of unique actors as a separate metric.

### Biome joins, paths and perimeter detail

The LLM expresses the layout in `world.plan` using the same terrain coordinate
system as `waypoints`. A mission connection can include a `trail` array of
`{at, width}` knots. Use strictly increasing positions from 0 to 1, measured
along the route. Width is measured in terrain cells. The compiler interpolates
widths and uses the resulting edge for painting, relief and decor clearance.
A bridge retains its declared `width` through the physical crossing.

A mission bridge can use a sculpted `shoreline` on one tileset or a shared texture
bank. Use `bankBoundary: true` when the bridge also marks a palette boundary. Set
`reach`, `naturalRock`, `builtRock` and `rockActors`. The two material IDs
resolve in their respective texture banks. The compiler varies and grades the
bank, blends its texture weights and fits repeated rock models on both shores.

A mission zone can specify `composition` with `edges` and decor `pockets`.
Engineered zones can also set `pavingRadius`. A pocket with an `actors` list
reserves its space for those exact installed Actor IDs. Use separate groups
for cargo, machinery and natural scenery. Each edge specifies `points`, an
installed `actor` and its target `spacing`, `height` and `depth`. Add a signed
`ledge` to an axis-aligned run on the native two-cell grid to raise the terrain
on that side. The compiler checks route clearance, fits measured models along
the run and reserves their footprints. Set `roughness` from 0 to 1 for stable
seeded variation in rocky runs. Each decor pocket has a `center` and
`radius`. Use them at thresholds and around landmarks to keep open ground
between groups. The build receipt reports the actual placed count per edge
segment. The separate decor budget counts unique types across the map.

- Shape the biome join as a sequence of spaces. At a forest-to-Slayn
  crossing, let the forest soil become stony at the approach, repeat the
  shoreline rock family on both banks, and tuck vegetation into the lower
  shelves. Introduce masonry at the raised landing or gate. Where two
  texture banks meet, bring each bank's earth and rock materials up to the
  join and align the bank change with a shaped ledge or overlapping scenery.
- Give a natural trail a width profile along its length. Use narrow sections
  between rocks or trees, broader ground at forks and landings, and tapered
  transitions into clearings. Vary the two soft shoulders independently where
  terrain permits. Derive paint and decor clearance from the same local
  profile. Use aligned edges and a consistent width for paved corridors on
  engineered ground.
- Place repeated wall and cliff pieces along the sides of constructed areas,
  along exposed ledges, and at relevant map edges. Follow the contour and
  reserve openings for arrivals and routes. A long perimeter can use on the
  order of 100 instances from a few compatible families. Scale that count to
  the length and spacing of the runs and track it separately from actor types.
- Compose each destination around a primary silhouette. Set retaining pieces
  and wall runs first, place grouped supports and fixtures at thresholds, and
  put small details at their feet. Keep the centre of a clearing open around
  its focal point. Review edge runs, trail widths and the biome seam from the
  same player-scale angles before increasing incidental decor density.

## Terrain and objects

Up to eight installed tilesets contribute up to eight layers each. One block selects one bank. Neighboring blocks can use different palettes. Inspect `paintedTextures` for the number of distinct materials actually used. Shared IDs and short palettes reduce that number.

Native qualification on Editor 5.0.17.98745 used a 64×64 map built by `world.plan` and `world.build`. The eight stock banks had 64 distinct texture IDs, each with positive mask weight. The Editor saved and reopened the map with identical `t3Terrain.xml`, `t3TextureMasks`, and `t3SyncTextureInfo`. A native Terrain frame showed the generated sample panels. The test covered independent banks across the map. Composing one shared palette from two source packs has a separate acceptance case.

New build receipts also include `textureBanks`. Each bank lists its assigned block count and the quantized paint weight of each declared layer. A zero weight identifies a slot that contributed no paint. The [terrain generation roadmap](TERRAIN_GENERATION_ROADMAP.md) tracks pack coverage, mixed eight-slot palettes, native verification and composition goals.

Set `texturePolicy: "shared"` on a `world.plan_intent` brief to use one
bank with up to `min(textureBudget, 8)` distinct materials. The planner
resolves each zone's tileset from the declared dependencies, reserves a
ground and path material per source, then fills the remaining slots with
style preferences. A source with one material can reuse it for both
roles. Shared material IDs occupy one slot. A shortfall reports the
source and role it could not fit. The normal separate-bank policy is the
default.

The resolved `sharedPalette` records the exact slot order as
`[{ id, tileSet }]`, where `tileSet` identifies each material's source.
You can supply those entries directly in `world.plan`. Zones keep their
own style, terrain and decor IDs. In a shared bank, the painter still
resolves forest blends, facility floors and their fitted borders against
the corresponding zone palette. Build receipts include `sourceTileSet`
for each shared slot.
The map registers a local `CTerrain` with the same indexed
`BlendTextures` as its terrain bank. The local terrain inherits its
base settings from the first zone's tileset and retains references
to the selected dependency assets.

The 144×144 Bel'Shir and Umoja qualification at seed 317 used four materials
from each pack. All eight contributed positive mask weight, and each of the
324 blocks selected the same bank. Original Editor save and reopen preserved
the slot names, paint masks and sync texture data. The native Vulkan viewport
rendered blended forest trail shoulders and the sharply bounded Umoja
floor beside the same crossing. A separate-bank control used the same
route and room positions at the same seed.

For a mission with a shared bank, a dry route between adjacent natural zones
from different source tilesets enables `blendNaturalBoundaries`. The painter
samples a seeded transition strip at texture resolution and mixes both local
ground and trail palettes there. Height noise blends over the same strip,
with existing route flattening and shoreline reservations. Tall trees thin
towards the neighboring biome. Fixed zone ownership still controls structure
and scenery placement. `world.plan` can set this explicitly for a shared
mission. `world.build` reports `transitionTexels` when the policy is enabled.

Agria and Redstone campaign missions with natural zones and no bridge
shoreline blend ground and trails in world coordinates within each tileset's
bank. Redstone uses a rockier mix and traces cracked rock along volcanic rims.
Painted pads, dedicated panel materials and lava beds retain their own
painting rules. Build receipts report background sample counts as
`agriaGroundTexels` or `redstoneGroundTexels`.

Open natural missions on Agria and Haven use the shared woodland planner
when the brief labels a main route. It fits meanders, tapers the road at
junctions, reserves the field and base approaches that exist in the brief,
and plants the surrounding slopes. The woodland palette supplies local
materials and actors, including Haven leaves, trees and underbrush. Other
woodland tilesets can use this planner by resolving those roles in their
terrain catalog.

Agria mission intents distinguish main roads from local lanes with separate
width profiles. Grass defines the shoulders through bare clearings and may
return between the wheel tracks of local lanes. Road-fed homesteads fit beside
junctions where terrain and field clearances permit. The fence search looks
along the sides of the yard and keeps the drive open. Compact fortified Redstone
missions can add two dry bowls connected by a depression, with graded gravel
approaches back to the road. The drainage planner checks the finished grade
across the route and reserves it during dressing. Markers seek dry shelves at
each approach. The receipt records the drainage centerline, realized depth and
actual actors at each site.

With a shoreline in a compact regional mission, the builder first looks for a
road-fed composition beside the water or lava. It fits a large landmark and
its supporting buildings and equipment as a group. The search measures each
model, checks the native footprint against routes and working clearances, and
reserves the group's approach. If a group cannot fit, the regular roadside
landmark remains available. The route-landmark receipt includes the members
and the extent of the group that was placed.

The compact shoreline layouts reserve part of the decor budget for the native
terrain contours. On Agria the builder fits trees along wooded slopes and adds
station equipment, fence sections and utility poles beside crop beds. The
green verge follows the crop outline and fades at its access. On Redstone the
builder fits extra dry canyon branches before breaking up long cliff runs.
Wider compact Redstone maps can also widen existing dry floors where the
new section joins the old one and the native approach clearances allow it.
Wide compact Redstone maps can fill portions of the outer floor with shallow
lava. Candidate water tiles must leave the upper ground, roads, and dry yards
clear. The builder marks submerged cells as blocked and keeps ambient props
off the liquid. Wider compact layouts can also fill central lowland cells.
Where opposite dry banks can be joined on one native tier, the builder fits
a causeway, paints its deck, and reserves the crossing from decor. On Agria,
main links bend between reserved farm beds, base approaches and shorelines;
the finalized road shape guides subsequent terrain and planting. Main road
bends reserve planting slots on the dry, sloped ground along the road. The
central junction tapers the road surface locally and fits opposing wooded
shoulders as a pair. It reserves the two sides before picking any extra
wooded ridge. The same road profile protects the drive during planting, and
the fitter also keeps field driveways and base approaches clear. The western
shoulder grows a connected grove into available verge cells and places trees
and understory before general scatter.
On Redstone, an interior basin can feed channels across suitable road
sections. The same terrain pass grades the dry deck and shapes the wet beds
on either side. The archive uses the basin's liquid material, reserves the
crossings from props and blocks submerged cells. Seeded cuts and rock shelves
follow the liquid line. The island fitter tests a full ring of submerged
ground and rejects footprints that touch a road, deck, or shore. It prefers a
pair with different silhouettes before placing a third island. The profiles
include a tall spine, a wide shelf and a curved spur. On dry ground the
builder fits angular native cliff shelves beside the lava. It keeps their
cliff skirts clear of the crossings, ramps and island channels.
Causeways consider shaped branches and use the same centerline for grade,
finish, and decor clearance. On volcanic maps, edging candidates test both
sides of a cliff and prioritize the dry upper rim where lava covers the foot.
The rules use the generated geometry and the tileset's model palette, so a
new seed can fit either feature at a different site. Reserve required fields
before considering a roadside massif. An orchard without room for a full
circular clearing can use a compact, surveyed bed beside its road, with
the approach tested separately from the planted footprint. The road margin
shares the material of the adjacent landform and decor placement gives
priority to contours along the route. If a volcanic layout has no usable
central crossing, it can fit an interior branch before reconsidering a dry
causeway. Fortified briefs can contain multiple authored Zerg camps with
separate town halls, entrances, and garrisons.
Talus and roadside sites fit the resulting contour. Large rock, edging and
signage get space near the cliffs before the general density fill. Agria's
interior woodland ridges use curved footprints and can plant trees on sloped
ground where the root footprint stays within one native tier.

Natural zones blend material weights and vary elevation with seeded noise. Engineered zones paint floor panels with straight seams. Zone material overrides accept palette texture IDs for `ground`, `road`, `trim` and `scatter`. Set `ground` for a dominant material with local accents. Natural zones blend this material into trail shoulders. Engineered zones use `trim` for panel seams and selected `scatter` textures for accent panels. For decoration, give the generator an explicit `actors` list or let it search the installed style and catalog. `distinctActors` sets the required number of different actors. A build fails if it cannot fit that quota. Density controls additional instances. Mission forests cluster repeated canopy and understory actors and keep routes clear. Mission laboratory props align with the architecture and leave clearance along the walls and at gates.

A zone in `world.plan` or `world.plan_intent` can supply
`decorTints: { "BelShirTree": { "rgb": [240, 75, 35], "hdrMultiplier": 1.5 } }`.
Matching scenery in that zone receives an instance tint. The placement
algorithm retains its normal actor selection, geometry and density.
`world.build` reports `decorTintCounts` by actor in each configured zone.
A zero count means the selected scene contains no matching placement. RGB can
be null to apply HDR alone. Set the scene lighting separately.

A bridge connection carves a straight water channel with a passable crossing and a fitted bridge model. In a mission, set `bankBoundary: true` on a bridge between two biomes to align the palette boundary with the far bank. Engineered rooms can have walls, openings and proximity-operated depot gates. Use `wallActor` to select an installed, measurable doodad for a room perimeter. Segments follow that perimeter and leave space for the planned openings. Both walls and riverbanks contribute to the ground pathing mask. Ground units use the Editor default height with a terrain-relative offset of zero. Doodads use the sampled surface height in absolute mode.

## Gameplay

| Mode | Required zones | Generated rules |
| --- | --- | --- |
| mission | One start and a separate objective | Default reach-the-objective rule, authored stages, or a campaign recipe such as the Bel’Shir temple assault. |
| ladder | Two rotationally symmetric starts and matching zones and routes | Melee initialization, starting bases, a natural expansion per side, minerals and geysers. Use roads or bridge crossings. Competitive balance requires playtesting. |
| arcade | Two starts and a separate control point | Each side has a Marine. Destroyed scouts return to their own start after five seconds. The first side to accumulate 30 game seconds of exclusive control wins. |

A natural Bel’Shir campaign mission can specify `templeAssault` in the brief.
Give its start an expedition site with a full `jungleBaseSize`, place two to four
required garrison sites with full bases, and designate a single `temple` basin.
Set `targets` to the required garrison zone IDs. Optionally designate a separate
garrison with `reserve` and a ruin with `rescue`. The generated expedition starts
with functional workers, production and an assault force. The player destroys the
required Nexus structures, then holds the temple court. Surviving forts send
raids and losing the Terran headquarters ends the mission. `holdSeconds`,
`waveSeconds` and `waveCount` configure the objective and counterattacks. The
detailed `world.plan` route first fits the court to the requested terrain. An
otherwise clear bank with low or uneven ground can receive a graded foundation
and a graded connection to the existing road on the same seed. The grading
feathers out before the road, protects the basin and cliff meshes and keeps the
site footprint clear of adjacent bases. The build records a graded foundation
with its two join elevations. If the court or connection still cannot fit, the
planner can try a nearby terrain seed. Its `templeTerrainSelection` records
rejected seeds, and `seed` is the terrain seed of the saved plan.
Set `precinct: true` to extend the temple entrance into a paved forecourt and
connect it to the start and garrison approaches through the road graph. Optional
`outposts: [{from, to}, ...]` selects two to four distinct connected roads.
The generator fits a dry courtyard, a passable approach, fitted retaining walls
and a Protoss pylon and cannon to each selected road. The mission marks the
pylons individually and awards reinforcements once when all selected pylons
are destroyed. Nexus markers disappear on destruction. The hold objective
displays uninterrupted control seconds, and surviving raids approach it
through the fitted gate. The build receipt includes the selected roads, plazas,
outpost coordinates and objective bindings. Raised Protoss garrisons and
sanctuaries use the Bel’Shir masonry cliff set for both edges and ramps.
Terran expeditions use the natural terrain cliff set. The choice follows the
site role across base sizes, and each generated elevated site reports its
resolved cliff ID and index.

Use `gateRelays` to add a choice of approaches. The named refuge must be a
neutral ruin with a direct road from the expedition. The guarded station uses
an existing outpost courtyard and its pylon. Holding either station clear for
the configured time restores the sluice controls. The final hold becomes
available once those controls are active and the required Nexus structures
have fallen. Roads out of the expedition use dirt. Frontier roads gain
masonry toward Protoss forts, and their inner roads retain masonry.

Bel’Shir's forest follows the playable boundary. Canopy placement shares the
fringe between short sections on all four sides. The center keeps its separate
groves and approach clearings. Low, smoothly blended hills give the forested
backdrop a broken silhouette outside the playable boundary. Dress actual cliff faces with rock clusters and
roots, use broken masonry near ruins and forts, and put the local mixture of
stones, vines and wet plants on the dry side of each shore. Place these groups
before filling the remaining decoration target with ground cover. Large temple
pools can fit up to two stepped native rock islets. Each fit needs water on
every side and clearance from the roads and sites. The islets remain outside
the ground route network and are listed in the build receipt.

Bel’Shir sites frame their native ramps with a clear four-cell lane, decorative
treads, contrasting landing strips and fitted side walls on stable ground.
The expedition uses a darker earth apron. The sanctuaries and garrisons use a
stone apron with heavier parapets. Set `terrazineCache` inside `templeAssault`
to name a neutral ruin where the generator can fit up to two decorative
terrazine tanks outside the route and objective area.

A temple assault with an expedition and a main road gives the expedition deck a
vehicle lane and a paved production yard. The generator fits a service stop to
one main-road verge and a smaller ruin near the central junction. If the main
verge cannot fit the ruin, it searches the junction's connected approaches.
It samples connected dry ground and keeps the central lanes clear of placed props.

The three modes provide starting rules for further editing in the Editor or through the trigger tools. Width and height are multiples of eight from 64 to 256. Plans and build attempts are stored under `.sc2mcp-output/world` inside the configured workspace.

For authored campaign layouts, `architecture.playerColors` sets the player colors
in the packed map. Each entry supplies `player` and the editor `color` ID.
Compare the packed settings and the native render after assigning a palette.

`architecture.localLights` places stock omnidirectional light doodads beside the
equipment they illuminate. Each entry supplies `actor`, `at` in map cells,
`heightAboveGround` and `purpose`. The generator resolves the actor and model in
the map dependencies and records their resolved asset and position in the build
receipt. Use the native viewport to check the light on the intended surface.


### Terran base cliffs

In campaign layouts, `architecture.baseCliffs` enables native elevated bases for
Terran headquarters in the authored force roster. The generator reuses a usable
terrace when it already holds the headquarters or creates a native tier and an
approach-facing ramp. Set the default native cliff ID with `baseCliffs.cliff`.
A `sites` entry can specify bounds, an outline, and ramp mouths for a complex
base. A `flat` entry records why a headquarters belongs on the lower ground.

For a base adjoining an elevated industrial wing, lay out the base and uphill
approach as one deck and fit reserved ramp mouths before drawing the edges.
Use separate rock contours on the protected sides, with open ends at approaches.
A `siteContours` entry with `terrace` names the supporting tier-two deck. Its
tier-three polygon and material create a native rocky rim above the deck. The
generator checks support under every occupied cliff tile and keeps the rim
clear of planned roads, passages, and ramp mouths before compiling terrain.
The rim is blocked for ground movement.

The packed build writes `Base-Cliffs.json`, with the reasons for raising or
keeping bases low, the actual tier under each headquarters, all authored
terraces and landscape contours, and counts by native cliff and ramp type.
The material, relief and route checks run before equipment placement.
When the route enters a raised yard at its rim, `scaleTarget.garrison.center`
can put the concentric garrison check inside the courtyard. The assault
spacing check continues to use the route's site center.


### Industrial perimeter and mineral lines

`architecture.eastPerimeter` reserves blocks beyond the playable boundary. Each
section specifies a longitudinal range, its zone and an equipment kit for
loading, power or maintenance. The generator stamps rock and engineered tiers,
paints the attached service lane, and later fits equipment and reserves its
footprint against ambient decoration. The build receipt records each placement.

Set `resourceLine: true` on an authored neutral economy group. The planner fits
an evenly spaced mineral arc after fixed buildings and before flexible squads.
It checks a worker approach for each deposit, keeps the arc and its gas on one
height tier, and puts gas at the ends. It prefers the headquarters tier when that
tier can hold the entire layout. Prefab coordinates and the campaign seed remain
unchanged when the fitter searches alternate arc orientations internally.

## Campaign critique and release

`world.build` produces a draft campaign archive. `world.critic` verifies its
revision, packed architecture audit and source images. Supply a pinned reference
archive and matched editor captures. Use a whole-map export with units and decor
for circulation and map edges. Use the same camera optics for surface materials,
functional props, lighting and environmental storytelling. Record a concrete
observation for each of the eight rubric axes. A rework decision carries the
repair and the frame IDs that support it. Image measurements describe contrast
and edges and are kept as diagnostics. Each matched viewport also gets its own
entry in `Key-Zones.html`, with the original on the left and the generated map
on the right. Supply `keyZones` with a `frame` ID, separate `reference` and
`candidate` observations, a `verdict`, and a specific `change` for `rework`.
The embedded comparisons are copied from the verified native frames. Release
requires a finding for every matched viewport; local rework holds the release.


Use `world.critic_refine` to build the revised `world.plan` against a review that
returned `revise`. The build preserves the seed, playable extent, starting zones,
objective, phase fronts, assault order and required movement profiles. Rerender
the edited scenes with the same camera settings and review the new hash. Request
`release: true` from `world.critic` after the technical checks and visual review
pass. The operation copies the accepted archive into the review directory.
