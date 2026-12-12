import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  compareSpill,
  reviewSpill,
  spillRepair,
  spillWindow,
} from "../modules/world/sceneSpill.js";
import type { WorldSpec } from "../modules/world/plan.js";
test("a spare spotlight requires two matched camera positions including the interaction", async () => {
  const lights = [
    { site: "Gate", x: 10, y: 15, z: 4, rotation: 0 },
    { site: "Gate", x: 140, y: 151, z: 4, rotation: 0 },
  ];
  const views = ["interaction", "entrance"].map((purpose, i) => ({
    site: "Gate",
    id: "View" + (i + 1),
    phase: "initial",
    purpose,
    camera: { x: 10 + i, y: 12, z: 4, roll: 0, yaw: 180, pitch: 56, distance: 47, fov: 33 },
  }));
  const frames = (await Promise.all(
    views.map(async (v) => {
      const camera = { ...v.camera, target: v.camera };
      const window = spillWindow(lights[0], camera, 320, 192)!;
      const bytes = await sharp({
        create: { width: 320, height: 192, channels: 3, background: "#343434" },
      })
        .composite([
          {
            input: {
              create: {
                width: window.width,
                height: window.height,
                channels: 3,
                background: "#eeeeee",
              },
            },
            left: window.left,
            top: window.top,
          },
        ])
        .png()
        .toBuffer();
      return {
        id: v.id,
        frame: { overview: false, camera, width: 320, height: 192, bytes, sha256: "a".repeat(64) },
      };
    }),
  )) as unknown as Parameters<typeof reviewSpill>[2];
  const verified = new Set(views.map((v) => v.id));
  assert.deepEqual(await reviewSpill(lights, views, frames, new Set(["View1"])), []);
  assert.deepEqual(await reviewSpill(lights.slice(0, 1), views, frames, verified), []);
  assert.deepEqual(
    await reviewSpill(
      lights,
      views.map((v) => ({ ...v, purpose: "arrival" })),
      frames,
      verified,
    ),
    [],
  );
  const snow = await sharp({
    create: { width: 320, height: 192, channels: 3, background: "#ffffff" },
  })
    .png()
    .toBuffer();
  const flat = frames.map((v) => ({ ...v, frame: { ...v.frame, bytes: snow } }));
  assert.deepEqual(await reviewSpill(lights, views, flat, verified), []);
  const both = await reviewSpill(lights, views, frames, verified);
  assert.equal(both.length, 1);
  assert.equal(both[0].light, lights[0]);
  const spec = {
    architecture: { sites: { Gate: { composition: { landmarkFrame: "east28" } } } },
  } as unknown as WorldSpec;
  const trial = spillRepair(spec, both);
  assert.equal(spec.architecture!.sites.Gate.composition!.omitSpareLight, undefined);
  assert.equal(trial.candidate.architecture!.sites.Gate.composition!.omitSpareLight?.x, 10);
  assert.throws(() => spillRepair(trial.candidate, both), /NO_NEW_CHANGE/);
  frames[1].frame.camera = frames[0].frame.camera;
  assert.deepEqual(await reviewSpill(lights, views, frames, verified), []);
});

test("recheck the same screen patch, refusing global dimming and resized evidence", async () => {
  const hit = {
    window: { left: 32, top: 32, width: 32, height: 32 },
    size: [96, 96] as [number, number],
    view: "V",
    sha256: "f".repeat(64),
    interaction: true,
    brightFraction: 0.22,
    upper: 161,
    surround: 82,
  };
  const png = (background: string, width = 96) =>
    sharp({ create: { width, height: 96, channels: 3, background } })
      .png()
      .toBuffer();
  assert.equal((await compareSpill(hit, await png("#525252"))).improved, true);
  assert.equal((await compareSpill(hit, await png("#111111"))).improved, false);
  assert.equal((await compareSpill(hit, await png("#bbbbbb"))).improved, false);
  await assert.rejects(compareSpill(hit, await png("#525252", 97)), /SIZE_CHANGED/);
});
