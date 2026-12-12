# Architecture

Updated 2026-12-13. This is a modular monolith with MCP and localhost GUI adapters,
shared authoring state and optional retained external Toolkits. Older alpha audits
are historical; current code and scoped verification describe current behavior.

## Composition and lifecycle

[project.ts](../src/app/project.ts) wires typed lazy providers through
[ModuleContainer](../src/app/moduleContainer.ts). MCP and GUI share one Workspace.
Module selection is resolved once; tool visibility remains separate from service
demand. Capability reads can instantiate providers without launching the Editor
or game. Small bundled registries still load at project creation.

Data/Browse defer CASC mounts and native catalog initialization to their dependency
refresh hook, preserving tracked reads and build/dependency invalidation.
`Workspace.prepareReadScope` shares guarded dependency preparation only within a
logical read scope. Its prepared values are released on scope completion; isolated
read memos and later operations prepare independently. Data dependency discovery
reuses documents after byte/directory checks and clones activation/order metadata.
Independent snapshot comparisons use four bounded reads with ordered failures;
publication and recovery remain serialized.
[ResourceScope](../src/core/resourceScope.ts) closes initialized resources in reverse
dependency order and collects errors without skipping later cleanup.
Project.close() is idempotent and shared by MCP and GUI. Test workflows drain
before retained bridges close. Native handlers keep graceful EOF and ownership.

The stdio entry point resolves the profile before importing project modules.
For `minimal`, [minimal.ts](../src/app/minimal.ts) recovers a Workspace and
registers only the shared history and project handlers. Capability discovery
can load the full project using the same Workspace. The focused-data profile
adds [Data registration](../src/app/focusedData.ts) and shares its catalog,
ModKit, CASC and Browse providers with the expanded project. Capability and
model inventory calls can trigger expansion. Only the original scope closes
the shared providers. Preview services remain lazy.

General profiles register the world schemas without importing WorldWorkspace.
The first command that needs a world plan starts a shared asynchronous import.
The module container drops rejected promises so a later call can retry.
The architecture check follows transitive static imports of both lightweight
paths and protects the deferred world provider. General profiles import
World input schemas separately from the generators. Cutscene preview loads
its engine on first use and retains one cache per project. Terrain inspection
loads the binary registry only when decoding is requested.

The GUI dispatcher keeps error mapping at the request boundary. Map and
Terrain have separate handlers. Other routes dispatch by HTTP method.
EditorLive registration groups handlers by domain in the original order.

## Tool dispatch

| Component | Responsibility |
| --- | --- |
| toolRegistry.ts | Definitions, schemas, discovery, enabled state and SDK binding |
| toolPolicy.ts | Profile visibility; not an authorization boundary |
| toolExecutor.ts | Common invocation and parent/child execution spans |
| commandTools.ts | Compact authoring, discovery, usage and batch tools |
| authoringGuide.ts | Task-specific help and examples |
| authoringArguments.ts | Tokenize quoted commands, preserve literal identifiers and parse typed arguments |
| authoringScript.ts / authoringLifecycle.ts | Resolve authoring commands, expand plan, stage or save steps, then group compatible operations |
| dataRecipeCommands.ts | Compact Data command to recipe mapping shared by parsing, lifecycle and grouping |
| mcpBatch.ts | Schema preflight, ordering, result references and stopping |
| batchTypes.ts / batchReferences.ts | Shared step contracts and guarded references to earlier results |
| batchMedia.ts | Explicit image forwarding and shared response budgets |
| toolResults.ts | Bounded summaries and diagnostic continuations |
| telemetry.ts | Payload metrics and durations, without registration policy |

The bound SDK adapter preserves method receivers without replacing the SDK
instance's registration method. Direct calls and internal steps share an executor.
Existing text envelopes, schemas and defaults remain compatible. Batches also
accept structured result bodies.

Internal metrics are excluded from model-facing payload totals to avoid counting
nested results twice. Payload token counts do not represent actual model billing.
Nested durations are inclusive and cannot be summed as end-to-end wall time.

## Domain boundaries

DataWorkspace remains the public facade. DataCatalogRepository owns discovery,
active layers and parse caches. effectiveData.ts resolves inheritance, tokens and
array uncertainty. DataReferenceGraph owns catalog/script/GUI/object consumers.
recipePlanner.ts dispatches recipes against the evolving candidate document;
the workspace retains grouped validation and commit. Catalog registration XML
is an independent helper used by terrain.

