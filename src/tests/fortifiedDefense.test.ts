import assert from "node:assert/strict";
import test from "node:test";
import { shapeRedstoneShore } from "../modules/world/redstoneShore.js";
import { defenseBrief, planDefenseLayout, planDefenseSkeleton, worldDefenseBrief } from "../modules/world/defenseLayout.js";
import { verifyDefenseGround } from "../modules/world/defenseCheck.js";
import {
  createFlatTerrain,
  type TerrainSet,
} from "../modules/document/codecs/flatTerrainFactory.js";
import { editNativeGeometry } from "../modules/terrain/nativeGeometry.js";
import { parseState } from "../modules/terrain/operations.js";
import { areaDistance, connectedCliffCells, polylineDistance, segmentDistance } from "../modules/terrain/geometry.js";

import { roundRoadTurns, selectCentralRoad, shapeCentralRoad } from "../modules/world/centralRoad.js";
import { campaignPoolShape, poolDepth, poolOverlaps, poolWaterAreas } from "../modules/world/campaignPools.js";
import { routeViaCrossing, accessComposition } from "../modules/world/fortifiedAccess.js";
import { assignMinerals, campaignSiteObjective, miningInitialization } from "../modules/world/gameplay.js";
import { planWorld, resolveWorldSpec, routeEdgeDistance } from "../modules/world/plan.js";
import { redstoneRidges } from "../modules/world/redstoneRidges.js";
import { planRedstoneTalus, redstoneCliffDressing, redstoneTalusPaint, redstoneTalusProps } from "../modules/world/redstoneDressing.js";
import { fitRegionalMassif } from "../modules/world/regionalMassif.js";
import { planRegionalOutcrops, planRegionalRanges, planRegionalUplands, planValleyWall } from "../modules/world/regionalRanges.js";
import { planNaturalEscarpments } from "../modules/world/naturalEscarpments.js";
import { finishRedstoneCliffs } from "../modules/world/redstoneCliffFinish.js";
import { sculptRegionalDryFloors } from "../modules/world/regionalRelief.js";
import { sculptVolcanicLowlands } from "../modules/world/volcanicLowlands.js";
import { planRedstoneCanyons } from "../modules/world/redstoneCanyons.js";
import { shapeCliffFootprint } from "../modules/world/cliffFootprint.js";
import { agriaHabitat } from "../modules/world/agriaHabitat.js";
import { agriaPlanting } from "../modules/world/agriaPlanting.js";
import { compileWorldSurface } from "../modules/world/surface.js";
import { loadCampaignLandscape } from "../modules/world/missionLandscape.js";
import { fitShoreRoad } from "../modules/world/shoreRoad.js";
import { placeRegionalBaseScenes } from "../modules/world/regionalBaseScenes.js";
import { paintRegionalBaseYards } from "../modules/world/regionalYards.js";
import { dominantMaterial } from "../modules/world/linkedDecor.js";
import { structureLayout } from "../modules/world/structures.js";
import type { DecorModel } from "../modules/placement/decorPalette.js";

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

