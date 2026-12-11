/* global process */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = fileURLToPath(new URL("../", import.meta.url));
const request = JSON.parse(await readFile(new URL("../examples/authoring/factory-raid.json", import.meta.url), "utf8"));
const client = new Client({ name: "factory-raid-example", version: "1" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, "dist/index.js")],
  cwd: root,
  env: { ...process.env, SC2_UI_ROOT: root, SC2_MCP_PROFILE: "script", SC2_MCP_MODULES: "" },
});

async function call(name, args) {
  const response = await client.callTool({ name, arguments: args }, { timeout: 300_000 });
  const text = response.content.find(item => item.type === "text")?.text;
  if (response.isError || !text) throw Error(text ?? `No receipt from ${name}`);
  return JSON.parse(text);
}

try {
  await client.connect(transport);
  const runtime = await call("recovery.status", {});
  if (!runtime.available) throw Error(runtime.reason);
  const receipt = await call("recovery.build", { ...request, expectedRevision: runtime.revision });
  if (!receipt.candidate) throw Error(JSON.stringify(receipt, null, 2));
  process.stdout.write(JSON.stringify({
    ...receipt,
    candidate: path.resolve(root, receipt.candidate),
    report: path.resolve(root, receipt.report),
  }, null, 2) + "\n");
  if (receipt.strictExact !== true || receipt.typedComplete !== true ||
      receipt.folders?.moved !== request.folders.length || receipt.folders?.issues?.length !== 0) {
    throw Error(`The example did not pass its static checks. Inspect ${path.resolve(root, receipt.report)}`);
  }
} catch (error) {
  process.stderr.write(`Factory Raid: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  await client.close();
}
