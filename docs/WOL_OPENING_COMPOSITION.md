# Wings of Liberty opening missions

Reference scope is Liberation Day (`traynor01`), The Outlaws (`traynor02`)
and Zero Hour (`traynor03`). Their installed campaign components were read
from CASC build 5.0.17.98745 and opened in the original SC2 Editor. The measured
`ObjectDoodad` counts match the three pinned campaign inventories.
The [authoring data](../resources/authoring-catalog/style_rules/wol_opening_composition.json)
records aggregate counts, selected variants and reusable composition rules.

| Mission | Map cells | Doodad Actor IDs | Doodad instances | Decals |
| --- | --- | ---: | ---: | ---: |
| Liberation Day | 136 × 160 | 86 | 2,472 | 165 |
| The Outlaws | 136 × 136 | 74 | 995 | 15 |
| Zero Hour | 128 × 128 | 44 | 605 | 33 |

All three use MarSara. The combined roster has 120 distinct doodad Actor IDs,
including 28 shared by all three. Units, emitters and technical objects have
different authoring purposes. The table counts the native doodad layer,
including its effects and technical markers. Scenic Unit IDs such as
`MengskStatue`, `MengskHologramBillboard` and the destructible lights are
recorded separately.

## Liberation Day

- Use the raised street network and the canyon to define the district first.
  Pavement follows the developed footprint. Trees and rock groups occupy
  islands, shoulders and stepped ground. Vehicles, barriers and lamps follow
  the road edges and leave travel lanes between them.
- Compose the civic space around a focal statue. Group facades, lights, signs
  and edge rails around the square. Approach markings and changing width
  distinguish the entry from the open center. Preserve the sightline from the
  approach. The original placed both statue types as Units.
- The street sample at (51, 62), radius 15, contains 190 doodads across 24 IDs,
  including 51 `MarSaraGroundProps`, 33 `Decal` and 28
  `ColonistSandbagsCarried`. In the civic sample at (65, 112), radius 17,
  `MarSaraGroundProps` and `Decal` contribute 60 and 55 placements
  respectively. All 165 decals in the mission lie within four degrees of a
  45-degree axis. Measure the target street direction before applying this rule.
- The pavement is an engineered surface. Orient markings along its local
  direction and turn warning signs toward approaching traffic. At the civic
  scene the saved `MengskStatue` faces about 46 degrees and
  `MengskStatueAlone` about 311 degrees. The separate perspectives frame
  different approaches. Plant islands connect small tree groups to the curb
  and retain their natural soil inside the paving. A new civic site could
  pair a relay tower with a power cabinet and a gate light. This uses the
  same approach-to-landmark relation with a different destination.

## The Outlaws

- Reserve separate mining, logistics and base pockets in a large outline of
  irregular cliffs and low ground. Use the road and crossings to connect
  them. Leave clear approaches and place rocks and vegetation along the
  natural enclosure.
- The mine lift (`TRaynor02MineLift`) is a focal asset with room around it.
  Group crane parts and service hardware by work area, place piles and compact
  container groups at the edges, and keep the middle available for movement.
  The mine sample at (48, 76), radius 18, contains 160 doodads across 31 IDs,
  including 54 `BraxisAlphaBarrels`, 8 `Crate`, 13
  `SpacePlatformBarrier` and repeated pipe components. Typical nearest
  same-type pivot distances in that sample are about 0.63 cells for barrels
  and 1.27 for crates. Fit actual model footprints on a new map.
- The 11 × 11 sample under the mine lift carries the native cliff-hole bit
  (`0x01`) in all 121 cells. The separate ground-hide bit (`0x04`) is unset
  in this sample. Qualify the correct terrain support for a model that forms
  an opening before placing its surface and accessories.
- A bridge connects two valid banks and follows the approach direction and
  height. A destroyed bridge has its own scene purpose and supporting edges.
  Use route and landing checks for a traversable crossing.
- In the observed service pocket the conveyor is set at about 84 degrees.
  The crane at (29.264, 90.4182) is rotated about 162 degrees. Their headings
  belong to the equipment and its service area. Measure the yard rather than
  applying a single facing to these models. Keep machinery and storage on
  stable work surfaces. Group vegetation, bones and stones on surrounding
  rough ground. In an original freight scene a conveyor can terminate at a
  loading pad with aligned carts, a pipe group and a compact stack of crates.
  Give a warning or work light a clear purpose at the transfer point.

## Zero Hour

- Organize the defense around a high Terran base, its access routes and outer
  positions. Align bunkers, barriers and floor markings with ramp and road
  directions. Keep the playable lane and the base economy open while placing
  repeated plants and rocks by the edges.
