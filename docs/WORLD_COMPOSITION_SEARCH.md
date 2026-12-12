# Campaign composition and evidence

## Resuming from a clean checkout

This branch includes the MCP optimizer and the campaign generator. After the
usual MCP installation, build the native archive backend and choose a new,
empty output directory. The checked-in campaign brief contains the site and
road constraints for the last interface review. It does not contain game assets.

```powershell
npm ci
npm run build
npm run archive:build
New-Item -ItemType Directory -Force work/field | Out-Null
Copy-Item examples/mission-sdk/last-shift-interface.campaign.json work/field/field.json
node scripts/world-autobuild.mjs work/field field.json 49073 --repair-framing
```

Use a configured StarCraft II installation and Game Toolkit for the separate
native checks below. Keep the report, revision and measured frames from the
same run together. Portable source does not include local runtime packages,
earlier captures, proprietary assets or workspaces.

### Remaining checks

1. Recheck both directions through Intake and Busbar on the selected revision.
   Verify Editor object filters and client diagnostics independently.
2. Compare repeated floor panels, focal lighting and contrast in paired live
   frames. Preserve marked anchors, court access, route minima and mission logic.
3. Extend the matched reviews across bases, forests, labs, cities and seams.
   Keep the independent art verdict separate from automated observations.
4. Repeat warm paired fast and full timings at p50 and p95. Recheck parallel
   stdio test timeouts separately before making a performance claim.

Run `npm run build` first. The client talks to the same workflow MCP server as
`scripts/mcp-session.mjs`. Its root must contain the design file. The supplied
example is `examples/mission-sdk/glass-orchard.campaign.json`.

```powershell
node scripts/world-autobuild.mjs . examples/mission-sdk/glass-orchard.campaign.json 49073
node scripts/world-autobuild.mjs . examples/mission-sdk/glass-orchard.campaign.json 49073 --game --views
node scripts/world-autobuild.mjs . PLAN_ID REVISION --game --existing --views
```

Use a dedicated workspace for the generated archives. Native runs require a
compatible external Game Toolkit, its Python runtime and SC2_GAME_ALLOW_LAUNCH=1.
Use --layout for a terrain and placement draft. The game probe then has one
additional bootstrap. The critic compares the rest of the imported component
hashes to the saved archive. Extra camera batches require a full archive.
No command publishes a map or writes to an open Editor document.

## MCP calls

Send these tools through the existing workflow profile, substituting the IDs
returned by preceding calls. Use select to avoid the session client's short
default summary.

```jsonl
{"tool":"world.plan_campaign","args":{"file":"design.json","seed":49073,"views":true},"select":["planId","composition","artifact"]}
{"tool":"world.build","args":{"planId":"PLAN_ID","scope":"full"},"select":["revision","archive","architecture"]}
{"tool":"world.verify","args":{"planId":"PLAN_ID","revision":"SHA256","game":true,"run":true},"select":["job","suite"]}
{"tool":"project.test.status","args":{"jobId":"JOB_ID"},"select":["state","phase"]}
{"tool":"project.test.report","args":{"jobId":"JOB_ID","offset":0,"limit":10},"select":["outcome","report"]}
{"tool":"world.critic","args":{"planId":"PLAN_ID","revision":"SHA256","gameReport":"RELATIVE_REPORT_PATH"},"select":["technicalFailures","status","gameplay","viewReview","pendingEvidence","report"]}
{"tool":"world.critic_refine","args":{"review":{"planId":"PLAN_ID","revision":"SHA256","gameReport":"RELATIVE_REPORT_PATH"},"autoComposition":true},"select":["planId","revision","changes","draftArchive"]}
```

Poll status until terminal. Only use a passed report from the same revision.
Use autoLighting instead of autoComposition for low luminance. Every repair
creates a draft and requires new evidence. The client keeps up to three
revisions in Review.json, compares the same observed cameras, and retains the
lowest measured deficit among technically verified candidates. A tie keeps the
earlier draft. The deficit sums median luminance shortfall below 32 plus one
per low-detail signal. This heuristic does not determine aesthetic quality.
The session log records rejected operations. Never replay a mutation with
unknown outcome.

## Search contract

Only world.plan_campaign expands compositionSearch. Existing WorldSpec,
world.plan_intent and campaign files without this option retain their layout
choices. Safety checks and the bounded fallback for incomplete base layouts
also apply outside search. For direct defense briefs, bases[].supportLayout
accepts vary or complete. The latter requires all generated service roles.
Domain sizes and a distinct exhausted-budget status explain failed searches.

* sites maps site IDs to a role, allowed changes in vary and optional surroundings.
  Roles cover base, forest, loading, laboratory, city and transition. Surroundings
  assigns woodland, pasture, buffer, service or settlement to the residual
  terrain of an owned region. This is design intent. A cell role alone says
  nothing about the rendered detail.
* form and proportions affect non-authored outlines. clusters redistributes
  existing pockets. stations moves unpinned groups. approach permits new bends
  on unspecified links and use of a surveyed width. landform permits natural
  plain and hill alternatives. Explicit positions and links remain fixed.
* mode fast evaluates one proposal. explore tries up to attempts (1–16).
  optionalLinks authorizes up to four additional links. excludeStructures accepts
  up to 512 previous structure hashes from composition.alternatives. Graph
  neighbourhoods, pairwise spans, court silhouettes and route lengths are
  approximate signatures. A hash mismatch does not prove originality.
* rule accepts source, revision, widthDepthRatio and required. Only the value
  affects scoring. A required ratio outside log tolerance 0.12 rejects the
  candidate. Pinned attributes win over soft advice.
* Main WoL evidence uses native object and group catalogs. Local survey
  measurements are aggregate statistics with archive hashes. Role heuristics
  are engineering choices. No reviewed status is inferred from filenames.
  Optional referenceSurvey is independent of the bundled rule selection.

## Reading evidence

Architecture-Detail.json stores readback of authored units, cell roles,
independent geometry and material counts, court and journey checks, and
required cameras. The southwest corner is index zero. Each cell has four
vertices. Internal interfaces are counted once. Missing masks may be unknown.
Whole-map movement and archive verification run again on every changed build.

--views uses project.test.plan and project.test.run in batches of eight with
the initial gameplay camera at each target. GameplayViews.json preserves
requested scene, observed camera, source job and hashes. These stills cannot
certify a later mission phase, line of sight, or equivalent Editor perspective.
Native matched pairs, key zones, lighting, all required Editor views and
review observations remain separate release requirements. The client never
requests release.

## Reproduction

```powershell
node --import ./scripts/test-storage.mjs --test dist/tests/worldArchitecture.test.js dist/tests/campaignSearch.test.js
node scripts/world-architecture-benchmark.mjs
node scripts/world-architecture-benchmark.mjs PATH_TO_PREVIOUS_DIST/modules/world/missionArchitectureAudit.js
```

The benchmark runs the same 256 defense briefs in each mode. An optional
separate compiled baseline adds three warmups, 40 alternating pairs and an
edge case with deep output equality on a 256-square surface. The timing
covers only the audit. Measure MCP planning, packing and native calls separately.


For a dedicated native Editor worker, --editor-views captures all initial
terrain cameras and submits photos plus native receipts to world.critic.
The bridge owns its session lifecycle. Use --existing --frames=native-review
to review previously captured ViewN.png and ViewN-receipt.json files in that
workspace subdirectory without launching the Editor. A capture cannot
demonstrate a later trigger state. In --views mode a completed first game
batch may be supplied as --prior=JOB_UUID. Verified successes are kept.
If the client clamps a camera position by up to six units, one adjusted request
is allowed and exactTarget remains false. Unknown operations are never replayed.

## Play the mission

For a full campaign with a placed squad, rescue, garrison, timed occupation
and departure, run the following command after the verification job has
released its game session.

```powershell
node scripts/world-playthrough.mjs ROOT PLAN_ID REVISION
```

This client starts the game profile, checks the archive and audit digests,
matches each roster entry to a unique live unit, and orders the actual squad.
It records the ownership transfer, remaining garrison and positional milestones
through the game API. It uses no test fixtures. Wave and escort contracts are
unsupported by this runner. The directory it prints contains Run.json and
SceneN.png. Add the relative path as playthrough in world.critic alongside
the ordinary gameReport and views. The critic validates the phase sequence,
site, camera target and angles, file digests and cleanup. It records gameplay
observations separately from native Editor receipts. Inspect the result dialog
before claiming victory. Partial diagnostics remain inconclusive.