test("A shore road follows a dry bank without moving its junctions or encroaching on a base", () => {
  const ends = [p(10, 30), p(74, 30)];
  const road = { points: ends, width: 4, kind: "road" };
  const pool = campaignPoolShape({ outline: [p(25,45), p(60,45), p(66,59), p(23,60)], bankWidth: 2.5 }, 12);
  const playable = { type: "rectangle" as const, minX: 2, minY: 2, maxX: 90, maxY: 90 };
  const fit = fitShoreRoad([road], [pool], playable, [], ends);
  assert.ok(fit && fit.after - fit.before > 12);
  assert.equal(fit.points[0], ends[0]);
  assert.equal(fit.points.at(-1), ends[1]);
  assert.ok(fit.points.every(point => !poolOverlaps(pool, point, 3.6)));
  const enclosure = { type: "rectangle" as const, minX: 30, minY: 32, maxX: 57, maxY: 44 };
  assert.equal(fitShoreRoad([road], [pool], playable, [enclosure], ends), undefined);
  assert.equal(fitShoreRoad([{ ...road, kind: "bridge" }], [pool], playable, [], ends), undefined);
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

test("A basin and a native cliff can frame one road with an open passage between them", () => {
  const layout = planWorld(resolveWorldSpec({
    version: 1, name: "Wetland pass", mode: "mission", width: 96, height: 96, seed: 91,
    starts: ["West"], objective: "East",
    zones: [p(.19, .58), p(.81, .58)].map((anchor, i) => ({
      id: i ? "East" : "West", anchor, biome: "natural", tileSet: "Agria",
    })),
    connections: [{ from: "West", to: "East", kind: "road", width: 6 }],
  }));
  const road = layout.routes[0], y = road.points[0].y;
  const pool = campaignPoolShape({ outline: [p(29, y - 19), p(65, y - 17), p(66, y - 8), p(32, y - 7)], bankWidth: 3 }, 16);
  const room = (point: { x: number; y: number }) => Math.min(
    point.x - 5, 91 - point.x, point.y - 5, 91 - point.y, routeEdgeDistance(point, road),
    -areaDistance(pool.outline!, point) - 3,
  );
  const wall = planValleyWall(layout.routes, [pool], room, () => 1, 42);
  assert.ok(wall && wall.cells >= 20 && wall.span >= 14);
  assert.deepEqual(wall, planValleyWall(layout.routes, [pool], room, () => 1, 42));
  assert.ok(wall.crest.y > wall.passage.y && wall.passage.y > wall.bank.y);
  for (const row of wall.rows)
    for (let x = row.minX; x <= row.maxX; x += 2)
      for (const at of [p(x, row.minY), p(x, row.maxY)])
        assert.ok(room(at) > 1);
  assert.equal(planValleyWall(layout.routes, [pool], point => Math.min(room(point), y + 5 - point.y),
    () => 1, 42), undefined);
});

test("Redstone joins base decks to natural rock and carves the main road between ridges", async () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Volcanic corridor", mode: "mission", landscape: "campaign", fortifiedBases: true,
    seed: 27, width: 128, height: 96, starts: ["Fort"], objective: "Escape",
    zones: [
      { id: "Fort", anchor: p(.2, .53), artRole: "terran" },
      { id: "Escape", anchor: p(.8, .53), artRole: "zerg", zergBase: "satellite", zergGarrison: true },
    ].map(zone => ({ tileSet: "Redstone", biome: "natural", landform: "plain", ...zone })),
    connections: [{ from: "Fort", to: "Escape", kind: "road", width: 6, central: true }],
  });
  const layout = planWorld(spec);
  const bases = layout.defense!.bases;
  const pools = [campaignPoolShape({ x: 65, y: 27, radiusX: 7, radiusY: 6 }, spec.seed)];
  const outline = redstoneRidges(spec, layout, pools, () => 1);
  assert.deepEqual(outline, redstoneRidges(spec, layout, pools, () => 1));
  assert.ok(outline.some(ridge => ridge.role === "canyon"));
  const arm = outline.find(ridge => ridge.base === "Fort");
  assert.ok(arm);
  assert.ok(arm.rows.some(row => bases[0].strokes.some(({ area, parameters }) =>
    parameters.level === 2 && (
      ((row.maxX === area.minX || row.minX === area.maxX) &&
        Math.min(row.maxY, area.maxY) > Math.max(row.minY, area.minY)) ||
      ((row.maxY === area.minY || row.minY === area.maxY) &&
        Math.min(row.maxX, area.maxX) > Math.max(row.minX, area.minX))
    ))));
  for (const { rows } of outline) for (const row of rows)
    for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const center = p(x, row.minY + 1);
      assert.ok(bases.every(base => areaDistance(base.bounds, center) < 0));
      assert.ok(layout.routes.every(route => routeEdgeDistance(center, route) >= 2.6));
      assert.ok(!pools.some(pool => poolOverlaps(pool, center, 3)));
    }
  const compact = { ...spec, width: 120, shoreRoads: true as const };
  const smaller = planWorld(compact);
  const withSummits = redstoneRidges(compact, smaller, pools, () => 1);
  const fullViewport = { ...compact, playableBounds: { left: 0, right: compact.width,
    bottom: 0, top: compact.height } };
  redstoneRidges(fullViewport, smaller, pools, () => 1, undefined, {
    stage: "finish", ridges: [],
    nativeLevel(x, y) {
      assert.ok(x >= 0 && x <= compact.width && y >= 0 && y <= compact.height, "native collar stays on the map");
      return 1;
    },
  });
  const higher = withSummits.filter(ridge => ridge.crown);
  assert.ok(higher.length > 0);
  for (const ridge of higher) for (const row of ridge.crown!.rows)
    for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const y = row.minY + 1;
      for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2])
        assert.ok(ridge.rows.some(shoulder => areaDistance(shoulder, { x: x + dx, y: y + dy }) > 0));
    }
  const sets: TerrainSet[] = [{
    id: "Redstone", cliffs: ["RedstoneOrganicCliff"], sourcePaths: [],
    textures: ["RedstoneDirt", "RedstoneRock", "RedstoneLavaCracks", "RedstonePanels", "RedstoneRough", "RedstoneRockyDirt"],
  }];
  const styles = await loadCampaignLandscape(spec, layout, sets);
  const surface = compileWorldSurface(spec, layout, sets, styles);
  assert.ok(surface.ridges.length >= 2);
  assert.equal(verifyDefenseGround(surface.defense!, parseState(surface.files)).ramps, 3);

  const state = parseState(surface.files);
  const structures = structureLayout(spec, layout);
  const sites = surface.defense!.bases;
  const palette = { resolve: async ({ id }: { id: string }) => {
    if (id === "RedstoneRockSpiresNoBase") throw Error("DECOR_SELECTOR_NOT_UNIQUE_OR_AVAILABLE: " + id);
    return { actor: { id }, measured: { measurement: {
      bounds: { min: [-.5, -.5, 0], max: [.5, .5, 1] },
    } } } as DecorModel;
  } };
  const occupied = sites.flatMap(site => [
    { ...site.center, radius: 4.2 }, ...site.support.map(({ position }) => ({ ...position, radius: 2.5 })),
  ]);
  const buildScenes = (reserved = occupied) =>
    placeRegionalBaseScenes(sites, spec, layout, state, structures, palette, reserved);
  const placed = await buildScenes();
  assert.deepEqual(placed, await buildScenes());
  assert.ok(placed.scenes.some(scene => scene.base === "Fort" && scene.role === "loading_bay"));
  assert.ok(placed.scenes.some(scene => scene.base === "Escape" && scene.role === "volcanic_spur" &&
    scene.members.some(member => member.catalogId === "RockLarge")));
  for (const scene of placed.scenes) {
    const site = sites.find(base => base.id === scene.base)!;
    for (const { position } of scene.members) {
      assert.ok(layout.routes.every(route => routeEdgeDistance(position, route) > .65));
      assert.ok(site.minerals.every(mineral => segmentDistance(position, mineral, site.center) > 1.3));
    }
  }
  const blocked = await buildScenes([...occupied, { ...sites[0].center, radius: 17 }]);
  assert.deepEqual(blocked.scenes, placed.scenes.filter(scene => scene.base !== "Fort"));

  const heightBefore = Buffer.from(surface.files.get("t3HeightMap")!);
  const maskBefore = Buffer.from(state.masks!.bytes);
  const gate = sites[0].gates[0];
  const gateWeights = state.masks!.weights(gate.center.x * 8, gate.center.y * 8);
  const maskTotals = surface.textureBanks[0].layers.reduce((sum, layer) => sum + layer.maskWeight, 0);
  const yards = paintRegionalBaseYards(sites, placed.scenes, spec, layout, state, structures, surface.textureBanks);
  const apron = yards.find(yard => yard.base === "Fort");
  assert.ok(apron && apron.texels > 1024 && apron.panelIncrease > 0 && apron.shoulderIncrease > 0);
  assert.ok(apron.attachedScenes.includes("loading_bay"));
  assert.ok(yards.some(yard => yard.base === "Escape" && yard.finish === "RedstoneRockyDirt"));
  assert.equal(dominantMaterial(state, sites[0].center.x, sites[0].center.y), "RedstonePanels");
  assert.deepEqual(state.masks!.weights(gate.center.x * 8, gate.center.y * 8), gateWeights);
  assert.equal(surface.textureBanks[0].layers.reduce((sum, layer) => sum + layer.maskWeight, 0), maskTotals);
  assert.notDeepEqual(state.masks!.bytes, maskBefore);
  assert.deepEqual(surface.files.get("t3HeightMap"), heightBefore);
});

