import { checkPortableTools } from "./tool-contract.mjs";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { gunzipSync } from "node:zlib";
import { setTimeout, clearTimeout } from "node:timers";

const app = path.resolve(process.argv[2] ?? "release/SC2-UI-Workbench-Windows/app");
const portableNode = path.resolve(app, "../runtime/node.exe");
const nodeExecutable = await fs.stat(portableNode).then(
  () => portableNode,
  () => process.execPath,
);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-portable-smoke-"));
const checks = [];
const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
let child, gui, report;
try {
  await fs.writeFile(path.join(root, "Index.SC2Layout"), "<Desc></Desc>");
  for (const name of await fs.readdir("src/tests/fixtures/terrain-native/nydus"))
    await fs.writeFile(
      path.join(root, name.slice(0, -3)),
      gunzipSync(await fs.readFile(path.join("src/tests/fixtures/terrain-native/nydus", name))),
    );
  for (const name of await fs.readdir("src/tests/fixtures/map-native/nydus"))
    if (name.endsWith(".gz"))
      await fs.writeFile(
        path.join(root, name.slice(0, -3)),
        gunzipSync(await fs.readFile(path.join("src/tests/fixtures/map-native/nydus", name))),
      );
  // Offline smoke uses a standalone document, without the fixture's Battle.net-only mods.
  await fs.writeFile(path.join(root, "DocumentInfo"), "<DocInfo><Dependencies/></DocInfo>");
  await fs.mkdir(path.join(root, "Base.SC2Data/GameData"), { recursive: true });
  await fs.writeFile(
    path.join(root, "Base.SC2Data/GameData/LightData.xml"),
    '<Catalog><CLight id="Base"/></Catalog>',
  );
  child = spawn(nodeExecutable, [path.join(app, "dist/index.js")], {
    env: {
      ...process.env,
      SC2_UI_ROOT: root,
      SC2_MCP_PROFILE: "all",
      SC2_MCP_EAGER: "1",
      SC2_GAME_ALLOW_LAUNCH: "0",
      SC2_MCP_MODULES: "",
      SC2_UI_ARCHIVE_ADAPTER: "",
      SC2_ASSET_ROOTS: "",
    },
    windowsHide: true,
    cwd: root,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let diagnostic = "";
  const pending = new Map();
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(-2000);
  });
  function terminatePending(reason) {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(reason);
    }
    pending.clear();
  }
  child.once("error", terminatePending);
  child.once("close", (code, signal) =>
    terminatePending(Error("PORTABLE_CHILD_CLOSED " + (signal ?? code) + " " + diagnostic)),
  );
  let id = 0;
  createInterface({ input: child.stdout }).on("line", (line) => {
    const response = JSON.parse(line),
      waiter = pending.get(response.id);
    if (waiter) {
      pending.delete(response.id);
      clearTimeout(waiter.timer);
      if (response.error) waiter.reject(new Error(JSON.stringify(response.error)));
      else waiter.resolve(response.result);
    }
  });
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      const requestId = ++id;
      // The functional smoke run includes cold imports and native archive round trips.
      const timeoutMs = method === "tools/call" ? 120000 : method === "initialize" ? 60000 : 15000;
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`Timeout after ${timeoutMs} ms: ${params.name ?? method}`));
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params }) + "\n");
    });
  const call = async (name, args = {}, expectError = false) => {
    const result = await send("tools/call", { name, arguments: args });
    assert.equal(Boolean(result.isError), expectError, JSON.stringify(result));
    return JSON.parse(result.content.find((item) => item.type === "text").text);
  };
  const initialized = await send("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "portable-smoke", version: "1" },
  });
  assert.equal(initialized.serverInfo.version, version);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const tools = await send("tools/list", {});
  const index = JSON.parse(await fs.readFile(path.join(app, "dist/app/tool-index.json"), "utf8"));
  checkPortableTools(index, tools.tools);
  assert.equal((await call("project.status", { task: "inspect" })).mutation, false);
  assert.ok(tools.tools.some((tool) => tool.name === "trigger.labels"));
  assert.ok(tools.tools.some((tool) => tool.name === "trigger.search_functions"));
  assert.ok(tools.tools.some((tool) => tool.name === "data.plan"));
  assert.ok(tools.tools.some((tool) => tool.name === "data.batch"));
  assert.ok(tools.tools.some((tool) => tool.name === "data.apply_plan"));
  assert.ok(tools.tools.some((tool) => tool.name === "trigger.label_of"));
  assert.ok(tools.tools.some((tool) => tool.name === "map.capabilities"));
  const map = await call("map.capabilities");
  assert.equal(map.cleanMapCreation, false);
  checks.push(
    `portable MCP initialize, all ${tools.tools.length} tools including strict Data batch/plan and NativeLib discovery and Map capabilities`,
  );
  const coverage = await call("ui.project_status");
  const reportedModules = Object.keys(coverage.modules).sort();
  for (const name of [
    "script",
    "ui",
    "cutscene",
    "text",
    "data",
    "ai",
    "document",
    "settings",
    "casc",
    "browse",
    "placement",
    "terrain",
    "map",
  ])
    assert.ok(reportedModules.includes(name), "Missing project status module: " + name);
  assert.equal(coverage.completeEngineCoverage, false);
  checks.push(
    "MCP project status covers " +
      reportedModules.length +
      " modules without engine completeness claim",
  );
  await fs.writeFile(path.join(root, "MapScript.galaxy"), "void InitMap () {\n}\n");
  const script = await call("script.recipe", {
    file: "Scripts/Custom.galaxy",
    name: "CustomInit",
    kind: "init",
  });
  await call("script.apply", { planId: script.planId, dryRun: false });
  await call("script.save", { file: "Scripts/Custom.galaxy", backup: false });
  const connected = await call("script.connect", {
    file: "Scripts/Custom.galaxy",
    init: "CustomInit",
  });
  await call("script.apply", { planId: connected.planId, dryRun: false });
  await call("script.save", { file: "MapScript.galaxy", backup: false });
  assert.match(await fs.readFile(path.join(root, "MapScript.galaxy"), "utf8"), /CustomInit\(\);/);
  checks.push("portable Galaxy native schema, recipe and Include/init plan/stage/save");
  await fs.writeFile(
    path.join(root, "Triggers"),
    '<TriggerData><Library Id="Local"><Root/></Library></TriggerData>',
  );
  const guiFunction = await call("trigger.describe_function", { name: "Wait" });
  assert.equal(guiFunction.name, "Wait");
  assert.equal(guiFunction.support.supported, true);
  assert.equal(guiFunction.parameters[0].id, "00000419");
  const guiPlan = await call("trigger.plan", {
    create: { library: "Local", identifier: "PortableInit" },
    calls: [
      { kind: "Event", function: "TriggerAddEventMapInit", args: {} },
      {
        kind: "Action",
        function: "Wait",
        args: {
          "00000419": { kind: "literal", type: "fixed", value: "0.5" },
          "00000420": { kind: "preset", id: "00000013" },
        },
      },
    ],
  });
  await call("trigger.apply", { planId: guiPlan.planId, dryRun: false });
  await call("trigger.save", { backup: false });
  assert.equal((await call("trigger.validate")).valid, true);
  const discovered = await call("trigger.search_functions", { query: "IfThenElse", limit: 5 });
  assert.ok(discovered.total > 0);
  const rejected = await call(
    "data.apply",
    {
      operations: [
        {
          op: "object.create",
          ctype: "CEffectDamage",
          id: "PortableBad",
          fields: [{ name: "AuditDefinitelyNotAnSC2Field", value: "x" }],
        },
      ],
    },
    true,
  );
  assert.equal(rejected.accepted, false);
  assert.ok(rejected.authoring.diagnostics.some((d) => d.code === "DATA_AUTHOR_FIELD_UNKNOWN"));
  const dataPlan = await call("data.plan", {
    operations: [
      {
        op: "object.create",
        ctype: "CEffectDamage",
        id: "PortablePlannedDamage",
        fields: [{ name: "Amount", value: 2 }],
      },
    ],
  });
  assert.equal(dataPlan.readyToApply, true);
  const dataPreview = await call("data.apply_plan", { planId: dataPlan.planId });
  assert.equal(dataPreview.authoring.accepted, true);
  const batch = await call("data.batch", {
    response: "full",
    changes: [
      {
        file: "Base.SC2Data/GameData/EffectData.xml",
        operations: [
          {
            op: "object.create",
            ctype: "CEffectSet",
            id: "PortableSet",
            fields: [{ name: "EffectArray", value: "PortableDamage" }],
          },
        ],
      },
      {
        file: "Base.SC2Data/GameData/DamageData.xml",
        operations: [
          {
            op: "object.create",
            ctype: "CEffectDamage",
            id: "PortableDamage",
            fields: [{ name: "Amount", value: 3 }],
          },
        ],
      },
    ],
  });
  assert.equal(
    batch.authoring.every((x) => x.authoring.accepted),
    true,
  );
  checks.push(
    "portable strict Data rejection, immutable plan and cross-file future-reference batch",
  );
  const dataType = await call("data.describe_type", { ctype: "CEffectSet" });
  assert.ok(JSON.stringify(dataType).includes("EffectArray"));
  checks.push(
    "portable typed GUI authoring registry and declared XSD index resolve outside source checkout",
  );
  const readiness = await call("ui.test_readiness");
  assert.equal(readiness.standardFunctionCoverage, "PARTIAL");
  assert.equal(readiness.targetChecks.galaxyCompiler, "NOT_EXECUTED");
  checks.push("portable project test readiness exposes static scope and unexecuted target gates");
  const lighting = await call("terrain.lighting.plan", {
    operations: [
      { op: "lighting.preset", id: "PortableNight", parent: "Base", exposure: 1.2 },
      { op: "lighting.assign", id: "PortableNight" },
    ],
  });
  const staged = await call("terrain.apply", { planId: lighting.id, dryRun: false, stage: true });
  await call("terrain.save", {
    transactionId: staged.transaction.transactionId,
    dryRun: false,
    backup: false,
  });
  assert.equal((await call("terrain.lighting.inspect")).localBinding.lighting, "PortableNight");
  checks.push("portable MCP native lighting plan/stage/save/inspect");
  await call("ui.create_file", {
    file: "Created.SC2Layout",
    kind: "layout",
    includeIn: "Index.SC2Layout",
    dryRun: false,
    stage: true,
  });
  assert.equal(
    await fs.stat(path.join(root, "Created.SC2Layout")).then(
      () => true,
      () => false,
    ),
    false,
  );
  const saved = await call("ui.save", { file: "Created.SC2Layout", backup: true });
  assert.deepEqual(saved.savedFiles.sort(), ["Created.SC2Layout", "Index.SC2Layout"]);
  assert.match(await fs.readFile(path.join(root, "Index.SC2Layout"), "utf8"), /Created.SC2Layout/);
  checks.push("MCP joint layout/Include staged group save and backup");
  const nativeComponents = await call("terrain.components.inspect");
  assert.equal(nativeComponents.valid, true);
  await call("map.blueprint.register", { id: "SmokeTemplate", dryRun: false });
  const createRequest = {
    blueprintId: "SmokeTemplate",
    destinationDirectory: ".sc2mcp-output/created",
    landscape: { style: "desert", seed: 42, relief: 0.25 },
  };
  const mapPreview = await call("map.create", createRequest);
  const mapCreated = await call("map.create", { ...createRequest, dryRun: false });
  assert.equal(mapCreated.contentSha256, mapPreview.contentSha256);
  assert.equal(
    (await call("map.inspect", { directory: createRequest.destinationDirectory })).valid,
    true,
  );
  const packed = await call("map.export", {
    directory: createRequest.destinationDirectory,
    archive: ".sc2mcp-output/portable-created.SC2Map",
    dryRun: false,
    backup: false,
  });
  assert.equal(packed.verification.reopened, true);
  assert.ok(packed.verification.entryCount > 10);
  const packedInspect = await call("map.archive.inspect", {
    archive: ".sc2mcp-output/portable-created.SC2Map",
  });
  assert.ok(packedInspect.entries.length > 10);
  checks.push(
    "bundled native Windows archive backend exports, reopens and verifies every created-map entry",
  );
  const sourceFiles = await call("ui.list_files");
  assert.equal(JSON.stringify(sourceFiles).includes(".sc2mcp-output"), false);
  checks.push(
    "portable native template register/create with exact dry-run manifest and isolated output indexing",
  );
  const { startGuiServer } = await import(pathToFileURL(path.join(app, "dist/gui/server.js")));
  gui = await startGuiServer({ root, port: 0 });
  const get = async (endpoint) => {
    const response = await globalThis.fetch(gui.url + endpoint);
    assert.equal(response.status, 200);
    return response;
  };
  assert.equal((await (await get("/api/health")).json()).version, version);
  const guiStatus = await (await get("/api/project/status")).json();
  assert.deepEqual(Object.keys(guiStatus.modules).sort(), reportedModules);
  assert.equal(guiStatus.completeEngineCoverage, false);
  const html = await (await get("/")).text();
  assert.match(html, /projectStatusButton/);
  assert.match(html, /terrainWaterControls/);
  checks.push("portable HTTP health, project coverage endpoint and GUI button asset");
  report = {
    nodeExecutable,
    bundledNodeUsed: nodeExecutable === portableNode,
    version: version,
    status: "PASS",
    checks,
    windowsLauncherExecution: "NOT_EXECUTED",
    guiVisual: "NOT_EXECUTED",
    editor: "NOT_EXECUTED",
    runtime: "NOT_EXECUTED",
  };
} finally {
  if (gui) await gui.close();
  if (child) {
    child.stdin.end();
    if (child.pid && child.exitCode === null && child.signalCode === null)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("PORTABLE_CHILD_EXIT_TIMEOUT")), 3000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        if (!child.kill() && (child.exitCode !== null || child.signalCode !== null)) {
          clearTimeout(timer);
          resolve();
        }
      });
  }
  await fs.rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
}
await fs.writeFile(
  process.argv[3] ?? "generated/project-portable-smoke.json",
  JSON.stringify(report, null, 2) + "\n",
);
globalThis.console.log(JSON.stringify(report, null, 2));
