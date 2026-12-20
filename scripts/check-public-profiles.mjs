// Exercise the real filtered and lazy SDK paths. Discovery makes no map edits.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { moduleProfiles } from "../dist/app/moduleSelection.js";
import { checkPortableTools } from "./tool-contract.mjs";

const index = JSON.parse(await readFile("dist/app/tool-index.json", "utf8"));
const canonical = new Map(index.all.map((tool) => [tool.name, tool.inputSchema]));
const extras = new Set(["modkit.tools", "modkit.enable_tools"]);
const root = await mkdtemp(join(tmpdir(), "sc2-contracts-"));
const counts = {};

async function verify(profile) {
  const client = new Client({ name: "public-contracts", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("dist/index.js")],
        env: {
          SC2_UI_ROOT: root,
          SC2_MCP_MODULES: "",
          SC2_MCP_PROFILE: profile,
          SC2_GAME_ALLOW_LAUNCH: "0",
        },
        stderr: "pipe",
      }),
    );
    const tools = [];
    const cursors = new Set();
    let cursor;
    do {
      assert(!cursors.has(cursor), "Repeated discovery cursor for " + profile);
      cursors.add(cursor);
      const page = await client.listTools(cursor ? { cursor } : {});
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    const names = new Set(tools.map((tool) => tool.name));
    assert(tools.length && tools.length === names.size, "Empty or duplicate tools in " + profile);
    for (const { name, inputSchema } of tools) {
      assert.equal(inputSchema?.type, "object", profile + " / " + name);
      if (extras.has(name)) continue;
      assert.deepEqual(inputSchema, canonical.get(name), profile + " / " + name);
    }
    if (profile === "editor-live" || profile === "all") {
      for (const action of ["bind", "edit", "move", "move_recover", "patch", "patch_recover"]) {
        assert(names.has("live.trigger." + action), profile + " missing Live GUI " + action);
      }
    }
    if (profile === "all") {
      for (const command of ["trigger.graph.edit", "data.explain_usage", "data.unit.with_spells"]) {
        assert(names.has(command), "Missing graph command " + command);
      }
    }
    if (profile === "recovery" || profile === "script") {
      assert(names.has("recovery.status") && names.has("recovery.build"));
      const status = await client.callTool({ name: "recovery.status", arguments: {} });
      assert(!status.isError, "Recovery status must report even an unavailable checkout");
      if (profile === "recovery") assert(!names.has("script.references"));
    }
    if (profile === "all") checkPortableTools(index, tools);
    if (profile === "workflow")
      assert.deepEqual(names, new Set(index.workflow.map((tool) => tool.name)));
    counts[profile] = names.size;
  } finally {
    await client.close();
  }
}

try {
  for (const profile of Object.keys(moduleProfiles())) await verify(profile);
  assert(counts.all && counts.workflow && counts["editor-live"]);
  process.stdout.write(JSON.stringify({ profiles: Object.keys(counts).length, counts }) + "\n");
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
