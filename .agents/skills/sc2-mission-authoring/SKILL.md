---
name: sc2-mission-authoring
description: Create or substantially revise playable StarCraft II missions, arenas or cooperative maps through MCP. Use for end-to-end work spanning terrain, Data, triggers, UI and objectives. Do not activate for isolated catalog queries or single-field fixes.
---

# Complete map authoring

Read repository `AGENTS.md`, `docs/AUTHORING_PROTOCOL.md`, then
`docs/MCP_AUTHORING_SCRIPT.md` for compact commands. Load the other project skills
only when their subsystem is being authored.

1. Inspect the current map, dependencies, editable sources and user constraints.
   Establish genre, bounds, player roles and complete success/failure/restart flow.
2. Reserve a connected layout for routes, combat, objectives and service areas.
   Give zones readable landmarks before adding decorative details. For a generated
   mission with an ordered story, use [the campaign design workflow](../../../docs/MISSION_SDK.md#plan-a-complete-campaign-before-building).
   Give each site a purpose, a visible trace, its actual approach, owners and
   the task completed there. Check the returned route and court measurements
   before building the pinned plan. For a terrain intent alone, send relative
   sectors, zone roles and connections to `world.plan_intent`.
   Use the [world generation guide](../../../docs/WORLD_GENERATION.md) for sector
   basins, farms, base roles and decor density when the tileset supports them.
   Review the resolved layout, build that plan, then reopen the exported map.
   Plan Terran campaign bases on raised ground by default, using the
   [terrain skill](../sc2-terrain-composition/SKILL.md) for the plateau,
   economy and native access checks.
3. Preplace the known starting bases, resources, armies and permanent guards in
   `Objects` through Placement tools. Bind initialization to placed identities;
   do not recreate that roster at startup. Dynamic waves/reinforcements may spawn
   at runtime. New gameplay logic defaults to native GUI triggers; retain existing
   source during targeted repairs unless migration is requested.
   Implement a complete representative interaction: Data mechanics, coordinating
   logic, feedback, UI and localization. Extend working patterns to other content.
4. Organize real GUI elements by default; use the user's folder limits
   and the documented genre conventions. Keep ownership and per-player state clear.
5. Develop terrain at overview and gameplay scale using the terrain skill.
6. Check startup, inputs, objectives, failure/death, success, cleanup and repeat.
   Include persistence and multiplayer state when applicable. Native/game tests
   depend on available tools and task authorization.
7. Apply the [shared regression review](../../../docs/AUTHORING_PROTOCOL.md#regression-review-before-delivery)
   to changed scope, then export through MCP and deliver compact evidence.
   A recurring generated defect needs a reusable writer/recipe or authoring-rule
   correction; patching one archive alone does not establish a generator fix.

Before building the trigger graph, author planned scenes in
`architecture.scenes` with their phase, site, condition and outcome. For a
lead actor, bind the numbered objectives to `architecture.actorJourney`.
The generated scenario sheet shows these scenes as design until their
archive bindings or game observations are established. For isolated service
lane tests use `world.verify game=true court=<id>` on a saved revision.
Choose a fixture owner that separates movement from combat and inspect the
receipt for both the authored archive and the private test artifact.

For a new hero, start with the project's `SC2-models.json` if supplied and
shortlist three to five models by role, weapon, silhouette and ability theme.
Check each candidate against the map's actual dependencies, including inherited
models and tokens. Consult installed game catalogs for missing dependency data.
Compare finalists at the same gameplay camera for silhouette, movement and
attack animations, launch points and effect visibility. Record model IDs,
resource paths, sources, available captures, results and unverified properties
in the hero JSON. Apply the chosen model and verify it in-game.

Completion means a reachable user-facing flow and a truthful check report.
Static export/reopen does not establish gameplay quality. Report missing native,
visual or gameplay tests explicitly; do not replace them with a quality score.
