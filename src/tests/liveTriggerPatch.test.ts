import test from "node:test";
import { rootTriggerRedoGraph } from "../modules/editorLive/triggerPatchHistory.js";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compileTriggerPatch,
  LiveTriggerPatches,
  observeAcknowledgedInsertion,
} from "../modules/editorLive/triggerPatch.js";
import type { LiveTriggers } from "../modules/editorLive/triggers.js";
import { withEditorLease, withEditorSequenceLease } from "../modules/editorLive/editorLease.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import { changedOwnerDirtyRoot, projectDirtyRoots, verifyUnrelated } from "../modules/editorLive/triggerPatchGraph.js";
import { planTriggerStartup as planWithStates } from "../modules/editorLive/triggerStartup.js";
import { startupBody, startupMapResolver } from "../modules/editorLive/triggerStartupInspection.js";
import { editedRowStatePaths, triggerPatchRequestSchema } from "../modules/editorLive/triggerPatchPlan.js";

function planTriggerStartup(input: Parameters<typeof planWithStates>[0], graph: Parameters<typeof planWithStates>[1]) {
  return planWithStates(input, graph, graph.bodies.map(({ path }) => ({ path, enabled: true, initiallyOn: true })));
}

const base = { archive: "Current.SC2Map", windowId: "1", path: "MAIN/Start" };
test("worker orders expand only the requested native parameter edits", () => {
  const plan = (script: string) => compileTriggerPatch({ ...base, script });
  const whole = plan("gather_workers");
  assert.deepEqual(whole.steps.map(s => [s.command, s.args.action]), [["append_action", "gather_workers"]]);
  assert.equal(whole.requiredRegions, undefined);
  const scoped = plan('gather_workers path=Economy/Mine groupPath=1/2 player=15 regionName="Ore Field" as=Mining');
  assert.deepEqual(scoped.requiredRegions, ["Ore Field"]);
  assert.deepEqual(scoped.steps.map(s => s.command), ["append_action", "set_region", "set_integer"]);
  assert.equal(scoped.steps[0].alias, "Mining");
  for (const step of scoped.steps) {
    assert.equal(step.args.path, "Economy/Mine");
    assert.deepEqual(step.args.groupPath, [1, 2]);
  }
  assert.deepEqual(scoped.steps.slice(1).map(s => [s.indexRef?.name, s.args.parameterIndex]), [["Mining", 1], ["Mining", 2]]);
  assert.equal(scoped.steps[2].args.value, 15);
  for (const bad of ["player=0", "player=16", "regionName=\"\"", "seconds=1"])
    assert.throws(() => plan("gather_workers " + bad));
  assert.throws(() => plan("gather_workers player=2\nset_integer itemIndex=@_workerOrder1 parameterIndex=2 value=4"), /INDEX_REFERENCE_INVALID/);
  assert.throws(() => plan(Array(33).fill("gather_workers player=2").join("\n")), /STEP_BOUND/);
});
test("a mixed row-state patch tracks the entire conditional tree only for affected owners", () => {
  const plan = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "edit section=events itemIndex=1 operation=enable",
    "edit section=actions groupPath=1/2/2/1 itemIndex=1 operation=disable",
    "edit section=actions itemIndex=1 operation=enable",
    "edit path=MAIN/Other section=conditions itemIndex=2 operation=disable",
  ].join("\n") });
  assert.deepEqual(editedRowStatePaths(plan.steps), [{ path: base.path, nested: true }, "MAIN/Other"]);
  for (const bad of ["groupPath=1/4", "groupPath=1/1/1/2", "section=conditions groupPath=1/2"])
    assert.throws(() => compileTriggerPatch({ ...base, script: "edit operation=disable itemIndex=1 " + bad }), /FLAG_BRANCH_REQUIRED/);
});

test("startup inspection preserves row positions, disabled states and unresolved map names", () => {
  const tree = [
    { handle: "1", parent: "0", depth: 0, text: "MISSION*" },
    { handle: "2", parent: "1", depth: 1, text: "Mining" },
    { handle: "3", parent: "1", depth: 1, text: "Scout" },
    { handle: "4", parent: "0", depth: 0, text: "Other" },
    { handle: "5", parent: "4", depth: 1, text: "Scout" },
  ];
  const resolve = startupMapResolver(tree);
  assert.deepEqual(resolve("mine"), { resolution: "no_map_match", path: null });
  assert.deepEqual(resolve("Scout"), { resolution: "ambiguous", path: null });
  const row = (parent: number, depth: number, text: string, enabled = true) => ({ parent, depth, text, stateImage: 0, enabled });
  const call = "Trigger - Run Mining (Ignore Conditions, Don't Wait until it finishes)";
  const info = startupBody({ path: "MISSION/Start", items: [
    row(-1, 0, "Start"), row(0, 1, "Events"), row(1, 2, "Timer"), row(1, 2, "Game - Map initialization", false),
    row(0, 1, "Conditions"), row(4, 2, "Compare"), row(0, 1, "Actions"),
    row(6, 2, "If"), row(7, 3, call), row(6, 2, call, false),
  ] }, resolve);
  assert.deepEqual(info, { mapInitializationEvents: [{ index: 2, enabled: false }], conditionCount: 1, actionCount: 2,
    directCalls: [{ index: 2, name: "Mining", enabled: false, checkConditions: false, wait: false,
      mapTarget: { resolution: "unique_map_name", path: "MISSION/Mining" } }] });
});

test("nested startup inspection uses structural branches and keeps call, conditional and predicate flags separate", () => {
  const call = "Trigger - Run Scout (Check Conditions, Wait until it finishes)";
  const row = (parent: number, depth: number, text: string, enabled = true) => ({ parent, depth, text, stateImage: 0, enabled });
  const body = { path: "Init", items: [
    row(-1, 0, "Init"), row(0, 1, "Events"), row(0, 1, "Conditions"), row(0, 1, "Actions"),
    row(3, 2, "Branch", false), row(4, 3, "If"), row(5, 4, call, false), row(4, 3, "Then"),
    row(7, 4, "Wait"), row(7, 4, call), row(4, 3, "Else"), row(10, 4, "Branch"),
    row(11, 5, "If"), row(11, 5, "Then"), row(11, 5, "Else"), row(14, 6, call, false),
    row(3, 2, "Loop"), row(16, 3, "Then"), row(17, 4, call),
  ] };
  const resolve = startupMapResolver([]);
  const found = startupBody(body, resolve, true).nestedCalls!;
  assert.deepEqual(found.map(hit => [hit.groupPath, hit.index, hit.enabled, hit.enabledByRows]), [
    [[1, 2], 2, true, false], [[1, 3, 1, 3], 1, false, false],
  ]);
  assert.deepEqual(found[1].branches.map(b => [b.branch, b.conditionalEnabled, b.conditions]),
    [["Else", false, [{ text: call, enabled: false }]], ["Else", true, []]]);
  body.items[4].enabled = true;
  assert.deepEqual(startupBody(body, resolve, true).nestedCalls?.map(hit => hit.enabledByRows), [true, false]);
  assert.equal(startupBody(body, resolve).nestedCalls, undefined);
});