## Incremental checks

For consecutive builds on one server, coverageWork in the composition audit
describes the last successful grid comparison. Every value is compared,
including the final vertex. A vertex change invalidates every incident
16-cell block. Missing channels, changed validity and resizes use the full
scanner. This cache covers geometry, edge endpoints, material presence and
water classification. Navigation and seam checks still run globally. An
object change puts nearby cameras first in the review list. Camera priority
is advisory and never carries an old screenshot to a new revision.

Use --game --playthrough on world-autobuild to play the selected full
candidate. Existing evidence can be checked without reopening either app.

```powershell
node scripts/world-autobuild.mjs ROOT PLAN_ID REVISION --existing --frames=EDITOR_FOLDER --run=playthrough-SUFFIX --report=JOB_UUID
```

For repeated yard finishes, autoComposition may add a low-strength wear mask
on the interior portion of a measured approach. Examples include paired
wheel tracks at a loading bay and side strips at a laboratory entrance.
A geometric proposal remains a draft until the rebuilt map passes validation.

## Look up a cell

Request a single cell or a rectangle up to 32 by 32 on a composition build.
Coordinates follow the southwest origin. Width and height default to one.
The returned survey slice includes the last row and column of corner heights,
the dominant surface and water, object origins, route membership, region,
source relationships and associated cameras. The server verifies the
archive, audit and survey hashes before returning the slice.

```jsonl
{"tool":"world.verify","args":{"planId":"PLAN_ID","revision":"SHA256","inspectArea":{"x":109,"y":84,"width":5,"height":4}},"select":["revision","inspection"]}
```

Each returned cell carries a primary role plus memberships, an array of
role and source ID pairs. An empty array indicates an unresolved cell.
A null value means an older audit did not record this evidence. Region
assignment is independent. A dressing disc describes intended use within
its owner, even if none of its models could be placed. An approach or
station describes the authored obligation. Check the court readback for
physical clearance and actual fulfillment.

In compositionAudit.purpose.layers version 1 the base64 data contains
8-byte little-endian horizontal runs. Each record gives the start cell
index (uint32, southwest row-major), span (uint16) and source index
(uint16). Requests validate the ranges, per-source counts and reconstructed
primary roles. Inspecting a cell on a route can therefore also return
the court, entry, station and action it belongs to.

For campaigns using measured scene references and continuousGround, paint
crosses adjacent native blocks of the same tileset and texture bank.
The mixer interpolates compatible ground palettes at subcell resolution.
It leaves ownership and authored overlays intact. A sharp edge in a
designed court may still be intentional. Check materialSeams alongside
matched views from the Editor.

The world.critic report groups observations under sceneChecks. A captured
scene still needs a review of its line of sight and visual composition.

Each automatic refinement compares placement multisets on the original region
mask. The impact field reports added and removed records per region, including
changes in owner, rotation, scale and terrain object extents. world-autobuild
retains the previous candidate when a repair changes unrequested regions.
It attempts surface wear separately before adding prop groups so the effect
of a global prop budget cannot be mistaken for a local surface improvement.

## Visibility of landmarks and routes

Composition builds record sightlines in the hash-bound architecture audit.
On a previous composition archive, pass sightlines=true to world.verify
or world.critic to reimport the archive, check components and resolve the
same dependency snapshot. This is a separate, potentially expensive pass.

```jsonl
{"tool":"world.verify","args":{"planId":"PLAN_ID","revision":"SHA256","sightlines":true},"select":["revision","verifiedArchiveHash","sightlines"]}
```

The check transforms camera segments into the local space of each measured
object and tests both faces of indexed M3 triangles. For landmarks, the first
surface of the landmark sets the endpoint. Other samples span the action or
route centre. The route sweep uses a 28-unit camera, samples bends and endpoints,
and takes at most one tile per interval. Central terrain samples use interpolated
survey heights. The assumed camera is south of the target. Alpha masks,
animation, actual camera tracking and unit geometry remain outside this check.
Positive hits require visual review. Missing model data stays unknown.

For initial views, the critic detects black side margins in the original PNG.
The CLI captures a supplemental closer frame if the estimated distance is
at least 18. The target, yaw, pitch, roll, field of view, render backend,
image size and revision are verified. The original remains in the report.
Only the original, matched camera can provide a before/after pair. With
--frames alone the CLI never starts the Editor. To authorize one round of
additional captures in a dedicated Editor worker, use the following command.

```powershell
node scripts/world-autobuild.mjs ROOT PLAN_ID REVISION --existing --frames=EDITOR_FOLDER --repair-views
```

## Comparing saved layouts

Set `compositionSearch.concepts` to 1, 2 or 3 for a separate, opt-in preflight search.
For example, add these fields inside the existing search object of glass-orchard.campaign.json.

```json
{
  "concepts": 3,
  "attempts": 12,
  "minimumDifference": 0.15,
  "optionalLinks": [
    {"from":"Refuge","to":"OrchardEdge","width":4,"why":"Return to the orchard"},
    {"from":"FieldDepot","to":"Refuge","width":4,"why":"Reach the shelter from the west"}
  ]
}
```

Read `composition.concepts` from world.plan_campaign. Each planId is a saved
plan usable with world.skeleton and world.build. All accepted plans passed
the normal planning checks. Only the primary plan gets default drawings.
Inspect `alternatives[].detours` for bends proposed around blocked cliff cells.
Only optional roads without pinned bends can receive this correction.
A failed attempt leaves the original author constraints in place.

Pass up to 32 earlier campaign plan hashes in `previousPlanIds` in the same
workspace. Each saved plan is verified against its hash. Compare editable
features on a 96 by 96 grid with a single rotation or reflection applied
to the whole drawing. For each orientation take the largest Jaccard
distance between editable court, road, required journey and location masks.
A changed role-labelled graph or terrain class counts as distance one
when the design allows those changes. The smallest distance over the
eight orientations is compared to the threshold. On a fixed layout the
history carries no penalty. See `decorationVariants` for additional plans
with the same layout. A shortfall refers to the current search budget.

This comparison covers the supplied plans. The raster can miss subcell
changes. Neighbourhood hashes can collide for symmetric graphs, and
renamed optional sites of the same role may be ambiguous. A difference
in court footprints alone does not imply a new route. Review the separate
nearest scores and the graph summaries before choosing a variant.

## Local dressing repairs

Automatic accent groups use `afterDressing: true`. They reserve space only
after ordinary placements. Relative links must stay within one placement
phase. An explicit group still fails if it cannot fit. For autoComposition
the critic retries its own failed groups only. A calibrated camera enables
the sector search below. Without it the fallback keeps the last member of
a pair, tests the opposite side and finally withdraws the proposal.
The reply includes the reductions, accepted changes and imported placement
impact. The CLI rejects changes outside the requested regions and retains
the best reviewed version. It never uses an earlier image as evidence for
a changed archive.

## Unit entry spacing

With a local extracted study, reproduce the aggregate data using
`python scripts/world-region-evidence.py STUDY_DIRECTORY`. The directory
contains sources.json and evidence/wol/ID/{mapscript.galaxy,regions,t3terrain.xml}.
The importer verifies component lengths and SHA-256 before measuring. The
committed aggregate contains no raw scripts or region coordinates.

Set `compositionSearch.eventStudy` to a main campaign source, for example
`thanson01`. See alternatives[].spacing. For each movable objective site,
compare the distance to its nearest other objective with the median nearest
distance among the source's distinct circular entry regions. This is a soft
proxy for spacing, not a reconstruction of order or a path length. It adds
at most 0.35 to the candidate cost. Skip the penalty if there are fewer than
five eligible circles, unresolved references, or no movable objective with
a neighbour. Direct, literal unit-entry registrations only. Composite,
rectangular and dynamically assembled regions do not enter the median.
The original site constraints and hard checks remain in force.

## Gameplay view comparisons

