import assert from "node:assert/strict";
import test from "node:test";
import { defenseBrief, planDefenseLayout, planDefenseSkeleton, worldDefenseBrief } from "../modules/world/defenseLayout.js";
import { verifyDefenseGround } from "../modules/world/defenseCheck.js";
import {
  createFlatTerrain,
  type TerrainSet,
} from "../modules/document/codecs/flatTerrainFactory.js";
import { editNativeGeometry } from "../modules/terrain/nativeGeometry.js";
import { parseState } from "../modules/terrain/operations.js";
import { segmentDistance } from "../modules/terrain/geometry.js";

import { roundRoadTurns, selectCentralRoad, shapeCentralRoad } from "../modules/world/centralRoad.js";
import { campaignPoolShape, poolDepth, poolOverlaps } from "../modules/world/campaignPools.js";
import { routeViaCrossing, accessComposition } from "../modules/world/fortifiedAccess.js";
import { assignMinerals, campaignSiteObjective, miningInitialization } from "../modules/world/gameplay.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";

const set: TerrainSet = {
  id: "MarSara",
  cliffs: ["MarSaraCliff0", "MarSaraCliff1"],
  textures: ["MarSaraDirt"],
  sourcePaths: [],
};
const p = (x: number, y: number) => ({ x, y });

test("Central road bends between anchors while preserving the ramp and combat width", () => {
  const ramp = { landing: p(20, 30), center: p(20, 34), top: p(20, 38) };
  const sites = [{ bounds: { minX: 10, minY: 34, maxX: 30, maxY: 50 }, gates: [ramp] }];
  const road = { points: [ramp.top, ramp.center, ramp.landing, p(42, 21), p(62, 42), p(76, 48)], width: 4 };
  const other = { points: [p(2, 2), p(5, 80)], width: 5 };
  assert.equal(selectCentralRoad([other, road], 84, 84), 1);
  assert.equal(selectCentralRoad([{ ...other, central: true }, road], 84, 84), 0);
  assert.equal(selectCentralRoad([{ ...road, kind: "bridge" }], 84, 84), -1);
  const shaped = shapeCentralRoad(road, sites, 84, 84, [], 841);
  assert.deepEqual(shaped, shapeCentralRoad(road, sites, 84, 84, [], 841));
  assert.deepEqual(shaped.points.slice(0, 3), road.points.slice(0, 3));
  assert.deepEqual(shaped.points.at(-1), road.points.at(-1));
  assert.ok(shaped.points.length > road.points.length + 3);
  assert.equal(shaped.width, 4);
  assert.equal(shaped.paintWidth, 2.88);
});

test("Road curves preserve the ramp anchors and reject a cut into a protected shoulder", () => {
  const [top, center, landing, corner, exit] = [p(10, 20), p(14, 20), p(18, 20), p(32, 20), p(32, 34)];
  const road = [top, center, landing, corner, exit];
  const keep = new Set([top, center, landing]);
  const curved = roundRoadTurns(road, keep, () => true);
  assert.deepEqual(curved.slice(0, 3), [top, center, landing]);
  assert.ok(curved.slice(0, 3).every((anchor, i) => anchor === road[i]));
  assert.equal(curved.at(-1), exit);
  assert.equal(curved.length, road.length + 3);
  assert.ok(curved.some(k => k.x < 32 && k.y > 20));
  assert.deepEqual(roundRoadTurns(road, keep, k => k.x >= 32 || k.y <= 20), road);
});

test("An authored concave shoreline keeps its dry notch available for routes", () => {
  const outline = [p(10,10),p(27,10),p(27,28),p(20,28),p(20,18),p(17,18),p(17,28),p(10,28)];
  const pool = campaignPoolShape({ outline, bankWidth: 2 }, 23);
  assert.equal(poolDepth(13, 17, pool), 2.6);
  assert.equal(poolDepth(18.5, 25, pool), 0);
  assert.equal(poolOverlaps(pool, p(18.5,25), .8), false);
  assert.throws(() => campaignPoolShape({ outline: [p(10,10),p(25,25),p(10,25),p(25,10)],bankWidth:2 }, 0),
    /WORLD_POOL_OUTLINE_SELF_INTERSECTION/);
});

