# Offline campaign authoring

Use `modkit.tools` to discover commands outside the current profile. A workflow client can call a hidden command through `modkit.batch` or make it visible with `modkit.enable_tools`. Validate the arguments with `preflight: true`. This checks schemas and references between steps without executing the handler. Read-only inspection and a real dry run are separate checks. Batch execution is sequential. A failed later step cannot undo earlier saved transactions.

## Wave editing

Start with `ai.inspect`. Supply an exact `definition` and `wave` for a narrow view. Use `offset` and `limit` on each page. Definition IDs are part of the wave identity. Reuse an inspected node index only against the same source revision. `ai.references` separates inbound GUI bindings from outgoing unit, point, player and trigger links. A missing catalog can prevent resolution. An observed GUI ValueContext qualifies a wave with its definition. A bare wave ID shared by several definitions is ambiguous.

`ai.schedule` reports the source order, explicit values and per-difficulty counts, cost and timing. A null value means insufficient evidence. Missing Count rows remain unknown. A cost needs complete metrics for every contributing unit. `Time Type="Arrival"` stores a table of durations. Actual arrival can depend on scripts and other conditions. `ai.query` time bounds apply to a single Arrival row at a time for this format. Optional `projection.rows` models separately supplied editor lanes. Each row has up to 32 entries with `active`, `flags` and `delta`. An optional `previous` array seeds a continuation. Lane numbers have no asserted mapping to difficulty or seconds.

Use the following `ai.plan` arguments on a map with a matching structure. Substitute the identifiers found in inspection.

```json
{
  "operations": [
    { "op": "step.clone", "definition": "Example", "wave": "1", "newId": "2" },
    { "op": "step.update", "definition": "Example", "wave": "2", "field": "Duration", "type": "Arrival", "diffLevel": 2, "value": 90 },
    { "op": "step.update", "definition": "Example", "wave": "2", "field": "Count", "type": "ExampleUnit", "diffLevel": 2, "value": 4 }
  ]
}
```

The clone stays in its original definition, including its trigger bindings, text and unknown children. Updates require a unique existing row and a positive integer. Review the diff, copied bindings and unchanged errors in `preview.validation`. To stage the group, pass the returned `apply` object unchanged to `ai.apply`. The plan ID is a content fingerprint. No stored plan is required. The source guard covers the effective CustomAI and its sibling component list. Replan after any edit. Keep the existing confirmation gate on inferred `Wave` creation and composition serialization. Avoid forcing a rename across GUI bindings.

## Timeline and keyframes

- `cutscene.timeline.inspect` groups events by parent track and orders them by resolved native time. Filter by track GUID or channel name.
- `cutscene.curves.inspect` retains the stored key time, value, handle types and coordinates alongside resolved timing.
- `cutscene.timeline.conflicts` reports a witness for same-track overlaps or coincident starts. Review layering before editing. Unobserved parents, missing GUIDs and unresolved links remain visible. A cycle or malformed known time fails validation.
- `cutscene.timeline.plan` accepts a file, an array of element GUIDs, and `shiftTicks` or `durationTicks`. Use native integer ticks. Do not convert an inferred time base to seconds.

```json
{
  "file": "Example.SC2Cutscene",
  "guids": ["101", "102"],
  "shiftTicks": 30
}
```

Review `affected`, including followers outside the selection. An anchored event follows its selected anchor once. A separately moved linked event changes the distance. The planner refuses ambiguous or unresolved timing, locked ends, unsupported time layouts and contradictory requests. Duration edits require an existing duration. Keep the group within 250 attribute edits. Forward the returned `apply` object to `cutscene.apply`. It includes an effective-source guard for drafts. The existing `expectedSha256` still checks the saved file. An independent edit can be accepted with unchanged legacy diagnostics. Review the complete report before saving.

## Models

Use `assets.materials` for layers, texture references and UV bindings, `assets.animations` for embedded sequences, `assets.attachments` for points and parent indices, and `assets.dependencies` to check direct textures in the workspace and local CASC layers. Pass `file` as an M3 path. Provide `packages` to narrow the search and page through all results. Bone and attachment tables paginate independently. A missing search result only describes the selected layers. External M3A sequences may require the existing catalog animation tools.

Use `assets.preview` with `renderer` set to `cutscene` and optionally `sequence` set to an inspected name. The existing engine builds an in-memory actor and local HTML, PNG and diagnostic artifacts. The default renderer remains static. Neither path writes a map. Geometry, transforms, materials, animation and effects need separate engine confirmation.

## Player and variant checks

Call `settings.validate` with the map directory. Inspect `components` before interpreting results. `valid: null` indicates incomplete evidence with no proven failure. `settings.references` supports an optional `playerId`. `settings.impact` accepts `playerId` and the same `patch` as `player.set`, for example `{"playerId":1,"patch":{"control":"Computer"}}`. It uses the binary patcher in memory and shows affected literal references. It never saves, stages or renumbers slots.

A placed object's absent owner can be a legacy campaign convention. Out-of-range literals and a missing AI player are distinct diagnostics. Unregistered slot values are advisory. A registered start must resolve to one StartLoc in the available Objects component. Local attribute value IDs and duplicate default slots are checked separately from external namespaces. Dynamic scripts, full variant enums, alliances and runtime behavior remain outside this check.

## Evidence and limits

| Evidence | Scope |
| --- | --- |
| OBSERVED | [Nova CustomAI, MapInfo, Objects and Triggers](https://github.com/SC2Mapster/SC2GameData/tree/6dd323aae4209a01f110719a00b4e8f7a88389bc/mods/novastoryassets.sc2mod/base.sc2maps/maps/campaign/nova) show the Step form, difficulty tables, literal player IDs and typed GUI references. The public mirror is historical. |
| IDA_INFERRED | [VoVanRusLvSC2 recovered editor descriptions](https://github.com/VoVanRusLvSC2/SC2Editor-RecoveredCpp/tree/5d2427dae4103a1555d60bc60d69c3e2b1ea802a/97563) inform the isolated lane projection for editor build 97563. |
| CROSS_CHECKED | Start and end anchor semantics agree on comparable native samples with the ModKit Blizzard cutscene codec, archive revision `d4218ef8`. This is a local differential check. |
| CONFLICT | Native numeric RepeatWaves values exceed the older boolean inference. Preserve the literal without inferring the repeat algorithm. |
| UNKNOWN | Unsupported XML, external anchors and runtime behavior require evidence. The editor settings model alone cannot establish a binary MapInfo layout. |

The differential corpus and recovered project stay outside the distribution. No new viewer, runtime dependency, license change or redistribution permission is implied. Preserve existing ModKit, vise, tavl/Talv and other contributor notices. Run `src/tests/offlineAuthoring.test.ts` via the normal compiled test suite. Set `SC2_MCP_TEST_MODEL` to a local CASC M3 path for positive model calls. The default exercises corrupt-model errors. On Windows choose a short private `SC2_MCP_TEST_ROOT` so simulated native save paths fit the existing limits.
