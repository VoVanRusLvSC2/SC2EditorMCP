# Engineering guide

See [alpha.22 workflow examples, startup and installation checks](ALPHA22_VALIDATION.md) for the candidate.

Start with the [authoring protocol](AUTHORING_PROTOCOL.md) and [module index](AUTHORING_MODULES.md). Use this page for the current entry points, ownership and release checks. Reports under `work/` describe individual runs against their recorded inputs. The running server's `tools/list` is authoritative for the active profile.

## Start a session

1. Set `SC2_UI_ROOT` to the intended workspace. Call `project.status` with `{}` to list task names. This reads the session without opening an Editor, starting the game, reading a catalog or saving anything.
2. Request a guide with `{"task":"unit","saved":true}`. Check the returned root, profile, draft files, most recent saved revision and issues. An uninitialized catalog returns null dependencies. File and dependency lists show up to 20 entries with total counts. Use `project.history` for full revisions and the draft stack.
3. For an open document, explicitly pass `editor` with the exact `archive` and `windowId` from the active session. Without this input the Editor is unobserved, even if a live profile is enabled. Resolve every issue and read again. An issue makes the status step fail in `modkit.batch`. Prior successful steps remain effective.
4. Only execute reviewed steps available in the active profile. A guide is advisory. It never schedules a write. Use `modkit.capabilities` to choose another profile if necessary. A clean status cannot authorize a save. Always repeat the target tool's revision and input checks.

| Intent | Task names | Next check |
| --- | --- | --- |
| Understand a map or an archive | inspect, archive | Check source and destination before import |
| Inspect Data or change placement | unit, ability, placement | Check shared references and preview affected instances |
| Edit logic or strings | trigger, script, text | Validate the staged group and inspect diagnostics |
| Work on terrain or campaign layout | surface, mission | Review planning levels and verify the resulting archive |
| Deliver and test | export, editor, play | Distinguish archive verification, Editor checks and game evidence |
| Restore a change | recover, redo | Inspect the revision and choose saved or draft mode explicitly |

Draft groups belong to a session. Saved revisions belong to the component workspace. The visible Editor owns its current document. `modkit.save` does not save that document. For native Save follow [Editor Live](EDITOR_LIVE.md) and the fresh archive guard. The component inventory compares names and locales and catches lost nonempty entries when a backend is available. It cannot certify unchanged semantics. An unknown save requires readback and recovery using its pending revision. Never automatically resubmit it.

## Where to change behavior

| Responsibility | Entry point | Invariant |
| --- | --- | --- |
| Profile selection and registration | `src/index.ts`, `src/app/moduleSelection.ts`, `src/app/server.ts` | Keep minimal and focused startup independent of full registration |
| Resources and lifecycle | `src/app/moduleContainer.ts`, `src/app/project.ts` | Defer service access until a handler needs it. Bind private methods on the real receiver. Close constructed services |
| Author guidance and batch responses | `src/app/sessionStatus.ts`, `batchReview.ts`, `mcpBatch.ts` | Preserve status, blocking findings and continuation fields in compact results |
| Shared readers and writers | `src/core/formats/` | Depend only on core. Old module exports remain compatible |
| Data, Trigger, mission and Editor operations | `src/modules/` under each feature | Keep validation and transactional ordering at the workspace boundary. Retain the original component spelling |
| World generation | `src/modules/world/` and `src/modules/terrain/` | Review concept, zones and final skeleton in order. Never reuse a build against a changed plan |
| Native tools and libraries | `src/integrations/` | Separate detected binaries, verified versions and successful runs |

Run `npm run architecture:check` for static value imports, cycles, layer boundaries and size limits on reachable graphs. This excludes type-only imports, dynamic loading and native processes. Before expanding a limit, review the import chain and measure cold and repeated calls.

## Windows lifecycle

From a trusted checkout, build with `npm ci`, `npm run build`, `npm run archive:build` and `npm run windows:portable` on Windows. The last step emits a local directory with Node and a SHA-256 manifest. A digest only checks integrity against a trusted reference. Verify provenance before running package code. Keep the installation root outside the source package and outside map folders.

```powershell
$package = (Resolve-Path .\release\SC2-UI-Workbench-Windows).Path
$homeDir = Join-Path $env:LOCALAPPDATA 'SC2EditorMCP\releases'
.\SC2MCP.ps1 install -Package $package -InstallRoot $homeDir -ManifestSha256 $trustedHash
.\SC2MCP.ps1 doctor -InstallRoot $homeDir
```

Set `$trustedHash` to the manifest digest from your trusted build. In a portable directory its bundled `SC2MCP.ps1` defaults to that directory. The manager stages a new version, verifies its files, starts a minimal session and then switches `current.json`. Use the launcher returned by `doctor` with the workspace as its first argument. Refresh the launcher path and restart your client after a switch.

| Action | Required input | Result |
| --- | --- | --- |
| update | Trusted new package and its expected hash | Switch to a fresh slot while retaining the previous one |
| rollback | Previous verified slot | Switch back after verification and a startup check |
| repair | Original package matching the active digest | Reinstall into a fresh slot, keeping the previous recovery option |
| doctor | Install root | Verify the active slot and report optional runtime paths without launching the game or Editor |

An interrupted change can leave an unused directory or a lock. Check for an active installer before investigating a stale lock. Retain the previous slot until the replacement passes local checks. Do not edit the managed tree or place mutable runtime downloads there. Configure optional components outside it. A detected path still requires its own verification. If multiple game versions exist, choose an installed build with `SC2_GAME_EXE`. A missing optional runtime limits only the features that need it.

## Evidence before merging

Run the build and release build, lint, formatting, architecture checks and [offline tests](PROJECT_TESTS.md). Run `npm run catalog:verify` and `npm run docs:check-language`. Read the holds from `npm run publication:audit` separately. A completed audit alone cannot authorize distributing a package or upstream data.

Use the same benchmark script for both compiled checkouts, from each checkout's root. Set `SC2_BENCH_CONTRACTS=1` and run `node scripts/benchmark-profiles.mjs --profiles`, saving each JSONL file. Compare them with `node scripts/compare-profiles.mjs before.jsonl after.jsonl`. This checks emitted tool descriptions and schemas. Test execution separately over stdio and through `modkit.batch`.

For timing, clear the contracts flag, set `SC2_BENCH_REPEATS=30`, then alternate seven fresh runs of `node scripts/benchmark-profiles.mjs` per checkout. Record time through first successful work, warm p50 and p95, startup RSS and peak RSS. Record background load. The minimal probe reads draft history. Other probes query a local Data ID, through a batch for workflow. Production map planning needs its own workload. Use `scripts/world-stages-benchmark.mjs` on a private copy and compare the same seed, design, cells, lighting, components and verification results. Native metadata and generated identifiers can vary between builds. Keep the original artifacts for review.

Use `node scripts/smoke-project-portable.mjs <installed-app-directory>` from the checkout to exercise the installed server and GUI endpoints. Only run `scripts/verify-native-editor.mjs --live` with an isolated, authorized archive and a free Editor. A hidden save/reopen check does not exercise a visible document. Review game logs and result frames separately.