The critic compares verified, UI-free frames from the same native run
when the raster size, pitch, yaw and camera distance agree. See
`gameplay.visualPairs` for the closest eight pairs by mean absolute
differences of luminance and neighbouring contrasts. These measurements
can rank equally dark images close together even when the scenes differ.
The critic flags missing site views, identical files at distinct sites
and unresolved game checks as pending evidence for composition audits.

## Working courts and equipment

In a campaign design, add `"frontage"` to the chosen site's
`compositionSearch.sites.<id>.vary` list. Keep the existing options and
define a yard and an approach. The planner uses the arrival direction and
landmark side, tries groups for city, laboratory, loading or base roles and
searches compatible combinations under the scene type and movement budgets.
A group is optional. See `world.build.frontage` for attempts, alternatives
count, placement or reason, and `compositionAudit.frontage` in
Architecture-Detail.json for the saved object IDs. An unresolved group or
a historical build missing these records leaves evidence pending.
Orientation without a measured model front is only a layout convention.

The clear area in an operational court now counts the connected floor
reachable from its gates. Samples across a diagonal, a barrier or an
incompatible height step cannot add to it. Inspect the component and
isolated sample counts alongside the clear area.

For an interaction add a singleton to the site's decor and declare an
operator position inside its yard. Merge the following fields with an
existing yard that has an approach named Gate.

```json
{
  "decor": [{
    "id": "SeedConsole",
    "placement": {"kind":"anchor","offset":{"x":7,"y":0},"heading":-90},
    "formation": "run",
    "members": [{"actor":"CastanarWorkstation"}],
    "tolerance": 3
  }],
  "yard": {
    "workplaces": [{"id":"SeedOperator","group":"SeedConsole","approach":"Gate"}]
  }
}
```

The archive check uses the saved model, variation, pivot and rotation and
requires a measured front and positive stand-off. A path must reach the
operator side within the court. With game and run enabled, world.verify
includes an additional Marine probe from the named approach and back.
Pass the completed report as gameReport to world.critic. Inspect
gameplay.operatorChecks and pendingEvidence. This proves travel only.
An interaction, script effect or victory still requires its own test.

## Repeated gameplay observations

Use `--game --repeat-game` when running scripts/world-autobuild.mjs on a
campaign design. It runs two independent jobs for each build under review.
This increases client time. Existing single-run workflows remain available.

For direct MCP use pass both gameReport and repeatGameReport to
world.critic or inside world.critic_refine.review. Both reports must cover
all sites on the same tested archive, with distinct job IDs and matching
camera targets, projections and dimensions. Operator probes must agree.
The critic retains both findings, lists disagreements in
gameplay.repeat.unstable and offers only repeated defects to automatic
lighting and placement repairs. A repeat adds evidence pending when a
finding changes. Reported lower and upper values sum the per-site minimum
and maximum of the existing exposure/detail deficit over the two runs.
They are observed bounds, not statistical confidence limits. The driver
only replaces its best candidate when the new upper score is strictly
below the incumbent lower score. This does not grant artistic approval.

## Resume a tested build and limit the repair budget

```powershell
node scripts/world-autobuild.mjs ROOT PLAN_ID REVISION --game --repeat-game --resume=JOB1,JOB2 --repairs=1
```

This reopens a full build and passes the two local project-test reports
through the normal revision, movement and frame checks. Each new build
gets fresh jobs. The repair budget accepts 0 (review only), 1 or 2
(default). Inspect Iteration0.json, the session transcript and Review.json
in the new review directory. Drafts are never promoted to art acceptance
by the numeric comparison. The driver checks the selected archive again.

Game views retain nine native frame measurements. For east-facing
16:9 gameplay at distance 28 and pitch near 55 degrees, the decorative
repair prefers a quieter lateral sector, penalising proximity to the
landmark. With two jobs the larger edge contrast and tonal range in each
sector are used. This is a placement hint, not a reconstruction of world
coordinates. Existing authored groups can be retained alongside one
additional late group when the site grants frontage variation. Retries
can move, reorient or reduce only the requested generated group.

In addition to placement differences, inspect impact.materials for the
number of touched cells and texels per region, and impact.surface for
changed terrain components. Every pair of texels is checked over all
eight channels when texture masks differ. The region owner is read from
the previous verified survey. The driver rejects unrequested regions
and protected terrain changes including texture palettes and pathing.

## Native ramp measurements

```powershell
python scripts/world-ramp-evidence.py STUDY_ROOT profiles.json --module src/modules/world/rampStudies.ts
```

STUDY_ROOT contains Sources.json and the raw numbered Objects and terrain
files from Campaign-Base-Study. The script verifies both SHA-256 values,
the source path and the ordered unit and doodad records against the
authoring catalog. It uses only main WoL missions. At each native ramp
it takes the nearest non-decal doodad pivot on each flank between 1.5
and 12 tiles from the mid-to-base axis, extending the observation window
four tiles beyond the ends. Empty flanks contribute no distance.
The median is used as a soft target for frontage, with at least four
observations and a floor of half the approach width plus 1.5 tiles.
An explicit author rule overrides this transfer. The reference does not
give physical model sizes or a verified safe clearance. The solver
checks these separately. The saved frontage includes source hashes,
target, observed distances for each member and first-pivot deviation.
Older plans without a rampStudy retain their previous scoring.

## Texture coverage on generated maps

Each world paint mixture is quantized to 15 across eight layer weights.
On generated composition builds, textureCoverage tests both texels in
every byte of every layer at 8 by 8 texels per cell. It reports failed
texels separately from affected cells, with zero-based cell and within-cell
positions. world.verify can recover this proof on earlier composition
builds from their hash-verified component copy. Missing coverage remains
pending. A failed mixture blocks acceptance even when the centre material
is valid. This rule describes the world generator output only.

## Offline blind comparison

Use a JSON array with one record per independent pair of full builds.
Each directory, relative to the manifest, contains world.SC2Map,
receipt.json, Architecture-Detail.json and Game.json from project.test.
The native PNGs in the two reports must still be readable.

```json
[{"theme":"city","task":"northGate","first":"old","second":"new"}]
```

```powershell
node scripts/world-blind-review.mjs prepare pairs.json NewPanel
node scripts/world-blind-review.mjs score NewPanel/key.json votes.json
node --test scripts/world-blind-review.test.mjs
```

The first directory is the baseline. Verify the gameplay brief and
lighting conditions separately. The preparer checks archive and audit
hashes, successful source-preserving runs, equal seed and dimensions,
site and journey identities, runtime declarations, frame hashes and
matching camera projections. A requested renderer of auto does not prove
which renderer or binary the client actually used. It randomizes pair
order and sides. Give the reviewer only the review subdirectory, keeping
key.json private. Open review/index.html locally. Each comparison starts
with a grey purpose mask and a representative passed path for each
required journey. These are schematic views. Open the gameplay frames,
choose A, B or tie on each axis and save the complete ballot. The scorer
rejects omitted, repeated or unknown IDs. It counts wins, ties and losses
per task, theme and overall by map pair. Multiple screenshots from the
same map never become independent votes. Synthetic ballots are for testing
the tool only. Never count them as art reviews.

## Inspect actual image changes

The repeat driver emits VisibilityN.json after evaluating a repair. Replay
an existing completed run with the following command while its hashed
reports, archives and frames are still in place.

```powershell
node scripts/world-repair-visibility.mjs ROOT REVIEW_DIRECTORY
```

For each RGB channel, compare the intervals between two captures before
and two after. Report a pixel only if the sum of the three interval gaps
is greater than 36 and greater than the sum of within-version variation
maxima per channel. A moving actor may also create this signal. The
nine sectors use screen coordinates, row zero at the top. At the tested
game camera (yaw 0), positive world X is up and positive Y is left.
The editor uses different camera parameters. A targeted sector with zero
stable changes interrupts promotion. This conservative veto is separate
from the score comparison and human judgement.

## Bounded placement retries and frontage framing

