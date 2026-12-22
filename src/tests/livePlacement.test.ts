import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LivePlacement,
  placementWriteSchema,
  placementInspectSchema,
  placementCreateSchema,
} from "../modules/live/placement.js";
import type { EditorWindow } from "../modules/live/desktop.js";
import { withEditorLease } from "../modules/live/editorLease.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import { packArchive, archiveBackendAvailable } from "../archive/archiveAdapter.js";
import { guardPlacementDeletion } from "../modules/editorLive/placementDeleteGuard.js";
import { compactResult } from "../app/mcpBatch.js";

import { createPlacementGroup } from "../modules/editorLive/placementGroup.js";
import { registerObjectTools } from "../modules/editorLive/objectTools.js";
import type { McpServer } from "@modelcontextprotocol/server";
import type { EditorLiveWorkspace } from "../modules/editorLive/workspace.js";
let pid = 930000;
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-placement-"));
  const archive = path.join(root, "Current.SC2Map");
  await fs.writeFile(archive, "unchanged saved map");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = {
    window: {
      windowId: "123",
      processId: ++pid,
      processStart: "99",
      title: `Terrain - [${archive}] - StarCraft II Editor`,
      enabled: true,
      acceptsFiles: true,
    } as EditorWindow,
    objects: [{ row: 0, key: "100", type: "Lamp", name: "Original", x: 2, y: 4 }],
    unstableAfterCommit: false,
    synchronous: false,
    waits: [] as number[],
    oversized: false,
    requests: [] as string[],
    selected: "100",
    preview: "",
    token: "",
    manual: false,
    lost: false,
    blocked: false,
    layer: "Doodads" as "Doodads" | "Units",
    invalidCoordinates: false,
    brush: "",
    catalogHash: "11111",
    nativeOwner: 1,
    nativeSnap: false,
    collateralDelete: false,
    collateralMove: false,
    calls: [] as number[],
    countReads: 0,
  };
  const item = () => state.objects.find((o) => o.key === state.selected)!;
  const fingerprint = () => JSON.stringify([item().x, item().y, item().name]);
  const reindex = () =>
    state.objects.forEach((o, i) => {
      o.row = i;
      o.key = String(100 + i);
    });
  const scene = () => ({
    layer: state.layer,
    count: state.objects.length,
    selectedKey: state.selected,
    sceneHash: state.unstableAfterCommit && state.calls.includes(36)
      ? "changing-" + state.calls.length
      : JSON.stringify(state.objects),
    preview: state.preview,
    objects: state.objects.map(({ row, key, type, name }) => ({ row, key, type, name })),
  });
  const placement = new LivePlacement(
    root,
    {
      windows: async () => [structuredClone(state.window)],
      command: async (_w, op, a = {}) => {
        state.calls.push(op);
        if (op === 37) {
          if (state.oversized) {
            state.requests.push(a.field ?? "full");
            if (a.field !== "page") throw Error("LIVE_PLACEMENT_OBJECT_SCENE_BOUND");
            const offset = Number(a.value);
            const current = scene();
            return { ...current, offset, objects: current.objects.slice(offset, offset + 128) };
          }
          if (a.field === "count") state.countReads++;
          return scene();
        }
        if (op === 43) {
          if (a.field === "list") return { listStyleRequested: true };
          return {
            layer: state.layer,
            catalogHash: state.catalogHash,
            brush: state.brush,
            total: 1,
            matches: 1,
            offset: 0,
            rows: [{ row: 7, type: "Zergling" }],
          };
        }
        if (op === 44) {
          if (a.expected !== state.catalogHash) throw Error("LIVE_PALETTE_ROW_CHANGED");
          state.brush = "Brush: " + a.field + " (Zergling)";
          return { paletteSelectionRequested: true };
        }
        if (op === 45) {
          if (a.field !== state.catalogHash) throw Error("LIVE_PALETTE_BRUSH_CHANGED");
          state.objects.unshift({ row: 0, key: "100", type: "Zergling", name: "", x: 8, y: 3 });
          reindex();
          state.window.title = state.window.title.replace(/\*?\]/, "*]");
          if (state.lost) throw Error("Reply lost after native catalog placement");
          return { placementRequested: true };
        }
        if (op === 32) {
          state.selected = a.field!;
          if (state.synchronous) return { selectionConfirmed: true, selection: item().row, type: item().type };
          return { selectionRequested: true };
        }
        if (op === 39) {
          assert.equal(a.unit, state.selected);
          assert.equal(a.expected, scene().sceneHash);
          state.objects = state.objects.filter((o) => o.key !== state.selected);
          reindex();
          state.selected = "";
          state.window.title = state.window.title.replace(/\*?\]/, "*]");
          if (state.collateralDelete && state.objects[0]) state.objects[0].x += 1;
          if (state.lost) throw Error("Reply lost after native deletion");
          return { deleteRequested: true };
        }
        if (op === 33) return { copyInvoked: true };
        if (op === 31) {
          if (a.unit === "Doodads" || a.unit === "Units") state.layer = a.unit;
          state.preview = "";
          return { selectionModeRequested: true };
        }
        if (op === 34) {
          if (a.field !== "commitPreview") {
            state.preview = `Pasting: ${item().name || item().type} (Lamp)`;
            return { pasteInvoked: true };
          }
          assert.equal(a.expected, scene().sceneHash);
          // Like the Editor's owner-data table: insertion renumbers existing rows,
          // and native paste clears the copied instance's display name.
          state.objects.unshift({ ...item(), name: "", row: 0, key: "100" });
          reindex();
          state.window.title = state.window.title.replace(/\*?\]/, "*]");
          if (state.lost) throw Error("Reply lost after native placement");
          return { placementRequested: true };
        }
        if (op === 35) {
          state.token = a.token!;
          state.window.enabled = false;
          return { status: "pending" };
        }
        assert.equal(a.token, state.token);
        if (op === 30) {
          assert.equal(a.field, "properties");
          return {
            properties: {
              fingerprint: fingerprint(),
              initial: fingerprint(),
              matches: true,
              manualInput: state.manual,
              x: state.invalidCoordinates ? "" : String(item().x),
              y: String(item().y),
              name: item().name,
              ...(state.layer === "Units"
                ? { owner: `(${state.nativeOwner}) Player ${state.nativeOwner}` }
                : {}),
            },
          };
        }
        if (op === 36) {
          const changed = item();
          if (state.collateralMove) state.objects.find(o => o !== changed)!.x += 1;
          changed.x = Number(a.unit) + (state.nativeSnap ? 0.5 : 0);
          changed.y = Number(a.field) + (state.nativeSnap ? 0.5 : 0);
          if (a.value) changed.name = a.value === "\u001f" ? "" : a.value;
          state.objects.sort((a, b) => a.name.localeCompare(b.name));
          reindex();
          state.selected = changed.key;
          state.window.enabled = true;
          state.window.title = state.window.title.replace(/\*?\]/, "*]");
          return { commitRequested: true };
        }
        if (op === 38) {
          state.window.enabled = true;
          return { cancelRequested: true };
        }
        throw Error("Unexpected native operation " + op);
      },
    },
    () => state.blocked,
    async ms => { state.waits.push(ms); },
  );
  t.after(() => placement.close());
  const target = { archive, windowId: "123" };
  const inspect = await placement.inspect(target);
  const write = { snapshotId: inspect.snapshotId, objectKey: "100", x: 12, y: 4, name: "Z lamp" };
  return { state, placement, target, write, root };
}