test("startup plans one ordered dispatcher and moves only the selected Map Initialization events", () => {
  const row = (parent: number, depth: number, text: string) => ({ parent, depth, text, stateImage: 0, enabled: depth === 2 ? true : undefined });
  const paths = ["MAIN/Escort", "ECONOMY/Mining"];
  const input = { ...base, startupTriggers: paths, groupHistory: true, saveOnComplete: false };
  const init = "Game -Map initialization";
  const bodies = paths.map(path => ({ path, items: [row(-1, 0, path.split("/")[1]), row(0, 1, "Events"),
    row(1, 2, init), row(1, 2, "Timer -Elapsed time is 9.0 Game Time seconds"), row(1, 2, init), row(0, 1, "Actions")] }));
  const graph = { bodies, missing: [base.path], root: [row(-1, 0, "MAIN"), row(0, 1, "Escort"),
    row(-1, 0, "ECONOMY"), row(2, 1, "Mining")] };
  const plan = planTriggerStartup(input, graph)!;
  assert.ok(triggerPatchRequestSchema.safeParse(input).success);
  assert.equal(triggerPatchRequestSchema.safeParse({ ...input, script: "append_action action=wait seconds=1" }).success, false);
  assert.deepEqual(plan.paths, [base.path, ...paths]);
  assert.equal(plan.steps[0].command, "new_declaration");
  assert.equal(plan.steps.filter(s => s.command === "append_event").length, 1);
  assert.deepEqual(plan.steps.filter(s => s.command === "set_trigger").map(s => s.args.triggerName), ["Escort", "Mining"]);
  assert.deepEqual(plan.steps.filter(s => s.command === "bind").map(s => [s.args.itemIndex, s.args.name]), [[1, "Wait"], [2, "Wait"]]);
  assert.deepEqual(plan.steps.filter(s => s.command === "edit").map(s => [s.args.path, s.args.itemIndex]),
    [[paths[0], 3], [paths[0], 1], [paths[1], 3], [paths[1], 1]]);
  assert.throws(() => planTriggerStartup({ ...input, startupTriggers: [base.path] }, graph), /TARGETS_NOT_UNIQUE/);
  assert.throws(() => planTriggerStartup(input, { ...graph, bodies: bodies.slice(1) }), /TARGET_MISSING/);
  assert.throws(() => planTriggerStartup(input, { ...graph, root: [...graph.root, row(2, 1, "Escort")] }), /TARGET_AMBIGUOUS/);
  assert.throws(() => planTriggerStartup({ ...input, path: "Missing/Start" }, graph), /PARENT_NOT_UNIQUE_OR_MISSING/);
  const calls = ["Escort", "Mining"].map(name => row(4, 2, "Trigger -Run " + name + "  (Check Conditions, Wait until it finishes)"));
  const dispatch = { path: base.path, items: [row(-1, 0, "Start"), row(0, 1, "Events"), row(1, 2, init),
    row(0, 1, "Conditions"), row(0, 1, "Actions"), ...calls] };
  const ready = { ...graph, missing: [], bodies: [dispatch, ...bodies.map(b => ({ ...b, items: b.items.slice(0, 2) }))] };
  assert.equal(planTriggerStartup(input, ready), undefined);
  calls[1].enabled = false;
  assert.throws(() => planTriggerStartup(input, ready), /ROW_INACTIVE.*actions\[2\].*Mining/);
  const repaired = planTriggerStartup({ ...input, activateStartupTriggers: true }, ready)!;
  assert.deepEqual(repaired.steps.map(({ command, args }) => [command, args.operation, args.itemIndex]), [["edit", "enable", 2]]);
  calls[1].enabled = undefined;
  assert.throws(() => planTriggerStartup(input, ready), /ROW_STATE_UNAVAILABLE/);
  calls[1].enabled = true;
  dispatch.items[2].enabled = false;
  dispatch.items.push(row(1, 2, init));
  const duplicate = planTriggerStartup(input, ready)!;
  assert.deepEqual(duplicate.steps.map(({ args }) => [args.section, args.operation, args.itemIndex]), [["events", "delete", 1]]);
  dispatch.items.pop();
  dispatch.items[2].enabled = true;
  assert.throws(() => compileTriggerPatch({ ...base, script: "edit section=actions groupPath=1 itemIndex=1 operation=enable" }),
    /FLAG_BRANCH_REQUIRED/);
  const states = ready.bodies.map(({ path }) => ({ path, enabled: path !== paths[0], initiallyOn: false }));
  assert.throws(() => planWithStates(input, ready, states), /STARTUP_INACTIVE/);
  assert.throws(() => planWithStates(input, ready, []), /STARTUP_STATE_UNAVAILABLE/);
  const inactiveWorkers = bodies.map(({ path }) => ({ path, enabled: false, initiallyOn: true }));
  const build = planWithStates({ ...input, activateStartupTriggers: true }, graph, inactiveWorkers)!;
  assert.deepEqual(build.steps.slice(0, 3).map(s => s.command), ["new_declaration", "state_set", "state_set"]);
  const activation = planWithStates({ ...input, activateStartupTriggers: true }, ready, states)!;
  assert.deepEqual(activation.steps.map(s => [s.command, s.args.path, s.args.field]), [
    ["state_set", input.path, "initially_on"], ["state_set", paths[0], "enabled"],
  ]);
  assert.equal(triggerPatchRequestSchema.safeParse({ ...base, script: "edit", activateStartupTriggers: true }).success, false);
  calls[1].text = calls[1].text.replace("Check Conditions", "Ignore Conditions");
  assert.deepEqual(planTriggerStartup(input, ready)?.steps.map(s => [s.command, s.args.itemIndex, s.args.parameterIndex, s.args.name]),
    [["bind", 2, 2, "Check Conditions"]]);
  calls[1].text = calls[1].text.replace("Wait until", "Don't Wait until");
  assert.deepEqual(planTriggerStartup(input, ready)?.steps.map(s => [s.args.parameterIndex, s.args.name]),
    [[2, "Check Conditions"], [3, "Wait"]]);
  calls[1].text = calls[1].text.replace("Ignore Conditions", "Check Conditions");
  assert.deepEqual(planTriggerStartup(input, ready)?.steps.map(s => s.command), ["bind"]);
  const reversed = planTriggerStartup({ ...input, startupTriggers: [...paths].reverse() }, ready)!;
  assert.deepEqual(reversed.steps.map(s => s.command), ["bind", "edit"]);
  assert.equal(reversed.steps[0].args.itemIndex, 2);
  assert.equal(reversed.steps[1].args.operation, "up");
  assert.throws(() => planTriggerStartup({ ...input, startupTriggers: paths.slice(0, 1) }, ready), /CALL_ORDER_CONFLICT/);
  dispatch.items.push(calls[0]);
  assert.throws(() => planTriggerStartup(input, ready), /CALL_ORDER_CONFLICT/);
});
test("startup rotations and insertions use native sibling indexes after each change", () => {
  const row = (parent: number, depth: number, text: string) => ({ parent, depth, text, stateImage: 0, enabled: depth === 2 ? true : undefined });
  const names = ["A", "B", "C", "D"];
  const workers = names.map(name => ({ path: name, items: [row(-1, 0, name), row(0, 1, "Events")] }));
  for (const [initial, desired, expectedMoves] of [
    ["ABCD", "BCDA", 1], ["ABCD", "DABC", 1], ["ABCD", "DCBA", 3],
    ["BD", "ABCD", 2], ["ACD", "ABCD", 1], ["AC", "CADB", 1],
  ] as const) {
    const graph = { missing: [], root: ["Start", ...names].map(name => row(-1, 0, name)), bodies: [
      ...workers, { path: "Start", items: [row(-1, 0, "Start"), row(0, 1, "Events"), row(1, 2, "Game -Map initialization"),
        row(0, 1, "Conditions"), row(0, 1, "Actions"),
        ...[...initial].map(name => row(4, 2, `Trigger -Run ${name} (Check Conditions, Wait until it finishes)`))] },
    ] };
    const current = [...initial];
    const plan = planTriggerStartup({ ...base, path: "Start", startupTriggers: [...desired], groupHistory: true, saveOnComplete: false }, graph)!;
    let moves = 0;
    for (const step of plan.steps) {
      const from = Number(step.args.itemIndex) - 1;
      if (step.command === "set_trigger") current.push(String(step.args.triggerName));
      if (step.command === "edit" || step.command === "move") {
        const after = Number(step.args.afterIndex);
        const to = step.command === "move" ? after - Number(from < after) : from + (step.args.operation === "up" ? -1 : 1);
        current.splice(to, 0, ...current.splice(from, 1));
        moves++;
      }
    }
    assert.equal(current.join(""), desired);
    assert.equal(moves, expectedMoves, initial + " to " + desired);
  }
});

