# AI MCP workflow

## Balancing an existing attack sequence

Inspect the definition with `ai.schedule`. For native Wave steps, pass explicit
row IDs and one difficulty level to `ai.strategy`. For example, with an existing
Medic row and Arrival duration on wave 1, use

```json
{
  "definition": "Raid",
  "diffLevel": 2,
  "waves": [
    { "wave": "1", "total": 10, "weights": { "Medic": 2 }, "duration": { "type": "Arrival", "value": 90 } },
    { "wave": "2", "total": 16 }
  ]
}
```

Weights multiply existing counts before normalization. Every selected positive
unit row keeps at least one unit. Totals count bodies, independent of supply.
Add an optional `budget` to a wave with numeric `minerals`, `vespene` and
`supply` ceilings. The planner rejects incomplete costs or an excess.
This is a planning check. Replan if the dependency catalog changes.
Timing values retain the native row semantics. Inspect the dry run and pass
`apply` unchanged to `ai.apply` only after review. An unchanged army may return
`unchanged` without a write request. Recheck costs and other difficulties
with `ai.schedule` on the draft. This does not simulate production or combat.

Use one `ai.context` call to resolve the current component, definitions, units, players, points and Trigger bindings. Then send one batch to `ai.apply`; it already validates, returns minimal per-file diffs and uses one atomic transaction.

Public tools:

- `ai.context`
- `ai.query`
- `ai.describe_type`
- `ai.apply`
- `ai.validate`

Alpha.7 integrates these five tools into the same server as UI/Text/Cutscene/Data/Browse/Placement. Only CustomAI and sibling ComponentList are writable; Trigger links are read-only. `updateReferences:true` updates internal CustomAI references only. Trigger-bound definition/wave rename/delete is blocked even with force or normal validation opt-outs. Trigger/Terrain top-level tools are not registered. GUI has an A.I. Module metadata/batch tab, not an Editor timeline replica.

For reviewed apply, pass `expectedSha256` from files[].beforeSha256 (disk) and `expectedSourceSha256` from preview sourceSha256 (effective disk/drafts). GUI pins both. See [Russian guide](AI_CODEX_GUIDE.md) and [migration/test report](AI_MIGRATION_REPORT.md).

All writes default to `dryRun: true`. With `dryRun: false, stage: false`, changed files are written through temporary files with backups and rollback. If `CustomAI` is absent, the transaction creates its minimal `AIData` envelope and adds the native `aiai` component entry.

Example:

```json
{
  "file": "CustomAI",
  "operations": [
    { "op": "definition.create", "as": "enemyAI", "id": "ZergPlayer3" },
    {
      "op": "wave.create",
      "definition": "@enemyAI",
      "id": "Wave0400",
      "properties": { "SourcePlayer": 3, "TargetPlayer": 1, "Time": 240 },
      "composition": [{ "unit": "Zergling", "quantity": 12 }],
      "allowUnconfirmedStructure": true
    }
  ],
  "dryRun": true
}
```

`allowUnconfirmedStructure` is intentionally required because a populated Editor-produced XML fixture was not available. See `AI_MODULE_FORMAT_REPORT.md` before enabling it. Generic `native.*` operations can edit exact structures found in a user map without normalizing unrelated data.
