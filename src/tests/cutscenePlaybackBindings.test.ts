import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Workspace } from "../core/workspace.js";
import { inspectCutscenePlayback } from "../modules/cutscene/playbackBindings.js";

test("cutscene playback inspection qualifies registration and distinguishes literal, dynamic and commented calls", async t=>{
  const root=await mkdtemp(path.join(tmpdir(),"sc2-cutscene-binding-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const scene="Base.SC2Data/Cutscenes/Intro.SC2Cutscene";
  await mkdir(path.join(root,"Base.SC2Data/Cutscenes"),{recursive:true});
  await writeFile(path.join(root,scene),"<CutsceneState/>");
  await writeFile(path.join(root,"ComponentList.SC2Components"),'<Components><DataComponent Type="cuts">Cutscenes/Index</DataComponent></Components>');
  const version=Buffer.from("cdesstuc\x02\x00\x00\x00","binary");
  await writeFile(path.join(root,"Base.SC2Data/Cutscenes/Index.version"),version);
  await writeFile(path.join(root,"MapScript.galaxy"),[
    'void InitMap () {',
    '  // CutsceneCreate("Cutscenes/Intro.SC2Cutscene", p, group, true);',
    '  CutsceneCreate("Cutscenes/Intro.SC2Cutscene", PointFromId(55), PlayerGroupSingle(1), true);',
    '  CutsceneCreate("Base.SC2Data/Cutscenes/Intro.SC2Cutscene", p, group, false);',
    '  CutsceneCreate(scenePath, p, group, true);',
    '}',
  ].join("\n"));
  const report=await inspectCutscenePlayback(new Workspace(root),scene);
  assert.equal(report.sceneExists,true);
  assert.equal(report.registered,true);
  assert.equal(report.dynamicPaths,1);
  assert.deepEqual(report.calls.map(call=>call.autoplay),["yes","no"]);
});
