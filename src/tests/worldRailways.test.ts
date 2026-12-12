import { strict as assert } from "node:assert";
import test from "node:test";
import { createHash } from "node:crypto";
import { createFlatTerrain } from "../modules/document/codecs/flatTerrainFactory.js";
import { parseState } from "../modules/terrain/operations.js";
import { readHardTile } from "../modules/terrain/surface/format/formats/hard-tile.js";
import { campaignPoolShape, poolWaterAreas } from "../modules/world/campaignPools.js";
import { fitTarsonisCanal } from "../modules/world/tarsonisCanals.js";
import { railTravelPoints } from "../modules/world/railTraffic.js";
import { compileRailways, planRailways } from "../modules/world/railways.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";
import { compileWorldSurface } from "../modules/world/surface.js";

const point = (x: number, y: number) => ({ x, y });
const inputs = [
  { id: "Freight", points: [point(3, 10), point(25, 16), point(61, 11)] },
  { id: "Branch", points: [point(3, 38), point(42, 32), point(61, 48)] },
];

test("railway curves serialize as independent native TarsonisRail groups", () => {
  const routes = planRailways(inputs, 64, 64);
  const surface = parseState(createFlatTerrain(64, 64, {
    id: "Tarsonis", cliffs: ["TarsonisCliff0"], textures: ["TarsonisDirt"], sourcePaths: [],
  }, "TarsonisDirt", 4));
  const binary = compileRailways(surface, routes);
  assert.deepEqual(compileRailways(surface, routes), binary);
  const decoded = readHardTile(binary, { stringEncoding: "nul" });
  assert.equal(decoded.parsedEnd, binary.length);
  assert.equal(decoded.blocks.length, inputs.length);
  assert.equal(new Set(decoded.blocks.map(block => block.modelIndex)).size, inputs.length);
  for (const [i, block] of decoded.blocks.entries()) {
    assert.equal(block.name, "TarsonisRail");
    assert.equal(block.subs.length, routes[i].knots.length);
    assert.deepEqual(block.subs[0].flags, [1, 0]);
    assert.deepEqual(block.subs.at(-1)?.flags, [0, 1]);
    assert.deepEqual(block.subs[0].float32View.slice(0, 2), [inputs[i].points[0].x, inputs[i].points[0].y]);
    assert.ok(block.subs.every(sub => Math.abs(sub.float32View[2] - 4.025) < .001));
  }
  assert.throws(() => planRailways([inputs[0], inputs[0]], 64, 64), /DUPLICATE_RAILWAY/);
  assert.throws(() => planRailways([{ id: "Invalid", points: [point(1, 3), point(50, 20)] }], 64, 64),
    /WAYPOINT_CLEARANCE/);
});

function railSurface(seed: number, biome: "natural" | "engineered") {
  const materials = { ground: "TarsonisDirt", road: "TarsonisDirt", scatter: ["TarsonisDirt"] };
  const spec = resolveWorldSpec({
    version: 1, name: "Rail bed", seed, mode: "mission", landscape: "custom",
    width: 64, height: 64, starts: ["Home"], objective: "Depot",
    zones: [
      { id: "Home", biome: biome, tileSet: "Tarsonis", anchor: point(.23, .72), materials },
      { id: "Depot", biome: biome, tileSet: "Tarsonis", anchor: point(.79, .72), materials },
    ],
    connections: [{ from: "Home", to: "Depot", kind: "road" }],
    railways: [{ id: "Track", points: [point(3, 12), point(61, 12)] }],
  });
  return compileWorldSurface(spec, planWorld(spec), [{
    id: "Tarsonis", cliffs: ["TarsonisCliff0"],
    textures: ["TarsonisDirt", "TarsonisRubble", "TarsonisDetail"], sourcePaths: [],
  }]);
}