For a measured game camera, rank the six side sectors by observed detail,
tone and landmark distance. Try three headings per sector for the complete
pair. If all fail, probe the main object in each sector before falling back
to its companion. One generated pair has at most 30 distinct poses including
the original attempt. Keep the final sector in changes and record rejected
and proposed anchor poses in reductions. A group with no feasible pose is
omitted with a recorded reason. Each trial uses the
same already compiled surface, collateral reservations and court checks.
Only single independent anchors requested by this repair may change.
With linked placements or non-clearance failures the normal error is
preserved. After any reduction, discard the attempt, derive a new plan
hash and build that plan once. A failed trial must never produce an
archive under the original plan ID. The saved plan remains replayable
without a retry callback.

New frontage plans pin the east28 frame preference. The fit score includes
a penalty for the worst projected edge of a group, including model radius,
roof elevation and ground-height difference. It uses a conservative
approximation to the default gameplay camera. The value in framing.cost
is a preference rather than proof of visibility. Existing plans retain
the prior scoring when the field is absent. Recheck native frames after
any change.

## Paired planning checks

After building the server, run `node scripts/world-planning-matrix.mjs NEW_DIRECTORY`.
The command writes both specs and a matrix.json with rejected attempts and
component differences for four sites, five constraints and three seeds.
Each pair holds authored starts, objective and explicit positions fixed.
The compatibility compiler and the first feasible search result share one
campaign brief. Labels alone cannot change terrain or connectivity scores.
A positive difference means at least one measured component changed.
This check does not render scenes, build archives or measure artistic quality.

## Checking local regressions and time limits

The review CLI compares every site with the best revision before promotion.
A stable new detail, tonal or darkness defect, or a brightness shortfall
strictly worse than both baseline samples, stops the search with
`site_regression`. The current best remains selected. Edge inspection hints
are advisory. A defect occurring in just one repeat is inconclusive.

`world.plan_campaign` accepts a positive integer `compositionSearch.budgetMs`
up to 3600000. The optional time limit covers reference indexing, generation,
site search, history comparison, ranking and candidate preflight after the
input design and survey have been read. It excludes drawing, building and
gameplay. The clock is checked cooperatively. A running preflight may finish
and cache its plan before the next check. Expiry raises
`WORLD_SEARCH_budget_exhausted` with the phase and time limit, so an expired
search cannot be mistaken for an infeasibility proof or a successful plan.
When omitted, the existing node bounds still apply. The limit does not
participate in the identity of a successful plan.

## Looking up and pinning WoL sources

Use the existing `world.study_campaign` tool with the following input instead
of a survey to list the main missions. In compact batch clients request
`select` fields catalog, counts, artifact, sha256 and scope.

```json
{"catalog":"wol_main"}
```

The generated Studies.json also lists excluded missions and per-role
measurements. The revision for an explicit pin hashes the role rules,
underlying catalogue revision, local measurements and ramp evidence.
It differs from both sourceRevision and the archive SHA-256. Use the
catalog entry's mission and revision in
`compositionSearch.sites.SITE.reference`. The chosen role must exist.
A pin can transfer relative dimensions across tilesets without importing
foreign assets or changing which properties may vary. A simultaneous
author rule, unavailable role, stale revision or non-main mission fails.
Without a pin, normal same-tileset selection is unchanged.

An optional studies array on the catalogue request accepts records with
mission, archive, revision (archive SHA-256), optional gameReport and
optional scenes. Files are relative to the project. Each archive is
surveyed and both Objects and t3Terrain.xml are checked against the
mission. A scene requires an id, image (PNG) and receipt from editor.capture
including sourceSha256, sourceUnchanged and visualQuality.frameSha256.
Optionally provide review, a JSON file with mission, revision, scene,
frameSha256, reviewer and observation. The report stores attribution and
hashes, never infers authorship from the image. A game report must name
the tested revision and a completed job with a passed game check. Counts
distinguish records, unique missions, archives, frames, attributed
missions and missions with game reports. These checks do not authenticate
the reviewer, prove victory or certify an artistic standard.

## Visibility along the route

For newly evaluated campaigns with a scene plan, sightlines.motion reports
the Editor estimate. sightlines.gameMotion uses a separate yaw-zero game
projection from the west at distance 28 and pitch 54.8438. Both sweep the
route centre and inspect each leg at intervals of at most one tile. Mesh
tests use a conservative projected bound before exact rest-triangle hits.
The game and editor frames are independent evidence. Missing terrain or
unavailable models keep the estimate inconclusive. Use world.critic with
sightlines set to true to rerun both sweeps on a saved build. This reopens
the archive and verifies the dependencies, objects and survey.

After generated accent groups have been evaluated, a remaining low-detail
finding can trigger one local light near an identified building. The focal
point must agree with the observed camera target and landmark offset.
Only dim flank sectors (median below 32, larger reading for two repeats)
are eligible. The rule skips nearby existing lights. A proposed light still
requires native verification. The default CLI iteration budget and stopping
rules remain in effect. The saved best is never replaced on a tie.

Coverage examples include southwest x and y. Internal edge examples use
the owning cell plus east or north. Edited doodad placement keys include
height, variation, all transform axes and flags. Invalidation prioritizes
nearby views, without reusing any screenshots from an earlier revision.

Archive verification independently checks the dimensions and visited
counts of every required coverage rule, including the texture grid.
A matching report digest alone cannot establish complete coverage.
The terrain audit checks planned terraces and ramp descriptors against
the decoded archive and rejects blocked exits. See localCoverage.test.ts
and worldGeneration.test.ts for fault injection cases.

### Ground markings and archived repair boundaries

For a dressed laboratory or freight court with a repeated visual deficit,
autoComposition can request courtMarkings on the affected zone. The generator
takes the last segment of the actual approach and searches paired contiguous
runs on the saved floor material. It preserves the interaction disc, reservations,
slope and water constraints, actor caps and the decoration budget. An unsupported
automatic request is removed and the remaining plan is rehashed. An explicit
author request still fails on unsupported geometry.

A repair compares the authenticated Objects components, including all axes,
height, variation, flags and unit IDs. Doodad renumbering alone is ignored.
For paired game tests, new Decal positions define a projected pixel mask
before image comparison. The mask assumes flat ground and the nominal native
camera. Absence of stable pixel differences vetoes the candidate. A detected
difference alone does not demonstrate artistic merit. A projected-only decal
with a verified MD34 v23 zero vertex count and a PROJ section is reported
separately from meshes, with source path and hash. Unknown models remain unknown.

The receipt for a build with architecture includes revalidationMs, a breakdown
of elapsedMs.revalidate. readArchive includes the dependency check. Each
substage is rounded independently. The sightline pass uses one read-only
catalogue snapshot specific to that archive.
Before closing the decoration catalogue snapshot, the builder resolves
missing placed model variants into a build-local cache. Revalidation reads
transforms from the archived Objects component. It requests uncached
variants normally and reports unsuccessful measurements as unknown.
No geometry, failures or sightline decisions are carried to another build.

### Terrain response to persistent low detail

After equipment placement, a persistent finding may trigger vergeFinish.
The search follows a local route tangent, tests asymmetric ground patches
against all routes, other contours, the interaction disc and site ownership,
and respects explicit court finish contracts. The existing camera ranks
candidates. Real image changes are checked around changed material cells
independently of score differences. An absent target signal vetoes a repair.

For each changed cell the repair scope rebuilds both dominant material
indices from all eight layers of the 64 texels. Only verified changes of
the local dominant layer may differ in RTXT. Header, names, padding, banks
and bytes outside the selected cells remain protected. Larger deltas still
undergo full comparison. Only the optional list of projection coordinates
is omitted beyond 1,024 changed cells.

### Measured surface interfaces

After compiling, run node scripts/world-material-evidence.mjs OUTPUT.ts with
access to the installed game. The destination must be new. For each main
mission the extractor checks the Objects and t3Terrain.xml SHA-256 values,
reads both texture components and records their hashes. It uses the centre
mask texel (4,4) of every tile, consistent with the architecture survey.
A separate count reports disagreement with the native RTXT layer, both
at the centre and after summing all 64 texels. These are different samples.

The generated materialStudies.ts stores only aggregates. Per material,
span gives the lower quartile, median and upper quartile of the shorter
same-material horizontal and vertical run at each cell. Neighbors count
cardinal contacts in both directions. world.study_campaign returns the
mask digest in the catalogue and the matching measurements in Studies.json.
Verge fitting uses the source revision, exact material IDs, supported
adjacencies and median span. It softens earthen contacts on hard paving
and searches the perimeter of service courts. A fixed finish contract
prevents this automatic treatment. Changed plans require fresh evidence.

