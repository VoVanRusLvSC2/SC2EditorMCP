import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { GalaxyToolkitRuntime } from "../integrations/galaxyToolkit/runtime.js";
import { GalaxyDocument } from "../modules/script/document.js";
import { galaxyResourceReferences } from "../modules/script/resourceReferences.js";

async function workspace(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sc2-galaxy-toolkit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test("Toolkit receipt is optional and rejects an unpinned build", async (t) => {
  const root = await workspace(t);
  const receipt = path.join(root, "receipt.json");
  assert.equal(await new GalaxyToolkitRuntime(receipt).config(), undefined);
  await fs.writeFile(receipt, JSON.stringify({ root, revision: "main" }));
  await assert.rejects(new GalaxyToolkitRuntime(receipt).config(), /Invalid input/);
});

test("resource evidence keeps literals and skips computed arguments", () => {
  const doc = new GalaxyDocument(`
    void Run (string key) {
      StringExternal("Map/Name");
      StringExternal("Map/" + key);
      CatalogFieldValueGet(c_gameCatalogUnit, "Marine", "LifeMax", 0);
      DialogControlHookup(Resolve(1, 2), 0, "Local/Main");
      DialogControlHookupStandard(0, key);
    }`);
  const refs = galaxyResourceReferences(new Map([["Main.galaxy", doc]]), 20);
  assert.deepEqual(
    refs.references.map(({ kind, key }) => [kind, key]),
    [
      ["text", "Map/Name"],
      ["data", "Marine"],
      ["layout", "Local/Main"],
    ],
  );
  assert.equal(refs.dynamic, 2);
});

test("configured Toolkit uses the MCP entry points, exact bindings and staged resources", async (t) => {
  const configuration = await new GalaxyToolkitRuntime().config();
  if (!configuration) return t.skip("Optional pinned Toolkit checkout is not configured");
  const root = await workspace(t);
  const source = `include "Support"
void Run (int x) { int y = x; break; }
void Other (int x) { int y = x; }
void Reference () {
    StringExternal("Arcade/Title");
    CatalogEntryIsValid(c_gameCatalogUnit, "UnitFixture");
    DialogControlHookupStandard(0, "Local/Main");
}
`;
  const files = {
    "MapScript.galaxy": source,
    "Base.SC2Data/Support.galaxy":
      'include "TriggerLibs/natives"\nint Twice (int x) { return x + x; }\n',
    "Base.SC2Data/UI/Layout/Local.SC2Layout":
      '<Desc><Frame type="Frame" name="Main"><InventedProperty val="0"/></Frame></Desc>',
    "Base.SC2Data/GameData/UnitData.xml": '<Catalog>\r\n<CUnit id="UnitFixture"/>\r\n</Catalog>',
    Triggers:
      '<TriggerData><Element Type="FunctionDef" Id="1234ABCD"><Identifier>FixtureAction</Identifier><FlagAction/></Element></TriggerData>',
    "enus.SC2Data/LocalizedData/GameStrings.txt": "\uFEFFArcade/Title=Fixture\r\n",
    "enus.SC2Data/LocalizedData/TriggerStrings.txt": "FunctionDef/Name/1234ABCD=Fixture action\r\n",
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  const env = { ...process.env, SC2_UI_ROOT: root, SC2_MCP_MODULES: "script,ui" } as Record<
    string,
    string
  >;
  const client = new Client({ name: "galaxy-toolkit-integration", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env,
    stderr: "pipe",
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const reply = await client.callTool({ name, arguments: args });
    assert.equal(reply.isError, undefined, JSON.stringify(reply));
    const result = reply.content as Array<{ type: string; text: string }>;
    return JSON.parse(result.find((row) => row.type === "text")!.text);
  };
  try {
    await client.connect(transport);
    const galaxy = await call("script.validate", {});
    assert.equal(galaxy.toolkit.status, "compared", JSON.stringify(galaxy.toolkit));
    assert.ok(galaxy.toolkit.files.includes("Base.SC2Data/Support.galaxy"));
    assert.equal(galaxy.toolkit.nativeSource, "bundled-native-signatures");
    assert.equal(
      galaxy.toolkit.includes.find(
        (row: { include: string }) => row.include === "TriggerLibs/natives",
      ).status,
      "resolved",
    );
    assert.ok(
      galaxy.toolkit.diagnostics.some((row: { message: string }) =>
        /outside of loop/.test(row.message),
      ),
    );
    const ref = await call("script.references", {
      name: "x",
      entryFile: "mapscript.galaxy",
      file: "mapscript.galaxy",
      offset: source.indexOf("x;"),
    });
    assert.ok(ref.toolkit.symbols.references.length >= 2, JSON.stringify(ref.toolkit));
    assert.equal(ref.toolkit.symbols.resolution, "bound");
    assert.ok(
      ref.toolkit.symbols.references.every(
        (row: { offset: number }) => row.offset < source.indexOf("void Other"),
      ),
    );
    const layoutFile = "Base.SC2Data/UI/Layout/Local.SC2Layout";
    const layout = await call("ui.validate", { file: layoutFile });
    assert.equal(layout.toolkit.status, "compared", JSON.stringify(layout.toolkit));
    assert.ok(layout.toolkit.errors > 0);
    const plan = await call("script.plan", {
      operations: [
        {
          op: "file.create",
          file: "Draft.galaxy",
          source: 'void Draft () { StringExternal("Arcade/Title"); }',
        },
      ],
    });
    await call("script.apply", { planId: plan.planId, dryRun: false });
    const audit = await call("project.toolkit.audit", {
      trigger: "FixtureAction",
      data: { domain: "Unit", id: "UnitFixture" },
      textKey: "Arcade/Title",
    });
    assert.equal(audit.status, "available");
    assert.equal(audit.metadata.status, "compared", JSON.stringify(audit.metadata));
    assert.equal(audit.metadata.data.declarations[0].id, "UnitFixture");
    assert.equal(audit.metadata.localization.values[0].value, "Fixture");
    assert.equal(audit.metadata.triggers.entries[0].localized[0].value, "Fixture action");
    assert.ok(
      audit.metadata.references.some(
        (row: { file: string; status: string }) =>
          row.file === "Draft.galaxy" && row.status === "local_candidates",
      ),
    );
    assert.ok(
      audit.metadata.references.some(
        (row: { kind: string; status: string }) =>
          row.kind === "layout" && row.status === "local_candidates",
      ),
    );
    const preflight = await call("project.check", { scope: "all" });
    assert.equal(preflight.modules.toolkit.script.status, "compared");
    assert.equal(preflight.modules.toolkit.metadata.scanned.data, 1);
    await assert.rejects(fs.access(path.join(root, "Draft.galaxy")), { code: "ENOENT" });
  } finally {
    await client.close();
  }
});
