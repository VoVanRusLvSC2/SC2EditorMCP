import assert from "node:assert/strict";

function byName(tools, profile) {
  assert.ok(Array.isArray(tools) && tools.length, "Empty tool list: " + profile);
  const index = new Map();
  for (const tool of tools) {
    assert.ok(typeof tool?.name === "string" && tool.name.trim(), "Invalid tool name: " + profile);
    assert.ok(tool.inputSchema?.type === "object", "Missing input schema: " + tool.name);
    assert.ok(!index.has(tool.name), "Duplicate tool in " + profile + ": " + tool.name);
    index.set(tool.name, tool);
  }
  return index;
}

export function buildToolIndex(all, workflow) {
  const full = byName(all, "all");
  const visible = byName(workflow, "workflow");
  for (const [name, tool] of visible) {
    // Discovery and activation exist only in filtered profiles.
    if (!full.has(name) && (name === "modkit.tools" || name === "modkit.enable_tools")) continue;
    assert.deepEqual(tool, full.get(name), "Workflow contract mismatch: " + name);
  }
  return { all, workflow, hidden: [...full.keys()].filter((name) => !visible.has(name)) };
}

// Compare the running, eager SDK server with the shipped lazy index.
// Order is irrelevant for discovery. A missing command replaced by another is still a failure.
export function checkPortableTools(index, actual) {
  const expected = buildToolIndex(index.all, index.workflow);
  assert.deepEqual(index.hidden, expected.hidden, "Stale hidden tool list");
  const live = byName(actual, "running SDK");
  for (const tool of index.all) {
    assert.ok(live.has(tool.name), "Missing SDK tool: " + tool.name);
    assert.deepEqual(live.get(tool.name), tool, "SDK contract mismatch: " + tool.name);
    live.delete(tool.name);
  }
  assert.equal(live.size, 0, "Unindexed SDK tools: " + [...live.keys()].join(", "));
}