Trigger authoring retains its typed graph, type system, native profile, GUI import,
organization and Galaxy emitter. Shared XML/type fragments no longer depend on
declaration orchestration, removing the former value-import cycle. Further compiler
phase extraction remains possible behind the facade. Compilation and semantic
equivalence remain separate.

Terrain and Placement retain native codecs, seeded algorithms and ownership.
locationPlanner.ts coordinates combined terrain/object plans through narrow ports.
Placement receives a delegated terrain context instead of a direct workspace
back-reference. The owned-landscape planner receives its read, draft,
surface and plan services from TerrainWorkspace. Placement has separate
scatter and location planners. Common area geometry, landscape input schemas
and document metadata live in core. Placement owns the zone configuration
and Terrain owns the stored landscape state.

Asset transforms live in a pure module shared by triangle and attachment
measurement, without the former measurement import cycle.

[PlanStore](../src/core/planStore.ts) limits retained Data and Placement plans
to 64 each and Trigger plans to 32, including batches. Each store also has a
32 MiB budget measured by V8 serialization at insertion. This estimates payload
size and does not cap total heap usage. Plans expire in insertion order. An
oversized candidate is refused before eviction. Source and disk validation
remain in the domain that applies the plan. A new Placement plan has a fresh
identifier even when the same request is repeated after a source change.

Additional plan budgets apply per workspace.

| Payload | Count | MiB |
| --- | ---: | ---: |
| Document | 4 | 512 |
| Terrain | 8 | 512 |
| ModKit terrain | 16 | 512 |
| Map metadata, settings and points | 16 each | 128 each |
| Galaxy script | 8 | 128 |

The component estimators measure metadata plus filenames and binary data.
An identical Buffer object used on both sides of one plan counts once.
Script plans count the UTF-8 bytes of both source sets. Estimates apply at
insertion. Later verification fields, process overhead and live editor jobs
are outside these budgets.

Data batch execution, AI validation and GUI trigger planning use separate
modules. Their workspace entry points supply just the collaborators used by
each action. Trigger graph views still share a per-parse cache.

Data preflight, candidate reference edits, animation resolution and Trigger
input resolution have independent modules. Rename and delete rebuild the
candidate graph after earlier operations within the same transaction.
### World generation

The public entry points retain positional arguments and defaults. Each pass
receives typed results from preceding passes. Shallow context objects preserve
shared arrays, terrain buffers and random generators throughout a build.

| Entry point | Execution order |
| --- | --- |
| [WorldWorkspace.build](../src/modules/world/workspace.ts) | Check inputs, build foundation and forces, assemble scene, add mission, render previews, pack and verify, persist receipt |
| [compileWorldSurface](../src/modules/world/surface.ts) | Prepare inputs, shape relief, paint materials, finish districts, serialize files |
| [worldDecor](../src/modules/world/decor.ts) | Prepare reservations, place districts and markings, dress zones and details, finish dressing |

Keep the passes sequential. The build owns removal of its attempt directory
on failure. A new stage must preserve draw order, catalog snapshot lifetime,
transaction guards and the order of emitted components.

## External runtimes

integrations/jsonLineProcess.ts shares child-process lifecycle, JSON-line framing,
request correlation and bounded messages. Editor/Game clients retain different
handshakes, error codes, job/session policies and limits. Editor queue uncertainty
does not authorize replay. The transport does not add a cancellation/timeout policy.

ModKit stays optional and retained. Runtime JavaScript still lives under
scripts/modkit; migration of that packaging boundary is deferred. Private Toolkit
sources and instrumented copies stay outside distributed map content.

The optional encounter package is separate from the full ModKit runtime.
The full runtime probe checks the installation receipt version and revision
format before loading the backend. A receipt change after loading requires
a restart. A valid receipt alone does not demonstrate that rendering or
navigation works. Encounter probes check the pinned bundle hashes separately.
[CatalogSession](../src/modules/data/catalogSession.ts) owns one worker per
Data workspace and serializes up to four pending requests. It retains a single
catalog revision, a lazy relations graph and up to 16 successful query results.
A different effective XML digest, activation metadata, dependency order,
diagnostics or package revision replaces the session data. Locale and the
digest of GameStrings are part of the card cache key so localized names can
change without rebuilding XML or the graph. Dependency checksums are verified even for cache hits. Idle workers expire after
60 seconds. A worker request times out after 45 seconds. Timings distinguish
preparation, parsing, graph construction and the query. These are diagnostic
measurements and exclude some transport and queuing costs.

