# Engineering guide for the alpha.22 candidate

Use [the authoring protocol](AUTHORING_PROTOCOL.md) and [the module index](AUTHORING_MODULES.md#module-index) for current command recipes. Use [the acceptance matrix](QUALITY_TARGETS.md) for measurements. A run log only describes its particular build, host and map.

## Add a command

1. Place work in a feature service. Keep codecs, geometry and immutable format definitions in `src/core` when several features consume them. Keep process lifetime and cancellation in the integration adapter. Preserve draft, transaction, backup and saved revision boundaries.
2. Define its strict argument schema, summary, compact success and failure results, and read or mutation semantics in the feature registration module. Wire it to the existing profile policy. Reuse a single project workspace. Register cleanup through the owning resource scope.
3. Build both targets. `scripts/build-tool-index.mjs` collects canonical descriptors from the eager SDK server in a private workspace. Ship the index beside the compiled app. Editing generated JSON breaks parity. The workflow entry lists visible commands, retains hidden descriptors for discovery and batches, and defers the full project until a handler needs it. The all profile lists every command. Additional handlers currently load as one group.
4. Exercise direct calls, invalid input, batch, preflight, discovery and enabling a hidden tool. Verify rollback and external changes on a private copy for mutations. Compare all emitted contracts and inspect any differences. The comparator accepts the exact optional batch flag and the exact protocol 16 version text transition only when undoing that single change recovers the original hash.
5. Run `npm run architecture:check`. The first pass analyzes emitted static imports. The second pass checks relative literal dynamic imports, type references and their combined graph, function length, branch counts and file bytes. Branch counts start at one and add decisions, short circuits and loops in each function separately. A wrapper includes nested lines in its span. Existing exceptions are capped in `scripts/maintenance-baseline.json`. The GPU renderer and manual coverage table retain explicit size exceptions. The preview coordinator delegates catalog, speech, model, environment, texture and report work to separate stages. The large world material study table retains its curated data. Shrink the caps when splitting legacy code. Keep exceptions explicit and reviewed.

## Offline stability checks

Use a fresh build. The generated index stores the full SDK contracts and the filtered workflow list. Discovery and activation are available in filtered profiles. The portable check starts the eager SDK in a private workspace and compares names and input schemas against the packaged index. It also checks the hidden list and detects substitutions even when the total count is unchanged.

- Run `node scripts/smoke-project-portable.mjs .` for the checkout, or pass the packaged app directory to test a prepared installation. An optional second argument selects the output JSON path. Check `bundledNodeUsed` before drawing conclusions about the installed runtime.
- Run `node scripts/evidence-status.mjs --details` for missing and changed source paths. A record can have both. The two counts may overlap. Add `--strict-sources` to require every historical source locally.
- Run `node scripts/check-verification-evidence.mjs --integrity-only` for retained record integrity. A missing source stays unverified. Missing records, malformed paths and failed record digests remain errors. The full command without the flag returns exit code 2 for intact records with outstanding acceptance work and 1 for an integrity error.
- Keep the original digests, including old paths. Reproducing a historical source requires the matching bytes. New filenames, related fixtures and regenerated inputs do not establish that match.

Workspace recovery checks the owner PID and nonce. A local Windows lock also records its host and observation time. After a collision with a live PID the server can query its OS creation time via Windows PowerShell. A later process can reuse a PID. Only a confirmed later start permits this form of recovery. The normal uncontended path starts no helper. Unavailable process details, legacy locks with live owners, and foreign hosts remain protected. Never remove another writer's lock to silence a timeout.

## Author and AI runbook

Start with `project.status` and `{"task":"unit","saved":true}` for a unit edit. Check `blockers`, `capabilities.direct`, `capabilities.batch` and `capabilities.missing` before following `nextActions`. Dependencies are hints until independently verified. An unobserved document is unknown. A clean workspace says nothing about pending input in the Editor. Save only after reviewing the diff against the intended map.

To review a placed unit, send this input to `modkit.batch`. Remove the optional preflight flag after checking static arguments. Values derived from prior steps are checked at execution time. Preflight invokes no step and reserves no revision.

```json
{
  "preflight": true,
  "steps": [
    {"id":"placed","tool":"placement.scan","args":{},"select":["counts","sha256"]},
    {"id":"unit","tool":"data.resolve","args":{"domain":"Unit","id":"Marine"},"select":["objects"]},
    {"id":"links","tool":"data.references","args":{"domain":"Unit","id":"Marine"},"select":["total","items","truncated"]}
  ]
}
```

For text edits, request the text route and compare `text.context` locales and `text.validate` diagnostics. For trigger changes inspect the trigger route and the original GUI definitions before authoring. For recovery request the recover route and inspect the saved and draft revisions separately. Review the native document identity and pending state before any live operation.

If save reports multiple translations, stop and retain the current document. If an operation was submitted with an unknown outcome, never retry automatically. Read `live.document.status`, inspect native dialogs and keep the pending revision ID. Use `live.document.history_recover` to reconcile the journal before reviewing `live.history` and explicitly restoring a confirmed loss. A changed hash may reflect serialization. Missing nonempty entries block confirmation. Only an observed empty neutral Base.SC2Data/GameData.xml include list can normalize away. An unavailable inventory provides no component guarantee.

## Windows validation

Use a trusted private portable build. Open `SC2MCP-Setup.ps1` under a permitted Windows PowerShell host or use the following interface. Verify origin and the published package manifest digest separately. Avoid changing machine execution policy. The candidate has no public distribution approval.

```powershell
.\SC2MCP.ps1 install -InstallRoot $root -ManifestSha256 $trustedHash -Toolkits -ArchiveCache $cache
.\SC2MCP.ps1 doctor -InstallRoot $root
.\SC2MCP.ps1 update -InstallRoot $root -ManifestSha256 $nextHash -Toolkits -ArchiveCache $cache
.\SC2MCP.ps1 repair -InstallRoot $root -Toolkits -ArchiveCache $cache
.\SC2MCP.ps1 rollback -InstallRoot $root
```

Use the package matching the active source hash for repair. The authorized cache must contain modkit.cjs, reference.json and the private Game Toolkit archive named in game-toolkit-release.json. Editor Toolkit can be downloaded using its pin or supplied under the asset name from native-toolkit-release.json. A hash failure aborts activation. The original source digest and the installed tree digest are distinct. Run doctor before rollback. Activation uses a verified new slot and an exclusive lock. The installer records each transition in `changes.jsonl`. A subsequent writer can reclaim a lock only after OS-level exclusion and confirmation that the recorded local owner is gone. If ownership is ambiguous, preserve `current.json`, both referenced slots and the journal for inspection. Doctor reports Toolkit identities and checks the configured Galaxy layout schema without starting the Editor or the game.

`npm run publication:audit` inventories the source. Then run `npm run publication:review -- <portable> <manifest-sha> <installed-slot> <slot-sha>`. The second check recomputes both trees, identifies post-install files and records evidence, dependencies and unknown fields. Exit 2 means distribution is on hold. Missing review requires affirmative documentary evidence and a reviewed policy change. Private testing, credit, checksums and a passing smoke test do not confer redistribution rights.

Full ModKit, Galaxy Toolkit, Data Helper and Localization Editor still require separate verification and authorized artifacts. The game and original Editor stay external. A clean Windows host, a signed distribution path and real interactive Editor acceptance remain separate checks.
