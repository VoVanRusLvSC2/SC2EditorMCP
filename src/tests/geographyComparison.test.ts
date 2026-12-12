import test from "node:test";
import assert from "node:assert/strict";
import { compareGeography } from "../modules/world/geographyComparison.js";

function flat(width = 9, height = 13) {
  const grid = <T>(w: number, h: number, value: T) =>
    Array.from({ length: h }, () => Array<T>(w).fill(value));
  return {
    width,
    height,
    heightRows: grid(width + 1, height + 1, 4),
    cliffLevels: grid(width + 1, height + 1, 1),
    cliffMeshCells: grid(width, height, false),
    waterCells: grid<0 | 1 | 2>(width, height, 0),
  };
}
test("a single common orientation detects a moved lake with unchanged area", () => {
  const a = flat();
  a.cliffMeshCells[0][1] = true;
  a.waterCells[1][1] = 1;
  const b = structuredClone(a);
  b.waterCells[1][1] = 0;
  b.waterCells[1][7] = 1;
  const r = compareGeography(a, b);
  assert.equal(r.alignments.length, 8);
  assert.equal(r.selected.features, 0.66666667);
  assert.equal(r.selected.masks.water, 1);
  assert.equal(r.selected.masks.cliff, 0);
  assert.equal(r.selected.masks.land, 0.01709402);
});
test("rotation, reflection, isotropic scaling and height bias leave equivalent grids together", () => {
  const a = flat(),
    b = flat(26, 18);
  a.waterCells[3][2] = 1;
  a.cliffMeshCells[12][8] = true;
  for (let dy = 0; dy < 2; dy++)
    for (let dx = 0; dx < 2; dx++) {
      b.waterCells[4 + dy][6 + dx] = 1;
      b.cliffMeshCells[16 + dy][24 + dx] = true;
    }
  for (const row of b.heightRows) row.fill(22);
  const r = compareGeography(a, b);
  assert.equal(r.selected.features, 0);
  assert.equal(r.selected.extentDifference, 0);
  assert.equal(r.selected.mirror, true);
  assert.deepEqual(compareGeography(b, a).selected.masks, r.selected.masks);
});
test("a single uncertain water cell prevents a conclusion about liquids", () => {
  const a = flat(256, 256),
    b = structuredClone(a);
  a.waterCells[255][255] = 2;
  b.waterCells[0][0] = 1;
  b.cliffLevels[256][256] = 3;
  b.heightRows[0][0] = 9;
  b.heightRows[256][0] = -5;
  const r = compareGeography(a, b);
  assert.equal(r.reference.unknownWater, 1);
  assert.ok(!r.liquidKnown);
  assert.deepEqual(r.selected.masks, {
    extent: 0,
    raised: 1,
    lowered: 1,
    cliff: 1,
    water: null,
    land: null,
  });
  const unknown = compareGeography({ ...a, waterCells: undefined }, a);
  assert.equal(unknown.reference.unknownWater, 65536);
  assert.equal(unknown.selected.features, null);
  assert.throws(() => compareGeography({ ...a, heightRows: [] }, b), /GRID_DIMENSIONS/);
});
test("unequal footprints retain their aspect ratio and partially intersecting cells", () => {
  const a = flat(8, 8),
    b = flat(8, 9);
  a.waterCells[0][0] = 1;
  b.waterCells[0][0] = 1;
  const r = compareGeography(a, b);
  assert.equal(r.selected.extentDifference, 0.11111111);
  // Cell intersection is 5 x 8 units at a common scale of 72.
  assert.equal(r.alignments[0].masks.water, Number((1 - 40 / (81 + 64 - 40)).toFixed(8)));
});

test("aligned panels distinguish both origins, match the selected pose and omit unknown water", async () => {
  const { geographyOverlays } = await import("../modules/world/geographyComparison.js");
  const a = flat(8, 8),
    b = flat(8, 8);
  a.waterCells[0][0] = b.waterCells[0][7] = 1;
  const pixel = (op: number, x: number) =>
    geographyOverlays(a, b, op)
      .find((p) => p.layer === "water")!
      .data.readUIntBE((511 * 512 + x) * 3, 3);
  assert.equal(pixel(0, 0), 0xffb665);
  assert.equal(pixel(0, 511), 0x52cfdb);
  assert.equal(pixel(4, 0), 0xf6f5e9);
  b.waterCells[7][7] = 2;
  assert.ok(!geographyOverlays(a, b, 0).some((p) => p.layer === "water"));
  assert.throws(() => geographyOverlays(a, b, 8), /ORIENTATION/);
});