## Transactions

For `editor-live`, [EditorLiveWorkspace](../src/modules/editorLive/workspace.ts)
owns the providers for an open document. Before a native operation, they bind
the requested archive to an editor process and window. The process lease
serializes native operations across MCP clients. Readback uses the current
module's fingerprint or native ownership proof. An uncertain mutation keeps
its recovery record so a later call can inspect the original submission.

Live Save and history have distinct scopes. The original Edit menu applies to
the current document and module. Grouped shortcuts coordinate a verified set of
native history entries. A confirmed same-file refresh has separate archive
revision history. [Live history and Save](EDITOR_LIVE.md#undo-and-redo-in-the-open-document)

Text/binary candidates share Workspace coordination. Bytes, existence, dependency
reads and group identity guard plans and staged saves. Partial coupled saves are
refused; unknown XML and unrelated/manual edits are preserved.

fileTransactions.ts, workspaceLock.ts and recoveryJournal.ts provide serialized
writes, process locks, atomic per-file rename, handled-failure compensation and
interrupted-commit recovery. This is not a universal filesystem transaction or
power-loss certification. Untracked adapter reads and hostile concurrent path
changes retain explicit limitations.

A tool batch is a sequence of guarded operations. Earlier committed groups remain
saved if a later command fails; the batch is not one all-or-nothing transaction.

Batch validation runs before result projection. A failed `data.pulse_check`
stops the batch. Advisory comparisons can still report incomplete coverage.
[batchReview](../src/app/batchReview.ts) preserves tool-specific evidence in
compact results. Use explicit `select` for custom projections.

## Capabilities and checks

Terrain's operation manifest is shared by registration and capability summaries.
Implementation inventory, runtime availability and static/compiler/render/gameplay
evidence are distinct. Evidence must match the artifact, dependencies and runtime.
Other historical capability text still needs gradual migration to domain manifests.

Run npm run build, relevant regressions, npm run lint, npm run format:check and
npm run architecture:check for changed scope. Formatting covers the extracted
boundary, excluding vendored codecs and paused renderer research. Architecture
checks inspect static value imports after type erasure, rejecting cycles and
violations of the extracted pure boundaries. The same check rejects mutual
module imports across distinct file pairs. It also limits the number of files
statically reachable from each entry point. The stdio runtime count includes
dynamically loaded files and can differ from this static count. Dynamic imports and external runtime
internals are outside that scan.

### Measuring changes

Run the following commands in PowerShell from the built checkout.

~~~powershell
node scripts/benchmark-profiles.mjs --profiles
$env:SC2_BENCH_REPEATS = "30"
node scripts/benchmark-profiles.mjs minimal focused-data workflow all
Remove-Item Env:SC2_BENCH_REPEATS
~~~

Each profile uses a fresh Node process with an empty workspace. The script
records time to tools/list, RSS after startup, startup CPU time and SHA-256 of
the tool list. Node releases supporting module hooks also report loaded project
files. With repeats enabled, firstMs includes startup and the first completed
request. The minimal profile reads draft history. Other measured profiles
query Data without dependencies, using a batch for workflow. warmMs contains
individual repeat latencies. Compare alternating old and new processes on the
same host. Compare actual catalog preparation separately using one map and
one server session within the 60 second worker lifetime.

Run the catalog benchmark with a local component directory and an active
catalog entry. For example, use the following command on a private map copy
that contains the specified unit. The encounter bundle must be installed.

~~~powershell
node scripts/benchmark-catalog.mjs ".\TestMap" Unit Warden card 30
~~~

Replace card with graph to measure reference indexing. The benchmark checks
that each warm result matches the cold result, including coverage diagnostics.
The worker uses a temporary read view for sparse unit command slots if the
pinned renderer cannot read an empty slot. It never writes placeholders to
the catalog or map.

The [rail surface regression](../src/tests/worldRailways.test.ts) checks ten
seed and biome combinations against baseline component names, order and bytes.
This fixture covers a synthetic rail map. It cannot certify every campaign or
the in-game appearance of a generated map.

See [refactoring plan](ARCHITECTURE_REFACTOR_PLAN.md),
[authoring protocol](AUTHORING_PROTOCOL.md) and
[dependency transactions](DEPENDENCY_TRANSACTIONS.md).
