import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../core/workspace.js";
import { LiveTriggers } from "../modules/editorLive/triggers.js";
import { ComponentTransfer } from "../modules/editorLive/componentTransfer.js";
import type { MemoryDesktop } from "../modules/editorLive/memoryDesktop.js";
import type { LiveRuntimeFactory } from "../modules/editorLive/runtime.js";

test("an initializing history library import keeps its original dialog token and submits once", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-library-modal-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls: number[] = [];
  const window = {
    windowId: "12",
    processId: 999992,
    processStart: "555",
    title: "Triggers - [Current.SC2Map] - StarCraft II Editor",
    enabled: true,
    acceptsFiles: true,
  };
  let observations = 0;
  const historyToken = "f79bf198-08c4-420d-a9a7-3327f801915f";
  const desktop: MemoryDesktop = {
    windows: async () => [window],
    componentDirectory: async () => root,
    command: async (_window, op, args) => {
      calls.push(op);
      assert.equal(args?.token, historyToken);
      if (op === 51) {
        assert.equal(args?.field, "library.import");
        assert.equal(args?.value, "history_replay");
        window.enabled = false;
        return { status: "pending" };
      }
      if (op === 52) {
        if (++observations < 3) throw Error("LIVE_COMPONENT_DIALOG_NOT_READY");
        return {
          fingerprint: "owned",
          initial: "owned",
          manualInput: false,
          controls: [{ id: 1, type: "Button", text: "&Open" }],
        };
      }
      if (op === 53) {
        window.enabled = true;
        return { submitted: true };
      }
      throw Error("Unexpected native command " + op);
    },
  };
  const result = await new ComponentTransfer(desktop, async () => {}).library(
    window,
    "<TriggerData><Name>System</Name><Root/></TriggerData>",
    historyToken,
  );
  assert.equal(result.submitted, true);
  assert.deepEqual(calls, [51, 52, 52, 52, 53]);
});

async function fixture(t: { after(fn: () => Promise<unknown>): void }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-live-gui-"));
  const archive = path.join(root, "User.SC2Map");
  await fs.writeFile(archive, "same current archive");
  await fs.writeFile(
    path.join(root, "plan.json"),
    JSON.stringify({ create: { identifier: "Start" } }),
  );
  const window = {
    windowId: "123",
    processId: 44,
    processStart: "55",
    enabled: true,
    acceptsFiles: true,
    title: `Triggers - [${archive}] - StarCraft II Editor`,
  };
  const transfers: string[] = [],
    calls: number[] = [],
    requests: unknown[] = [];
  let fingerprint = "original";
  const desktop: MemoryDesktop = {
    windows: async () => [
      window,
      {
        ...window,
        windowId: "456",
        title: window.title.replace("Triggers - [", "AI Assistant - ["),
        acceptsFiles: false,
      },
    ],
    command: async (_w, op, args) => {
      calls.push(op);
      if (op === 50)
        return {
          trees: [
            {
              id: 28,
              count: 1,
              fingerprint,
              truncated: false,
              items: [{ handle: "1", text: "MAIN" }],
            },
          ],
        };
      if (op === 51) {
        transfers.push(
          path.join(os.tmpdir(), "SC2EditorToolkit-live-components", args!.unit + ".SC2Lib"),
        );
        throw Error("lost native import acknowledgement");
      }
      throw Error("unexpected native command " + op);
    },
  };
  const factory: LiveRuntimeFactory = async (componentRoot) => ({
    workspace: new Workspace(componentRoot),
    call: async (tool, args) => {
      if (tool === "trigger.plan") requests.push(args);
      if (tool === "trigger.plan_file") {
        requests.push(...JSON.parse(await fs.readFile(path.join(componentRoot, "requests.json"), "utf8")));
      }
      if (tool === "trigger.apply") {
        await fs.writeFile(
          path.join(componentRoot, "Triggers"),
          '<TriggerData><Root><Item Type="Trigger" Id="00000001"/></Root><Element Type="Trigger" Id="00000001"><Identifier>Start</Identifier></Element></TriggerData>',
        );
        await fs.writeFile(
          path.join(componentRoot, "enUS.SC2Data/LocalizedData/TriggerStrings.txt"),
          "Trigger/Name/00000001=Start\n",
        );
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ planId: "generated", saved: tool === "trigger.save" }),
          },
        ],
      };
    },
    export: async () => {
      throw Error("map export forbidden");
    },
    close: async () => {},
  });
  const live = new LiveTriggers(new Workspace(root), () => factory, desktop);
  t.after(async () => {
    await live.close();
    for (const file of transfers) await fs.rm(file, { force: true });
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    live,
    root,
    archive,
    calls,
    requests,
    markDirty: () => {
      window.title = window.title.replace(".SC2Map]", ".SC2Map*]");
    },
    changeRoots: () => {
      fingerprint = "changed";
    },
    target: { archive, windowId: "123" },
  };
}

