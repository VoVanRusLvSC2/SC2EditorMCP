# Current-document GUI command patches

`live.trigger.patch` runs a compact edit script against the currently open
document. It reuses the existing native providers, holds one process lease for
the sequence and records every step before submission. It does not replace the
map, export/import an existing graph, reopen a checkpoint or require an advance
Save. This is a command patch; complete declarative desired-graph reconciliation
remains separate work.

Use the actual AI/Terrain/Triggers window ID and archive. The default `path`
identifies an existing trigger or function. Individual lines can override `path`
for another component of the same document. Schema arguments are checked for
every command before the first mutation. Native target/source compatibility is
then checked against the evolving current document before each step.

Use `startupTriggers` for a single Map Initialization dispatcher and ordered
Run Trigger calls. A script can append a worker order with
`gather_workers path=ECONOMY/StartMining player=1`. For repeatable worker setup
call `live.trigger.gather_workers` separately with `ifMissing: true`.
[Startup inspection and examples](EDITOR_LIVE.md#start-a-mission-from-one-gui-trigger)

```text
live trigger.patch archive=Current.SC2Map windowId=123 path="MAIN/Start" saveOnComplete=true <<EDITS
bind itemIndex=1 parameterPath=2 parameterIndex=1 source=value value=9
append_action action=wait seconds=0.25 as=Pause
set_wait actionIndex=@Pause seconds=0.5
declaration_set path=FUNCTIONS/Reward view=local member=Offset field=initial value=8
EDITS
```

The block is supported by `modkit.author mode=stage`. A detailed tool call can
instead supply the same lines as `script`. Lines omit archive/windowId and all
`expected...` hashes: the adapter owns those guards. Quotes and scalar values
use the existing compact command lexer. No script is evaluated as JavaScript,
Galaxy, shell code or Custom Script.

For a native String argument or initializer, pass a string as `value` in an
MCP tool call. In a compact `bind` or `declaration_set` line, use
`stringValue="  007  "` to preserve digits and surrounding spaces. The original
String dialog accepts one line. The adapter sends up to 127 UTF-16 code units
through its native value field.
Use `literalType=Text` with `bind source=value` for a localized Text argument.
The original Text dialog edits the parameter's plain text in the active locale.

```text
bind itemIndex=1 parameterIndex=1 source=value literalType=Text stringValue="Wave 2"
```

For grouped edits to an existing Text key in a secondary locale, use the
same open document and select the target locale in its native Map menu.
Use `live.trigger.details`, then `live.trigger.parameters`, to select the Text
argument. `live.trigger.localized_text_key` accepts the same parameter indexes
and fingerprints as `live.trigger.bind`. It reads the key from the original
Raw Data view and restores the previous view before returning. A parameter
without a direct external text key returns `key: null`.

```text
localized_text_set locale=ruRU key=Param/Value/BE6EE976 text="  Южный рубеж  "
```

The key must already exist in that locale's saved GameStrings. MCP checks
for the exact key in Galaxy generated from the current open scope, then
edits its value through the original Text module. The trigger retains its
reference. Keep the same active locale while using the group's shortcuts.
The value accepts one line of up to 499 UTF-16 code units.

The first bind in the example assumes parameter container 2 and its first
argument have already been inspected. Child selectors retain the existing
one-based `groupPath` and `parameterPath` semantics. An append can declare
`as=Name`; later item/action/event indexes can use `@Name`. `last` selects the
last current sibling. Aliases are scoped to owner, section and normalized group
path and are invalidated by reorder/delete/transfer.

Supported commands are `bind`, `set_integer`, `set_real`, `set_unit`, `set_placed_unit`, `set_point`,
`set_region`, `set_trigger`, `set_camera`, `set_game_link`,
`set_wait`, `set_periodic`, `append_action`, `append_event`, `append_condition`,
`edit`, `move`, `declaration_set`, `declaration_rename`, `declaration_delete`,
`new_declaration`, `state_set`,
`member_create`, `member_delete`, `hint_set`, `grammar_set`,
`localized_text_set` and `custom_script_set`. Their original schemas, limits and native refusal conditions
still apply. A patch accepts 1–64 steps and watches up to 16 owner graphs, with
8192 nodes per tree and 32768 watched nodes overall.

Connect a custom definition to its callers before enabling its Custom Script
implementation. The stock picker can insert an empty `Custom Script: (None)`
row when the selected named definition already uses Custom Script. MCP reports
that result as a partial insertion with the observed row and stops the package.
For an event with explicit Trigger and Real parameters, bind both values before
enabling the script. Its inline registration can then use `#PARAM(receiver)`
and `#PARAM(interval)` in each existing caller.

Use `live.trigger.grammar` to read an existing definition's Grammar Text.
Use `live.trigger.grammar_set` directly or `grammar_set` inside a patch to
switch to the generated grammar or supply custom source.
Custom Grammar Text accepts one line of source and preserves every parameter
placeholder from the original definition. For example, the source can contain
`Check ~amount~ in this live action`. The Editor displays the parameter name in
the definition and the actual argument value in callers. The read tool returns
the original source and rendered tree label. Read the grammar before each edit
and Save through the current document when ready.

`live.trigger.custom_script` reads Galaxy source and the implementation flag
from one original definition. Pass its `scriptFingerprint` as
`expectedScriptHash` to `live.trigger.custom_script_set` with `code`, `enabled`
or both. Custom implementations require native compilation. The original
GUI actions remain available when the Custom Script flag is cleared. A grouped
code edit operates on an active custom implementation. Include an enable step
first when the original definition uses GUI actions. In a patch,
`codeLines` accepts a JSON array of source lines. For example,
`codeLines='["// Delay","Wait(0.375, c_timeGame);"]'` supplies two lines.

`declaration_delete` checks the original View Usage list with State All before
clearing a leaf in the document tree. A reported caller yields `in_use` with
its details. A confirmed removal retains `needs_validation` for references
outside the original use list and for original compilation.

Use `new_declaration path=/` to create a folder or declaration in the map's
own Trigger tree. Subsequent lines address it by name without a leading slash.
This works with an empty map tree. The following patch creates a map-local
welcome trigger and groups its construction for Ctrl+Z and Ctrl+Y.

```text
live trigger.patch archive=Current.SC2Map windowId=123 path=MISSION/ConvoyReady groupHistory=true <<EDITS
new_declaration path=/ kind=folder name=MISSION
new_declaration path=MISSION kind=trigger name=ConvoyReady
append_event event=builtin_default eventName="Map Initialization" useDefaults=true
append_action action=builtin_default actionName="Text Message" useDefaults=true as=Message
bind itemIndex=@Message parameterIndex=1 source=value literalType=Text stringValue="Convoy Control Online"
EDITS
```

Omit the first line if `MISSION` already exists. The original picker loads
the default recipients and message area. The patch can return `needs_validation`
after all steps because default arguments and native compilation have separate
validation. Confirm the new trigger before requesting File > Save.

For a local, parameter, preset value or record field, use `member_delete` with
the owner's path, native kind and exact member name. The patch supplies the
fresh root and member fingerprints. `live.trigger.usage` can read that same
scope with `member.view` and `member.name`.

```text
member_delete path=FUNCTIONS/Reward kind=local name=Offset
```

`live.trigger.state` reads the original Enabled and Initially On flags.
`live.trigger.state_set` changes one flag through the original Trigger Editor
menu. Supply its `stateFingerprint` as `expectedStateHash` when calling it
directly. A patch line can use `state_set field=initially_on value=false` or
`state_set field=enabled value=false`. The change retains `needs_validation`.

Default parameters and signature/type/shape changes retain `needs_validation`.
On 98745, New Function starts with the Editor's Boolean return type. Supply a
Return value or choose the intended return type before native Save.
The script can finish its related planned changes, but it will not automatically
Save while any such validation remains. Original provider validation, reference
review, compilation and gameplay remain separate. Verified literal edits and
fully configured Wait/Periodic primitives can complete with one native same-file
Save when `saveOnComplete=true`. It defaults to false.

## Interruption and recovery

Keep the returned `patchId`. A pending patch also returns `pendingId`; a nested
native operation's distinct ID is exposed as `nativePendingId` with a bounded
`operationResult`. Do not pass the patch ID to a native transfer/member recovery
tool that expects its own operation ID. A stopped native command can report its
stable error code as `operationResult.errorCode` alongside `inflightStep`.

MCP observes an already-started Trigger or Text module command after a native
transport timeout by locating that module in the same document. Picker
observation can retry a read with the same dialog token. The original picker
open, selection submission and commit are each issued once.

If the original Editor declines Paste before changing the trigger, MCP checks
that the detail tree, visible Undo and Redo state and clipboard are unchanged.
The patch then verifies its watched graphs and reports `stopped` with
`LIVE_TRIGGER_TRANSFER_PASTE_UNAVAILABLE`. It releases the operation and patch
guards and leaves later commands unapplied. A change to the original graph,
history or clipboard retains the native operation for inspection or recovery.

`live.trigger.patch_recover action=inspect` compares the saved revision and all
watched graphs with the shared journal. `action=continue` resumes only after
acknowledged steps whose recorded state still matches. A positively acknowledged
append can also be adopted after a lost follow-up observation if the complete
observed insertion, literal duration/label and unrelated watched graphs prove
that exact append. A positively acknowledged numeric or Boolean literal binding
can also be adopted when the exact parameter is still present, the native detail
and parameter fingerprints match its receipt, and the watched topology and
unrelated rows are unchanged. Each recovery advances the journal without
repeating the acknowledged editor command. If the interrupted patch requested
grouped keyboard history, continuing the journal does not reconstruct the group.

An unknown native commit or Save is never replayed. Use that original operation's
recovery/inspection path. `action=release` archives the journal and releases its
guard without undoing any edits; unresolved status remains in history. Completed
records are retained privately and can be inspected by another MCP client bound
to the same process/document. Editor restarts do not inherit the old process ID
and creation identity.

The process lease excludes other MCP clients during the sequence. Pending manual
input is preserved; changes to watched graphs between steps stop the sequence.
This does not claim a native whole-document revision ID or visibility into every
unselected model reference. Signature changes can legitimately update callers
and remain unvalidated. Each original handler still owns its native history entry.

## Grouped keyboard history

Use `groupHistory=true` and `saveOnComplete=false`. The supported edits are
`append_condition`, `append_action`, `append_event`, `set_integer`, `set_real`,
`set_unit`, `set_placed_unit`, `set_point`, `set_region`, `set_trigger`, `set_camera`, `set_game_link`,
`set_wait`, `set_periodic`,
`edit` for deleting or reordering siblings, `move` when the Editor records a
single Paste Elements entry, `new_declaration` for supported root declaration kinds,
`member_create` and `member_delete` for locals, parameters, preset values and record fields,
`declaration_set` for global and local variables and record fields, including
initializers, types, Array flags, dimension counts and sizes. It also covers
global Constant and subtype, native parameter types, subtypes, options and defaults,
preset Value Type and Base Type, preset defaults and Script Value, and function
return types. The other grouped edits include `declaration_rename`,
`declaration_delete`, `hint_set`, `grammar_set`,
`custom_script_set`, `state_set`, `localized_text_set`, and `bind` for presets,
numeric, Boolean, String and localized Text literals, variables, parameters and function calls using
the parameter's current type. A function operand can also explicitly change to
`type=Boolean` with `allowTypeReset=true`. The patch checks the exact function
and its origin in the native chooser. Inspect the resulting graph before Save
when the patch returns `needs_validation`. Grouped parameter creation verifies the
native grammar before naming and requires other watched bodies to stay stable.
For a grouped `bind` that edits a Text literal, use the map's only registered
locale or select English (enUS). The original Editor can replace a translated
value with the English value during Undo. The patch checks the active native
locale before running any commands. A grouped `localized_text_set` changes the
existing translation through the Text module and restores that value in the
same keyboard history as Trigger changes.
Already-current values contribute zero history entries. Real literals, Wait
durations and Periodic Event intervals support up to four decimal places.
Unit types, map points, map regions, triggers, cameras and Game Links use
unique native display names. For a
Game Link argument, pass the original picker's `domain` label and the
`gameLinkName`. The original chooser confirms an already selected name without
committing a new history entry. The 98745 tests cover Effect, Behavior, Ability,
Upgrade, Actor and Model.

```text
set_game_link itemIndex=1 parameterIndex=2 domain=Effect gameLinkName="Adept - Damage"
set_region section=events itemIndex=2 parameterIndex=3 regionName="Live Lookout Ring"
set_placed_unit itemIndex=1 parameterIndex=1 unitType=Marine owner=2 x=73 y=52 placedName="Live Named Marine"
set_trigger itemIndex=3 parameterIndex=1 triggerName="Next Wave"
set_camera itemIndex=4 parameterIndex=1 cameraName="Camera 001"
```

`set_point` can fill an original No Point preset. `set_region` can replace the
original Entire Map default with a named region. Both commands keep map
geometry in the native placement model. `set_camera` can replace the original
Default Game Camera with a named camera. `set_trigger` fills or replaces a
reference to an existing trigger. `set_placed_unit` selects an existing map
unit by its type, numeric owner, and displayed two-decimal position. Use
`placedName` for a named unit. The original picker verifies both the selected
placement row and the uniqueness of its parameter caption.

This example replaces a top-level `Point Is In Region` condition with an
equivalent Comparison in an existing And group. Set the indexes and placement
names for the current graph. The original condition stays available until the
last command. On 5.0.17.98745, one Ctrl+Z and one Ctrl+Y restored the complete
before and after graphs for this six-step patch.

```text
append_condition section=conditions groupPath=4/1 conditionName=Comparison category=Logic useDefaults=true as=RegionCheck
bind section=conditions groupPath=4/1 itemIndex=@RegionCheck parameterIndex=1 source=function name="Point Is In Region" origin=Built-In type=Boolean allowTypeReset=true
set_region section=conditions groupPath=4/1 itemIndex=@RegionCheck parameterPath=1 parameterIndex=2 regionName="Region 001"
set_point section=conditions groupPath=4/1 itemIndex=@RegionCheck parameterPath=1 parameterIndex=1 pointName="Live Native River Beacon"
bind section=conditions groupPath=4/1 itemIndex=@RegionCheck parameterIndex=3 source=value value=true
edit section=conditions itemIndex=1 operation=delete
```

An existing map trigger can pass a named trigger to a custom action with a
`Trigger` parameter. This patch expects an existing global trigger `MAIN/Start`
and an existing trigger `Next Wave` visible from it. Check the action picker's
origin when the caller belongs to a library.

```text
live trigger.patch archive=Current.SC2Map windowId=123 path=MAIN/Start groupHistory=true <<EDITS
new_declaration path=MAIN kind=action_definition name=InvokeNext
member_create path=MAIN/InvokeNext kind=parameter name=Callback
declaration_set path=MAIN/InvokeNext view=parameter member=Callback field=type value=Trigger allowTypeReset=true
declaration_set path=MAIN/InvokeNext view=parameter member=Callback field=default_enabled value=false
append_action path=MAIN/InvokeNext action=builtin_default actionName="Run Trigger" useDefaults=true as=Execute
bind path=MAIN/InvokeNext itemIndex=@Execute parameterIndex=1 source=parameter name=Callback
append_action action=definition_default actionName=InvokeNext origin=Global useDefaults=true as=Call
set_trigger itemIndex=@Call parameterIndex=1 triggerName="Next Wave"
EDITS
```

On 98745 each shortcut verified ten native entries for this pattern. The
original Save generated a typed callback and the original game executed it.

Grouped declaration edits verify the original controls before and after each
native history move. The document tree's variable caption may still
display a cached value while the declaration panel already shows the restored
value. The native preset default checkboxes are independent. To move the default
from one member to another, clear the original flag and set the new one in the
same patch. The Custom Script value type enables an explicit Script Value on
each member. One group can include the type change and individual values.
Prepare the parameter's type and turn off its Default Value flag before
a grouped subtype edit. Keep the subtype as the sole declaration change on
that parameter in its group. On 98745 native history can combine consecutive
changes to the same parameter and skip the intermediate declaration state.

```text
declaration_set path=MAIN/Mode view=preset_type field=type value="Custom Script" allowTypeReset=true
declaration_set path=MAIN/Mode view=preset_value member=Ready field=script_value value=37
```

These commands can share one patch across multiple existing branches. A grouped function rename
watches both its old and new paths. Once `groupedHistory.status`
is `armed`, use Ctrl+Z in the Trigger Editor for the whole patch and Ctrl+Y to
restore it. The adapter verifies the watched graph after every history step.
A named declaration or member uses two entries, creation and naming. For Hint
Text, the adapter checks that the original Undo and Redo menu entries are stable
and restores the previously verified text through the original pane. Grouped
hint edits require both values to fit the single-line limit and have distinct
tree labels. An empty value and the literal `(None)` share a tree label.
A Wait or Periodic Event inserted at its original default duration contributes
one creation entry. Other durations also contribute a Modify Parameters entry.
Changing the Grammar Text default setting uses the original Modify Elements
entry. Changing custom source uses a verified restoration in the same pane.
When both change, the adapter checks the intermediate grammar and watched
callers. Replacing nonempty Custom Script code uses two native Modify Elements
entries with an empty source checkpoint in between. The native implementation
flag is a separate entry. The history cursor counts verified steps, while `patch.completed` counts script lines.
`live.trigger.patch_history` reports the verified cursor and last result.

```text
live trigger.patch archive=Current.SC2Map windowId=123 path="MAIN/Start" groupHistory=true <<EDITS
new_declaration path=FUNCTIONS kind=function name=ComputeReward
append_condition conditionName=And category=Logic useDefaults=true
bind section=conditions itemIndex=1 parameterIndex=2 source=preset name="=="
bind section=conditions itemIndex=1 parameterIndex=1 source=value value=37
EDITS
```

This example expects an existing numeric Comparison at condition index 1. On
98745, one Ctrl+Z removed the new function and And, restored the Comparison's
operator and left operand, and preserved a prior unsaved right operand. One
Ctrl+Y restored all four commands in the same open document. Each shortcut
verified five native history entries.
Another 98745 check switched an existing function Return from `True` to `False`
and appended an And in a different trigger. One Ctrl+Z and one Ctrl+Y verified
both changes in the open map.
Another packet renamed an existing function and its parameter, then changed an
argument inside the function call from 37 to 41. Each shortcut verified all
three native entries and restored the corresponding labels and argument value.
On 98745, a patch changed Hint Text to `123`, appended Skip Remaining Actions
and cleared the hint. The patch also included an unchanged Hint Text line.
Each shortcut verified three steps, including both Hint Text changes, and
preserved the saved archive.
A separate Grammar Text patch switched the original default setting twice,
revised the custom source and inserted an action. Each shortcut verified five
steps. The existing call retained its argument value and displayed the
corresponding grammar at each endpoint.
Another patch inserted two Wait actions and two Periodic Events, then revised
one new Wait through its alias. Each shortcut verified seven native entries.
The earlier action and event lists returned exactly on Undo.
An Integer/Real patch left two already-current values alone and edited two
literal parameters. Each shortcut verified two native history entries.
A reference patch bound a function Return to its local parameter and updated
an existing call by binding a global variable, binding a function and setting
its nested argument. Both shortcuts verified four entries. The function binding
continued to require validation before Save.
A separate Custom Script patch replaced the active multi-line source, changed
its implementation flag and added a Wait to an independent trigger. The tested
package used four native history entries. The same package also passed with
the definition's unique direct caller as the watched trigger. When the original
tree retained a caption from the other implementation mode, the adapter
verified the exact alternate caption and caller against the original View
Usage list before moving through history.

The binding lives in the same MCP session and document. Other editor input or
an intervening command can release it. Keep focus in the Trigger Editor's tree
when using the shortcuts. After a mismatch, inspect the reported cursor and
current graph. A native step may already have run before an unsuccessful
readback. `action=stop` restores the ordinary keyboard behavior.

## Bounded native acceptance

An owned original Editor 5.0.17.98310 applied five edits across a trigger and
function: two nested argument values, one appended Wait, its later duration edit
through an alias and a local initializer. A deliberately unavailable observation
stopped after the first acknowledged edit. Another client continued from the
journal. An insertion receipt integration defect was then recovered by proving
the already-created Wait, with zero repeated insertions and one same-file Save.

The exact saved fixture was reopened and passed the original generator/compiler
with zero compiler errors. The full generated Galaxy matched its previous source
after only the requested replacements: `(7, 4)` to `(9, 6)`, initializer 5 to 8
and one `Wait(0.5, c_timeGame)` insertion. All other generated logic was identical.
Evidence is retained locally under `work/live-trigger-patch-20261114/STATE.json`;
private maps, native artifacts and logs are not source deliverables.
