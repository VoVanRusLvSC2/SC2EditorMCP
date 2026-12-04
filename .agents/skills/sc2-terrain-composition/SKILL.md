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