test("unsettled scene after a committed move stops the sequence without replay", async t => {
  const { state, placement, write } = await fixture(t);
  state.unstableAfterCommit = true;
  let chained = false;
  const result = await placement.move(write, () => { chained = true; });
  assert.equal(result.status, "unknown");
  assert.match(String(result.error), /LIVE_PLACEMENT_SCENE_NOT_SETTLED/);
  assert.equal(result.retryMutation, false);
  assert.equal(chained, false);
  assert.equal(state.calls.filter(op => op === 36).length, 1);
  assert.equal(state.objects[0].x, write.x);
});

test("only a synchronously confirmed placement skips the selection delay", async t => {
  for (const synchronous of [false, true]) {
    const { state, placement, write } = await fixture(t);
    state.synchronous = synchronous;
    state.waits.length = 0;
    await placement.move(write);
    assert.equal(state.waits.filter(ms => ms === 100).length, synchronous ? 0 : 2);
    assert.equal(state.calls.filter(op => op === 36).length, 1);
    assert.equal(state.calls.filter(op => op === 35).length, 2);
    assert.equal(state.objects[0].x, write.x);
  }
});

test("oversized placement reads reuse only the page protocol for this document revision", async t => {
  const { placement, target, state } = await fixture(t);
  state.oversized = true;
  state.objects = Array.from({ length: 129 }, (_, row) => ({
    ...state.objects[0], row, key: String(100 + row),
  }));
  const first = await placement.inspect(target);
  state.objects[128].name = "Edited";
  const second = await placement.inspect({ ...target, offset: 128 });
  assert.equal(second.objects[0].name, "Edited");
  assert.notEqual(first.sceneHash, second.sceneHash);
  assert.deepEqual(state.requests, ["full", "page", "page", "page", "page"]);
  await fs.writeFile(target.archive, "changed saved map");
  await placement.inspect(target);
  assert.deepEqual(state.requests.slice(-3), ["full", "page", "page"]);
});

