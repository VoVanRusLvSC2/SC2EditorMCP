# EditorLive performance evidence, milestone 1.21

Baseline `8314165e`, Windows x64, Editor 98745, Node 24.14.1. No change to package version or public API. The wall-clock numbers below are local observations, not performance promises. No source map, private path, account, editor handle or recovered code is needed in this repository.

## Execution boundaries

- MCP profiles select commands before loading providers. Use a single caller-facing intent only where the result means the same thing. Identify the target (workspace draft, open document, game session) before resolving capabilities. The existing public names remain the routing contract.
- An open document can contain unsaved edits. A file read cannot substitute for a live result. Never redirect a failed write to disk or another editor. Runtime is a separate target with its own lifetime.
- The serialized session transport remains shared. Check the process, window, pending input, archive revision and live state. Sequences pin their input, execute in order and verify each dangerous edit. An uncertain submission stops the sequence. Use `live.sequence.recover` and independent readback. A provider code, when present, supplements the original reason without persisting the raw error.
- Cache only the locale hint for one exact path and fresh archive SHA-256 per document service. On a miss confirm the revision again. Save still inspects the full inventory. For oversized placement responses remember only that paging worked for this process instance, window, path and archive digest. Read all pages afresh and validate the native scene each time.
- Offline packed inspection uses at most four cloned responses and 8 MiB of serialized payload. Only native reads of files up to 16 MiB qualify. Check archive content, helper identity and filesystem metadata. A legacy prefix remains partial. Writes and recovery do not consult this cache.
- GUI variable resolution indexes owners and parameter initializers per parsed document. Keep XML order, duplicate owner references, first-match semantics and explicit library overrides. Never reuse row numbers as permanent entity IDs.

RecoveredCpp review at `a6562e67`, model build 97563. DataEditor field_cache motivates matching identity and revision and caching successful results only. Shared table_refresh and tab_activation reinforce checking ordering and exact window identity. document_finish and tab_batch illustrate why dispatch, completion and history are distinct. These are design references. They do not prove offsets, atomic undo or native compatibility with build 98745.

## Real MCP calls on a disposable campaign map

One running editor, Units layer, 367 objects, 12 locales. Two clients per build in B-A-A-B order, one discarded first call per command per client and 12 measured repeats each. Nearest-rank p50 and p95 in milliseconds. Archive digest and the first page plus scene fingerprint matched. The first page contains ten objects. The plan describes ten moves and never submits them.

| Command | Baseline p50 / p95 | Candidate p50 / p95 | Median ratio |
| --- | ---: | ---: | ---: |
| live.windows (control) | 7.8 / 11.0 | 6.1 / 10.9 | 1.28x |
| live.document.status | 272.7 / 401.8 | 45.5 / 99.7 | 5.99x |
| live.session.status with target | 299.1 / 435.6 | 54.4 / 97.5 | 5.50x |
| live.placement.inspect | 1061.3 / 1367.8 | 560.8 / 760.0 | 1.89x |
| live.sequence.plan | 1972.9 / 2618.4 | 798.6 / 964.5 | 2.47x |
| map.archive.inspect (offline) | 723.5 / 832.1 | 27.3 / 51.1 | 26.50x |

Offline comparison used A-B-B-A on an identical copy and checked equal response digests. Background load varied, including concurrent tests during offline measurements. Treat the window control difference as noise. Measurements predate the optional provider error detail and the GUI index changes.

### Writes and refusals

The two-move Y round trip used the same single building on the same already dirty disposable copy. Each step used native property readback. No save during measurement. Both clients verified the starting fingerprint again after the two pairs. The initial setup move was reversed separately and verified.

| Build | Apply times in ms for two pairs | Total bridge calls for both sequences | Calls inside move steps |
| --- | --- | ---: | ---: |
| Baseline | 17954.47, 17187.53 | 188 | 176 |
| Candidate | 14287.85, 17587.00 | 172 | 160 |

The mean pair time fell from 17571 to 15937 ms (9.3%). Two pairs are insufficient for a reliable p95 or a general write-speed claim. Two earlier X probes stopped with unknown outcome on baseline. Independent readback found the original coordinates. A separate direct X move in the opposite direction and its return both verified. An adjacent add-on is a possible constraint, not a confirmed diagnosis. Save correctly refused a multi-locale archive. No native save, reopen, game run or cross-module undo is certified by this test.

### GUI indexing microbenchmark

The private 2,192,077-byte Triggers XML yielded 104 variables. In one Node process, A-B-B-A-A-B-B-A, all eight complete arrays compared deeply equal. First invocation took 24695 ms vs 562 ms. Warm medians were 22037 vs 72 ms (three calls per build). This isolates variable resolution. The end-to-end search also loads dependencies and creates a registry. Its total latency cannot be inferred from this ratio.

On this campaign archive the first GUI registry lookup through `trigger.search_functions` exceeded the 240 s client timeout before indexing. After indexing the same query returned in 15.36 s with an unprimed trigger provider. With `trigger.types` first, that call took 14.68 s and search took 174 ms. The two orders show why a warmed lookup must be distinguished from preparing dependencies. On a new Agria archive first search took 4.09 s. These are individual observations, not medians.

## Command evidence

The final strict offline suite passed 3,218 tests with zero skips, including five additions over the baseline. ESLint, formatting, architecture (157 module edges and zero combined cycles) and retained-evidence integrity passed. Integrity does not certify publication readiness.

All 685 descriptions and schemas compared equal to baseline. The SDK discovered 24 profiles, including 253 tools in editor-live and 200 live-prefixed names across all tools. The real-map sample covers 115 unique names, counting refusals. The other 570 are outside this sample. Offline tests and historical scenarios are separate evidence.