test("a changed native root snapshot refuses before import and never writes the map archive", async (t) => {
  const f = await fixture(t);
  const prepared = await f.live.prepare({ ...f.target, name: "System", planFile: "plan.json" });
  f.changeRoots();
  await assert.rejects(f.live.apply(prepared.planId), /PLAN_STALE/);
  assert.equal(f.calls.includes(51), false);
  assert.equal(await fs.readFile(f.archive, "utf8"), "same current archive");
});

test("lost native import acknowledgement consumes the plan; recovery cannot replay it", async (t) => {
  const f = await fixture(t);
  const prepared = await f.live.prepare({ ...f.target, name: "System", planFile: "plan.json" });
  const result = await f.live.apply(prepared.planId);
  assert.equal(result.status, "unknown");
  assert.equal(result.retryMutation, false);
  await assert.rejects(f.live.apply(prepared.planId), /PLAN_EXPIRED/);
  assert.equal(f.calls.filter((op) => op === 51).length, 1);
  assert.equal(await fs.readFile(f.archive, "utf8"), "same current archive");
});

test("inline plans do not require a saved workspace plan file", async (t) => {
  const f = await fixture(t);
  await fs.rm(path.join(f.root, "plan.json"));
  const prepared = await f.live.prepare({
    ...f.target,
    name: "InlineSystem",
    plan: { create: { identifier: "Start" } },
  });
  assert.equal(prepared.status, "prepared");
  assert.equal(f.calls.includes(51), false);
});
test("one-call creation accepts the AI window while preserving dirty current work", async (t) => {
  const f = await fixture(t);
  f.markDirty();
  await fs.rm(path.join(f.root, "plan.json"));
  const result = await f.live.create({
    ...f.target,
    windowId: "456",
    name: "InlineSystem",
    plan: { create: { identifier: "Start" } },
  });
  assert.equal(result.status, "unknown"); // fixture simulates a lost native import reply
  assert.equal(result.windowId, "123");
  assert.equal(result.sourceWindowId, "456");
  assert.equal(f.calls.filter((op) => op === 51).length, 1);
  assert.equal(await fs.readFile(f.archive, "utf8"), "same current archive");
});
test("one create call sends a complete trigger and its definitions through the shared generator", async (t) => {
  const f = await fixture(t);
  const definition = {
    name: "CanStart",
    kind: "Condition" as const,
    returns: { kind: "literal" as const, type: "bool", value: true },
  };
  const trigger = {
    name: "Start",
    folder: "MAIN",
    events: [{ function: "TriggerAddEventMapInit" }],
    conditions: [{ function: "custom:CanStart" }],
    actions: [{ function: "UIDisplayMessage", args: { message: { kind: "text" as const, value: "Hello" } } }],
  };
  await assert.rejects(f.live.create({
    ...f.target, name: "Ambiguous", plan: { create: { identifier: "Legacy" } }, trigger,
  }), /Provide either plan/);
  assert.equal(f.calls.length, 0);
  const result = await f.live.create({ ...f.target, name: "System", trigger, definitions: [definition] });
  assert.equal(result.status, "unknown"); // fixture simulates a lost native import reply
  assert.deepEqual(f.requests, [{
    create: { identifier: "Start", library: "", folder: "MAIN", genre: "mission" },
    calls: [
      { kind: "Event", function: "TriggerAddEventMapInit", args: {} },
      { kind: "Condition", function: "custom:CanStart", args: {} },
      { kind: "Action", function: "UIDisplayMessage", args: { message: {
        kind: "call", function: "StringToText", args: { val: { kind: "literal", type: "string", value: "Hello" } },
      } } },
    ],
    functions: [{ ...definition, parameters: [], variables: [], calls: [] }],
    variables: [], presets: [], structures: [],
    stringFiles: ["enUS.SC2Data/LocalizedData/TriggerStrings.txt"],
  }]);
  assert.equal(f.calls.filter((op) => op === 51).length, 1);
  assert.equal(await fs.readFile(f.archive, "utf8"), "same current archive");
});
test("inline plan and planFile cannot be combined", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    f.live.prepare({
      ...f.target,
      name: "System",
      planFile: "plan.json",
      plan: { create: { identifier: "Start" } },
    }),
  );
  assert.equal(f.calls.includes(51), false);
});