test("Volcanic lowlands descend gradually around fixed bases, ramp landings and liquid tiles", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Lowland route", mode: "mission", landscape: "campaign", fortifiedBases: true,
    seed: 73, width: 128, height: 96, starts: ["Home"], objective: "Cliff",
    playableBounds: { left: 10, bottom: 8, right: 118, top: 88 },
    zones: [
      { id: "Home", anchor: p(.17, .65), artRole: "terran" },
      { id: "Cliff", anchor: p(.82, .65), artRole: "zerg" },
    ].map(zone => ({ ...zone, tileSet: "Redstone", biome: "natural" })),
    connections: [{ from: "Home", to: "Cliff", kind: "road", width: 5 }],
    pools: [{ x: 65, y: 22, radiusX: 8, radiusY: 6 }],
  });
  const layout = planWorld(spec), structures = structureLayout(spec, layout);
  const files = createFlatTerrain(128, 96, set, "MarSaraDirt", 4);
  const state = parseState(files);
  const cliff = { type: "rectangle" as const, minX: 56, minY: 70, maxX: 72, maxY: 82 };
  editNativeGeometry(state, { op: "cliff.paint", area: cliff, parameters: { level: 2 } });
  const flags = Buffer.from(files.get("t3CellFlags")!), cliffLevels = Buffer.from(files.get("t3SyncCliffLevel")!);
  const plateau = state.heights.z(64, 76);
  const untouched = state.heights.z(65, 22);
  const pool = poolWaterAreas(structures.pools, 128, 96)[0];
  const head = layout.defense!.bases[0];
  const protectedPoints = [head.center, ...head.gates.map(g => g.landing)];
  const result = sculptVolcanicLowlands(state, spec, layout, structures, undefined);
  assert.ok(result.report.gradedVertices > 4500);
  assert.ok(state.heights.z(76, 46) < .7);
  assert.ok(state.heights.z(10, 45) < 2.5);
  assert.equal(result.ground[45 * 129 + 10], 0);
  assert.ok(result.ground[45 * 129 + 15] < result.ground[45 * 129 + 24]);
  assert.equal(state.heights.z(65, 22), untouched);
  assert.equal(state.heights.z(pool.minX + 1, pool.maxY - 1), untouched);
  assert.ok(protectedPoints.every(({ x, y }) => state.heights.z(x, y) === untouched));
  assert.equal(state.heights.z(64, 76), plateau);
  assert.deepEqual(files.get("t3CellFlags"), flags);
  assert.deepEqual(files.get("t3SyncCliffLevel"), cliffLevels);
  for (let y = 0; y < 96; y++) for (let x = 0; x < 128; x++) {
    if (![p(x,y),p(x+1,y),p(x,y+1)].every(q => (state.heights.mask(q.x,q.y) & 255) === 1)) continue;
    const z = state.heights.z(x, y);
    assert.ok(Math.abs(z - state.heights.z(x + 1, y)) <= .491);
    assert.ok(Math.abs(z - state.heights.z(x, y + 1)) <= .491);
  }
});

test("Agria keeps the damp bank green and the bare clearing free of supplemental canopy", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Habitat test", mode: "mission", landscape: "campaign", seed: 89,
    width: 96, height: 96, starts: ["Orchard"], objective: "Storehouse",
    zones: [
      { id: "Orchard", anchor: p(.22, .65), biome: "natural", tileSet: "Agria" },
      { id: "Storehouse", anchor: p(.78, .65), biome: "natural", tileSet: "Agria" },
    ],
    connections: [{ from: "Orchard", to: "Storehouse", kind: "road" }],
    pools: [{ x: 46, y: 24, radiusX: 9, radiusY: 7 }],
  });
  const plan = planWorld(spec), structures = structureLayout(spec, plan);
  const habitat = agriaHabitat(spec, plan, structures)!;
  const dryHabitat = agriaHabitat(spec, plan, { ...structures, pools: [] })!;
  const shoreline = Array.from({ length: 16 }, (_, i) => {
    const angle = i * Math.PI / 8;
    return p(46 + 10 * Math.cos(angle), 24 + 8 * Math.sin(angle));
  });
  assert.ok(shoreline.some(q => dryHabitat(q.x, q.y).clearing - habitat(q.x, q.y).clearing > .4));
  const canopy = (field?: typeof habitat) =>
    agriaPlanting(spec, plan, spec.seed, field).filter(prop => prop.role === "agria-canopy");
  const inClearing = (q: { x: number; y: number }) => habitat(q.x, q.y).clearing >= .93;
  assert.ok(canopy().some(inClearing));
  assert.ok(canopy(habitat).length > 500);
  assert.ok(!canopy(habitat).some(inClearing));
});