## Road margins and camera trials

When a site allows `clusters`, the planner searches integer offsets within
half a pocket radius, capped at four tiles. It discounts displacement,
preserves separation from other pockets in the same site, and uses the
distance to the edge of each planned road. Inspect `margins` for the
candidate's source and selected coordinates and clearances. This step belongs
to initial planning. Shared scenery budgets may change later placements at
other sites. Model clearance, masks and in-game navigation remain separate
checks. A reference-mode gate needs a final center and a reachable grid
sample inside the footprint by the movement profile's radius. Loss of a
declared court, approach or required movement profile fails the audit.

After the first group accents, a repeated weak view can trigger a single
vertical model trial. Each eligible role tries up to three palette members
in six side sectors of the standard east-facing view. If no model fits,
surface repairs remain available. Treat a visible change as evidence of
placement only. Review the repeat captures before promoting a revision.

Run `node scripts/world-planning-matrix.mjs NEW_DIRECTORY` after compilation.
Each blockout.png compares compatibility mode on the left with the first
feasible search plan on the right. North is up. Each half covers 48 by 48
tiles centered on its own site. Hatching shows intended dressing pockets.
The white ring marks the action area, black dots mark landmark origins,
light gray shows roads and medium gray shows contour finishes. The JSON
records symmetric differences in square tiles sampled every half tile.
Nearby contours are included, so a moving center can change every layer.
These diagrams omit models, height shading and runtime pathing.

## Keeping an authored landmark in the game view

In world.plan_campaign add `"landmark"` to a site's compositionSearch
vary array to let the planner adjust its existing offset. The actor,
variation and site center stay fixed. A missing permission keeps the
original offset. This step requires model measurements from the declared
packages. The plan-only matrix does not run this asset pass.

Read composition.markerTrials for the source position, measurements,
selected offset and predicted clipping cost before and after each trial.
The estimate assumes an east-facing camera, distance 28 and pitch 55.
It ranks a half-tile grid by projected spill, displacement and flank
position. Search first considers a nine-tile radius. If that fails, it can
reach up to sixteen tiles on the original side of the site. Candidate
supports exclude occupied approaches, action areas, forces, other markers,
cliff cells, water, steep ground and neighboring ownership blocks. If no
better position fits, the authored offset remains in place. The normal
build and verification checks still apply.

A landmark can fit the frame and still hide a moving unit. The planner
projects its measured height and radius towards the route from the two
camera directions, assuming locally level ground. The travelRisk fields
record this estimate. A search triggered by travel risk may keep the same
clipping score if the risk clears. Check changed for the actual decision.
If no legal alternative clears the projected silhouette, the original
offset stays in the plan with the risk still visible. Verify the archive
with sightlines enabled in world.critic and inspect the flagged points
in the game. Terrain, animation and transparent effects can change visibility.

For a slender vertical landmark, the backdrop in the east-facing view
is reserved for subsequent decor selection only. This reservation is
excluded from pathing footprints. It cannot change existing authored
groups. The reported projection is an estimate. Use fresh game frames
to check the actual scale, occlusion and contrast of the selected model.

## Reading the game silhouette estimate

Use `world.verify` or `world.critic` with `sightlines: true` to remeasure
an existing archive. Read sightlines.gameFrames for site-centered estimates.
The 320 × 180 raster uses a half-height of 6.93 tiles, measured at
distance 28, pitch 54.8438 and aspect 16/9. Marker selection keeps the
more conservative 5.8-tile inset. It projects transformed double-sided M3 rest triangles, sharing
a reciprocal depth buffer across doodads. grid counts occupied samples
in nine sectors from top left to bottom right. The subject statistics
distinguish projected samples inside the frame from those still visible
after other doodads are drawn. A visibleFraction of 1 can coexist with
clipping. Contact counts visible border samples with a neighboring owner.
The critic flags clipping, no samples, very small projected size, major
occlusion, close silhouette contact and incomplete projections for review.
The area and contact thresholds are heuristics. Neither the raster nor
its findings certify gameplay or artistic quality. Transparency, terrain,
animated poses, units and fog can change the result. Inspect native frames.

For a small low marker, the generator also keeps a foreground strip clear
during decoration. The strip approximates a four-tile canopy crossing the
viewing ray. Check the blocker list again after the full build.

To reproduce projection calibration, pass trusted local project.test reports
to `python scripts/world-camera-calibration.py RESULT.json` with NumPy and
Pillow installed. Use level ground and pairs of UI-free game views at the
same x, separated by two tiles in positive y. Use yaw 0, pitch 55, distance
28 and a 16/9 display. The tool checks frame hashes and observed camera
parameters, then estimates half-height by scanline correlation. Different
camera settings require their own calibration.

## Framing campaign yards

For the supplied Glass Orchard example, the following PowerShell sequence
creates a separate input for the automatic build. It grants permission to
move the six landmarks, arrange equipment around the four working yards
and preserve the existing movement profiles. Run from the repository root.

```powershell
$design = Get-Content examples/mission-sdk/glass-orchard.campaign.json -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($site in $design.sites) {
  $policy = $design.compositionSearch.sites.($site.id)
  if ($site.landmark -and $policy.vary -notcontains "landmark") { $policy.vary += "landmark" }
  if ($site.yard -and $policy.vary -notcontains "frontage") { $policy.vary += "frontage" }
}
$design | ConvertTo-Json -Depth 64 | Set-Content -Encoding utf8NoBOM orchard-framed.json
node scripts/world-autobuild.mjs . orchard-framed.json 49073
```

Use PowerShell 7 or later for utf8NoBOM. The last command builds using
the workflow MCP profile. To run the game as well, use the game options
above in an environment configured for game verification.

The planner uses distance 28 and yaw zero. Paired game captures established
the projection half-height of 6.93 for the 320 by 180 visibility estimate.
An early placement penalty uses a narrower view to leave room around
landmarks. Automatic built props around a reframed landmark use the rotated
bounding box of the measured variant. Explicit props keep their coordinates.
When a frontage has no fully framed candidate the solver also samples gaps
between the initial trials. Alternate groups must fit the local palette and
clearance checks. Inspect the selected actors, rim, outside and unresolved
reasons in compositionAudit.frontage.

For world.verify or world.critic, request sightlines to recompute the
projection from a verified archive. Each gameFrames border entry counts
pixels of one visible object at the image boundary in the rest-mesh
projection. The critic matches those IDs to the corresponding group and
site. It reports edge contact, groups beyond the camera and unavailable
projection evidence for review. A clear border alone cannot confirm
visibility, artistic quality, animation, lighting or mission completion.

When a loading court has neither LandingLights nor WreckedMule, the planner
can choose a guarded delivery entrance. It needs AlarmLight, SignsWarning
and SpacePlatformBarrier in that court's palette. The new groups are a gate
signal and access control. Freight staging remains a separate requirement.
A base with an AircraftAssembly landmark and LandingLights uses apron
guidance and maintenance. These choices apply only to generated frontage.
The report names the actual functions selected before the joint search.
Missing clearance, assets and budget still prevent placement.

For an adjustable landmark, a second search can reach a diagonal corner of
the camera window when the local pass fails. It keeps the marker on its
original side of the court and caps displacement at 16 map units. The same
support, collision, camera and terrain tests apply to both passes.

## Regional ownership and production pads

The block layout records repair ownership separately from the cell's role.
When surroundings are unspecified, a region can be known while its cell
purpose remains unknown. Rebuild an older draft if its entire regional
mask was empty. Existing signed audit records are never rewritten.

For world.plan on a fortified Terran zone, supportLayout accepts vary or
complete. To reserve extra space next to a generated Barracks, specify
barracksAddon on that zone. A reservation requires a complete joint fit.
An authored Barracks is never moved to satisfy this request.

```json
{
  "supportLayout": "complete",
  "barracksAddon": { "offset": { "x": 2.5, "y": -0.5 }, "radius": 1.42 }
}
```

