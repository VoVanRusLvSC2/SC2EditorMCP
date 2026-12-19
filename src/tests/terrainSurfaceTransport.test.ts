import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

for (const profile of ["terrain", "script"]) {
  test(`Surface toolkit follows the ${profile} profile through the real MCP SDK`, { timeout: 60_000 }, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-terrain-transport-"));
    const client = new Client({ name: "terrain-surface-test", version: "1" });
    t.after(async () => {
      try { await client.close(); }
      finally { await fs.rm(root, { recursive: true, force: true, maxRetries: 3 }); }
    });
    const { hmap, mask } = await import(new URL("../../tests/terrain-surface/fixtures.mjs", import.meta.url).href);
    await Promise.all([
      fs.writeFile(path.join(root, "t3HeightMap"), hmap()),
      fs.writeFile(path.join(root, "t3TextureMasks"), mask()),
    ]);
    const env = { SC2_UI_ROOT: root, SC2_MCP_PROFILE: profile, SC2_GAME_ALLOW_LAUNCH: "0" };
    const transport = new StdioClientTransport({ command: process.execPath, args: ["dist/index.js"], env, stderr: "pipe" });
    // Bound each round trip separately from the whole multi-request scenario.
    const options = { timeout: 20_000 };
    await client.connect(transport, options);
    const allTools = []; let cursor: string | undefined;
    do { const page = await client.listTools(cursor ? { cursor } : {}, options); allTools.push(...page.tools); cursor = page.nextCursor; } while (cursor);
    const tools = allTools.filter(tool => tool.name.startsWith("terrain.surface."));
    assert.equal(tools.length, profile === "terrain" ? 11 : 0);
    assert.equal(allTools.some(tool => tool.name.startsWith("surface.")), false);
    if (profile === "terrain") {
      assert.ok(tools.every(tool => tool.annotations?.readOnlyHint === true));
      const result = await client.callTool({ name: "terrain.surface.overview", arguments: {} }, options);
      assert.equal(result.isError, false);
      assert.equal(result.content[0].type, "text");
      if (result.content[0].type !== "text") throw new Error("Expected text result");
      const body = JSON.parse(result.content[0].text);
      assert.equal(body.engineValidated, false); assert.match(body.result.revision, /^[0-9a-f]{64}$/);
      const samples = await client.callTool({
        name: "terrain.surface.sample",
        arguments: { samples: [{ kind: "height", x: 0, y: 0 }, { kind: "texture", x: 1, y: 0 }] },
      }, options);
      assert.equal(samples.isError, false);
      if (samples.content[0].type !== "text") throw new Error("Expected text result");
      const sampled = JSON.parse(samples.content[0].text);
      assert.equal(sampled.result.revision, body.result.revision);
      assert.equal(sampled.result.data[0].raw.heightBase, 100);
      assert.equal(sampled.result.data[1].weights.length, 8);
      const invalid = await client.callTool({ name: "terrain.surface.bytes", arguments: { component: "../escape", offset: 0 } }, options);
      assert.equal(invalid.isError, true);
    }
  });
}
