# Aegis Foundry

Aegis Foundry is an original Valhalla campaign layout for the Wings of Liberty
catalog. The archive contains terrain, structures, scenery, and static forces.

- [Accompanying map](Aegis-Foundry.SC2Map)
- [Generator input](WorldSpec.json)
- Archive SHA-256 `7c22ace15c88a15b98d3058f9e7946ca448f75161cae22c310149878b0502ee9`

Pass the input as `spec` to `world.plan`, then pass its `planId` to
`world.build` with `scope` set to `layout`. The map uses seed `863105` on a
184 × 184 grid. One repair base supports the player and five assault bases
frame the route. The generator sizes industrial areas independently and
reserves the authored building plots, road crossings, and terrace approaches
before filling the surrounding terrain.

The raised aircraft apron links two starports via a ground-service lane.
Each native ramp rises two height units and has two short buttresses and two
marker lights. The published layout keeps the approach open after scenery
placement. Static archive checks passed for infantry and vehicle access across
both ramps, the upper apron, the main route, and the detour around the central
ridge. Campaign scripting is outside this layout's scope.
