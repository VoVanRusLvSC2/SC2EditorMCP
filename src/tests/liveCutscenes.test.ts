import assert from "node:assert/strict";
import test from "node:test";
import { compileAuthorScript } from "../app/authoringScript.js";
import { cutscenePreviewSchema } from "../modules/editorLive/cutscenes.js";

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
