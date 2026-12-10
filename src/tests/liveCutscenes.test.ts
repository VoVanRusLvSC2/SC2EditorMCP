import assert from "node:assert/strict";
import test from "node:test";
import { compileAuthorScript } from "../app/authoringScript.js";
import { cutsceneAddModelSchema, cutsceneAddNodeSchema, cutsceneCreateSchema, cutscenePreviewSchema, cutsceneRenameSchema, cutsceneAddSoundSchema, cutsceneRemoveNodeSchema, cutsceneRotateNodeSchema, cutsceneMoveNodeSchema, cutsceneHeightOffsetSchema } from "../modules/editorLive/cutscenes.js";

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
