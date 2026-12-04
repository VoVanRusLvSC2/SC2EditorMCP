# Aegis Foundry

Aegis Foundry is an original Valhalla campaign layout for the Wings of Liberty
catalog. The archive contains terrain, structures, scenery, and static forces.

- [Accompanying map](Aegis-Foundry.SC2Map)
- [Generator input](WorldSpec.json)
- Archive SHA-256 `92e8e9a2713506617421d21788609b47cd51cf6757168331d313a97bbba34f95`

Pass the input as `spec` to `world.plan`, then pass its `planId` to
`world.build` with `scope` set to `layout`. The map uses seed `863105` on a
184 × 184 grid. One repair base supports the player and five assault bases
frame the route. The generator sizes industrial areas independently and
reserves the authored building plots, road crossings, and terrace approaches
before filling the surrounding terrain.

The player repair base occupies one raised terrace. The Command Center, seven
mineral fields and two geysers share the upper tier. The western ramp admits
infantry and standard vehicles. SCVs can service the Archangel at the lower
junction, beside its route through the five assault bases.

The aircraft apron connects two starports with a service lane and two native
ramps. The build reopens the archive and checks the base approaches, upper
aprons and the route around the central ridge. The map uses all eight Valhalla
materials. The archive is dry and contains no campaign triggers. The generator
input carries the proposed scenes and their order for the planning atlas.