- Treat lights as part of the defense stations. The approach sample at
  (79, 57), radius 16, contains 21 `Decal`, 10 `MarSaraCrack`, three
  `Bunker` Units and five instances each of `DestructibleBullhornLights`
  and `DestructibleSearchlight`. The sandbag position around (58, 72) is
  another cluster with 11 `NewFolsomSandbags`, 11
  `SpacePlatformBarrier` and four barrels within 10 cells.
- Distinguish visible fixtures from their effects. The original also places
  36 rain emitters across the map. Retain its weather role as a separate
  decision when authoring another location.
- Three nearby bunkers in the approach sample face approximately 315 degrees.
  Nearby destructible fixtures include a bullhorn at about 135 degrees at
  (89.5, 58.5) and another at about 226 degrees at (86.5524, 47.4636).
  Service lights follow their defended opening or work area. They can face
  differently as the road bends. A new communications outpost could use a
  signal mast as the focal point, with lighting on the entry, low barriers
  giving the approach its shape and crates tucked alongside a service wall.
  Retain a wide walkable route from the approach into the defended site.

## Reference-to-generation cycle

1. Inspect the stock mission in the Editor. Record views at the approach,
   focal point and service or defense area. Read terrain and placed-object
   data for the same source.
2. Describe landform, circulation and material surfaces. For each important
   group record the actual surface, anchor, rotation, repeated models, model
   variants and neighboring groups. Mark proposed combinations as proposals
   and retain the observed counts separately.
3. Express verified relationships through generator options and test their
   normal build path. Keep spot checks for source-to-description matches and
   build-to-render matches.
4. Generate an original scene from the area functions and relationships. The
   setting, terrain shape and routes can vary. Evaluate the silhouette,
   surfaces, density, readability and hierarchy against native reference
   views and refine the specific area that fails review.

Baseline implementation uses `composition.pockets[].actors` for group
membership, optional `material` for the dominant surface texture and optional
`facing` for a common heading in degrees. Several pockets can describe different
work areas in one zone. Mission roads may declare `connections[].markings` with
a verified `Decal` variation,
support material, longitudinal interval, spacing, lateral offset and model
rotation offset. Samples follow the local route tangent and use the dominant
painted material and final height at the pivot. This baseline checks slope,
hidden cells, water and reserved pivots. Model-specific decal footprints,
automatic selection of the facing and reconstruction of mine-shaft terrain
belong to later stages.

## Generator authoring rules

Bind equipment to other equipment using the [linked decor group schema](WORLD_GENERATION.md#linked-decor-groups).
For a quarry, designate the crane as the root, the loading bay as a group in
front of it and the crate row as a group beside loading. Choose a ground passage
when the access is cut into the terrain and needs its original materials.

1. Describe each area's job, route, silhouette and focal asset. Reserve travel
   widths, landings, entrances and readable focal areas before placing decor.
2. Derive runs from actual geometry. Bind rails, lamps, posts, decal rows and
   curb pieces to a road edge, floor seam or barrier. Follow each local tangent
   and choose the facing from the area the object serves.
3. Build working groups. Use separate measured groups for loading, stored
   containers, machinery, utilities and vegetation. Repeat ordinary assets
   in each appropriate group and choose from their observed variations.
   Put sparse ground outside these areas where it serves circulation, sightlines
   or terrain contrast.
4. Track actual instance density and unique IDs separately. Compare a local
   area with a comparable source scene. `Dustline Transfer` had 38 types,
   142 doodads and used 37 of the 120 opening-mission IDs. It had four barrels
   and zero `Decal`. Treat a diversity target as one check alongside grounded
   anchors, repeated families and native visual review.
5. Keep the full stock roster for the campaign portfolio. Assign each visible
   type to at least one appropriate location. Track pending placement and
   review explicitly. Assign destructibles, effects and blockers to their
   respective placement or gameplay layer. Verify model availability and role
   before use.
6. Sample the finished surface at the model pivot and its footprint. Every
   measured source doodad has `HeightAbsolute`; 97 also have `HeightOffset`.
   Retain intentional local offsets for mounted objects and decals. Compute
   their target Z from the new support surface and confirm it in the Editor.
   Place ground-relative Units through the Unit placement path.

The three saved object layers contain zero placed Unit or Doodad IDs matching
`Artifact`, `Relic` or `XelNaga`. For those three scenes the visible
reference anchors are the statue and civic architecture, the mine lift and
worksite, and the base and defense positions. The search covers directly placed
objects.
