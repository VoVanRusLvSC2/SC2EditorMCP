import { Buffer } from "node:buffer";
import process from "node:process";
import console from "node:console";
import { performance } from "node:perf_hooks";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { planWorld, resolveWorldSpec } from "../dist/modules/world/plan.js";
import { compileWorldSurface } from "../dist/modules/world/surface.js";
import { structureLayout } from "../dist/modules/world/structureLayout.js";
import { worldTriggers } from "../dist/modules/world/gameplay.js";
import { worldTerrainMinimap } from "../dist/modules/world/minimap.js";
import { parseState } from "../dist/modules/terrain/operations.js";
import { packArchive, extractArchive, directoryManifest } from "../dist/archive/archiveAdapter.js";
const palette = {
  PortZion: ["ConveyorBelt", "Dirt", "DirtCracked", "Grating", "Junk", "Mesh", "Rock", "Tiles"],
  Agria: ["Dirt", "Grass", "GrassDark", "Rock", "Crops", "Brush", "DirtDark", "Sand"],
  MarSara: ["Dirt", "DirtCracked", "Concrete", "Panels", "Rock", "Sand", "Dust", "Gravel"],
  Redstone: ["RockyDirt", "Rock", "Dirt", "Panels"],
  Tarsonis: ["Dirt", "Rubble", "Detail", "Plating", "Concrete", "Grass", "DirtRough", "Cracks"],
};
function sector(tileSet, seed) {
  const [west, east, road, deck] = palette[tileSet].map((m) => tileSet + m);
  return {
    version: 1,
    name: tileSet + " yard",
    mode: "mission",
    landscape: "campaign",
    width: 96,
    height: 64,
    seed,
    starts: ["West"],
    objective: "East",
    zones: [
      {
        id: "West",
        anchor: { x: 0.2, y: 0.5 },
        materials: { ground: west, road, scatter: [west] },
      },
      {
        id: "East",
        anchor: { x: 0.8, y: 0.5 },
        materials: { ground: east, road, scatter: [east] },
        composition: {
          pockets: [{ center: { x: 71, y: 45 }, radius: 6, paint: true, material: deck }],
        },
      },
    ].map((z) => ({ ...z, biome: "natural", tileSet, landform: "plain" })),
    connections: [{ from: "West", to: "East", kind: "road", width: 6 }],
  };
}
const bytes = (x) =>
  Buffer.from(
    JSON.stringify(x, (_, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v)),
  );
const sha = (b) => createHash("sha256").update(b).digest("hex");
const out = await mkdtemp(join(process.env.SC2_MCP_TEST_ROOT || tmpdir(), "world-parity-"));
const expected = process.argv[2] ? JSON.parse(await readFile(process.argv[2], "utf8")) : null;
const record = {};
console.log("artifacts", out);
for (const [region, start] of Object.entries({
  Agria: 31,
  Redstone: 31,
  MarSara: 761201,
  Tarsonis: 812941,
  PortZion: 834207,
})) {
  for (let seed = start; seed < start + 3; seed++) {
    const key = region + "-" + seed;
    try {
      const raw =
        region === "PortZion"
          ? { ...JSON.parse(await readFile("maps/port-zion/WorldSpec.json", "utf8")), seed }
          : region === "Tarsonis"
            ? { generator: "rail-interception", name: "Dispatch test", seed }
            : sector(region, seed);
      const spec = resolveWorldSpec(raw),
        t = performance.now(),
        plan = planWorld(spec),
        planned = performance.now(),
        structures = structureLayout(spec, plan);
      const tile = (id) => ({
        id,
        sourcePaths: [],
        cliffs:
          id === "PortZion"
            ? ["PortZionCliff0", "PortZionCliff1"]
            : id === "Tarsonis"
              ? ["TarsonisCliff0"]
              : [],
        textures: palette[id].map((n) => id + n),
      });
      const surface = compileWorldSurface(spec, plan, plan.sets.map(tile), undefined, structures),
        done = performance.now();
      const inputs = new Map(surface.files);
      inputs.set(
        "Minimap.tga",
        worldTerrainMinimap(parseState(surface.files), structures, region === "Redstone", 128),
      );
      inputs.set("Parameters.json", bytes(spec));
      inputs.set("Layout.json", bytes(plan));
      inputs.set(
        "PlacementPlan.json",
        bytes({ structures, props: surface.portUnits, groups: plan.decorGroups }),
      );
      inputs.set(
        "TriggerPlan.json",
        bytes(
          worldTriggers(
            spec.mode,
            [1],
            plan.zones.find((z) => z.id === spec.objective)?.center ?? plan.zones.at(-1).center,
          ),
        ),
      );
      const dir = join(out, key),
        archive = dir + ".SC2Map";
      await mkdir(dir);
      for (const [name, b] of inputs) await writeFile(join(dir, name), b);
      const packed = performance.now();
      await packArchive(dir, archive);
      const saved = performance.now();
      await extractArchive(archive, dir + "-reopen");
      const entries = await directoryManifest(dir + "-reopen");
      const sums = Object.fromEntries(entries.map(({ file, sha256 }) => [file, sha256]));
      assert.deepEqual(sums, Object.fromEntries([...inputs].map(([n, b]) => [n, sha(b)])));
      if (expected) assert.deepEqual(sums, expected[key]);
      record[key] = sums;
      await writeFile(join(out, "components.json"), JSON.stringify(record, null, 2));
      console.log(
        "PASS",
        key,
        inputs.size,
        Math.round(planned - t),
        Math.round(done - planned),
        Math.round(saved - packed),
      );
    } catch (e) {
      console.error("FAIL", key, e.stack?.slice(0, 800));
      process.exitCode = 1;
      break;
    }
  }
}
if (!process.exitCode) {
  assert.equal(Object.keys(record).length, 15);
  if (expected) await rm(out, { recursive: true, force: true });
}
