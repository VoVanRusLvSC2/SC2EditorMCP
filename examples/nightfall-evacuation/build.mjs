import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile } from './mission.mjs';
import { labelFolders } from './folder-labels.mjs';
import { organizeRecovered } from './organize-recovered.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const mcpHome = resolve(process.env.SC2_MCP_HOME ?? join(here, '..', '..'));
const fromMcp = (path) => import(pathToFileURL(join(mcpHome, path)).href);
const [
  { extractArchive, packArchive }, { readObjects }, { readTriggerXml }, { TriggerWorkspace }, { Workspace },
  { StringTableDocument }, { decodeXmlValue }, { Client }, { StdioClientTransport },
] = await Promise.all([
  fromMcp('dist/archive/archiveAdapter.js'),
  fromMcp('dist/modules/terrain/surface/format/formats/objects.js'),
  fromMcp('dist/modules/trigger/preparedXml.js'),
  fromMcp('dist/modules/trigger/workspace.js'),
  fromMcp('dist/core/workspace.js'),
  fromMcp('dist/modules/text/stringTable.js'),
  fromMcp('dist/core/xmlScanner.js'),
  fromMcp('node_modules/@modelcontextprotocol/client/dist/index.mjs'),
  fromMcp('node_modules/@modelcontextprotocol/client/dist/stdio.mjs'),
]);

const started = performance.now();
const { galaxy, placements, folders, stats } = compile();
const evidence = { stats, timingMs: {} };
// Recovery's MPQ helper needs headroom below Windows legacy path limits.
const scratch = await mkdtemp(join(tmpdir(), 'sc2-nightfall-'));
assert(process.env.SC2_EVACUATION_TEMPLATE, 'Set SC2_EVACUATION_TEMPLATE to the original Nightfall Cascade template.');
const source = resolve(process.env.SC2_EVACUATION_TEMPLATE);
const components = join(scratch, 'source');
const runtimeName = 'NightfallEvacuation-Runtime.SC2Map';
const prepared = join(scratch, runtimeName);
const finalName = 'NightfallEvacuation.SC2Map';
const final = join(scratch, finalName);
const digest = (content) => createHash('sha256').update(content).digest('hex');
const json = (object) => JSON.stringify(object, null, 2) + '\n';
async function time(name, work) {
  const start = performance.now();
  try { return await work(); }
  finally { evidence.timingMs[name] = Math.round(performance.now() - start); }
}

async function prepare() {
  const extracted = await extractArchive(source, components);
  const localized = join(components, 'enUS.SC2Data/LocalizedData/GameStrings.txt');
  const gameStrings = await readFile(localized, 'utf8');
  assert(/^DocInfo\/Name=.*$/m.test(gameStrings));
  await Promise.all([
    writeFile(localized, gameStrings.replace(/^DocInfo\/Name=.*$/m, 'DocInfo/Name=Nightfall Evacuation')),
    writeFile(join(components, 'MapScript.galaxy'), galaxy),
    rm(join(components, 'Triggers')),
    writeFile(join(here, 'NightfallEvacuation.galaxy'), galaxy),
  ]);
  const runtime = await packArchive(components, prepared);
  evidence.source = { file: relative(here, source), sha256: digest(await readFile(source)) };
  evidence.runtime = { file: relative(here, prepared), sha256: digest(await readFile(prepared)), reopened: runtime.verification.reopened };
  return extracted.verification.contentSha256;
}

async function organize(candidate) {
  const directory = join(scratch, 'recovered');
  await extractArchive(candidate, directory);
  const path = join(directory, 'Triggers');
  const tableFile = (locale) => join(directory, locale, 'LocalizedData/TriggerStrings.txt');
  const [unorganized, localeEntries, enTable] = await Promise.all([
    readFile(path, 'utf8'), readdir(directory, { withFileTypes: true }),
    readFile(tableFile('enUS.SC2Data'), 'utf8').then((text) => new StringTableDocument(text)),
  ]);
  const original = readTriggerXml(unorganized);
  const requested = new Set(folders.map(({ type, name }) => type + ':' + name));
  const elements = new Map();
  for (const node of original.nodes) {
    if (node.tag !== 'Element' || original.nodes[node.parentId]?.tag !== 'TriggerData') continue;
    const type = node.attrs.Type;
    const identifier = node.childIds.map((id) => original.nodes[id]).find((child) => child.tag === 'Identifier');
    const names = new Set([
      identifier && decodeXmlValue(unorganized.slice(identifier.startTagEnd, identifier.endTagStart)),
      enTable.get(type + '/Name/' + node.attrs.Id)?.value,
    ]);
    for (const name of names) {
      const key = type + ':' + name;
      if (!requested.has(key)) continue;
      assert(!elements.has(key), 'Ambiguous GUI element ' + key);
      elements.set(key, node.attrs.Id);
    }
  }
  const assignments = folders.map(({ type, name, folder }) => {
    const id = elements.get(type + ':' + name);
    assert(id, 'Missing recovered ' + type + ': ' + name);
    return { type, id, folder };
  });
  const organized = organizeRecovered(unorganized, original, assignments, [
    'MAIN', 'GAMEPLAY', 'OBJECTIVE', 'CINEMATIC', 'FUNCTIONS',
  ]);
  const labels = labelFolders(organized.xml, readTriggerXml(organized.xml));
  evidence.folderLabels = labels.metadata;
  evidence.nestedFolderLabels = labels.inherited;
  await Promise.all([
    writeFile(path, labels.xml),
    ...localeEntries.filter((entry) => entry.isDirectory() && /^[a-z]{4}\.SC2Data$/i.test(entry.name) && entry.name !== 'Base.SC2Data')
      .map(async (entry) => {
        const file = tableFile(entry.name);
        const doc = new StringTableDocument(await readFile(file, 'utf8'));
        doc.setMany([...organized.names, ...labels.names]);
        await writeFile(file, doc.source);
      }),
  ]);
  await packArchive(directory, final);
  return organized.folders;
}

