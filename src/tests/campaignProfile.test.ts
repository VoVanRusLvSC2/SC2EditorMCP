import test from "node:test";
import assert from "node:assert/strict";
import { campaignProfile, studyCampaign } from "../modules/world/campaignProfile.js";
import type { Survey } from "../modules/world/tacticalScheme.js";
import { surveyMapInfoBounds, MapInfoDocument } from "../modules/map/mapInfo.js";

test("archive surveys read variable-length v31 and v38 rectangles without enabling legacy writes", () => {
  const u32 = (...values: number[]) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => bytes.writeUInt32LE(v, i * 4));
    return bytes;
  };
  for (const version of [31, 38]) {
    const bytes = Buffer.concat([
      u32(0x4d617049, version, 0, 0, 152, 160, 2),
      Buffer.from("enUS\0"),
      u32(2),
      Buffer.from("Preview.tga\0Minimap.tga\0"),
      ...(version === 38 ? [Buffer.from("Hover.tga\0")] : []),
      u32(1, 1),
      Buffer.from("Black\0Valhalla\0"),
      u32(10, 8, 142, 140),
    ]);
    assert.deepEqual(surveyMapInfoBounds(bytes), { left: 10, bottom: 8, right: 142, top: 140 });
    assert.equal(surveyMapInfoBounds(bytes.subarray(0, bytes.length - 2)), undefined);
    assert.throws(() => new MapInfoDocument(bytes), /UNSUPPORTED_MAPINFO_VERSION/);
    bytes.writeUInt32LE(153, bytes.length - 8);
    assert.equal(surveyMapInfoBounds(bytes), undefined);
  }
});

function fixture(): Survey {
  const size = 10;
  return {
    version: 1,
    name: "Survey",
    source: { gridOrigin: "southwest", sha256: "a".repeat(64), evidence: { objects: "archive" } },
    width: size,
    height: size,
    heightRows: Array.from({ length: 11 }, () => Array(11).fill(0)),
    cliffLevels: Array.from({ length: 11 }, (_, y) =>
      Array.from({ length: 11 }, (_, x) => (x === 10 || y === 10 ? 9 : x < 6 ? 1 : 2)),
    ),
    cliffMeshCells: Array.from({ length: size }, () => Array(size).fill(false)),
    features: [],
    roads: {},
    playable: { left: 1, bottom: 1, right: 9, top: 9 },
    ramps: [],
    firstLook: {
      routes: [
        {
          kind: "advance",
          points: [
            [1, 1],
            [7, 1],
            [7, 9],
          ],
        },
      ],
      stops: [
        { at: [1, 1], kind: "base", title: "Home" },
        { at: [7, 9], kind: "assault", title: "Target" },
      ],
    },
    textureBlocks: Array.from({ length: 4 }, () => ({
      paintedTexels: 1600,
      mixedTexels: 800,
      weights: { Paving: 1000, Earth: 500, Metal: 500 },
    })),
    placements: [
      { kind: "Doodad", id: "Lamp", x: 1, y: 1 },
      { kind: "Doodad", id: "Wall", x: 1, y: 2 },
      { kind: "Unit", id: "Depot", x: 8, y: 4 },
      { kind: "TerrainObject", id: "Grate", x: 3, y: 7 },
    ],
  };
}
test("campaign profile measures masks and playable cells without counting the extra vertex row", () => {
  const original = fixture(),
    profile = campaignProfile(original);
  assert.deepEqual(profile.tierShare, { "1": 60, "2": 40 });
  assert.equal(profile.metrics.occupied?.value, 25);
  assert.equal(profile.metrics.materialPair?.value, 75);
  assert.equal(profile.metrics.mixed?.value, 50);
  assert.equal(profile.metrics.playable?.value, 64);
  assert.equal(profile.metrics.advance?.value, 14 / Math.hypot(10, 10));
  const other = fixture();
  other.placements = other.placements.map((p) => ({ ...p, x: 9 - p.x, y: 9 - p.y }));
  assert.equal(studyCampaign(original, other).summary?.matchedPctOfAll, 100);
  assert.equal(studyCampaign(original).summary, undefined);
});
test("missing decor and an approximate march retain their place in the denominator", () => {
  const original = fixture(),
    preview = fixture();
  preview.source = { gridOrigin: "southwest", planId: "b".repeat(64) };
  preview.firstLook!.routes[0].uncertain = true;
  const report = studyCampaign(original, preview);
  assert.equal(report.rows.find((r) => r.id === "advance")?.state, "estimate");
  for (const id of ["occupied", "scenery", "surfaceObjects"])
    assert.equal(report.rows.find((r) => r.id === id)?.state, "unknown");
  assert.equal(report.summary?.matchedPctOfComparable, 100);
  assert.equal(report.summary?.meets90PctOfAll, false);
  const empty = fixture();
  empty.placements = [];
  assert.equal(campaignProfile(empty).metrics.scenery?.value, 0);
  empty.source.evidence = { objects: "missing", cliffs: "missing" };
  assert.equal(campaignProfile(empty).metrics.scenery, null);
  assert.equal(campaignProfile(empty).tierShare, null);
});

test("layout budget preserves total terrain area and scales partially filled five-cell sectors", () => {
  const ref = fixture();
  const budget = studyCampaign(ref, undefined, [64, 72]).layoutBudget;
  assert.deepEqual(budget.tierCells, { 1: 2765, 2: 1843 });
  assert.equal(budget.occupiedDecorSectors5x5, 49);
  assert.equal(budget.doodads, 92);
  ref.source.evidence = { objects: "missing", cliffs: "missing" };
  const missing = studyCampaign(ref).layoutBudget;
  assert.equal(missing.tierCells, null);
  assert.equal(missing.doodads, null);
});

test("tier adjustments compare the playable interior and scenic border at their own capacities", () => {
  const original = fixture(), other = fixture();
  other.playable = {left: 0, bottom: 0, right: 4, top: 4};
  const result = studyCampaign(original, other);
  assert.deepEqual(result.reference.tierRegions?.playable, {1: 40, 2: 24});
  assert.deepEqual(result.reliefAdjustments?.playable, [
    {tier: 1, current: 16, target: 10, change: -6}, {tier: 2, current: 0, target: 6, change: 6},
  ]);
  assert.equal(result.reliefAdjustments!.perimeter!.reduce((sum,r) => sum+r.change, 0), 0);
  original.source.evidence = {playable:"missing"};
  assert.equal(studyCampaign(original, other).reliefAdjustments, null);
});
