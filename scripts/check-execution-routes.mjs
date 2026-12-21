import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import console from "node:console";

const root = await mkdtemp(join(tmpdir(), "route-contract-"));
const client = new Client({ name: "route-contract", version: "1" });
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("dist/index.js")],
      env: { SC2_UI_ROOT: root, SC2_GAME_ALLOW_LAUNCH: "0", SC2_MCP_PROFILE: "all" },
      stderr: "inherit",
    }),
  );
  const index = JSON.parse(await readFile("dist/app/tool-index.json", "utf8"));
  const listing = new Set();
  let cursor;
  do {
    const page = await client.listTools({ cursor });
    for (const item of page.tools) listing.add(item.name);
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(listing, new Set(index.all.map((t) => t.name)));
  const rows = {};
  for (const name of listing) {
    if (name === "modkit.batch") continue;
    const target = name.startsWith("live.")
      ? "live"
      : name.startsWith("game.")
        ? "game"
        : /^(modkit|editor)\./.test(name)
          ? undefined
          : "offline";
    const tool = target === "live" || target === "game" ? name.slice(5) : name;
    const response = await client.callTool({
      name: "modkit.batch",
      arguments: { preflight: true, steps: [{ id: "probe", tool, target, args: {} }] },
    });
    const result = JSON.parse(response.content[0].text);
    assert.equal(result.completed, 0, name);
    const row = result.steps[0];
    assert.equal(row.tool, name, name);
    assert.equal(row.preflight, true, name);
    if (result.ok) {
      assert.equal(result.mutation, false, name);
      assert.equal(row.validation, "schema", name);
    } else {
      assert.equal(row.recovery?.invoked, false, name);
      assert(row.error, name);
    }
    rows[name] = result.ok ? "accepts empty input" : "rejected empty input";
  }
  rows["modkit.batch"] = "preflight executed";
  console.log(JSON.stringify(rows, null, 2));
} finally {
  await client.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
