import assert from "node:assert/strict";
import test from "node:test";
import type { DecorModel, DecorPalette } from "../modules/placement/decorPalette.js";
import { decorFitSchema, selectDecor } from "../modules/placement/decorFit.js";
import type { TerrainWorkspace } from "../modules/terrain/workspace.js";

const surface = {
  bounds: { minX: 0, minY: 0, maxX: 24, maxY: 24 },
  sampleGround: () => ({ height: 5, slope: 0, mask: 1 }),
  waterCoverageKnown: true,
} as unknown as Awaited<ReturnType<TerrainWorkspace["surface"]>>;

const resolve: DecorPalette["resolve"] = async ({ id, variation }) => {
  if (id === "Missing") throw Error("M3_UNAVAILABLE");
  const depth = id === "LongHauler" ? 14 : 2;
  return {
    actor: { id, key: "Actor:" + id },
    measured: {
      file: id + "_0" + variation + ".m3",
      sha256: "47",
      measurement: {
        bounds: { min: [-1, -depth / 2, 0], max: [1, depth / 2, 2] },
        dimensions: { width: 2, depth, height: 2 },
      },
    },
  } as unknown as DecorModel;
};

const base = {
  area: { type: "rectangle" as const, minX: 0, minY: 0, maxX: 24, maxY: 24 },
  routes: [
    {
      points: [
        { x: 12, y: 0 },
        { x: 12, y: 24 },
      ],
      width: 2,
    },
  ],
};
const equipment = {
  role: "loading equipment",
  position: { x: 7, y: 11 },
  rotation: Math.PI / 2,
  candidates: [{ actor: "Missing" }, { actor: "LongHauler" }, { actor: "SmallCart", variation: 1 }],
};

test("decor fit skips unmeasured assets and rejects rotated mesh overhang into a lane", async () => {
  const result = await selectDecor(
    decorFitSchema.parse({ ...base, slots: [equipment] }),
    surface,
    resolve,
  );
  assert.deepEqual(
    result.rejected.map(({ actor, reason }) => [actor, reason]),
    [
      ["Missing", "M3_UNAVAILABLE"],
      ["LongHauler", "LANDSCAPE_GROUP_IN_RESERVED_ROUTE"],
    ],
  );
  assert.equal(result.selected[0].actor, "SmallCart");
  assert.equal(result.selected[0].asset, "SmallCart_01.m3");
  assert.deepEqual(result.objects?.[0].position, { x: 7, y: 11, z: 5 });
});

test("decor fit keeps a large model in a suitable orientation and returns no partial plan on overlap", async () => {
  const upright = { ...equipment, rotation: 0, candidates: [{ actor: "LongHauler" }] };
  const selected = await selectDecor(
    decorFitSchema.parse({ ...base, slots: [upright] }),
    surface,
    resolve,
  );
  assert.equal(selected.selected[0].actor, "LongHauler");
  const overlapping = {
    role: "cargo",
    position: { x: 8.3, y: 12 },
    candidates: [{ actor: "SmallCart" }],
  };
  const result = await selectDecor(
    decorFitSchema.parse({ ...base, slots: [upright, overlapping] }),
    surface,
    resolve,
  );
  assert.equal(result.failedRole, "cargo");
  assert.equal(result.objects, undefined);
  assert.equal(result.rejected.at(-1)?.reason, "DECOR_INTERSECTS_PLANNED_MEMBER");
});
