import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { LiveDataShortcuts } from "../modules/editorLive/dataShortcuts.js";
import type { LiveDataXml } from "../modules/editorLive/dataXml.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";

test("Data keyboard events use fresh group tickets and stop when the bound group changes", async (t) => {
  const target = { archive: path.resolve("Current.SC2Map"), windowId: "810" };
  const frame = { windowId: target.windowId, title: "Data - [Current.SC2Map] - StarCraft II Editor",
    processId: 412, processStart: "15", acceptsFiles: false, enabled: true };
  const calls: string[] = [];
  const moves: string[] = [];
  let queued: "undo" | "redo" | undefined;
  let expiresDuringMove = false;
  let position = 1;
  let historyId: ReturnType<typeof randomUUID>;
  let groupId = "initial-group";
  const desktop: MemoryDesktop = {
    window: async () => frame,
    windows: async () => [frame],
    command: async (window, operation, args) => {
      assert.equal(window, frame);
      assert.equal(operation, 112);
      assert.match(args!.token!, /^[a-f0-9-]{36}$/);
      if (args!.field === "poll") {
        const action = queued;
        queued = undefined;
        if (expiresDuringMove) {
          expiresDuringMove = false;
          return { status: "inactive" };
        }
        return { status: "armed", action };
      }
      calls.push(args!.field === "arm" ? `arm:${args!.value}` : args!.field!);
      return { status: args!.field === "arm" ? "armed" : "inactive" };
    },
  };
  const data: Pick<LiveDataXml, "groupHistory" | "groupStep"> = {
    async groupHistory(input) {
      assert.deepEqual(input, target);
      historyId = randomUUID();
      return {
        ...target, processId: frame.processId, processStart: frame.processStart, status: "inspected", mode: "data_group", blocked: false,
        sha256: "a".repeat(64), historyId, mutation: false, groupId,
        undoDepth: position, redoDepth: 1 - position,
        undo: { label: "Undo Data group", enabled: position === 1, groupId },
        redo: { label: "Redo Data group", enabled: position === 0, groupId },
      };
    },
    async groupStep(direction, input) {
      assert.deepEqual(input, { ...target, historyId });
      moves.push(direction);
      if (direction === "undo") {
        expiresDuringMove = true;
        await pause(950);
      }
      position = direction === "undo" ? 0 : 1;
      return { status: direction === "undo" ? "undone" : "redone" } as Awaited<ReturnType<LiveDataXml["groupStep"]>>;
    },
  };
  const provider = new LiveDataShortcuts(process.cwd(), data, desktop);
  t.after(() => provider.close());
  const status = () => provider.configure({ ...target, action: "status" });
  const awaitStatus = async (direction: "undo" | "redo") => {
    for (let attempt = 0; attempt < 150; ++attempt) {
      const state = await status();
      if ("last" in state && state.last?.direction === direction && !("processing" in state && state.processing)) return state;
      await pause(30);
    }
    assert.fail(`Shortcut ${direction} did not finish`);
  };

  assert.equal((await provider.configure({ ...target, action: "start" })).status, "active");
  queued = "undo";
  assert.equal((await awaitStatus("undo")).last?.status, "undone");
  queued = "redo";
  assert.equal((await awaitStatus("redo")).last?.status, "redone");
  groupId = "another-group";
  queued = "undo";
  const stopped = await awaitStatus("undo");
  assert.equal(stopped.status, "inactive");
  assert.match(stopped.last?.error ?? "", /LIVE_DATA_SHORTCUT_HISTORY_CHANGED/);
  assert.deepEqual(moves, ["undo", "redo"]);
  assert.deepEqual(calls, ["arm:undo", "arm:redo", "arm:undo", "release"]);
});