The example is an authored geometric allowance in map units. The planner
rounds the requested center to whole tiles before checking deck support,
gates, resource lanes and other buildings. The builder reserves that area
during dressing and checks the packed Objects hash, parent grid position,
support IDs, support radii, other unit centers and doodad pivots. The parent is excluded
from the neighbour check. This does not certify a catalog footprint, power
or the in-game construction order. Verify those separately for a mod.

### Single-species buffers

When a natural buffer supplies only one ground-cover species and no
canopy, the placement pass leaves the inside of a turn open. It derives
the opening from both adjoining segments, the road width and the survey's
plant spacing. The shorter arm limits its reach. A route split at a
two-road site retains the opening when both ends share the same point.
The rule filters procedural understory samples before budget allocation.
It leaves authored pockets, mixed woodland and pasture unchanged.

### Local glare and road turns

Use `node scripts/world-autobuild.mjs ROOT PLAN_ID REVISION --existing --editor-views --repair-glare`
with the native Editor worker configured. To reuse verified views, replace
`--editor-views` with `--frames=world-review-NAME`. The caller needs a full build.
The critic checks archive positions for redundant procedural Floodlight
variation 2 instances in generated equipment pockets. It requires two
distinct calibrated views, including the interaction, with a bright patch
and sufficient contrast against its surroundings. The projected patch is
an approximation specific to this model, pitch range and south-facing camera.
A lone lamp, authored group or unverified photo cannot authorize deletion.

The runner submits verified frames to `world.critic_refine` with
`autoLighting: true`, limits the trial to one removal per affected site,
and checks the reported regional changes and terrain. It captures the trial
again and measures the same pixels on exactly matched cameras. GlareTrial.json
records both luminance distributions and rejects global dimming. An improvement
is local evidence only. Keep the parent archive, then verify the trial in the
game with its own revision and reports.

A second material trial can switch a measured contact to `roadVerge: "trim"`.
The same site must have a different trim in its local palette and the same
source revision must record that trim against the ground, road floor and
pavement edge. The original turn and blend exclusions still apply. The
automatic path requires low detail variation and skips this trial for
`preferDressing`. An invisible or regressive shoulder trial can branch back
to the best revision for a prop trial within the original budget.

New measured transition buffers can request `roadVerge: "contact"`.
A turn needs two compatible paved arms sharing a pivot and a documented
contact between the base and scatter textures. The measured median span
sets the worn strip outside the pavement. Pads, shore and basin blends
are excluded. Old plans without this opt-in retain their original surface.

### Reviewing terrain when native object filters are unavailable

For two same-sized archives under the same workspace use
`node scripts/world-autobuild.mjs ROOT PLAN_ID REVISION --existing --editor-views --overview=Bend`.
Bend is a directory containing the reference world.SC2Map. Existing local
views can be supplied with `--frames=NAME`. Both overview shots are always
fresh and each document is opened in its own managed worker. This optional
comparison uses a centered north-up camera, 89 degrees pitch, 60 degrees
vertical FOV and a distance based on the larger map dimension.

In `world.critic`, set `terrainOverviewId` to the identifier of one pinned
pair in `frames`. Each viewport requires its own archive hash, unchanged-source
receipt, PNG hash, camera readback, compatible renderer, matching dimensions
and target. The critic reads both packed height grids and projects every
vertex. It requires a margin of eight pixels, a nominal scale of at least two
pixels per unit and a background-to-terrain transition on at least 90 percent
of the samples on **each** side. This conservative check can reject a map
with extensive dark margins, an occluding foreground or an unsupported
terrain transform. Reframe the view or keep its coverage unconfirmed.

A verified terrain-overview pair supports mission-route and map-edge
observations. It does not certify individual object visibility, count as
a close view, set object filters, or satisfy the separate full-map export
requirement for release. See the extent and missingViews fields in Review.json.

### Comparing sibling repairs

The game review fingerprints the ordered game manifest, including movement
probes, actions and camera requests. A capture immediately after loading and
one taken after eight route checks have different observation conditions.
The critic rejects them as a repeat even if the target coordinates match.
The automated comparison applies the same check between iterations.

If a confirmed light repair is exhausted, world-autobuild can still try
composition when a low-detail finding remains. A timeout or failed build
does not authorize this fallback. The surface trial uses changed texels
grouped by cell to project the affected area into each game frame.
If wear is ineffective or regresses a site, the next trial uses the best
verified parent within the existing iteration budget. A parentRevision in
the history binds measurements to the actual baseline. The explicit MCP
form is `world.critic_refine` with `autoComposition: true`,
`preferDressing: true` and that parent's `review`. This skips initial
wear and searches measured camera flanks with the site's actor palette.
Any resulting draft still needs its own local scope check and game review.

### Repeatable captures

For a repeat review, use two independent completed jobs per revision. The critic
compares the ordered gameplay manifest and observed game build. Field ordering
inside JSON objects has no effect. Reordering routes or cameras, switching to
a shorter run, and mixing a versioned run with one lacking a version invalidate
the comparison. Two legacy runs without a version can be compared but do not
establish a verified client build. The blind panel and repair comparison apply
the same checks to the saved reports. Recompute both sides after changing
the critic, including reviews kept in earlier experiment folders.

The sector contrast range is calculated in the hundredths displayed in the
report. A range of exactly 2.00 does not trigger a finding. If only one of
the two runs triggers a finding, it is unstable. Do not count it as a stable
improvement. A visible change in the targeted sector only establishes that
the change can be seen. It does not by itself establish an artistic preference.

The autonomous runner checks the archived placement counts of light trials
before another game launch. Focal lighting allows one addition per requested
light in its own region. Global fill allows no placement changes. A removal,
an extra addition or changed materials stops that branch with
`lighting_changed_scene` or the stricter out-of-scope stop. This check is
needed even inside a requested region because a new light type can change
the selection of scenery. It checks counts and regions, not the identity
of an added actor. The review still needs camera evidence.

### Repeated silhouettes at a transition or forest edge

Campaign indexing derives small-group statistics from the source object lists.
Each distinct pivot for Spires, RockLarge, ChiseledRock or AgriaTree gets one
vote for its nearest same-type neighbour strictly within six terrain units.
The search uses square bins with a six-unit side and checks the eight adjacent
bins. Ties follow source order. A candidate needs at least 16 distinct pivots,
two thirds with neighbours, and at least three votes for a particular unordered
pair of different variants. The study retains the variants, median separation,
median unsigned rotation difference, counts, mission and source revision.
No absolute source positions enter the candidate.

With two independent game reports, automatic composition can use this evidence
for a low-detail transition or forest without authored decor groups. Both runs
must show a readable side sector (median at least 32) and no stable request for
a lighting correction can remain. The actor must belong to the generated zone's
own palette. The first run uses a small relative gap between the model faces.
If a matching previousDressing trial fails to improve detail and brightness,
the first alternative turns the group across the view and tests separation
by measured pivot distance. Further alternatives can change the silhouette.

For an authored run, optional `minPivotDistance` is the minimum horizontal
distance between consecutive pivots, up to six terrain units. The solver
preserves the separate lower bound on the gap between rotated model faces.
Other formations reject this option. Existing runs omit the option by default.
Verify the actual placed transforms and the new game frames after any retries.
A larger visible area alone cannot qualify a revision as better.

### Paired diffuse lighting trial

When a previously lit approach is still dim after the campaign fill pass,
`world.critic_refine` can try one change to ambient RGB with `autoLighting`.
Supply the two independent game reports for the same revision. Every authored
camera must be represented in both runs. Both medians must stay below 80 and
both 99th percentiles below 160 in every camera. At least one site must still
have a focal-light finding and a median below 32 in both runs after receiving
its own focal light. A missing highlight measurement rules out this step.

The solver uses the brighter measurement of each eligible dim site. It aims
for 38 on the darkest of these sites, rounds the ratio upward to hundredths
and limits it to 1.35. This is a trial estimate. Only another pair of game
runs can establish the actual response. `architecture.ambientRepair` scales
the three CampaignFill ambient channels together. It leaves HDR exposure,
directional lighting, geometry and placements alone. Only single-palette
staged campaigns with a supported CampaignFill binding can request this
adjustment. The runner compares the full camera set and retains the parent
when the candidate fails to show a strict improvement across repeats.

### Gameplay highlights and client version

