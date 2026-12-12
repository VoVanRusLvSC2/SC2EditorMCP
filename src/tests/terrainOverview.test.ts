import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { inspectTerrainExtent, compareTerrainExtent } from "../modules/world/terrainOverview.js";

test("terrain extent checks every vertex and the four photographed edges", async () => {
  const ground = { width: 33, height: 33, z: () => 0 };
  const pixels = Buffer.alloc(256 * 256);
  for (let y = 48; y < 208; y++) pixels.fill(80, y * 256 + 48, y * 256 + 208);
  const image = () =>
    sharp(pixels, { raw: { width: 256, height: 256, channels: 1 } })
      .png()
      .toBuffer();
  const camera = {
    target: { x: 16, y: 16, z: 0 },
    distance: 25.6,
    fov: 90,
    pitch: 90,
    yaw: 180,
    roll: 0,
  };
  const frame = {
    overview: false,
    camera,
    width: 256,
    height: 256,
    bytes: await image(),
  } as Parameters<typeof inspectTerrainExtent>[1];
  const ok = await inspectTerrainExtent(ground, frame);
  assert.equal(ok.vertices, 1089);
  assert.deepEqual(
    ok.sides.map((s) => s.matched),
    [31, 31, 31, 31],
  );
  await assert.rejects(
    inspectTerrainExtent({ ...ground, z: (x, y) => (x === 32 && y === 32 ? 18 : 0) }, frame),
    /CLIPPED/,
  );
  await assert.rejects(
    inspectTerrainExtent(ground, { ...frame, camera: { ...camera, pitch: 56 } }),
    /POSE/,
  );
  await assert.rejects(
    compareTerrainExtent("a", "b", frame, {
      ...frame,
      camera: { ...camera, target: { x: 17, y: 16, z: 0 } },
    }),
    /MISMATCH/,
  );
  pixels.fill(80, 0, 50 * 256);
  await assert.rejects(
    inspectTerrainExtent(ground, { ...frame, bytes: await image() }),
    /BOUNDARY/,
  );
  pixels.fill(0);
  await assert.rejects(
    inspectTerrainExtent(ground, { ...frame, bytes: await image() }),
    /BOUNDARY/,
  );
});