test("Dry regional depressions sculpt a continuous bed without changing the reserved ground", () => {
  const files = createFlatTerrain(64, 64, set, "MarSaraDirt", 4);
  const state = parseState(files);
  const area = { type: "rectangle" as const, minX: 20, minY: 20, maxX: 30, maxY: 30 };
  const reserved = { ...area, minX: 33, maxX: 42 };
  const mask = Buffer.from(files.get("t3SyncCliffLevel")!);
  const flags = Buffer.from(files.get("t3CellFlags")!);
  const center = p(25, 25);
  const dry = sculptRegionalDryFloors(state, [{ center, rows: [area] }], p => -areaDistance(reserved, p), 31);
  assert.equal(dry.pockets.length, 1);
  assert.equal(state.heights.mask(center.x, center.y) & 255, 1);
  assert.ok(state.heights.z(center.x, center.y) > .8 && state.heights.z(center.x, center.y) < 1.7);
  assert.equal(dry.ground[center.y * state.heights.width + center.x], 1);
  assert.ok(state.heights.z(33, 25) > 3.9);
  assert.deepEqual(files.get("t3SyncCliffLevel"), mask);
  assert.deepEqual(files.get("t3CellFlags"), flags);
});

test("Dry regional hollows keep land above the liquid plane on neighboring native tiles", () => {
  const state = parseState(createFlatTerrain(64, 64, set, "MarSaraDirt", 4));
  const area = { type: "rectangle" as const, minX: 20, minY: 20, maxX: 32, maxY: 30 };
  state.heights.setZ(22, 25, 2);
  const prior = state.heights.z(22, 25);
  const result = sculptRegionalDryFloors(state, [{ center: p(26, 25), rows: [area] }], () => 5, 31,
    x => x <= 24 ? 3.3 : 0);
  assert.equal(state.heights.z(22, 25), prior);
  assert.ok(state.heights.z(24, 25) > 3.18);
  assert.ok(state.heights.z(28, 25) < 1.6);
  assert.ok(result.ground[25 * state.heights.width + 24] < .4);
  assert.equal(result.ground[25 * state.heights.width + 28], 1);
});

test("Redstone roughens enclosed shores and fits rock islands without altering a reserved crossing", () => {
  const spec = resolveWorldSpec({
    version: 1, mode: "mission", name: "Rock islands", seed: 37, width: 64, height: 64,
    landscape: "campaign", starts: ["Home"], objective: "Goal",
    zones: ["Home", "Goal"].map((id, index) => ({
      id, anchor: p(.25 + .5 * index, .5), biome: "natural", tileSet: "Redstone",
    })),
    connections: [{ from: "Home", to: "Goal", kind: "road" }],
  });
  const state = parseState(createFlatTerrain(64, 64, set, "MarSaraDirt", 4));
  const center = p(32, 32);
  for (let y = 6; y < 59; y++) for (let x = 6; x < 59; x++) {
    if (Math.abs(x - 32) <= 3) continue;
    const edge = Math.hypot((x - 32) / 23, (y - 32) / 19);
    state.heights.setZ(x, y, Math.min(4, 1.65 + 1.55 * edge ** 3));
  }
  const covers = (x: number, y: number) => x >= 6 && x < 59 && y >= 6 && y < 59;
  const crossingRows = Array.from({ length: 46 }, (_, index) => 9 + index);
  const crossingBefore = crossingRows.map(y => state.heights.z(32, y));
  const shore = shapeRedstoneShore(state, spec, center, covers, q => Math.abs(q.x - center.x) - 3.5);
  assert.ok(shore.bankVertices > 20);
  assert.ok(shore.islands.length >= 2);
  assert.ok(new Set(shore.islands.map(island => island.shape)).size >= 2);
  assert.ok(shore.islands.every(({ center }) => shore.dryIsland(center.x, center.y)));
  assert.deepEqual(crossingRows.map(y => state.heights.z(32, y)), crossingBefore);
});

test("Redstone canyon floors stamp a separate native layer beyond roads and whole liquid tiles", () => {
  const width = 88, height = 80;
  const files = createFlatTerrain(width, height, set, "MarSaraDirt", 4);
  const state = parseState(files);
  const pool = campaignPoolShape({ x: 26, y: 24, radiusX: 10, radiusY: 7 }, 22);
  const road = 45;
  const clearance = ({ x, y }: { x: number; y: number }) =>
    Math.min(x - 5, width - 5 - x, y - 5, height - 5 - y, Math.abs(y - road) - 2.4);
  const level = (x: number, y: number) => state.heights.mask(x, y) & 255;
  const plan = planRedstoneCanyons({ width, height, seed: 318 }, [pool], clearance, level);
  const liquid = poolWaterAreas([pool], width, height);
  assert.ok(plan.cuts.length >= 2);
  for (const cut of plan.cuts) {
    for (const row of cut.rows) {
      const point = { x: row.minX + 1, y: row.minY + 1 };
      assert.ok(clearance(point) > 2);
      editNativeGeometry(state, { op: "cliff.paint", area: row, parameters: { level: 0 } });
    }
    assert.equal(level(cut.center.x, cut.center.y), 0);
    assert.ok(state.heights.z(cut.center.x, cut.center.y) < .1);
  }
  assert.ok(state.descriptor.source.includes("<cc "));
  for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++) {
    if (Math.abs(y - road) < 3 || liquid.some(area => areaDistance(area, { x, y }) >= 0))
      assert.equal(level(x, y), 1);
  }
});

