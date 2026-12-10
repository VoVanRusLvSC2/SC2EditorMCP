# Live GUI trigger completion

The requested end state is chat authoring in the currently open Editor document,
including while its AI panel remains open, followed by native Save to that same
archive. A checkpoint, external graph replacement or automatic reopen is not a
substitute. This checklist tracks the complete request; a passing subset does not
complete the goal.

The current native workflows also include a single Map Initialization
dispatcher, inspection of nested Run Trigger calls, and worker gathering by
player and named region. The worker command has a repeatable mode that verifies
the existing action and leaves grouped history active.
[Use these tools on an open map](EDITOR_LIVE.md#start-a-mission-from-one-gui-trigger)

1. **Declarations and functions:** create and edit global/local variables,
   types, arrays, initial values, function parameters and return values. Preserve
   reference identity when renaming; detect uses before destructive changes.
   Current addition: global/local variables, function parameters, native type
   choices and return types through original controls. Native creation covers
   folders, variables, functions, triggers, action/condition/event definitions,
   preset types and records. Literal numeric/Boolean initial values and
   enabled array controls are supported. Comprehensive use checking,
   arbitrary typed initializers and by-reference signatures beyond the
   exercised Record case remain open.
   The 98745 editor created and named a native function inside an existing
   library folder. Verification accepted the library's new `*` caption
   after confirming the new declaration and the preserved original tree.
   Inside the same library, a mixed patch changed the function return from
   31 to 37, reordered two conditions, changed the Comparison preset from
   equality to inequality, and changed its numeric operand from 9 to 37.
   One Ctrl+Z and one Ctrl+Y verified all four entries. Original Save wrote
   the same map and emitted both the updated function and Comparison in
   Galaxy. Repeating the package with the native current-type Integer binding
   for the final operand also verified four history steps in each direction
   followed by Save. All four archived Data files matched the original bytes.
   One `live.trigger.create` call with structured trigger and definition
   inputs imported a complete Map Initialization trigger, a Boolean
   condition, and an Integer function into the open map. Native re-export
   matched the generated library. Original Save emitted both definitions
   and the action's function call in Galaxy. All four Data files matched.
   A definitions-only request also imported and saved a Condition and a
   Function in a new library with no Trigger element.
   One Ctrl+Z removed the newly imported library, and one Ctrl+Y restored
   it. The original Editor re-export matched the full library graph after
   redo. Saving after redo persisted the new library in `Triggers`, but
   `MapScript.galaxy` and the English `TriggerStrings.txt` remained byte
   identical to the archive before import. Additional tests produced the
   same result without re-export, with File > Save directly from Triggers,
   and after opening and closing View Script before that Save. All four
   Data files matched. When saving a dirty Trigger document, MCP checks newly
   persisted executable libraries for their Galaxy initializer and English
   library name. The Save receipt reports `triggerArtifacts.status: incomplete`
   when a readable component lacks a marker, and `unavailable` when the required
   archive data cannot be read. An incomplete receipt means the archive contains
   the editable library and still needs regenerated output. The check covers
   these library markers and does not compile the map.
   With `live.trigger.create groupHistory=true`, one Ctrl+Z passed through to
   the original Undo and one Ctrl+Y restored the exact verified library
   through native Import Library. The native re-export confirmed its full
   graph, and both steps preserved the existing roots. Original Save then
   wrote the generated trigger, condition, function, function call, and
   English name into the same archive. The Save receipt verified both
   library markers and all four Data files matched the original bytes.
   The 98745 test created a Record variable and passed it to two custom
   actions. The native Use Reference option was off on one formal and on
   the other. Original Save generated a structref formal and the same
   global Record argument for both calls. All four archived Data files
   were byte-identical.
   The 98745 test created a custom action with a Trigger parameter, bound
   the parameter to its Run Trigger action, and passed an existing library
   trigger from a global Map Initialization trigger. Each keyboard shortcut
   verified ten native entries. Original Save generated a typed Galaxy call
   and preserved all four archived Data files. In the original game the
   callback set player 1 vespene to 137 after its 3.5-second Wait.
   The native action picker offered the global definition to the map trigger.
   A trigger inside the imported library had no matching Global action in
   its picker.
   Native Rename now supports global/local/parameter declarations and functions;
   it preserves the native object and reports changed labels, then requires use/
   compilation validation. Complete use inventory before destructive changes
   remains open. `live.trigger.usage` now reads the original View Usage table.
   With State set to All on 98745, the table reported a saved caller and a
   caller added to the open document since Save. It returned zero rows for
   the test's unused variable and retained the document graph and archive bytes.
   `live.trigger.declaration_delete` checks this list in State All and uses the
   native Clear command on an unused leaf. The 98745 test refused removal of
   a function with a caller and grouped an unused variable's removal with a
   Wait insertion. Script and implicit references still require review.
   The same native usage list accepts a member's exact owner, view and name.
   It reported both the Return and the caller of the test function's Input
   parameter and zero uses for the test local, preset value and record field.
   `live.trigger.member_delete` uses the scoped list before issuing Clear.
   The test refused removal of the used Input parameter.
   One Ctrl+Z and one Ctrl+Y verified five native entries for removing an
   unused local, parameter, preset value and record field and adding a Wait.
   Both shortcuts preserved Input, its caller and the archive bytes.
   A separate original same-file Save removed the four exact declaration IDs
   from the archived trigger graph and preserved all four archived Data files.
   The original 98745 compiler verified the resulting map without errors.
2. **Existing graphs:** read and edit events, conditions and nested actions in
   existing systems. Preserve unrelated branches and manual changes. Existing
   nested binding/edit/move operations are implemented. A complete declarative
   desired-graph reconciliation remains open. `live.trigger.patch` now supplies
   a journalled compact command sequence, fresh guards, one process lease and
   optional same-file Save. Custom function
   bodies now use the same nested action/binding operations. Named custom action,
   event and condition definitions can be attached by exact native origin.
   The native New Event command was unavailable in the Actions group of an
   existing custom Event definition. The live library authoring path covers
   a separate typed runtime registration case.
   A repeated native picker check opened and closed the Action, Event and
   Configure Condition dialogs three times each. The watched trigger and
   archive were preserved. The same open document then passed the six-entry
   global-variable and Wait patch through both shortcuts.
   The original Action, Event and Configure Condition choosers now expose
   the operation endpoint while owned by the exact Trigger frame. In a
   cold 98745 session the Action chooser took about 13 seconds to appear
   after disabling its parent. All three native lists were read in a library
   trigger, and the original graph and archive bytes remained identical.
   The same adapter build also changed an existing library Text argument
   through its owned chooser and verified the exact new value in the editor.
   `live.trigger.custom_script` reads the original definition pane.
   `live.trigger.custom_script_set` changes Galaxy source and its native
   implementation flag. On 98745, an original same-file Save embedded a
   multi-line custom action with Cyrillic text in its existing caller and
   retained all four Data files. A separate custom Event change with an
   explicit target inserted an 11-second Periodic registration into the
   existing trigger's original Galaxy initialization block on same-file Save.
   All four archived Data files were preserved. Build 98745 also accepted the
   same direct custom event in two independent callers with explicit Trigger
   and Real parameters. Both references and intervals were set in the open
   editor before enabling Custom Script. Original Save generated registrations
   at 2.25 and 4.25 game seconds and preserved all four archived Data files.
   The original compiler reported zero errors. In the game the first caller
   set vespene to 173 at 2.375 seconds and the second set minerals to 317 at
   4.5 seconds. When Custom Script was already enabled before attachment,
   the stock picker inserted an empty script. MCP reports this as partial and
   stops the patch before the next command. Implicit receiver binding in the
   direct custom-event editor remains open.
3. **Text and localization:** names, descriptions, grammar and localized text
   references without lost keys or locales. `live.trigger.hint` and
   `live.trigger.hint_set` read, clear and replace a single-line Hint Text value
   in the original definition pane. The 98745 test saved a 166-code-unit hint
   with Cyrillic text to the original localized key and retained the definition
   ID, its caller and all four archived Data files. Grouped Hint Text history
   also passed in the same open document. `live.trigger.grammar` reads the
   definition's original text and default setting. `live.trigger.grammar_set`
   restores generated grammar or changes custom source text while preserving
   every `~parameter~` placeholder. On 98745, the original same-file Save
   retained the localized grammar, its rendered caller, and the argument value.
   All four archived Data files matched their previous bytes. The earlier
   no-parameter case also retained the hint and definition ID. On 98745 a
   two-edit Text argument patch ran through both shortcuts in a map with
   English and Russian enabled by the original Editor. Save updated the
   English value at the same Param/Value key, kept the Russian GameStrings
   table byte-identical and preserved all four archived Data files.
   On 98745, longer single-line values can have a shortened tree caption.
   The adapter reopened the original read-only parameter chooser and
   verified the complete value. A two-edit English-locale patch with
   Cyrillic, quoting and outer spaces passed both shortcuts. Original
   Save retained the complete text at the same key and kept the Russian
   table byte-identical.
   In the bilingual map, native Undo of edits made with Russian active
   restored the English text to the Russian table. Original Save confirmed
   the lost translation even after the original locale menu was used to
   reselect Russian. The Trigger patch checks the original locale menu and
   refuses that history route with a secondary locale active before any
   command in the patch. A separate direct Text module edit updated the
   original key in Russian and kept the archived English table, Triggers,
   MapScript.galaxy and all four Data files byte-identical. On 98745, a grouped
   `localized_text_set` edited the existing Russian key in the open map.
   One Ctrl+Z restored the previous full value and one Ctrl+Y reinstated
   the new value with its outer spaces and quotation marks. The archive
   bytes matched throughout. A mixed patch added a function and an And,
   changed the comparison preset and Integer operand, and edited the Russian
   value. One Ctrl+Z and one Ctrl+Y each verified six history entries and
   preserved the earlier unsaved operand. Saving the package with the stub
   function and empty And opened the original Script Compile Errors dialog.
   The archive inspection found the original hash.
   A separate configured mixed patch changed an Integer function's Return
   from 31 to 37, reordered two existing conditions, set the Comparison
   operator to equality and its left operand to 37, and updated the Russian
   Text key. One Ctrl+Z and one Ctrl+Y each verified all five history entries.
   The earlier unsaved right operand remained 9. Original Save persisted the
   configured patch in the same file. The generated Galaxy contained the
   Integer function and `37 == 9`. The exact Russian key was updated, the
   remaining Russian entries matched, and the English table and four Data
   files matched byte for byte. In a separate 98745 test, an Integer
   Comparison moved from the trigger's conditions into an empty And through
   one native Paste Elements. Ctrl+Z restored the original parent and Ctrl+Y
   restored the nested condition. The archive bytes matched throughout.
   On the same fixture, the original Editor declined Paste for two
   RegionContainsPoint conditions with placed-point and region references.
   MCP verified the unchanged source graph, history menu and clipboard,
   then released both guards. A subsequent patch reordered the original
   conditions. In a separate test, the original Condition picker inside
   the empty And offered the built-in Comparison and returned zero results
   for `Region` and `Contains Point`. The two existing calls use the native
   `RegionContainsPoint` definition, which the local function inventory
   classifies as `FlagCall`. Transfer of these direct calls remains open.
   In a separate test, the original Boolean function chooser exposed
   `Point Is In Region` for the left operand of a nested Comparison.
   Live binding selected the existing placed point and Region 001 through
   the original parameter controls, then set the right operand to True.
   Original File > Save generated
   `RegionContainsPoint(RegionFromId(3), PointFromId(1447062622)) == true`
   in the same archive. The other point retained its ID. All four archived
   Data files matched byte for byte.
   A follow-up test opened a copy of that saved archive and removed only the
   original top-level call. One Ctrl+Z restored the original row and one
   Ctrl+Y removed it again, preserving the nested Comparison and the second
   point check. Original Save retained exactly those two calls with their
   original IDs. All four archived Data files matched byte for byte. A later
   run on 5.0.17.98745 performed the complete replacement in one six-step
   grouped patch. It inserted the nested Comparison, bound the Boolean
   function, set the original region and point, compared the result with
   `True`, and deleted the original row. One Ctrl+Z restored the full original
   graph and one Ctrl+Y restored the full edited graph. Original Save persisted
   both expected Galaxy calls with the original placement IDs. All four
   archived Data files again matched byte for byte.
   `live.trigger.localized_text_key` identified the exact key of a
   native Text argument through Raw Data, returned no key for a String
   argument, and restored the original view in both cases. For a separate
   single-command patch, Save from the Trigger frame persisted the complete
   Russian value at the discovered key. All other Russian entries, the
   English table, Triggers, MapScript.galaxy and all four Data files matched
   the original archive components. A new native Text Message action and an
   English Text binding allocated a previously absent `Param/Value` key in
   the open map. The original Raw Data read preserved the history binding.
   One Ctrl+Z and one Ctrl+Y verified both native entries. The key observed
   after Ctrl+Y matched the key before Ctrl+Z. The first Save attempt stopped
   during document-state inspection and the archive hash remained unchanged.
   A second creation attempt stopped while binding the Text parameter.
   In a library trigger, the native editor appended an action and marked the
   owning library with `*`. A single Ctrl+Z and Ctrl+Y verified the original
   action lists while the archive bytes matched throughout. The subsequent
   Save opened Script Compile Errors and was unconfirmed. A separate
   attempt to read that trigger's activation state returned
   `LIVE_TRIGGER_STATE_MENU_UNAVAILABLE` before any edit.
   The native Text chooser now exposes its own request endpoint only while
   the original Trigger frame owns that chooser and its exact operation token.
   On 98745, creating and binding Text Message inside library `Live History
   Income` allocated the previously absent `Param/Value/lib_1_B3C15C72`.
   One Ctrl+Z and one Ctrl+Y verified both entries while the archive bytes
   matched. The same key returned after redo. Original Save wrote the exact
   English value to the same archive, and the generated Galaxy referenced
   that key through `StringExternal`. Other English entries, the Russian
   table, and all four Data files matched the original archive. A fresh
   98745 session opened the saved revision and read the same value and key
   from the original library action. Applying secondary translations to
   unsaved keys and changing library-local activation state still require
   end-to-end verification.
   The native binding catalog waited for the library action's preset chooser
   to close. The next Trigger read succeeded immediately and the action list
   and archive bytes matched the original.
4. **Reliable application:** fresh document/model checks, native Undo grouping
   where supported, interrupted-operation inspection/recovery and no blind
   replay. Existing transfer recovery and stale guards are retained. Complete
   cross-operation transaction/recovery coverage remains open. Numeric and
   Boolean literal bindings with a positive native acknowledgment can be
   adopted after a failed observation by rechecking the parameter and watched
   graphs. An original build 98745 test interrupted immediately after a Real
   binding from 0.25 to 0.625, then continued with one new 0.375 Wait and an
   unchanged archive. Local/parameter creation now retains a shared journal and
   native completion marker across reconnects and immutable adapter upgrades.
   Command patches now retain a shared cursor, stop on changed watched graphs,
   resume after acknowledged steps and can adopt a positively acknowledged append
   after proving its exact current insertion. Unknown commits/Saves never replay;
   generic unknown-operation resolution remains open. On 98745 a single Ctrl+Z
   and a single Ctrl+Y were verified for nested condition insertion and for a
   mixed patch containing a new function, an And, a Comparison preset and a
   numeric value. The mixed patch ran five native entries in each direction and
   retained a prior unsaved operand. The adapter checks each original action
   against the recorded graph. A separate mixed patch passed both shortcuts for
   a Boolean Return literal and an And in another trigger. Grouping further
   command kinds remains open. On Editor build 98745, one Ctrl+Z and one Ctrl+Y
   also covered two events, one condition and two actions in five native
   history entries per direction. The test exercised Map Initialization, a
   custom event call, And, If Then Else and Skip Remaining Actions. Both
   shortcuts preserved the earlier unsaved trigger and the archive bytes.
   A four-line duration patch changed an existing Wait from 0.75 to 1.25 game
   seconds and a Periodic Event from 2 to 3 seconds. Two lines specified already
   current values. One Ctrl+Z and one Ctrl+Y verified two native history entries
   per direction. A separate unchanged patch recorded zero native entries and
   released the keyboard binding.
   A separate patch inserted two Wait actions and two Periodic Events and
   revised one new Wait through its alias. Both shortcuts verified seven native
   entries. Each insertion with the Editor's default duration used one entry.
   Direct Integer and Real edits also shared a patch. The Editor verified the
   parameter types for two already-current values and kept both out of history.
   One Ctrl+Z and one Ctrl+Y verified the two changed values.
   A Comparison patch changed the operator preset and then set its left
   Integer operand through the original Any Compare dialog. Each shortcut
   verified the two native entries and preserved the right operand.
   Original Real controls retained four decimal places and rounded a fifth.
   The adapter refused that extra precision before commit, and the original
   history and graph stayed unchanged. A grouped Wait, Periodic Event and
   Real literal patch verified seven native entries each way. Original Save
   generated the exact 0.625, 0.3125, 0.8125 and 1.1875 values in Galaxy, and
   all four archived Data files stayed byte-identical.
   A global-variable patch changed an initializer, the Constant flag, the type
   and the Array flag and inserted a Wait in another trigger. One Ctrl+Z and
   one Ctrl+Y verified six original history entries each, including the values
   in the original declaration controls. A repeated initializer contributed
   zero entries and the saved archive stayed byte-identical.
   A twelve-entry patch changed two preset default flags, a record field's type
   and initializer, a second record field's two array bounds, a parameter's type
   and default value, and a Wait. Both Ctrl+Z and Ctrl+Y verified all twelve
   original entries. Setting the initializer twice added one entry. The accepted
   native steps renewed the history lease during both moves, which each took
   more than 120 seconds on this fixture. Original Save retained the preset
   default on the selected member, the record initializer 12 and bounds
   `[4][7]`, and the Real parameter's default 6.5. Galaxy generated a
   `fixed` function parameter and all four archived Data files were unchanged.
   A separate patch switched a preset through Bit Flag and Custom Script,
   selected the Base Type, set two Script Values and added a Wait. Both
   shortcuts verified seven native entries. Repeating the current Script
   Value added zero entries. Original Save retained the two values 37 and
   -17 on their original preset value IDs, the Integer Base Type, the
   Custom Script mode and all four archived Data files.
   A separate patch selected the matching subtype for an existing parameter
   and added one caller for each preset value. The original subtype list
   contained 437 entries. Both shortcuts verified five entries. Original
   Save emitted the literal arguments 37 and -17 and preserved all four Data
   files. The parameter had its Default Value off before this patch. The map
   test also confirmed that native history can combine consecutive changes
   to one parameter. The grouped subtype editor checks that the default is
   off and keeps other fields on that parameter outside the group.
   A Real and Boolean initializer patch verified the native displays `7.0`
   and `True`. Already-current `0.0` and `False` contributed zero entries.
   Both shortcuts verified four entries in the same open map.
   A String initializer patch preserved Cyrillic, surrounding spaces and the
   literal `007`. Repeating empty and already-current strings contributed
   zero entries. Both shortcuts verified three entries.
   A separate GUI call accepted two String arguments in sequence. Both
   shortcuts verified two native parameter entries. Original same-file Save
   emitted the quoted Cyrillic argument with its surrounding spaces and kept
   all four archived Data files byte-identical.
   The stock Text Message action accepted localized Text in the original
   editor. One Ctrl+Z and one Ctrl+Y verified two replacements, including
   digit-only text, Cyrillic, quotes and surrounding spaces. Original same-file
   Save retained the `Param/Value` key, the Galaxy `StringExternal` reference,
   the other English string entries and all four archived Data files.
   A separate native edit cleared the same argument to an empty Text literal,
   and native Undo restored the previous localized value.
   A separate patch switched a global variable to Game Link, selected its
   Accumulator subtype and added a Wait. Both shortcuts verified three entries.
   A function patch changed Use Reference, the parameter default flag and its
   return type, and inserted a Wait in another trigger. Each shortcut verified
   four native entries and restored the original declaration controls. A
   repeated option contributed zero entries. The option readback leaves the
   generated reference semantics unverified.
   A trigger state patch cleared Enabled and Initially On in the original
   editor and added a Wait to another trigger. Ctrl+Z and Ctrl+Y verified
   three native entries and both menu flags. Repeating Initially On
   contributed zero entries. The map archive stayed byte-identical.
   A separate same-file Save persisted `InitOff` and `Disabled` on two
   triggers and preserved the four archived Data files. The generated Galaxy
   initialized the first trigger as off and omitted the disabled trigger.
   At seven game seconds, the original 98745 game reported 75 vespene in the
   baseline and zero after the live flag edits.
   A Create Units action accepted Marine and an existing named map point.
   Repeating both choices contributed zero entries. One Ctrl+Z restored both
   unset parameters and one Ctrl+Y restored both choices through the original
   New Parameter entries in the same open map.
   A separate patch also replaced Marine with SCV and the point with Center.
   Each shortcut verified all four native creation and replacement entries.
   A 98745 patch filled and replaced Effect and Behavior links in two stock
   actions through their original domain-specific lists. Ctrl+Z restored both
   unset arguments, and Ctrl+Y verified all four native entries and restored
   the replacement links. Repeated links added zero entries. A wrong domain
   and a missing name were refused before committing. Original same-file Save
   emitted `AdeptDamage` and `AdeptPhaseShift` and kept all four archived Data
   files byte-identical.
   The shared native Game Link list also accepted Ability, Upgrade, Actor and
   Model in four stock actions. Actor and Model started in the original
   `No Game Link` preset and switched to Value before selecting their links.
   A repeated Actor link added zero history entries. Ctrl+Z and Ctrl+Y each
   verified four native entries. Original same-file Save emitted the four
   selected catalog IDs in Galaxy and preserved all archived Data files.
   A mixed spatial patch replaced `Entire Map` with an existing compound
   Region and `No Point` with a named Point, then selected a Model. One
   Ctrl+Z and one Ctrl+Y verified four native entries each. A repeated Region
   selection added zero entries. Original same-file Save emitted
   `RegionFromId(2)` and `PointFromId(3)`, preserved the positive and negative
   circles in the Region, and kept all four archived Data files byte-identical.
   A separate patch filled and replaced the target of Run Trigger, selected a
   named camera in Apply Camera Object and added a Wait. Both Ctrl+Z and Ctrl+Y
   verified four original entries. Repeating the current trigger and camera
   added zero entries. Save generated `TriggerExecute` with the selected
   trigger and `CameraInfoFromId` with the ID of the named camera in Objects.
   All four archived Data files stayed byte-identical.
   A placed Unit patch selected two Marines with different owners and
   positions, then kept the named second Marine. The original picker refused
   the same name and coordinates with the wrong owner before committing.
   One Ctrl+Z restored the original Triggering Unit source, and one Ctrl+Y
   restored the named Marine. Both moves verified three native entries and a
   repeated choice contributed zero. Save generated `UnitFromId(5)`, matching
   the named player-two Marine in Objects. The four Data files were unchanged.
   A reference patch used a function's own parameter, a global variable and
   a function call with a nested argument. Both shortcuts verified four native
   parameter entries and restored the exact caller and Return statement.
   A separate patch inserted an Add Behavior action, filled two previously
   unset unit arguments with native function calls, and replaced one call.
   Each shortcut verified four native entries. The original Editor recorded
   `New Parameter` for the two empty arguments and `Modify Parameters` for
   the replacement. The earlier saved actions and archive bytes were preserved.
   The original same-file Save generated the expected Galaxy call and Return.
   A separate original Editor compile completed with zero errors and the source
   archive and four Data files were preserved.
   A Custom Script patch replaced active multi-line source, switched the
   implementation mode and added a Wait to an independent trigger. Each
   shortcut verified four original native entries. A separate 98745 test also
   watched the definition's unique direct caller. Both shortcuts verified
   four entries again, including a state where the native tree retained the
   other mode's caller caption. The original View Usage confirmed the caller,
   and its nested function argument remained 17 after Redo.
   A nested graph patch reordered two actions in `Then` and deleted one. One
   Ctrl+Z restored both actions in their original order, and one Ctrl+Y
   restored the edited branch. The adjacent `Else` group and archive bytes
   matched their original state throughout.
   A cross-branch patch moved a Wait from `Else` to `Then` and added one
   action to `Else`. On 98745, the transfer restored the clipboard and used
   one Paste Elements entry. One Ctrl+Z and one Ctrl+Y each verified the
   two native entries. A move onto its current position contributed zero
   entries. The saved archive was unchanged.
   A ten-line package created a folder and all eight other supported root
   declaration kinds inside it, then added an action to the new trigger.
   One Ctrl+Z and one Ctrl+Y verified 19 native entries per direction,
   including each native creation and rename. An earlier unsaved declaration
   and the archive bytes remained unchanged.
   A separate patch created two preset values and two record fields in their
   original panes. One Ctrl+Z and one Ctrl+Y verified eight native entries in
   each direction and restored the exact names and order of all four members.
   A function member patch added a local and a parameter and renamed a global,
   local, preset value and record field. Both shortcuts verified eight native
   entries and the generated function grammar, including the temporary native
   parameter name before its rename.
   A four-line patch changed Hint Text to `123`, repeated that value, added
   Skip Remaining Actions and cleared Hint Text. Ctrl+Z and Ctrl+Y verified
   three steps each and restored the exact hint and action list. The repeated
   value contributed zero steps. The saved archive stayed byte-identical.
   A separate grammar patch switched to generated grammar, switched to custom
   grammar, added a native action and revised the custom source. Both shortcuts
   verified five steps, exact parameter source and the rendered caller with its
   retained argument value. The archive remained byte-identical.
5. **Concise authoring:** common complex systems use high-level commands which
   produce ordinary editable GUI, rather than requiring many low-level calls.
   Existing typed library creation/income recipes remain. Rich variable/function
   recipes and declarative existing-system reconciliation remain open. A compact
   `live trigger.patch <<TAG` block now edits existing systems without caller-
   supplied native hashes or repeated target arguments.

Acceptance must include nested loops, arrays, custom functions, runtime event
registration and a subsequent edit of an existing system, followed by original
Save, reopen and native compilation. The AI panel must not require manual closure,
workspace changes or advance Save. Preserve the source/user document during
development checks. Compiler acceptance and whole-map gameplay remain separate.

A 98745 native library contained two nested GUI loops, a two-dimensional array
of records and an Integer function with two parameters. Native re-export moves
the record member reference ahead of its base array indexes. The signature now
accepts that order and checks both index references in order. The already
imported library then passed `live.trigger.verify` in the same open map.

The live patch changed its existing Periodic event from 2 to 1.5 game seconds.
Original same-file Save generated both loops, the indexed member access, the
function call and the new interval. The four archived Data files stayed
byte-identical. An original Editor check reloaded, saved and reopened the same
revision privately and compiled it with zero errors. In the 98745 game, the
loop's recorded mineral totals reached 20 around 3 seconds and 30 around 4.5
seconds. The earlier 2- and 3-second income events continued to add 25, bringing
the observed total to 80 at 6.125 seconds. This fixture used the native Trigger
and Terrain windows.

A separate 98745 test opened the native AI Assistant window with a private
compatibility build of the AI Button loader. With that exact AI window as the
MCP target, the open map retained an earlier unsaved Wait while a grouped patch
created a trigger, registered Map Initialization and inserted two Wait actions
across two triggers. One Ctrl+Z and one Ctrl+Y verified seven native entries
each. The same AI window stayed open throughout both movements and original
same-file Save. The archive contained the generated trigger and its 0.5-second
Wait, and all four Data files stayed byte-identical. MCP was driven directly
over stdio. The packaged AI Button now validates the original 98310 build
and the 98745 build. The packaged loader attached and opened the AI panel
for the exact current 98745 test document.

A follow-up 98745 test targeted the AI window from the final package over
MCP stdio. A three-step patch declared a trigger, added Map Initialization
and inserted Skip Remaining Actions. One physical Ctrl+Z moved all four
native history entries to the start, and one Ctrl+Y restored all four. An
MCP Save then saved the same open archive with the panel attached. The test
verified editor history and Save without invoking a configured AI provider.

The AI-window test reproduced a native picker cleanup race during a second
Wait insertion. Native selection now releases the closed picker on the same
Trigger window before starting a new authoring dialog. A graph snapshot uses
one initial root-tree read for all of its owner selections, verifies the root
fingerprint at each selection and reads it again before accepting the snapshot.

Retained local development evidence for declaration/function work is in the isolated
`work/publication/live-gui-graph-20261114/work/declaration-*.json` and
`work/function-*.json` files. These are
bounded native observations, not a full completion certificate. No source maps,
runtime binaries or private Toolkit code belong in the source commit.

The 2026-11-14 function fixture passed same-file native Save, reopen and original
generation/compilation with zero compiler errors. Its exported function computes
`(Base * Factor) + Bonus`, using two parameters and a local initialized to 5;
an ordinary Map Initialization trigger calls it with 7 and 4 and calls a custom
action with a local variable. Compiler acceptance is not a gameplay assertion.
The native Integer parameter's Use Reference option changed in the GUI, but the
generator still emitted a value parameter; that option is not proof of reference
semantics. The original disabled array control was refused before mutation.

The subsequent native Rename fixture changed a referenced local, parameter and
called function, then passed same-file Save/reopen/original compile. Saved
`Triggers` bytes were identical; only the three existing name values changed
in the English TriggerStrings, retaining their resource keys. This establishes
reference identity for this fixture, not comprehensive use analysis of all maps.

On 98745, `new_declaration` created a Trigger and Function in an existing folder
of the same open map. `declaration_set` changed the function's return type to
Integer, `append_action` added the stock Return node, and `bind` assigned 37 to
its previously unset value. The native body displayed `General -Return 37`.
The new declaration also released the previous condition package's keyboard
binding before any grouped Undo could cross the new history entry.
In a separate private fixture, the new trigger registered Map Initialization
and waited 0.25 game seconds. Original Save retained that trigger and the
function in the same archive, and a native compile of those saved sources
reported zero compiler errors. All four archived Data files matched the fixture
before the edits byte for byte.

A separate 98745 live check created a zero-argument Integer function returning
37 and bound an existing Comparison's operand to that function by name. Native
readback confirmed the exact function and Global origin. In the same open map,
an If Then Else action accepted two Wait actions in Then. Native edit reordered
the siblings, moved one Wait to Else and deleted it there. Full graph readback
and clipboard restoration passed. The archive digest remained unchanged during
the live check.

Another 98745 fixture verified native creation of a function parameter and
local, plus numeric initializers on a new global and the local. The Return
action selected the new Integer parameter as its source. The original Save
retained the parameter in the generated signature, the local initializer and
the Return reference. The global initializer also persisted. Original native
compilation of these saved sources reported zero compiler errors. All four
archived Data files matched the original test fixture byte for byte.

In an open 98745 fixture, standalone declaration edits and native Undo were
verified for a global variable's initializer, Constant flag, type, Array flag
and Game Link subtype. The parameter editor also changed and restored the
original Use Reference checkbox. Readback used the declaration controls because
the variable's tree caption can still show its previous value after native Undo.

On 98745, native global and local Integer arrays passed the Array toggle,
one-dimensional size editing and independent size edits after expanding to two
dimensions. The global also accepted three and four dimensions. After native
Save in the same archive, the global and local declarations were
`int[6][8][3][4]` and `int[6][8]`. The displayed sizes were highest indices.
All four archived Data files matched the original fixture byte for byte.
On 98745 a single Ctrl+Z and a single Ctrl+Y also verified eleven native
entries for a mixed patch containing global and local array shape edits, a
local initializer and type change, and a Wait in another trigger. The original
controls restored both scalar variables on Undo and the Integer `[4][7]` and
Real `[5][7]` bounds on Redo. Repeating an already-current bound added no
history entry, and the saved archive stayed byte-identical.

A 98745 signature test bound an existing Comparison to a function and set the
nested call argument to 37. Native parameter and function renames preserved the
Return reference, the caller and its argument. Same-file Save generated the
renamed `Integer` signature, `return lp_score` and the call at `(37)`. Both
TriggerStrings name keys retained their original IDs. The four Data files
matched the input fixture byte for byte. This verifies the exercised call and
both declaration identities.
One Ctrl+Z and one Ctrl+Y also verified a grouped function rename, parameter
rename and nested call-argument edit in this saved fixture while it was open.
The original argument 37 returned on Undo and changed back to 41 on Redo.

A separate 98745 live check created a folder and four named children through the
original menus: a condition definition, event definition, preset type and record.
The guarded native tree confirmed their placement. A follow-up check created
preset values and record fields individually and in one command patch using
their original member panes. Same-file Save retained both preset members with
generated integer values 0 and 1 and both named Integer record fields. The
four archived Data files matched the original test fixture byte for byte.
An editing patch selected the second preset value as the default, changed a
record field to Real with initializer 2.5 and renamed a preset value and record
field. Native Save retained the preset default flag, the generated Real field,
and the original member IDs. All four archived Data files remained identical.

A follow-up 98745 test created a custom condition with a Boolean Return,
created a custom event, and added both calls to an ordinary trigger via the
original dialogs. Native Save generated `return true` in the condition, a
call inside the trigger's condition guard and a call to the custom event
from the trigger initialization function. All four archived Data files
matched the input fixture byte for byte.
An original native compile of the saved map with those calls and the later
Wait and Periodic Event timings reported zero compiler errors.

The picker reader on 98745 found the exact `Global` origins of the custom
condition and event. It also read built-in Wait and Comparison, paged a native
Event list containing 109 entries, and inspected the Conditions group inside
an If Then Else action. Original picker cancellation preserved the graph and
the archive. Ordinary action, event and nested condition insertion still
passed through the shared picker workflow.

The 98745 relay fixture imported six reusable typed definitions directly in the
current map, with a periodic custom Event and a named-signal Event. Original
re-export, Save, same-file Undo and Redo, original compilation after reopen and
the 45-vespene cap all passed. See the [Live acceptance report](LIVE_GENERATION_ACCEPTANCE.md).

A subsequent five-step command patch passed injected interruption/recovery,
same-file Save/reopen and original compilation. It changed two nested arguments
and a local initializer and added/edited one Wait through an alias. No insertion
was replayed. The complete generated Galaxy was identical outside those exact
requested changes. See [command patches](LIVE_TRIGGER_PATCH.md) for scope and
`work/live-trigger-patch-20261114/STATE.json` for private local evidence.