test("a grouped patch can create and address a new top-level GUI trigger", () => {
  const plan = compileTriggerPatch({
    ...base,
    path: "Start",
    groupHistory: true,
    script: "new_declaration path=/ kind=trigger name=Start\nappend_event event=periodic seconds=2",
  });
  assert.deepEqual(plan.future, ["Start"]);
  assert.deepEqual(plan.paths, ["Start"]);
  assert.equal(plan.steps[0].args.path, "/");
  assert.equal(plan.steps[1].args.path, "Start");
});
test("compact patch preflights all native schemas, aliases and future owners", () => {
  const p = compileTriggerPatch({
    ...base,
    script:
      "append_action action=wait seconds=1 as=Pause\nset_wait actionIndex=@Pause seconds=2\nbind itemIndex=last parameterIndex=1 source=value value=42 groupPath=3/2",
  });
  assert.equal(p.steps.length, 3);
  assert.equal(p.steps[1].indexRef?.name, "Pause");
  assert.deepEqual(p.steps[2].args.groupPath, [3, 2]);
  assert.equal(p.steps[2].args.section, "actions");
  assert.equal(p.steps[0].args.expectedDetailHash, undefined);
  for (const script of [
    "append_action action=wait seconds=1\nset_integer itemIndex=1 parameterIndex=1 value=bad",
    "bind itemIndex=@missing parameterIndex=1 source=value value=2",
    "append_action action=wait seconds=1 as=Pause\nappend_action action=wait seconds=1 as=Pause",
    "bind archive=Other.SC2Map itemIndex=1 parameterIndex=1 source=value value=2",
    "bind expectedDetailHash=55 itemIndex=1 parameterIndex=1 source=value value=2",
    "live document.save expectedSha256=bad",
    "append_action action=wait seconds=0.12345",
    "append_event event=periodic seconds=1.23456",
    "set_wait actionIndex=1 seconds=1.23456",
    "set_periodic eventIndex=1 seconds=1.23456",
    "set_real itemIndex=1 parameterIndex=1 value=1.23456",
  ])
    assert.throws(() => compileTriggerPatch({ ...base, script }));
  const many = Array.from({ length: 64 }, () => "append_action action=wait seconds=1").join("\n");
  assert.equal(compileTriggerPatch({ ...base, script: many }).steps.length, 64);
  assert.throws(
    () => compileTriggerPatch({ ...base, script: many + "\nappend_action action=wait seconds=1" }),
    /STEP_BOUND/,
  );
});

test("a grouped localized Text command keeps the explicit locale, key and literal whitespace", () => {
  const script = 'localized_text_set locale=ruRU key=Param/Value/BE6EE976 text="  Северный рубеж  "';
  const [step] = compileTriggerPatch({ ...base, groupHistory: true, script }).steps;
  assert.equal(step.command, "localized_text_set");
  assert.deepEqual(step.args, {
    path: base.path,
    locale: "ruRU",
    key: "Param/Value/BE6EE976",
    text: "  Северный рубеж  ",
  });
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true, script: script.replace("ruRU", "ruru") }));
  assert.throws(() => compileTriggerPatch({
    ...base, groupHistory: true, script: script.replace("Param/Value/BE6EE976", "Trigger/Name/BE6EE976"),
  }));
});

test("authoring plan can discover a Text key with exact parameter fingerprints", () => {
  const [step] = compileAuthorScript(
    "live trigger.localized_text_key archive=Current.SC2Map windowId=1 path=MAIN/Start section=actions itemIndex=1 parameterIndex=2 expectedDetailHash=123 expectedParameterHash=456",
    "plan",
  );
  assert.equal(step.tool, "live.trigger.localized_text_key");
  assert.equal(step.args.windowId, "1");
  assert.equal(step.args.parameterIndex, 2);
  assert.equal(step.args.expectedDetailHash, "123");
  assert.equal(step.args.expectedParameterHash, "456");
});

test("one authoring block carries a GUI patch without JSON or explicit hashes", () => {
  const result = compileAuthorScript(
    "live trigger.patch archive=Current.SC2Map windowId=1 path=MAIN/Start <<EDITS\nappend_action action=wait seconds=1\nEDITS",
    "stage",
  );
  assert.equal(result[0].tool, "live.trigger.patch");
  assert.equal(result[0].args.script, "append_action action=wait seconds=1");
  assert.throws(
    () =>
      compileAuthorScript(
        "live trigger.patch archive=Current.SC2Map windowId=1 path=MAIN/Start script=x",
        "plan",
      ),
    /REQUIRES_STAGE/,
  );
});