const transport = new StdioClientTransport({
  command: process.execPath, args: ['dist/index.js'], cwd: mcpHome, stderr: 'inherit',
  env: {
    ...process.env, SC2_UI_ROOT: scratch, SC2_MCP_PROFILE: 'workflow',
    SC2_GAME_ALLOW_LAUNCH: '0',
  },
});
const client = new Client({ name: 'nightfall-evacuation-build', version: '1.0.0' });
let baseline;
try {
  [baseline] = await Promise.all([time('prepare', prepare), time('connect', () => client.connect(transport))]);
  const recovery = await time('recovery', async () => {
    const response = await client.callTool({ name: 'recovery.build', arguments: {
      map: runtimeName, benchmark: true, expectedRevision: 'b604e69e9ba9a4f5c490f65ef65788783b891ffb',
    } }, { timeout: 280000 });
    const result = response.content[0]?.text;
    if (response.isError) throw Error(result);
    return JSON.parse(result);
  });
  evidence.recovery = recovery;
  assert(recovery.candidate, 'MCP produced no GUI archive ' + json(recovery));
  const receipt = join(scratch, recovery.report);
  evidence.recoveryReport = relative(here, receipt);
  const { variants } = JSON.parse(await readFile(receipt, 'utf8'));
  const variant = variants.find((entry) => entry.candidate && entry.staticEquivalent) ?? variants.find((entry) => entry.candidate);
  assert(variant?.comparison?.strictExact && variant.typedComplete,
    'Full GUI recovery did not produce strictly equivalent, fully typed output.');
  await writeFile(join(here, 'RoundTrip.json'), json({
    sourceGalaxySha256: digest(galaxy), comparison: variant.comparison, typedComplete: variant.typedComplete,
    status: variant.status, catalogQualification: variant.needsCatalogApiQualification,
  }));
  const tree = await time('organize', () => organize(join(scratch, recovery.candidate)));
  evidence.guiFolders = tree;
  await time('verify', async () => {
    const reopened = join(scratch, 'verified');
    const extract = await extractArchive(final, reopened);
    const actual = extract.verification.contentSha256;
    for (const [file, hash] of Object.entries(baseline)) {
      if (['Objects', 'MapInfo', 'DocumentInfo'].includes(file)
        || file.startsWith('t3') || file.startsWith('Base.SC2Data/GameData/')) {
        assert.equal(actual[file], hash, 'Map foundation changed: ' + file);
      }
    }
    assert.equal(digest(galaxy), actual['MapScript.galaxy'], 'Archive contains a different Galaxy script.');
    const objectXml = readObjects(await readFile(join(reopened, 'Objects'), 'utf8'));
    const byId = new Map(placements.map((row) => [row.id, row]));
    const types = { PointFromId: 'point', UnitFromId: 'unit', CameraInfoFromId: 'camera' };
    const references = [...galaxy.matchAll(/\b(PointFromId|UnitFromId|CameraInfoFromId)\((\d+)\)/g)];
    for (const [, fn, id] of references) {
      const placed = byId.get(Number(id));
      assert.equal(placed?.kind, types[fn]);
      assert.equal(objectXml.byId.get(Number(id)).position, placed.x + ',' + placed.y + ',0');
    }
    evidence.objectReferences = references.length;
    const report = await new TriggerWorkspace(new Workspace(reopened)).validate();
    assert.equal(report.valid, true);
    evidence.guiValidation = report;
  });
  await copyFile(final, join(here, finalName));
  evidence.archive = { file: finalName, sha256: digest(await readFile(final)) };
  console.log(json({ archive: evidence.archive, stats }));
} finally {
  await client.close();
  evidence.timingMs.total = Math.round(performance.now() - started);
  await writeFile(join(here, 'BuildVerification.json'), json(evidence));
}
