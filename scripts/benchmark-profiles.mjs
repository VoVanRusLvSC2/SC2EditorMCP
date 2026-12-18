import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import console from "node:console";
import { performance } from "node:perf_hooks";

const profiles = process.argv.slice(2);
if (profiles.includes("--profiles")) {
  const { moduleProfiles } = await import(
    pathToFileURL(join(process.cwd(), "dist/app/moduleSelection.js")).href
  );
  profiles.splice(0, profiles.length, ...Object.keys(moduleProfiles()));
}
const requested = Number(process.env.SC2_BENCH_REPEATS ?? 0);
if (!Number.isSafeInteger(requested) || requested < 0 || requested > 1000)
  throw Error("Invalid repeat count");
function legacyBatchHash(tools) {
  const tool = JSON.parse(JSON.stringify(tools.find((t) => t.name === "modkit.batch") ?? null));
  const input = tool?.inputSchema;
  if (
    !input?.properties?.preflight ||
    input.required?.includes("preflight") ||
    JSON.stringify(input.properties.preflight) !== '{"type":"boolean"}'
  )
    return;
  delete input.properties.preflight;
  return createHash("sha256").update(JSON.stringify(tool)).digest("hex");
}
const probe = `import * as mod from "node:module";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const prefix=pathToFileURL(resolve("dist")).href+"/", files=new Set();
mod.registerHooks?.({load(url,ctx,next){const r=next(url,ctx); if(url.startsWith(prefix)) files.add(url); return r;}});
process.once("exit",()=>console.error("peakKiB="+process.resourceUsage().maxRSS));
await import(pathToFileURL(resolve("dist/index.js")).href);
console.error("startup="+JSON.stringify({phases:performance.getEntriesByType("mark").filter(m=>m.name.startsWith("sc2.")).map(m=>[m.name,m.startTime]),rss:process.memoryUsage().rss,files:mod.registerHooks?files.size:null,cpu:process.cpuUsage()}));`;
const root = await mkdtemp(join(tmpdir(), "sc2-profiles-"));
try {
  // A file entry point prevents --input-type leaking into file-based workers
  // on older revisions. Keep the workload identical across checkouts.
  const entry = join(root, "profile-probe.mjs");
  await writeFile(entry, probe);
  for (const profile of profiles.length
    ? profiles
    : ["minimal", "focused-data", "workflow", "all"]) {
    // Live discovery is a read-only call and does not connect to a window.
    const repeats = ["minimal", "focused-data", "workflow", "all", "editor-live"].includes(profile)
      ? requested
      : 0;
    const start = performance.now();
    const child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        SC2_UI_ROOT: root,
        SC2_MCP_PROFILE: profile,
        SC2_MCP_MODULES: "",
        SC2_GAME_ALLOW_LAUNCH: "0",
      },
      stdio: "pipe",
    });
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
    let tools, ms, firstMs, begin;
    const warmMs = [];
    const request =
      profile === "editor-live"
        ? { name: "live.capabilities", arguments: {} }
        : profile === "minimal"
          ? { name: "project.history", arguments: { mode: "draft" } }
          : { name: "data.query", arguments: { ids: ["Example"], includeDependencies: false } };
    const invoke = () => {
      begin = performance.now();
      send(
        "tools/call",
        3,
        profile === "workflow"
          ? {
              name: "modkit.batch",
              arguments: { steps: [{ id: "lookup", tool: request.name, args: request.arguments }] },
            }
          : request,
      );
    };
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const msg = JSON.parse(line);
        if (msg.error) throw Error(msg.error.message);
        if (msg.id === 1) {
          send("notifications/initialized");
          send("tools/list", 2);
        }
        if (msg.id === 2) {
          tools = msg.result.tools;
          ms = Math.round(performance.now() - start);
          if (repeats) {
            invoke();
            continue;
          }
        } else if (msg.id === 3) {
          const elapsed = performance.now() - begin;
          if (msg.result.isError || JSON.parse(msg.result.content[0].text)?.ok === false)
            throw Error(JSON.stringify(msg.result).slice(0, 240));
          if (firstMs === undefined) firstMs = Math.round(performance.now() - start);
          else warmMs.push(Number(elapsed.toFixed(3)));
          if (warmMs.length < repeats) {
            invoke();
            continue;
          }
        } else continue;
        const stats = JSON.parse(/startup=(\{[^\n]+\})/.exec(err)?.[1] ?? "{}");
        child.stdin.end();
        seen = true;
        const [exit] = await done;
        if (exit !== 0) throw Error(err);
        console.log(
          JSON.stringify({
            profile,
            ms,
            rssMiB: Math.round(stats.rss / 1048576),
            peakKiB: Number(/peakKiB=(\d+)/.exec(err)?.[1]) || null,
            loaded: stats.files,
            phases: stats.phases,
            previousEditorPin:
              process.env.SC2_BENCH_CONTRACTS === "1" &&
              tools.some((t) => t.name === "editor.status")
                ? createHash("sha256")
                    .update(
                      JSON.stringify(tools.find((t) => t.name === "editor.status")).replace(
                        "SC2NativeToolkit 1.2.0-rc.1 backend (native protocol 16)",
                        "SC2NativeToolkit 1.1.0-rc.1 backend (native protocol 16)",
                      ),
                    )
                    .digest("hex")
                : undefined,
            legacyBatch:
              process.env.SC2_BENCH_CONTRACTS === "1" ? legacyBatchHash(tools) : undefined,
            contracts:
              process.env.SC2_BENCH_CONTRACTS === "1"
                ? Object.fromEntries(
                    tools.map((tool) => [
                      tool.name,
                      createHash("sha256").update(JSON.stringify(tool)).digest("hex"),
                    ]),
                  )
                : undefined,
            startupCpuMs: stats.cpu && Math.round((stats.cpu.user + stats.cpu.system) / 1000),
            firstMs,
            warmMs: repeats ? warmMs : undefined,
            visible: tools.length,
            sha: createHash("sha256").update(JSON.stringify(tools)).digest("hex"),
          }),
        );
        break;
      }
      if (!seen) throw Error(err);
    } finally {
      if (!seen) child.stdin.end();
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