test("filtered native properties stay bounded in a large placement scene", async (t) => {
  const f = await fixture(t);
  for (let index = 1; index <= 40; ++index)
    f.state.objects.push({
      row: index,
      key: String(100 + index),
      name: `Rock ${index}`,
      type: "Rock",
      x: index,
      y: 1,
    });
  await assert.rejects(
    f.placement.inspect({ ...f.target, details: true }),
    /LIVE_PLACEMENT_DETAILS_BOUND/,
  );
  const result = await f.placement.inspect({
    ...f.target,
    type: "Rock",
    name: "Rock 35",
    details: true,
    limit: 1,
  });
  assert.equal(result.count, 41);
  assert.equal(result.matchingCount, 1);
  assert.deepEqual(
    result.objects.map((row) => row.key),
    ["135"],
  );
  assert.deepEqual(Object.keys(result.details ?? {}), ["135"]);
  assert.equal(result.nextOffset, null);
  assert.equal(f.state.calls.filter((operation) => operation === 35).length, 1);
});

test("individual properties can be inspected without consuming the snapshot or mutating the scene", async (t) => {
  const { state, placement, target } = await fixture(t);
  const snapshot = await placement.inspect(target);
  const object = await placement.inspectObject({
    snapshotId: snapshot.snapshotId,
    objectKey: "100",
  });
  assert.equal(object.x, 2);
  assert.equal(object.y, 4);
  assert.equal(object.mapMutation, false);
  assert.equal(state.calls.includes(36), false);
  const moved = await placement.move({
    snapshotId: snapshot.snapshotId,
    objectKey: "100",
    x: 3,
    y: 5,
  });
  assert.equal(moved.status, "applied");
});

test("unreadable saved references refuse native Clear by default", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.placement.delete({ snapshotId: f.write.snapshotId, objectKey: "100" }),
    /LIVE_PLACEMENT_REFERENCES_UNVERIFIED/,
  );
  assert.equal(f.state.calls.includes(39), false);
});

const candidate = { layer: "Doodads" as const, type: "Lamp", x: 2, y: 4 };
const lamp = '<PlacedObjects><ObjectDoodad Id="73" Type="Lamp" Position="2,4,0"/></PlacedObjects>';

test("saved custom script, Galaxy and GUI references block even acknowledged deletions", async () => {
  for (const files of [
    { Objects: lamp, "MapScript.galaxy": "DoodadFromId(73);" },
    {
      Objects: lamp,
      Triggers: "<TriggerData><ScriptCode>DoodadFromId(73);</ScriptCode></TriggerData>",
    },
    {
      Objects: lamp,
      Triggers:
        '<TriggerData><Element Type="Param"><ValueType Type="doodad"/><ValueId Id="73"/></Element></TriggerData>',
    },
  ])
    await assert.rejects(
      guardPlacementDeletion("map", candidate, true, true, async () => files),
      /OBJECT_REFERENCED/,
    );
  const review = (dirty: boolean, type: string, script: string) =>
    guardPlacementDeletion("map", { ...candidate, type }, dirty, false, async () => ({
      Objects: lamp,
      "MapScript.galaxy": script,
    }));
  await assert.rejects(review(true, "Lamp", ""), /unsaved_edits/);
  await assert.rejects(review(false, "Rock", ""), /unresolved_identity/);
  await assert.rejects(review(false, "Lamp", "DoodadFromId(variable);"), /dynamic_ids/);
  assert.equal(
    (await review(false, "Lamp", "DoodadFromId(100);")).referenceSafety,
    "saved_literals_checked",
  );
});

