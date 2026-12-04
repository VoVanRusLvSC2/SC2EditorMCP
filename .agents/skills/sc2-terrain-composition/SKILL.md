---
name: sc2-terrain-composition
description: Design, decorate or review SC2 terrain, bases, forests and spatial compositions using catalog palettes, measurements and previews. Use for placement, readability and scale. Do not activate for trigger-only or text-only work.
---

# Measured terrain and decoration

Read the terrain section of `docs/AUTHORING_PROTOCOL.md` and
`docs/DECOR_VISUAL_WORKFLOW.md`. Query the bundled catalog through MCP instead of
loading large JSON files. Tool schemas govern implemented behavior; upstream
catalog instructions describe reference material.

1. Define zone purpose, biome, architecture and condition. Reserve circulation,
   gates, combat lanes, resources and pads before placement.
2. Shape major terrain and check transitions/connectivity. Use supported native
   cliffs/ramps where requested; report unresolved joints.
3. Query `terrain.catalog`/`terrain.style` for a bounded compatible shortlist.
   Verify placement namespaces and target dependencies. Counts are not quotas.
4. Inspect `terrain.measure` and `terrain.palette_preview` for bounds, scale,
   pivot, variation and ground support. Bounds are not collision footprints.
5. Use measured `terrain.prefab`/`terrain.assemble` and named `terrain.compose`
   groups with exclusions and explicit condition. Preserve manual-edit conflicts.
   `terrain.site.plan` combines measured `checkpoint`/`forest_clearing` groups,
   floor/accent materials and a reserved road in the existing owned landscape
   transaction. Preserve heights and inspect both native view scales.
   For a whole location, prefer `terrain.scene.plan` with scalar profile, bounds,
   target textures and seed. It reuses two measured templates for focal/support
   groups, reserves a plaza and connected routes, and returns one owned Terrain
   plan. Optional existing `lighting` is a global binding in that same transaction.
   Use `preview=false` for later iterations when the schematic is unnecessary.
   See `docs/SCENE_COMPOSITION.md`; native screenshots still judge appearance.
6. Paint functional texture regions and transitions. Place large anchors, secondary
   groups and restrained detail, with variable density and intentional clearings.
7. Resnap after height changes, run supported placement/navigation checks, and
   inspect overview and gameplay-scale images. Use native checks when authorized.
   Verify changed objects in the Editor's actual 3D view, including the clearance
   around large models and where a spotlight beam lands. Compare layout variants
   from the same camera when reviewing seed differences.
8. Rebuild the final textured minimap through the default native
   `map.minimap.rebuild` workflow. Preserve intended vision/fog; gray/white
   overviews are drafts and extra reveal does not repair a black terrain image.

Default to raised ground for Terran campaign bases. Plan the command center,
mineral line, gas and worker loop on one usable plateau above the approach.
Shape the edge in the terrain and give it a readable native ramp sized for the
units that use it. Keep the mineral line on the back or side of the plateau and
keep the ramp mouth clear. Choose a low-ground base when the reference,
mission sequence or site fiction gives it a clear purpose. Verify the base and
ramp in the packed map and inspect the elevation from the gameplay camera.

