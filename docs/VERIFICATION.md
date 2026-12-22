# SC2EditorMCP: verified scope

The [22 December 2026 command ledger](verification/command-evidence-2026-12-22.csv)
lists 685 command names. The [Editor 98745 measurements](verification/control-native-evidence-2026-12-22.json)
include the surviving object records after deletion, the reopened archive digest
and native compilation of a recovered full-map candidate.

On 22 December the built server returned the same 685 unique names through
stdio `tools/list` in the `all` profile. Each ledger row includes the scope and
observation from the historical QA archive and its relative artifact path.
All 685 recorded digests matched the files on disk (246 paths, 243 distinct
SHA-256 values). A single scenario can exercise multiple commands. The
historical classifications were 658 offline scenarios, 15 Editor or game
checks, 9 Toolkit checks, 2 partial checks and 1 failed run. Use the current
evidence column and dated native observations for subsequent retests.

A fresh GitHub clone at `5feee098` passed `npm ci` and `npm run build:release`
on Windows. The separate portable package from the development checkout
includes the verified EditorLive adapters and bundled Node. Its smoke run
exercised GUI trigger authoring, Data, lighting, archive export and reopen,
and HTTP health on disposable inputs. The local self-extracting beta package
has SHA-256 `75f97e6384cf7e571d11983c0a1b7fc043350f474d00d4c1f9bd620fba3da62d`.
Game Toolkit and private ModKit are separate installations.

The first recovered candidate used a generated map entry point. Before MCP
1.22.0, Recovery 3.2.6 (`d01d9c48`) also had a reproducible failure for an authored entry point.
On a disposable copy call `recovery.build` with a saved map template and a
separate Galaxy file containing the following script.

```galaxy
int gv_proof = 3;
void InitMap () {
    gv_proof = 7;
}
```

The original conversion created a second GUI-owned `InitMap` and failed at
`GENERATE_FRESH_TRIGGERS`. MCP 1.22.0 retains the original Galaxy bytes in the
candidate archive and recovers the standalone entry body as a GUI action.
Its custom-script initializer calls that action. The build returns `review`
so callers can check the generated script with the target Editor. Explicit
benchmark requests still use the original input directly.

On the reported input, the public 1.22.0 command produced a candidate that
Editor 98745 compiled and exported. The native output has one `InitMap`. It
calls `InitGlobals` (sets `gv_proof` to 3), then `InitCustomScript`, which
calls `SC2MCPStart` and the editable `gf_StartupBody` (sets it to 7).
The original Galaxy bytes round-tripped unchanged. Both the exported script
and candidate archive have recorded hashes in the [native evidence](verification/control-native-evidence-2026-12-22.json).
This check covers GUI recovery and native compilation. Gameplay was not observed.

The Windows 1.22.0 self-extracting package was tested on the development
machine in a new directory. Its SHA-256 is
`f2b09ae1e1f82c2f9b04f3315a8c50d5e3fd384fd673839909d20f50598d2cb8`.
The EXE extracted successfully. `SC2MCP.ps1 install` and `doctor` both
verified manifest `9da6243a260d3af9d93490a0e53c7c491840f608fb2aeeeb1c5a11c5b40fe0ca`.
The installed server reported version 1.22.0, listed all 685 command names
and answered `project.status` in a disposable workspace. Doctor reported the
optional toolkits absent in the base install. The portable smoke suite passed
11 checks. The independent GitHub checkout at `bdee0879` passed `npm ci`,
`npm run build:release` and both authored-entry regression tests.

For `game.action`, [two historical game sessions](verification/action-events-2026-10-22.json)
record the map digest, casts and matching damage events on Toolkit dev.11.
The December run reached `GAME_OWNED_SESSION_REQUIRED` before sending an
action. The historical successes and the current launch limitation apply to
different runs.