test("The road keeps both crossing banks and routes out of the rock clearance", () => {
  const bankA = p(46, 39), bankB = p(60, 39);
  const access = { crossing: { from: bankA, to: bankB }, rock: { ...p(30, 36), radius: 5 },
    rescue: p(62, 69) };
  const road = routeViaCrossing([p(12, 32), p(32, 34), p(45, 35), p(62, 35), p(78, 48)], access, 4);
  assert.equal(road[road.indexOf(bankA) + 1], bankB);
  assert.ok(road.slice(1).every((q, i) => segmentDistance(access.rock, road[i], q) >= 7.45));
  const south = { center: p(28,64), landing: p(28,60), top: p(28,68) };
  const east = { center: p(49,72), landing: p(53,72), top: p(45,72) };
  const art = accessComposition(access, south, east);
  assert.ok(art.props.some(prop => prop.catalogId === "PipesStack"));
  assert.ok(art.props.some(prop => prop.catalogId === "NewFolsomSandbags"));
  assert.deepEqual(art.rescue.map(u => u.catalogId), ["Marine", "Marine", "Medic"]);
});

test("Starting workers get one native order each and spread over distinct mineral fields", () => {
  const placed = (id: number, x: number) => ({ id, x, y: 0 });
  const workers = [placed(1, 0), placed(2, 1), placed(3, 0)];
  const fields = [placed(10, 0), placed(11, 2)];
  const pairs = assignMinerals(workers, fields);
  assert.deepEqual(pairs, [{worker:1,mineral:10},{worker:2,mineral:11},{worker:3,mineral:10}]);
  assert.equal(miningInitialization(pairs)[0].calls?.length, 4);
  assert.deepEqual(miningInitialization(assignMinerals(workers, [])), []);
});
test("Regional bases use their own footprint, economy and road-connected gates", () => {
  const zones = [
    { id: "Fort", center: p(26, 32), artRole: "terran" as const },
    { id: "Lair", center: p(70, 58), artRole: "zerg" as const, zergBase: "stronghold" as const },
    { id: "Picket", center: p(108, 32), artRole: "zerg" as const, zergBase: "satellite" as const },
  ];
  const spec = resolveWorldSpec({
    version: 1, mode: "mission", seed: 9, width: 128, height: 112, name: "Regional district test",
    landscape: "campaign", fortifiedBases: true, starts: ["Fort"], objective: "Picket",
    zones: zones.map(z => ({
      id: z.id, artRole: z.artRole, zergBase: z.zergBase,
      tileSet: "Agria", biome: "natural", anchor: p(.3, .5),
    })),
    connections: [{from: "Fort", to: "Lair", kind: "road"}, {from: "Lair", to: "Picket", kind: "road"}],
  });
  const brief = worldDefenseBrief(spec, { zones, routes: [
    { points: [zones[0].center, p(46, 58), zones[1].center], width: 4 },
    { points: [zones[1].center, p(94, 58), zones[2].center], width: 4 },
  ] })!;
  const { bases: [, lair, picket], roads } = planDefenseSkeleton(brief);
  assert.equal(lair.townHall, "Lair");
  assert.equal(picket.townHall, "Hatchery");
  assert.equal(picket.minerals.length, 5);
  assert.ok(lair.bounds.maxX - lair.bounds.minX > picket.bounds.maxX - picket.bounds.minX);
  assert.deepEqual(lair.gates.map(g => g.direction), ["east", "west"]);
  assert.ok(lair.gates.every(g => roads.some(r => r.points.some(q => q.x === g.center.x && q.y === g.center.y))));
  assert.equal(lair.support.filter(s => s.id === "SpineCrawler").length, 2);
  assert.deepEqual(picket.support.map(s => s.id), ["SpineCrawler"]);
  const rows = lair.strokes.filter(s => s.parameters.level === 2);
  assert.ok(new Set(rows.map(({area}) => area.minX)).size >= 3);
  assert.ok(new Set(rows.map(({area}) => area.maxX)).size >= 3);
  assert.ok(rows.some(({area}) => area.minX + area.maxX !== lair.bounds.minX + lair.bounds.maxX));
  const files = createFlatTerrain(128, 112, set, "MarSaraDirt", 4);
  const state = parseState(files);
  const plan = planDefenseLayout(brief, () => 1);
  for (const op of [...plan.cliffs, ...plan.ramps]) editNativeGeometry(state, op);
  assert.equal(verifyDefenseGround(plan, parseState(files)).ramps, 5);
});