Pass `--game-build=X.Y.Z.BUILD` with `--game` to require a specific version
in generated game jobs. With `--resume` both supplied reports also need
a single passed version check with that exact observed value.

For each camera the critic records `p99Luma` from the analysis image, up to
192 pixels on its longer side. This nearest-rank percentile uses all pixels,
including uneven sector boundaries. Values of 245 or higher flag a near-white
area for inspection. This is a review signal, not proof of clipping in the
original full-size image. A bright painted surface may be intentional.
When comparing repeats, a newly persistent flag counts as a regression.
A single bright run remains visible in the unstable observations.

When both original runs need focal lighting, the repeated surface comparison
also checks the projected footprint of changed cells. The mask is built from
the archived material changes before inspecting image differences. The
`meanLumaChange` interval uses both RGB frames on each side at full resolution.
A brightest trial at least one luminance level below the darkest original
flags `darkenedGround` and prevents promotion. This is a conservative veto
for dim approaches, not a way to accept a map. The projection assumes a
flat local surface. It includes a margin around each cell.

### Resuming a paired review after an unsuccessful surface trial

On the first automatic composition step of a `--resume` run, the runner
looks for an earlier material trial in the same workspace. It checks up to
32 recent reports of at most 4 MiB each under `world-review-*/Review.json`.
The original revision, plan and ordered pair of job paths must match. Only
a completed ground-only trial whose parent was retained can provide a hint.
A missing history is allowed. No new game is launched to look up that hint.

The native MCP entry point is `world.critic_refine`. In addition to
`autoComposition: true` and the paired parent `review`, the optional
`previousSurface` input takes a plan ID, revision, gameReport and
repeatGameReport. This option is incompatible with `preferDressing`.
The server recalculates the proposed surface plan before comparing IDs.
For a match it verifies the previous archive, re-reads both game reports,
recomputes image measurements, checks that the four jobs are distinct
and compares camera settings, dimensions, sites and gameplay protocol.
Stale evidence fails the normal validation, just as on a new review.
The recorded score in the local history is never used to authorize a skip.

Only a verified material change confined to the requested sites, with no
placement or other terrain changes, is eligible. If the previous trial's
lower deficit is at least the parent's upper deficit, the next branch
starts from the original surface and tries dressing. The response includes
`previousSurfaceDecision` with the skipped plan and revision, the fresh
review path, the trial's lower bound and the parent's upper bound. The
budget and the fresh verification of the new archive still apply. An
overlapping interval with a possible win does not authorize this skip.
No comparison is transferred to a different seed or a merely similar map.

### Reusing paired accent trials

A resumed composition search also looks for completed accent trials from
the same plan, revision and ordered jobs. It passes up to three distinct
review references in `previousDressing` to `world.critic_refine`. These
references use the same structure as `previousSurface`. The current
computed plan ID must match each step before the server considers it.
If a surface trial was skipped, the prop trial is derived from the
original surface. The starting plan and author groups remain unchanged.

On the first pass, the regular palette, groups and quiet-flank ranking
remain in effect. For each matching prior trial the server checks the
archive, paired camera evidence, and additions in the requested regions.
It requires no removals and no material or terrain edits. All affected
sites must still have low detail variation in all four observations.
The lowest observed light deficit after the edit must be at least the
highest before it, at every affected site. The possibility of an
improvement at one target keeps the plan eligible. Changes to a score
at a different site cannot justify skipping an accent.

Once an accent is exhausted, the next trial uses a different actor
from the authorized zone palette and tries another flank. Sectors with
a median of at least 32 come first, preserving the previous costs within
each lighting band. Retry placement still checks the model footprint
and scene clearance. When there is no appropriate new actor, the
bounded search can stop with no new change. The response and runner
history store `previousDressingDecisions` with the recomputed report
and the tested sites. New trials still require independent game jobs.
The history does not transfer scores between different maps.

## Compare saved geography

With two archives under the session root, send this line to scripts/mcp-session.mjs via stdin.

```json
{"tool":"world.compare_plans","args":{"reference":{"archive":"thorner03.SC2Map"},"candidate":{"archive":"Ambient.SC2Map"}},"select":["directory","report","manifest","geography"]}
```

Open Report.html for the aligned overlays. Geography.json contains all eight candidates. Each survey is centered and scaled uniformly by its longest side. Mirror the candidate horizontally when requested, then rotate counterclockwise. Choose the smallest rectangular extent mismatch, then smallest pooled feature mismatch, then lowest transform index. Use this same orientation across every layer. The PNG files sample cell centers on a 512 by 512 output grid. Measurements integrate the exact intersection areas of input cells independently of image resolution.

Each mask distance is symmetric difference divided by union. Raised and lowered cells differ from their own map's median cell height by at least one unit. Cliffs include mesh cells and cells with unequal corner levels. Unknown water disables both water and land comparison. Empty unions have no score. The features value pools areas for relief, cliffs and water, excluding extent and land. Overlapping features contribute separately, so summedMismatchArea can exceed one. These measurements describe saved terrain. They cannot establish artistic quality, route originality or release readiness.

## Editable landforms in concept selection

In compositionSearch, grant a natural site vary ["landform"] and request concepts or previousPlanIds. The search tries one permitted district at a time in seeded order. It retains a station-only control when both permissions exist and the attempt budget allows. A changed district keeps the regular landscape search first. If proposals fail, the fitter visits the even native grid inside owned blocks, with four-unit radii and the existing access, water, zone and route checks. It also reserves authored cliff and graded contours. The saved resources.campaign.features[].fit records the number of probes, fallback use and contour conflicts. These plans use generator version 217. Plans without the fitRelief permission retain the prior landscape sampler.

A landform name only orders proposed candidates. For the structural distance the planner uses a compiled terrain pair with identical seed, roads, fixed formations and grading. The second surface omits the editable sites' generated landscape features. No additional archive is built. A raised or lowered cell requires an average corner delta of at least one unit in the corresponding direction. Changed corner levels or cliff mesh add the cliff layer. The nearest score pools the three masks by area under the same transformation as the roads and courtyards. Empty unions give zero structural credit. Water is fixed in this search. Unmeasured proposals retain an optimistic upper bound until preflight. Measured candidates are re-ranked without repeating their preflight. History is reconstructed from validated plan bytes and saved resources.

Read composition.concepts[].summary.reliefCells for actual cell counts and nearest.relief for aligned per-layer scores. A high ratio over a small patch is a local distinction. Inspect the counts before inferring map-wide differences. world.compare_plans separately measures the full geography of the resulting archive, including fixed layers. Neither distance is an artistic rating.

## Local approach evidence and build recovery

The Port Zion and Valhalla approach studies use unsigned proportions from local route annotations. These are proposals for preflight only. For each eligible chord of at least 20 tiles, project the most laterally displaced interior point onto the chord. Retain the sample when its longitudinal fraction falls between 0.2 and 0.8. Store only the marginal quartiles of projection and unsigned lateral distance in chord units. The two sources remain separate. Three reconstructed dry paths in Cutthroat and two checkpoint chains in Engine of Destruction qualify. Only a matching archive revision can supply these proportions. The reference index exposes the measurements under approaches.

Grant approach variation on a destination without authored bends. On matching automatic references, index zero preserves the base connection. Subsequent proposals take paired sides in deterministic per-link order. Pinned studies, explicit author rules, short links and absent measurements keep the prior generator. Inspect composition.alternatives[].approachTrials for source, document digest, sample count, proposed bend and retention. Count preflight concepts separately from proposals.

scripts/world-autobuild.mjs now records buildAttempts in Review.json. On an explicit spatial veto at build time it can try the next distinct preflight concept returned by the same world.plan_campaign call, preserving the requested scope. The three-concept cap includes the primary. This does not retry unknown or integrity failures, bypass a court, rerun a failed game test, or use decoration-only variants as plans. Session logs bind the successful archive and later verification to the actual winning plan. Run node --test scripts/world-concept-build.test.mjs to check these cases.

## Verified surroundings and hold objectives

