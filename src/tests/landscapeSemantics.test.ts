import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { assessLandscapeComposition } from "../integrations/native/landscapeAssessment.js";
import { resolveWorldSpec } from "../modules/world/plan.js";
import { landscapeBrief, resolveLandscapeZones } from "../modules/world/landscapeSemantics.js";

const apron = {
  purpose: "Loading apron",
  trace: "Supplies waiting for collection",
  surfaces: { ground: "floor" },
};
const palette = [{ id: "PortZion", textures: ["PortZionTiles"], cliffs: [], sourcePaths: [] }];
const plan = () =>
  resolveWorldSpec({
    version: 1,
    mode: "arcade",
    name: "Quay",
    width: 64,
    height: 64,
    seed: 24,
    starts: ["West", "East"],
    zones: ["West", "East"].map((id, i) => ({
      id,
      biome: "engineered",
      tileSet: "PortZion",
      anchor: { x: 0.25 + i * 0.5, y: 0.5 },
      landscapeScene: apron,
    })),
    connections: [{ from: "West", to: "East", kind: "road" }],
  });

test("landscape materials respect the actual palette, explicit IDs and zone-local story clues", async () => {
  const spec = plan();
  assert.equal(
    (await resolveLandscapeZones(spec.zones, palette))[0].materials?.ground,
    "PortZionTiles",
  );
  assert.match(landscapeBrief(spec)!.zones.West, /Supplies/);
  assert.equal(landscapeBrief(spec)!.goal, apron.purpose);
  await assert.rejects(
    resolveLandscapeZones(spec.zones, [{ ...palette[0], textures: [] }]),
    /ROLE_UNAVAILABLE/,
  );
  spec.zones[0].materials = { ground: "ExplicitTexture" };
  assert.equal(
    (await resolveLandscapeZones(spec.zones, palette))[0].materials?.ground,
    "ExplicitTexture",
  );
  spec.zones[0].landscapeScene!.clueGroups = ["Missing"];
  await assert.rejects(
    resolveLandscapeZones(spec.zones, palette),
    /UNKNOWN_SCENE_GROUP: West\/Missing/,
  );
});

test("native image review locates a straight transition and preserves its frame coordinates", async () => {
  const raw = Buffer.alloc(64 * 64 * 3);
  for (let y = 0; y < 64; y++) raw.fill(190, (64 * y + 32) * 3, (64 * y + 64) * 3);
  const png = await sharp(raw, { raw: { width: 64, height: 64, channels: 3 } })
    .png()
    .toBuffer();
  const review = await assessLandscapeComposition(png);
  assert.deepEqual(review.alignedEdges, [{ axis: "x", positionFraction: 0.5, meanJump: 190 }]);
});