test("A regional mission finishes only after a relay choice comes online", () => {
  const requests = campaignSiteObjective(1, p(45, 55), 100, [
    { id: "SiloYard", position: p(20, 30), radius: 5 },
    { id: "Orchard", position: p(28, 42), radius: 5 },
  ]);
  assert.deepEqual(requests.slice(1, 3).map(request => request.create?.identifier), ["CampaignRelay1", "CampaignRelay2"]);
  for (const relay of requests.slice(1, 3))
    assert.deepEqual(relay.calls?.find(c => c.function === "SetVariable")?.args?.var,
      { kind: "variable", name: "CampaignRelayOnline" });
  const finish = requests.find(request => request.create?.identifier === "CampaignSiteReached")!;
  assert.deepEqual(finish.calls?.[1]?.args?.val1, { kind: "variable", name: "CampaignRelayOnline" });
  assert.deepEqual(finish.calls?.[1]?.args?.val2, {kind: "literal", type: "bool", value: true});
  assert.equal(campaignSiteObjective(1, p(45, 55))[1].calls?.filter(c => c.kind === "Condition").length, 1);
});

test("Guarded and timed objectives use independent native conditions", () => {
  const requests = campaignSiteObjective(1, p(45, 55), 100, [
    { id: "Orchard", position: p(20, 30), radius: 5, guards: [{ objectId: 21 }] },
    { id: "SiloYard", position: p(28, 42), radius: 5, holdSeconds: 24 },
  ]);
  const guard = requests.find(r => r.create?.identifier === "CampaignRelay1")!;
  assert.deepEqual(guard.calls?.[3]?.args?.val1,
    { kind: "call", function: "UnitIsAlive", args: { u: { kind: "unit", objectId: 21 } } });
  const hold = requests.find(r => r.create?.identifier === "CampaignRelay2")!;
  const completeHold = hold.calls?.at(-1);
  assert.ok(completeHold && "children" in completeHold);
  assert.deepEqual(completeHold.children?.[0]?.call.args?.val2, { kind: "literal", type: "int", value: 48 });
  const reset = requests.find(r => r.create?.identifier === "CampaignRelay2Reset")!;
  assert.deepEqual(reset.calls?.find(c => c.function === "SetVariable")?.args?.val,
    { kind: "literal", type: "int", value: 0 });
});

test("A relay can transfer its surviving relief squad on activation", () => {
  const requests = campaignSiteObjective(1, p(45, 55), 100, [
    { id: "LowFlats", position: p(20, 30), radius: 5, reinforcementUnits: [{ objectId: 21 }] },
  ]);
  const relay = requests.find(request => request.create?.identifier === "CampaignRelay1")!;
  const transfer = relay.calls?.find(c => c.function === "IfThenElse");
  assert.ok(transfer && "children" in transfer);
  assert.equal(transfer.children?.[0]?.call.function, "Comparison");
  assert.equal(transfer.children?.[1]?.call.function, "UnitSetOwner");
  assert.deepEqual(transfer.children?.[1]?.call.args?.u, { kind: "unit", objectId: 21 });
  assert.deepEqual(transfer.children?.[1]?.call.args?.p, { kind: "literal", type: "int", value: 1 });
});

test("A Zerg relay reserves its two native gates for separate road approaches", () => {
  const relay = { id: "Relay", center: p(44, 48), faction: "zerg", zergBase: "relay" };
  const west = { points: [p(15, 48), relay.center], width: 4 };
  const east = { points: [relay.center, p(77, 48)], width: 4 };
  const makeBrief = (roads: unknown[]) => defenseBrief.parse({
    width: 96, height: 96, seed: 17, tileSet: "Redstone", bases: [relay], roads,
  });
  const layout = planDefenseSkeleton(makeBrief([west, east]));
  assert.deepEqual(layout.bases[0].gates.map(g => g.direction), ["east", "west"]);
  assert.ok(layout.roads[0].points.includes(layout.bases[0].gates[0].center));
  assert.ok(layout.roads[1].points.includes(layout.bases[0].gates[1].center));
  assert.throws(() => planDefenseSkeleton(makeBrief([west])), /WORLD_ZERG_RELAY_REQUIRES_ROADS_ON_BOTH_GATES/);
});

