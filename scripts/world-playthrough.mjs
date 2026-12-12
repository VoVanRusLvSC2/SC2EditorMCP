#!/usr/bin/env node
// Run the actual placed squad through a campaign. No fixtures, teleportation or trigger edits.
import console from "node:console";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath, URL } from "node:url";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";
import { Buffer } from "node:buffer";

const [rootArg, planId, revision] = process.argv.slice(2);
if (!rootArg || ![planId, revision].every((x) => /^[a-f0-9]{64}$/.test(x)))
  throw Error("Usage: node scripts/world-playthrough.mjs ROOT PLAN_ID REVISION");
const root = await fs.realpath(rootArg);
const digest = (b) => createHash("sha256").update(b).digest("hex");
const directory = path.join(root, ".sc2mcp-output", "world", planId);
let receipt, map;
for (const name of await fs.readdir(directory)) {
  if (!name.startsWith("build-")) continue;
  const file = path.join(directory, name, "receipt.json");
  const data = await fs.readFile(file, "utf8").catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (!data) continue;
  const r = JSON.parse(data);
  if (r.revision === revision && r.planId === planId) {
    receipt = r;
    map = path.join(directory, name, "world.SC2Map");
    break;
  }
}
if (!map || digest(await fs.readFile(map)) !== revision || !receipt.architecture?.auditSha256)
  throw Error("WORLD_PLAYTHROUGH_REVISION");
const auditFile = await fs.realpath(path.join(root, receipt.architecture.audit));
if (!auditFile.startsWith(root + path.sep)) throw Error("WORLD_PLAYTHROUGH_PATH");
const bytes = await fs.readFile(auditFile);
if (digest(bytes) !== receipt.architecture.auditSha256) throw Error("WORLD_PLAYTHROUGH_AUDIT");
const audit = JSON.parse(bytes);
const roster = audit.compositionAudit?.roster;
const phases = receipt.missionStages;
if (
  audit.archiveSha256 !== revision ||
  !audit.archiveComponentsVerified ||
  !roster?.length ||
  !phases?.length ||
  phases.some((s) => s.escort || s.waves?.length)
)
  throw Error("WORLD_PLAYTHROUGH_UNSUPPORTED_CONTRACT");