Add `"inferSurroundings": true` to an existing `compositionSearch` to propose uses for the remaining ground. An explicit site use takes priority. Legacy inputs retain their original semantics. A staffed yard requires a measured matching setting, a yard, groups, sufficient archived area, open approaches and matching occupants. A transit site with two different neighbours and a cliff contour can become a rocky buffer. The archive must still contain a cliff in the district and open traces to two distinct neighbours. A woodland proposal requires an eligible plantation palette and at least two recorded trees. A failed proposal stays unknown. Inspect `compositionAudit.scenes[].surroundings` and `compositionAudit.purpose` in Architecture-Detail.json. Primary roles include service and buffer, with pockets, stations and other overlapping uses retained in the run list.

The main-campaign index measures the relationship between Brambles and the nearest Rock, RockSmall or RockLarge. Only a sparse association with enough pivots and a short upper quartile can replace uniform understory sampling in an inferred rock pass. At Valhalla the catalogue and local archive both give 13 plants for 158 rocks. Existing plants count towards the target. Optional additions use the local rock pivots, stay at least two units outside the road edge and pass ordinary occupancy checks. No Blizzard positions are used.

For repeated native captures of a mission, a supported hold uses the exact mission radius and the camera targeting the same spot. The critic samples the core, rim and exterior on 48 arcs. It skips dark exterior samples and requires at least 16 observable arcs. The two edges of the rim must both separate from adjacent material on 60 percent of observable arcs across multiple quadrants. This test assumes the calibrated 16:9 view at distance 28, pitch 55 and yaw zero. It is an inspection heuristic for level floors. Automatic corrections require matching failures in two independent jobs.

`world.critic_refine` with `autoComposition` can propose an apron with a contrasting core. Pass the rejected pair as `previousSurface` to let the server verify the original plan, protocol, component scope and both score intervals before trying an outline on the original floor. The full mission check verifies the hash of Objects and compares Galaxy, GUI and localized strings with regenerated internal element IDs normalized. The planner stores changes in a new plan. Versions 218, 219 and 220 keep the first apron, inferred use and measured fringe paths separately replayable.

For combat missions, `world.verify` with `game: true, cameraReview: true` creates a dedicated zone capture suite before any route probes. It is not a movement verdict. Use standalone `world.verify` with `game: true` for routes or add `court` to select an approach suite. The camera mode in the driver requires repeated views and limits automatic changes to hold boundaries so fog over unvisited ground does not drive global relighting.

Run in the project directory with a configured native toolkit. The working directory passed to the driver must contain the design file.

```powershell
node scripts/world-autobuild.mjs work/field field.json 49073 --game --game-build=5.0.17.98745 --repeat-game --camera-review --repairs=2 --playthrough
```

The driver can try up to three distinct plans, two surface trials and the placed squad's actual mission orders. Review.json records parents, rejected builds, archive hashes, automatic choices and unchanged scope. The native playthrough report lists any outstanding conditions. A result dialog still requires inspection. Views without movement probes never certify ground access.

## Local quality summary

A successful architecture selection writes Quality.md next to Review.json. This includes the selected archive, measurements, candidate regressions, site references, visibility warnings and any pending evidence returned by the playthrough review. The report checks the original audit, game jobs, PNG files and playthrough against their recorded digests. It is a local summary, not a release certificate. To regenerate it in a retained workspace, run `node scripts/world-quality.mjs ROOT world-review-XXXXXX` with that review folder's exact name.

## Repairing clipped landmarks before native capture

For a fixed campaign graph that permits generated approaches and movable landmarks, run from the project directory.

```powershell
node scripts/world-autobuild.mjs work/field field.json 49073 --repair-framing
node --test scripts/world-framing.test.mjs scripts/world-concept-build.test.mjs scripts/world-quality.test.mjs
```

Append `--game --game-build=5.0.17.98745 --repeat-game --camera-review --repairs=2 --playthrough` in a configured game environment for paired captures, surface trials and the placed squad. The optional framing step runs before those checks. Each new archive requires its own observations. One framing trial may add one planning and one full build call beyond the initial search. Surface and light trials have their own budget.

The initial campaign design is read once from the project and sent to `world.plan_campaign` as a design. The driver checks the archive, plan, receipt and audit digests from the first feasible `world.build`. When the saved mesh projection clips a landmark, the driver can straighten a generated bend into its site. Both `approach` and `landmark` must be allowed on that destination. The input must have fixed site centres, an explicit road graph, explicit widths on editable roads and no other variation axes. History, excluded structures and optional links disable this trial. Authored bends are preserved. Other generated bends are held at the selected positions.

The same seed goes back through the MCP planner and native archive builder. The result must retain route minima, fully project each targeted landmark, preserve existing projected visibility fractions and meet archived coverage, court and profile checks. A local court entrance can narrow within its passed profile. The driver records the gate, profile and both widths in `Review.json` and `Quality.md`. Use `world.verify` with that court and the winning revision for an independent movement probe. A spatial veto on the trial preserves the parent. Digest and execution errors stop the run. Static projection is an estimate, subject to fog of war, camera behaviour, movement and lighting in the client.

`--repair-framing` applies only to a new full build. Existing archives, resumed game jobs and the layout scope are excluded. The initial caller keeps the original fixed design unless the new flag is supplied.

## Checking court entrances on the final revision

The optional argument `--courts=Intake,Busbar` requires `--game` and full scope. Supply up to eight distinct court IDs from the archive audit. Only infantry and vehicle approaches are supported by this direction ledger. Formation checks remain available through `world.verify`.

```powershell
node scripts/world-autobuild.mjs $root $planId $revision --existing --game --game-build=5.0.17.98745 --courts=Intake,Busbar
node --test scripts/world-court-checks.test.mjs
```

This also works on a new design with `--repair-framing` and the paired camera workflow. The new game checks run after selection and any requested playthrough. `CourtChecks.json` keeps each direction, owner, job, outcome, recorded issue and report hash. `CourtChecks.md` lists the primary and control tests separately. The player movement result can be inconclusive. An inconclusive player result caused by combat allows one independent movement control on the same archive when exactly one other mobile owner occupies that court. It cannot certify player travel. No units are removed from the mission. Missing evidence, stale jobs, inconsistent manifests and unsuccessful required game tests are errors. An inconclusive result remains visible to the caller. Read the returned status before relying on movement.

## Blind review for camera-only jobs

The same `world-blind-review.mjs prepare` command accepts two complete camera-only jobs. Each side needs the verified full archive, receipt, audit and native job saved as Game.json. In the absence of movement points the job must have zero actions, probes, formations and events. Every requested zone camera must coincide with the corresponding saved scene centre. Observed poses, matching conditions, frame hashes and image dimensions are checked as in the paired movement workflow. A partial set of movement points cannot fall back to camera-only evidence. Keep the key outside the review directory. An unscored bundle records no votes.

## Keeping a landmark clear of the standard interface

Give one site `"vary": ["landmark", "landmarkSide"]` to allow a marker to change sides of the route. Add `"approach"` to allow generated bends as well. A fixed marker cannot grant side changes. Existing designs without this permission retain their previous placement policy and criteria for accepting a straighter approach.

The planner compares offsets at quarter-cell intervals under the same clearance, grade and reservation checks. The score counts both off-screen area and potential overlap with the default 16:9 interface. If the original is already clear and fits the framing constraints it stays in place. The saved mesh check counts visible projected samples in padded rectangles for the minimap, selection, commands, objectives and resources. A subject outside the frame or hidden behind another model cannot earn a framing fix by having zero panel overlaps. The optional approach trial requires full projection and zero overlap at the protected destination. Missing measurements there prevent adoption.

With `--playthrough`, the critic also uses the recorded camera and the hashed PNG of each mission phase. A projected mask holds up to 512 half-open row spans on the 320 × 180 depth grid. For the standard view the critic samples sRGB luma inside the silhouette and absolute luma differences across its boundary. It skips likely panel pixels and the result dialog. A median difference below 8 on a 0–255 scale requests visual inspection. This is a heuristic. Moving units, terrain, fog and lighting may occupy the same image region. Excluded pixels are an estimate.

An unavailable mask, different camera or aspect ratio, fewer than 24 clear samples or fewer than 16 boundary pairs leave the observation unknown. On an older archive, provide `sightlines: true` to `world.critic` with the original plan, revision and playthrough to recompute the mask from the verified components. The command-line report checks the sequence, view identity, camera and hashes again before writing the observations to `Quality.md`.
