import assert from "node:assert/strict";
import test from "node:test";
import { captureMissionViews, missionViewsInput } from "../modules/mission/verification.js";

test("mission views propagate renderer selection and block stale captures", async () => {
  const sha256 = "a".repeat(64);
  const args = missionViewsInput.parse({
    projectId: "view-check",
    sha256,
    ids: ["overview"],
    renderBackend: "legacy",
  });
  const calls: unknown[] = [];
  const mission = {
    resume: async () => ({
      projectId: args.projectId,
      current: { sha256, archive: "copy.SC2Map" },
      creation: {
        spec: { map: { width: 96, height: 128 } },
        views: [],
      },
    }),
  } as unknown as Parameters<typeof captureMissionViews>[0];
  const editor = {
    capture: async (request: unknown) => {
      calls.push(request);
      return { id: "capture-1" };
    },
  } as unknown as Parameters<typeof captureMissionViews>[1];
  await assert.rejects(
    captureMissionViews(mission, editor, { ...args, sha256: "b".repeat(64) }),
    /MISSION_STALE_BASE/,
  );
  assert.equal(calls.length, 0);
  const result = await captureMissionViews(mission, editor, args);
  assert.deepEqual(result.captures, [{ view: "overview", jobId: "capture-1" }]);
  assert.deepEqual(calls, [
    {
      archive: "copy.SC2Map",
      expectedSha256: sha256,
      mode: "viewport",
      renderBackend: "legacy",
      size: 1024,
      deadlineSeconds: 300,
      terrainCamera: { x: 48, y: 64, z: 8, pitch: 68, yaw: 0, roll: 0, distance: 98.56, fov: 45 },
    },
  ]);
  assert.equal(missionViewsInput.safeParse({ ...args, renderBackend: "bad" }).success, false);
});