test("Cliff recesses break broad terrain footprints without dividing the floor", () => {
  const footprint = Array.from({ length: 200 }, (_, i) => ({
    x: 9 + 2 * (i % 20), y: 9 + 2 * Math.floor(i / 20),
  }));
  const shaped = shapeCliffFootprint(footprint, 319);
  assert.deepEqual(shaped, shapeCliffFootprint(footprint, 319));
  assert.equal(connectedCliffCells(shaped).length, 1);
  assert.ok(shaped.length >= footprint.length * .86 && shaped.length < footprint.length);
  const north = new Set(shaped.filter(point => point.y === 27).map(point => point.x));
  assert.ok(north.has(9) && north.has(47));
  let run = 0;
  for (let x = 9; x <= 47; x += 2) {
    run = north.has(x) ? run + 2 : 0;
    assert.ok(run < 18);
  }
  const spine = footprint.filter(point => point.y <= 11);
  const narrow = shapeCliffFootprint(spine, 319);
  assert.equal(connectedCliffCells(narrow).length, 1);
  assert.ok(narrow.length < spine.length);
  const shoulders = shapeCliffFootprint(footprint, 319, {
    keep: new Set(footprint), canGrow: point => point.y === 29,
  });
  assert.ok(footprint.every(point => shoulders.includes(point)));
  assert.ok(shoulders.some(point => point.y === 29));

  const refined = shapeCliffFootprint(footprint, 319, { maxStraightRun: 10 });
  assert.equal(connectedCliffCells(refined).length, 1);
  assert.ok(refined.length >= footprint.length * .86);
  const nativeRun = (points: { x: number; y: number }[]) => {
    const edge = new Set(points.filter(p => p.y === 27).flatMap(p => [p.x - 1, p.x + 1]));
    let longest = 0, run = 0;
    for (let x = 8; x <= 48; x += 2) {
      run = edge.has(x) ? run + 2 : 0;
      longest = Math.max(longest, run);
    }
    return longest;
  };
  assert.ok(nativeRun(refined) < nativeRun(footprint) / 2);
});

test("Natural escarpments break long walls and keep summit shoulders clear of a road", () => {
  const edge = (x: number, y: number) => x >= 14 && x <= 76 && y >= 16 && y <= 64 ? 2 : 1;
  const clearance = ({ x, y }: { x: number; y: number }) =>
    Math.min(x - 3, 93 - x, y - 3, 93 - y, Math.abs(x - 53) - 1);
  const plan = planNaturalEscarpments(96, 96, edge, clearance, 53);
  assert.deepEqual(plan, planNaturalEscarpments(96, 96, edge, clearance, 53));
  assert.ok(plan.after.longest < plan.before.longest / 2);
  assert.ok(plan.after.longRuns < plan.before.longRuns || plan.after.longest < 14);
  assert.ok(plan.edits.some(edit => edit.kind === "notch") && plan.edits.some(edit => edit.kind === "spur"));
  const previous = new Map<string, number>();
  const levelAt = (x: number, y: number) => previous.get(x + "/" + y) ?? edge(x, y);
  for (const { area, level } of plan.edits)
    for (let y = area.minY; y <= area.maxY; y += 2)
      for (let x = area.minX; x <= area.maxX; x += 2) {
        assert.ok(clearance({ x, y }) >= 1.65);
        previous.set(x + "/" + y, level);
      }
  assert.ok(plan.summits.length > 0);
  for (const summit of plan.summits) {
    for (const area of summit.rows)
      for (let y = area.minY - 2; y <= area.maxY + 2; y += 2)
        for (let x = area.minX - 2; x <= area.maxX + 2; x += 2) {
          assert.equal(levelAt(x, y), 2);
          assert.ok(clearance({ x, y }) >= 1.65);
        }
  }
});

test("Short rim cuts break shallow natural cliffs without touching a nearby road", () => {
  const level = (x: number, y: number) => x >= 12 && x <= 68 && y >= 50 && y <= 54 ? 2 : 1;
  const clearance = ({ x, y }: { x: number; y: number }) =>
    Math.min(x - 3, 77 - x, y - 3, 77 - y, Math.abs(y - 44) - 2);
  const plan = planNaturalEscarpments(80, 80, level, clearance, 107, true);
  assert.deepEqual(plan, planNaturalEscarpments(80, 80, level, clearance, 107, true));
  assert.ok(plan.edits.length > 0);
  assert.deepEqual(plan.summits, []);
  const after = (x: number, y: number) => plan.edits.reduce((previous, { area, level }) =>
    areaDistance(area, { x, y }) >= 0 ? level : previous, level(x, y));
  let run = 0, longest = 0;
  for (let x = 12; x <= 68; x += 2) {
    assert.equal(after(x, 50) - after(x, 48), 1);
    run = after(x, 54) - after(x, 56) === 1 ? run + 2 : 0;
    longest = Math.max(longest, run);
  }
  assert.ok(longest < 58);
  for (const { area } of plan.edits) {
    assert.equal(Math.min(area.maxX - area.minX, area.maxY - area.minY), 2);
    for (let y = area.minY - 2; y <= area.maxY + 2; y += 2)
      for (let x = area.minX - 2; x <= area.maxX + 2; x += 2)
        assert.ok(clearance({ x, y }) >= 1.65);
  }
});

test("Redstone finish breaks long canyon and terrace faces around protected ground", () => {
  const level = (x: number, y: number) =>
    x >= 16 && x <= 70 && y >= 43 && y <= 65 ? 2 :
      x >= 10 && x <= 80 && y >= 22 && y <= 75 ? 1 : 0;
  const clearance = (p: { x: number; y: number }) => Math.abs(p.x - 43) - 2.5;
  const result = finishRedstoneCliffs(96, 96, level, clearance);
  assert.deepEqual(result, finishRedstoneCliffs(96, 96, level, clearance));
  assert.ok(result.after.longest <= 12, JSON.stringify(result.after));
  for (const { area } of result.edits)
    for (let y = area.minY; y <= area.maxY; y += 2)
      for (let x = area.minX; x <= area.maxX; x += 2)
        assert.ok(clearance({ x, y }) >= 1);
});

