import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import console from "node:console";
import { performance } from "node:perf_hooks";

const root = await mkdtemp(join(tmpdir(), "sc2-profiles-"));
const profiles = process.argv.slice(2);
try {
  for (const profile of profiles.length
    ? profiles
    : ["minimal", "focused-data", "workflow", "all"]) {
    const start = performance.now();
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "await import('./dist/index.js'); process.stderr.write('rss='+process.memoryUsage().rss+'\\n')",
      ],
      {
        env: {
          ...process.env,
          SC2_UI_ROOT: root,
          SC2_MCP_PROFILE: profile,
          SC2_MCP_MODULES: "",
          SC2_GAME_ALLOW_LAUNCH: "0",
        },
        stdio: "pipe",
      },
    );
    const done = once(child, "exit");
    let err = "";
    child.stderr.on("data", (s) => (err += s));
    const send = (method, id, params = {}) =>
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, id, params }) + "\n");
    send("initialize", 1, {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "local-probe", version: "1" },
    });
    let seen = false;
    for await (const line of createInterface({ input: child.stdout })) {
      const msg = JSON.parse(line);
      if (msg.error) throw Error(msg.error.message);
      if (msg.id === 1) {
        send("notifications/initialized");
        send("tools/list", 2);
      }
      if (msg.id === 2) {
        const tools = msg.result.tools;
        const ms = Math.round(performance.now() - start);
        child.stdin.end();
        seen = true;
        const [exit] = await done;
        if (exit !== 0) throw Error(err);
        console.log(
          JSON.stringify({
            profile,
            ms,
            rssMiB: Math.round(Number(/rss=(\d+)/.exec(err)?.[1]) / 1048576),
            visible: tools.length,
            sha: createHash("sha256").update(JSON.stringify(tools)).digest("hex"),
          }),
        );
        break;
      }
    }
    if (!seen) throw Error(err);
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