For the current public feature inventory, commands and links to scoped evidence,
start with [module index](AUTHORING_MODULES.md#module-index).
The records below retain their original artifact, runtime
and observation scopes. Tool availability, static validity, original compilation,
rendering and gameplay are separate kinds of confirmation; this documentation
review does not renew historical native runs on newer code or runtimes.

## Source review before a push

Set SC2_MCP_REVIEW_BASE to the full Git SHA of the target branch and run
npm run publication:audit. Review changedLocalFiles before sending the
commits. A changed private input fails this check. Existing inventory
findings and rights holds still block the release independently. Run the
distribution audit separately on the actual package and trusted digest.

## Full offline regression suite

Use a full Git checkout and the supported Windows build environment with Node.js
24.14.1. Run `npm ci`, `npm run test:fixtures`, `npm run archive:build` and
`npm run casc:build` before running the public suite. Set `SC2_MCP_PUBLIC_OFFLINE=1`
only for a clean public checkout. Hosted CI never requests private ModKit source or a token.
When no SC2_CASC_ROOT is supplied, the two public document and mission creation tests
load a synthetic CASC catalog in the SDK child process. They still exercise real planning,
archive writes, reopening and mission resume. They do not prove native game data access.
Strict mode always requires installed data. An explicitly configured game source must work.
For full local testing follow [local setup](MODKIT_INTEGRATION.md) with the pinned sources. The terrain setup installs the terrain
adapter from the pinned Blizzard extension. It does not certify Core,
image codecs, or the full ModKit runtime.

Run `npm run test:offline` to build and execute the same suites as `npm test`.
Then run `npm run test:profiles` to compare the SDK command schemas in every
profile with the generated index. Discovery does not exercise each handler.
The runner disables game launch and reports skipped cases separately. Unexpected
skips, TODOs and empty runs fail the job. The hosted runner permits only the
following named optional cases when their corresponding inputs are absent.

| Input | Cases |
| --- | --- |
| `SC2_MODKIT_HOME` | Only annotated private terrain and joined ramp cases in public mode without a runtime |
| `SC2_DATA_HELPER_PROBE` | Saved mixed catalogs and staged collection transactions |
| `SC2_GALAXY_TOOLKIT_CONFIG` | Pinned Galaxy Toolkit entry points and resources |
| `SC2_MISSION_ACCEPTANCE_SOURCE` | Restart on a private copy of Smash and Grab |

For local acceptance, supply the inputs above and set `SC2_MCP_REQUIRE_ALL=1`.
Use a private working copy and keep game content out of source control. Any
skipped test now fails the run. Record the test totals and current commit
separately from `node scripts/check-verification-evidence.mjs --integrity-only`.
That command checks retained evidence. Release readiness, clean-machine setup
and native Editor/game acceptance require independent verification.

## Preview and timeline diagnostics

Use the returned `htmlFile`, `reportFile` and optional `pngFile` paths. Each
completed bundle has its own digest directory under `.sc2mcp-cutscene-preview`.
Earlier previews remain available. Concurrent requests for identical content
reuse verified files. If a file changed on disk, preserve that directory for
inspection and use a clean workspace to regenerate the preview.

Timeline inspection reports missing link GUIDs for affected timing groups.
An unresolved start or end remains unknown. Recover the referenced source
before relying on absolute clip times.

## Reproduce the authoring checks

| What to verify | Command or input | Requirements |
| --- | --- | --- |
| Compact commands, Data batches, recovery-folder matching, result dialogs and guide links | `npm ci`, then `npm run test:authoring` | Source checkout and Node.js dependencies |
| TypeScript and module boundaries | `npm run build:release` and `npm run architecture:check` | Source checkout and Node.js dependencies |
| Developer regressions across all modules | `npm run test:fixtures`, `npm run archive:build`, `npm run casc:build`, then `npm test` | A Git clone with the historical fixture revision. The setup command restores missing map components, UI and cutscene examples, and Editor reference catalogs to their original local paths. |
| Recovered mission and playable abilities | [Factory Raid and hero manifests](AUTHORING_MODULES.md) | Installed game, configured Recovery/MPQ and native Toolkits, and the map revision named in the test report |

## Retained results

- The December 10, 2026 Live optimization compared 13 operations on an open
  convoy map in SC2 Editor 5.0.17.98745. Native checks covered creation of a
  worker order, repeat setup, Ctrl+Z and Ctrl+Y. The local run passed 499
  tests across Live, campaign and rail planning. GitHub Actions passed the
  build, lint, formatting, architecture and offline tests for that revision.
  [Benchmark and method](EDITOR_LIVE.md#live-response-times) ·
  [CI run](https://github.com/VoVanRusLvSC2/SC2EditorMCP/actions/runs/48541835332)

- The [current-document record](verification/live-current-document-2026-11-07.json)
  qualifies native same-file Save after an MCP Unit scalar change/restoration in the
  same open window/process, with zero copies and no reopen. It retains 37 scoped
  regressions and the refusal of checkpoint import without explicit workflow.
  Direct placement, Terrain/trigger edits, visual appearance and gameplay are not
  qualified by this record.

- The separate [visible Editor checkpoint module](verification/live-editor-checkpoints-2026-11-07.json)
  has 39 passing scoped regressions and an actual public-MCP handoff to the same
  visible Editor process. Placed units were inspected in its 3D viewport. A manual
  camera edit blocked dirty publication; the original native save was detected
  and explicitly pulled into a fresh authoring revision. Original archives stayed
  unchanged. This is saved-checkpoint collaboration, not direct in-memory editing,
  private DLL attachment or a renewal of all compiler/gameplay acceptance.

- Native handle local declarations now reject reserved type names and check
  known handle uses before staging. Frozen public MCP reproduces the old
  acceptance and new refusal, with real corrected probe sources unchanged.
  Separate original-game probes distinguish exact/nearby placement and occupied
  point passability/connectivity; a general pad adapter remains open. Regression
  passes1589 with one skip. Package scopes and carrier shifts stay explicit. See
  [native query and handle evidence](verification/native-placement-probe-and-handles-2026-10-24.json).

- Movement samples now retain same-response game/session clocks and RPC timing,
  without extra polls. Late endpoint reads cannot pass the unchanged wall
  deadline. Frozen Game-only qualification on an exact prior native-saved copy
  records16 passed routes and2 passed two-member groups
  across2 runs; outcomes remain explicit in the record. Prior slow
  repeat arrivals stay inconclusive; FPS/load/configured speed remain unverified.
  Regression passes1587 with one skip. See
  [movement-clock evidence](verification/native-movement-clocks-2026-10-24.json).

- Existing acceptance-suite routes can now bind explicit-width reservations to
  owned landscape intents. Frozen public MCP rejects measured conflicts and
  stale source saves; accepted adoption changes metadata only, with warm/fresh
  no-ops. Two original Editor cycles preserve92 objects and terrain. First Game
  suite passes8 arrivals; its repeat on identical saved bytes leaves8 arrivals
  inconclusive with slower wall-clock progress. Cause remains open; no retry or
  larger timeout. Regression passes1578 with one skip. See
  [route-source evidence](verification/native-landscape-route-source-2026-10-24.json).

- Short sibling archive staging now fixes the reproduced Windows temporary-path
  refusal, and compact map previews retain their PNG/HTML paths. Real frozen MCP
  import/preview passes on unchanged map bytes. A separate earlier package adds
  measured industrial control zones and passes16 audited native-saved traversals;
  the new package adds four Game-only framing runs with complete overviews.
  Regression passes1571 with one skip. Art and final integration remain open. See
  [runtime and style review](verification/native-runtime-ergonomics-style-review-2026-10-24.json).

- Guarded bulk Unit/Doodad variation edits now preserve IDs and authored XML.
  Warm/fresh MCP saves are byte-identical; two exact native-saved/recompiled
  SDK14 Game suites preserve18 house assignments and pass16 independently
  audited traversals. Nine of12 frames were inspected and distinct house
  silhouettes are visible. Sparse yards, regular composition and the east
  close-up crop remain open. Regression passes1569 with one skip. See
  [placement variation evidence](verification/native-placement-variations-2026-10-24.json).

## Readiness

The [owned target-height checkpoint](verification/native-target-height-clearing-2026-10-24.json)
qualifies optional `baseHeight` through native height-range/protection guards and
MCP-owned generation. A forest clearing changes 843 continuous-height vertices,
preserves 3945 outside vertices and keeps all original IDs and 46 infrastructure
objects. Two original save/reopen cycles, separate exact saved-artifact recompiles
and Game launches pass 32 independently audited Marine/Marauder traversals and
504 samples, with maximum deviation below 0.01 inside the declared 2-unit corridor.
Source, normal cleanup and warm/fresh no-ops pass. Full regression: 1564 passed,
one skipped; 48 focused checks pass. Eight of sixteen final frames were inspected;
finished art, broader cliff/path/collision/buildability and other style profiles
remain open. The earlier camera-clamp failure and oversized-label preflight are
retained. All 56 earlier record digests are preserved, without refreshing their
historical source scopes after this recipe/schema change.

The [SDK14 native GUI adoption checkpoint](verification/native-gui-adoption-013-2026-10-24.json)
adds actual `trigger.import_revised` dry-run, staging, save and byte-identical
repeat evidence on the unchanged frozen package. Three stale/foreign requests
reject without source mutation. Original native save/reopen preserves all GUI,
strings, terrain and Objects; only `DocumentHeader` and archive metadata change.
Two exact saved-artifact recompiles/Game launches pass 28 independently audited
scenarios and 112 exact assertions. The 441 GUI elements and original scenario
manifest are unchanged. All 55 earlier record digests are preserved. The native
compiler does not certify universal semantic equivalence; the old imported
library-to-map-global failure, broader GUI corpus and inconclusive optional Game
diagnostics remain explicit. Complete-page searches are bounded observations,
not atomic search snapshots. Numeric assertions do not establish rendered art.

The [native Data document checkpoint](verification/native-data-document-reuse-2026-10-24.json)
qualifies repeated same-source inspections through fresh native calls without
redundant opening. A complete digest-bound selection, unchanged input snapshot
and native revision guard the loaded document; failure or another operation
invalidates it. The exact earlier three-read case and the five-case resource
sequence pass in the current frozen package. A different source reads 73 HP and
retains inherited fields. Return to the original source still fails exact XML
identity, with no stale-field fallback or automatic retry. Full regression:
1562 passed, one skipped; 63 focused checks pass. All 53 earlier record digests remain.
This bridge change leaves their whole-file freshness claims stale where relevant;
previous regional Game runs are not relabelled as current-package execution.

The [current regional lifecycle checkpoint](verification/native-regional-lifecycle-013-2026-10-24.json)
renews the previously stale restricted regional profile under SDK14 using the
unchanged frozen package. Six original save/reopen cycles and exact saved-artifact
recompiles/Game launches pass 48 independently audited ground traversals with
zero sampled deviation. IDs, east terrain/material weights and GUI/Galaxy are
preserved; the west tree follows 10/8/10 ground height. Current fresh/warm plans
are no-ops. All 18 frames were inspected: twelve detail frames pass, while the six
original overviews retain framing findings. The subsequent
[framing checkpoint](verification/native-regional-framing-2026-10-24.json)
adds six Game-only launches on byte-identical copies of those exact saved
archives. All six views show the whole map with margins and were inspected;
native camera pitch quantization and partial optional diagnostics remain explicit.
This closes diagnostic overview clipping. Broader topology, three-style composition
and finished-art acceptance remain separate. All 52 earlier record digests are kept.

The [terminal-error qualification](verification/native-editor-013-terminal-errors-2026-10-24.json)
preserves identified FAILED jobs and their original exceptions even when the
native MCP reply sets `isError:true`. The current frozen package verifies a
following healthy read without manual restart, public terminal observation and
four individual main-Model/unsupported-resource cases. Full regression passes
1553 tests with one skip; 54 focused checks pass. The following Unit read remains
failed: native selection/field text is populated while exact-ID XML is empty.
A controlled repeat on the same logical source reproduces this on a later
explicit opening. Neither a repaired native XML path nor complete Data coverage
is claimed. All 50 earlier public record digests remain unchanged.

The [Editor 0.13 handoff checkpoint](verification/native-editor-013-handoff-2026-10-24.json)
verifies complete protocol-14 installation, repeat package verification and 26
advertised methods/eight new schemas. The subsequent
[guarded-job checkpoint](verification/native-editor-013-guarded-jobs-2026-10-24.json)
implements all 26 methods, with actual development calls for the eight additions.
The final frozen package verifies inherited Marine fields, file-only jobs and
status during a legacy read: 503ms while work remains active, versus 47456ms after
completion before the transport fix. Native PNG delivery and package privacy
also pass. This is scoped integration evidence, not universal native acceptance.
Fresh exports and ordinary map switches pass, but export after GUI compilation
fails on both 0.12 and 0.13 with native error 91. Explicit Terrain reopening passes
once and fails on repetition. No reliable fix or current full native acceptance
is claimed. The industrial source separately has two protocol-13 saved-artifact
game runs and twelve independently audited traversals; settlement Game renewal
stopped before launch. Previous records retain their exact versions and sources.

The [forest material-pattern checkpoint](verification/forest-material-patterns-2026-10-24.json)
adds optional coherent ground patches, automatic owned-road protection and
separated cluster centers. The ordinary 292-object forest preserves its geometry
and 46 fixed objects, with warm and fresh MCP no-ops. A separate actual MAIN GUI
diagnostic variant passes two Editor 0.12 save/reopen/recompile and exact saved-map
game runs: 24 independently audited ground traversals and ten inspected frames.
Full regression passes 1526 tests with one skip. Earlier placement, launch-flag,
camera-clamp and temporary Windows rename failures remain recorded. Finished art,
other styles, broader topology and optional diagnostic coverage remain open.

The [native ramp enum checkpoint](verification/native-ramp-enum-2026-10-24.json)
corrects two pinned ModKit writer guards from 1..8 to the observed 0..7 enum.
The installer emits and fingerprints the correction even in finalization-only
mode; repeating installation retains identical runtime bytes. Fresh MCP-authored
v115 donor and target maps transfer all four cardinal directions, including
south=0. Two Editor 0.12 save/reopen/recompile and exact saved-artifact game runs
pass 32 independently audited Marine/Marauder traversals at zero sampled deviation.
Eight distinct cap views were inspected; eight repeats match decoded pixels.
The source and donor stay unchanged. Game diagnostics remain inconclusive, and
wider widths, diagonal transfers and current owned-location acceptance remain open.
The two complete regression file sets pass 1520 tests with one platform skip.

The [Editor 0.12 capture checkpoint](verification/native-editor-012-filters-2026-10-24.json)
pins the complete protocol-13 package and confirms all 18 method schemas through
MCP. Five native whole-map captures verify independent Unit/Doodad filters and
restoration in one retained Editor; a sixth original Terrain view shows placed
models in 3D. Native artifacts are 1024x1536; bounded MCP previews are 853x1280.
All six images were inspected. First capture took 76.6 seconds; unchanged-map
captures took 12.1–22.2 seconds in this fixture. Water, broader assets and complete
current-SDK GUI/game acceptance remain separate. The first numeric DLL flag
mismatch is retained and corrected; no failed result was promoted to a pass.

The [current-SDK forest GUI check](verification/native-012-forest-gui-game-2026-10-24.json)
then passes two original save/reopen/compile cycles, exact saved-artifact
recompilation and game launches on Editor 0.12. All 24 Marine/Marauder trajectories
were independently audited inside the declared corridors; all eight game views
were inspected. Both runs reuse retained bridges and preserve the original source.
This is the explicit MAIN GUI diagnostic variant of the current 314-object forest.
It does not certify formation movement, other GUI/Data variants or finished art.

The separate [concurrent-group checkpoint](verification/concurrent-ground-groups-2026-10-24.json)
uses that byte-identical saved archive in two Game-only launches. Sixteen
three-member passages cover Marines and Marauders at the gate and north road in
both directions. All 48 trajectories were independently audited; all 16 group
frames were inspected. Passing requires concurrent progress between observations
and arrival of every member, with confirmed fixture cleanup. Captures reach the
public MCP report and CLI with matching digests. These timestamped, non-atomic
center observations do not establish rigid formations, authoritative collision
or buildability. Wider topology, animation, sound and art coverage remain open.
The current full regression passes 1517 tests with one skip and no failures.

The [supply-decoration checkpoint](verification/decor-supply-condition-2026-10-24.json)
adds measured asymmetric supply groups, reserved service aprons and condition-aware
automatic selection. The forest now has 314 objects, functional camp/relay groups
and an unchanged fresh-process plan. Its current native images still show regular
material bands and repeated forest outlines; finished art is not accepted.

The [CASC order checkpoint](verification/casc-order-2026-10-23.json) fixes
first-mount/reconnect registration drift without changing DocumentInfo precedence
or content/stale guards. A frozen installed MCP preserves 36 native payload
files and produces zero rebuilt zones/changed bytes after save and after a fresh
MCP process. Full regression: 1457 passed, one skipped; 60 focused checks passed.
The 359-file candidate passed privacy review of 9981 entries against 1113 private
sources. Native navigation, finished composition and wider profiles remain open.

The [GUI save/reopen checkpoint](verification/native-gui-reopen-2026-10-23.json)
confirms one original-Editor registration graph through save/close/reopen,
40-component equality, exact saved-artifact recompile and six native game
scenarios. A separate reference graph fails original compilation after a
successful save/reopen: library structure variables generate empty types, while
a literal zero-bound array becomes a scalar. Its native GUI profile remains
unaccepted despite earlier successful local-emitter gameplay. This distinction
is a reproduced representation defect, not a passed universal GUI roundtrip.

The [asset-index checkpoint](verification/asset-index-2026-10-23.json) removes
repeated rescanning of accumulated shared-asset references. Full regression:
1454 passed, one skipped; 41 focused checks passed. Four complete selected asset
pages (308 rows, 5804 references) and the landscape plan's ownership/component
receipts match the hash-checked baseline. Observed cold requests improved from
43.4 to 17.1 seconds for assets and 52.0 to 21.9 seconds for landscape planning.
This is a scoped sequential comparison, not a universal speed or token-billing
claim. The source-level optimizer is separate from original Editor and game
acceptance; the complete roadmap remains open.

The [landscape migration checkpoint](verification/landscape-migration-2026-10-23.json)
retains three generator-3 migrations, unchanged warm/fresh-session plans and
two native launches of the exact migrated settlement archive. Sixteen ramp
traversals and six captures passed; three frames were visually inspected.
All 266 parsed object identities/attributes are unchanged, with raw XML changes
retained. This uses the frozen runtime before the asset-index optimization.
Closed ramp joins and visible houses do not certify finished composition:
mirrored rows and rectangular material patches remain unresolved art findings.

The [native GUI reference checkpoint](verification/native-gui-references-2026-10-23.json)
adds two game launches with14 scenarios each for scalar/record-array references,
nested inclusive bounds, a zero-bound one-cell array, default expressions,
qualified root/library functions and deferred timer mutation. Both runs share a
retained frontend. The exact GUI and generated Galaxy are unchanged across the
test-only Data corrections for life regeneration and maximum life. Six failed
native runs and a pre-launch label rejection remain recorded. Full regression:
1451pass/1skip;45 focused checks. Privacy comparison checked9977 entries against
1113 private sources, with no violations. Technical frames show visible marker
units but sparse terrain, clipped objects and no selected command card; they do
not establish mission art, ability animation or finished UI quality. Original
Editor save/reopen and the wider roadmap are still unaccepted.

The [inline-library runtime checkpoint](verification/inline-library-runtime-2026-10-23.json)
removes the blanket map-root restriction for supported self-contained libraries.
Three previously original-Editor-compiled GUI graphs now generate locally through
MCP and pass two game launches each. Only MapScript changed;37 other payload
components per map, including GUI, strings, Data and Objects, stayed byte-identical.
Six successful launches passed typed-core and registration markers plus four
real UI clicks. Two earlier runs retain a failed SDK `units.length` assertion;
the corrected manifest and raw lists both establish one matching marker.
Full regression:1446pass/1skip;37 focused checks. A358-file frozen candidate
passed private-source comparison against1113 files. This does not renew original
Editor save/reopen, prove all library/reference semantics or certify mission art.

The [registration-discovery checkpoint](verification/registration-discovery-2026-10-23.json)
adds static eligibility metadata to paged search and descriptions. Four actual
MCP requests distinguish supported runtime binding from valid Event XML, including
same-name definitions with different IDs. The112 native Event definitions have
108 statically matched signatures and four explicit refusals; this is not108
native runtime tests. Full regression:1440pass/1skip;32 focused checks. At that
checkpoint both local emitters rejected the exact library-bearing fixture; the
later inline-library checkpoint above supersedes that particular limitation.
Original Editor and exact saved-artifact checks remain separate requirements.

The [reusable-action checkpoint](verification/reusable-action-checks-2026-10-23.json)
confirms five frozen-runtime launches through manifest `game.actions`: six real
Dialog clicks with independent callback readback, six40-damage native casts with
completion and energy readback, and128 explicit fixtures followed by a three-page
baseline. The first four launches share one retained frontend; the stress launch
uses a separate one. Full regression:1438pass/1skip. The real pre-fix native UI
clock failure is retained; accepting its exact handler clock does not fabricate
epoch/map metadata or provide a unique cast ID. Diagnostics remain partial.
Reviewed frames show a readable diagnostic button, not a finished mission UI.
The GUI save/reopen job and the complete quality roadmap remain open.

The [runtime-registration checkpoint](verification/native-runtime-registration-2026-10-23.json)
adds typed explicit-target `Registration` calls without ScriptCode/Custom Script.
Original Editor generation/compile retained the target parameter and local timer;
two game launches passed phase, receiver and exactly-one-callback controls.
Full regression:1426pass/1skip;36 focused checks. The native save/reopen job is
was still running beyond its observation deadline at that checkpoint. A later
process/handle audit found no owned handler and no final result; the attempt is
interrupted and no saved/reopened artifact or roundtrip equivalence is accepted.
Static support for108 matched native signatures
is broader than the single live timer profile; four uncertain bindings reject.
The complete quality roadmap remains open.

The [native Learn/XP checkpoint](verification/native-learn-xp-2026-10-23.json)
checks three native point profiles, level/max-rank gates and per-rank effects
through two clean launches. Thirty Learn orders,14 causal damage/energy casts
and14 XP kills passed; original Editor Data load and generated Galaxy compilation
passed. The map-wide Core recipient search caused nearby heroes to divide kill
XP despite zero behavior-level sharing. Explicit `data.xp.search radius=0` gave
the killer50 and both controls0 in a separate read-only diagnostic. Hero recipes
preserve this map-wide policy by default. Full regression:1422pass/1skip. Reviewed
frames show native Learn/execute icons and level3, with diagnostic fixture clutter
and an edge-framed unit; this is not finished mission UI/art. Real UI activation,
larger talent systems and the complete roadmap remain open.

The [action-event checkpoint](verification/action-events-2026-10-22.json) moves
pre-action history drainage and time/caster-bound observation into `game.action`.
Two clean launches of the unchanged charge fixture passed six ordinary casts,
native completion,120 total damage per launch and energy100→97. Full regression:
1410pass/1 skipped shell fixture;71 focused checks. The wrapper holds its bridge
queue and never retries an ambiguous action. Native multi-page histories, real
UI activation through this wrapper and unique overlapping-cast attribution remain
outside this live corpus. The private SDK and authored map were not modified;
diagnostic coverage remains partial and the complete roadmap is still open.

The [native charge/range checkpoint](verification/native-charges-range-2026-10-22.json)
adds a guarded native Charge recipe, initial-stock handling and explicit level0
range overrides. The exact target-ability archive passed Editor load/compile and
two fresh launches:38 causal casts,24 blocked orders, four pool scopes and five
additional stock/recovery profiles. Each cast waited native completion. Full
regression:1399pass/1 skipped shell fixture. This is a scoped mechanics corpus;
diagnostics remain partial and the complete quality roadmap is still open.

The [card and availability checkpoint](verification/data-card-quality-2026-10-22.json)
adds inherited command-card guards and zero-speed availability warnings to the
MCP. A new ordinary archive passed two clean launches: movement out/back, native
XP thresholds and life/damage deltas. Original Editor load/compile passed; the
reviewed recording shows nine command icons, no hotkey modal and an in-frame
level burst. Full tests:1328 pass/1 skip. Static card resolution is restricted to
the declared supported array/parent profile; user hotkey variants, main-unit
ability animation and finished mission presentation remain open.

The historical [native veterancy checkpoint](verification/native-veterancy-2026-10-22.json)
verifies solo kill XP and cumulative stat progression through the high-level
Data/CSV recipe. Native levels1→2→2→3 at total XP0→50→100→150 passed twice;
life and damage deltas applied without trigger progression. Original Editor
load/compile and a compact current-writer no-op passed. Full tests:1318 pass/1 skip.
An extra recording shows native HUD progression and visible level feedback, but
also a hotkey-conflict warning and camera-clipped large effect. Presentation is
not accepted as finished; inherited card guards and camera framing remain next.

The [targeted Data checkpoint](verification/targeted-data-quality-2026-10-22.json)
adds an explicit native-template ability recipe and local-template resolution.
The Snipe-based archive passed original Editor load/compile and two clean game
launches; the instant regression passed two further launches. Controls observe
no spend/damage on a mechanical target, outside range with an immobile caster,
or with insufficient energy. Valid casts verified 30 damage and 25 energy twice,
early reuse protection and cooldown recovery. Order acceptance confirms submission,
not execution or an explicit illegal-target reason. Separate native impact frames
were reviewed and owned-process PCM was nonzero. Full regression:1316 pass/1 skip;
the local TargetAbility portable passed schema/fingerprint/privacy checks. Other
targeting templates, charges, progression and finished presentation remain open.

The [regional native topology checkpoint](verification/landscape-native-ownership-2026-10-22.json)
adds owned cliff/ramp rows, independent zone rebuild/removal, guarded ancestor
object resnap and catalog cache reuse across native terrain edits. Three exact
ordinary archives passed six clean launches and 48 Marine/Marauder traversals.
The east region's native rows and binary channels remained identical while the
west region was lowered and restored. The full compiled suite passed 1312 tests
with one skipped shell case. Detail frames and a supplemental overview were
reviewed; the original clipped overview is retained as unsuitable framing.
The local NativeOwnership portable passed 20 compiled fingerprint checks and a
private-source comparison against 2331 external files with zero violations.
This restricted native profile does not certify arbitrary topology, native
navigation rebuilding, buildability, finished art or the full roadmap.

The [owned location checkpoint](verification/landscape-groups-2026-10-22.json)
adds measured infrastructure, surface-preserving decor passes, height-editing
budgets and read-only Unit/effect Actor measurements. Three freshly created maps
passed six clean game launches, 48 corridor-bound traversals and 18 view captures
through one retained bridge. All nine first-run views were inspected; repeated
captures establish transport/readback only. The full regression run passed 1281
tests with one existing skipped shell case. A 20-building batch returned 7,991
JSON bytes instead of 35,231 while keeping identical operations. These are
scoped technical results, not a numeric art score or full roadmap readiness.

**Supported authoring workflows have recorded evidence; the full roadmap remains
open.** The current pin is SC2EditorToolkit **0.12.0-rc.1**, native protocol **13**,
on Windows x64 / Editor **5.0.17.98310**; its current capture proof is linked above.
Historical 0.10/protocol11 Vulkan runs passed core native
load/Data, GUI compilation/export, save/reopen, original images and corrected
camera A/B/A. The exact native-saved GUI/Data archive then passed game launch,
bidirectional Marine movement, image delivery and cleanup. Partial runtime
diagnostics and visible Tarmac warnings remain explicit. An initial startup
sendError 187 and a mostly black camera fixture are retained as earlier failures.
All 18 upstream methods were called through MCP on recorded fixtures, including
native GUI XML conversion, cutscene timing/frame capture and a decoded silent
H.264 export. Audio export was not tested by that silent fixture.

Fresh outer MCP checks passed updated ModKit Data/navigation/model preview and
the declared-effect presentation audit. The full topology/startup/library and
ability/cutscene coverage matrices remain open. Refer to the
[historical broad update record](verification/toolkit-update-2026-10-21.json).

The private GameToolkit is now pinned to `v0.1.0-dev.11`; all 18 operations passed
an extended MCP fixture run, including native UI handler activation and silent
MP4 recording. Repeated lifecycle checks, current release integrity and source
exclusion are in the [game update evidence](verification/game-toolkit-dev11-2026-10-21.json).

The later library-import extension passed original conversion, guarded adoption
and export through MCP, but its new fixture failed two game handshakes. An original
save handler on that fixture remains active beyond its advisory deadline; it was
not force-killed. Two subsequent game launches of the known GUI/Data foundation
passed in the same retained game bridge. These results do not certify library
startup or a general save/reopen path.

Four cardinal ramps were generated through MCP. A first game fixture used a point
outside MapInfo's playable bounds. After moving the generated pad inside bounds,
the engine still displaced the test unit at creation; traversal was not accepted.
The explicit no-pathing paint layer was already clear. The remaining cause is not
established; geometry/cache/collision checks remain open. Native geometry plans
now expose `NATIVE_NAVIGATION_NOT_REBUILT` rather than implying that file writes
rebuilt engine navigation. Earlier successful movement evidence remains valid for
its own maps.

The first cliff correction now derives non-ramp CLIF words from the four coarse
corners instead of one fine vertex. It matches 396 original native cells across
12 non-saddle orientations; unsupported saddle, multi-level and void joins are
rejected. A separate generated fixture launched through MCP, showed a closed
convex cap and tiny plateau in reviewed game frames, and passed Marine placement
on both levels plus a high-pad move. A follow-up canonical HMAP/SMAP pass changed
163 fine vertices while leaving every coarse vertex and base height unchanged.
Its generated map passed live Marine placement at a concave corner, and reviewed
UI-free frames show that L-shaped join and the tiny plateau closed. Fine patterns
for all 12 orientations were selected from original native observations. This is a bounded improvement,
not a claim that all black gaps are fixed.

A later cardinal-ramp check isolated another generator bug: native direction
codes had been treated as compass angles. Correct enum/frame pairs now agree
with the original City corpus. Reviewed close-ups show closed side caps in all
four supported directions. On the corrected exact archive, two clean launches
passed 32 Marine/Marauder ascent/descent checks in one retained bridge, with
sampled trajectory corridors preventing a bypass from counting as success.
Maximum observed deviation was 1.33 world units at a 2-unit limit. This accepts
that width-four, adjacent-level Agria fixture, not all ramp widths/tilesets or
an authoritative navigation/collision rebuild.

`terrain.cliff.repair` normalizes registered fine-vertex joins without replacing
coarse corners/base heights. `terrain.ramp.repair` repairs only the diagnosed
legacy direction profile after full measured-channel checks. Its compact MCP
save produced a byte-identical archive to fresh corrected generation; a repeat
left all source terrain bytes unchanged. See the
[terrain checkpoint evidence](verification/terrain-junctions-2026-10-21.json).

The later [location checkpoint](verification/landscape-2026-10-22.json) records
incremental zone ownership, exact Actor palettes, dependency-aware rebuilds and
content-verified Browse caching. A same-map warm repeat fell from 51.87 s to
2.46 s; a parent/overlay update from 55.28 s to 4.94 s. Cold interpretation still
takes about a minute on that fixture. This is measured server time, not token
billing. Named native viewpoints verify camera readback and deliver digest-checked
PNGs through `project.test.report`; art quality still requires pixel review.
These newer source fingerprints supersede earlier fingerprints for the modules
they name without extending the scope of historical native results.

Ground suites now check route centers against playable bounds read from exact
MapInfo bytes, using a bounded native component read and archive-digest cache.
A known route passed with the new reader. A Seed-map point inside the full terrain
but outside its playable left boundary failed before game launch, with source
and private artifact unchanged. These bounds do not certify collision/clearance.

The public product name is **SC2EditorToolkit**. Existing repository links,
`sc2editor-mcp`, tool names, environment variables and historical license/source
credits retain their compatibility identities. A repository relocation is separate.

## Original DLL and protocol acceptance

The historical [machine-readable record](verification/native-editor-0.9.2.json) publishes a
bounded, path-free extract of real local results: package/executable identities,
protocols, timestamps, source/artifact hashes, camera readback and source scope.
Private maps, generated user Galaxy, DLLs and screenshots are not committed.

| Operation | Confirmation | Limit |
| --- | --- | --- |
| MCP initialize/discovery/calls | Real stdio chain: this server → Toolkit → DLL → original Editor | Seven public `editor.*` tools; 18 upstream tools listed, not 18 independently tested features |
| Native connection | Original requests completed under protocol 11 | Previous Win32 126 failure did not reproduce in these runs |
| Map/Data load | Original loader and Data module confirmed; new logs clear | Not exhaustive Data reference/asset validation |
| GUI generation/Compile All | Native generation and compilation passed with zero errors | Recorded fixture/dependencies, not universal GUI conversion |
| Galaxy export | Exact native bytes; artifact SHA-256 checked | Export only follows fresh successful compile |
| Save As/Close/disk reopen | Native commands confirmed; all 60 MPQ components compared | Saved-to-reopened equality; serialization changes reported separately |
| Whole-map PNG | Pixels inspected: terrain, units and decor visible | One fixture, not all water/categories/models |
| Saved camera A/B/A | Target/angle/distance/FOV readback and useful images inspected | Saved placements, not Galaxy-trigger cinematic playback |
| MCP image delivery | Verifier decodes `editor.job(includeImage=true)` and checks PNG/hash | Distinct from a file merely existing |
| Negative cases | Unknown camera and inconsistent yaw refused; old/mixed versions rejected by regressions | Failed captures/compiles cannot substitute old images/Galaxy |
| Source/lifecycle | Archive hashes unchanged; graceful stop; observed desktop/focus counters zero | Only owned hidden workers |

Complete raw logs/images remain in ignored `work/` and `.sc2mcp-output/`. Hashes
identify observations, not independent certification. Another user can repeat
the checks on their own archive using the commands below.

## Module acceptance matrix

`Regression` means automated format/source/transport checks. `Native` means an
actual original Editor operation. Unchecked engine behavior remains unchecked.

| Section | Confirmed supported scope | Partial or not checked |
| --- | --- | --- |
| MCP/authoring protocol | Profiles/discovery, schemas/defaults, batch references, organization/catalog plan/save and repeated organization through real stdio | Natural-language artistic/design quality is not guaranteed |
| Transactions | Staging, coherent writes, stale-read guards and rollback regressions | External edits must still invalidate conflicting plans |
| Data | Catalog XML, bounded reference/parent queries and Actor/effect recipes; fixture Data opened natively | Full engine inheritance/default/token/override semantics; all ability VFX/gameplay |
| Galaxy/GUI | Script/signature checks, bounded GUI import/runtime/folder regressions; fixture compiled natively | Universal GUI roundtrip, all libraries/function shapes |
| Terrain | Supported codecs, height/texture/cliff/ramp/composition regressions and native fixture image | Arbitrary versions, all cliff corners, regenerated navigation/collision and complex water/shorelines |
| Placement/decor | Placement/visibility metadata, measured compositions/ownership and catalog integrity; duplicate-request regression | Universal footprints/collision and consistently professional artistic quality |
| Map/MPQ/Document | Import/export, metadata, supported foundations and native fixture roundtrip | Every format, universal resize and dependency combination |
| CASC/ModKit | Read/snapshot/provenance, adapter and format regressions; fast ModKit preview retained | Every build/asset, unavailable/encrypted payloads, CDN writes and engine rendering parity |
| Settings | Supported lobby/player/variant plans and new-player regressions | Every lobby/team/AI combination in the game |
| UI/Text | Layout/localization/formatting/transaction regressions | Every dynamic in-game binding, resolution and locale |
| AI | Bounded metadata/authoring regressions | Universal live AI behavior |
| Assets | Existing metadata/measurement/palette evidence | Engine collision shapes and complete asset resolution |
| Custom cutscene renderer | Offline authoring/preview and historical material/sampler tests | Full lighting/material/shadow/postprocess, animation blending and FaceFX parity |
| Toolkit cutscene/audio/video | Original cutscene load/seek/frame and silent MP4 passed; all 18 upstream methods have actual fixture calls; nine public Editor tools | Audio export, all FaceFX/links/assets and argument combinations remain open |
| Gameplay | Optional GameToolkit adapter and manifest suite: seed launch/handshake; actual Marine and Marauder arrival in both directions on one declared route; selection, diagnostics, capture and cleanup; dev.11 native menu inspection/activation and silent recording; see [scope](NATIVE_GAME.md) | General startup matrix, all cliff/ramp routes, UI variants and ability presentation remain open; diagnostics remain partial; no general campaign/balance/performance certificate |

Exact core regression files, totals, platform skip and TAP hashes are recorded in
the JSON. This run is broader than the native bridge suite, but is not the entire
repository test suite or full engine coverage. It also records initial failures
and their resolution instead of silently removing them. Local private examples
and fixtures are required for some tests and are excluded from publication.

## Reproduce

```powershell
npm ci
npm run build
npm run build:release
npm run lint
npm run catalog:verify
npm run docs:check-language
npm run evidence:status
npm run evidence:check
npm run native:setup
npm run native:verify
```

`evidence:status` reads the [digest-bound record index](verification/index.json)
and reports each record's declared source scope as matched or changed, without
rewriting historical fingerprints. `--details` lists changed source files;
`--require-ready` exits 2 while a required roadmap item is partial, stale,
unsupported, failed or not checked. A source match retains the original fixture
scope and does not extend its native observations. Broken record digests, unsafe
paths or invalid coverage fail the query. The current index has unresolved
requirements and deliberately reports `roadmapReady:false`.

`evidence:check` retains the earlier broad acceptance gate. It currently fails
because the 2026-10-21 aggregate's source fingerprints changed during later
implementation. Its failure is retained; the new status inventory does not waive
it or certify those old observations against changed code.
`evidence:check` checks evidence integrity and scoped current acceptance;
it does not launch an Editor or certify every feature. Source changes require
renewed evidence scope. `--integrity-only` checks retained record integrity
without requiring the current scoped acceptance gate to pass.
`native:setup` installs the complete pinned, checksum/version/protocol-checked
package and preserves notices. It does not start an Editor or auto-upgrade to a
future version. Restart an existing MCP connection after rebuilding/upgrading.
`native:verify` initializes/discovers/stops the frontend without starting an Editor.

Original native acceptance requires explicit `--live`:

```powershell
npm run native:verify -- --live --workspace "K:/Maps/MyProject" --archive "Test.SC2Map"
# Exact saved IDs enable camera A/B/A:
npm run native:verify -- --live --workspace "K:/Maps/MyProject" --archive "Test.SC2Map" --camera-id 2001 --camera-id 2002 --camera-id 2001
```

Supply your own saved archive and installed dependencies. The bridge works on
private snapshots and checks the source hash. The script prints an ignored private
report path under `work/native-verification/`; failed native calls or image/hash
checks exit unsuccessfully. It never force-kills a native handler. Initial original
loading can take minutes. Review local paths/user diagnostics before sharing logs.

Focused automated checks:

```powershell
node --test dist/tests/nativeEditor.test.js dist/tests/mcpBatch.test.js dist/tests/authoringProtocolTransport.test.js dist/tests/focusedProfileTransport.test.js
```

[Quality improvement roadmap](MCP_QUALITY_ROADMAP.md) ·
[Native lifecycle/details](NATIVE_EDITOR.md) · [Project status](PROJECT_STATUS.md) ·
[Authoring rules](AUTHORING_PROTOCOL.md) · [Historical snapshot](CAPABILITIES_REPORT.md)
