import { test } from "node:test";
import assert from "node:assert/strict";
import { routeStep } from "../app/executionRouter.js";
import { runMcpBatch } from "../app/mcpBatch.js";
import { readPlacementScenePages } from "../modules/editorLive/placementScene.js";

test("routing is explicit for mutations and resolves every provider before dispatch", async () => {
  const calls: string[] = [];
  const tools = new Map(
    ["game.status", "placement.scan", "live.placement.inspect", "placement.move"].map((name) => [
      name,
      {
        schema: { parse: (x: unknown) => x },
        invoke: async () => {
          calls.push(name);
          return { content: [{ type: "text", text: "{}" }] };
        },
      },
    ]),
  );
  const inspect = { id: "one", args: {}, tool: "placement.inspect", target: "offline" as const };
  assert.equal(routeStep(inspect, tools).tool, "placement.scan");
  assert.throws(() => routeStep({ ...inspect, target: "auto" }, tools), /AMBIGUOUS/);
  assert.throws(
    () => routeStep({ ...inspect, target: "auto", tool: "placement.move" }, tools),
    /EXPLICIT/,
  );
  await assert.rejects(
    runMcpBatch(
      [inspect, { ...inspect, id: "two", target: "live", tool: "placement.move" }],
      tools,
      {},
    ),
    /UNAVAILABLE/,
  );
  assert.deepEqual(calls, []);
  await runMcpBatch(
    [
      inspect,
      { ...inspect, id: "two", target: "auto", args: { windowId: "1" } },
      { ...inspect, id: "three", target: "game", tool: "status" },
    ],
    tools,
    {},
  );
  assert.deepEqual(calls, ["placement.scan", "live.placement.inspect", "game.status"]);
});

test("in-write page reuse checks the full fingerprint and refreshes volatile selection", async () => {
  const objects = Array.from({ length: 129 }, (_, row) => ({
    row,
    key: String(row),
    name: "",
    type: "unit",
  }));
  const previous = {
    objects,
    count: 129,
    sceneHash: "1",
    selectedKey: "",
    preview: "",
    layer: "Units" as const,
  };
  for (const sceneHash of ["1", "2"]) {
    let reads = 0;
    const result = await readPlacementScenePages(async (offset) => {
      reads++;
      return {
        ...previous,
        sceneHash,
        offset,
        selectedKey: "123",
        objects: objects.slice(offset, offset + 128),
      };
    }, previous);
    assert.equal(reads, sceneHash === "1" ? 1 : 2);
    assert.equal(result.selectedKey, "123");
    assert.deepEqual(result.objects, objects);
  }
});