test("archive readback uses the saved object ID instead of the editor row key", async (t) => {
  if (!archiveBackendAvailable()) return;
  const f = await fixture(t);
  const inputs = path.join(f.root, "inputs");
  await fs.mkdir(inputs);
  await fs.writeFile(path.join(inputs, "Objects"), lamp);
  await fs.writeFile(path.join(inputs, "MapScript.galaxy"), "DoodadFromId(73);");
  const file = path.join(f.root, "Referenced.SC2Map");
  await packArchive(inputs, file, { backup: false });
  await assert.rejects(guardPlacementDeletion(file, candidate, false, true), /OBJECT_REFERENCED/);
});

test("deletion verifies every surviving instance after row reindexing without saving the map", async (t) => {
  const f = await fixture(t);
  f.state.objects.push({ row: 1, key: "101", type: "Rock", name: "Other", x: 8, y: 7 });
  const snapshot = await f.placement.inspect(f.target),
    result = await f.placement.delete({
      snapshotId: snapshot.snapshotId,
      objectKey: "100",
      acknowledgeUncheckedReferences: true,
    });
  assert.equal(result.status, "applied");
  assert.equal(result.referenceSafety, "not_checked");
  assert.equal(
    (compactResult(result) as { referenceSafety: string }).referenceSafety,
    "not_checked",
  );
  assert.equal(f.state.calls.filter((c) => c === 39).length, 1);
  assert.equal(f.state.objects.length, 1);
  assert.equal(f.state.objects[0].name, "Other");
  assert.equal(f.state.objects[0].key, "100");
  assert.equal(
    await fs.readFile(path.join(f.root, "Current.SC2Map"), "utf8"),
    "unchanged saved map",
  );
});
test("a lost deletion reply cannot replay its consumed snapshot", async (t) => {
  const f = await fixture(t);
  f.state.lost = true;
  const args = {
      snapshotId: f.write.snapshotId,
      objectKey: "100",
      acknowledgeUncheckedReferences: true,
    },
    result = await f.placement.delete(args);
  assert.equal(result.status, "unknown");
  assert.equal(result.referenceSafety, "not_checked");
  assert.equal(f.state.objects.length, 0);
  await assert.rejects(f.placement.delete(args), /CONSUMED/);
  assert.equal(f.state.calls.filter((c) => c === 39).length, 1);
});
test("collateral property changes fail deletion verification", async (t) => {
  const f = await fixture(t);
  f.state.objects.push({ row: 1, key: "101", type: "Rock", name: "Other", x: 8, y: 7 });
  const snapshot = await f.placement.inspect(f.target);
  f.state.collateralDelete = true;
  const result = await f.placement.delete({
    snapshotId: snapshot.snapshotId,
    objectKey: "100",
    acknowledgeUncheckedReferences: true,
  });
  assert.equal(result.status, "verification_failed");
  assert.equal(f.state.calls.filter((c) => c === 39).length, 1);
});
test("stale scenes, manual properties and deletion bounds refuse before Clear", async (t) => {
  const f = await fixture(t);
  f.state.objects[0].name = "Manual";
  await assert.rejects(
    f.placement.delete({ snapshotId: f.write.snapshotId, objectKey: "100" }),
    /SCENE_CHANGED/,
  );
  const snapshot = await f.placement.inspect(f.target);
  f.state.manual = true;
  await assert.rejects(
    f.placement.delete({ snapshotId: snapshot.snapshotId, objectKey: "100" }),
    /MANUAL_PROPERTIES/,
  );
  assert.equal(f.state.calls.includes(39), false);
});
test("large-layer deletion refuses before reading properties or clearing any object", async (t) => {
  const f = await fixture(t);
  f.state.objects = Array.from({ length: 33 }, (_, i) => ({
    row: i,
    key: String(100 + i),
    type: "Lamp",
    name: "Lamp " + i,
    x: i,
    y: 4,
  }));
  const s = await f.placement.inspect(f.target),
    before = f.state.calls.length;
  await assert.rejects(
    f.placement.delete({ snapshotId: s.snapshotId, objectKey: "100" }),
    /DELETE_SCENE_BOUND/,
  );
  assert.equal(
    f.state.calls.slice(before).some((op) => op === 39 || op === 35),
    false,
  );
});
test("duplicate creates exactly one native instance, verifies position and preserves the same archive", async (t) => {
  const f = await fixture(t);
  const result = await f.placement.duplicate({ ...f.write, name: "A lamp" });
  assert.equal(result.status, "applied");
  assert.equal(result.copiesCreated, 0);
  assert.equal(result.reopensMap, false);
  assert.equal(f.state.objects.length, 2);
  assert.equal(f.state.objects[1].name, "Original");
  assert.equal(f.state.selected, f.state.objects[0].key);
  assert.deepEqual(f.state.objects[0], {
    row: 0,
    key: "100",
    type: "Lamp",
    name: "A lamp",
    x: 12,
    y: 4,
  });
  assert.equal(await fs.readFile(f.target.archive, "utf8"), "unchanged saved map");
  assert.deepEqual(await fs.readdir(f.root), ["Current.SC2Map"]);
  assert.equal(f.state.window.enabled, true);
  await assert.rejects(f.placement.duplicate(f.write), /EXPIRED_OR_CONSUMED/);
});
test("duplicate reports a partial write when moving the copy changes the original", async (t) => {
  const f = await fixture(t);
  f.state.collateralMove = true;
  type Reply = { content: { text: string }[]; isError?: boolean };
  const handlers = new Map<string, (args: typeof f.write) => Promise<Reply>>();
  registerObjectTools({
    registerTool(name: string, _schema: unknown, handler: (args: typeof f.write) => Promise<Reply>) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer, { placement: f.placement } as EditorLiveWorkspace);
  const response = await handlers.get("live.placement.duplicate")!(f.write);
  assert.equal(response.isError, true);
  const result = JSON.parse(response.content[0].text);
  assert.equal(result.status, "partial");
  assert.equal(result.retryMutation, false);
  assert.equal(f.state.objects.length, 2);
  assert.equal(f.state.objects.find(o => o.name === "Original")?.x, 3);
  assert.equal(f.state.calls.filter(op => op === 36).length, 1);
});
test("stale scene and archive guards refuse before native Copy or placement", async (t) => {
  const f = await fixture(t);
  f.state.objects[0].name = "Manual rename";
  await assert.rejects(f.placement.duplicate(f.write), /SCENE_CHANGED/);
  assert.equal(f.state.calls.includes(33), false);
  const fresh = await f.placement.inspect(f.target);
  await fs.writeFile(f.target.archive, "external save");
  await assert.rejects(
    f.placement.move({ ...f.write, snapshotId: fresh.snapshotId }),
    /ARCHIVE_CHANGED/,
  );
  assert.equal(f.state.calls.includes(36), false);
});
test("lost placement reply never duplicates again or commits coordinates", async (t) => {
  const f = await fixture(t);
  f.state.lost = true;
  const result = await f.placement.duplicate(f.write);
  assert.equal(result.status, "unknown");
  assert.equal(result.retryMutation, false);
  assert.equal(f.state.objects.length, 2);
  assert.equal(f.state.calls.filter((op) => op === 34).length, 2);
  assert.equal(f.state.calls.includes(36), false);
  await assert.rejects(f.placement.duplicate(f.write), /EXPIRED_OR_CONSUMED/);
});
test("manual properties edits are neither committed nor cancelled", async (t) => {
  const f = await fixture(t);
  f.state.manual = true;
  const result = await f.placement.move(f.write);
  assert.equal(result.status, "unknown");
  assert.equal(f.state.calls.includes(36), false);
  assert.equal(f.state.calls.includes(38), false);
  assert.equal(f.state.window.enabled, false);
});
test("shared process lease and native dialogs block live placement", async (t) => {
  const f = await fixture(t);
  await withEditorLease(f.state.window, async () => {
    await assert.rejects(f.placement.duplicate(f.write), /LEASE_BUSY/);
  });
  f.state.window.enabled = false;
  await assert.rejects(f.placement.inspect(f.target), /USER_DIALOG_PRESENT/);
  assert.equal(f.state.calls.includes(33), false);
});
test("compact placement is available and remains an explicit mutation", () => {
  const inspect = compileAuthorScript(
    "live placement.inspect archive=Current.SC2Map windowId=18446744073709551615",
    "plan",
  )[0];
  assert.equal(inspect.tool, "live.placement.inspect");
  assert.equal(placementInspectSchema.parse(inspect.args).windowId, "18446744073709551615");
  const write = compileAuthorScript(
    'live placement.duplicate snapshotId=11111111-1111-4111-8111-111111111111 objectKey=18446744073709551615 x=12 y=4 name="Edge light"',
    "stage",
  )[0];
  assert.equal(placementWriteSchema.parse(write.args).objectKey, "18446744073709551615");
  assert.throws(() =>
    compileAuthorScript("live placement.duplicate snapshotId=abc objectKey=1 x=12 y=4", "plan"),
  );
});
test("names reject control sentinels and half-grid bounds reject before native mutation", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.placement.move({ ...f.write, name: "bad\u001fname" }));
  await assert.rejects(f.placement.move({ ...f.write, x: 12.25 }));
  assert.equal(f.state.calls.includes(32), false);
});
test("clearing an instance name uses owned readback after row reindexing", async (t) => {
  const f = await fixture(t);
  const result = await f.placement.move({ ...f.write, name: "" });
  assert.equal(result.status, "applied");
  assert.equal(f.state.objects[0].name, "");
  assert.equal(f.state.objects[0].x, 12);
});
test("template-group limits refuse before creating an unpositioned sixty-fifth instance", async (t) => {
  const f = await fixture(t);
  f.state.objects = Array.from({ length: 64 }, (_, i) => ({
    row: i,
    key: String(100 + i),
    type: "Lamp",
    name: `Original ${i}`,
    x: i,
    y: 4,
  }));
  const snapshot = await f.placement.inspect(f.target);
  await assert.rejects(
    f.placement.duplicate({ ...f.write, snapshotId: snapshot.snapshotId }),
    /TEMPLATE_GROUP_BOUND/,
  );
  assert.equal(f.state.objects.length, 64);
  assert.equal(f.state.calls.includes(33), false);
});