test("grouped shortcuts preflight rejects saves and commands without a qualified history step", () => {
  const [block] = compileAuthorScript(
    "live trigger.patch archive=Current.SC2Map windowId=1 path=MAIN/Start groupHistory=true <<EDITS\nappend_condition conditionName=And useDefaults=true\nEDITS",
    "stage",
  );
  assert.equal(block.args.groupHistory, true);
  const script = String(block.args.script);
  assert.equal(compileTriggerPatch({ ...base, groupHistory: true, script }).steps.length, 1);
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true, script, saveOnComplete: true }),
    /GROUP_HISTORY_REQUIRES_SUPPORTED_UNSAVED_EDITS/);
  const durations = compileTriggerPatch({ ...base, groupHistory: true,
    script: script + "\nappend_action action=wait seconds=0.0625 as=Wait\nappend_event event=periodic seconds=1.0625" });
  assert.deepEqual(durations.steps.map((step) => step.command), ["append_condition", "append_action", "append_event"]);
  assert.equal(durations.steps[1].alias, "Wait");
  assert.deepEqual(durations.steps.slice(1).map(step => step.args.seconds), [0.0625, 1.0625]);
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true,
    script: script + "\nappend_action action=wait" }));
  const graph = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "append_event event=definition_default eventName=Alarm origin=Global useDefaults=true",
    "append_action action=skip_remaining",
    "set_wait actionIndex=2 seconds=1.0625",
    "set_periodic eventIndex=1 seconds=2.1875",
    "edit operation=up section=actions itemIndex=2",
    "edit operation=delete section=actions itemIndex=1",
    "move section=actions itemIndex=1 groupPath=1/2 destinationGroupPath=1/3 afterIndex=0",
    script,
  ].join("\n") });
  assert.equal(graph.steps.length, 8);
  const numeric = compileTriggerPatch({ ...base, groupHistory: true,
    script: 'set_integer itemIndex=2 parameterIndex=1 value=57\nset_real itemIndex=1 parameterIndex=1 value=1.0625' });
  assert.deepEqual(numeric.steps.map((step) => step.args.value), [57, 1.0625]);
  const gameLink = compileTriggerPatch({ ...base, groupHistory: true,
    script: 'set_game_link itemIndex=1 parameterIndex=2 domain=Model gameLinkName="007"' });
  assert.equal(gameLink.steps[0].args.domain, "Model");
  assert.equal(gameLink.steps[0].args.gameLinkName, "007");
  const region = compileTriggerPatch({ ...base, groupHistory: true,
    script: 'set_region section=events itemIndex=1 parameterIndex=2 regionName="Live Lookout Ring"' });
  assert.equal(region.steps[0].args.section, "events");
  assert.equal(region.steps[0].args.regionName, "Live Lookout Ring");
  const targets = compileTriggerPatch({ ...base, groupHistory: true, script: [
    'set_trigger itemIndex=1 parameterIndex=1 triggerName="Next Wave"',
    'set_camera itemIndex=2 parameterIndex=1 cameraName="Camera 001"',
  ].join("\n") });
  assert.equal(targets.steps[0].args.triggerName, "Next Wave");
  assert.equal(targets.steps[1].args.cameraName, "Camera 001");
  const placed = compileTriggerPatch({ ...base, groupHistory: true, script: [
    'set_placed_unit itemIndex=1 parameterIndex=1 unitType=Marine owner=1 x=15 y=28',
    'set_placed_unit itemIndex=1 parameterIndex=1 unitType=Marine owner=2 x=73 y=52 placedName="Live Named Marine"',
  ].join("\n") });
  assert.equal(placed.steps[0].args.placedName, "");
  assert.equal(placed.steps[1].args.placedName, "Live Named Marine");
  assert.equal(placed.steps[1].args.owner, 2);
  assert.throws(() => compileTriggerPatch({ ...base,
    script: 'set_placed_unit itemIndex=1 parameterIndex=1 unitType=Marine owner=2 x=73.005 y=52' }));
  const text = compileTriggerPatch({ ...base, groupHistory: true,
    script: 'bind itemIndex=1 parameterIndex=2 source=value literalType=Text stringValue="  007  "' });
  assert.equal(text.steps[0].args.literalType, "Text");
  assert.equal(text.steps[0].args.value, "  007  ");
  const declarations = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "new_declaration kind=folder name=Package",
    "new_declaration path=MAIN/Start/Package kind=trigger name=Start",
    "new_declaration path=MAIN/Start/Package kind=variable name=Count",
    "new_declaration path=MAIN/Start/Package kind=preset_type name=Mode",
    "new_declaration path=MAIN/Start/Package kind=record name=State",
    "member_create path=MAIN/Start/Package/Mode kind=preset_value name=Paused",
    "member_create path=MAIN/Start/Package/State kind=record_field name=Count",
    "append_action path=MAIN/Start/Package/Start action=skip_remaining",
  ].join("\n") });
  assert.equal(declarations.steps.length, 8);
  assert.deepEqual(declarations.paths, ["MAIN/Start/Package/Mode", "MAIN/Start/Package/Start", "MAIN/Start/Package/State"]);
  const variableEdits = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "declaration_set path=MAIN/Count field=initial value=37",
    "declaration_set path=MAIN/Count field=array value=true allowShapeChange=true",
    "append_action action=wait seconds=2",
  ].join("\n") });
  assert.equal(variableEdits.steps[0].args.view, "variable");
  assert.deepEqual(variableEdits.paths, ["MAIN/Start"]);
  const shapedArrays = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "declaration_set path=MAIN/Count field=dimensions value=2 allowShapeChange=true",
    "declaration_set path=MAIN/Count field=size dimension=2 value=7 allowShapeChange=true",
    "declaration_set path=MAIN/Reward view=local member=Offset field=initial value=8",
    "declaration_set path=MAIN/Reward view=local member=Offset field=type value=Real allowTypeReset=true",
    "declaration_set path=MAIN/Reward view=local member=Offset field=array value=true allowShapeChange=true",
    "declaration_set path=MAIN/Reward view=local member=Offset field=dimensions value=2 allowShapeChange=true",
    "declaration_set path=MAIN/Reward view=local member=Offset field=size dimension=2 value=7 allowShapeChange=true",
  ].join("\n") });
  assert.deepEqual(shapedArrays.paths, ["MAIN/Reward"]);
  assert.equal(shapedArrays.steps[6].args.dimension, 2);
  const memberEdits = compileTriggerPatch({ ...base, groupHistory: true, script: [
    'declaration_set path=MAIN/Reward view=parameter member=Amount field=option option="Use Reference" value=true',
    "declaration_set path=MAIN/Reward view=parameter member=Amount field=default_enabled value=false",
    "declaration_set path=MAIN/Reward view=parameter member=Amount field=type value=Real allowTypeReset=true",
    "declaration_set path=MAIN/Reward view=parameter member=Amount field=default_enabled value=true",
    "declaration_set path=MAIN/Reward view=parameter member=Amount field=initial value=3.5",
    "declaration_set path=MAIN/Reward view=parameter member=Mode field=subtype value=WaveMode allowTypeReset=true",
    "declaration_set path=MAIN/Reward view=return_type field=type value=Real allowTypeReset=true",
    "declaration_set path=MAIN/Mode view=preset_value member=Ready field=default_enabled value=true",
    "declaration_set path=MAIN/State view=record_field member=Score field=initial value=37",
    "declaration_set path=MAIN/State view=record_field member=Score field=type value=Real allowTypeReset=true",
    "declaration_set path=MAIN/State view=record_field member=Score field=array value=true allowShapeChange=true",
    "declaration_set path=MAIN/State view=record_field member=Score field=dimensions value=2 allowShapeChange=true",
    "declaration_set path=MAIN/State view=record_field member=Score field=size dimension=2 value=7 allowShapeChange=true",
  ].join("\n") });
  assert.deepEqual(memberEdits.paths, ["MAIN/Mode", "MAIN/Reward", "MAIN/State"]);
  assert.deepEqual(memberEdits.steps.map(step => [step.args.view, step.args.field]), [
    ["parameter", "option"], ["parameter", "default_enabled"], ["parameter", "type"],
    ["parameter", "default_enabled"], ["parameter", "initial"], ["parameter", "subtype"], ["return_type", "type"],
    ["preset_value", "default_enabled"], ["record_field", "initial"], ["record_field", "type"],
    ["record_field", "array"], ["record_field", "dimensions"], ["record_field", "size"],
  ]);
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true, script: [
    "declaration_set path=MAIN/Reward view=parameter member=Mode field=default_enabled value=false",
    "declaration_set path=MAIN/Reward view=parameter member=Mode field=subtype value=WaveMode allowTypeReset=true",
  ].join("\n") }), /LIVE_TRIGGER_PATCH_PARAMETER_SUBTYPE_REQUIRES_SEPARATE_EDIT/);
  const preset = compileTriggerPatch({ ...base, groupHistory: true, script: [
    'declaration_set path=MAIN/Mode view=preset_type field=type value="Custom Script" allowTypeReset=true',
    'declaration_set path=MAIN/Mode view=preset_type field=base_type value=Integer allowTypeReset=true',
    "declaration_set path=MAIN/Mode view=preset_value member=Ready field=script_value value=-17",
    "declaration_rename path=MAIN/Mode view=preset_type name=WaveMode",
  ].join("\n") });
  assert.deepEqual(preset.paths, ["MAIN/Mode", "MAIN/WaveMode"]);
  assert.deepEqual(preset.future, ["MAIN/WaveMode"]);
  assert.equal(preset.steps[2].args.value, -17);
  assert.throws(() => compileTriggerPatch({ ...base, script:
    'declaration_set path=MAIN/Mode view=preset_type field=base_type value=Integer' }));
  assert.throws(() => compileTriggerPatch({ ...base, script:
    'declaration_set path=MAIN/Count view=variable field=script_value value=37' }));
  const triggerState = compileTriggerPatch({ ...base, groupHistory: true,
    script: "state_set field=initially_on value=false\nstate_set field=enabled value=false" });
  assert.deepEqual(triggerState.paths, ["MAIN/Start"]);
  assert.deepEqual(triggerState.steps.map(step => step.args.field), ["initially_on", "enabled"]);
  const mixed = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "new_declaration path=FUNCTIONS kind=function name=Mixed",
    script,
    "bind section=conditions itemIndex=1 parameterIndex=2 source=preset name=Equal",
    "bind section=conditions itemIndex=1 parameterIndex=1 source=value value=37",
  ].join("\n") });
  assert.equal(mixed.steps.length, 4);
  const removal = compileTriggerPatch({ ...base, groupHistory: true, script: 'declaration_delete path="FUNCTIONS/Unused"' });
  assert.equal(removal.steps[0].args.path, "FUNCTIONS/Unused");
  assert.throws(() => compileTriggerPatch({ ...base, script: 'declaration_delete expectedTreeHash=1' }),
    /LIVE_TRIGGER_PATCH_OWNS_TARGET_AND_GUARDS/);
  const references = compileTriggerPatch({ ...base, groupHistory: true, script: [
    'bind itemIndex=1 parameterIndex=1 source=variable name=Counter',
    'bind itemIndex=1 parameterIndex=1 source=parameter name=Amount',
    'bind itemIndex=1 parameterIndex=1 source=function name=Compute origin=Global',
  ].join("\n") });
  assert.deepEqual(references.steps.map((step) => step.args.source), ["variable", "parameter", "function"]);
  const boolean = compileTriggerPatch({ ...base, groupHistory: true,
    script: 'bind section=conditions itemIndex=1 parameterIndex=1 source=function name="Point Is In Region" type=Boolean allowTypeReset=true' });
  assert.equal(boolean.steps[0].args.allowTypeReset, true);
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true,
    script: 'bind itemIndex=1 parameterIndex=1 source=value type=Integer allowTypeReset=true value=3' }),
  /GROUP_HISTORY_REQUIRES_SUPPORTED_UNSAVED_EDITS/);
  const signature = compileTriggerPatch({ ...base, groupHistory: true, script: [
    "member_create path=FUNCTIONS/Old kind=parameter name=Amount",
    "member_create path=FUNCTIONS/Old kind=local name=Buffer",
    "declaration_rename path=FUNCTIONS/Old view=local member=Buffer name=WorkingValue",
    "declaration_rename path=FUNCTIONS/Old view=parameter member=Amount name=Score",
    "declaration_rename path=FUNCTIONS/Old view=return_type name=New",
    "bind section=conditions itemIndex=1 parameterPath=1 parameterIndex=1 source=value value=41",
  ].join("\n") });
  assert.deepEqual(signature.paths, ["FUNCTIONS/New", "FUNCTIONS/Old", "MAIN/Start"]);
  assert.deepEqual(signature.future, ["FUNCTIONS/New"]);
});

