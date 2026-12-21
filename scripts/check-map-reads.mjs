import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { basename, join, resolve } from "node:path";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import process from "node:process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import console from "node:console";

const [source, entry = "dist/index.js", repeat = "0"] = process.argv.slice(2);
const fixture = [
  "--create",
  "--create-ui",
  "--create-terrain",
  "--create-casc",
  "--create-mission",
  "--create-text",
  "--create-logic",
].includes(source);
assert(fixture || (source && /\.SC2Map$/i.test(source)), "Pass an authorized disposable SC2Map");
assert(Number.isSafeInteger(+repeat) && +repeat >= 0 && +repeat <= 100);
const root = await mkdtemp(join(tmpdir(), "sc2-command-check-"));
const archive = basename(source),
  directory = "Components";
const results = new Map();
async function session(workspace, run) {
  const client = new Client({ name: "command-check", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve(entry)],
        env: { SC2_UI_ROOT: workspace, SC2_GAME_ALLOW_LAUNCH: "0", SC2_MCP_PROFILE: "all" },
        stderr: "inherit",
      }),
    );
    let reference;
    const call = async (name, args = {}) => {
      const start = performance.now();
      results.set(name, "interrupted");
      const result = await client.callTool(
        { name, arguments: args },
        {
          timeout: 240000,
        },
      );
      const elapsed = performance.now() - start;
      const text = result.content[0]?.text;
      if (name === "map.archive.inspect" && +repeat) {
        const hash = createHash("sha256").update(text).digest("hex");
        reference ??= hash;
        assert.equal(hash, reference);
        results.set("archiveBenchmark", [...(results.get("archiveBenchmark") ?? []), elapsed]);
        results.set("responseSha256", hash);
      }
      let v;
      try {
        v = JSON.parse(text);
      } catch {
        // Some tools return plain text. A response alone is not functional verification.
      }
      const status = result.isError
        ? "error"
        : !text
          ? "empty"
          : v?.passed === false || v?.ok === false || v?.valid === false || v?.available === false
            ? "negative"
            : "returned";
      results.set(name, status);
      console.error(
        name,
        Math.round(elapsed),
        status,
        status === "returned" ? "" : (text?.match(/\b[A-Z][A-Z0-9]+_[A-Z0-9_]{2,96}\b/)?.[0] ?? ""),
      );
      if (fixture) {
        assert.equal(status, "returned", name);
        return v;
      }
      return status;
    };
    await run(call);
  } finally {
    await client.close();
  }
}
async function createFixture() {
  const directory = "Foundation";
  await session(root, async (call) => {
    const plan = await call("document.plan", {
      kind: "map",
      destination: directory,
      map: { width: 64, height: 64 },
      terrain: { enabled: true, tileSet: "Agria" },
      dependencies: { mode: "standard", expansion: "liberty", campaign: false },
    });
    assert.equal(plan.valid, true);
    await call("document.create", { planId: plan.id, dryRun: false, output: "components" });
    assert.equal((await call("document.inspect", { directory })).valid, true);
  });
  if (source === "--create-logic") {
    const { verifyLogic } = await import("./verify-logic-fixture.mjs");
    await verifyLogic(join(root, directory), session);
    results.set("logicRoundTrip", "verified");
    return;
  }
  if (source === "--create-text") {
    const { verifyTextRoundTrip } = await import("./verify-text-fixture.mjs");
    await verifyTextRoundTrip(join(root, directory), session);
    results.set("textRoundTrip", "verified");
    return;
  }
  if (source === "--create-mission") {
    const { verifyMissionRoundTrip } = await import("./verify-mission-fixture.mjs");
    await verifyMissionRoundTrip(join(root, directory), session);
    results.set("missionRoundTrip", "verified");
    return;
  }
  if (source === "--create-casc") {
    const { verifyInstalledAssets } = await import("./verify-installed-assets.mjs");
    await session(join(root, directory), verifyInstalledAssets);
    return;
  }
  if (source === "--create-terrain") {
    const { verifyTerrain } = await import("./verify-terrain-fixture.mjs");
    await verifyTerrain(join(root, directory), session);
    results.set("terrainRoundTrip", "verified");
    return;
  }
  if (source === "--create-ui") {
    const { verifyInterface } = await import("./verify-ui-fixture.mjs");
    await verifyInterface(join(root, directory), session);
    results.set("uiRoundTrip", "verified");
    return;
  }
  const point = { x: 24, y: 24, z: 0 };
  const save = async (call, file) =>
    assert.equal((await call("modkit.save", { file })).changed, true);
  await session(join(root, directory), async (call) => {
    const plan = await call("placement.points.plan", {
      operations: [{ op: "create", objectId: 234, name: "Proof121", position: point }],
    });
    assert.deepEqual(plan.createdIds, [234]);
    assert.equal(
      (await call("placement.points.apply", { planId: plan.planId, dryRun: false })).accepted,
      true,
    );
    await save(call, "Objects");
    const file = "Base.SC2Data/GameData/UnitData.xml";
    const operations = [{ op: "object.create", ctype: "CUnit", id: "ProofUnit121" }];
    assert.equal(
      (await call("data.apply", { file, operations, dryRun: false, stage: true })).accepted,
      true,
    );
    await save(call, file);
  });
  const unit = async (call) =>
    (await call("placement.scan")).objects.find((o) => o.catalogId === "ProofUnit121");
  await session(join(root, directory), async (call) => {
    async function apply(name, args) {
      const plan = await call(name, args);
      assert.equal(
        (await call("placement.apply", { planId: plan.id, dryRun: false, stage: true })).accepted,
        true,
      );
      await save(call, "Objects");
    }
    await apply("placement.addUnit", {
      id: "ProofUnit121",
      position: { x: 25, y: 25, z: 0 },
      owner: 1,
    });
    const created = await unit(call);
    assert.equal(created.position, "25,25,0");
    const objectId = created.id;
    await apply("placement.move", { objectId, position: { x: 28, y: 26, z: 0 } });
    await apply("placement.rotate", { objectId, rotation: 1 });
    await apply("placement.scale", { objectId, scale: 1.25 });
    assert.equal((await call("placement.validate")).valid, true);
    assert.equal((await call("placement.geometry_check")).valid, true);
  });
  await session(root, async (call) => {
    await call("map.export", { directory, archive: "Proof.SC2Map", dryRun: false });
    await call("map.import", { directory: "Reopened", archive: "Proof.SC2Map", dryRun: false });
  });
  await session(join(root, "Reopened"), async (call) => {
    const current = await unit(call);
    assert.equal(current.position, "28,26,0");
    assert.equal(Number(current.attributes.Rotation), 1);
    assert.deepEqual(current.scale.split(",").map(Number), [1.25, 1.25, 1.25]);
    assert.equal((await call("placement.points.inspect")).points[0].attributes.Name, "Proof121");
    const remove = await call("placement.remove", { objectId: current.id });
    assert.equal(
      (await call("placement.apply", { planId: remove.id, dryRun: false, stage: true })).accepted,
      true,
    );
    assert.equal(await unit(call), undefined);
    await save(call, "Objects");
  });
  results.set("roundTrip", "verified");
}
try {
  if (fixture) await createFixture();
  else {
    await copyFile(source, join(root, archive));
    await session(root, async (call) => {
      for (let i = 0; i <= +repeat; i++)
        assert.equal(await call("map.archive.inspect", { archive }), "returned");
      if (+repeat) return;
      assert.equal(await call("map.import", { archive, directory, dryRun: false }), "returned");
    });
    const reads = `ui.list_files ui.capabilities ui.get_schema ui.audit_schema_coverage ui.list_blizzard_templates
cutscene.list_files cutscene.context cutscene.schema.inspect cutscene.schema.coverage cutscene.assets.status
text.localization_inspect text.context text.schema.inspect text.validate
data.context data.query data.validate data.peek data.references
browse.status browse.catalogs browse.validate
placement.editor_visibility placement.geometry_check placement.points.inspect placement.regions.inspect placement.scan placement.validate
ai.inspect ai.references ai.context ai.query ai.validate
terrain.cell_flags.inspect terrain.surface.overview terrain.surface.components terrain.surface.validate terrain.load.inspect terrain.foliage.inspect terrain.vision.inspect terrain.creep.inspect terrain.pathing.inspect terrain.visibility.inspect terrain.components.inspect terrain.inspect terrain.capabilities terrain.lighting.inspect terrain.landscape.inspect terrain.water.inspect terrain.analyze terrain.palette.get terrain.styles.list terrain.validate
document.components.inspect document.metadata.inspect document.capabilities document.types document.dependencies.list document.inspect
settings.validate settings.references settings.capabilities settings.inspect settings.attributes.list settings.variants.list settings.players.list
lighting.inspect map.blueprint.inspect map.blueprint.list map.capabilities map.inspect map.validate mission.contract mission.styles
script.inspect script.symbols script.validate project.history project.status modkit.capabilities ui.project_status ui.test_readiness
trigger.search_functions trigger.types trigger.labels trigger.inspect trigger.validate`;
    if (!+repeat)
      await session(join(root, directory), async (call) => {
        for (const name of reads.split(/\s+/))
          await call(
            name,
            name === "trigger.search_functions" ? { query: "UnitCreate", limit: 3 } : {},
          );
      });
  }
} finally {
  console.log(JSON.stringify(Object.fromEntries(results), null, 2));
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
