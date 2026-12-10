import assert from "node:assert/strict";
import { mkdtemp, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { compileAuthorScript } from "../app/authoringScript.js";
import { LiveCutscenes, cutsceneActorFlagSchema, cutsceneAddModelSchema, cutsceneAddNodeSchema, cutsceneAnimationLayerSchema, cutscenePropertyLayerSchema, cutsceneCurveOpenSchema, cutsceneCreateSchema, cutsceneExportSchema, cutscenePreviewSchema, cutsceneRenameSchema, cutsceneAddSoundSchema, cutsceneRemoveNodeSchema, cutsceneRotateNodeSchema, cutsceneMoveNodeSchema, cutsceneHeightOffsetSchema } from "../modules/editorLive/cutscenes.js";
import { NativeMemoryTimeout } from "../modules/editorLive/memoryDesktop.js";

test("cutscene inspection can plan while preview commands require stage and a current scene", () => {
  const command = "live cutscene.preview archive=Current.SC2Map windowId=42 action=";
  assert.equal(compileAuthorScript(command + "inspect", "plan")[0].tool, "live.cutscene.preview");
  assert.throws(() => compileAuthorScript(command + "open", "plan"), /LIVE_REQUIRES_STAGE/);
  const step = command + 'next_frame expectedScene="Patrol Briefing" expectedTimeMs=30';
  assert.throws(() => compileAuthorScript(step, "plan"), /LIVE_REQUIRES_STAGE/);
  const [preview] = compileAuthorScript(step, "stage");
  assert.deepEqual(cutscenePreviewSchema.parse(preview.args), {
    archive: "Current.SC2Map", windowId: "42", action: "next_frame", expectedScene: "Patrol Briefing", expectedTimeMs: 30,
  });
  assert.throws(() => cutscenePreviewSchema.parse({ ...preview.args, expectedTimeMs: undefined }));
});

test("activating an exact document scene requires stage and preserves its display name", () => {
  const command = 'live cutscene.preview archive=Current.SC2Map windowId=42 action=activate scene="001"';
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutscenePreviewSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", action: "activate", scene: "001",
  });
  assert.throws(() => cutscenePreviewSchema.parse({ ...step.args, scene: undefined }));
});

test("scene export uses the active scene as its safe native basename", () => {
  const command = 'live cutscene.export archive=Current.SC2Map windowId=42 expectedScene="Рубеж 01" ' +
    'expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  const [step] = compileAuthorScript(command, "stage");
  assert.equal(cutsceneExportSchema.parse(step.args).expectedScene, "Рубеж 01");
  for (const reserved of ["../Scene", "CONIN$", "LPT1.alternative", "Name.", "Name "])
    assert.throws(() => cutsceneExportSchema.parse({ ...step.args, expectedScene: reserved }));
});

test("direct cutscene node rename requires the read timeline and archive identity", () => {
  const command = 'live cutscene.rename archive=Current.SC2Map windowId=42 expectedScene="Patrol Briefing" ' +
    'from="Outpost Sentry" to="Forward Sentry" expectedTimelineFingerprint="18446744073709551615" expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.equal(cutsceneRenameSchema.parse(step.args).expectedTimelineFingerprint, "18446744073709551615");
  assert.throws(() => cutsceneRenameSchema.parse({ ...step.args, expectedTimelineFingerprint: undefined }));
  assert.throws(() => cutsceneRenameSchema.parse({ ...step.args, to: "first\nsecond" }));
});

test("creating a live cutscene requires stage, a fresh scene tree and a safe name", () => {
  const command = 'live cutscene.create archive=Current.SC2Map windowId=42 name="Patrol Briefing" ' +
    'expectedSceneTreeFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.equal(cutsceneCreateSchema.parse(step.args).expectedSceneTreeFingerprint, "18446744073709551615");
  assert.throws(() => cutsceneCreateSchema.parse({ ...step.args, name: "Patrol/Briefing" }));
  assert.throws(() => cutsceneCreateSchema.parse({ ...step.args, name: "NUL" }));
});


test("adding a cutscene node requires stage and preserves the exact guards", () => {
  const command = 'live cutscene.node_add archive=Current.SC2Map windowId=42 kind=game_camera ' +
    'expectedScene="001" expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneAddNodeSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", kind: "game_camera", expectedScene: "001",
    expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
  assert.throws(() => cutsceneAddNodeSchema.parse({ ...step.args, kind: "arbitrary_menu_command" }));
});


