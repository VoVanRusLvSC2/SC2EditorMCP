import process from "node:process";
import console from "node:console";
// Compare discovery catalogs with offline evidence. No recovered code goes into runtime.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cutsceneCoverage } from "../dist/modules/cutscenePreview/manualCoverage.js";

const [recovered, baseline, destination] = process.argv.slice(2);
if (!recovered || !baseline || !destination)
  throw Error("Expected RecoveredCpp directory, previous tool-index.json, output report");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const schema = await json("generated/cutscene-schema.json");
const index = await json("dist/app/tool-index.json");
const old = await json(baseline);
const now = new Map(index.all.map((tool) => [tool.name, tool.inputSchema]));
const then = new Map(old.all.map((tool) => [tool.name, tool.inputSchema]));
const commands = {
  previous: then.size,
  total: now.size,
  missing: [...then.keys()].filter((name) => !now.has(name)),
  added: [...now.keys()].filter((name) => !then.has(name)),
  changes: [...then]
    .filter(([name, input]) => now.has(name) && !isDeepStrictEqual(input, now.get(name)))
    .map(([name]) => name),
};
const catalog = await readFile(join(recovered, "97563/Modules/Cutscene/catalog.hpp"), "utf8");
const lighting = await readFile(join(recovered, "Shared/Research/cut_light.hpp"), "utf8");
const hash = (text) => createHash("sha256").update(text).digest("hex");
const entries = [
  ...catalog.matchAll(/\{\{\s*(0x[\dA-F]+),[^\r\n]*?"([^"]+)",\s*"Cutscenes\/Property\/[^"]+"/gi),
].map((m) => ({ group: m[1], name: m[2] }));
const lightGroup = entries.find((r) => r.name === "lightOpaque")?.group;
if (!lightGroup || !entries.length) throw Error("Recovered catalog format changed");
const xml = new Set(schema.properties.map((p) => p.xmlName));
const local = new Set(
  schema.properties.filter((p) => p.objectType === "CCutsceneNodeLight").map((p) => p.xmlName),
);
const absent = (records, keys) =>
  [...new Set(records.map((r) => r.name).filter((name) => !keys.has(name)))].sort();
const coverage = cutsceneCoverage(undefined, undefined, "features");
const report = {
  commands,
  native: {
    gameCorpus: schema.gameBuild,
    editorBuild: schema.editorBuild,
    types: schema.nodes.length,
    properties: schema.properties.length,
    status: schema.properties.reduce((a, p) => {
      a[p.coverage] = (a[p.coverage] || 0) + 1;
      return a;
    }, {}),
    functions: schema.runtime.functions.length,
    constants: schema.runtime.constants.length,
    objects: schema.nodes.map((n) => ({
      type: n.nativeType,
      observations: n.observedInCorpus,
      properties: schema.properties
        .filter((p) => p.objectType === n.nativeType)
        .map((p) => ({ name: p.xmlName, status: p.coverage })),
    })),
  },
  recovered: {
    catalogSha256: hash(catalog),
    lightModelSha256: hash(lighting),
    registrations: entries.length,
    unconfirmedGlobalNames: absent(entries, xml),
    unconfirmedLocalLightNames: absent(
      entries.filter((e) => e.group === lightGroup),
      local,
    ),
  },
  manual: {
    counts: coverage.counts,
    missing: coverage.missing,
    matrix: coverage.matrix,
    features: coverage.features,
  },
  originalEditorValidated: false,
  gameValidated: false,
};
await writeFile(destination, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ commands, recovered: report.recovered, manual: coverage.counts }));
if (commands.missing.length || coverage.matrix.length !== coverage.featureCount)
  process.exitCode = 1;