test("grouped Hint Text keeps numeric, Boolean and empty values as strings and owns its guard", () => {
  const script = ['hint_set path="FUNCTIONS/Amount" text=123', 'hint_set text=false', 'hint_set text=""'].join("\n");
  const plan = compileTriggerPatch({ ...base, groupHistory: true, script });
  assert.deepEqual(plan.paths, ["FUNCTIONS/Amount", base.path]);
  assert.deepEqual(plan.steps.map((step) => step.args.text), ["123", "false", ""]);
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true, script: 'hint_set text="" expectedHintHash=1' }),
    /LIVE_TRIGGER_PATCH_OWNS_TARGET_AND_GUARDS/);
});

test("grouped Grammar Text validates the default flag and preserves parameter markup", () => {
  const script = ['grammar_set path="FUNCTIONS/Amount" useDefault=true',
    'grammar_set path="FUNCTIONS/Amount" useDefault=false text="Check ~amount~"'].join("\n");
  const plan = compileTriggerPatch({ ...base, groupHistory: true, script });
  assert.deepEqual(plan.paths, ["FUNCTIONS/Amount"]);
  assert.deepEqual(plan.steps.map((step) => [step.args.useDefault, step.args.text]), [[true, undefined], [false, "Check ~amount~"]]);
  assert.throws(() => compileTriggerPatch({ ...base, groupHistory: true, script: 'grammar_set useDefault=true text=ignored' }));
});

test("a grouped custom script can send native multiline Galaxy and its implementation flag", () => {
  const script = `custom_script_set path=FUNCTIONS/Amount enabled=true codeLines='["// First line","Wait(0.375, c_timeGame);"]'`;
  const plan = compileTriggerPatch({ ...base, groupHistory: true, script });
  assert.equal(plan.steps[0].args.code, "// First line\nWait(0.375, c_timeGame);");
  assert.equal(plan.steps[0].args.enabled, true);
  assert.throws(() => compileTriggerPatch({ ...base, script: script + ' code=""' }), /LIVE_TRIGGER_PATCH_SCRIPT_CODE_DUPLICATE/);
});

test("a library edit accepts only its own root dirty caption", () => {
  const path = "Live Library/ECONOMY/Start";
  const step = compileTriggerPatch({ ...base, path, script: "append_action action=wait seconds=0.25" }).steps[0];
  const root = ["Live Library", "Other Library"].map(text => ({ parent: -1, depth: 0, text, stateImage: 0 }));
  const before = { root, bodies: [{ path, items: [] }], missing: [] };
  const after = { ...before, root: [{ ...root[0], text: "Live Library*" }, root[1]] };
  assert.doesNotThrow(() => verifyUnrelated(before, after, step));
  assert.equal(changedOwnerDirtyRoot(before, after, path), "Live Library");
  assert.deepEqual(projectDirtyRoots(after, new Set(["Live Library"])), before);
  const unrelated = { ...after, root: [after.root[0], { ...root[1], text: "Other Library*" }] };
  assert.throws(() => verifyUnrelated(before, unrelated, step), /UNRELATED_ROOT_CHANGED/);
  assert.throws(() => verifyUnrelated(before, { ...after, root: [{ ...after.root[0], stateImage: 1 }, root[1]] }, step),
    /UNRELATED_ROOT_CHANGED/);
});

