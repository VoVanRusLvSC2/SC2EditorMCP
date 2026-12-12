# Boss encounters on an existing map

Start on a separate component copy. The example uses a placed hero (ID 1,
player 1), a guard (ID 8, player 2) and a reinforcement point (ID 257).
These IDs are specific to the example. Identify the actual map's objects,
players, objective, free boss bar and occupied ability slots first.

## Offline dependencies

Use Node.js 22+, Python 3.10+ and the locked development dependencies from
`npm ci`. Supply the original two ZIP files in this order.

```powershell
npm run encounter:setup -- "$HOME\Downloads\modkit-extensions-blizzard-main.zip" "$HOME\Downloads\sc2-ida-mcp-setup-main (1).zip"
npm run build
```

Restart MCP and inspect `modkit.runtime` → `encounter`. The two states are
independent of the larger optional preview runtime. The installer checks both
archives before extracting anything, builds the selected ModKit modules with
esbuild and verifies the output digests before installation. It only reads five
JSON documents from the research project. Keep the generated files in the
ignored `.modkit-runtime/encounter` directory. Do not redistribute research
data. Rebuild and restart after reviewing and updating any pin. Credits
and exact revisions are in [CREDITS](../CREDITS.md#encounter-authoring-and-validation).

- `data.entity_card` takes `{"domain":"Unit","id":"IntakeWarden"}`.
  Mount the map's dependencies first. The card uses ModKit's catalog parser,
  inheritance and relationship graph. It includes staged XML and declared
  available layers in order. Set `locale` to `ruRU` or another locale for the
  map's own GameStrings. The default is `enUS`. Dependency string tables
  and trigger-only producers are outside this snapshot. `placement.retype_unit` accepts
  `includeEntityCard: true` to review the replacement before applying a plan.
- For `data.explain_usage`, an exact owner enables ModKit analysis of one
  incoming field. Review `isolation.modkit.edges` for additional paths such
  as command buttons. A truncated, ambiguous or incomplete graph cannot
  establish exclusivity. The analysis never rewrites another object.
  Worker limits are 1,500 files, 64 MiB input, 45 seconds and 128 Ki characters
  of output. Use `data.context` and `data.references` on unavailable results.
- The research profile covers 2,874 native arities, 2,556 hookups, 3,243
  class properties and 25 timing cases. `ui.review_hookups` accepts
  `{"section":"hookups","differencesOnly":true,"limit":20,"offset":0}`
  or `section: "properties"`. Unknown flags count separately. A difference
  with build 96921 is a review candidate. Keep target-build validation enabled.
- `script.ai_natives` compares installed signatures with the historical
  binding counts. `trigger.generate_runtime` reports a second, advisory
  argument-count check in `validation.nativeComparison`. Both leave native
  availability and compiler status unchanged. `trigger.recipe_boss` returns
  a comparable periodic trigger sample under `system.tick`.
  `data.pulse_check` lists historical samples with the exact same duration,
  labeled by mechanism. An empty list means no measurement of that duration.
- Missing dependencies leave the original local checks and selected UI
  regression cases available. Optional results expose their state. There is
  no automatic network fetch or launch of the Editor, game or debugger.

## Existing services

- Inspect the active dependencies and call `data.peek`, `data.context` and
  `data.resolve`. Use `data.modkit.query` when the optional ModKit runtime is installed.
- Call `data.references` and then `data.explain_usage`. The latter now accepts
  `reviewIsolation: true` or an exact `owner` object with `object`, `path` and
  optional `file` from the incoming references. The extra `isolation` result
  separates catalog consumers from external use sites. It cannot certify exclusive
  use. Inheritance, dynamic references and incomplete catalogs require review.
- Create a derived unit and one or more fresh abilities with the existing
  `data.unit.with_spells`. Keep unrelated shared base abilities intact. Prefer
  a fresh effect chain over editing a shared effect. Choose a verified actor,
  warning model, button, sound, slot and exact catalog IDs. Check the preview.
  Retry changes on a fresh copy if the transaction is rejected.
- Use `data.presentation.check`, `data.unit.presentation` and `data.card.check`
  for visual and binding review. Native checks are separate.

## Encounter-specific calls

The following example inputs go to individual MCP tools in a persistent session.
Use `modkit.batch` to access them from the workflow profile. These examples
assume the new Unit and instant pulse have already been saved in the map.

`data.pulse_check` checks the local effect graph produced by the delayed pulse
recipe. It compares the warning actor timer, cleanup event, impact delay, cooldown
link, search radius and damage. An off-grid delay has no reference step count.
It does not simulate the game. Provide `file` when using a nondefault catalog.

```json
{"unit":"IntakeWarden","id":"IntakePulse"}
```

`placement.retype_unit` plans a change to the UnitType attribute in Objects v27.
The source owner and type must still match. Inspect custom placement overrides and
clearance. Use the returned `id` with `placement.apply`. Preserve the source ID
when the original objective already refers to this guard.

```json
{"objectId":8,"owner":2,"from":"Marine","to":"IntakeWarden"}
```

`trigger.recipe_boss` returns a GUI plan. Pick a fresh prefix and an unused bar.
The ability must be the instant pulse on that unit with its own cooldown key.
The hero is the explicit attack target. The two thresholds are percentages of
life. At each threshold the trigger creates one reinforcement. A single hit can
cross both thresholds. The trigger checks the native cooldown before issuing
an order. The encounter hides its bar and removes remaining owned reinforcements
when either unit dies. If the hero revives on the same placed identity it can
start again while the boss lives. The existing mission owns victory and defeat.

```json
{
  "prefix": "Intake",
  "bossObjectId": 8,
  "heroObjectId": 1,
  "spawnPointId": 257,
  "ability": "IntakePulse",
  "reinforcement": "Marine",
  "title": "Intake Warden",
  "portrait": "Assets\\Textures\\btn-unit-protoss-immortal.dds",
  "barId": 1,
  "engageRadius": 14,
  "castRadius": 5
}
```

Inspect the returned `nativeProfile`. Review the preview before `trigger.apply`.
On a GUI-owned map stage the plan, then check `trigger.generate_runtime` in dry
run before saving the coupled GUI and generated script. Never overwrite an
independently maintained MapScript. Check `trigger.validate`, `script.validate`,
`map.validate`, then export to a new archive with `map.export`. Verify original
object IDs, mission triggers, objectives and terrain after reopening.

## Optional audits

- `script.ai_natives` reads local Core AI and tactical declarations, deduplicates
  names and excludes the bundled base declarations. Example input
  `{"query":"AICast","entryFile":"MapScript.galaxy"}`. Link status describes
  resolved matching source files only. Missing dependencies and AI player
  context still matter. The encounter uses explicit GUI orders.
- `ui.review_hookups` compares selected child requirements and progress properties
  with historical observations from 96921 S2C. Use `{"type":"UnitButton"}` or
  `file` and `framePath`. Local presence excludes inherited templates.
  Existing `ui.validate` rules stay authoritative. Native appearance is unverified.
- In `modkit.batch`, a pulse check with `passed: false` stops subsequent steps.
  Earlier commits are retained. Card and isolation requests expose cache state
  and timings. Repeated reads in the same project reuse the catalog while the
  effective revision remains current.
- Run the focused tests after building with
  `node --import ./scripts/test-storage.mjs --test dist/tests/bossEncounter.test.js dist/tests/dataHighLevelAuthoring.test.js`.
  Verify the bar, timing, interruption during casting, targeting, placement and
  balance in the target game before accepting an encounter.

See [source acknowledgments](../CREDITS.md#encounter-authoring-and-validation).
