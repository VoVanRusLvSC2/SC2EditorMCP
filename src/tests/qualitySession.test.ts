import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProject } from "../app/project.js";
import { createProjectServer } from "../app/server.js";
import { projectToolRegistry } from "../app/toolServer.js";
import { resolveModuleSelection } from "../app/moduleSelection.js";
import { runMcpBatch } from "../app/mcpBatch.js";
import { deferredReceiver } from "../app/moduleContainer.js";
import { routes } from "../app/sessionStatus.js";
import {
  compareInventory,
  inventory,
  emptyIncludes,
  localeRisk,
} from "../modules/editorLive/savedInventory.js";

test("session routes exist and status remains read-only in a compact batch", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "quality-session-"));
  const project = await createProject(root, {
    selection: resolveModuleSelection({ SC2_MCP_PROFILE: "all" }),
  });
  const server = createProjectServer(project);
  t.after(async () => {
    await server.close();
    await project.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const tools = projectToolRegistry(server).batchTools;
  for (const name of Object.values(routes).flat()) assert.ok(tools.has(name), name);
  const before = project.initializedModules();
  const response = await runMcpBatch(
    [{ id: "status", tool: "project.status", args: { task: "unit", saved: true } }],
    tools,
    {},
  );
  assert.equal(response.ok, true);
  const status = JSON.parse(JSON.stringify(response.steps[0].result));
  assert.equal(status.mutation, false);
  assert.equal(status.root, root);
  assert.equal(status.saved.count, 0);
  assert.equal(status.editor.observed, false);
  assert.deepEqual(status.guide.steps, routes.unit);
  for (const task of Object.keys(routes)) {
    const row = await runMcpBatch(
      [{ id: "status", tool: "project.status", args: { task } }],
      tools,
      {},
    );
    assert.equal(row.ok, true);
    const value = JSON.parse(JSON.stringify(row.steps[0].result));
    assert.deepEqual(value.guide.steps, routes[task as keyof typeof routes]);
    assert.notEqual(value.next, "project.status");
  }
  const rejected = await runMcpBatch(
    [
      { id: "bad", tool: "project.status", args: { task: "typo" } },
      { id: "unused", tool: "project.status", args: { task: "unit" } },
    ],
    tools,
    {},
  );
  assert.equal(rejected.ok, false);
  assert.equal(rejected.steps.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(rejected.steps[0].result)).issues, ["UNKNOWN_TASK"]);
  assert.deepEqual(project.initializedModules(), before);
});
test("save verification catches dropped locale files and reports unknown coverage", () => {
  const entry = {
    name: "ruRU.SC2Data\\LocalizedData\\GameStrings.txt",
    localPath: "",
    locale: 0,
    flags: 0,
    size: 8,
    fileTime: "",
    internal: false,
  };
  assert.ok(localeRisk([entry, { ...entry, name: entry.name.replace("ruRU", "enUS") }]).multiple);
  const index = inventory([{ ...entry, name: "Base.SC2Data/GameData.xml" }]);
  assert.throws(() => compareInventory(index, new Map()), /MISSING/);
  const emptied = new Map([["0:base.sc2data/gamedata.xml", { emptyIndex: true }]]);
  assert.throws(() => compareInventory(index, emptied), /MISSING/);
  const row = index.values().next().value!;
  row.emptyIndex = emptyIncludes(
    Buffer.from('<?xml version="1.0" encoding="utf-8"?>\r\n<Includes/>'),
  );
  assert.deepEqual(compareInventory(index, new Map()).normalized, ["0:base.sc2data/gamedata.xml"]);
  assert.equal(
    emptyIncludes(Buffer.from('<Includes><Catalog path="UnitData.xml"/></Includes>')),
    false,
  );
  assert.equal(emptyIncludes(Buffer.from("<Includes/>ignored")), false);
  const before = inventory([entry]);
  assert.throws(
    () => compareInventory(before, inventory([{ ...entry, locale: 1 }])),
    /COMPONENTS_MISSING/,
  );
  assert.throws(
    () => compareInventory(before, inventory([{ ...entry, size: 0 }])),
    /COMPONENTS_MISSING/,
  );
  assert.throws(() => compareInventory(before, undefined), /UNREADABLE/);
  assert.equal(compareInventory(undefined, undefined).status, "unavailable");
  assert.equal(
    compareInventory(before, inventory([{ ...entry, name: entry.name.toUpperCase() }])).status,
    "present",
  );
});

test("tool receivers wait until first access and preserve private state after a failed start", () => {
  class Service {
    #value = 0;
    set value(v: number) {
      this.#value = v;
    }
    current() {
      return this.#value;
    }
  }
  let attempts = 0;
  const receiver = deferredReceiver(() => {
    if (++attempts === 1) throw Error("not ready");
    return new Service();
  });
  assert.equal(attempts, 0);
  assert.throws(() => receiver.current(), /not ready/);
  receiver.value = 12;
  const detached = receiver.current;
  assert.equal(detached(), 12);
  assert.equal(attempts, 2);
});

test("batch preflight checks order and static schemas without running callbacks", async () => {
  let runs = 0;
  const tools = new Map([
    ["write", { schema: { parse: (v: unknown) => v }, invoke: async () => ++runs }],
  ]);
  const steps = [
    { id: "first", tool: "write", args: {} },
    { id: "second", tool: "write", args: { id: { $from: "first.id" } } },
  ];
  const review = await runMcpBatch(steps, tools, {}, undefined, true);
  assert.equal(review.ok, true);
  assert.equal(review.completed, 0);
  assert.equal(review.steps[1].preflight, true);
  await assert.rejects(
    runMcpBatch([...steps].reverse(), tools, {}, undefined, true),
    /REFERENCE_INVALID/,
  );
  assert.equal(runs, 0);
});