test("group preflight checks all requested types against the complete snapshot", async (t) => {
  const f = await fixture(t);
  f.state.objects = Array.from({ length: 20 }, (_, i) => ({
    row: i,
    key: String(100 + i),
    type: "Lamp",
    name: `Original ${i}`,
    x: i,
    y: 4,
  }));
  const snapshot = await f.placement.inspect(f.target);
  assert.doesNotThrow(() =>
    f.placement.checkGroupCapacity(snapshot.snapshotId, Array(44).fill({ type: "Lamp" })),
  );
  assert.throws(
    () => f.placement.checkGroupCapacity(snapshot.snapshotId, Array(45).fill({ type: "Lamp" })),
    /TEMPLATE_GROUP_BOUND/,
  );
  assert.throws(
    () =>
      f.placement.checkGroupCapacity(snapshot.snapshotId, [{ type: "Rock", name: "Original 0" }]),
    /UNIQUE_NAME_REQUIRED/,
  );
  assert.throws(
    () =>
      f.placement.checkGroupCapacity(snapshot.snapshotId, [
        { type: "Rock", name: "New" },
        { type: "Lamp", name: "New" },
      ]),
    /UNIQUE_NAME_REQUIRED/,
  );
  assert.equal(f.state.calls.includes(33), false);
});

