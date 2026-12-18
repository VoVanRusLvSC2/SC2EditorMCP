import test from "node:test";
import assert from "node:assert/strict";
import { readTriggerTreePages, searchTriggerTree } from "../modules/editorLive/triggerTreePages.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";
import { compileAuthorScript } from "../app/authoringScript.js";
import { compactResult } from "../app/toolResults.js";

const window = {
  windowId: "1",
  processId: 1,
  processStart: "1",
  enabled: true,
  acceptsFiles: true,
  title: "Triggers",
};
const rows = Array.from({ length: 300 }, (_, i) => ({
  handle: String(i + 1),
  parent: "0",
  depth: 0,
  text: `Trigger ${i + 1}`,
}));
function desktopFor(mode: "stable" | "changed" | "incomplete" | "duplicate") {
  const calls: Array<Record<string, string | undefined>> = [];
  const desktop: MemoryDesktop = {
    windows: async () => [window],
    command: async (_w, op, args) => {
      assert.equal(op, 50);
      calls.push(args ?? {});
      const offset = Number(args?.value),
        fingerprint = mode === "changed" && offset ? "different" : "original";
      let items = rows.slice(offset, offset + 128);
      if (mode === "incomplete" && offset) items = [];
      if (mode === "duplicate" && offset) items = [rows[0], ...items.slice(1)];
      return {
        tree: {
          id: 28,
          count: rows.length,
          total: rows.length,
          offset,
          fingerprint,
          truncated: false,
          items,
        },
      };
    },
  };
  return { desktop, calls };
}

test("large native trigger trees are assembled across guarded pages", async () => {
  const { desktop, calls } = desktopFor("stable");
  const tree = await readTriggerTreePages(desktop, window, 28);
  assert.deepEqual(tree.items, rows);
  const token = calls[0].token;
  assert.match(token!, /^[0-9a-f-]{36}$/);
  assert.ok(calls.every(call => call.token === token));
  const other = desktopFor("stable");
  await readTriggerTreePages(other.desktop, window, 28);
  assert.notEqual(other.calls[0].token, token);
  assert.deepEqual(
    calls.map((c) => c.value),
    ["0", "128", "256"],
  );
  assert.deepEqual(
    calls.map((c) => c.expected),
    ["", "original", "original"],
  );
});

test("tree search ranks exact labels, pages matches and returns only usable qualified paths", () => {
  const tree = [
    { handle: "1", parent: "0", depth: 0, text: "MISSION*" },
    { handle: "2", parent: "1", depth: 1, text: "_Start" },
    { handle: "3", parent: "1", depth: 1, text: "Start" },
    { handle: "4", parent: "0", depth: 0, text: "Bad/Folder" },
    { handle: "5", parent: "4", depth: 1, text: "Start" },
    { handle: "6", parent: "0", depth: 0, text: "Duplicate" },
    { handle: "7", parent: "6", depth: 1, text: "Start" },
    { handle: "8", parent: "0", depth: 0, text: "Duplicate" },
  ];
  const page = searchTriggerTree(tree, "START", 0, 3);
  assert.equal(page.total, 4);
  assert.deepEqual(page.items.map(row => row.path), ["MISSION/Start", null, null]);
  assert.deepEqual(searchTriggerTree(tree, "Start", 3, 10).items.map(row => row.path), ["MISSION/_Start"]);
  assert.deepEqual(searchTriggerTree(tree, "absent", 0, 1), { total: 0, items: [] });
  assert.throws(() => searchTriggerTree(tree, "Start", 5, 1), /OFFSET_OUT_OF_RANGE/);
  const compact = compactResult({ source: "dependencies", tree: page }) as Record<string, any>;
  assert.equal(compact.source, "dependencies");
  assert.deepEqual(compact.tree.items.map((row: { path: string | null }) => row.path), ["MISSION/Start", null, null]);
  const usage = { kind: "trigger_usage", source: "dependencies", path: "Liberty/Unit/Gather",
    headers: ["Name", "State"], rows: [["StartMining", "Enabled"]], state: "All", total: 1, nextOffset: null };
  assert.deepEqual(compactResult(usage), usage);
});

test("the authoring script preserves the startup references and call order in compact output", () => {
  const [step] = compileAuthorScript("live trigger.startup_inspect archive=Current.SC2Map windowId=123 offset=16 includeNested=true", "stage");
  assert.equal(step.tool, "live.trigger.startup_inspect");
  assert.equal(step.args.offset, 16);
  assert.equal(step.args.includeNested, true);
  const data = { kind: "trigger_startup_inspection", references: [{ name: "Init" }],
    localTriggers: [{ path: "Init", directCalls: [{ name: "Start" }, { name: "Mine" }] }],
    offset: 16, totalReferences: 17, nextOffset: null };
  assert.deepEqual(compactResult(data), data);
});

test("a changed revision, incomplete page or duplicate handle cannot be assembled", async () => {
  for (const mode of ["changed", "incomplete", "duplicate"] as const) {
    const { desktop } = desktopFor(mode);
    await assert.rejects(readTriggerTreePages(desktop, window, 28), /LIVE_TRIGGER_TREE_PAGE_/);
  }
});
test("custom definition detail and parameter pages bind to their actual native control", async () => {
  for (const [logical, actual] of [
    [134, 154],
    [468, 774],
  ]) {
    const calls: number[] = [];
    const desktop = {
      windows: async () => [window],
      command: async (_w: unknown, _op: number, args: any) => {
        calls.push(Number(args.unit));
        const offset = Number(args.value);
        return {
          tree: {
            id: actual,
            count: rows.length,
            total: rows.length,
            offset,
            fingerprint: "original",
            truncated: false,
            items: rows.slice(offset, offset + 128),
          },
        };
      },
    } satisfies MemoryDesktop;
    const tree = await readTriggerTreePages(desktop, window, logical);
    assert.equal(tree.id, actual);
    assert.deepEqual(calls, [logical, actual, actual]);
  }
});
test("a definition page cannot switch back to a trigger tree halfway through traversal", async () => {
  const desktop = {
    windows: async () => [window],
    command: async (_w: unknown, _op: number, args: any) => {
      const offset = Number(args.value);
      return {
        tree: {
          id: offset ? 134 : 154,
          count: rows.length,
          total: rows.length,
          offset,
          fingerprint: "same",
          truncated: false,
          items: rows.slice(offset, offset + 128),
        },
      };
    },
  } satisfies MemoryDesktop;
  await assert.rejects(readTriggerTreePages(desktop, window, 134), /PAGE_CHANGED/);
});

test("compact chat authoring preserves the tree page and its exact 64-bit fingerprint", () => {
  const fingerprint = "18160450125616126148";
  const steps = compileAuthorScript(
    `live trigger.tree archive=Current.SC2Map windowId=123 offset=128 expectedFingerprint=${fingerprint}`,
    "plan",
  );
  assert.equal(steps[0].args.expectedFingerprint, fingerprint);
  const receipt = compactResult({
    tree: {
      id: 28,
      count: 300,
      total: 300,
      offset: 128,
      fingerprint,
      truncated: true,
      items: rows.slice(128, 256),
    },
    offset: 128,
    nextOffset: 256,
  }) as Record<string, any>;
  assert.equal(receipt.tree.fingerprint, fingerprint);
  assert.equal(receipt.tree.items.length, 128);
  assert.equal(receipt.nextOffset, 256);
});