test("insertion adoption requires an exact finite duration and retained native flags", () => {
  const items = [
    { parent: -1, depth: 0, text: "Start", stateImage: 0 },
    { parent: 0, depth: 1, text: "Actions", stateImage: 0 },
  ];
  const graph = { root: [], bodies: [{ path: base.path, items }], missing: [] };
  const step = compileTriggerPatch({ ...base, script: "append_action action=wait seconds=0.25" })
    .steps[0];
  const result = { status: "applied", nativeTreeVerified: true, parameterVerified: true };
  for (const duration of ["0.25", "0.2.5", "NaN", "0.5"]) {
    const after = {
      ...graph,
      bodies: [
        {
          path: base.path,
          items: [
            ...items,
            {
              parent: 1,
              depth: 2,
              text: "General -Wait " + duration + " Game Time seconds",
              stateImage: 0,
            },
          ],
        },
      ],
    };
    assert.equal(
      !!observeAcknowledgedInsertion(graph, after, step, step.args, result),
      duration === "0.25",
    );
  }
  const after = {
    ...graph,
    bodies: [
      {
        path: base.path,
        items: [
          { ...items[0], stateImage: 1 },
          items[1],
          { parent: 1, depth: 2, text: "General -Wait 0.25 Game Time seconds", stateImage: 0 },
        ],
      },
    ],
  };
  assert.equal(observeAcknowledgedInsertion(graph, after, step, step.args, result), undefined);
});

let serial = 0;
async function fixture(
  t: test.TestContext,
  options: {
    lost?: boolean;
    manualAt?: number;
    failSecondRead?: boolean;
    snapshotHashes?: boolean;
    validation?: boolean;
    unknownSave?: boolean;
    failSnapshotAt?: number;
    legacyAppendReceipt?: boolean;
    nativePending?: boolean;
    stoppedBind?: boolean;
    stoppedMove?: boolean;
    activeLocale?: string;
  } = {},
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-trigger-patch-")),
    archive = path.join(root, "Current.SC2Map");
  await fs.writeFile(archive, "map");
  const w = {
    windowId: "1",
    processId: 61000000 + serial++,
    processStart: String(Date.now()),
    enabled: true,
    acceptsFiles: true,
    title: `Triggers - [${archive}] - StarCraft II Editor`,
  };
  let value = 1,
    external = 0,
    snapshots = 0,
    reads = 0,
    mutations = 0,
    saves = 0,
    failed = false;
  const rows = ["Set Value"],
    calls: Array<{ name: string; args: any }> = [],
    ids = new Set<string>();
  const tr = {
    findWorkerOrder: async (_target: unknown, order: { path: string; player: number; regionName?: string }) => {
      calls.push({ name: "findWorkerOrder", args: order });
      return { itemIndex: 1, nativeLabel: `Unit -Order workers in ${order.regionName ?? "(Entire map)"} owned by player ${order.player} to gather nearby resources` };
    },
    tree: async () => ({ tree: { fingerprint: "10" } }),
    newDeclaration: async () => ({
      status: "stopped", submitted: false, mapMutation: false, reason: "LIVE_TRIGGER_DECLARATION_PARENT_CONTAINER_REQUIRED",
    }),
    mapLocales: async () => ({ active: options.activeLocale ?? "enUS", registered: ["enUS", "ruRU"] }),
    snapshot: async (a: any, _startup: boolean, _scope: unknown, hashes?: Map<string, string>) => {
      if (options.snapshotHashes) for (const path of a.paths) hashes?.set(path, String(value + 10));
      snapshots++;
      if (options.failSnapshotAt === snapshots) throw Error("lost post-edit observation");
      if (options.manualAt === snapshots) external++;
      return {
        archive,
        sha256: "a".repeat(64),
        window: w,
        graph: {
          root: [{ parent: -1, depth: 0, text: "MAIN " + external, stateImage: 0 }],
          bodies: a.paths.map((p: string) => ({
            path: p,
            items: [
              { parent: -1, depth: 0, text: "Start", stateImage: 0 },
              { parent: 0, depth: 1, text: "Actions", stateImage: 0 },
              ...rows.map((text, i) => ({
                parent: 1,
                depth: 2,
                text: i === 0 ? text + " " + value : text,
                stateImage: 0,
              })),
            ],
          })),
          missing: [],
        },
        mapMutation: false,
      };
    },
    details: async (a: any) => {
      reads++;
      calls.push({ name: "details", args: a });
      if (options.failSecondRead && reads === 2 && !failed) {
        failed = true;
        throw Error("native inspection unavailable");
      }
      return {
        items: rows.map((text, i) => ({ text, index: i + 1, hasChildren: false })),
        actions: rows.map((text, i) => ({ text, index: i + 1, hasChildren: false })),
        totalActions: rows.length,
        detailFingerprint: String(value + 10),
      };
    },
    parameters: async (a: any) => {
      assert.equal(a.source, undefined);
      assert.equal(a.value, undefined);
      calls.push({ name: "parameters", args: a });
      return {
        detailFingerprint: String(value + 10),
        parameterFingerprint: String(value + 100),
        parameters: [{ index: 1, text: "Value: " + value, hasChildren: false }],
      };
    },
    bind: async (a: any) => {
      calls.push({ name: "bind", args: a });
      assert.equal(a.expectedDetailHash, String(value + 10));
      assert.equal(a.expectedParameterHash, String(value + 100));
      if (options.stoppedBind)
        return { status: "stopped", error: 'Error: {"error":"LIVE_TRIGGER_REAL_DIALOG_CHANGED","internal":"editor state"}' };
      const previousValue = "Value: " + value;
      mutations++;
      value = a.value;
      if (options.lost) throw Error("lost native commit reply");
      if (options.nativePending)
        return {
          status: "pending_native",
          pendingId: "11111111-1111-4111-8111-111111111111",
          recovery: "Inspect original native operation",
        };
      return {
        status: options.validation ? "needs_parameters" : "applied",
        path: a.path, section: a.section, itemIndex: a.itemIndex, parameterIndex: a.parameterIndex,
        source: a.source, nativeLabel: "Value: " + value, previousValue,
        nativeBindingVerified: true, parameterGraphVerified: true,
        detailFingerprint: String(value + 10), parameterFingerprint: String(value + 100),
      };
    },
    appendAction: async (a: any) => {
      calls.push({ name: "appendAction", args: a });
      mutations++;
      rows.push("General -Wait " + a.seconds + " Game Time seconds");
      return {
        status: "applied",
        nativeTreeVerified: true,
        parameterVerified: true,
        ...(options.legacyAppendReceipt
          ? {}
          : { itemIndex: rows.length, nativeLabel: rows.at(-1) }),
      };
    },
    move: async (a: any) => {
      calls.push({ name: "move", args: a });
      assert.equal(options.stoppedMove, true);
      return { status: "stopped", phase: "paste_unavailable", nativeTreeVerified: true, clipboardRestored: true };
    },
    setWait: async (a: any) => {
      calls.push({ name: "setWait", args: a });
      const label = "General -Wait " + a.seconds + " Game Time seconds";
      if (rows[a.actionIndex - 1] === label) return { status: "already_current" };
      mutations++;
      rows[a.actionIndex - 1] = label;
      return { status: "applied", parameterVerified: true };
    },
  } as unknown as LiveTriggers;
  const doc = {
    status: async () => ({ sha256: "a".repeat(64) }),
    save: async () => {
      saves++;
      return {
        status: options.unknownSave ? "unknown" : "saved",
        saved: !options.unknownSave,
        copiesCreated: 0,
      };
    },
  };
  const make = () =>
      new LiveTriggerPatches(
        root,
        tr,
        doc as any,
        (fn) => fn(),
        () => false,
      ),
    patch = make(),
    input = { ...base, archive };
  const observe = (result: any) => {
    if (result.patchId) ids.add(result.patchId);
    return result;
  };
  t.after(async () => {
    for (const id of ids) {
      try {
        await patch.recover({
          archive: input.archive,
          windowId: input.windowId,
          patchId: id,
          action: "release",
        });
      } catch {
        // The script may have already released the patch.
      }
      await fs
        .unlink(
          path.join(
            os.tmpdir(),
            "SC2EditorToolkit-live-memory",
            "trigger-patches",
            "history",
            id + ".json",
          ),
        )
        .catch(() => {});
    }
    await patch.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    recovery: { archive, windowId: input.windowId },
    patch,
    make,
    input,
    calls,
    observe,
    counts: () => ({ mutations, saves, snapshots }),
    change: () => external++,
    changeBinding: () => value++,
    changeSibling: () => rows.push("Other Action"),
  };
}

test("reusing a verified worker order leaves the map and unrelated unsaved edits alone", async t => {
  const f = await fixture(t);
  const result = await f.patch.gatherWorkers({ ...f.input, regionName: "Ore Field", ifMissing: true, saveOnComplete: true });
  assert.equal(result.status, "already_current");
  assert.equal(result.saved, false);
  assert.equal(f.counts().mutations, 0);
  assert.equal(f.counts().saves, 0);
  const lookup = f.calls.find(call => call.name === "findWorkerOrder");
  assert.equal(lookup?.args.path, f.input.path);
  assert.equal(lookup?.args.player, 1);
  assert.equal(lookup?.args.regionName, "Ore Field");
});

test("parameter patches reuse only the current snapshot and still inspect each parameter", async t => {
  const f = await fixture(t, { snapshotHashes: true });
  const result = await f.patch.start({
    ...f.input,
    script: "bind itemIndex=1 parameterIndex=1 source=value value=7\nbind itemIndex=1 parameterIndex=1 source=value value=8",
  });
  assert.equal(result.status, "applied");
  assert.equal(f.calls.filter(c => c.name === "details").length, 0);
  assert.equal(f.calls.filter(c => c.name === "parameters").length, 2);
});

test("a patch refreshes guards, skips unchanged values, uses inserted aliases and saves once", async (t) => {
  const f = await fixture(t),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        saveOnComplete: true,
        script:
          "bind itemIndex=1 parameterIndex=1 source=value value=7\nappend_action action=wait seconds=1 as=Pause\nset_wait actionIndex=@Pause seconds=2\nset_wait actionIndex=@Pause seconds=2",
      }),
    );
  assert.equal(r.status, "applied");
  assert.equal(r.completed, 4);
  assert.equal(r.receipts[3].status, "already_current");
  assert.equal(r.pendingId, undefined);
  assert.equal(r.atomicUndo, false);
  assert.deepEqual(f.counts().mutations, 3);
  assert.equal(f.counts().saves, 1);
  assert.equal(f.calls.find((x) => x.name === "setWait")?.args.actionIndex, 2);
  const second = await f.make().recover({ ...f.recovery, patchId: r.patchId });
  assert.equal("history" in second && second.history, true);
  assert.equal(second.completed, 4);
});