test("a seventeenth matching object is identified after native row reindexing", async (t) => {
  const f = await fixture(t);
  f.state.objects = Array.from({ length: 16 }, (_, i) => ({
    row: i,
    key: String(100 + i),
    type: "Lamp",
    name: `Original ${i}`,
    x: i,
    y: 4,
  }));
  const snapshot = await f.placement.inspect(f.target);
  const result = await f.placement.duplicate({ ...f.write, snapshotId: snapshot.snapshotId });
  assert.equal(result.status, "applied");
  assert.equal(f.state.objects.length, 17);
  assert.equal(f.state.objects.filter((o) => o.name === "Z lamp").length, 1);
  assert.equal(f.state.calls.filter((op) => op === 33).length, 1);
});

test("a layer switch refuses even if the native scene hash incorrectly stays the same", async (t) => {
  const f = await fixture(t);
  f.state.layer = "Units";
  await assert.rejects(f.placement.duplicate(f.write), /LAYER_CHANGED/);
  assert.equal(f.state.calls.includes(33), false);
});

test("blank native coordinates never become a verified zero or reach a coordinate commit", async (t) => {
  const f = await fixture(t);
  f.state.invalidCoordinates = true;
  const result = await f.placement.move(f.write);
  assert.equal(result.status, "unknown");
  assert.equal(f.state.calls.includes(36), false);
});