test("Compact outcrops fit dry strips with a continuous, one-level cliff skirt", () => {
  const levelAt = (x: number, y: number) => x >= 18 && x <= 30 && y >= 12 && y <= 32 ? 2 :
    x >= 68 && x <= 76 && y >= 58 && y <= 70 ? 0 : 1;
  const clearance = ({ x, y }: { x: number; y: number }) =>
    Math.min(x - 5, 91 - x, y - 5, 91 - y, Math.abs(y - 46) - 3, Math.hypot(x - 76, y - 24) - 8);
  const result = planRegionalOutcrops(96, 96, clearance, levelAt, 62);
  assert.deepEqual(result, planRegionalOutcrops(96, 96, clearance, levelAt, 62));
  assert.notDeepEqual(result, planRegionalOutcrops(96, 96, clearance, levelAt, 61));
  assert.ok(result.length >= 3);
  assert.ok(result.some(outcrop => outcrop.rows.length > 2));
  for (const { rows, cells } of result.filter(outcrop => !outcrop.attached)) {
    const x = Math.max(...rows.map(row => row.maxX)) - Math.min(...rows.map(row => row.minX));
    const y = Math.max(...rows.map(row => row.maxY)) - Math.min(...rows.map(row => row.minY));
    assert.ok(cells * 4 <= x * y * .86);
  }
  const raised = new Set<string>();
  for (const { rows } of result) for (const row of rows)
    for (let y = row.minY; y <= row.maxY; y += 2)
      for (let x = row.minX; x <= row.maxX; x += 2) {
        assert.ok(clearance({ x, y }) >= 2.75);
        raised.add(x + "/" + y);
      }
  const after = (x: number, y: number) => raised.has(x + "/" + y) ? 2 : levelAt(x, y);
  for (let y = 0; y < 96; y += 2) for (let x = 0; x < 96; x += 2) {
    const [a, b, c, d] = [after(x, y), after(x + 2, y), after(x, y + 2), after(x + 2, y + 2)];
    assert.ok(Math.max(a, b, c, d) - Math.min(a, b, c, d) <= 1);
    assert.ok(a !== d || b !== c || a === b);
  }
});

test("regional Redstone terrain preserves the full raised mission-stage pad", async () => {
  const radius = 12;
  const spec = resolveWorldSpec({
    version: 1, name: "Volcanic mission pad", mode: "mission", landscape: "campaign", fortifiedBases: true,
    seed: 27, width: 128, height: 96, starts: ["Fort"], objective: "Exit",
    zones: [
      { id: "Fort", anchor: p(.2, .53), artRole: "terran" },
      { id: "Enemy", anchor: p(.8, .53), artRole: "zerg", zergBase: "satellite" },
      { id: "Exit", anchor: p(.55, .78) },
    ].map(zone => ({ tileSet: "Redstone", biome: "natural", landform: "plain", ...zone })),
    connections: [
      { from: "Fort", to: "Enemy", kind: "road", width: 6, central: true },
      { from: "Enemy", to: "Exit", kind: "road", width: 6 },
    ],
    missionPack: {
      apiVersion: 1, id: "Ore", facings: [],
      mechanics: [{ id: "Load", seconds: 4, radius, approachWidth: 8, landform: "overlook" }],
    },
    stages: [{ id: "Shipment", zone: "Exit", mechanic: "Load", title: "Load shipment" }],
  });
  const layout = planWorld(spec);
  const sets: TerrainSet[] = [{
    id: "Redstone", cliffs: ["RedstoneOrganicCliff"], sourcePaths: [],
    textures: ["RedstoneDirt", "RedstoneRock", "RedstoneLavaCracks"],
  }];
  const styles = await loadCampaignLandscape(spec, layout, sets);
  const surface = compileWorldSurface(spec, layout, sets, styles);
  assert.ok(surface.ridges.length);
  assert.ok(surface.regionalHills?.length);
  const { heights } = parseState(surface.files);
  const { center } = layout.zones.find(zone => zone.id === "Exit")!;
  for (let y = Math.ceil(center.y - radius); y <= center.y + radius; y++)
    for (let x = Math.ceil(center.x - radius); x <= center.x + radius; x++)
      if (Math.hypot(center.x - x, center.y - y) <= radius)
        assert.ok(Math.abs(heights.z(x, y) - 5.5) < .002, "Unexpected pad elevation at " + x + "," + y);
});

test("Regional ranges join separate high ground without spanning a reserved road", () => {
  const plateaus = [
    { center: p(19, 31), rows: [{ type: "rectangle" as const, minX: 14, maxX: 24, minY: 26, maxY: 36 }] },
    { center: p(57, 35), rows: [{ type: "rectangle" as const, minX: 52, maxX: 62, minY: 30, maxY: 40 }] },
  ];
  const terrain = (x: number, y: number) => plateaus.some(site =>
    site.rows.some(row => areaDistance(row, p(x, y)) >= 0)) ? 2 : 1;
  const room = ({ x, y }: { x: number; y: number }) => Math.min(x - 4, 76 - x, y - 4, 56 - y);
  const ranges = planRegionalRanges(plateaus, room, terrain, 73, 2);
  assert.equal(ranges.length, 1);
  assert.deepEqual(ranges, planRegionalRanges(plateaus, room, terrain, 73, 2));
  assert.ok(ranges[0].length >= 38 && ranges[0].cells >= 32);
  assert.deepEqual(ranges[0].from, plateaus[0].center);
  assert.deepEqual(ranges[0].to, plateaus[1].center);
  const withShoulders = (x: number, y: number) => x % 2 && y % 2 &&
    plateaus.some(site => site.rows.some(row => areaDistance(row, p(x, y)) > -2.5))
    ? 2 : terrain(x, y);
  assert.deepEqual(planRegionalRanges(plateaus, room, withShoulders, 73, 2), ranges);
  const acrossRoad = (point: { x: number; y: number }) => Math.min(room(point), Math.abs(point.x - 38) - 4);
  assert.deepEqual(planRegionalRanges(plateaus, acrossRoad, terrain, 73, 2), []);

  const joined = (x: number, y: number) =>
    x >= 41 && x <= 45 && y >= 17 && y <= 23 ? 0 :
      ranges[0].rows.some(row => areaDistance(row, p(x, y)) >= 0) ? 2 : terrain(x, y);
  const valley = (point: { x: number; y: number }) => Math.min(room(point), Math.abs(point.y - 46) - 3);
  const uplands = planRegionalUplands(ranges, 112, 96, valley, joined, 984);
  assert.deepEqual(uplands, planRegionalUplands(ranges, 112, 96, valley, joined, 984));
  assert.equal(uplands.length, 1);
  assert.ok(uplands[0].cells >= 40 && uplands[0].interior.length > uplands[0].cells / 2);
  for (const row of uplands[0].rows)
    for (let x = row.minX; x <= row.maxX; x += 2)
      for (const y of [row.minY, row.maxY]) {
        assert.ok(valley(p(x, y)) > 1);
        assert.notEqual(joined(x, y), 0);
      }
});

