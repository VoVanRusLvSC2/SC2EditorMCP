import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractArchive, packArchive } from '../../dist/archive/archiveAdapter.js';
import { Workspace } from '../../dist/core/workspace.js';
import { TriggerWorkspace } from '../../dist/modules/trigger/workspace.js';
import { inspectObjectReferences } from '../../dist/modules/placement/objectReferences.js';

const start = performance.now();
const outputParent = path.resolve(process.argv[2] ?? tmpdir());
await mkdir(outputParent, { recursive: true });
const directory = await mkdtemp(path.join(outputParent, 'Nightfall-Edit-'));
const source = fileURLToPath(new URL('./NightfallEvacuation.SC2Map', import.meta.url));
const digest = value => createHash('sha256').update(value).digest('hex');
const sourceSha256 = digest(await readFile(source));
const components = path.join(directory, 'Components');
const extracted = await extractArchive(source, components);
const workspace = new Workspace(components);
const triggers = new TriggerWorkspace(workspace);
const before = await workspace.readRaw('Triggers');
const graphEdit = await triggers.editGraph({
  id: 'A00000EA', expectedSha256: digest(before.text), dryRun: false, stage: false,
  operation: { op: 'set_literals', changes: [{ parameterId: 'A000105B', expected: 4, value: 4.5 }] },
});
assert.equal(graphEdit.changedLiterals, 1);
const expected = /(<Element Type="Param" Id="A000105B">\s*<ParameterDef [^>]+\/>\s*<ValueType Type="fixed"\/>\s*<Value>)4\.0(<\/Value>)/;
assert(expected.test(before.text), 'Expected original GUI literal was missing');
const expectedXml = before.text.replace(expected, (_, prefix, suffix) => prefix + '4.50000000' + suffix);
assert((await workspace.readRaw('Triggers')).text === expectedXml, 'Unexpected GUI bytes changed');
assert.equal((await triggers.validate()).valid, true);
const references = await inspectObjectReferences(workspace, [6150, 6160]);
assert(references.references.some(row => row.objectId === 6150 && row.kind === 'point'));

// Keep the checked-in authored runtime source equivalent to this scoped GUI edit.
// The Editor can independently compile the candidate's graph.
const scriptFile = path.join(components, 'MapScript.galaxy');
const script = await readFile(scriptFile, 'utf8');
const callback = /bool gt_DeckClear_Func [\s\S]*?\r?\n}/;
const body = script.match(callback)?.[0];
assert(body);
const test = 'gf_At(PointFromId(6150), 4.0)';
assert.equal(body.split(test).length, 2);
await writeFile(scriptFile, script.replace(body, body.replace(test, 'gf_At(PointFromId(6150), 4.5)')));

const archive = path.join(directory, 'Nightfall-Bridge-Revision.SC2Map');
const packed = await packArchive(components, archive);
const a = extracted.verification.contentSha256, b = packed.verification.contentSha256;
const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(file => a[file] !== b[file]).sort();
assert.deepEqual(changed, ['MapScript.galaxy', 'Triggers']);
assert.equal(digest(await readFile(source)), sourceSha256);
const proof = {
  archive, sourceSha256, candidateSha256: digest(await readFile(archive)), changed,
  edit: { trigger: 'DeckClear', triggerId: 'A00000EA', parameterId: 'A000105B', previous: 4, current: 4.5 },
  referencesFound: references.total, elapsedSeconds: Math.round(performance.now()-start)/1000,
  scope: 'Static proof of the normal edit API, unaffected archive components and authored Galaxy parity.',
};
await writeFile(path.join(directory, 'ExistingEdit.json'), JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify(proof));