test("Units use the same guarded instance workflow after explicit layer preparation", async (t) => {
  const f = await fixture(t);
  f.state.objects[0].type = "Odin";
  await f.placement.prepare({ ...f.target, layer: "Units" });
  const scene = await f.placement.inspect(f.target);
  const result = await f.placement.duplicate({
    ...f.write,
    snapshotId: scene.snapshotId,
    name: "Second Odin",
  });
  assert.equal(result.status, "applied");
  assert.ok("layer" in result && "countAfter" in result);
  assert.equal(result.layer, "Units");
  assert.equal(result.countAfter, 2);
  assert.equal(f.state.objects[0].type, "Odin");
});

test("native catalog creates a type absent from the scene and verifies explicit Unit owner", async (t) => {
  const f = await fixture(t);
  await f.placement.prepare({ ...f.target, layer: "Units" });
  const scene = await f.placement.inspect(f.target);
  const catalog = await f.placement.catalog({ snapshotId: scene.snapshotId, query: "Zergling" });
  const result = await f.placement.create({
    snapshotId: scene.snapshotId,
    catalogHash: catalog.catalogHash,
    catalogRow: 7,
    type: "Zergling",
    expectedId: "Zergling",
    owner: 1,
    x: 6,
    y: 26,
    name: "New Zergling",
  });
  assert.equal(result.status, "applied");
  assert.ok("after" in result);
  assert.equal(result.nativeCatalogId, "Zergling");
  assert.equal(result.after.owner, 1);
  assert.equal(result.after.x, 6);
  assert.equal(result.after.y, 26);
  assert.equal(f.state.objects.length, 2);
  assert.equal(f.state.calls.filter((op) => op === 45).length, 1);
  assert.ok(f.state.countReads >= 1);
  assert.ok(!("objects" in result.scene));
});

test("lost catalog creation never repeats the brush click or positions an arbitrary existing Unit", async (t) => {
  const f = await fixture(t);
  await f.placement.prepare({ ...f.target, layer: "Units" });
  const scene = await f.placement.inspect(f.target);
  f.state.lost = true;
  const args = {
    snapshotId: scene.snapshotId,
    catalogHash: "11111",
    catalogRow: 7,
    type: "Zergling",
    owner: 1,
    x: 6,
    y: 26,
    name: "New Zergling",
  };
  const result = await f.placement.create(args);
  assert.equal(result.status, "unknown");
  assert.equal(f.state.objects.length, 2);
  assert.equal(f.state.calls.filter((op) => op === 45).length, 1);
  assert.equal(f.state.calls.includes(36), false);
  await assert.rejects(f.placement.create(args), /EXPIRED_OR_CONSUMED/);
});