// Captured from 2892377a. Order and filenames are part of the output contract.
for (const [seed, biome, digest] of [
  [17, "natural", "407a8bae9926821aa4c59eb9435a6a1a429fbc2e52d51e200ec3c889a03d77de"],
  [71, "natural", "526eebbfce95df3910be398dffc8f6b639dd85727d2d5bc33d08545f1a365474"],
  [122, "natural", "9798b621c016724827b85f32b653ce878ea9c7038e4ce52862da1469157620a6"],
  [0, "natural", "c16fdd62d0c8c7abc50b9fa171dd8f8771ac819669d7d615e8d8864b4fa9421e"],
  [1, "natural", "17d3a71d25cdb2cbd54a100a7c66b6370bf70ad1a5ea42e04da4f3b346ee1c43"],
  [42, "natural", "79c269f715d9557c9f4f25de87ed2d8bf53b564f86023b26aee7cad4eb672f79"],
  [99, "engineered", "2ee36f771ae7996642b3a9d01b91b8d3d4e1216d46bc178c2d5700e5217be5ff"],
  [500, "engineered", "38d27b92347ccd55994a7ac8fa7ce2b4b8c821fe3208eb79fb883d0fa7faa8cd"],
  [700, "engineered", "efb8348b89a543ff4395f50c38e306b81cc5f529aab013d014c5e0fb3edb9ef5"],
  [888, "engineered", "77817dbd4637a48ab06422f8497c65d920b2fba70ac05192eba065329146af32"],
] as const) {
  test('rail surface components for ' + biome + ' seed ' + seed, () => {
    const { files } = railSurface(seed, biome);
    assert.equal(files.size, 11);
    const hash = createHash("sha256");
    for (const [name, bytes] of files) hash.update(name).update(bytes);
    assert.equal(hash.digest("hex"), digest);
  });
}

test("world surface grades the track and paints ballast without a campaign palette", () => {
  const result = railSurface(17, "natural");
  const { heights, masks } = parseState(result.files);
  assert.ok(Math.abs(heights.sample(point(32, 12)).height - 4) < .001);
  assert.ok(masks!.get(32 * 8, 12 * 8, 1) + masks!.get(32 * 8, 12 * 8, 2) >= 10);
  assert.equal(masks!.get(32 * 8, 21 * 8, 0), 15);
  assert.deepEqual(result.paintedTextures, ["TarsonisDetail", "TarsonisDirt", "TarsonisRubble"]);
});

test("travel samples retain both route endpoints and the native rail centerline", () => {
  for (const route of planRailways(inputs, 64, 64)) {
    const points = railTravelPoints(route);
    const start = route.knots[0], end = route.knots.at(-1)!;
    assert.deepEqual(points[0], { x: start.x, y: start.y });
    assert.ok(Math.hypot(points.at(-1)!.x - end.x, points.at(-1)!.y - end.y) < .000001);
    for (let i = 1; i < points.length; i++)
      assert.ok(Math.hypot(points[i].x - points[i-1].x, points[i].y - points[i-1].y) <= 1.800001);
  }
});


test("a fitted canal joins a basin without assigning the same native water cell twice", () => {
  const basin = campaignPoolShape({ outline: [point(8, 8), point(21, 8), point(21, 20), point(8, 20)],
    bankWidth: 2 }, 71);
  const free = ({x, y}: ReturnType<typeof point>) =>
    x >= 5 && x <= 57 && y >= 7 && y <= 24 && !(x >= 33 && x <= 40 && y < 14);
  const limit = { minX: 6, maxX: 56, maxY: 23 };
  const canal = fitTarsonisCanal(basin, limit, free, 72);
  assert.ok(canal?.outline && canal.channelPoints && canal.channelPoints.length > 2);
  assert.ok(canal.outline.points.every(free));
  assert.deepEqual(fitTarsonisCanal(basin, limit, free, 72), canal);

  const tiles = (pools: Parameters<typeof poolWaterAreas>[0]) => poolWaterAreas(pools, 64, 64).flatMap(area => {
    const keys = [];
    for (let y = area.minY; y < area.maxY; y += 8)
      for (let x = area.minX; x < area.maxX; x += 8) keys.push(x + "/" + y);
    return keys;
  });
  const individual = [...tiles([basin]), ...tiles([canal])];
  assert.ok(new Set(individual).size < individual.length);
  const combined = tiles([basin, canal]);
  assert.equal(new Set(combined).size, combined.length);
  assert.deepEqual(new Set(combined), new Set(individual));
});