const lead = roster.find((u) => u.owner === 1 && !u.stationary);
if (!lead) throw Error("WORLD_PLAYTHROUGH_LEAD");
const dir = await fs.mkdtemp(path.join(root, "playthrough-"));
console.log(dir);
const evidence = {
  planId,
  revision,
  phases: [],
  diagnostics: [],
  orders: 0,
  frames: [],
  status: "unconfirmed",
};
const save = () => fs.writeFile(path.join(dir, "Run.json"), JSON.stringify(evidence, null, 2));
const child = spawn(
  process.execPath,
  [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
  {
    env: { ...process.env, SC2_UI_ROOT: root, SC2_MCP_PROFILE: "game" },
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
  },
);
const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
let sequence = 0;
async function rpc(method, params) {
  const id = ++sequence;
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
  for (;;) {
    const line = await lines.next();
    if (line.done) throw Error("WORLD_GAME_SERVER_ENDED");
    const reply = JSON.parse(line.value);
    if (reply.id !== id) continue;
    if (reply.error) throw Error(reply.error.message);
    return reply.result;
  }
}
async function tool(name, args) {
  const r = await rpc("tools/call", { name, arguments: args });
  const data = JSON.parse(r.content.find((c) => c.type === "text")?.text ?? "{}");
  if (r.isError || (data.status && data.status !== "ok"))
    throw Error(
      (args.method ?? name) +
        " " +
        JSON.stringify({ error: data.error, status: data.status, method: args.method }).slice(
          0,
          350,
        ),
    );
  return { ...data, image: r.content.find((c) => c.type === "image")?.data };
}
const call = (method, args = {}) => tool("game.call", { method, arguments: args });
let cursor;
async function diagnostics() {
  for (let i = 0; i < 128; i++) {
    const data = await call("game.diagnostics", { cursor, limit: 128 });
    evidence.diagnostics.push({
      clear: data.allSourcesClear,
      sources: data.sources,
      count: data.messages?.length,
      errors: (data.messages ?? [])
        .filter((m) => m.severity === "error")
        .slice(0, 16)
        .map((m) => ({ source: m.source, message: m.text ?? m.message })),
      hasMore: data.hasMore,
    });
    if (data.hasMore && (!data.cursor || cursor === data.cursor))
      throw Error("WORLD_DIAGNOSTICS_NO_PROGRESS");
    cursor = data.cursor;
    if (!data.hasMore) return;
  }
  throw Error("WORLD_GAME_DIAGNOSTICS_LIMIT");
}
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const find = async (owner) => {
  const page = await call("game.units.find", { owner, limit: 128 });
  if (page.truncated) throw Error("WORLD_PLAYTHROUGH_TRUNCATED_ROSTER");
  return page.units.filter((u) => u.alive);
};
const inspect = async (unit) => (await call("game.units.inspect", { unit })).unit;
const order = async (unit, action, p) => {
  const r = await call("game.order", { unit, action, x: p.x, y: p.y });
  if (!r.accepted) throw Error("WORLD_PLAYTHROUGH_ORDER");
  evidence.orders++;
};
async function waitFor(test, seconds, reason) {
  const deadline = Date.now() + seconds * 1000;
  do {
    const value = await test();
    if (value) return value;
    await delay(700);
  } while (Date.now() < deadline);
  throw Error(reason);
}
async function capture(stage, label) {
  const id =
    audit.requiredViews.find(
      (v) => v.phase !== "initial" && v.site === stage.zone && v.phase === (stage.id ?? ""),
    )?.id ??
    audit.requiredViews.find(
      (v) => v.phase === phases[stage.activePhase]?.id && v.site === stage.zone,
    )?.id;
  if (!id) throw Error("WORLD_PLAYTHROUGH_VIEW " + stage.zone);
  const name = "Scene" + evidence.frames.length;
  const request = { ...stage.point, distance: 28, pitch: 55, yaw: 0 };
  const { camera } = await call("game.camera.set", request);
  await delay(400);
  const frame = await call("game.capture", { include_ui: true });
  const png = Buffer.from(frame.image ?? "", "base64");
  if (png.length < 100 || png.toString("ascii", 1, 4) !== "PNG")
    throw Error("WORLD_PLAYTHROUGH_IMAGE");
  await fs.writeFile(path.join(dir, name + ".png"), png);
  evidence.frames.push({
    name,
    id,
    label,
    site: stage.zone,
    request,
    camera,
    sha256: digest(png),
    atTarget: distance(camera.target, request) < 0.5,
  });
  await save();
}
let attached = false;
try {
  await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "Campaign review", version: "1" },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const launch = await tool("game.attach", {
    map: path.relative(root, map).replaceAll("\\", "/"),
    timeout: 180,
  });
  attached = true;
  if (launch.sourceMapSha256 !== revision || !launch.mapConfirmed)
    throw Error("WORLD_PLAYTHROUGH_SOURCE");
  await diagnostics();
  const squad = await find(1);
  const leader = squad.find((u) => u.type === lead.catalogId && distance(u.position, lead) < 1.5);
  if (!leader) throw Error("WORLD_PLAYTHROUGH_ACTOR " + JSON.stringify(squad[0]).slice(0, 300));
  // Resolve by owner, type and position before the opening moves. Never let a nearby
  // guard satisfy two placements, or infer a death from an incomplete result page.
  const expected = new Map();
  for (const owner of new Set(roster.map((row) => row.owner))) {
    const live = owner === 1 ? squad : await find(owner);
    const used = new Set();
    for (const p of roster.filter((row) => row.owner === owner)) {
      const options = live
        .filter((u) => !used.has(u.id) && u.type === p.catalogId && distance(u.position, p) < 1.25)
        .sort((a, b) => distance(a.position, p) - distance(b.position, p));
      if (!options.length)
        throw Error(
          "WORLD_PLAYTHROUGH_ROSTER " +
            p.id +
            " " +
            p.catalogId +
            " " +
            JSON.stringify(live.map((u) => [u.type, u.position])).slice(0, 320),
        );
      used.add(options[0].id);
      expected.set(p.id, options[0]);
    }
  }
  const actor = leader.id;
  const go = async (stage) => {
    await order(actor, "move", stage.point);
    await waitFor(
      async () => {
        const u = await inspect(actor);
        if (!u.alive) throw Error("WORLD_PLAYTHROUGH_DEFEAT");
        return distance(u.position, stage.point) < stage.radius - 0.25;
      },
      100,
      "WORLD_PLAYTHROUGH_ARRIVAL " + stage.id,
    );
  };
  for (const [index, stage] of phases.entries()) {
    for (const side of receipt.sideObjectives ?? []) {
      if (side.activePhase !== index) continue;
      console.log("rescue", side.id);
      const members = side.squad.map((id) => expected.get(id));
      if (!members.every(Boolean)) throw Error("WORLD_PLAYTHROUGH_RESCUE_IDENTITY");
      await go(side);
      await waitFor(
        async () => {
          const allies = await find(1);
          return members.every((u) => allies.some((a) => a.id === u.id));
        },
        10,
        "WORLD_PLAYTHROUGH_TRANSFER",
      );
      evidence.phases.push({
        id: side.id,
        observed: "ownership transferred",
        count: members.length,
      });
      await capture(side, "rescue");
    }
    console.log("objective", stage.id);
    if (stage.clearUnitIds?.length) {
      const targets = stage.clearUnitIds.map((id) => expected.get(id));
      if (!targets.every(Boolean) || new Set(targets.map((u) => u.id)).size !== targets.length)
        throw Error("WORLD_PLAYTHROUGH_GUARDS");
      const squad = await find(1);
      for (const u of squad.filter(
        (u) => u.id !== actor && roster.some((r) => r.catalogId === u.type && !r.stationary),
      ))
        await order(u.id, u.type === "Medic" ? "move" : "attack", targets[0].position);
      await waitFor(
        async () => {
          const alive = await find(stage.hostileOwner);
          return !targets.some((t) => alive.some((u) => u.id === t.id));
        },
        140,
        "WORLD_PLAYTHROUGH_GARRISON",
      );
      await go(stage);
      await delay(1600);
      await capture(stage, "guard group cleared and lead present");
    } else if (index === phases.length - 1) {
      await capture(stage, "final approach");
      await order(actor, "move", stage.point);
      await waitFor(
        async () => {
          const u = await inspect(actor);
          return distance(u.position, stage.point) < stage.radius;
        },
        95,
        "WORLD_PLAYTHROUGH_EXIT",
      );
      await delay(2200);
      await capture(stage, "result dialog review");
    } else {
      await go(stage);
      await capture(stage, "occupation");
      await delay((stage.seconds + 2) * 1000);
      if (distance((await inspect(actor)).position, stage.point) >= stage.radius)
        throw Error("WORLD_PLAYTHROUGH_HOLD");
    }
    evidence.phases.push({ id: stage.id, observed: "spatial conditions met" });
    await save();
  }
  evidence.status = "review_result_dialog";
} catch (e) {
  evidence.error = String(e);
  console.error(evidence.error);
  process.exitCode = 1;
} finally {
  if (attached) {
    try {
      await diagnostics();
    } catch (e) {
      evidence.diagnosticError = String(e);
    }
    try {
      const final = await tool("game.detach", {});
      evidence.detached = final.stopped && final.sourceUnchanged;
    } catch (e) {
      evidence.cleanupError = String(e);
    }
  }
  child.stdin.end();
  evidence.unchanged = digest(await fs.readFile(map)) === revision;
  if (!evidence.detached || !evidence.unchanged) process.exitCode = 1;
  await save();
}