test("stale catalogs and missing explicit Unit owners refuse before creation", async (t) => {
  const f = await fixture(t);
  await f.placement.prepare({ ...f.target, layer: "Units" });
  const scene = await f.placement.inspect(f.target);
  const args = {
    snapshotId: scene.snapshotId,
    catalogHash: "11111",
    catalogRow: 7,
    type: "Zergling",
    x: 6,
    y: 26,
    name: "New Zergling",
  };
  await assert.rejects(f.placement.create(args), /UNIT_OWNER_REQUIRED/);
  const fresh = await f.placement.inspect(f.target);
  f.state.catalogHash = "22222";
  await assert.rejects(
    f.placement.create({ ...args, snapshotId: fresh.snapshotId, owner: 1 }),
    /PALETTE_ROW_CHANGED/,
  );
  assert.equal(f.state.calls.includes(45), false);
});

test("a created Unit with the wrong native owner stays partial and is not moved or recreated", async (t) => {
  const f = await fixture(t);
  await f.placement.prepare({ ...f.target, layer: "Units" });
  const scene = await f.placement.inspect(f.target);
  f.state.nativeOwner = 2;
  const result = await f.placement.create({
    snapshotId: scene.snapshotId,
    catalogHash: "11111",
    catalogRow: 7,
    type: "Zergling",
    owner: 1,
    x: 6,
    y: 26,
    name: "New Zergling",
  });
  assert.equal(result.status, "partial");
  assert.match(result.error ?? "", /OWNER_MISMATCH/);
  assert.equal(f.state.calls.filter((op) => op === 45).length, 1);
  assert.equal(f.state.calls.includes(36), false);
});

test("native footprint adjustment is reported as failed exact verification without recreating the object", async (t) => {
  const f = await fixture(t);
  f.state.nativeSnap = true;
  const scene = await f.placement.inspect(f.target);
  const result = await f.placement.create({
    snapshotId: scene.snapshotId,
    catalogHash: "11111",
    catalogRow: 7,
    type: "Zergling",
    x: 6,
    y: 26,
    name: "Native snapped object",
  });
  assert.equal(result.status, "verification_failed");
  assert.ok("after" in result);
  assert.equal(result.after.x, 6.5);
  assert.equal(result.after.y, 26.5);
  assert.equal(f.state.calls.filter((op) => op === 45).length, 1);
  assert.equal(f.state.calls.filter((op) => op === 36).length, 1);
});

test("a matching display name with a different native catalog ID refuses before creation", async (t) => {
  const f = await fixture(t);
  const scene = await f.placement.inspect(f.target);
  await assert.rejects(
    f.placement.create({
      snapshotId: scene.snapshotId,
      catalogHash: "11111",
      catalogRow: 7,
      type: "Zergling",
      expectedId: "OtherUnit",
      x: 6,
      y: 26,
      name: "Wrong ID",
    }),
    /CATALOG_ID_MISMATCH/,
  );
  assert.equal(f.state.calls.includes(45), false);
  assert.equal(f.state.objects.length, 1);
});

test("compact catalog creation preserves full 64-bit palette guards and numeric-looking IDs", () => {
  const command = compileAuthorScript(
    'live placement.create snapshotId=11111111-1111-4111-8111-111111111111 catalogRow=2418 catalogHash=7137699931910175889 type=Zergling expectedId=1234 owner=1 x=6 y=26 name="Native unit"',
    "stage",
  )[0];
  const args = placementCreateSchema.parse(command.args);
  assert.equal(args.catalogHash, "7137699931910175889");
  assert.equal(args.expectedId, "1234");
});

test("two catalog placements retain one dirty marker through native row reordering", async (t) => {
  const { placement, state, target } = await fixture(t);
  const unit = { type: "Zergling", expectedId: "Zergling" };
  const group = await createPlacementGroup(placement, {
    ...target,
    layer: "Units",
    owner: 1,
    objects: [
      { ...unit, x: 6, y: 26, name: "Scout" },
      { ...unit, x: 8, y: 27, name: "Guard" },
    ],
  });
  assert.equal(group.status, "applied");
  assert.equal(state.calls.filter((op) => op === 45).length, 2);
  assert.deepEqual(
    state.objects.map(({ name, x, y }) => [name, x, y]),
    [
      ["Guard", 8, 27],
      ["Original", 2, 4],
      ["Scout", 6, 26],
    ],
  );
  assert.equal(await fs.readFile(target.archive, "utf8"), "unchanged saved map");
});