test("model insertion accepts exact palette labels and cannot run in plan mode", () => {
  const command = 'live cutscene.model_add archive=Current.SC2Map windowId=42 model=007 ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneAddModelSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", model: "007", expectedScene: "001",
    expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
  assert.throws(() => cutsceneAddModelSchema.parse({ ...step.args, model: "Marine\nCorpse" }));
});

test("sound insertion preserves an exact palette label and requires stage", () => {
  const command = 'live cutscene.sound_add archive=Current.SC2Map windowId=42 sound=007 ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneAddSoundSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", sound: "007", expectedScene: "001",
    expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
});

test("cutscene removal requires stage and preserves the exact node label", () => {
  const command = 'live cutscene.node_remove archive=Current.SC2Map windowId=42 node=007 ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneRemoveNodeSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", node: "007", expectedScene: "001",
    expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
});

test("model facing can be read in plan mode, and a turn requires stage", () => {
  const command = 'live cutscene.node_rotate archive=Current.SC2Map windowId=42 node=007 ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  const [read] = compileAuthorScript(command + ' direction=inspect', "plan");
  assert.equal(cutsceneRotateNodeSchema.parse(read.args).node, "007");
  assert.throws(() => compileAuthorScript(command + ' direction=left', "plan"), /LIVE_REQUIRES_STAGE/);
  const [turn] = compileAuthorScript(command + ' direction=left', "stage");
  assert.equal(cutsceneRotateNodeSchema.parse(turn.args).direction, "left");
});

test("live playback uses the current scene and requires stage", () => {
  const command = 'live cutscene.preview archive=Current.SC2Map windowId=42 action=play expectedScene="001"';
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutscenePreviewSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", action: "play", expectedScene: "001",
  });
});

test("preview speed edits require stage, the exact scene, archive and observed speed", () => {
  const command = 'live cutscene.preview archive=Current.SC2Map windowId=42 action=speed expectedScene=001 ' +
    'speedCommand=faster expectedSpeed=1.21 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutscenePreviewSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", action: "speed", expectedScene: "001",
    speedCommand: "faster", expectedSpeed: 1.21, expectedSha256: "a".repeat(64),
  });
  assert.throws(() => cutscenePreviewSchema.parse({ ...step.args, expectedSpeed: 1.215 }));
});
test("native animation layer creation preserves its actor and requested name", () => {
  const command = 'live cutscene.animation_layer_add archive=Current.SC2Map windowId=42 actor=007 layerName=004 ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneAnimationLayerSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", actor: "007", layerName: "004",
    expectedScene: "001", expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
});

test("actor flags can be read in plan mode, while setting false requires stage", () => {
  const command = 'live cutscene.actor_flag archive=Current.SC2Map windowId=42 node=007 flag=enabled ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  const [read] = compileAuthorScript(command, "plan");
  assert.equal(cutsceneActorFlagSchema.parse(read.args).value, undefined);
  const change = command + ' value=false';
  assert.throws(() => compileAuthorScript(change, "plan"), /LIVE_REQUIRES_STAGE/);
  const [write] = compileAuthorScript(change, "stage");
  assert.deepEqual(cutsceneActorFlagSchema.parse(write.args), {
    archive: "Current.SC2Map", windowId: "42", node: "007", flag: "enabled", value: false,
    expectedScene: "001", expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
});

test("adding a property layer preserves the stock menu label and requires stage", () => {
  const command = 'live cutscene.property_layer_add archive=Current.SC2Map windowId=42 actor=007 ' +
    'property="Object - Blend To Terrain" expectedScene=001 expectedTimelineFingerprint=18446744073709551615 ' +
    'expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutscenePropertyLayerSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", actor: "007", property: "Object - Blend To Terrain",
    expectedScene: "001", expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
  assert.throws(() => cutscenePropertyLayerSchema.parse({ ...step.args, property: "Blend To Terrain" }));
});

test("curve opening preserves actor and layer labels and requires a fresh timeline in stage mode", () => {
  const command = 'live cutscene.curve_open archive=Current.SC2Map windowId=42 actor=007 ' +
    'layer="Property - Blend To Terrain" expectedScene=001 expectedTimelineFingerprint=18446744073709551615 ' +
    'expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneCurveOpenSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", actor: "007", layer: "Property - Blend To Terrain",
    expectedScene: "001", expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
});

test("timeline move requires stage and preserves the exact neighbor label", () => {
  const command = 'live cutscene.node_move archive=Current.SC2Map windowId=42 node=007 ' +
    'direction=up expectedNeighbor=008 expectedScene=001 expectedTimelineFingerprint=18446744073709551615 ' +
    'expectedSha256=' + "a".repeat(64);
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutsceneMoveNodeSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", node: "007", direction: "up", expectedNeighbor: "008",
    expectedScene: "001", expectedTimelineFingerprint: "18446744073709551615", expectedSha256: "a".repeat(64),
  });
});