test("native grouped Text edits refuse a secondary active locale before starting a mixed patch", async (t) => {
  const f = await fixture(t, { activeLocale: "ruRU" });
  await assert.rejects(f.patch.start({ ...f.input, groupHistory: true, script: [
    "append_action action=wait seconds=0.5",
    'bind itemIndex=1 parameterIndex=1 literalType=Text source=value stringValue="Рубеж"',
  ].join("\n") }), /LIVE_TRIGGER_PATCH_LOCALIZED_TEXT_HISTORY_REQUIRES_ENGLISH_OR_SINGLE_LOCALE/);
  assert.equal(f.counts().mutations, 0);
});

test("a malformed later command cannot perform the first native edit", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.patch.start({
      ...f.input,
      script: "append_action action=wait seconds=1\nset_wait actionIndex=1 seconds=-1",
    }),
  );
  assert.deepEqual(f.counts(), { mutations: 0, saves: 0, snapshots: 0 });
});

test("lost native edits are journalled across clients and never repeated", async (t) => {
  const f = await fixture(t, { lost: true }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        script:
          "bind itemIndex=1 parameterIndex=1 source=value value=7\nappend_action action=wait seconds=1",
      }),
    );
  assert.equal(r.status, "unknown");
  assert.equal(r.inflightStep, 1);
  assert.equal(f.counts().mutations, 1);
  const other = f.make(),
    check = await other.recover({ ...f.recovery, patchId: r.patchId, action: "continue" });
  assert.equal("replayAllowed" in check && check.replayAllowed, false);
  assert.equal("currentGraphMatches" in check && check.currentGraphMatches, false);
  assert.equal(f.counts().mutations, 1);
  await assert.rejects(
    other.start({ ...f.input, script: "append_action action=wait seconds=1" }),
    /PENDING_RECOVERY/,
  );
  const release = await other.recover({ ...f.recovery, patchId: r.patchId, action: "release" });
  assert.equal("unresolvedMutation" in release && release.unresolvedMutation, true);
});

test("native root Redo can move only its unique appended trigger and preserves every other relationship", () => {
  const texts = ["MISSION", "Start", "Inner", "ECONOMY", "New"];
  const root = texts.map((text, i) => ({ text, parent: [-1, 0, 1, -1, -1][i], depth: [0, 1, 2, 0, 0][i], stateImage: i }));
  const graph = { root, missing: [], bodies: [{ path: "MISSION/Start", items: [root[0]] }] };
  const moved = rootTriggerRedoGraph(graph, 4);
  assert.deepEqual(moved?.root, [root[4], root[0], { ...root[1], parent: 1 }, { ...root[2], parent: 2 }, root[3]]);
  assert.deepEqual(moved?.bodies, graph.bodies);
  assert.equal(rootTriggerRedoGraph(graph, 3), undefined);
  assert.equal(rootTriggerRedoGraph({ ...graph, root: [...root, root[1]] }, 5), undefined);
  assert.equal(rootTriggerRedoGraph({ ...graph, root: [...root, root[4]] }, 5), undefined);
});

test("a refused declaration releases the patch only after verifying the original graph", async (t) => {
  const f = await fixture(t);
  const result = f.observe(await f.patch.start({ ...f.input, script: "new_declaration kind=trigger name=NewChild" }));
  assert.equal(result.status, "stopped");
  assert.equal(result.error, "LIVE_TRIGGER_DECLARATION_PARENT_CONTAINER_REQUIRED");
  assert.equal(result.pendingId, undefined);
  assert.equal(result.inflightStep, undefined);
  assert.equal(result.completed, 0);
  assert.equal(f.counts().mutations, 0);
});

test("an unavailable Paste releases a stopped patch after verifying the original graph", async (t) => {
  const f = await fixture(t, { stoppedMove: true });
  const result = f.observe(await f.patch.start({ ...f.input, script:
    "move section=actions itemIndex=1 destinationGroupPath=1/2\nbind itemIndex=1 parameterIndex=1 source=value value=37",
  }));
  assert.equal(result.status, "stopped");
  assert.equal(result.error, "LIVE_TRIGGER_TRANSFER_PASTE_UNAVAILABLE");
  assert.equal(result.pendingId, undefined);
  assert.equal(result.inflightStep, undefined);
  assert.equal(result.completed, 0);
  assert.equal(f.counts().mutations, 0);
  assert.equal(f.calls.filter(call => call.name === "move").length, 1);
  const next = f.observe(await f.patch.start({ ...f.input, script: "bind itemIndex=1 parameterIndex=1 source=value value=37" }));
  assert.equal(next.status, "applied");
  assert.equal(f.counts().mutations, 1);
});

