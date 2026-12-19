import test from "node:test";
import { inspectFx } from "../modules/cutscene/effectInspection.js";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import type { CutsceneOperation } from "../modules/cutscene/types.js";
import { CutsceneDocument } from "../modules/cutscene/document.js";

const file = "Base.SC2Data/Cutscenes/Audio.SC2Cutscene";
const asset = "Base.SC2Assets/Assets/Signal.wav";
const add = {
  op: "sound.add",
  name: "Chime",
  soundLink: "Tone",
  start: 200,
  duration: 480,
  offset: 75,
} as const;

function pcm(ms: number) {
  const size = ms * 16;
  const bytes = Buffer.alloc(44 + size);
  bytes.write("RIFF");
  bytes.writeUInt32LE(size + 36, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(size, 40);
  return bytes;
}
async function create(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cutscene-audio-length-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sound = path.join(root, "Base.SC2Data/GameData/SoundData.xml");
  await fs.mkdir(path.dirname(sound), { recursive: true });
  await fs.mkdir(path.dirname(path.join(root, asset)), { recursive: true });
  await fs.writeFile(path.join(root, asset), pcm(1250));
  await fs.writeFile(
    sound,
    '<Catalog><CSound id="Base"><AssetArray index="0" File="Assets\\Signal.wav"/></CSound>' +
      '<CSound id="Tone" parent="Base"><AssetArray index="1"><File value="Assets/Other.wav"/></AssetArray></CSound>' +
      '<CSound id="Single"><AssetArray index="0" File="Assets/Signal.wav"/></CSound>' +
      '<CSound id="Invalid"><AssetArray index="0" File="Assets/../Bad.wav"/></CSound></Catalog>',
  );
  return new CutsceneWorkspace(root, await CutsceneSchemaRegistry.load());
}

test("sound.add uses full source length independently of trim, offset, pitch and source object", async (t) => {
  const w = await create(t);
  const a = Object.freeze({ ...add, pitch: 1.5 });
  const result = await w.compose({ file, operations: [a] }, { dryRun: false, stage: true });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.soundDurations, [
    { index: 0, soundLink: "Tone", ticks: 1250, source: "local" },
  ]);
  const doc = new CutsceneDocument((await w.open(file)).source);
  const n = doc.resolve("name:Chime");
  assert.equal(n.attrs.assetDuration, "1250");
  assert.equal(n.attrs.startOffset, "75");
  const clip = doc.nodes[n.childIds[0]];
  assert.equal(clip.attrs.start, "200");
  assert.equal(clip.attrs.duration, "480");
  assert.equal(Object.hasOwn(a, "assetDuration"), false);
});

test("sound.update resolves changed variations against staged audio and keeps unrelated attributes", async (t) => {
  const w = await create(t);
  await fs.writeFile(path.join(w.root, "Base.SC2Assets/Assets/Other.wav"), pcm(1360));
  await w.compose({ file, operations: [add] }, { dryRun: false, stage: true });
  const name = "Base.SC2Assets/Assets/Other.wav";
  await w.workspace.binary.apply([name], () => new Map([[name, pcm(2210)]]), {
    dryRun: false,
    stage: true,
  });
  const apply = (op: CutsceneOperation) => w.apply(file, [op], { dryRun: false, stage: true });
  const update = { op: "sound.update", sound: "name:Chime" } as const;
  const edited = await apply({ ...update, soundLink: "Tone", variation: 1 });
  assert.equal(edited.accepted, true);
  assert.deepEqual(edited.soundDurations, [
    { index: 0, soundLink: "Tone", ticks: 2210, source: "local" },
  ]);
  await apply({ ...update, volume: 0.73 });
  const content = (await w.open(file)).source;
  assert.match(content, /assetDuration="2210"/);
  assert.match(content, /duration="480"/);
  await apply({ ...update, assetDuration: 1984 });
  assert.match((await w.open(file)).source, /assetDuration="1984"/);
  await assert.rejects(apply({ ...update, assetDuration: -2 }), /CUTSCENE_SOUND_ASSET_DURATION/);
});

test("external sounds, missing or ambiguous variations and corrupt headers never inherit the clip length", async (t) => {
  const w = await create(t);
  await fs.writeFile(path.join(w.root, asset), Buffer.from("broken"));
  const operations: CutsceneOperation[] = [
    add,
    { ...add, name: "Offsite", soundLink: "External" },
    { ...add, name: "Unknown", soundLink: "Single", variation: 4 },
    { ...add, name: "Missing", variation: 1 },
    { ...add, name: "Unsafe", soundLink: "Invalid" },
    { ...add, name: "Known", soundLink: "External", assetDuration: 3300 },
  ];
  const result = await w.compose({ file, operations }, { dryRun: true });
  assert.equal(result.accepted, true);
  assert.deepEqual(
    result.soundDurations?.map((x) => x.source),
    [...Array(5).fill("unresolved"), "provided"],
  );
  assert.equal(result.source.match(/assetDuration=/g)?.length, 1);
  assert.match(result.source, /assetDuration="3300"/);
});

test("effects.inspect flags the observed sound rewrite without trimming old or looping blocks", () => {
  function check(attrs: string, duration: number, extra = "") {
    const src =
      '<CutsceneState><CCutsceneNodeSound guid="1" ' +
      attrs +
      '><CCutsceneElementObject guid="2" ' +
      extra +
      ' duration="' +
      duration +
      '"/></CCutsceneNodeSound></CutsceneState>';
    const doc = new CutsceneDocument(src);
    const item = inspectFx(doc, "effects", 0).items[0];
    assert.equal(doc.source, src);
    return item.issues;
  }
  assert.deepEqual(check("", 34000), ["SOUND_ASSET_DURATION_UNSET_98745"]);
  const linked = 'assetDuration="34000"';
  assert.deepEqual(check(linked, 68000), ["SOUND_BLOCK_DOUBLE_ASSET_98745"]);
  assert.deepEqual(check(linked, 34000), []);
  assert.deepEqual(check(linked, 68000, 'lockedToEnd="1"'), []);
  assert.deepEqual(check(linked + ' pitch="0.5"', 68000), []);
});
