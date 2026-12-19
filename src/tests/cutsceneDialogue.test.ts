import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { stage, search, plan, bind } from "../app/dialogue.js";
import { DialogueIndex } from "../app/dialogueCatalog.js";
import { CutsceneSchemaRegistry } from "../modules/cutscene/schemaRegistry.js";
import { CutsceneWorkspace } from "../modules/cutscene/workspace.js";
import { parsePreviewScene } from "../modules/cutscenePreview/scene.js";
import { Workspace } from "../core/workspace.js";
import type { Project } from "../app/project.js";
import { upsertCustomScripts, type CustomScriptsArgs } from "../modules/trigger/customScripts.js";

const xml =
  '<Catalog><CCharacter id="Lead"><Actor value="A"/></CCharacter><CActorUnit id="A"><Portrait value="Face"/></CActorUnit>' +
  '<CModel id="Face"><Model value="face.m3"/><FacialController value="face.fxa"/></CModel>' +
  '<CConversation id="D"><Lines><Id value="One"/><SpeakerCharacter value="Lead"/><Sound value="Speech"/><Text value="Lines/One"/></Lines></CConversation>' +
  '<CSound id="Speech"><AssetArray index="0" File="voice.wav" FacialAnim="Reply" FacialFile="voice.fxe"/></CSound></Catalog>';
const file = "Base.SC2Data/Cutscenes/Intermission.SC2Cutscene";
test("catalog follows character, actor, model and localized conversation sound", () => {
  const index = new DialogueIndex();
  index.add(xml);
  index.localize("Lines/One=Checking the relay.");
  assert.equal(index.character("Lead").portrait, "Face");
  assert.equal(index.character("Lead").model, "face.m3");
  index.add(
    '<Catalog><CCharacter id="Guest"><Variations Model="Face"><DefaultCategories value="Default"/></Variations></CCharacter></Catalog>',
  );
  assert.equal(index.character("Guest").portrait, "Face");
  const l = index.line("D", "One");
  assert.equal(l.subtitle, "Checking the relay.");
  assert.equal(l.clip, "Reply");
  assert.equal(l.fxe, "voice.fxe");
  index.add('<Catalog><CCharacter id="A" parent="B"/><CCharacter id="B" parent="A"/></Catalog>');
  assert.throws(() => index.character("A"), /PARENT_CYCLE/);
});
test("local catalog cache distinguishes locale and file changes and blocks missing media", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dialogue-index-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = { workspace: new Workspace(root) } as Project;
  const data = path.join(root, "Base.SC2Data/GameData");
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(path.join(data, "Dialogue.xml"), xml);
  const a = { locale: "enUS" as const, packages: [], limit: 10, offset: 0, search: "" };
  const localize = async (locale: string, text: string) => {
    const folder = path.join(root, locale + ".SC2Data/LocalizedData");
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, "ConversationStrings.txt"), "Lines/One=" + text);
  };
  await localize("enUS", "Signal ready.");
  await localize("ruRU", "Сигнал готов.");
  const first = await search(project, a, true);
  assert.match(JSON.stringify(first.items), /Signal ready/);
  assert.equal((await search(project, a, true)).cacheHit, true);
  await localize("enUS", "Signal lost.");
  assert.notEqual((await search(project, a, true)).revision, first.revision);
  const other = await search(project, { ...a, locale: "ruRU" }, true);
  assert.match(JSON.stringify(other.items), /Сигнал готов/);
  const report = await plan(project, {
    ...a,
    allowSilentFace: true,
    gapMs: 200,
    lines: [{ conversation: "D", line: "One" }],
  });
  assert.equal(report.passed, false);
  assert.match(report.errors[0].reason, /MEDIA_MISSING/);
});
test("native eight-line shot assembly, staged readback and guarded GUI playback bindings", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dialogue-stage-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const schema = await CutsceneSchemaRegistry.load(),
    workspace = new Workspace(root),
    cutscene = new CutsceneWorkspace(workspace, schema);
  const shots = Array.from({ length: 8 }, (_, i) => ({
    speaker: "Author" + (i % 2),
    portrait: "Original" + (i % 2),
    conversation: "Test",
    line: "L" + i,
    soundLink: "Sound" + i,
    face: true,
    clip: "Act",
    group: "Default",
    start: i * 6500,
    duration: 6200,
    reaction: "Stand",
  }));
  const scene = await cutscene.compose(stage(file, shots), { dryRun: false, stage: true });
  assert.equal(scene.accepted, true);
  assert.equal(scene.staged, true);
  const parsed = parsePreviewScene((await workspace.readRaw(file)).text, file);
  assert.equal(parsed.cameras.length, 2);
  assert.equal(parsed.actors.length, 2);
  const speech = parsed.speech!.sort((l, r) => l.start - r.start);
  assert.deepEqual(
    speech.map((x) => [x.conversationLine, x.start, x.end, x.facialAnim]),
    shots.map((x) => [x.line, x.start, x.start + x.duration, x.clip]),
  );
  assert.equal(speech.at(-1)?.end, 51700);
  assert.equal((scene.source.match(/<CCutsceneElementActiveCamera\b/g) ?? []).length, 8);
  await assert.rejects(fs.stat(path.join(root, file)), /ENOENT/);
  const triggerIds = ["10000001", "10000002", "10000003"];
  const source =
    "<TriggerData><Root>" +
    triggerIds.map((x) => '<Item Type="Trigger" Id="' + x + '"/>').join("") +
    "</Root>" +
    triggerIds.map((x) => '<Element Type="Trigger" Id="' + x + '"/>').join("") +
    "</TriggerData>";
  let bound = "";
  const p = {
    cutscene,
    cutsceneSchema: schema,
    trigger: {
      customScripts: async (args: CustomScriptsArgs) => {
        bound = upsertCustomScripts(source, args).xml;
      },
    },
  } as unknown as Project;
  await bind(p, {
    file,
    identifier: "Intermission",
    triggerId: triggerIds[0],
    skipTriggerId: triggerIds[1],
    finishTriggerId: triggerIds[2],
    dryRun: true,
  });
  assert.match(bound, /CutsceneCreate/);
  assert.match(bound, /CutsceneStop/);
  await assert.rejects(
    bind(p, {
      file,
      identifier: "Test",
      triggerId: triggerIds[0],
      skipTriggerId: triggerIds[0],
      dryRun: true,
    }),
    /DISTINCT_TRIGGERS/,
  );
});
