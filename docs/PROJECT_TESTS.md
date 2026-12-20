# Reusable map tests through MCP

For Live latency comparisons, keep the same map, Editor build and open modules.
Warm each read once, then record the median and individual request-to-response
times. Use a disposable map fixture for mutation and shortcut checks.
[Recorded Live benchmark](EDITOR_LIVE.md#live-response-times)

## Local test storage

Set `SC2_MCP_TEST_ROOT` or create a git-ignored `.sc2mcp-test-root` file at the
repository root containing one absolute directory path. `npm test` and
`npm run ai-button:test` use its `scratch` directory for Node and subprocess
temporary files. For a focused run use
`node --import ./scripts/test-storage.mjs --test dist/tests/<name>.test.js`.
The native verification scripts also save their reports under the configured
directory. With no setting, the scripts use their usual locations.

Map suite artifacts follow the workspace passed to `project:test-map`. Use a
workspace on the test volume. Private game and Editor bridges also accept
`SC2_GAME_WORK_ROOT` and `SC2_NATIVE_WORK_ROOT` for their own external storage.

## Combat, timed presentation and visual correction

`project.test.combat.plan` plans ordinary fixture combat with compact Unit IDs,
center coordinates, repeat count and explicit outcome/time bounds. Detailed
`game.combats` manifests add per-side net life/shield loss ranges and a capture
view. Native game-time samples produce last-alive/first-dead brackets; missing
clocks, invalid handles and unconfirmed cleanup do not pass. This measures the
declared matchups, not universal balance.

`game.presentations` reuses one retained `game.record` call per declared action.
Use setup/readback queries with local `$from` links, an ordinary order, expected
events, a `viewId`, `beforeSeconds`, `afterSeconds` and `fps`. Total recording is
bounded to six real seconds. Source-bound post-order events and immutable PNG/MP4
artifacts establish observation, not visual or audible quality. Output-volume
budgets include native frames, selected copies and videos.

An optional `eventTimings` array asserts elapsed game time between two named
Galaxy events from that same recording. Each row has an `id`, event IDs
`from` and `to`, plus `minGameSeconds` and `maxGameSeconds`. The report
includes the two matched events and the observed interval. Missing, duplicate
or overlapping event matches make the timing inconclusive. An observed
interval outside its bounds fails. Engine actor events can still be matched
as presentation evidence while the interval uses a single Galaxy clock.

Inspect `project.test.review`, then use `project.test.observe` for image-bound
findings and concrete corrections. After normal authoring and an affected-case
retest, `project.test.compare` takes `baselineJobId` and `candidateJobId`. Historical
baseline artifact/image hashes must still match; the candidate must also match
current source/dependencies. It does not replay tests or infer human approval.
See [five-point workflow](FIVE_POINT_QUALITY_SYSTEM.md).

## Current release evidence gate

This is a developer gate for a complete repository/source checkout. Run
`npm run build` first. An explicit `--root` must name that complete context,
including the pin, indexed records and declared source files. Default execution
from a portable package layout is unsupported and is not claimed here. The public
portable `project.quality.plan` keeps its separate unavailable/unverified source
semantics; this strict release gate does not invent missing-source matches.

`npm run evidence:check` uses the same digest and source-scope inventory as
quality discovery. It requires all declared required coverage, explicit current
native acceptance and separate human art approval. Missing release selection is
not ready (exit2); invalid digests, paths or schemas fail (exit1).
`--integrity-only` checks readable, valid evidence without claiming acceptance.
It never turns partial, stale or unsupported coverage into passed.

The versioned `index.currentRelease` is an optional object with `schemaVersion:1`,
a scoped relative `file` and that file's `sha256`. The selected binding has
`schemaVersion:1`, a `runtime` containing the exact pin's `version`,
`nativeProtocol` and `archiveSha256`, plus `nativeRecord` and `artRecord` IDs.
Both IDs must name digest-verified scoped records in the same index. Historical
records cannot substitute for current acceptance. Binding fields cannot omit
or redefine the inventory's required coverage gates.

The native record adds `releaseAcceptance.native` with `schemaVersion:1`, the
same exact `runtime`, and independently declared `live` and `adapter` states.
The art record adds `releaseAcceptance.art` with `schemaVersion:1`, `state`,
`humanApproval`, a nonempty `scope` and the human `reviewer` for approval.
States are `passed`, `failed`, `partial`, `unsupported` or `not_checked`.
Native acceptance requires both states passed and matching declared source
scope. Art acceptance requires passed, explicit human approval, a named reviewer
and matching source scope. These are curated evidence declarations, not values
inferred from test counts or generated by the checker. No passing binding is
created by this change.

Keep old record hashes and source fingerprints unchanged. The former checker is
retained byte-for-byte as `scripts/check-verification-evidence-legacy.mjs` for
explicit historical diagnostics; its old current-pin/source assertions are
expected to fail against newer releases. Do not refresh old evidence to satisfy
them. A reviewed dependency scope must include relevant shared implementations,
schemas, adapters and runtime identity. Matching a smaller arbitrary file list
does not establish native equivalence.

## Bounded quality discovery

`project.quality.plan` reads digest-bound coverage declarations and explicit
bindings to existing test manifests. It does not start native workers, lease a
bridge or execute a suite. Compact syntax is `project quality.plan file=quality.json`.
Without a bindings file it returns bounded coverage status with unbound areas.
`coverage`, `bindingIds`, `offset` and `limit` select at most eight bindings.

A workspace-local bindings document has `version:1` and up to64 `bindings`:

```json
{
  "version": 1,
  "bindings": [{
    "id": "forest",
    "label": "Forest outpost refinement",
    "scope": "Existing named routes and overview; final art remains separate",
    "coverage": ["owned_landscape_workflow"],
    "directory": "Forest",
    "manifest": "acceptance.json",
    "records": [],
    "requiredViews": ["overview"],
    "expectedInputs": {},
    "expectedSources": {}
  }]
}
```

`directory` is contained in the current workspace. Manifest map/dependency paths
retain that directory as their root, exactly as in the existing runner. Optional
`expectedInputs` maps relative manifest/map/dependency filenames to SHA256 values;
`expectedSources` maps package-relative code paths to SHA256 values. Empty or
missing fingerprint baselines remain unbound. Source fingerprints can name
compiled `dist/` files when an installed package omits TypeScript sources.

Each row reports missing prerequisites, source/input drift and the existing
`project.test.plan` handoff with its workspace. The returned CLI argument array
uses the current runner with `--repeat 2`; `--live` is deliberately absent.
Use the planner in the returned workspace. Its original preflight, exact saved
artifact identity, failure-stop policy and cleanup remain authoritative.

Matching binding hashes establish freshness only. They never turn a partial
coverage category into passed, establish an unexecuted test result or approve
artwork. The default index comes from this installation's documentation; optional
`indexFile` uses an explicitly scoped workspace index. Missing original source
files in a portable package make the corresponding passed declarations
unverified. Record digest tampering and paths escaping their roots reject.
Responses are bounded; full logs and binary ownership preimages are excluded.

The developer `npm run evidence:status` CLI shares this inventory implementation.
Run `npm run build` first. Its strict mode still rejects missing source files;
MCP discovery separately retains unavailable source scope without inventing a
matching source. Hash reuse is limited to one inventory invocation, with no
cross-request acceptance cache.

Planning measures free space on the suite-output and configured private game
volumes without creating folders or connecting native clients. The budget covers
known private archive copies, capture/report allowances and one 256 MiB reserve per
physical volume. Same-volume roles combine their budgets. This is a bounded
preflight, not a prediction of all native Editor/Game storage growth.

Insufficient or unreadable space prevents readiness. The runner rechecks before
queueing and again before a queued job writes files or leases native bridges. If
space disappears while queued, the failed checks remain available through
`project.test.report` with `reportPersistence:"memory_only"` and no report-file
path; no snapshot directory or native session is created for that job. Normal
completed results use `reportPersistence:"workspace_file"`. Space is never freed
by deleting maps, evidence or another session's files automatically.

The developer `verify-toolkit-integration.mjs` runner also preserves each returned
tool response in `transcript.ndjson`, case transitions in `cases.ndjson` and an
atomic `checkpoint.json`. An interrupted verifier can retain completed observations
without its final report. A running checkpoint is not acceptance; inspect the
actual process and the final digest-bound result before treating a suite as passed.
These journals do not restart workers or modify the private Toolkit.

`project.test.*` composes the existing retained Editor and game bridges. A workflow
lease blocks conflicting mutable native commands during a test. Local status/job
inspection remains available. Runs open private archive copies, detach their game
sessions and release the bridges for the next map. They do not create new bridge
instances or close shared frontends after every test. Server shutdown drains the
runner before closing the frontends.

Planning reads the source archive's bounded MapInfo entry when routes, formations,
placement or pathing predicates need named points. Outside centers/member offsets
and unreadable bounds prevent `ready:true` before any Editor or Game job is queued.
This preflight does not certify a footprint or navigation. The runner separately
rechecks the exact native-saved artifact before game launch; source bounds cannot
substitute for metadata changed by native save. MapInfo byte caches are keyed by
the whole archive digest. Compact batch responses retain `ready`, `jobId`, state
and phase so callers can stop blocked plans and poll owned jobs without full logs.

Separate MCP processes use distinct retained worker/session directories, even
when they share a workspace. Repeated tests in one process reuse its same bridges
and directories. This prevents session-file collisions between chats; it does not
remove the Editor/game's own system resource or concurrency limitations.

Native Editor artifacts may use a short private `SC2_NATIVE_WORK_ROOT`; map
inputs and suite reports remain workspace-contained. A native-saved archive is
read through the retained bridge's exact worker boundary, checked against its
returned byte count and digest, copied into the suite and independently loaded
and compiled before game launch. Foreign and sibling-worker outputs remain
rejected. External storage is not permission to import arbitrary local files.

The CLI accepts repeated `--manifest <relative.json>` arguments. It plans and
executes these maps sequentially in one MCP process, retaining the same bridges.
`--repeat 2` repeats each manifest before moving to the next. A failed check remains
in the report and exit code; an unresolved plan stops the sequence before launch.
Use `--entry <compiled-index.js>` to select an explicitly frozen MCP build; the
default remains this checkout's `dist/index.js`. Maps still run through MCP.

## Native placement queries

`game.pads` declares up to32 named placement predicates for existing Unit catalog
IDs. It requires an explicit `game.nativeProbe` (or legacy `game.padProbe`)
and named points inside the saved
MapInfo playable interval. Placement/probe coordinates and search ranges must be
exactly representable on the native1/4096 fixed grid. Only points used by this
suite are constrained; unrelated route points keep their existing rules.

```json
{
  "points": {"pad": {"x": 32, "y": 44}, "probe": {"x": 16, "y": 16}},
  "pads": [{"id": "depot", "at": "pad", "type": "SupplyDepot",
            "owner": 1, "range": 0, "expected": "exact"}],
  "padProbe": {"origin": "probe", "afterGameSeconds": 1, "timeout": 30}
}
```

These are fields inside `game`, alongside other suites. `expected` is `exact`
(the default), `candidate` or `blocked`. A candidate expectation can declare
`maxOffset`; it does not become exact placement. Even range0 can snap the
request. Results retain both coordinates, exactness and measured offset.
Default native predicates retain power/creep restrictions. An explicit integer
`tests` mask requires `overrideReason`; tests0 bypasses normal restrictions and
is never chosen silently. An invalid catalog ID is unsupported, even when the
expectation is blocked. Missing/late native evidence stays inconclusive.

The runner uses existing Data/Script transactions to create a private query-only
archive, preserving unrelated payloads and the ordinary source digest. A unique
invisible helper type encodes the complete result page after **all** predicates
have executed in one declared elapsed-game-time callback. Helpers are not
placement blockers for later predicates. This archive contains no Game Toolkit
implementation and is never adopted as the ordinary tested/deliverable map.

The same retained Game bridge launches and closes this dedicated query pass
before any ordinary route/action/scenario pass. Native source, query artifact,
cleanup and build checks remain separate. A pad-only suite with capture and
launch diagnostics disabled needs no second ordinary launch. Observations apply
to the source map's state at the declared callback; they do not certify a build
order, resources, tech, every footprint, path arrival or visual quality. The
encoded response does not provide an exact query timestamp or engine binary
resource identity. These limits remain explicit in evidence.

## Native point pathing predicates

`game.pathing` adds up to32 explicit ground-point predicates to that same private
query pass. Use `game.nativeProbe` for shared timing/origin; the legacy `padProbe`
alias remains accepted when the suite contains pads. Supplying both aliases
rejects. The probe must have at least one placement or pathing check. All used
points are named, exact native1/4096 values below1000 and within MapInfo bounds.

```json
{
  "points": {"low": {"x": 16, "y": 32}, "high": {"x": 32, "y": 32},
             "probe": {"x": 12, "y": 12}},
  "pathing": [
    {"id": "lowGround", "kind": "passable", "at": "low", "expected": true},
    {"id": "highGround", "kind": "passable", "at": "high", "expected": true},
    {"id": "noRamp", "kind": "connected", "from": "low", "to": "high",
     "expected": false}
  ],
  "nativeProbe": {"origin": "probe", "afterGameSeconds": 1, "timeout": 30}
}
```

These are fields inside `game`. `kind:"passable"` calls the original
`PointPathingPassable`; `kind:"connected"` calls `PointPathingIsConnected`.
Every expected boolean is explicit. Checks retain the actual result, requested
points, function name and response artifact. IDs share the suite namespace.
Pathing checks use channel3; pad-only suites retain channel2. The largest mixed
page has97 helpers and is read as one complete native page. No partial page,
missing helper, timeout, unavailable read or false default is accepted as an
expected false. All placement/pathing queries execute before any helper exists.

Do not equate connectivity with passability of an occupied endpoint. The
qualified native profile has reported a connected occupied point that is not
passable. Neither predicate certifies a particular unit's footprint, facing,
movement plane/abilities, arrival or an obstacle cause. It does not rebuild
navigation and does not establish the state of a later separate ordinary Game
pass. In particular, an expected-blocked movement timeout remains inconclusive;
it is never upgraded by an earlier point query. Use the distinct native predicate
verdict for an explicit topology question, and movement for actual arrival.

## Reusable action observations

`game.actions` adds bounded before/action/event/after checks to a map manifest.
Existing `game.scenarios` are still forwarded unchanged to the SDK as one batch,
including their upstream `$ref` semantics. Action checks have their own local
`$from` scope, shared with `modkit.batch`; they do not split those SDK batches.

Scenario `expect` paths follow the SDK, rather than JavaScript property access.
The pinned dev.11 SDK returns a missing value for a list's `units.length` path.
Use numeric paths such as `units.0.valid`; with a two-result query, an explicit
`units.1:null` check can assert the second result is absent. Inspect the retained
list as well when accepting cardinality. Local action-check query expectations
use the MCP resolver and do support array `length`. Do not rewrite upstream
scenarios or silently drop an unsupported expectation to obtain a pass.

```json
{
  "id": "pulse",
  "before": [
    {"id": "caster", "method": "game.units.find",
     "arguments": {"type": "Caster", "owner": 1, "limit": 2},
     "expect": {"units.length": 1, "units.0.alive": true}},
    {"id": "target", "method": "game.units.find",
     "arguments": {"type": "Dummy", "owner": 0, "limit": 2},
     "expect": {"units.length": 1, "units.0.alive": true}}
  ],
  "action": {"method": "game.order", "arguments": {
    "unit": {"$from": "caster.units.0.id"}, "action": "ability",
    "ability": "Pulse", "command": 0,
    "target_unit": {"$from": "target.units.0.id"}
  }},
  "events": [{"id": "hit", "match": {
    "kind": "damage", "source": "galaxy", "amount": 40,
    "unit": {"$from": "target.units.0.id"}
  }}],
  "after": [{"id": "health", "method": "game.units.inspect",
    "arguments": {"unit": {"$from": "target.units.0.id"}},
    "expect": {"unit.life": 460}}]
}
```

An entry has `id`, optional `required` (default true), `before`, `action`,
`events`, optional observation `timeout`1..120 and `waitForComplete`, and `after`.
There are at most16 entries and16 queries per before/after phase. Query IDs use
letters/digits/underscores and are unique within the entry. Their structured
response bodies are available through `$from`; after checks can also reference
`observation`. Forward, unsafe, duplicate and upstream `$ref` links reject.
Queries support status, unit find/inspect, selection, camera and UI inspection.
They never submit hidden orders, fixture mutations or UI clicks.

The action delegates once to the retained bridge's `game.action`, under the
existing workflow lease. This preserves paged baselines, source-caster binding,
stream/time checks and default ability completion. Event `kind`/`source` are
explicit literals; remaining exact scalar matches may use `$from`. UI activation
uses `game.ui.activate` and actual inspected control IDs. Verify callback state
in `after`; a handler return or event alone is not a gameplay/art verdict.
Query `expect` paths use exact structured equality, without coercion or arithmetic.

An unconfirmed action blocks later action entries, with explicit inconclusive
verdicts and no submissions. Ambiguous submission stays `unknown`; it is never
retried. Legacy scenarios and their earlier committed effects remain intact.
Complete replies, action requests/observations and each result are private JSON
receipts. Missing bridge support is unsupported, not a simulated success.

The [scoped native action record](verification/reusable-action-checks-2026-10-23.json)
retains five actual launches, real Dialog callback readback, ordinary ability
damage/completion/energy and a three-page baseline after128 explicit fixtures.
The earlier UI clock-envelope failure remains recorded. This confirms the stated
fixtures and event profiles; it does not certify every UI control or overlapping
cast attribution, visual effects or complete diagnostic coverage.

Launch checks retain a bounded upstream reason, native status, runtime error flag
and map-confirmation state. For `map_compile_failed`, evidence also retains up to
three bounded `Script compile error:` summary lines with file/line information.
Adjacent source-code context and complete injected scripts stay in the private
response artifact. An unconfirmed Galaxy handshake is inconclusive,
including an upstream tool error carrying that explicit status; it cannot pass
acceptance. It does not establish a script compilation failure. Explicit native
failures remain failed and unsupported requests remain unsupported. The runner
still detaches owned sessions and does not run gameplay after unconfirmed launch.
Before detaching an unconfirmed launch, the runner makes one bounded read-only
`game.debug.inspect` request with `open:false` and records its response in
`launch_debug.json`. This never opens the debugger, changes focus or injects
input. Its optional inconclusive/unsupported check cannot certify map execution
or replace the launch result. An unavailable debugger does not prevent cleanup.
It also requests one UI-inclusive owned-process frame. A valid bounded PNG is
stored as `Launch.png` with its digest and an explicit diagnostic purpose; this
can show a loading/error screen, not proof that the requested map ran. A passed
image transport check never upgrades an unconfirmed launch. Capture failures
remain optional/inconclusive. Cancellation skips these extra diagnostic calls.
Set `game.launchDiagnostics:false` to skip these requests. Upstream capture errors
remain visible with a bounded reason and a private response-artifact path. A transport exception
during attach does not trigger further calls to a possibly broken connection.

## Entry points

1. `project.test.plan({file:"tests/routes.json"})`, or an inline `manifest`, resolves
   a saved map and explicit file dependencies without starting a worker.
2. `project.test.run({planId})` explicitly starts a queued job. The operator's
   `SC2_GAME_ALLOW_LAUNCH=1` configuration still applies.
3. `project.test.status({jobId})` reads compact progress. A running native handler
   remains running until actual completion; cancellation is cooperative.
4. `project.test.report({jobId,offset:0,limit:10,includeImage:false})` pages evidence
   and checks source, tested archive, manifest-file and explicit dependency digests against disk.
   `includeImage:true` returns the final native PNG as an MCP image block. Add
   `viewId:"overview"` to select a named `game.views` image instead; delivery
   verifies its recorded digest before returning pixels.
5. `project.test.cancel({jobId})` requests orderly cancellation and cleanup.

Profiles containing `game` or `editor` expose these tools. Direct native commands
remain available outside a leased workflow. Compact authoring supports
`project.test.plan file=tests/routes.json` and `project.test.status jobId=...`.
Running or cancelling through `modkit.author` requires explicit stage/save mode;
plan mode cannot launch a test.

## Manifest

Coordinates must come from the actual map; this example has no universal defaults.
Editor settings optionally select `renderBackend` (`auto`, `legacy` or `vulkan`);
the same selection is used when revalidating a native-saved game artifact.
Optional `scope` and `locale`, plus `contextLabel`, disambiguate the native GUI
root or library, including during exact-artifact revalidation. Planning requires
a nonblank actual `contextLabel` for explicit compilation and for
`gameArtifact:"native_saved"`, which implicitly recompiles the saved artifact.
Missing context blocks before worker startup; supplying an invented name does
not prove that context exists. Native check failures
retain a bounded phase error in the compact report. The Toolkit's GUI generation
pipeline requires a real authored context; an empty GUI tree with separately
connected Galaxy is not native-GUI compile acceptance. See
[native compilation scope](NATIVE_EDITOR.md).
Game settings independently accept `renderBackend` with the same choices and
forward it to the retained GameToolkit on each map launch.

`game.ready` can select a named unit by `type`, optional `owner` and XY `area`
(`xmin`, `ymin`, `xmax`, `ymax`). Optional `state` declares exact native `life`,
`shields` or `energy` values. The runner inspects up to 16 returned candidates per
poll and rechecks alive/valid, type, owner, area and declared vitals. This allows a
map's actual callback marker to establish readiness without a fixed delay.
It is a scoped unit-state condition, not proof of general launch stability.

Prepare exact-value markers before measuring them: check native vital maxima,
regeneration and any behavior that changes the chosen property. An expected
value above the native maximum is clamped, and a regenerating unit does not
retain an exact life value until the next poll. Keep intentional test-only Data
overrides in a separate fixture and identify the resulting archive. Preserve the
original failed runs instead of accepting the clamped number or changing a
precise assertion into an unexplained tolerance. For preplaced buildings, use
observed native pivot positions when bounding a search: footprint snapping can
move the engine pivot from the authored XY position. Retain type, owner and
exact one-object checks when correcting a search area.

Readiness by unit existence/vitals does not establish that its owner is an active
participant. Compare the live `game.attach` / `game.status` player roster before
issuing normal orders. Create intended participant slots through `settings.*`;
units placed for a live `None` player can still be found while orders do not
execute. Deliberate neutral/inactive-player tests need their own expectations.

Set `game.counterattack.victoryText` to check the native result title after the
guard dies, the wave spawns and the declared hold elapses. With
`game.capture=true`, the runner can verify an English result dialog from the
original before/after PNGs using Windows OCR when the native frame inspector
cannot read its title. The OCR receipt retains both hashes and recognized
lines. It requires the exact title and both standard result buttons. Missing
capture or recognition evidence leaves an inconclusive victory check.

For an event expected during map startup, inspect retained history with
`game.events`, or establish a cursor before the action being tested. Omitting the
cursor from `game.wait` starts a new baseline; it does not replay that history.
For a baseline before an action, consume `game.events` pages until `hasMore` is
false and retain that response's `cursor`. Continue from returned cursors; never
skip unread pages using `latestCursor`. Reusing a cursor from the first retained
page can match an earlier damage event. Check the matched caster and event time
against the new order as well as the amount/target.
For direct interactive checks, `game.action` now performs that drain, one order
and exact time/caster-bound observation under a single retained-bridge queue.
It waits for native ability completion by default and retains private receipts;
see [action observation](NATIVE_GAME.md#one-action-and-its-observed-events).
It is separate from the upstream `game.test.run` scenario vocabulary.
For serial ability casts, also await the native ability `complete` phase before
the next order when the design requires completion. A projectile can deal damage
while its caster is still finishing; zero cooldown alone does not establish
readiness. Preserve deliberate interruption tests separately. Ability completion
is a mechanics observation, not proof of a particular model animation.
A cursor sampled after readiness can already include the startup event, so
waiting only after it can time out despite correct map behavior. Keep event
identity and resulting map state as separate assertions.

Declare `game.startupEvents` to observe positive occurrences that may happen
before readiness. Each entry has a distinct `id`, exact scalar `match` fields
(nonempty `kind` and `source` are required), a real-time `timeout` in seconds
(1..120, default 20) and optional `required` (default true). For example:

```json
"startupEvents": [{
  "id": "startupDeath",
  "match": {"kind": "unit_died", "source": "galaxy", "unitType": "Marine", "owner": 1},
  "timeout": 8
}]
```

After readiness and before routes/scenarios, the runner reads `game.events`
without a cursor, drains retained pages using their returned `cursor` (never
`latestCursor`), then polls that continuation for future events. All declarations
share the same stream; their deadlines are independent. It never decodes or
constructs opaque cursors or uses `game.wait` to replay history. Reports retain
the matched event, page receipt, session/epoch/map-load identity and dropped flag.
A stream identity change invalidates the combined observation. Missing metadata,
nonadvancing history pages, the 256-page bound or an unobserved event at its
deadline stays inconclusive. A directly observed positive match can pass despite
retention loss, with `retentionComplete:false`; this does not certify full event
coverage or the absence of other events. Keep callback state assertions in a
separate ordinary scenario; an event occurrence alone does not prove that the
map's handler produced its intended result.

Before launching a suite with ground routes, the runner reads neutral MapInfo
from the exact selected archive and checks the used route point centers against
its playable interval (left/bottom inclusive, right/top exclusive). A point outside
the interval fails before game launch. Unsupported metadata is reported as a
required unsupported check, never accepted as valid terrain. Unit footprint
clearance, engine pathing/collision and buildability remain separate checks.
MapInfo is read with the bounded native component API without unpacking map assets,
then cached by the complete archive digest within the retained test runner.

The planner also checks the native terrain load structure with bounded neutral
`t3Terrain.xml` / `t3SyncHeightMap` reads. For the measured aligned identity
v114/v115 profile it checks allocation counts, dimensions and Q12 geometry.
Known invalid structure blocks planning before either native bridge starts.
Unsupported transforms remain optional/unverified and are preserved. Results
are cached by the complete archive digest; a selected native-saved artifact is
checked again with its own digest before launch. This is not a pathing check.

`terrain.load.inspect` reports the component-level diagnosis. The explicit
`terrain.load.repair` plan supports only the diagnosed legacy v115 level-one
generator defect: an all-zero SMAP scale and/or missing empty cliff allocation.
Apply/save uses the ordinary guarded terrain transaction. It preserves surface
payloads, objects and gameplay. Other transforms and authored cliff topology
are refused; a successful structural repair still needs an exact-archive test.

```json
{
  "version": 1,
  "map": "Maps/MyMap.SC2Map",
  "label": "Main entrance",
  "dependencies": [{"id": "MyMod", "file": "Mods/MyMod.SC2Mod"}],
  "expectedGameBuild": "5.0.17.98310",
  "editor": {"checks": ["load", "compile"], "contextLabel": "MAIN", "required": true},
  "game": {
    "ready": {"type": "Marine", "owner": 1, "timeout": 20},
    "points": {"outside": {"x": 40, "y": 48}, "inside": {"x": 48, "y": 48}},
    "routes": [{"id": "entrance", "from": "outside", "to": "inside", "type": "Marine", "mobility": "ground", "bidirectional": true, "timeout": 20}],
    "views": [{"id": "overview", "camera": {"x": 44, "y": 48, "distance": 55, "pitch": 60, "yaw": 180}}],
    "capture": true
  }
}
```

The schema supports bounded assertion scenarios, exact build-specific diagnostic
exceptions and negative Editor fixtures (`expected:"compile_failed"` or
`"load_failed"`). Scenario steps use allowed `game.test.run` methods and explicit
assertions; they cannot attach, detach or invoke arbitrary methods. Native Data
owns ability mechanics; scenarios issue orders and observe those mechanics.

`game.record` is a separate native operation, not a permitted nested scenario
step. Use a separate recording milestone instead of inserting it as a delay.
For event-driven assertions, obtain a cursor with `game.events` before the
action and inspect `game.wait`'s returned matched event object. Match actual
localized UI text and verify callback state separately from click acceptance.

Up to eight named `game.views` entries capture repeatable native viewpoints after
routes/scenarios. Each supplies explicit camera target, distance, pitch and yaw;
UI is excluded unless `includeUI:true`. The runner requires a finite native camera
readback within 0.5 world units/degrees (yaw wraps), then a bounded native PNG.
Missing readback/image remains inconclusive; a mismatched camera fails. Every
image retains its digest and `visualReview:"not_checked"`: successful camera and
capture operations do not establish good framing, visible content or art quality.
Use overview and gameplay-scale views, then inspect the returned pixels.
`scripts/run-map-tests.mjs --view overview` delivers that image through MCP and
verifies its digest; `--image` without `--view` retains final-frame delivery.

Routes create test-owned fixtures, check their actual spawn position/type/life,
issue an ordinary move, sample trajectories and confirm arrival. Each direction
uses a fresh fixture. Cleanup checks invalid-unit readback. When enabled, route
frames are captured before cleanup. An invalid/displaced spawn is a prerequisite
failure, not a pathfinding verdict. Combat, death or missing observation prevents
an arrival claim.

Movement samples retain the same response's `gameTime`, session, runtime epoch
and map-load serial, alongside request/response timing. Orders retain their raw
bounded receipt. Complete monotonic clocks produce observed game seconds per
wall second; missing fields stay unavailable/partial and contradictory identity
or regressing clocks make arrival correlation inconclusive. No extra status
poll is added. Group clock intervals start at the last member's order response;
their sequential reads are not an atomic snapshot. These measurements do not
identify configured game speed, FPS, load or an obstruction. The original real
time deadline remains unchanged, and an endpoint first observed after it cannot
pass. A slow simulation does not automatically earn extra time or a retry.

For a ramp or gate that could be bypassed, set route `maxDeviation` in world
units. Every sampled unit center, including the initial position, must stay
within that distance of the closed segment between the declared endpoints.
An observed detour fails even if arrival succeeds. Evidence records the maximum
observed deviation and sample count. This checks sampled centers, not the full
engine path, unsampled motion or footprint clearance; omit it for intentionally
curved routes or split those routes into meaningful segments.

### Concurrent ground groups

`game.formations` checks two to eight distinct fixtures separately from single-unit
routes. Each entry declares a common ground unit type/owner, named `from`/`to`
anchors and world-XY `offsets`; offsets are preserved at both endpoints and do
not rotate automatically. MapInfo containment covers every offset endpoint before
game launch. Runtime inspection must confirm each fixture's identity, owner,
type, life/shields and actual spawn. No flying-unit substitution is allowed.

All ordinary move orders are submitted before waiting. A pass needs every member
inside its own arrival tolerance, plus at least two still-in-transit member centers
changing between observation batches. Final positions alone, sequential passages,
timeouts and missing observations cannot certify concurrent movement. Life/shield
loss makes interference explicit. Optional `maxDeviation` checks each member's
own offset corridor. Timestamped reads are sequential; this is not an atomic
snapshot or a guarantee that a rigid shape/footprint stayed clear throughout.

```json
{
  "points": {"south": {"x": 32, "y": 24}, "north": {"x": 32, "y": 35}},
  "formations": [{
    "id": "gateSquad", "from": "south", "to": "north",
    "type": "Marine", "owner": 1, "mobility": "ground",
    "offsets": [{"x": -1.2, "y": 0}, {"x": 0, "y": -1.4}, {"x": 1.2, "y": 0}],
    "maxDeviation": 2, "timeout": 30, "viewId": "gate"
  }],
  "views": [{"id": "gate", "camera": {"x": 32, "y": 30, "distance": 30, "pitch": 55, "yaw": 90}}]
}
```

This is a `game` object fragment. Bidirectional groups use fresh fixtures in each
direction, defaulting to true. `viewId` captures the group before cleanup using
the declared named camera and readback; it retains a separate frame verdict and
file from the ordinary final named view. Group-frame requirements combine the
group and view `required` flags. Missing required images prevent acceptance.
Retrieve a group frame through MCP with
`project.test.report({jobId,includeImage:true,formationId:"gateSquad",direction:"forward"})`.
The direction defaults to forward; `viewId` and `formationId` are exclusive image
selectors. Images retain digest guards and still need visual review.
The CLI accepts `--formation gateSquad --direction reverse --image` with the same
digest checks; `--formation` and `--view` are exclusive. A failed, uncertain or
stale terminal result is printed and stops the CLI before another `--repeat`
iteration. Repetition is for clean runs, not automatic retry after ambiguity.

Each member's trajectory, center separation and order-dispatch timing are retained.
Cleanup removes SDK-owned fixtures and reads back known IDs as invalid. An
ambiguous creation/order is never retried: a required uncertainty marker stops
later groups/scenarios even when the group itself was optional. Authoritative
engine path/collision/buildability results remain separate and unavailable checks
remain explicit.

Changed map, manifest-file or explicit dependency digests reject stale plans and
make old reports inapplicable to current inputs. Raw responses, trajectories and
images stay in ignored `.sc2mcp-output/project-tests/`. These private directories
may contain user-specific diagnostics and do not belong in source publication.

## Verdict scope

Checks are passed, failed, unsupported, inconclusive or not_checked. Required
unsupported/incomplete checks prevent acceptance. An observed failed assertion
fails the suite even when optional. A negative fixture can pass by observing its
expected failure; that does not make its map playable. Read the manifest's scope
alongside the verdict.

Movement plane is declared by the test author: current upstream inspection has no
authoritative movement-plane query. Use known target Data and its provenance.
The runner never substitutes a flyer. Timeout does not prove an obstruction;
blocked-route non-arrival remains inconclusive. Arrival across an expected blocked
crossing is a definite failure. Buildability, collision and native navigation
rebuilding are not inferred from painting or movement.

Route checks retain the exact leg ID for unconfirmed creation, initial inspection,
move submission and later observations. An acknowledgement timeout is not an
invalid-unit assertion. Confirmed wrong identity/type/owner or displaced spawn
still fails. Unknown fixture/move outcomes are never retried. Unconfirmed reads,
changed native identity or uncertain cleanup stop later routes, groups, scenarios
and actions, including when the route is optional; a required continuation check
keeps missing work from becoming acceptance. Final private-game detach still runs.
Cleanup has its own verdict: acknowledged removal plus known-ID invalid readback
passes, an observed surviving fixture fails, and unavailable evidence stays
inconclusive/unsupported. A stable movement timeout can continue after verified
cleanup, but remains inconclusive. Confirmed corridor violations remain failures
even when the unit reaches its endpoint.

The installed Core declarations expose `UnitTypePlacementFromPoint`,
`PointPathingPassable`, `PointPathingIsConnected` and `UnitPathableToPoint`.
A differential SC2 98310 SupplyDepot probe returns the exact free center with
placement range0 and null after that center is occupied; range4 instead finds a
different nearby candidate. The occupied center is not passable, while both
connectivity functions still return true in immediate and one-game-second
deferred observations. These functions have distinct scopes: a nearby candidate
or a positive connectivity result alone cannot certify exact placement/arrival.
This is private Galaxy-probe evidence, not a public direct-query adapter or a
complete footprint/cliff corpus.

A later slot-correlated matrix verifies that even range0 snaps an off-grid
SupplyDepot request32.25,44.25 to32,44, and a misaligned CommandCenter request to
32.5,44.5. Native active catalogs are checked. Isolated later-game-time controls
create a Pylon, then add creep: Gateway default/power checks become positive
after the provider; SpawningPool default/creep checks become positive on creep;
ordinary Terran/Protoss default placement becomes negative on creep. Explicit
tests=0 bypasses the observed power/creep restrictions. Requested coordinates,
returned candidates, masks and stage conditions remain separate. No cost/tech
or build-order proof is inferred. See
[grid/power/creep evidence](verification/native-placement-grid-power-creep-2026-10-24.json). See
[native query observations](verification/native-placement-probe-and-handles-2026-10-24.json).

Diagnostics retain source coverage. Existing Actor warnings are not suppressed.
Collection is bounded and partial coverage remains inconclusive. Set
`diagnostics.required` when that uncertainty should block acceptance. A captured
frame still needs visual review.

Explicit archive digests do not pin all transitive installed/CASC dependencies.
By default, the game tests a byte-identical copy of the saved source. To test a
native serialization instead, set `editor.gameArtifact:"native_saved"` together
with a successful `save_reopen` check and a game suite. The runner requires native
save/reopen confirmations and component equality, verifies the owned artifact's
size/hash, copies it to `Final.SC2Map`, and repeats native load/compile on that exact
archive before launching it. `testedArtifact` identifies the tested bytes and
their origin separately from `sourceSha256`. Stale/foreign artifacts stop launch.
The source is preserved; this option does not publish or replace the delivered map.
Its orchestration and negative guards have regression coverage and one live
GUI/Data fixture passed this workflow with Toolkit 0.10/Vulkan. Native Galaxy export injection remains
outside this supported workflow.

## Reproduce

```powershell
npm run build
node scripts/run-map-tests.mjs --workspace "K:/Maps/Project" --manifest tests/routes.json
node scripts/run-map-tests.mjs --workspace "K:/Maps/Project" --manifest tests/routes.json --live --repeat 2 --image
```

The first invocation plans only. `--live` explicitly runs; `--repeat 2` reuses one
MCP process and its bridges. `--image` checks actual MCP PNG delivery and its
digest. The CLI prints compact summaries; `--verbose` includes details. Configure
the external runtime as described in [NATIVE_GAME.md](NATIVE_GAME.md).

## Current evidence

The current [Editor0.14 audit qualification](verification/native-editor-014-data-audit-2026-10-24.json)
adds a complete original109-catalog Data traversal, independently reconstructed
from full JSONL artifacts, plus audit cancellation and healthy post-cancel Model
resource readback. Its retained-worker missing-model full audit fails native
resource error171, and45→73→original Unit XML return still fails. Coverage is
partial, validationPassed is null and ordinary source archives remain unchanged.
This is not a new GUI compile/save, gameplay, render or final integration pass.
The unchanged367-module package passes1594 regression tests with one skip.

The [card/availability follow-up](verification/data-card-quality-2026-10-22.json)
uses a new exact archive with a distinct localized button and normal movement
speed. Two launches verify a real move-out/return and the native XP/stat sequence;
original Editor load/compile passed. The recording verifies actual camera target
readback, reads native command controls and retains reviewed command-card/level
frames. Missing main-unit ability animation, user hotkey variants and final art
remain separate checks. The historical warning/camera evidence below is retained.

The [veterancy fixture](verification/native-veterancy-2026-10-22.json) passed two
launches with native solo kill XP. The intermediate100-total-XP control remains
level2; level3 starts at150 total XP. Stat deltas apply natively, and original
Editor load/compile passed. An extra HUD/feedback recording retains an actual
hotkey warning and camera clamp. Successful Data assertions do not accept those
UI/presentation findings or imply a finished talent/selection interface.

The [targeted ability fixture](verification/targeted-data-quality-2026-10-22.json)
passed original Editor load/compile and two clean game launches. Its Snipe
template has a cast point: wait for a damage event after the pre-order cursor,
then assert energy, target life and cooldown. Immediate order acceptance cannot
establish those results. Bounded invalid-target/range/energy controls preserve
vitals; the normal order submission itself is still accepted by the native API.
The earlier instant fixture passed two new launches after the shared recipe
refactor. Native target-impact pixels and owned audio have separate evidence.

The later owned-topology fixture has three ordinary archive revisions and six
clean launches, with 48 Marine/Marauder traversals. Regional plateau removal,
restoration and ramp relocation preserve the independent east geometry and
stable decoration IDs. Reviewed detail frames show filled ramps and closed caps
in these views; a separate overview corrects the original poor framing. See
[restricted ownership evidence](verification/landscape-native-ownership-2026-10-22.json).

On 2026-10-22, two complex GUI archives passed four clean launches on build
`5.0.17.98310`, including real Dialog callbacks and event parameters. A separate
negative readiness fixture failed at its intended deadline, then detached with
source/artifact hashes intact; a missing explicit dependency blocked planning
before native startup. See [the scoped record](verification/gui-core-events-2026-10-22.json).
The [instant Data ability record](verification/instant-data-quality-2026-10-22.json)
also contains two clean launches verifying energy, damage, early reuse protection,
cooldown recovery and another cast, plus separately reviewed native presentation.
These fixture classes extend startup coverage without establishing universal
map compatibility. A later [representative GUI roundtrip](verification/gui-native-roundtrip-2026-10-22.json)
passed three native save/reopen and exact-saved-artifact gameplay cycles, preserving
all174/306 GUI Elements. Other imported-library/control variants, an earlier
unexplained save-handler stall and partial game diagnostics remain unresolved.

The 0.10/Vulkan native-saved GUI/Data run on 2026-10-21 passed load, save/reopen,
native compile, exact-artifact revalidation and game launch on `5.0.17.98310`.
Marine arrived in both directions, fixture cleanup and source/artifact hashes
passed, and the final PNG was delivered through MCP. Original source SHA-256:
`58b1b17f7a7f44f0d19150333cf9c2b97ed0e51e9863b8e4ff8ace99d345e108`.
Tested native-saved SHA-256:
`ebecf4e66c6285c6a671cfc6f56963bb7a3aee5b15b68ef845ba2548fbb9c8b8`.
Runtime diagnostics remained partial; the reviewed startup image retained Tarmac
warnings and showed hero-selection UI. Ability execution/VFX and the full startup
corpus are not established by this route check.

On 2026-10-21 a real outer MCP run on SC2 `5.0.17.98310` launched the seed map,
observed Marine and Marauder traverse a declared route in both directions, removed
fixtures and detached with the source unchanged. The first unsuitable spawn was
rejected; a clear route was then selected from sampled terrain. This verifies
that route and the workflow, not every cliff/ramp case. Source SHA-256:
`3353d3d319cca3abef9e805aef3e87386b52887800a7a76ae4a3f23d87580c73`.

The user also reported on 2026-10-21 that movement worked on all three previously
authored maps they tested. This is positive user-observed evidence; exact map
revisions, tested routes and build identities were not supplied with that
statement, so keep it separate from the automated fixture.

## Capture terrain views in Editor without the game

Use an Editor-only manifest for a camera or composition check.

```json
{
  "version": 1,
  "map": "QA.SC2Map",
  "editor": {
    "checks": ["load"],
    "views": [
      {"id":"Overview","camera":{"x":48,"y":48,"z":8,"pitch":68,"yaw":0,"roll":0,"distance":74,"fov":45}}
    ]
  }
}
```

Choose up to eight named views. Keep names distinct across Editor and game views.
Each camera uses the private tested archive. A confirmed image requires an
unchanged source, native camera readback, verified artifact ownership and matching
PNG size and SHA-256. Use `project.test.report` with `includeImage=true` and
`viewId=Overview` for one image. Review uses the ID `editor.view:Overview`.
For a comparison, reuse the same view ID across two jobs. These images only
document the Editor viewport. Game behavior still requires a game suite.

## Review existing native frames

After a completed job, `project.test.review` accepts `jobId`, optional `offset`
and `limit` (1–8). It verifies current source/tested-artifact identity and hashes
of passed native PNG evidence, then creates a labeled contact sheet. It reuses
the existing frames without launching another game or acquiring another bridge.
Dark/flat-image signals are review prompts, not visual quality scores. No
confirmed PNG means no visual evidence; declare the needed views in the test
manifest instead of substituting logs or Actor counts.

Inspect the actual pixels before calling `project.test.observe`. Pass selected
image IDs and SHA-256 values, plus observations with subject, aspect, state and
detail. A `needs_change` finding requires a concrete `nextChange`. Notes are
saved as immutable job-local `ReviewNotes_<uuid>.json` with fixed origin
`agent_observation`, `humanApproval=false` and `visualAcceptance=not_certified`.
Stale source/artifact/image identities reject. Notes do not upgrade the original
test verdict or imply user approval. Apply repairs through normal authoring
tools and repeat only the affected case. Still frames establish neither motion
timing nor audible sound; capture the relevant phases separately.

The [2026-10-30 presentation workflow record](verification/presentation-workflow-2026-10-30.json)
retains the failed edge-camera request and its camera-only correction, one native
projectile action, a review contact sheet and image-bound agent notes. The first
run's camera failure is not relabeled passed by the later independent view.


## Derived unit workflow

`scripts/verify-unit-workflow.py` imports a saved map into a fresh test
directory, derives units and actor presentation with `recipe.unitCopy`, exports
the result, and runs a scenario in one private game session. Set
`SC2_EDITOR_MCP_ROOT`, `SC2_GAME_TOOLKIT_HOME`, and `SC2_GAME_EXE`, or supply
the equivalent command-line options. Build the MCP server and install the
compatible game toolkit before invoking the script.

Run `python scripts/verify-unit-workflow.py scenario.json`. The output follows
`SC2_MCP_TEST_ROOT` when configured and can also be specified with `--output`.
Supply a saved source map relative to the scenario file and adapt the unit IDs
and checks to that map.

```json
{
  "sourceMap": "TestMap.SC2Map",
  "copies": [{ "from": "SourceUnit", "id": "DerivedUnit" }],
  "steps": [
    {
      "id": "startupUnit",
      "method": "game.units.find",
      "arguments": { "type": "SourceUnit", "owner": 1 },
      "expect": { "units.0.type": "SourceUnit" }
    }
  ]
}
```

The test report records source and output hashes, static catalog checks, packed
MapInfo validation, game assertions and cleanup status. To exercise the
derivative at runtime, add steps
that place or create `DerivedUnit` and check its behavior. Include
`game.capture` when the appearance needs review.
## Verify the final result screen

Add `"resultScreen": {"text":"Victory","timeout":8}` under `game` to require
the native result screen after the declared steps. The suite captures a
baseline and checks the result in the same game session. Windows OCR can
confirm the title and standard result controls from hash-bound before and
after frames when the native frame tree lacks the title. The English score
menu uses Score Screen and Return to Game. A campaign Defeat menu can instead
be identified by its Defeat title and the Load and Rewind controls. Unreadable proof
leaves the check inconclusive. The report retains the final PNG.