test("a stopped patch exposes the native error code for its exact in-flight command", async (t) => {
  const f = await fixture(t, { stoppedBind: true });
  const result = f.observe(await f.patch.start({
    ...f.input, script: "bind itemIndex=1 parameterIndex=1 source=value value=37",
  }));
  assert.equal(result.status, "stopped");
  assert.equal(result.inflightStep, 1);
  assert.deepEqual(result.operationResult, { status: "stopped", errorCode: "LIVE_TRIGGER_REAL_DIALOG_CHANGED" });
  assert.equal(f.counts().mutations, 0);
});

test("a nested native operation keeps its own recovery ID separate from the patch ID", async (t) => {
  const f = await fixture(t, { nativePending: true }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        script: "bind itemIndex=1 parameterIndex=1 source=value value=7",
      }),
    );
  assert.equal(r.status, "unknown");
  assert.equal(r.nativePendingId, "11111111-1111-4111-8111-111111111111");
  assert.notEqual(r.patchId, r.nativePendingId);
  assert.equal(r.operationResult.pendingId, r.nativePendingId);
});

test("a stopped observation resumes after the acknowledged cursor without repeating earlier writes", async (t) => {
  const f = await fixture(t, { failSecondRead: true }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        script:
          "bind itemIndex=1 parameterIndex=1 source=value value=7\nbind itemIndex=1 parameterIndex=1 source=value value=9",
      }),
    );
  assert.equal(r.status, "stopped");
  assert.equal(r.completed, 1);
  assert.equal(r.inflightStep, undefined);
  const other = f.make(),
    done = await other.recover({ ...f.recovery, patchId: r.patchId, action: "continue" });
  assert.equal(done.status, "applied");
  assert.equal(done.completed, 2);
  assert.equal(f.counts().mutations, 2);
  assert.deepEqual(
    f.calls.filter((x) => x.name === "bind").map((x) => x.args.value),
    [7, 9],
  );
});

test("manual graph changes between steps stop before the next write", async (t) => {
  const f = await fixture(t, { manualAt: 5 }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        script:
          "bind itemIndex=1 parameterIndex=1 source=value value=7\nbind itemIndex=1 parameterIndex=1 source=value value=9",
      }),
    );
  assert.equal(r.status, "stopped");
  assert.equal(r.completed, 1);
  assert.equal(f.counts().mutations, 1);
  await assert.rejects(
    f.make().recover({ ...f.recovery, patchId: r.patchId, action: "continue" }),
    /CURRENT_GRAPH_CHANGED/,
  );
});

test("an acknowledged insertion with a lost follow-up observation is adopted without replay", async (t) => {
  const f = await fixture(t, { failSnapshotAt: 4, legacyAppendReceipt: true }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        script:
          "append_action action=wait seconds=0.25 as=Pause\nset_wait actionIndex=@Pause seconds=0.5",
      }),
    );
  assert.equal(r.status, "unknown");
  assert.equal(r.completed, 0);
  assert.equal(f.counts().mutations, 1);
  const done = await f.make().recover({ ...f.recovery, patchId: r.patchId, action: "continue" });
  assert.equal(done.status, "applied");
  assert.equal(done.completed, 2);
  assert.equal(f.counts().mutations, 2);
  assert.equal(f.calls.filter((x) => x.name === "appendAction").length, 1);
});


test("recovery adopts an acknowledged scalar binding and continues from the next command", async (t) => {
  const f = await fixture(t, { failSnapshotAt: 4 });
  const result = f.observe(await f.patch.start({
    ...f.input,
    script: "bind itemIndex=1 parameterIndex=1 source=value value=7\nappend_action action=wait seconds=0.25",
  }));
  assert.equal(result.status, "unknown");
  assert.equal(result.completed, 0);
  assert.equal(f.counts().mutations, 1);

  const recovery = { ...f.recovery, patchId: result.patchId };
  const inspected = await f.make().recover({ ...recovery, action: "inspect" });
  assert.ok("replayAllowed" in inspected && "currentGraphMatches" in inspected);
  assert.equal(inspected.replayAllowed, false);
  assert.equal(inspected.currentGraphMatches, false);
  const completed = await f.make().recover({ ...recovery, action: "continue" });
  assert.equal(completed.status, "applied");
  assert.equal(completed.completed, 2);
  assert.equal(f.calls.filter(call => call.name === "bind").length, 1);
  assert.equal(f.calls.filter(call => call.name === "appendAction").length, 1);
});

test("recovery retains an acknowledged scalar binding if its value or a sibling changed again", async (t) => {
  for (const change of ["changeBinding", "changeSibling"] as const) {
    const f = await fixture(t, { failSnapshotAt: 4 });
    const result = f.observe(await f.patch.start({
      ...f.input,
      script: "bind itemIndex=1 parameterIndex=1 source=value value=7\nappend_action action=wait seconds=0.25",
    }));
    f[change]();
    const current = await f.make().recover({ ...f.recovery, patchId: result.patchId, action: "continue" });
    assert.equal(current.status, "unknown");
    assert.equal(current.completed, 0);
    assert.ok("replayAllowed" in current);
    assert.equal(current.replayAllowed, false);
    assert.equal(f.counts().mutations, 1);
  }
});

test("a collateral root edit during a successful primitive cannot be accepted as its post-state", async (t) => {
  const f = await fixture(t, { manualAt: 4 }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        script:
          "bind itemIndex=1 parameterIndex=1 source=value value=7\nappend_action action=wait seconds=1",
      }),
    );
  assert.equal(r.status, "unknown");
  assert.match(r.error, /UNRELATED_ROOT_CHANGED/);
  assert.equal(f.counts().mutations, 1);
});

test("pending validation prevents automatic Save and an unknown Save is not replayed", async (t) => {
  const f = await fixture(t, { validation: true }),
    r = f.observe(
      await f.patch.start({
        ...f.input,
        saveOnComplete: true,
        script: "bind itemIndex=1 parameterIndex=1 source=value value=7",
      }),
    );
  assert.equal(r.status, "needs_validation");
  assert.equal(f.counts().saves, 0);
  const g = await fixture(t, { unknownSave: true }),
    s = g.observe(
      await g.patch.start({
        ...g.input,
        saveOnComplete: true,
        script: "bind itemIndex=1 parameterIndex=1 source=value value=7",
      }),
    );
  assert.equal(s.status, "unknown");
  assert.equal(s.inflightKind, "save");
  await g.make().recover({ ...g.recovery, patchId: s.patchId, action: "continue" });
  assert.equal(g.counts().saves, 1);
});

test("explicit sequence leases allow serial providers but exclude outside clients and overlapping borrowers", async () => {
  const w = {
    windowId: "1",
    processId: 62000000 + serial++,
    processStart: String(Date.now()),
    enabled: true,
    acceptsFiles: true,
    title: "Triggers",
  };
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => (enter = resolve));
  const external = entered.then(() =>
    assert.rejects(
      withEditorLease(w, async () => {}),
      /LEASE_BUSY/,
    ),
  );
  await withEditorSequenceLease(w, async () => {
    enter();
    await external;
    await withEditorLease(w, async () => {});
    await withEditorLease(w, async () => {});
    let finish!: () => void;
    const first = withEditorLease(w, () => new Promise<void>((resolve) => (finish = resolve)));
    await assert.rejects(
      withEditorLease(w, async () => {}),
      /SEQUENCE_OVERLAP/,
    );
    finish();
    await first;
  });
  await withEditorLease(w, async () => {});
});