test("Compact uplands widen a natural terrace when a reserved valley prevents a range", () => {
  const clearance = ({ x, y }: { x: number; y: number }) =>
    Math.min(x - 6, 90 - x, y - 6, 90 - y, Math.abs(x - 49) - 4, Math.hypot(x - 24, y - 27) - 7);
  const terrain = (x: number, y: number) =>
    x >= 16 && x <= 28 && y >= 56 && y <= 68 ? 2 :
      Math.hypot(x - 24, y - 27) <= 6 ? 0 : 1;
  const uplands = planRegionalUplands([], 96, 96, clearance, terrain, 495);
  assert.deepEqual(uplands, planRegionalUplands([], 96, 96, clearance, terrain, 495));
  assert.notDeepEqual(uplands, planRegionalUplands([], 96, 96, clearance, terrain, 496));
  assert.equal(uplands.length, 1);
  assert.ok(uplands[0].cells >= 60 && uplands[0].interior.length >= 40);
  assert.equal(terrain(uplands[0].anchor.x, uplands[0].anchor.y), 2);
  const painted = new Set<string>();
  for (const row of uplands[0].rows)
    for (let y = row.minY; y <= row.maxY; y += 2)
      for (let x = row.minX; x <= row.maxX; x += 2) {
        assert.ok(clearance(p(x, y)) >= 1.85 && x < 49);
        painted.add(x + "/" + y);
      }
  const level = (x: number, y: number) => painted.has(x + "/" + y) ? 2 : terrain(x, y);
  const affected = new Set<string>();
  for (let y = 0; y < 96; y += 2) for (let x = 0; x < 96; x += 2) {
    const [a, b, c, d] = [level(x, y), level(x + 2, y), level(x, y + 2), level(x + 2, y + 2)];
    assert.ok(Math.max(a, b, c, d) - Math.min(a, b, c, d) <= 1);
    assert.ok(a !== d || b !== c || a === b);
    if (a === 2 && b === 2 && c === 2 && d === 2) affected.add(x + 1 + "/" + (y + 1));
  }
  const frontier = [uplands[0].anchor];
  affected.delete(uplands[0].anchor.x + "/" + uplands[0].anchor.y);
  for (const { x, y } of frontier)
    for (const next of [p(x - 2, y), p(x + 2, y), p(x, y - 2), p(x, y + 2)])
      if (affected.delete(next.x + "/" + next.y)) frontier.push(next);
  assert.equal(affected.size, 0);
  assert.deepEqual(planRegionalUplands([], 96, 96, clearance, () => 1, 495), []);
});

test("Redstone cliff edging follows the foot of a native one-tier face", () => {
  const cliff = (x: number) => x < 50 ? 1 : 2;
  const props = redstoneCliffDressing(96, 96, cliff, 24);
  assert.ok(props.length >= 32);
  assert.deepEqual(props, redstoneCliffDressing(96, 96, cliff, 24));
  for (const prop of props) {
    assert.ok(prop.x > 44.7 && prop.x < 46.8);
    assert.ok(Math.abs(prop.rotation - Math.PI * 1.5) <= .22);
    assert.equal(prop.actor, "BrokenGroundEdging");
  }
  assert.deepEqual(redstoneCliffDressing(96, 96, x => x < 50 ? 0 : 2, 24), []);
});

test("Redstone talus follows native cliff feet with the paint and debris clear of the road", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Native cliff talus", mode: "mission", landscape: "campaign", width: 112, height: 112,
    seed: 23, decorTarget: 600, starts: ["Camp"], objective: "Station",
    zones: ["Camp", "Station"].map((id, index) => ({
      id, biome: "natural", tileSet: "Redstone", anchor: { x: .29, y: .12 + .76 * index },
    })),
    connections: [{ from: "Camp", to: "Station", kind: "road", width: 5 }],
  });
  const layout = planWorld(spec), road = layout.routes[0];
  const state = parseState(createFlatTerrain(112, 112, set, "MarSaraDirt", 4));
  editNativeGeometry(state, { op: "cliff.paint", parameters: { level: 2, cliffSet: 0 },
    area: { type: "rectangle", minX: 50, minY: 24, maxX: 90, maxY: 88 } });
  const patches = planRedstoneTalus(state, spec, layout, []);
  assert.ok(patches.length >= 3);
  assert.ok(patches.some(patch => patch.center.x < patch.cliff.x && patch.direction.x === -1));
  for (const patch of patches) {
    assert.equal(state.heights.mask(Math.round(patch.center.x), Math.round(patch.center.y)) & 255, 1);
    assert.ok(routeEdgeDistance(patch.center, road) >= 3.7);
  }
  for (const paint of redstoneTalusPaint(patches)) {
    assert.ok(paint.op === "texture.blend" && paint.area.type === "polygon");
    assert.ok(paint.area.points.every(point => routeEdgeDistance(point, road) > paint.edgeBlend!));
  }
  const stones = redstoneTalusProps(patches);
  assert.equal(stones.length, patches.length * 4);
  assert.ok(stones.every(stone => routeEdgeDistance(stone, road) > 2));
});

