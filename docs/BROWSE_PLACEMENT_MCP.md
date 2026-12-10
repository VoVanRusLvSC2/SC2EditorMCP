# Browse / Placement MCP

To edit placements in an open map, select the layer with `live.placement.prepare`
and inspect the current scene with `live.placement.inspect`. Refresh the
snapshot after a move, creation or deletion before reusing a row key.
[Live placement and region workflows](EDITOR_LIVE.md#place-a-small-group-in-the-open-document)

## Architecture

Unit add/batch/move plans automatically check their affected pivots against a
supported local MapInfo playable rectangle, separately from full terrain bounds.
Left/bottom are inclusive; right/top are exclusive. Outside pivots reject before
staging unless the request supplies a nonempty `outsidePlayableReason` for
intentional staging; the exception does not disable native clamping. Doodads are
unaffected. Missing/unsupported MapInfo produces an explicit unverified warning.
MapInfo bytes participate in plan stale guards and staged-save dependencies.
This is center containment, not footprint, collision, buildability or pathing
certification. Existing unrelated placements are preserved.

`BrowseWorkspace` indexes structured definitions from the existing `DataWorkspace`/schema registry, localized labels from the existing `StringTableDocument`, and loose physical files. No catalog whitelist is introduced. Unknown C* classes remain generic definitions and are not automatically considered placeable.

`PlacementWorkspace` resolves an exact Browse key/ID before creating a plan. `PlacementDocument` edits only selected XML source spans. Preview operates on an isolated document; apply delegates Objects and ComponentList to the existing shared transaction implementation. Existing UI/Text/Data/Cutscene APIs and aliases are unchanged.

Search returns bounded ranked JSON. Exact IDs, case-insensitive substrings, Unicode tokens, labels, text keys, file paths and linked IDs contribute to `matchedBy`. Use `ids` for batch ID searches and `offset`/`limit` for pagination. Confidence is a heuristic, not an editor acceptance probability.

Index snapshots are cached in memory. File stats are a cheap precheck; reuse also
verifies recorded content bytes, effective drafts and filtered directory membership.
These dependencies are replayed into the current transaction's stale guards.
Same-size edits with restored timestamps invalidate the content fingerprint.
Unchanged requests reuse parsed catalog objects, rather than repeating effective
inheritance/reference analysis. An explicit refresh remains available; persistent
per-file index caching is not implemented. Objects/Triggers consumer-reference
scans remain in the separate Data tools and do not invalidate the catalog-link
index merely because placed content changed.

## Roots and dependencies

`SC2_UI_ROOT` must be an unpacked component directory. `SC2_ASSET_ROOTS` supplies additional unpacked mod roots; `SC2_BROWSE_INSTALLED_ROOTS` supplies optional discovery-only roots. Use the OS path delimiter (`:` on Linux, `;` on Windows).

Browse reads `DocumentInfo` dependency Value entries, resolves `file:` mod names against configured roots, and follows their DocumentInfo declarations with cycle protection. A root becomes `AVAILABLE_THROUGH_DEPENDENCY` only when declared. Unmatched mods are reported as `MISSING_DEPENDENCY`; undeclared catalogs remain `INSTALLED_BUT_NOT_DECLARED`. Ambiguous basenames and remote bnet-only dependencies are not guessed. There is no automatic CASC/MPQ mounting or Battle.net download.

## Tools

All 25 tools below have executable implementations and generated JSON input schemas in `generated/browse-placement-tools.json`. All are tested with the synthetic fixture `src/tests/fixtures/browse-placement-map`; none has been editor-open/save tested in this release.

| Tool | Actual operation | Format / limitation |
| --- | --- | --- |
| browse.index | Build/force-refresh fingerprinted index | Unpacked catalog XML/string tables/loose assets |
| browse.status | Compact counts, roots, warnings | Same index |
| browse.search | Filtered ranked paginated search | No embedded MPQ/CASC asset decoding |
| browse.get | Original structured definition and Data-resolved fields | Data MCP parent-chain semantics; engine defaults not proven |
| browse.resolve | Exact selection or explicit ambiguity | Duplicate source-layer IDs require a key |
| browse.related | Bounded incoming/outgoing graph | Some value-field link types are marked INFERRED |
| browse.dependencies | Declared/local/missing root graph | Configured unpacked roots only |
| browse.catalogs | All observed types and counts | Unknown classes preserved |
| browse.assets | Physical and catalog-referenced asset paths | A reference is not proof of a physical file |
| browse.usage | Incoming definitions and filenames | Not every packed map, Trigger or Galaxy use |
| browse.validate | Duplicate-layer and unresolved-link diagnostics | Not runtime validation |
| placement.scan | List ObjectUnit/ObjectDoodad and generic nodes | Plain XML PlacedObjects; Version 27 fixture |
| placement.addUnit | Browse-resolved Unit plan | UnitType, position, rotation, scale, player, variation |
| placement.addDoodad | Browse-resolved CActorDoodad plan | Type, position, rotation, scale, variation, optional instance tint |
| placement.setTints | Tint plans for existing Doodad IDs | RGB channels, HDR modifier, reset |
| placement.addBatch | Mixed Unit/Doodad plan | 1..5000 objects |
| placement.move | Minimal Position edit | Numeric placed-object Id |
| placement.rotate | Minimal Rotation edit | Numeric radians convention is INFERRED |
| placement.scale | Minimal three-component Scale edit | Positive finite components |
| placement.remove | Selected object span removal | Trigger references are not updated |
| placement.decorate | Custom query-based scatter plan | Deterministic seed/spacing/exclusions |
| placement.createLocation | Universal themed location plan | Object-only; no terrain painting |
| placement.preview | Plan operations, validation and source diff | No state changes |
| placement.validate | XML/IDs/dependencies/explicit bounds/spacing | Pathing and runtime collision UNAVAILABLE |
| placement.apply | Shared guarded staged or disk transaction | Dry-run/stage/backup default true |
| placement.rollback | Discard drafts or restore available backups | Dry-run default true; one backup generation |

## Map regions

Call `placement.regions.inspect` on an unpacked map workspace. Pass its
`sha256` to `placement.regions.apply` as `expectedSha256`, together with
one or more operations. For a packed file use `map.import` first. Both tools
are available in the placement module and through `modkit.batch`.

    {"op":"create","name":"Ambush Zone","shape":{"type":"rectangle","minX":16,"minY":21,"maxX":24,"maxY":32}}
    {"op":"create","name":"Shrine","shape":{"type":"circle","x":48,"y":44,"radius":4}}
    {"op":"update","id":1,"name":"Lower Ambush"}
    {"op":"delete","id":2}

The writer preserves IDs and unrelated XML. Geometry edits require one plain
circle or rectangle. The original Editor stores rectangles in
`minX,minY,maxX,maxY` order. The writer checks bounds against v39 MapInfo and couples the
Regions XML, version and manifest registration. Deletion preserves unrelated XML
and rejects literal `RegionFromId` and `RegionFromName` references in the
document's script and triggers. Review library, GUI graph and dynamically
computed uses before deleting a region. Dry run is the default.
To save the checked update directly set `dryRun=false` and `stage=false`.
For staged changes use `modkit.save`. Native load and trigger use are separate
checks.

Typed GUI plans can bind `{ "kind": "point", "objectId": 42 }` from Objects
and `{ "kind": "region", "regionId": 8 }` from Regions. The source component
revisions are checked again at apply and save. Use the same-file refresh
workflow to prepare and compile linked markers, regions and GUI triggers in
one current map.

On Editor 5.0.17.98745, `live.placement.region_rectangle` and
`live.placement.region_circle` inspect an existing uniquely named region in the
original Region Properties dialog. The region must contain one positive shape
matching the tool. A circle edit takes `patch.geometry` with `x`, `y` and
`radius` in half-unit increments. Use the clean current archive SHA-256 from
`live.document.status` and call `live.document.save` separately. Native Edit
history applies to the open change. Saved-revision history restores the entire
archive and keeps the original map path.

For native creation on 98745, use the `sourceSha256` and `fingerprint` from
`live.placement.regions` with `live.placement.region_create` in the same
open map. Pass the hash as `expectedSha256` and the list fingerprint as
`expectedFingerprint`. The shape uses the same center, radius, or bounds
values as the live editors. A diamond takes `type: "diamond"`, `x`, `y`,
`width`, and `height`. The original layer chooses the new name and ID.
Save to persist the full group and retain exact archived Undo and Redo.

## Placement safety contract

Plans pin both the effective draft and disk hashes of Objects/ComponentList. Any intervening edit rejects the plan as `STALE_PLACEMENT_PLAN`. Dependencies are rechecked before apply. ID allocation uses max+1 within positive signed32, with a first-free fallback; this is a conservative allocator, not an editor algorithm recovered from the EXE.

Commit requires `dryRun:false`. `stage:true` stores drafts, not a disk save; `stage:false` writes through the shared transaction layer. Individual renames are atomic and caught failures restore earlier files, but this is not a crash-atomic multi-file filesystem transaction. XML is reparsed before writing. Existing unknown XML, comments and attributes are not serialized or normalized; unrelated binary components are untouched. Binary Objects is rejected rather than fabricated.

Idempotency covers repeated creation/apply of the exact same request within the same server session. Plans are in memory; restart-persistent idempotency/undo journals are not implemented. The same plan marked applied cannot be used as a new addition; deliberately change the request/seed when making a different placement.

Only observed `HeightAbsolute` flag values 0/1 may be newly emitted. Arbitrary flags, tint, custom names/attributes and unknown binary formats are not invented. Rotation is supplied in the inferred radian convention. Z is written literally; terrain-relative/absolute semantics and editor defaults remain unproven. Bounds must be supplied explicitly when reliable map dimensions are unavailable. Minimum distance checks concern planned object centers, not model footprints or existing map objects.

Rollback discards both staged components, or restores available Objects/ComponentList backups. It does not remove a newly created component that has no pre-existing backup and it is not a general multi-level undo system. Inspect the returned file list.

## Doodad tint

`placement.setTints` plans an edit to `TintColor` on each selected Doodad.
Pass `tint: {rgb: [240, 75, 35], hdrMultiplier: 1.5}` for custom color and
brightness, `rgb: null` for HDR alone, or `tint: null` to clear the override.
Use `placement.apply` to apply the plan. Doodad and mixed batch creation accept
the same optional tint. Existing actor definitions, positions, object IDs and
height flags stay independent of the tint override.

## createLocation

Presets: forest, desert, city, village, industrial, militaryBase, ruins, swamp, cave, alien, terran, protoss, zerg, mixedNature, custom. Presets contain search vocabulary, not fabricated catalog IDs. Only dependency-ready CActorDoodad candidates are chosen; search results and rejected/unavailable sources remain inspectable through Browse.

Natural presets produce seeded scatter. City/village/industrial/base additionally reserve two crossing corridors and populate their surrounding quadrants. Corridors constrain centers only: they are not proven navigable roads. Optional landmarks enlarge a requested subset. Count/budget/density, scale/rotation ranges, exclusions, excluded objects and query overrides are supported. `includeUnits:true` is explicitly rejected; place gameplay units separately. A scene that lacks matching real candidates is rejected, not populated with mocks.

## Request examples

These are request templates. Obtain the actual key from the current index; never copy the fixture's model paths into a real map as evidence.

```json
{"tool":"browse.search","arguments":{"query":"Marine","catalogType":"Unit","placeable":true,"limit":5}}
{"tool":"browse.search","arguments":{"query":"fire","objectKind":"Doodad","placeable":true,"limit":10}}
{"tool":"browse.search","arguments":{"query":"rock","objectKind":"Doodad","placeable":true,"limit":10}}
{"tool":"browse.search","arguments":{"query":"plant","objectKind":"Doodad","placeable":true,"limit":10}}
{"tool":"browse.related","arguments":{"key":"<key from search>","depth":3,"limit":30}}
{"tool":"placement.addUnit","arguments":{"key":"<Unit key>","position":{"x":30,"y":40,"z":0},"owner":1}}
{"tool":"placement.addUnit","arguments":{"key":"<Unit key>","position":{"x":30,"y":40,"z":0},"owner":1,"count":6,"layout":{"type":"circle","radius":5}}}
{"tool":"placement.addDoodad","arguments":{"key":"<Doodad key>","position":{"x":50,"y":50,"z":0},"rotation":1.5,"scale":0.9}}
{"tool":"placement.createLocation","arguments":{"locationType":"forest","area":{"type":"circle","center":{"x":64,"y":64,"z":0},"radius":20},"objectCount":20,"seed":1234,"minimumDistance":1.5,"scaleRange":{"min":0.85,"max":1.15},"bounds":{"minX":0,"minY":0,"maxX":128,"maxY":128}}}
{"tool":"placement.preview","arguments":{"planId":"<returned plan ID>"}}
{"tool":"placement.apply","arguments":{"planId":"<returned plan ID>","dryRun":true}}
{"tool":"placement.apply","arguments":{"planId":"<returned plan ID>","dryRun":false,"stage":false,"backup":true}}
{"tool":"placement.rollback","arguments":{"dryRun":true}}
{"tool":"placement.rollback","arguments":{"dryRun":false}}
```

Actual request/response traces for the fixture demonstration are in `examples/browse-placement/runs/demo-72Uc1f/DEMONSTRATION.json`; this is explicitly not a real-map/standard-assets proof.
## Check references before removing objects

Use `objects unit_refs ids=101,102` or `placement.gui_unit_references` with
`objectIds`. The scanner reports literal map-local lookups from
`MapScript.galaxy`, GUI parameters and Custom Script. Both placement remove
planning and application reject referenced IDs. Dynamic IDs and external
includes still require review.