test("height offset can be read in plan mode, and an adjustment requires stage", () => {
  const command = 'live cutscene.node_height_offset archive=Current.SC2Map windowId=42 node=007 ' +
    'expectedScene=001 expectedTimelineFingerprint=18446744073709551615 expectedSha256=' + "a".repeat(64);
  const [read] = compileAuthorScript(command + ' direction=inspect', "plan");
  assert.equal(cutsceneHeightOffsetSchema.parse(read.args).node, "007");
  assert.throws(() => compileAuthorScript(command + ' direction=raise', "plan"), /LIVE_REQUIRES_STAGE/);
  const [write] = compileAuthorScript(command + ' direction=lower', "stage");
  assert.equal(cutsceneHeightOffsetSchema.parse(write.args).direction, "lower");
});

test("paused preview seek requires the observed clock and target time in stage mode", () => {
  const command = 'live cutscene.preview archive=Current.SC2Map windowId=42 action=seek expectedScene=001 expectedTimeMs=70 targetTimeMs=400';
  assert.throws(() => compileAuthorScript(command, "plan"), /LIVE_REQUIRES_STAGE/);
  const [step] = compileAuthorScript(command, "stage");
  assert.deepEqual(cutscenePreviewSchema.parse(step.args), {
    archive: "Current.SC2Map", windowId: "42", action: "seek", expectedScene: "001", expectedTimeMs: 70, targetTimeMs: 400,
  });
});

test("seek continues to read the same native task after a lost start response", async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "live-cutscene-seek-")));
  const archive = path.join(root, "Preview.SC2Map");
  await writeFile(archive, "archive identity fixture");
  t.after(async () => { await unlink(archive); await rmdir(root); });
  const scene = "Preview Scene";
  const window = { enabled: true, acceptsFiles: true, processId: 55, processStart: "123" };
  const terrain = { ...window, windowId: "42", title: `Terrain - [${archive}] - StarCraft II Editor` };
  const cutscenes = { ...window, windowId: "43", title: `Cutscenes - [${archive} > ${scene}] - StarCraft II Editor` };
  const calls: string[] = [];
  let token: string | undefined;
  let timeMs = 0;
  let reads = 0;
  const live = new LiveCutscenes(root, {
    windows: async () => [terrain, cutscenes],
    async command(target, operation, args) {
      assert.equal(target.windowId, cutscenes.windowId);
      assert.equal(operation, 50);
      if (args?.field === "cutscene_preview_read") {
        calls.push("read");
        return { scene, camera: "Game View", playing: false, timeMs, sceneTree: null, timeline: null };
      }
      assert.equal(args?.field, "cutscene_preview_command");
      if (args?.value === "seek:3751") {
        calls.push("start");
        assert.equal(args.expected, "0");
        assert.ok(args.token);
        token = args.token;
        throw new NativeMemoryTimeout(50, args.field, 1);
      }
      assert.equal(args?.value, "seek_status");
      assert.equal(args.token, token);
      calls.push("status");
      if (++reads === 1) return { status: "seeking", targetTimeMs: 3751, timeMs: 30, framesMoved: 1, toleranceMs: 20 };
      timeMs = 3740;
      return { status: "applied", targetTimeMs: 3751, timeMs, framesMoved: 113, toleranceMs: 20 };
    },
  }, undefined, async () => {});
  const result = await live.preview({ archive, windowId: "42", action: "seek",
    expectedScene: scene, expectedTimeMs: 0, targetTimeMs: 3751 });
  assert.equal(result.status, "applied");
  assert.deepEqual(calls, ["read", "start", "status", "status", "read"]);
});
