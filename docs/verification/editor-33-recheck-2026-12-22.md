# Original 33-command EditorLive recheck

The pending list recorded at 11:04:02 UTC on December 22 contained four Data commands, sixteen Terrain commands, eleven Trigger commands, one Memory command and one Placement command. Each name below was matched to the original MCP response in the [per-call index](editor-qa-call-index-2026-12-22.json). The recorded status describes that call. Persistence after save and reopen requires a separate observation.

| Command | Recorded calls | Observed responses | Scope |
| --- | ---: | --- | --- |
| `live.data.author` | 1 | applied | Returned a result |
| `live.data.detach_unit_ability` | 1 | applied | Returned a result |
| `live.data.group_recover` | 2 | MCP error, recovered | [Restored and independently read back](editor-group-recovery-2026-12-22.json) |
| `live.data.remove_unit` | 1 | applied | Returned a result |
| `live.memory.set` | 1 | MCP error | Only refusal |
| `live.placement.duplicate` | 1 | MCP error | Only refusal |
| `live.terrain.cliff_at` | 2 | MCP error, sculpted | Returned a result |
| `live.terrain.flatten_all` | 1 | stopped | Only refusal |
| `live.terrain.lower` | 1 | lowered | Returned a result |
| `live.terrain.paint_at` | 4 | MCP error, painted | Returned a result |
| `live.terrain.paint_batch` | 2 | MCP error, painted | Returned a result |
| `live.terrain.pathing_at` | 1 | painted | Returned a result |
| `live.terrain.pathing_batch` | 1 | painted | Returned a result |
| `live.terrain.raise_at` | 1 | raised | Returned a result |
| `live.terrain.raise_batch` | 1 | raised | Returned a result |
| `live.terrain.seed_generate` | 1 | raised | Returned a result |
| `live.terrain.visibility_at` | 1 | visibility_edited | Returned a result |
| `live.terrain.visibility_batch` | 1 | visibility_edited | Returned a result |
| `live.terrain.vision_at` | 2 | MCP error, painted | Returned a result |
| `live.terrain.vision_batch` | 1 | painted | Returned a result |
| `live.terrain.water_at` | 1 | water_edited | Returned a result |
| `live.terrain.water_batch` | 1 | water_edited | Returned a result |
| `live.trigger.append_condition` | 2 | MCP error, needs_parameters | Parameters still required |
| `live.trigger.gather_workers` | 1 | applied | Returned a result |
| `live.trigger.localized_text_key` | 1 | read response | Returned a result |
| `live.trigger.move_recover` | 2 | MCP error, applied | [Finished the pending native transfer and checked the complete action order](editor-trigger-move-recovery-2026-12-22.json) |
| `live.trigger.set_camera` | 1 | applied | Returned a result |
| `live.trigger.set_game_link` | 2 | stopped, applied | [Unit parameter read back and confirmed in saved Galaxy](editor-unit-game-link-2026-12-22.json) |
| `live.trigger.set_placed_unit` | 1 | applied | Returned a result |
| `live.trigger.set_point` | 1 | applied | Returned a result |
| `live.trigger.set_region` | 1 | applied | Returned a result |
| `live.trigger.set_trigger` | 3 | stopped, applied | [Existing literal changed, XML and Galaxy verified](editor-trigger-literal-2026-12-22.json). Current Trigger conversion remains open. |
| `live.trigger.set_unit` | 1 | applied | Returned a result |

The requested deletion test was additional to these 33. Its [archive comparison and reopened unit count](control-native-evidence-2026-12-22.json) are recorded separately.

For `live.trigger.append_condition`, the immediate response was `needs_parameters`. A later `live.trigger.set_placed_unit` call verified the selected Marine in condition 1. Independent extraction of the saved QA archive (SHA-256 `24bb44d6cfb31d4564d2c65970f4f2621bcfa8f80b84de26e4847968430d1591`) found `UnitGetOwner(UnitFromId(5)) == 1` inside `lib1_gt_MineralIncomePlayer1_Func`. The Objects component identifies unit 5 as the Marine at (39, 40). This confirms persistence of the configured condition.
