import { setTimeout, clearTimeout } from "node:timers";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import process from "node:process";

// Capture the SDK's actual public descriptions, including defaults and ordering.
const dist = resolve(process.argv[2] ?? "dist");
const root = await mkdtemp(join(tmpdir(), "sc2-index-"));
async function list(profile) {
  const child = spawn(process.execPath, [join(dist, "index.js")], {
    windowsHide: true,
    env: {
      ...process.env,
      SC2_UI_ROOT: root,
      SC2_MCP_PROFILE: profile,
      SC2_MCP_MODULES: "",
      SC2_GAME_ALLOW_LAUNCH: "0",
      SC2_MCP_EAGER: "1",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = once(child, "exit");
  let result, code;
  const timer = setTimeout(() => child.kill(), 120000);
  const send = (method, id, params = {}) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
  try {
    send("initialize", 1, {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "build", version: "1" },
    });
    for await (const line of createInterface({ input: child.stdout })) {
      const msg = JSON.parse(line);
      if (msg.error) throw Error(msg.error.message);
      if (msg.id === 1) {
        send("notifications/initialized");
        send("tools/list", 2);
      }
      if (msg.id === 2) {
        result = msg.result.tools;
        break;
      }
    }
    if (!result) throw Error("TOOL_INDEX_EOF");
  } finally {
    child.stdin.end();
    [code] = await done;
    clearTimeout(timer);
  }
  if (code !== 0) throw Error("TOOL_INDEX_EXIT");
  return result;
}
try {
  const all = await list("all"),
    workflow = await list("workflow");
  const names = new Set(all.map((t) => t.name));
  if (!all.length || !workflow.length || names.size !== all.length)
    throw Error("TOOL_INDEX_INVALID");
  await writeFile(
    join(dist, "app", "tool-index.json"),
    JSON.stringify({
      all,
      workflow,
      hidden: all.filter((t) => !workflow.some((w) => w.name === t.name)).map((t) => t.name),
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