| Scenario | Scope | Observed outcome |
| --- | ---: | --- |
| Legacy campaign archive | 89 | 74 responses, 8 negative diagnostics, 7 errors |
| New Agria archive | 89 | 87 responses, 2 errors |
| New foundation and edit round trip | 19 | Verified across sessions using a generated unit and a named point |
| Editor 98745 | 13 | Includes reads, movement, sequence recovery, blocked save, inactive layer and guarded limits |

The scenarios overlap. The imported archives did not provide the strict foundation proof required by document.inspect. Strict foundation inspection and empty geometry checks require different fixtures. Both succeeded on appropriate inputs in the creation scenario. Legacy grid formats and MapInfo remain explicit limits. The historical matrix still has incomplete evidence for `editor.data.audit`, `ui.runtime_probe` and a failed `game.attach`. None is promoted to a new success here.

## Follow-up against ffd498ac

The unified batch router keeps the 685 names. Only modkit.batch gains an optional
target per step. See [routing rules](EDITOR_LIVE.md#unified-routing-through-modkitbatch).
Run `node --import ./scripts/test-storage.mjs scripts/check-execution-routes.mjs`
to compare discovery and preflight all 684 other tools. This runs the actual batch
preflight, including provider preparation and empty-input schema validation.
165 accepted the empty object and 519 rejected it. This is a dispatch test only.

In the same disposable Editor 98745 session, compare three consecutive guarded
Y round trips before and after the placement change. The map contains 367 units.
The first baseline move starts on a clean copy. Later edits have a dirty marker.
The native hash covers every row identity, including those outside the first page.
Within a guarded move, an unchanged hash, layer, count and first-page identities
allow reuse of the remaining list rows. Selection and preview come from the new
response. Unit coordinates remain independent native property reads.

| Measurement | ffd498ac | With page reuse |
| --- | ---: | ---: |
| Apply pair 1 (ms) | 14351.84 | 11739.22 |
| Apply pair 2 (ms) | 12741.22 | 10879.95 |
| Apply pair 3 (ms) | 11844.08 | 10631.20 |
| Total bridge calls for three applies | 258 | 221 |
| Calls within move phases | 240 | 203 |

Median latency decreased 14.6%. Three pairs are a small sample. Do not extrapolate
this result to Data or Trigger writes. Property dialog readiness and readback
remain expensive. A separate SDK batch verified automatic inspection, live plan,
a dependent apply and independent readback after two moves. All 14 moves
returned verified receipts, the object fingerprint returned to its original
value and the file digest stayed unchanged. The test editor closed without saving.
The game route checked adapter status only.

## Owned placement property reads on Editor 98745

Operation 30 can request only the owned properties dialog with the `properties` field.
The default inspection still lists windows and controls. The compact path requires the
existing owner token, a valid dialog and an initial fingerprint. It retains the manual
input, coordinates, owner, name and match checks. It does not cache coordinates across
writes. An older bridge may still return the full response.

Each run used a disposable campaign map copy with 367 units and 12 locales.
In the Units layer inspect the chosen Barracks, then prepare two moves in one
`live.sequence.plan` with save disabled. Keep X fixed, increase Y by one and
restore Y. Measure `live.sequence.apply` from the client. Check the completed count,
unsaved outcome and archive hash after each pair. Read the object independently
after three pairs and compare its fingerprint with the original.

| Build and load | Apply times for each pair (ms) | Median move phase (ms) | Bridge calls across six move phases |
| --- | --- | ---: | ---: |
| 8a67198a | 11344, 12150, 11937 | 5469 | 204 |
| Compact selector during offline tests | 12228, 11341, 13706 | 5722 | 204 |
| Same selector after tests | 11281, 10124, 10176 | 4715 | 203 |

The final quiet run used the same open test document after the loaded run.
The sample is small and warm-up and background load can affect timing.
The 2–3 second write target remains open. Profile dialog creation and readback
separately before changing the transport. These measurements cover placement only.
They exclude planning, disk saves, Data and GUI trigger writes.

## Reproduction

Build both revisions separately. Use the same licensed map copy, same editor session, active Units layer with at least ten rows and an idle document. Do not point the scripts at personal maps. The Live benchmark performs read and planning calls only. The offline check copies the input to a fresh temporary directory and runs the import there. The optional repeat argument selects archive benchmarking only.

```powershell
node scripts/benchmark-live-session.mjs $copy $windowId $editorPid 12 $entry
node --import ./scripts/test-storage.mjs scripts/check-map-reads.mjs $copy $entry 12
node --import ./scripts/test-storage.mjs scripts/check-map-reads.mjs $copy $entry
node --import ./scripts/test-storage.mjs scripts/check-map-reads.mjs --create
node scripts/benchmark-trigger-variables.mjs $triggers $baselineDist $candidateDist
npm run test:profiles
npm run test:offline
npm run architecture:check
```

The creation test requires local SC2 dependencies and archive support. It creates a private Agria foundation, verifies it, stages a point and a custom unit definition, saves, reconnects, places, moves, rotates and scales the unit, validates, exports, imports into a new directory and checks persisted transforms and point name. Removal is checked in the draft and saved. Temporary files are cleaned up. A failure during an SDK call is marked interrupted. The read sweep reports diagnostics without treating every unsupported map feature as a process failure.

A listed tool proves discovery and schema compatibility. A returned response only proves invocation. Negative validation, unsupported profiles, timeouts and deliberately blocked writes must be reported separately. Private maps and raw telemetry stay in local test storage.
