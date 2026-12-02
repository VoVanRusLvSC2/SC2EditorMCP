import assert from "node:assert/strict";
import test from "node:test";
import { ComponentTransfer } from "../modules/editorLive/componentTransfer.js";
import type { EditorWindow } from "../modules/editorLive/desktop.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";

const window: EditorWindow = {
  windowId: "12", processId: 456, processStart: "789", enabled: true, acceptsFiles: true,
  title: "Data - [Current.SC2Map] - StarCraft II Editor",
};

test("native Unit removal requires a local row and submits at most one removal", async t => {
  for (const outcome of ["removed", "inherited", "lost"] as const) {
    await t.test(outcome, async () => {
      const archive = "Current.SC2Map";
      const id = "LocalScout";
      const operations: number[] = [];
      const desktop: MemoryDesktop = {
        windows: async () => [window],
        command: async (_window, operation, args) => {
          operations.push(operation);
          switch (operation) {
            case 42:
              assert.deepEqual(args, { unit: archive, value: "Unit", field: "local_catalog" });
              return {};
            case 1: return {};
            case 0: return { unitReady: true };
            case 2: return { source: outcome === "inherited" ? "Liberty.SC2Mod" : archive };
            case 40: return { selected: true, mapLocal: true };
            case 41:
              assert.deepEqual(args, { unit: id, value: "Unit", field: "remove_unit", expected: archive });
              if (outcome === "lost") throw Error("lost native acknowledgement");
              return { unitRemovalSubmitted: true };
            case 91: return { prepared: true };
            case 92: return { ready: false };
            case 93: return { viewRestored: true };
            default: throw Error(`Unexpected operation ${operation}`);
          }
        },
      };
      const transfer = new ComponentTransfer(desktop, async () => {});
      const remove = () => transfer.removeDataUnit(window, archive, async () => {}, id);
      if (outcome === "inherited") {
        await assert.rejects(remove(), /LIVE_DATA_LOCAL_UNIT_REQUIRED/);
        assert.ok(!operations.includes(41));
        return;
      }
      const result = await remove();
      assert.equal(result.status, outcome === "lost" ? "unknown" : "applied");
      assert.equal(result.retryMutation, false);
      assert.equal(operations.filter(operation => operation === 41).length, 1);
    });
  }
});