test("A Zerg brood adds a mature garrison to a two-road footprint", () => {
  const site = { id: "Brood", center: p(44, 48), faction: "zerg", halfWidth: 12, halfHeight: 11, minerals: 6 };
  const roads = [
    { points: [p(15, 48), site.center], width: 4 },
    { points: [site.center, p(77, 48)], width: 4 },
  ];
  const brief = { width: 96, height: 96, seed: 17, tileSet: "Redstone" };
  const relay = planDefenseSkeleton(defenseBrief.parse({ ...brief, bases: [{ ...site, zergBase: "relay" }], roads }));
  const brood = planDefenseSkeleton(defenseBrief.parse({ ...brief, bases: [{ ...site, zergBase: "brood" }], roads }));
  assert.deepEqual(brood.roads, relay.roads);
  assert.deepEqual(brood.bases[0].strokes, relay.bases[0].strokes);
  assert.deepEqual(brood.bases[0].minerals, relay.bases[0].minerals);
  assert.equal(brood.bases[0].townHall, "Lair");
  assert.deepEqual(brood.bases[0].support.map(unit => unit.id),
    ["SpineCrawler", "SpineCrawler", "RoachWarren", "SporeCrawler", "Roach"]);
  assert.throws(() => planDefenseSkeleton(defenseBrief.parse({
    ...brief, bases: [{ ...site, zergBase: "brood" }], roads: [roads[0]],
  })), /WORLD_ZERG_BROOD_REQUIRES_ROADS_ON_BOTH_GATES/);
});

test("Terrain-only zones leave the route graph connected", () => {
  const spec = resolveWorldSpec({
    version: 1, mode: "mission", name: "Off-road massif", seed: 33, width: 96, height: 96,
    landscape: "campaign", starts: ["Start"], objective: "Goal",
    zones: [
      { id: "Start", biome: "natural", tileSet: "Redstone", anchor: p(.2, .3) },
      { id: "Goal", biome: "natural", tileSet: "Redstone", anchor: p(.8, .3) },
      { id: "Ridge", biome: "natural", tileSet: "Redstone", anchor: p(.52, .72), landform: "massif", terrainOnly: true },
    ],
    connections: [{from: "Start", to: "Goal", kind: "road"}],
  });
  const layout = planWorld(spec);
  assert.equal(layout.routes.length, 1);
  assert.ok(layout.counts[2] > 0);
  assert.throws(() => planWorld({
    ...spec, zones: spec.zones.map(zone => ({...zone, terrainOnly: undefined})),
  }), /WORLD_DISCONNECTED_ZONES/);
  assert.throws(() => planWorld(resolveWorldSpec({
    ...spec, connections: [...spec.connections, {from: "Start", to: "Ridge", kind: "road"}],
  })), /WORLD_TERRAIN_ONLY_CANNOT_END_ROUTE/);
});

for (const seed of [1, 841])
  test(
    "Fortified skeleton builds accessible decks, mineral fans and attached canyon spurs / " + seed,
    () => {
      const brief = defenseBrief.parse({
        width: 96,
        height: 96,
        seed,
        bases: [
          { id: "Fort", center: p(26, 68), faction: "terran", approaches: [p(30, 45), p(48, 69)] },
          { id: "Brood", center: p(72, 28), faction: "zerg", approaches: [p(54, 28)] },
        ],
        roads: [{ points: [p(26, 68), p(30, 44), p(53, 28), p(72, 28)], width: 4 }],
      });
      const files = createFlatTerrain(96, 96, set, "MarSaraDirt", 4);
      const state = parseState(files);
      editNativeGeometry(state, {
        op: "cliff.paint",
        area: { type: "rectangle", minX: 6, minY: 8, maxX: 24, maxY: 30 },
        parameters: { level: 2 },
      });
      const read = (x: number, y: number) => state.heights.mask(x, y) & 255;
      const plan = planDefenseLayout(brief, read);
      assert.deepEqual(plan, planDefenseLayout(brief, read));
      assert.ok(plan.spurs.length > 0);
      for (const s of plan.spurs) {
        const { minX, maxX, minY, maxY } = s.area;
        const levels = [read(minX, minY), read(maxX, minY), read(minX, maxY), read(maxX, maxY)];
        assert.ok(levels.includes(s.level) && levels.includes(s.level - 1));
      }
      for (const op of [...plan.cliffs, ...plan.ramps]) editNativeGeometry(state, op);
      const results = verifyDefenseGround(plan, parseState(files));
      assert.equal(results.ramps, 3);
      assert.equal(results.minerals, 16);
      const minerals = plan.bases[0].minerals;
      assert.ok(
        Math.max(...minerals.map((q) => segmentDistance(q, minerals[0], minerals.at(-1)!))) >= 1.8,
      );
      assert.ok(minerals.every((q) => Math.hypot(q.x - 26, q.y - 68) < 9));
      const gate = plan.bases[0].gates[0].center;
      const flags = files.get("t3CellFlags")!;
      flags[32 + gate.y * 96 + gate.x] |= 4;
      assert.throws(() => verifyDefenseGround(plan, parseState(files)), /RAMP_AXIS_BLOCKED/);
    },
  );