test("Regional road fitting reserves a contiguous massif and keeps the native gate axis", () => {
  const gate = { top: p(13, 61), center: p(17, 61), landing: p(21, 61) };
  const roads = [{ kind: "road", width: 5, points: [
    p(9, 61), gate.top, gate.center, gate.landing, p(33, 61), p(78, 61), p(103, 61),
  ] }];
  const playable = { type: "rectangle" as const, minX: 4, minY: 4, maxX: 112, maxY: 112 };
  const bases = [{ bounds: { ...playable, maxX: 15, minY: 54, maxY: 68 }, gates: [gate] }];
  const sites = [roads[0].points.at(-1)!];
  const fit = fitRegionalMassif(roads, [], playable, bases, sites, 952);
  assert.ok(fit && fit.cells >= 160 && fit.gained >= 24);
  assert.deepEqual(fit, fitRegionalMassif(roads, [], playable, bases, sites, 952));
  assert.equal(fitRegionalMassif(roads, [], playable, bases, sites, 952, 0), undefined);
  assert.deepEqual(fit.points.slice(0, 4), roads[0].points.slice(0, 4));
  assert.deepEqual(fit.points.at(-1), roads[0].points.at(-1));
  assert.ok(fit.after <= fit.before * 1.25);
  const cells = new Set<string>();
  for (const row of fit.rows) {
    for (let y = row.minY + 1; y < row.maxY; y += 2)
      for (let x = row.minX + 1; x < row.maxX; x += 2) {
        cells.add(x + "/" + y);
        for (const [dx, dy] of [[-1,-1],[-1,1],[1,-1],[1,1]])
          assert.ok(polylineDistance(p(x + dx, y + dy), fit.points) >= roads[0].width / 2 + 2);
      }
  }
  const queue = [fit.center];
  assert.ok(cells.delete(fit.center.x + "/" + fit.center.y));
  for (const { x, y } of queue)
    for (const next of [p(x - 2,y),p(x + 2,y),p(x,y - 2),p(x,y + 2)])
      if (cells.delete(next.x + "/" + next.y)) queue.push(next);
  assert.equal(queue.length, fit.cells);
  assert.equal(cells.size, 0);
});

test("Regional roads can share the final approach while keeping separate base exits", () => {
  const goal = p(94,88), gate = { top: p(84,31), center: p(80,31), landing: p(76,31) };
  const base = { x: 91, y: 27 };
  const roads = [
    { width: 5, kind: "road", points: [p(58,54),p(72,66),p(74,70),p(81,74),p(84,78),p(88,85),goal] },
    { width: 4, kind: "road", points: [base,gate.top,gate.center,gate.landing,p(76,58),p(93,58),goal] },
  ];
  const bounds = { type: "rectangle" as const, minX: 8, maxX: 112, minY: 8, maxY: 112 };
  const bases = [{ bounds: { type: "rectangle" as const, minX: 82, maxX: 102, minY: 18, maxY: 36 }, gates: [gate] }];
  const fit = fitRegionalMassif(roads, [], bounds, bases, [roads[0].points[0], goal, base], 99, 0);
  assert.ok(fit?.junction && fit.road === 1 && fit.junction.road === 0);
  assert.ok(fit.gained >= 75 && fit.cells >= 200);
  const tail = roads[0].points.slice(roads[0].points.indexOf(fit.junction.at));
  assert.ok(tail.length >= 3);
  assert.deepEqual(fit.points.slice(-tail.length), tail);
  assert.deepEqual(fit.points.slice(0,4), roads[1].points.slice(0,4));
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

test("Capture relays use only their own placed garrisons and share a single unlock", () => {
  const sites = [
    { id: "WestPost", position: p(20, 30), radius: 5, captureGarrison: true as const,
      guards: [{ objectId: 21 }, { objectId: 22 }] },
    { id: "EastPost", position: p(28, 42), radius: 5, captureGarrison: true as const,
      guards: [{ objectId: 39 }], holdSeconds: 8 },
  ];
  const requests = campaignSiteObjective(1, p(45, 55), 100, sites);
  for (const [index, site] of sites.entries()) {
    const calls = requests.find(r => r.create?.identifier === "CampaignRelay" + (index + 1))!.calls!;
    const guardConditions = calls.slice(3, 3 + site.guards.length);
    assert.deepEqual(guardConditions.map(condition => condition.args?.val1),
      site.guards.map(({ objectId }) => ({
        kind: "call", function: "UnitIsAlive", args: { u: { kind: "unit", objectId } },
      })));
    assert.ok(guardConditions.every(condition => condition.args?.val2 &&
      "value" in condition.args.val2 && condition.args.val2.value === false));
  }
  assert.throws(() => campaignSiteObjective(1, p(45, 55), 100, [{ ...sites[0], guards: [] }]),
    /WORLD_RELAY_GARRISON_DEFENDERS_MISSING/);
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

test("A regional Zerg garrison can keep its gate and have an economy", () => {
  const center = p(44, 48);
  const base = {
    id: "Nest", center, faction: "zerg", zergBase: "satellite", zergGarrison: true,
    halfWidth: 10, halfHeight: 9, minerals: 5,
  };
  const brief = {
    width: 104, height: 96, seed: 17, tileSet: "Redstone",
    roads: [{ points: [p(15, 48), center], width: 4 }],
  };
  const camp = planDefenseSkeleton(defenseBrief.parse({ ...brief, bases: [base] })).bases[0];
  const mining = planDefenseSkeleton(defenseBrief.parse({
    ...brief, bases: [{ ...base, zergEconomy: true }],
  })).bases[0];
  assert.deepEqual(mining.gates, camp.gates);
  assert.equal(camp.minerals.length, 0);
  assert.ok(mining.minerals.length >= 4);
  assert.ok(mining.workers.length >= 2);
  assert.ok(mining.garrison?.length);
  assert.equal(mining.support.filter(unit => unit.id === "VespeneGeyser" && unit.neutral).length, 1);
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
  assert.notDeepEqual(brood.bases[0].strokes, relay.bases[0].strokes);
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
