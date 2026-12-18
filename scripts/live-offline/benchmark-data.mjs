// Real registered Live Data callbacks, archive helper, leases and hash guards.
// Only the UI is simulated. Never load a Windows bridge or touch a user's map.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import console from "node:console";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { LiveDataXml } from "../../dist/modules/editorLive/dataXml.js";
import { registerObjectTools } from "../../dist/modules/editorLive/objectTools.js";
import { Workspace } from "../../dist/core/workspace.js";
import { packArchive } from "../../dist/archive/archiveAdapter.js";
import { withLiveCounters } from "../../dist/core/livePerformance.js";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "live-data-bench-"));
const archive = path.join(dir, "Test.SC2Map");
const root = path.join(dir, "Components", "Base.SC2Data", "GameData");
const window = {
  windowId: "57",
  processId: 998812,
  processStart: "781722",
  title: "Data - [" + archive + "*] - StarCraft II Editor",
  enabled: true,
  acceptsFiles: true,
};
const unitXml =
  "<Catalog>" +
  Array.from(
    { length: 2400 },
    (_, i) => '<CUnit id="Unit' + i + '"><LifeMax value="100"/><Armor value="3"/></CUnit>',
  ).join("") +
  "</Catalog>";
const effectXml =
  '<Catalog><CEffectDamage id="Impact"/><CUnit id="Guest"><LifeMax value="300"/></CUnit></Catalog>';
const desktop = {
  async windows() {
    return [window];
  },
  async window() {
    return window;
  },
  async temporaryDirectory() {
    return dir;
  },
  async command(_w, op, args) {
    assert.equal(op, 40);
    if (args.field === "status")
      return { xmlControl: true, selected: true, mapLocal: true, readOnly: 0, modified: 0 };
    const source = args.value === "Effect" ? effectXml : unitXml;
    const bytes = Buffer.byteLength(source);
    if (bytes > 24000)
      await fs.writeFile(
        path.join(dir, "SC2EditorToolkit-live-data", args.token + ".xml"),
        source,
        { flag: "wx" },
      );
    return {
      bytes,
      snapshotExported: true,
      bufferModified: false,
      mapMutation: false,
      fingerprint: "native-" + args.value,
      ...(bytes <= 24000 && { inlineXml: source }),
    };
  },
};
const data = new LiveDataXml(new Workspace(dir), () => undefined, desktop);
const tools = new Map();
registerObjectTools(
  {
    registerTool(name, options, call) {
      tools.set(name, (input) => call(options.inputSchema.parse(input)));
    },
  },
  { data },
);

async function measure(unit, n) {
  const times = [];
  const span = {};
  for (let i = 0; i <= n; i++) {
    const start = performance.now();
    const raw = await withLiveCounters(span, () =>
      tools.get("live.data.read")({
        windowId: window.windowId,
        archive,
        unit,
        fields: ["LifeMax", "Armor"],
      }),
    );
    const value = JSON.parse(raw.content[0].text);
    assert.equal(
      value.declaredFields?.[0]?.xml,
      unit === "Guest" ? '<LifeMax value="300"/>' : '<LifeMax value="100"/>',
      raw.content[0].text.slice(0, 200),
    );
    assert.equal(value.declaredFields[1].xml, unit === "Guest" ? null : '<Armor value="3"/>');
    if (i) times.push(performance.now() - start);
    await tools.get("live.data.release")({ snapshotId: value.snapshotId });
  }
  times.sort((a, b) => a - b);
  return {
    samples: n,
    medianMs: times[Math.floor(n / 2)],
    p95Ms: times[Math.ceil(n * 0.95) - 1],
    last: span.live,
  };
}
try {
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(path.join(dir, "SC2EditorToolkit-live-data"));
  const domains = [
    "Unit",
    "Effect",
    "Abil",
    "Weapon",
    "Behavior",
    "Button",
    "Model",
    "Sound",
    "Turret",
    "Validator",
    "Upgrade",
    "Actor",
    "Item",
  ];
  for (const domain of domains)
    await fs.writeFile(
      path.join(root, domain + "Data.xml"),
      domain === "Unit" ? unitXml : domain === "Effect" ? effectXml : "<Catalog/>",
    );
  await packArchive(path.join(dir, "Components"), archive, { backup: false });
  console.log(
    JSON.stringify(
      {
        editorStarted: false,
        bytes: Buffer.byteLength(unitXml),
        direct: await measure("Unit2369", 30),
        foreign: await measure("Guest", 7),
      },
      null,
      2,
    ),
  );
} finally {
  await data.close();
  await fs.rm(dir, { recursive: true, force: true });
}