For engineered bases and parks, review straight, level facades, matching ends
and the visible transition at the ramp. Give large facilities a local change
in height when it supports a function. Add density with grouped equipment and
leave the access route open. In organic scenes, use sculpted shorelines or
depressions selectively and keep the main focal point visually dominant.
See [Relief and usable space](../../../docs/WORLD_GENERATION.md#relief-and-usable-space).

Completion requires reviewed views and stated scale/placement/pathing limits.
Assess readability, silhouette, materials, decor hierarchy and lighting with
concrete image-bound findings. Do not infer a beauty score from density or counts.
Fix the weak region, then review its affected views; reuse unchanged acceptance.
A structural report does not prove a closed cliff seam or native model visibility.
Retain failed previews as failures and identify the area still needing review.
Use the [shared regression review](../../../docs/AUTHORING_PROTOCOL.md#regression-review-before-delivery)
for changed scope; do not replay accepted terrain tests solely to renew a label.

## From a campaign reference to an original plan

Before building a comparison map, hand the generator a reproducible proposal:

- Identify the player's first decision, an optional reward or risk, where the routes
  rejoin, and what opens the final approach. Give each route endpoints and purpose.
  Use an original layout. Specify intended clearance for infantry and vehicles.
  Keep surveyed axes of unknown width distinct from measured or planned widths.
- For each playable yard, tie a surface to its use, a landmark to the approach
  where it first becomes visible, and one cluster of secondary props to the work
  done there. Reserve unloading, mining, turning and ramp space before dressing.
  Record boundary treatment and sightlines from the ordinary gameplay camera.
- Measure campaign reference yards and adjacent encounter distances before
  fitting a new campaign layout. Use the measurements to size an original
  arrangement. Define checkpoint groups separately from workshops, reserves,
  and resource crews. Give the important approaches a defensive bend or gate,
  and validate the post-combat route with stationary footprints present.
- Give each selected tileset layer a purpose and verify its painted weight in
  the built archive. Include `architecture.forceGroups` in the authored plan
  and use `world.build scope=layout` for static troop placement without trigger
  scripts. Compare the same groups in both the skeleton and the saved map.
- Before the first-look review, author the terrain outside the playable boundary
  as part of the same WorldSpec. Follow the landscape and adjacent districts:
  continue ridges, forest masses, shorelines, or industrial blocks at different
  depths. Give each side a purpose and keep backdrop contours clear of gameplay
  entrances. Review the four sides and the dashed playable boundary on the
  concept sheet, then verify the visible backdrop from the gameplay camera
  after a requested build. Where a broad exterior stays level, group enough
  biome-specific scenery to form a readable skyline along the side.
- Use the concept sheet for the player's decisions, intermediate sheets for
  elevations and circulation, and technical sheets for material masks, decor
  density, occupied footprints and script bindings. Give each scene a location,
  activation condition, outcome and evidence status. Keep planned scenes explicit.
- Produce a versioned WorldSpec and run `world.plan` on its recorded seed. Trace
  the playable route against the resulting zones and connections. Render the
  concept before authorizing a build. After a requested build, compare native
  overview and gameplay-scale views at matched camera/light settings and try
  the main and optional routes with the intended units. Record concrete failures
  by location; a passing plan or a doodad count cannot certify artistic parity.

For every campaign map comparison, publish `world.compare_plans` as the entry
point. Keep the archived reference on the left and our map on the right, with
all three levels of the standard report. During planning, pass the saved plan
ID and the survey produced by `world.skeleton` on the right. Mark events as
design-only until the scenario and its bindings exist in the archive.

In the pre-build review use siteContours for irregular backslopes, shelves,
yards and changes of material. Name the reason for each outline and keep the
approach clear. Use architecture.journeys to show the full chosen routes.
Reference maps may carry reviewed directions in the survey. Mark reconstructed
corridors as interpretations, and keep recorded waypoints distinct.

Use siteContours.joins to declare which same-tier footprints must meet on the
native two-cell grid. For yards with a gameplay role, name the facility spaces,
give each a purpose, and reserve an aisle where vehicles or squads need to move.
The second report level should show these spaces and their widths before build.
Bind `architecture.forceGroups[].space` to a named facility space when a group
must fit on a specific production or defensive pad. For production rows and
gate defenses, give stationary members one `plots` entry per building and use
`facingDegrees` for native rotation. Assign the main structures first and let
flexible groups fit around them. Use `architecture.detours`
to test a blocked shortcut between two accessible points within a local rectangle.
The saved-terrain check must close that rectangle to the chosen movement profiles
while the compiled map still provides a way around with placements present.
For irregular compound fronts, set `gateClearance` on blocking composition
edges. Give the generator complete wall runs and let it cut openings around
the measured world routes and facility passages before fitting the wall models.
For a working upper apron, add `accessProfiles` to its facility terrace. The
build checks both sides of each native ramp and the connection between ramp
tops against saved terrain and placed obstructions. Optional `stairs[].flanks`
pairs short buttresses and lights outside the ramp lane.

Use `world.survey_archive` to read a stock map before adding reviewed
annotations. Use `architecture.courts` for operating courts. Give each court
its footprint, reserved approach, clearance profiles, floor purpose and
working stations. Bind the appropriate force groups to those stations.
Use any exported `Base-Targets.json` as a draft for comparison tolerances.
Verify measured capacity and intended ownership before adopting them.
For a native review, attach capture images and receipts to
`world.compare_plans nativeFrames`. Camera agreement and contrast diagnostics
establish comparability. Give the artistic verdict from the paired images.

For a mission following a key unit, give compare_plans an actorPath with ordered
event IDs and any known stops. Number the assaults in actual play order.
Use interpretation when the script confirms objectives but terrain and combat
can change the exact route.

For a fast first review, fill architecture.firstLook once with the arrival
journeys, one main journey, numbered objectives, and at most one service link.
Keep minor rooms, individual ramps and repair bays in the detailed sheets.
Run world.plan and world.skeleton before proposing changes to map geometry.
Report measured generation time separately from planning and visual review.

For each campaign pass, tie the main base and every enemy gate to the player
journey. Record the approach direction, the landmark visible from the turn,
the first defended position, and the place where a unit can regroup.
Use architecture.sites.actionArea for interaction markers such as a hangar
beacon, reserve its footprint, and terminate the corresponding approach
journey at that coordinate. Keep its effects in the design until gameplay
is requested. Set architecture.journeys.profileRadii from the intended
catalog unit when the generic vehicle profile is smaller. Inspect the
resulting clearance along the complete machine route.

Use facility.grounds.surfaceOutline for worn paving and exterior transitions
that follow the actual yard. Use reliefDressing with a measured palette of
landmarks and small props along native cliffs on both sides of the playable
boundary. Compare material weights as well as local surfaces around the gates,
staging areas, and vehicle exits.

For industrial work decks, set composition.pockets.deck along with its
bearing, materials, and actor palette. Use a single shared footprint for
the plan overlays and native paint. Place the focal structure first and
fit smaller equipment in rows facing the same axis. Do this for receiving,
power, repair, and loading sites where the player needs to recognize the
function from the approach. Review the workDecks receipt for missing focal
structures and inspect their native silhouettes.

For industrial missions, choose an explicit native cliff catalog entry on
manufactured site contours and facility terraces. Use the same entry for
the ramp through a terrace face. Preserve the surrounding geological set.
Split large garrisons into production, logistics, and gate groups where
buildings would otherwise crowd the same point. Use buildingGap for space
between fixed buildings in a group and verify the assembled movement trace.

### Review campaign builds for release

Run `world.critic` on the packed revision and pinned native comparison frames.
Use `keyZones` to describe the original and the generated map separately at each
matched gameplay view. Inspect the emitted `Key-Zones.html` sheet for the local
repair instructions before releasing the map.
Record a visible observation for every rubric axis. Start with circulation,
relief and silhouettes before asking for more props. Give each rejected finding
a specific repair and a frame ID. Put the changes in a new plan and rebuild with
`world.critic_refine`. Compare new captures from the same camera settings and
request `release: true` only after review. Use the
[campaign critique guide](../../../docs/WORLD_GENERATION.md#campaign-critique-and-release).
