# Breakwater Exchange

Breakwater Exchange is an original Port Zion campaign-style map. The approved
archive requires the installed Wings of Liberty dependencies. It contains map
components and catalog references.

- [Approved map](Breakwater-Exchange.SC2Map)
- [Generator input](WorldSpec.json)
- Archive SHA-256 `8e9d9647df56ca22a298df8a6c450084761a0382f48570dee5b1a6efaf28281d`

## Approved map audit

The map uses seed `834207` and measures 144 × 168 cells. Archive readback
confirmed 22 authored connections, 8 ramps, 4 cliff levels, 8 terrain
materials, and 1,528 doodads across 43 IDs. Galaxy Editor opened the approved
archive and rendered the whole map.

| Orange outpost | Cliff level | Mineral fields | SCVs | Diamondbacks | Goliaths | Marines |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Northwest freight yard | 1 | 5 | 3 | 2 | 2 | 4 |
| West mine | 2 | 6 | 3 | 2 | 2 | 4 |
| East pump station | 2 | 6 | 3 | 2 | 2 | 4 |

Each outpost has a command center and barracks. Static path checks reached
every new mineral field and a driveable road from each court. The archive has
an empty mission trigger bootstrap. This audit covers rendering and static
pathing. Mining behavior and combat AI require a game session.

The local Cutthroat reference has 992 placed doodads across 52 IDs and uses
the same eight terrain materials and eight ramps. Breakwater Exchange has
higher prop density and a smaller set of prop types. The reference also
connects more of its elevated industrial floors through long approaches
between districts.

## Generator audit

Pass the world spec to `world.port_concept` with the compound base profile,
then send its `planId` to `world.build`. The generator fits the outposts and
reserves mining space before placing scenery. It regenerates the base and
decor positions from the input. The approved archive also carries the
editorial reinforcement and clutter adjustments from the review pass.

Fresh builds on seeds `834207` and `834208` each produced the three outposts,
22 routes and all eight terrain materials. Archive readback confirmed the
requested units and mineral fields on both seeds. The adjacent seed exposed
a yard recess that intersected a sorting grate's support. The planner now
protects the support cells when choosing the shape of the yard edge.
