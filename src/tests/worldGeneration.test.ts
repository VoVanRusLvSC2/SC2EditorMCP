import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { compactWorkDeck } from "../modules/world/compactFacility.js";
import { planScenicBasin } from "../modules/world/scenicBasin.js";
import { facilityPerimeter } from "../modules/world/facility.js";
import { companionPoint, wallCourseHeight, wallSections } from "../modules/world/composition.js";
import { resolveWorldSpec, planWorld, routeEdgeDistance } from "../modules/world/plan.js";
import {
  campaignLandscapeEnabled,
  loadCampaignLandscape,
} from "../modules/world/missionLandscape.js";
import { compileWorldSurface } from "../modules/world/surface.js";
import { worldDecor } from "../modules/world/decor.js";
import { agriaFarmStations, agriaPlanting, farmBed, planAgriaPlots } from "../modules/world/agriaPlanting.js";
import { regionalRoadSurface } from "../modules/world/regionalRoadSurface.js";
import { regionalDepthFog, regionalLighting } from "../modules/world/regionalLighting.js";
import { areaDistance } from "../modules/terrain/geometry.js";
import { traceFacilityFloorJoints } from "../modules/world/floorJoints.js";
import { worldTerrainMinimap } from "../modules/world/minimap.js";
import { parseState } from "../modules/terrain/operations.js";
import {
  worldPathing,
  structureLayout,
  structureObjects,
  gateRequests,
  shorelineWeight,
  waterOperations,
} from "../modules/world/structures.js";
import { templeAssaultTriggers, worldTriggers } from "../modules/world/gameplay.js";
import type { DecorPalette } from "../modules/placement/decorPalette.js";
import { plannedWorkYards, workYardPaint } from "../modules/world/workYards.js";
import { planEquipment, equipmentPlanHtml } from "../modules/world/equipmentPlan.js";
import { measuredRunOffsets } from "../modules/world/linkedDecor.js";

const zones = Array.from({ length: 8 }, (_, i) => ({
  id: "Z" + i,
  biome: "engineered",
  tileSet: "Set" + i,
  anchor: { x: (i % 4) / 3, y: Math.floor(i / 4) },
}));
const spec = resolveWorldSpec({
  version: 1,
  name: "8 banks",
  width: 64,
  height: 64,
  mode: "mission",
  seed: 5,
  zones,
  connections: zones.slice(1).map((zone, i) => ({ from: zones[i].id, to: zone.id, kind: "road" })),
  starts: ["Z0"],
  objective: "Z7",
});
const banks = zones.map((z) => ({
  id: z.tileSet,
  cliffs: [],
  sourcePaths: [],
  textures: Array.from({ length: 8 }, (_, i) => z.tileSet + "_" + i),
}));

test("Port Zion plans native surface supports and mineral bases on adjacent seeds", async () => {
  const raw = JSON.parse(await readFile(new URL("../../maps/port-zion/WorldSpec.json", import.meta.url), "utf8"));
  const tile = {
    id: "PortZion", cliffs: ["PortZionCliff0", "PortZionCliff1"], sourcePaths: [],
    textures: ["ConveyorBelt", "Dirt", "DirtCracked", "Grating", "Junk", "Mesh", "Rock", "Tiles"]
      .map(texture => "PortZion" + texture),
  };
  for (const seed of [834207, 834208]) {
    const request = resolveWorldSpec({ ...raw, seed });
    const layout = planWorld(request);
    const surface = compileWorldSurface(request, layout, [tile]);
    assert.equal(surface.portSurfaceWorks.length, 9);
    assert.equal(surface.paintedTextures.length, 8);
    for (const { id, minerals } of request.portLandscape?.garrisons?.outposts ?? []) {
      const units = surface.portUnits?.filter(unit => unit.post === id) ?? [];
      assert.equal(units.filter(unit => unit.catalogId === "MineralField" && unit.owner === 0).length, minerals);
      assert.equal(units.filter(unit => unit.owner === 2).length, 13);
    }
  }
});

test("an industrial Mar Sara site shares the freight yard and approach geometry", () => {
  const siteZones = [
    { id: "Landing", artRole: "terran", anchor: { x: .16, y: .28 } },
    { id: "OreTransfer", artRole: "industrial", anchor: { x: .48, y: .43 } },
    { id: "RidgeCamp", artRole: "zerg", anchor: { x: .82, y: .72 } },
    { id: "Windbreak", artRole: "grove", anchor: { x: .26, y: .79 }, landform: "hill" },
    { id: "DryScree", anchor: { x: .79, y: .23 }, landform: "hill" },
  ].map(zone => ({ biome: "natural", tileSet: "MarSara", landform: "plain", ...zone }));
  for (const seed of [761201, 761202]) {
    const layout = planWorld(resolveWorldSpec({
      version: 1, name: "Industrial road test", mode: "mission", landscape: "campaign",
      seed, width: 112, height: 96, zones: siteZones, starts: ["Landing"], objective: "RidgeCamp",
      connections: [
        { from: "Landing", to: "OreTransfer", kind: "road", width: 7 },
        { from: "OreTransfer", to: "RidgeCamp", kind: "road", width: 6 },
        { from: "OreTransfer", to: "Windbreak", kind: "road", width: 4 },
        { from: "Landing", to: "DryScree", kind: "road", width: 4 },
      ],
    }));
    const yards = plannedWorkYards(layout);
    assert.equal(yards.length, 1);
    const [yard] = yards;
    const street = layout.routes.find(route => yard.street === route.from + "/" + route.to)!;
    assert.ok(routeEdgeDistance(yard.approach.points[0], street) < -1);
    assert.ok(areaDistance(yard.floor, yard.approach.points[1]) > 1);
    assert.ok(yard.props.every(prop => areaDistance(yard.approach, prop) < 0));
    assert.equal(yard.props[0].actor, "TRaynor02Crane");
    assert.deepEqual(workYardPaint(yard, "MarSara").flatMap(op => "texture" in op ? [op.texture] : []),
      ["MarSaraDirtCracked", "MarSaraDirt", "MarSaraConcrete", "MarSaraPanels"]);
  }
});

test("regional decor density scales by full terrain area and survives plan readback", () => {
  const input = {
    ...spec,
    width: 96,
    height: 112,
    landscape: "campaign",
    zones: spec.zones.map((zone) => ({ ...zone, tileSet: "Agria" })),
    referenceDensity: { width: 152, height: 200, doodads: 2504 },
    playableBounds: { left: 8, bottom: 8, right: 88, top: 104 },
  };
  const resolved = resolveWorldSpec(input);
  assert.equal(resolved.decorTarget, 886);
  const serialized = JSON.stringify(resolved);
  assert.equal(JSON.stringify(resolveWorldSpec(JSON.parse(serialized))), serialized);
  assert.equal(resolveWorldSpec({ ...input, width: 152, height: 200 }).decorTarget, 2504);
  assert.throws(() => resolveWorldSpec({ ...input, decorTarget: 887 }), /WORLD_REFERENCE_DECOR_TARGET_CONFLICT/);
  assert.throws(() => resolveWorldSpec({ ...input, referenceDensity: { ...input.referenceDensity, doodads: 1 } }),
    /WORLD_REFERENCE_DECOR_TARGET_OUT_OF_RANGE/);
  assert.throws(() => resolveWorldSpec({ ...input, zones: spec.zones }), /WORLD_DECOR_TARGET_REQUIRES_REGIONAL_CAMPAIGN/);
});

test("Agria farms fit playable land beside the reserved road and keep their heading", () => {
  const input = resolveWorldSpec({
    version: 1, name: "Harvest road", mode: "mission", landscape: "campaign",
    width: 128, height: 96, seed: 46, decorTarget: 600,
    playableBounds: { left: 10, bottom: 10, right: 118, top: 86 },
    zones: [
      { id: "Start", anchor: { x: .15, y: .5 } },
      { id: "Harvest", anchor: { x: .5, y: .5 }, farmPlot: { radius: 8 } },
      { id: "Goal", anchor: { x: .85, y: .5 } },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria", landform: "plain" })),
    starts: ["Start"], objective: "Goal",
    connections: [
      { from: "Start", to: "Harvest", kind: "road", width: 6 },
      { from: "Harvest", to: "Goal", kind: "road", width: 6 },
    ],
  });
  const layout = planWorld(input);
  const plots = layout.farmPlots!;
  assert.equal(plots.length, 1);
  const [{ center, radius, facing, zone }] = plots;
  assert.equal(zone, "Harvest");
  assert.equal(facing, 0);
  assert.ok(Math.min(...layout.routes.map(route => routeEdgeDistance(center, route))) >= radius + 2);
  assert.ok(center.x - radius >= 10 && center.x + radius <= 118);
  assert.ok(center.y - radius >= 10 && center.y + radius <= 86);
  assert.deepEqual(planWorld(input).farmPlots, plots);
  const cramped = { ...input, playableBounds: { left: 10, bottom: 32, right: 118, top: 62 } };
  assert.throws(() => planWorld(cramped), /WORLD_AGRIA_CROP_PLOTS_NO_CLEAR_LAND/);
});

test("Fortified Agria reserves several road-fed fields and keeps the crop rows inside the beds", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Regional fields", mode: "mission", landscape: "campaign", fortifiedBases: true,
    width: 160, height: 144, seed: 224, decorTarget: 1600,
    starts: ["Depot"], objective: "Barn",
    zones: [
      { id: "Depot", anchor: { x: .18, y: .35 }, artRole: "terran" },
      { id: "Orchard", anchor: { x: .45, y: .65 } },
      { id: "Barn", anchor: { x: .82, y: .52 }, artRole: "zerg", zergBase: "satellite" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria", landform: "plain" })),
    connections: [
      { from: "Depot", to: "Orchard", kind: "road", width: 5 },
      { from: "Orchard", to: "Barn", kind: "road", width: 5 },
    ],
    pools: [{ x: 95, y: 32, radiusX: 8, radiusY: 6 }],
  });
  const layout = planWorld(spec);
  const fields = layout.farmPlots ?? [];
  assert.ok(fields.length >= 3);
  assert.deepEqual(planWorld(spec).farmPlots, fields);
  assert.equal(planWorld(spec, false).farmPlots, undefined);
  const crops = agriaPlanting(spec, layout, spec.seed).filter(plant => plant.role === "agria-crop");
  for (const field of fields) {
    const road = layout.routes.find(r => field.access?.road[0] === r.from && field.access.road[1] === r.to)!;
    assert.ok(routeEdgeDistance(field.center, road) > field.radius + 1.5);
    assert.ok(routeEdgeDistance(field.access!.from, road) < 0);
    assert.ok(areaDistance(farmBed(field), field.access!.entrance) >= 0);
    assert.ok(crops.filter(plant => areaDistance(farmBed(field), plant) >= 0).length >= 20);
  }
  assert.ok(crops.every(plant => fields.some(field => areaDistance(farmBed(field), plant) >= 0)));
});

test("Compact Agria fits small crop parcels where full fields would fill the road shoulder", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Narrow farmland", mode: "mission", landscape: "campaign", width: 112, height: 112,
    seed: 1, decorTarget: 1186, starts: ["Farm"], objective: "Mill",
    playableBounds: { left: 8, bottom: 8, right: 104, top: 104 },
    zones: ["Farm", "Mill"].map((id, index) => ({
      id, biome: "natural", tileSet: "Agria", anchor: { x: .5, y: .15 + index * .7 },
    })),
    connections: [{ from: "Farm", to: "Mill", kind: "road", width: 5 }],
  });
  const layout = planWorld(spec);
  const road = layout.routes[0];
  const barriers = [49,75].map((edge, index) => ({
    type: "rectangle" as const, minX: index ? edge : 0, minY: 0,
    maxX: index ? 112 : edge, maxY: 112,
  }));
  const fields = planAgriaPlots(spec, layout.zones, layout.blocks, layout.routes, [], barriers, true);
  assert.ok(fields.length >= 2);
  for (const field of fields) {
    assert.ok(field.rows && field.radius < 5 && field.center.x > 60);
    assert.ok(routeEdgeDistance(field.center, road) >= field.radius + 2);
    assert.ok(field.access && routeEdgeDistance(field.access.from, road) < 0);
    assert.ok(areaDistance(farmBed(field), field.access.entrance) > 0);
  }
  const stations = agriaFarmStations(fields);
  assert.equal(stations.length, fields.length);
  for (const [index, placements] of stations.entries())
    assert.ok(placements.some(point => routeEdgeDistance(point, road) > 2 &&
      areaDistance(farmBed(fields[index]), point) < -1));
});

test("Agria uses the row footprint on narrow 88-wide farm verges", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Farm verge", mode: "mission", landscape: "campaign",
    width: 88, height: 88, seed: 1, decorTarget: 638, starts: ["Depot"], objective: "Mill",
    playableBounds: { left: 8, bottom: 8, right: 80, top: 80 },
    zones: ["Depot", "Mill"].map((id, index) => ({
      id, biome: "natural", tileSet: "Agria", anchor: { x: .5, y: .15 + index * .7 },
    })),
    connections: [{ from: "Depot", to: "Mill", kind: "road", width: 5 }],
  });
  const layout = planWorld(spec);
  const road = layout.routes[0];
  const barriers = [
    { type: "rectangle" as const, minX: 0, maxX: 39, minY: 0, maxY: 88 },
    { type: "rectangle" as const, minX: 58, maxX: 88, minY: 0, maxY: 88 },
  ];
  const planFields = () => planAgriaPlots(spec, layout.zones, layout.blocks, layout.routes, [], barriers, true);
  const fields = planFields();
  assert.ok(fields.length > 0);
  assert.deepEqual(planFields(), fields);
  for (const field of fields) {
    const { bed, access } = field;
    assert.ok(bed && access);
    assert.ok(routeEdgeDistance(field.center, road) < field.radius + 2);
    assert.ok(routeEdgeDistance(access.from, road) < 0);
    assert.ok(areaDistance(bed, access.entrance) > 0);
    assert.ok(bed.points.every(point => routeEdgeDistance(point, road) >= 1.5 &&
      barriers.every(barrier => areaDistance(barrier, point) < -3.5)));
  }
});

test("Agria ground and trail paint cross natural ownership boundaries continuously", () => {
  const input = resolveWorldSpec({
    version: 1, name: "Grass transition", mode: "mission", landscape: "campaign",
    width: 96, height: 64, seed: 31, starts: ["West"], objective: "East",
    zones: [
      { id: "West", anchor: { x: .2, y: .5 },
        materials: { ground: "AgriaGrassGreen", road: "AgriaDirt", scatter: ["AgriaGrassGreen"] } },
      { id: "East", anchor: { x: .8, y: .5 },
        materials: { ground: "AgriaGrassYellow", road: "AgriaDirtRough", scatter: ["AgriaGrassYellow"] } },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria", landform: "plain" })),
    connections: [{ from: "West", to: "East", kind: "road", width: 6 }],
  });
  const layout = planWorld(input);
  const agria = { id: "Agria", cliffs: [], sourcePaths: [],
    textures: ["AgriaGrassGreen", "AgriaGrassYellow", "AgriaDirt", "AgriaDirtRough"] };
  const soft = compileWorldSurface(input, layout, [agria]);
  const hard = compileWorldSurface({ ...input, landscape: "custom" }, layout, [agria]);
  const masks = parseState(soft.files).masks!;
  const control = parseState(hard.files).masks!;
  const boundaryX = layout.blocks.slice(3 * 12, 4 * 12).findIndex(zone => zone === 1) * 64;
  assert.ok(boundaryX > 0);
  const seam = (field: typeof masks, y: number) => {
    const a = field.weights(boundaryX - 1, y), b = field.weights(boundaryX, y);
    assert.equal(b.reduce((sum, weight) => sum + weight, 0), 15);
    return a.reduce((sum, weight, slot) => sum + Math.abs(weight - b[slot]), 0);
  };
  assert.equal(seam(control, 24 * 8 + 4), 30);
  assert.ok(seam(masks, 24 * 8 + 4) <= 2);
  assert.ok(seam(masks, 32 * 8 + 4) <= 2);
  const road = masks.weights(boundaryX, 32 * 8 + 4);
  assert.equal(road[2] + road[3], 15);
  for (const file of ["t3HeightMap", "t3SyncCliffLevel", "t3CellFlags"])
    assert.deepEqual(soft.files.get(file), hard.files.get(file));
});

test("Regional road wear follows the route and fades before junctions and beyond the shoulder", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Worn road", mode: "mission", landscape: "campaign", fortifiedBases: true,
    width: 128, height: 96, seed: 8, starts: ["Depot"], objective: "Nest",
    zones: [
      { id: "Depot", anchor: { x: .2, y: .5 }, artRole: "terran" },
      { id: "Nest", anchor: { x: .8, y: .5 }, artRole: "zerg" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria", landform: "plain" })),
    connections: [{ from: "Depot", to: "Nest", kind: "road" }],
  });
  const paint = regionalRoadSurface(spec, ["AgriaDirt", "AgriaRock", "AgriaGrassYellow"])!;
  const route = { halfWidth: 2, along: 24, through: true, fromJunction: 24 };
  const track = paint.sample(40, 36, -1.08, route);
  const center = paint.sample(40, 36, -2, route);
  assert.ok(track.worn > center.worn + .2);
  assert.equal(paint.sample(40, 36, -1.08, { ...route, fromJunction: 0 }).worn, center.worn);
  assert.ok(paint.sample(40, 36, 1.7, route).shoulder >
    paint.sample(40, 36, 1.7, { ...route, through: false }).shoulder);
  const beyond = paint.sample(40, 36, 4, route);
  assert.equal(beyond.shoulder, 0);
  assert.equal(beyond.body, 0);
});

test("Fortified woodland and volcanic campaigns choose distinct map-local light presets", () => {
  const make = (tileSet: string) => resolveWorldSpec({
    version: 1, name: "Regional lighting", mode: "mission", landscape: "campaign", fortifiedBases: true,
    width: 128, height: 96, seed: 15, starts: ["Depot"], objective: "Nest",
    zones: [
      { id: "Depot", anchor: { x: .2, y: .5 }, artRole: "terran" },
      { id: "Nest", anchor: { x: .8, y: .5 }, artRole: "zerg" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet, landform: "plain" })),
    connections: [{ from: "Depot", to: "Nest", kind: "road" }],
  });
  const agria = make("Agria");
  const redstone = make("Redstone");
  const daylight = regionalLighting(agria)!;
  const volcanic = regionalLighting(redstone)!;
  assert.equal(daylight.op, "lighting.preset");
  assert.equal(volcanic.op, "lighting.preset");
  assert.equal(daylight.parent, "Agria");
  assert.equal(volcanic.parent, "Redstone");
  assert.notEqual(daylight.id, volcanic.id);
  assert.ok(volcanic.whitePoint! > daylight.whitePoint!);
  assert.deepEqual(regionalDepthFog(daylight.parent!), {
    color: [255, 22, 43, 47], density: .06, falloff: .17, startHeight: -.9,
  });
  assert.deepEqual(regionalDepthFog(volcanic.parent!), {
    color: [255, 170, 21, 0], density: .044, falloff: .22, startHeight: -1.05,
  });
  assert.equal(regionalLighting({ ...agria, fortifiedBases: undefined }), undefined);
  assert.equal(regionalLighting({ ...redstone, landscape: "custom" }), undefined);
});

test("Redstone blends outdoor materials and keeps an authored industrial pad local", () => {
  const input = resolveWorldSpec({
    version: 1, name: "Canyon yard", mode: "mission", landscape: "campaign",
    width: 96, height: 64, seed: 31, starts: ["West"], objective: "East",
    zones: [
      { id: "West", anchor: { x: .2, y: .5 },
        materials: { ground: "RedstoneRockyDirt", road: "RedstoneDirt", scatter: ["RedstoneRockyDirt"] } },
      { id: "East", anchor: { x: .8, y: .5 },
        materials: { ground: "RedstoneRock", road: "RedstoneDirt", scatter: ["RedstoneRock"] },
        composition: { pockets: [{ center: { x: 71, y: 45 }, radius: 6, paint: true, material: "RedstonePanels" }] } },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Redstone", landform: "plain" })),
    connections: [{ from: "West", to: "East", kind: "road", width: 6 }],
  });
  const layout = planWorld(input);
  const set = { id: "Redstone", cliffs: [], sourcePaths: [],
    textures: ["RedstoneRockyDirt", "RedstoneRock", "RedstoneDirt", "RedstonePanels"] };
  const { files, redstoneGroundTexels } = compileWorldSurface(input, layout, [set]);
  assert.equal(redstoneGroundTexels, input.width * input.height * 64);
  const masks = parseState(files).masks!;
  const boundary = layout.blocks.slice(3 * 12, 4 * 12).findIndex(zone => zone === 1) * 64;
  assert.ok(boundary > 0);
  const y = 24 * 8 + 4;
  assert.ok(Math.abs(masks.get(boundary - 1, y, 0) - masks.get(boundary, y, 0)) <= 1);
  assert.equal(masks.get(71 * 8, 45 * 8, 3), 14);
  assert.equal(masks.get(71 * 8, 37 * 8, 3), 0);
  assert.equal(masks.get(71 * 8, 32 * 8, 2), 15);
});

test("world minimap letterboxes terrain and marks the northern lava basin without unit markers", () => {
  const mini = resolveWorldSpec({
    version: 1, name: "Northern lava", width: 64, height: 96, seed: 3,
    mode: "mission", landscape: "campaign", starts: ["Start"], objective: "Goal",
    zones: [
      { id: "Start", anchor: { x: .3, y: .24 } },
      { id: "Goal", anchor: { x: .7, y: .26 } },
    ].map(zone => ({ ...zone, tileSet: "Redstone", biome: "natural", landform: "plain" })),
    connections: [{ from: "Start", to: "Goal", kind: "road" }],
    pools: [{ x: 30, y: 70, radiusX: 7, radiusY: 8 }],
  });
  const plan = planWorld(mini);
  const terrain = { id: "Redstone", cliffs: [], sourcePaths: [], textures: ["RedstoneDirt"] };
  const structures = structureLayout(mini, plan);
  const state = parseState(compileWorldSurface(mini, plan, [terrain], undefined, structures).files);
  const tga = worldTerrainMinimap(state, structures, true, 96);
  const pixel = (x: number, y: number) => [...tga.subarray(18 + (y * 96 + x) * 3, 21 + (y * 96 + x) * 3)];
  assert.equal(tga.readUInt16LE(12), 96);
  assert.deepEqual(pixel(2, 43), [0, 0, 0]);
  assert.deepEqual(pixel(46, 25), [38, 104, 225]);
  assert.notDeepEqual(pixel(46, 70), pixel(46, 25));
  assert.deepEqual(worldTerrainMinimap(state, structures, true, 96), tga);
});

test("all 64 materials are painted; native RTXT stores local layer and bank separately", () => {
  const layout = planWorld(spec);
  const first = compileWorldSurface(spec, layout, banks);
  assert.equal(first.paintedTextures.length, 64);
  const state = parseState(first.files),
    sync = state.syncTextures!;
  const used = new Set<string>();
  const observed = banks.map((set) => set.textures.map(() => 0));
  const blockCounts = banks.map(() => 0);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const off = sync.dataOffset + (y * 64 + x) * 8;
      const bank = sync.bytes.readUInt32LE(off + 4),
        layer = sync.bytes.readUInt32LE(off);
      assert.equal(bank, state.descriptor.blockSet(x, y));
      if (x % 8 === 0 && y % 8 === 0) blockCounts[bank]++;
      for (let dy = 0; dy < 8; dy++)
        for (let dx = 0; dx < 8; dx++)
          for (let slot = 0; slot < 8; slot++)
            observed[bank][slot] += state.masks!.get(x * 8 + dx, y * 8 + dy, slot);
      assert.ok(layer < 8);
      const weights = state.masks!.weights(x * 8 + 4, y * 8 + 4);
      assert.equal(
        weights.reduce((n, w) => n + w, 0),
        15,
      );
      weights.forEach((w, i) => {
        if (w) used.add(sync.names[8 * bank + i]);
      });
    }
  assert.equal(used.size, 64);
  assert.deepEqual(
    first.textureBanks,
    banks.map((set, bank) => ({
      bank,
      tileSet: set.id,
      blockCount: blockCounts[bank],
      layers: set.textures.map((id, slot) => ({ slot, id, maskWeight: observed[bank][slot] })),
    })),
  );
  assert.deepEqual(first.files, compileWorldSurface(spec, layout, banks).files);
  sync.set(0, 0, 63);
  assert.equal(sync.bytes.readUInt32LE(sync.dataOffset), 7);
  assert.equal(sync.bytes.readUInt32LE(sync.dataOffset + 4), 7);
});
test("route reservations, budgets and invalid disconnected plans", () => {
  assert.throws(() => planWorld({ ...spec, connections: [] }), /DISCONNECTED/);
  assert.throws(() => planWorld({ ...spec, zones: [...spec.zones, spec.zones[0]] }), /DUPLICATE/);
  assert.throws(
    () =>
      planWorld({
        ...spec,
        zones: spec.zones.map((z, i) =>
          i === 0 ? { ...z, areaBlocks: { min: 99, max: 101 } } : z,
        ),
      }),
    /AREA_UNSATISFIED/,
  );
  const changes = spec.zones.map((z) => ({ ...z, density: 0.99 }));
  assert.deepEqual(planWorld(spec).blocks, planWorld({ ...spec, zones: changes }).blocks);
});
test("authored natural landforms preserve the route and choose the correct native levels", async () => {
  const set = { ...banks[0], id: "BelShir", cliffs: ["BelShirCliff0"] };
  for (const form of ["plain", "hill", "basin", "ravine", "massif"] as const) {
    const request = resolveWorldSpec({
      version: 1, name: form, width: 64, height: 64, mode: "mission", seed: 2017,
      landscape: "campaign",
      zones: [
        { id: "Land", biome: "natural", tileSet: set.id, anchor: { x: 0.5, y: 0.1 }, landform: form, relief: 0 },
        { id: "Arrival", biome: "natural", tileSet: set.id, anchor: { x: 0.5, y: 0.9 }, landform: "plain" },
      ],
      connections: [{ from: "Arrival", to: "Land", kind: "road", width: 5 }],
      starts: ["Arrival"], objective: "Land",
    });
    const layout = planWorld(request);
    const campaign = (await loadCampaignLandscape(request, layout, [set]))!;
    const state = parseState(compileWorldSurface(request, layout, [set], campaign).files);
    const feature = campaign.features[0];
    assert.ok(Math.abs(state.heights.z(32, 32) - 4) < 0.001, form);
    if (form === "plain") {
      assert.equal(campaign.features.length, 0);
      assert.equal(state.descriptor.parsed.nodes.filter(node => node.tag === "cc").length, 0);
      continue;
    }
    assert.equal(feature.form, form);
    const level = state.heights.mask(feature.x, feature.y) & 255;
    assert.equal(level, form === "ravine" ? 0 : form === "massif" ? 3 : 1);
    if (form === "hill") assert.ok(state.heights.z(feature.x, feature.y) > 6);
    if (form === "basin") assert.ok(state.heights.z(feature.x, feature.y) < 2);
  }
});
test("mission landmarks resolve separately from rooms and reject anchors outside the map", () => {
  const enriched = resolveWorldSpec({
    ...spec,
    zones: spec.zones.map((zone, i) =>
      i === 0 ? { ...zone, landmark: { actor: "TalDarimTower", offset: { x: 5, y: 7 } } } : zone,
    ),
  });
  const layout = planWorld(enriched);
  const { landmarks, chambers } = structureLayout(enriched, layout);
  assert.deepEqual(landmarks, [{ actor: "TalDarimTower", x: 15, y: 17 }]);
  assert.deepEqual(chambers, []);
  const unsafe = {
    ...enriched,
    zones: enriched.zones.map((zone, i) =>
      i === 0 ? { ...zone, landmark: { actor: "TalDarimTower", offset: { x: -10, y: 0 } } } : zone,
    ),
  };
  assert.throws(() => planWorld(unsafe), /WORLD_MISSION_LANDMARK_OUT_OF_BOUNDS/);
});
test("a continuous ground field carries a trail across a yard zone and keeps the pad distinct", () => {
  const set = banks[0];
  const [ground, road, scatter, pad] = set.textures;
  const materials = { ground, road, scatter: [scatter], continuousGround: true as const };
  const request = resolveWorldSpec({
    version: 1, name: "Wash and yard", mode: "mission", width: 64, height: 64, seed: 800,
    zones: [
      { id: "Wash", biome: "natural", tileSet: set.id, anchor: { x: 0.5, y: 0.1 }, materials },
      { id: "Yard", biome: "engineered", tileSet: set.id, anchor: { x: 0.5, y: 0.9 }, materials,
        composition: { pockets: [{ center: { x: 40, y: 53 }, radius: 4 }],
          pavingRadius: 10, pavingTexture: pad } },
    ],
    connections: [{ from: "Wash", to: "Yard", kind: "road", width: 5 }],
    starts: ["Wash"], objective: "Yard",
  });
  const layout = planWorld(request);
  const { masks } = parseState(compileWorldSurface(request, layout, [set]).files);
  for (let y = 25; y < 48; ++y)
    assert.equal(masks!.get(32 * 8, y * 8, 1), 15, `trail at y=${y}`);
  assert.equal(masks!.get(37 * 8, 52 * 8, 3), 15);
});
test("operational court finishes stay local over an unbroken ground material", () => {
  const set = banks[0];
  const [ground, road, finish] = set.textures;
  const request = resolveWorldSpec({
    version: 1, name: "Working apron", mode: "mission", landscape: "custom", width: 64, height: 64, seed: 863105,
    zones: [{ id: "Entry", anchor: { x: 0, y: .5 } }, { id: "Works", anchor: { x: 1, y: .5 } }].map(zone =>
      ({ ...zone, tileSet: set.id, biome: "engineered", materials: { ground, road } })),
    starts: ["Entry"], objective: "Works", connections: [{ from: "Entry", to: "Works", kind: "road", width: 5 }],
    siteContours: [{ id: "Apron", zone: "Works", purpose: "Receiving floor", material: finish,
      points: [{ x: 44, y: 29 }, { x: 56, y: 29 }, { x: 56, y: 44 }, { x: 44, y: 44 }] }],
    architecture: { goal: "Reach the apron", phases: [{ id: "Arrival", goal: "Access", front: "Works", changes: [] }],
      sites: {}, variation: { fixed: ["Court"], variable: [] },
      courts: [{ id: "Yard", site: "Works", footprint: "Apron", purpose: "Unload freight",
        approaches: [{ id: "Entry", purpose: "Vehicle access", profiles: ["vehicle"], width: 5,
          points: [{ x: 39, y: 32 }, { x: 51, y: 32 }] }] }],
    },
  });
  const layout = planWorld(request);
  const { masks } = parseState(compileWorldSurface(request, layout, [set]).files);
  for (let x = 45; x <= 60; x++) for (let y = 8; y <= 20; y++)
    assert.equal(masks!.get(x * 8 + 4, y * 8 + 4, 0), 15, `ground at ${x},${y}`);
  assert.ok(masks!.get(51 * 8 + 4, 39 * 8 + 4, 2) > 10);
  assert.equal(masks!.get(37 * 8 + 4, 32 * 8 + 4, 1), 15);
});
test("route markings follow each turn, the authored material and the final surface", async () => {
  const set = banks[0];
  const request = resolveWorldSpec({
    version: 1, name: "Marked turn", mode: "mission", width: 64, height: 64, seed: 4,
    zones: [
      { id: "Entry", biome: "natural", tileSet: set.id, anchor: { x: 0, y: 0 },
        relief: 0, materials: { ground: set.textures[0], road: set.textures[1] } },
      { id: "Yard", biome: "natural", tileSet: set.id, anchor: { x: 0.5, y: 0.5 },
        relief: 0, materials: { ground: set.textures[0], road: set.textures[1] } },
    ],
    starts: ["Entry"], objective: "Yard",
    connections: [{ from: "Entry", to: "Yard", kind: "road", waypoints: [{ x: 32, y: 10 }],
      markings: [{ variation: 3, material: set.textures[1], start: 0.1, end: 0.88, spacing: 5 }] }],
  });
  const layout = planWorld(request);
  const surface = parseState(compileWorldSurface(request, layout, [set]).files);
  const palette = {
    resolveAsset: async (id: string) => ({ actor: { id } }),
  } as unknown as DecorPalette;
  const result = await worldDecor(request, layout, structureLayout(request, layout), palette, surface);
  assert.ok(result.placements.some(o => o.rotation === 0));
  assert.ok(result.placements.some(o => Math.abs(o.rotation! - Math.PI / 2) < 1e-9));
  assert.ok(result.placements.every(o => o.kind === "Doodad" && o.variation === 3 &&
    Math.abs(o.position.z - 4.015) < 0.001));
  layout.routes[0].markings![0].material = set.textures[7];
  await assert.rejects(worldDecor(request, layout, structureLayout(request, layout), palette, surface),
    /WORLD_MARKING_RUN_HAS_NO_SUPPORT/);
});
test("decor pockets use the requested material and common heading", async () => {
  const set = banks[0];
  const pocket = {
    center: { x: 16, y: 25 }, radius: 5, actors: ["TestProp"],
    material: set.textures[0], facing: 135,
  };
  const request = resolveWorldSpec({
    version: 1, name: "Service pocket", mode: "mission", width: 64, height: 64, seed: 4,
    zones: [
      { id: "Entry", biome: "natural", tileSet: set.id, anchor: { x: 0, y: 0 },
        relief: 0, distinctActors: 1, materials: { ground: set.textures[0], continuousGround: true },
        composition: { pockets: [pocket] } },
      { id: "Yard", biome: "natural", tileSet: set.id, anchor: { x: 1, y: 1 }, relief: 0 },
    ],
    starts: ["Entry"], objective: "Yard",
    connections: [{ from: "Entry", to: "Yard", kind: "road", waypoints: [{ x: 36, y: 10 }] }],
  });
  const layout = planWorld(request);
  const surface = parseState(compileWorldSurface(request, layout, [set]).files);
  const palette = {
    resolve: async ({ id }: { id: string }) => ({
      actor: { id }, variants: [], measured: { measurement: {
        dimensions: { width: 1, depth: 1, height: 1 },
        bounds: { min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] },
      } },
    }),
  } as unknown as DecorPalette;
  const structures = structureLayout(request, layout);
  const result = await worldDecor(request, layout, structures, palette, surface);
  assert.ok(result.placements.length > 0);
  for (const placement of result.placements) {
    assert.ok(Math.abs(placement.rotation! - Math.PI * 0.75) < 1e-9);
    const weights = surface.masks!.weights(Math.floor(placement.position.x * 8), Math.floor(placement.position.y * 8));
    assert.equal(weights.indexOf(Math.max(...weights)), 0);
  }
  // This fixture supplies the resolved action disc directly to the decoration pass.
  const scene = { ...request, architecture: {
    sites: { Entry: { actionArea: { x: 16, y: 25, radius: 4 } } },
  } } as unknown as typeof request;
  const clusters = layout.zones[0].composition!.pockets;
  for (const y of [16, 34]) {
    clusters.push({ center: { x: 16, y }, radius: 3, actors: ["TestProp"], understory: true });
  }
  const dressed = await worldDecor(scene, layout, structures, palette, surface);
  assert.deepEqual(dressed.placements.slice(0, result.placements.length), result.placements);
  const added = dressed.placements.slice(result.placements.length);
  for (const { center } of clusters.slice(1)) {
    assert.ok(added.some(({ position }) => Math.hypot(position.x - center.x, position.y - center.y) < 3));
  }
  clusters.push({ ...clusters[1], center: { x: 16, y: 25 } });
  await assert.rejects(worldDecor(scene, layout, structures, palette, surface), /WORLD_UNDERSTORY_NO_SUPPORT/);
  clusters.length = 1;
  layout.zones[0].composition!.pockets[0].material = "AbsentMaterial";
  await assert.rejects(worldDecor(request, layout, structures, palette, surface), /WORLD_DECOR_QUOTA/);
});
test("equipment runs align rotated asymmetrical bounds and preserve the first pivot", () => {
  const parts = [
    { min: [-2,-1,0], max: [3,3,2], member: { rotationOffset: 0 } },
    { min: [-3,-0.25,0], max: [3,0.75,1], member: { rotationOffset: 90 } },
    { min: [-1,0,0], max: [1,1,1], member: { rotationOffset: 0 } },
  ];
  const [first, second, third] = measuredRunOffsets(parts, 0.25);
  assert.deepEqual(first, { forward: 0, left: 0 });
  assert.ok(Math.abs(second.forward - 4) < 1e-8 && Math.abs(second.left - 1) < 1e-8);
  assert.ok(Math.abs(third.forward - 5.5) < 1e-8 && third.left === 0.5);
  assert.ok(Math.abs(measuredRunOffsets(parts, 0)[2].forward - 5) < 1e-8);
});

test("linked decor groups keep their ordered relationships beside an unpainted passage", async () => {
  const set = banks[0];
  const group = (id: string, target: string, side: "front" | "left", distance: number, count = 1) => ({
    id, formation: "grid", material: set.textures[0],
    placement: { kind: "relative", target, side, distance, facing: "toward" },
    members: [{ actor: id + "Prop", count }], tolerance: 0,
  });
  const request = resolveWorldSpec({
    version: 1, name: "Ore apron", mode: "mission", width: 64, height: 64, seed: 12,
    zones: [
      { id: "Entry", biome: "natural", tileSet: set.id, anchor: { x: 0, y: 0 }, relief: 0,
        materials: { ground: set.textures[0], road: set.textures[1], scatter: [set.textures[0]], continuousGround: true } },
      { id: "Yard", biome: "natural", tileSet: set.id, anchor: { x: 38 / 44, y: 38 / 44 }, relief: 0,
        materials: { ground: set.textures[0], road: set.textures[1], scatter: [set.textures[0]], continuousGround: true },
        decorGroups: [
          group("Cargo", "Loading", "left", 7, 4), group("Loading", "Crane", "front", 10),
          { id: "Crane", placement: { kind: "anchor", heading: 0, offset: { x: -19, y: 1 } },
            members: [{ actor: "CraneProp" }], tolerance: 0 },
        ] },
    ],
    starts: ["Entry"], objective: "Yard",
    connections: [{ from: "Entry", to: "Yard", kind: "passage", width: 4,
      waypoints: [{ x: 53, y: 10 }, { x: 53, y: 42 }] }],
  });
  const layout = planWorld(request);
  const compiled = compileWorldSurface(request, layout, [set]);
  assert.ok(!compiled.paintedTextures.includes(set.textures[1]));
  assert.ok(routeEdgeDistance({ x: 32, y: 10 }, layout.routes[0]) < 0);
  const surface = parseState(compiled.files);
  const palette = { resolve: async ({ id }: { id: string }) => ({
    actor: { id }, variants: [], measured: { measurement: {
      dimensions: { width: 1, depth: 1, height: 1 },
      bounds: { min: [-0.5, -0.5, 0], max: [0.5, 0.5, 1] },
    } },
  }) } as unknown as DecorPalette;
  const structures = structureLayout(request, layout);
  const result = await worldDecor(request, layout, structures, palette, surface);
  assert.deepEqual(result.decorGroups.map(({ id, count }) => [id, count]), [["Crane", 1], ["Loading", 1], ["Cargo", 4]]);
  assert.deepEqual(result.decorGroups.map(({ center }) => [Math.round(center.x), Math.round(center.y)]),
    [[29, 49], [39, 49], [39, 42]]);
  assert.equal(result.decorGroups[1].heading, 180);
  const district = planEquipment(layout, structures);
  assert.deepEqual(district.map(d => d.zone), ["Yard"]);
  assert.deepEqual(district[0].groups.map(g => g.anchor), result.decorGroups.map(g => g.center));
  assert.deepEqual(district[0].groups.map(g => g.headingDegrees), result.decorGroups.map(g => g.heading));
  const sheet = equipmentPlanHtml("Ore & scrap", district);
  assert.match(sheet, /Ore &amp; scrap/);
  assert.match(sheet, /7 кл. слева от Loading/);
  assert.equal(result.decorGroups[2].relation?.actualDistance, 7);
  assert.ok(result.placements.every(o => Math.abs(o.position.z - 4) < 0.001));
  await assert.rejects(worldDecor(request, layout, structures, palette, surface, undefined, [],
    [{ x: 29, y: 49, radius: 1 }]), /WORLD_DECOR_GROUP_NO_CLEARANCE: Crane/);
  const refined = structuredClone(request);
  const extra = refined.zones[1].decorGroups!;
  extra[0].afterDressing = true;
  assert.throws(() => planWorld(refined), /WORLD_DECOR_GROUP_PHASE: Cargo/);
  delete extra[0].afterDressing;
  const accent = { ...extra[2], afterDressing: true as const, id: "Accent" };
  extra.push(accent);
  await assert.rejects(worldDecor(refined, planWorld(refined), structures, palette, surface),
    /WORLD_DECOR_GROUP_NO_CLEARANCE: Accent/);
  accent.placement = { kind: "anchor", heading: 0, offset: { x: -18, y: 7 } };
  const changed = await worldDecor(refined, planWorld(refined), structures, palette, surface);
  assert.deepEqual(changed.placements.slice(0, -1), result.placements);
  assert.equal(changed.decorGroups.at(-1)?.id, "Accent");
  const reversed = structuredClone(request);
  const groups = reversed.zones[1].decorGroups!;
  assert.equal(groups[1].placement.kind, "relative");
  if (groups[1].placement.kind === "relative") groups[1].placement.target = "Cargo";
  assert.throws(() => planWorld(reversed), /WORLD_DECOR_GROUP_CYCLE/);
});

test("mission art plans vary trail width, blend both shores and keep a gap between cliff runs", () => {
  const mission = resolveWorldSpec({
    ...spec,
    width: 96,
    height: 96,
    zones: [
      { id: "Forest", biome: "natural", tileSet: "BelShir", anchor: { x: 0.5, y: 0 } },
      {
        id: "Court",
        biome: "engineered",
        tileSet: "Slayn",
        anchor: { x: 0.5, y: 0.82 },
        composition: {
          pockets: [{ center: { x: 64, y: 70 }, radius: 8 }],
          edges: [
            {
              actor: "Slayn_RockCliffTall",
              spacing: 4,
              height: 4,
              depth: 3,
              ledge: 6,
              points: [
                { x: 8, y: 56 },
                { x: 32, y: 56 },
              ],
            },
          ],
        },
      },
    ],
    starts: ["Forest"],
    objective: "Court",
    connections: [
      {
        from: "Forest",
        to: "Court",
        kind: "bridge",
        bankBoundary: true,
        width: 5,
        trail: [
          { at: 0, width: 8 },
          { at: 0.25, width: 2 },
          { at: 0.52, width: 5 },
          { at: 1, width: 5 },
        ],
        shoreline: {
          reach: 16,
          naturalRock: "BelShirDirtLight",
          builtRock: "Slayn2",
          rockActors: ["Rock"],
        },
      },
    ],
  });
  const layout = planWorld(mission);
  const structures = structureLayout(mission, layout);
  const [route] = layout.routes;
  const [bank] = structures.crossings;
  assert.ok(routeEdgeDistance({ x: 50, y: 10 }, route) < 0);
  assert.ok(routeEdgeDistance({ x: 50, y: 26 }, route) > 0);
  for (const side of [-1, 1]) {
    const near = shorelineWeight(bank, 46, bank.start + 4 + side * 5);
    const far = shorelineWeight(bank, 46, bank.start + 4 + side * 14);
    assert.ok(near > far && far > 0);
  }
  const water = waterOperations(mission, structures)[1];
  assert.equal(water.op, "water.create");
  assert.deepEqual(water.area, {
    type: "rectangle",
    minX: 0,
    minY: bank.start - 8,
    maxX: 96,
    maxY: bank.start + 16,
  });
  assert.deepEqual(structures.edges[0].area, {
    type: "rectangle",
    minX: 8,
    minY: 56,
    maxX: 32,
    maxY: 62,
  });
  const bad = structuredClone(mission);
  bad.zones[1].composition!.edges[0].points[1].x = 50;
  assert.throws(() => structureLayout(bad, planWorld(bad)), /EDGE_LEDGE_OVERLAPS_ROUTE/);
  const reversed = structuredClone(mission);
  reversed.connections[0].trail!.reverse();
  assert.throws(() => planWorld(reversed), /INVALID_TRAIL_PROFILE/);
});
test("playable bounds exclude background ground from movement and gameplay routes", () => {
  const spec = resolveWorldSpec({
    version: 1, name: "Scenic frame", width: 64, height: 64, mode: "mission", seed: 5,
    playableBounds: { left: 12, bottom: 12, right: 52, top: 52 },
    zones: [
      { id: "Start", anchor: { x: .2, y: .5 } },
      { id: "Goal", anchor: { x: .8, y: .5 } },
      { id: "Backdrop", anchor: { x: 0, y: .8 }, terrainOnly: true, landform: "hill" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria" })),
    starts: ["Start"], objective: "Goal",
    connections: [{ from: "Start", to: "Goal", kind: "road" }],
  });
  const layout = planWorld(spec);
  assert.equal(layout.zones.find(zone => zone.id === "Backdrop")!.center.x, 10);
  const pathing = worldPathing(spec, structureLayout(spec, layout));
  const surface = (x: number, y: number) => pathing[4 + 64 * y + x];
  assert.equal(surface(11, 32), 255);
  assert.equal(surface(52, 32), 255);
  assert.equal(surface(12, 32), 0);
  assert.equal(surface(51, 32), 0);
  assert.throws(() => planWorld({ ...spec, connections: [
    { ...spec.connections[0], waypoints: [{ x: 30, y: 10 }] },
  ] }), /WORLD_PLAYABLE_ROUTE_OUT_OF_BOUNDS: Start\/Goal/);
  assert.throws(() => planWorld({ ...spec, zones: spec.zones.map(zone => zone.id === "Goal"
    ? { ...zone, anchor: { x: 1, y: .5 } } : zone) }), /WORLD_PLAYABLE_ZONE_OUT_OF_BOUNDS: Goal/);
});

test("river has a dry crossing and blocked adjacent cells", () => {
  const example = resolveWorldSpec({
    version: 1,
    name: "River",
    width: 64,
    height: 64,
    mode: "mission",
    seed: 22,
    zones: [
      { ...zones[0], anchor: { x: 0.5, y: 0 } },
      { ...zones[1], anchor: { x: 0.5, y: 1 } },
    ],
    starts: ["Z0"],
    objective: "Z1",
    connections: [{ from: "Z0", to: "Z1", kind: "bridge" }],
  });
  const structures = structureLayout(example, planWorld(example)),
    crossing = structures.crossings[0];
  const mask = worldPathing(example, structures);
  assert.equal(mask[4 + crossing.center.y * 64 + 32], 0);
  assert.equal(mask[4 + crossing.center.y * 64 + 40], 255);
});

test("a facility closes its perimeter around route openings and can face walls both ways", async () => {
  const key = (slot: number) => "SetA_" + slot;
  const input = {
    ...spec,
    width: 96,
    height: 96,
    landscape: "custom",
    zones: [
      { id: "Approach", biome: "natural", tileSet: "SetA", anchor: { x: 0.5, y: 0.16 } },
      {
        id: "Facility",
        biome: "engineered",
        tileSet: "SetA",
        anchor: { x: 0.5, y: 0.87 },
        materials: { ground: key(0), road: key(0), scatter: [key(0)] },
        composition: {
          pockets: [{ center: { x: 64, y: 69 }, radius: 4 }],
          edges: [
            {
              points: [
                { x: 64, y: 66 },
                { x: 64, y: 86 },
              ],
              actor: "Detail",
              spacing: 4,
              height: 0.25,
              depth: 0.5,
            },
          ],
        },
        facility: {
          wallFaces: "double",
          grounds: {
            min: { x: 30, y: 37 },
            max: { x: 90, y: 86 },
            floor: key(1),
            trim: key(2),
            exterior: key(0),
            perimeter: { actor: "Fence", spacing: 5, height: 2, depth: 1.8 },
            floorJoints: { actor: "Joint" },
          },
          spaces: [
            {
              id: "Court",
              role: "courtyard",
              center: { x: 48, y: 50 },
              width: 24,
              height: 16,
              floor: key(2),
              trim: key(3),
              walls: { actor: "Wall", sides: ["south", "north"] },
              partitions: [
                {
                  from: { x: 38, y: 51 },
                  to: { x: 58, y: 51 },
                  actor: "Wall",
                  opening: { at: 48, width: 5 },
                },
              ],
            },
            {
              id: "Lab",
              role: "lab",
              center: { x: 48, y: 76 },
              width: 24,
              height: 16,
              floor: key(4),
              trim: key(5),
              inlays: [{ min: { x: 39, y: 74 }, max: { x: 45, y: 80 }, floor: key(6) }],
              walls: { actor: "Wall", sides: ["south", "east", "north", "west"] },
            },
            {
              id: "Nursery",
              role: "organic",
              center: { x: 76, y: 55 },
              width: 20,
              height: 16,
              floor: key(6),
              shape: "ellipse",
              blend: 3,
            },
          ],
          passages: [
            {
              id: "Entry",
              from: { space: "Court", side: "south" },
              waypoints: [{ x: 48, y: 36 }],
              width: 6,
              floor: key(7),
              trim: key(3),
            },
            {
              id: "LabSide",
              from: { space: "Lab", side: "east" },
              waypoints: [{ x: 68, y: 76 }],
              width: 4,
              floor: key(7),
            },
            {
              id: "Hall",
              from: { space: "Court", side: "north" },
              to: { space: "Lab", side: "south" },
              width: 6,
              floor: key(7),
              trim: key(3),
            },
          ],
        },
      },
    ],
    connections: [{ from: "Approach", to: "Facility", kind: "road" }],
    starts: ["Approach"],
    objective: "Facility",
  };
  const mission = resolveWorldSpec(input);
  const layout = planWorld(mission);
  const structures = structureLayout(mission, layout);
  const state = parseState(
    compileWorldSurface(mission, layout, [
      {
        id: "SetA",
        cliffs: [],
        sourcePaths: [],
        textures: Array.from({ length: 8 }, (_, i) => key(i)),
      },
    ]).files,
  );
  const weight = (x: number, y: number, slot: number) =>
    state.masks!.weights(x * 8 + 1, y * 8 + 1)[slot];
  assert.equal(weight(44, 50, 2), 15);
  assert.equal(weight(36, 50, 3), 15);
  assert.equal(weight(50, 70, 4), 15);
  assert.equal(weight(41, 76, 6), 15);
  assert.equal(weight(31, 67, 1), 15);
  assert.equal(weight(30, 67, 2), 15);
  assert.equal(weight(29, 67, 0), 15);
  assert.equal(weight(48, 62, 7), 15);
  assert.equal(weight(76, 55, 6), 15);
  assert.ok(weight(68, 55, 6) > 0 && weight(68, 55, 6) < 15);
  const cells = worldPathing(mission, structures);
  assert.equal(cells[4 + 58 * 96 + 48], 0);
  assert.equal(cells[4 + 58 * 96 + 39], 255);
  assert.equal(cells[4 + 51 * 96 + 40], 255);
  assert.equal(cells[4 + 51 * 96 + 48], 0);
  assert.equal(cells[4 + 37 * 96 + 48], 0);
  assert.equal(cells[4 + 37 * 96 + 31], 255);
  assert.equal(cells[4 + 85 * 96 + 32], 255);
  assert.deepEqual(structures.perimeter.find((edge) => edge.side === "west")?.spans, [
    { from: 37, to: 86 },
  ]);
  const mock = {
    resolve: async ({ id }: { id: string }) => ({
      actor: { id },
      measured: {
        measurement: {
          dimensions: { width: 4, depth: 1, height: 2 },
          center: [0, 0, 1],
          bounds: { min: [-2, -0.5, 0], max: [2, 0.5, 2] },
        },
      },
    }),
  } as unknown as DecorPalette;
  const joints = traceFacilityFloorJoints(structures, state);
  assert.ok(
    joints.some(
      (joint) => !joint.vertical && joint.fixed === 74 && joint.from <= 40 && joint.to >= 44,
    ),
  );
  assert.ok(
    !joints.some(
      (joint) => joint.vertical && joint.fixed === 41 && joint.from <= 76 && joint.to >= 76,
    ),
  );
  const assembled = await structureObjects(structures, mock, (p) => ({ ...p, z: 4 }), joints);
  const [rear, front] = assembled.objects.filter((object) => object.catalogId === "Fence");
  assert.ok(assembled.floorJointObjects[0].count > 0);
  assert.equal(rear.catalogId, "Fence");
  assert.equal(front.position.x, rear.position.x);
  assert.ok(front.position.y < rear.position.y);
  assert.equal(Math.abs(front.rotation! - rear.rotation!), Math.PI);
  assert.ok(assembled.perimeterObjects.every((side) => side.sections === side.backFaces));
  assert.ok(assembled.facilityObjects.find((room) => room.space === "Court")!.backFaces > 0);
  const edging = assembled.objects.filter((object) => object.catalogId === "Detail");
  assert.equal(edging.length, 2);
  assert.ok(edging.every((object) => Math.abs(object.position.y - 76) > 5));
  assert.ok(edging.every((object) => object.position.z! + object.scale!.z * 2 > 4));
  const blocked = structuredClone(mission);
  blocked.zones[1].facility!.passages.shift();
  assert.throws(() => structureLayout(blocked, planWorld(blocked)), /FACILITY_BLOCKS_WORLD_ROUTE/);
});
test("facility terraces build a native rise and reserve stair lanes through the cliff rim", async () => {
  const { auditMissionArchitecture,assertMissionCirculation } = await import("../modules/world/missionArchitectureAudit.js");
  const mission = resolveWorldSpec({
    ...spec,
    width: 96,
    height: 96,
    landscape: "campaign",
    zones: [
      { id: "Entry", biome: "engineered", tileSet: "UmojaEx3", anchor: { x: 0.18, y: 0.14 } },
      {
        id: "Lab",
        biome: "engineered",
        tileSet: "UmojaEx3",
        anchor: { x: 0.3, y: 0.69 },
        facility: {
          spaces: [
            {
              id: "Floor",
              role: "lab",
              center: { x: 65, y: 61 },
              width: 32,
              height: 30,
              floor: "UmojaEx3_1",
            },
          ],
          terraces: [
            {
              id: "Deck",
              min: { x: 54, y: 56 },
              max: { x: 74, y: 70 },
              accessProfiles: ["infantry", "vehicle"],
              stairs: [{ side: "south", at: 65 }],
            },
          ],
        },
      },
    ],
    starts: ["Entry"],
    objective: "Lab",
    connections: [{ from: "Entry", to: "Lab", kind: "road" }],
    architecture: { goal: "Reach the lab", phases: [{ id: "Entry", front: "Lab", goal: "Reach the lab", changes: [] }],
      sites: {}, variation: { fixed: ["Lab"], variable: [] } },
  });
  const tiles = [
    {
      id: "UmojaEx3",
      cliffs: ["LabCliff1"],
      sourcePaths: [],
      textures: Array.from({ length: 8 }, (_, i) => "UmojaEx3_" + (i + 1)),
    },
  ];
  const layout = planWorld(mission);
  const campaign = await loadCampaignLandscape(mission, layout, tiles);
  const structures = structureLayout(mission, layout);
  const terrain = parseState(compileWorldSurface(mission, layout, tiles, campaign).files);
  assert.equal(terrain.descriptor.parsed.nodes.filter((node) => node.tag === "ramp").length, 1);
  assert.ok(Math.abs(terrain.heights.z(65, 61) - 6) < 0.01);
  assert.ok(Math.abs(terrain.heights.z(65, 49) - 4) < 0.01);
  const pathing = worldPathing(mission, structures);
  assert.equal(pathing[4 + 56 * 96 + 65], 0);
  assert.equal(pathing[4 + 56 * 96 + 59], 255);
  terrain.sources.set("CellAttribute_Pnp", pathing);
  const access = auditMissionArchitecture(mission, layout.architecture!, terrain, [], [], undefined, [], structures.facility.terraces);
  assert.ok(access.terraceAccess[0].passed);
  assert.equal(access.terraceAccess[0].ramps[0].rise, 2);
  const blocked = auditMissionArchitecture(mission, layout.architecture!, terrain, [{ x: 65, y: 54, radius: 2 }],
    [], undefined, [], structures.facility.terraces);
  assert.equal(blocked.terraceAccess[0].passed, false);
  // T01 remove only the saved ramp descriptor, leaving height, pathing and the plan intact.
  const xml=terrain.descriptor.source;
  const noRamp=xml.replace(/<rampList\b[^>]*>[\s\S]*?<\/rampList>/,"<rampList/>");
  assert.notEqual(noRamp,xml);
  const files=new Map(terrain.sources);
  files.set("t3Terrain.xml",Buffer.from(noRamp));
  const absent=auditMissionArchitecture(mission,layout.architecture!,parseState(files),[],[],undefined,[],structures.facility.terraces);
  assert.equal(absent.terraceAccess[0].ramps[0].native,false);
  assert.throws(()=>assertMissionCirculation(absent),/Lab\/Deck\/south\/65/);
  // T02 block only the top landing of the existing ramp.
  const top=access.terraceAccess[0].ramps[0].high;
  const sealed=auditMissionArchitecture(mission,layout.architecture!,terrain,[{...top,radius:2}],[],undefined,[],structures.facility.terraces);
  assert.equal(sealed.terraceAccess[0].ramps[0].native,true);
  assert.throws(()=>assertMissionCirculation(sealed),/Lab\/Deck\/south\/65/);
  for(const lost of [[],[{...structures.facility.terraces[0],stairs:[]}],
    [{...structures.facility.terraces[0],accessProfiles:["infantry" as const]}]]){
    assert.throws(()=>auditMissionArchitecture(mission,layout.architecture!,terrain,[],[],undefined,[],lost),
      /WORLD_TERRACE_OBLIGATION_MISSING.*Deck/);
  }
  const offGrid = structuredClone(mission);
  offGrid.zones[1].facility!.terraces[0].stairs[0].at = 64;
  assert.throws(() => structureLayout(offGrid, planWorld(offGrid)), /FACILITY_STAIR_GRID/);

  const inset = structuredClone(mission);
  inset.zones[1].facility!.terraces[0].cornerCut = 4;
  const insetLayout = planWorld(inset);
  const insetStructures = structureLayout(inset, insetLayout);
  const insetTerrain = parseState(compileWorldSurface(inset, insetLayout, tiles, campaign, insetStructures).files);
  assert.equal(insetTerrain.heights.mask(54, 56) & 255, 1);
  assert.equal(insetTerrain.heights.mask(65, 61) & 255, 2);
  insetTerrain.sources.set("CellAttribute_Pnp", worldPathing(inset, insetStructures));
  const insetAccess = auditMissionArchitecture(inset, insetLayout.architecture!, insetTerrain, [], [], undefined,
    [], insetStructures.facility.terraces);
  assert.ok(insetAccess.terraceAccess[0].passed);

  const stacked = structuredClone(mission);
  const levels = stacked.zones[1].facility!.terraces;
  levels[0].max.y = 82;
  levels.push({ ...levels[0], id: "UpperDeck", level: 3, min: { x: 56, y: 66 }, max: { x: 72, y: 78 },
    outline: [{ x: 56, y: 68 }, { x: 60, y: 66 }, { x: 62, y: 66 }, { x: 62, y: 68 }, { x: 72, y: 68 },
      { x: 72, y: 76 }, { x: 68, y: 78 }, { x: 60, y: 78 }, { x: 56, y: 74 }],
    stairs: [{ side: "south", at: 67, faceAt: 68 }] });
  const stackedLayout = planWorld(stacked);
  const stackedStructures = structureLayout(stacked, stackedLayout);
  const stackedTerrain = parseState(compileWorldSurface(stacked, stackedLayout, tiles, campaign, stackedStructures).files);
  assert.equal(stackedTerrain.heights.mask(67, 74) & 255, 3);
  assert.equal(stackedTerrain.heights.mask(67, 60) & 255, 2);
  stackedTerrain.sources.set("CellAttribute_Pnp", worldPathing(stacked, stackedStructures));
  const stackedAccess = auditMissionArchitecture(stacked, stackedLayout.architecture!, stackedTerrain, [], [], undefined,
    [], stackedStructures.facility.terraces);
  assert.ok(stackedAccess.terraceAccess.every(terrace => terrace.passed));


  const framed = resolveWorldSpec({
    ...mission,
    zones: stacked.zones.map(zone => zone.id === "Lab" ? {
      ...zone, facility: { ...zone.facility, terraces: levels.slice(0, 1) },
    } : zone),
    siteContours: [{
      id: "RockRim", zone: "Lab", terrace: "Deck", cliffLevel: 3, cliff: "LabCliff1",
      material: "UmojaEx3_1", purpose: "Shelter the northwest edge of the service deck",
      points: [{ x: 54, y: 70 }, { x: 60, y: 70 }, { x: 62, y: 76 }, { x: 54, y: 78 }],
    }],
  });
  const framedLayout = planWorld(framed);
  const framedStructures = structureLayout(framed, framedLayout);
  const framedTerrain = parseState(compileWorldSurface(framed, framedLayout, tiles, campaign, framedStructures).files);
  assert.equal(framedTerrain.heights.mask(57, 74) & 255, 3);
  assert.equal(framedTerrain.heights.mask(65, 64) & 255, 2);
  const framedPathing = worldPathing(framed, framedStructures);
  assert.equal(framedPathing[4 + 74 * 96 + 57], 255);
  assert.equal(framedPathing[4 + 56 * 96 + 65], 0);
  framed.siteContours![0].points[0].x = 50;
  assert.throws(() => structureLayout(framed, framedLayout), /WORLD_SITE_CONTOUR_TERRACE_FOOTPRINT/);
  framed.siteContours![0].points = [{ x: 62, y: 56 }, { x: 68, y: 56 }, { x: 68, y: 62 }, { x: 62, y: 62 }];
  assert.throws(() => structureLayout(framed, framedLayout), /WORLD_SITE_CONTOUR_BLOCKS_ACCESS/);
});
test("ladder produces mirrored banks and expansions with melee initialization", () => {
  const ladder = resolveWorldSpec({
    ...spec,
    mode: "ladder",
    dependencies: undefined,
    objective: undefined,
    starts: ["A", "B"],
    zones: [
      { ...zones[0], id: "A", anchor: { x: 0, y: 0 } },
      { ...zones[0], id: "B", anchor: { x: 1, y: 1 } },
    ],
    connections: [{ from: "A", to: "B", kind: "road" }],
  });
  const layout = planWorld(ladder);
  assert.equal(layout.expansions[0].x + layout.expansions[1].x, 64);
  assert.equal(layout.expansions[0].y + layout.expansions[1].y, 64);
  assert.equal(layout.counts[0], layout.counts[1]);
  assert.match(JSON.stringify(worldTriggers("ladder", [])), /MeleeInitUnits/);
  assert.match(
    JSON.stringify(worldTriggers("arcade", [1, 2], { x: 32, y: 32 })),
    /WorldControlScore2/,
  );
});

test("temple orders bind both required Nexus structures and keep the reserve optional", () => {
  const runs = templeAssaultTriggers({
    headquarters: { id: 4, x: 32, y: 43 },
    temple: { x: 55, y: 60 },
    forts: [
      { id: 12, x: 80, y: 25, zone: "East", rally: { x: 74, y: 30 }, reserve: false },
      { id: 18, x: 32, y: 85, zone: "Hill", rally: { x: 43, y: 74 }, reserve: false },
      { id: 24, x: 74, y: 79, zone: "Reserve", rally: { x: 68, y: 72 }, reserve: true },
    ],
    holdSeconds: 45, waveSeconds: 55, waveCount: 7,
    approach: { road: { x: 65, y: 55 }, gate: { x: 58, y: 58 }, reinforcements: { x: 30, y: 39 } },
    outposts: [{ id: 28, x: 51, y: 43 }, { id: 31, x: 66, y: 29 }],
    accessRelays: { seconds: 8, sites: [
      { position: { x: 23, y: 51 }, radius: 4.5 },
      { position: { x: 51, y: 43 }, radius: 4.5, pylon: 28 },
    ] },
  });
  const trigger = (name: string) => JSON.stringify(runs.find(run => run.create?.identifier === name));
  assert.match(trigger("TempleFortsCleared"), /"objectId":12.*"objectId":18/);
  assert.doesNotMatch(trigger("TempleFortsCleared"), /"objectId":24/);
  assert.match(trigger("TempleReserveEliminated"), /"objectId":24/);
  assert.match(trigger("TempleHeadquartersLost"), /"objectId":4/);
  assert.match(trigger("TempleHold"), /UnitGroupCount.*"role":"else"/);
  assert.match(trigger("TempleRaids"), /"objectId":12.*"objectId":18.*"objectId":24/);
  assert.match(trigger("TempleRaids"), /"name":"end"/);
  assert.match(trigger("TempleBriefing"), /PingObjective.*PingSetTooltip/);
  assert.match(trigger("TempleHold"), /CombineText/);
  assert.match(trigger("TempleOutpostReinforcements"), /"objectId":28.*"objectId":31.*UnitCreate/);
  assert.doesNotMatch(trigger("TempleFortsCleared"), /"objectId":28|"objectId":31/);
  assert.match(trigger("TempleFortsCleared"), /TempleAccessReady/);
  assert.doesNotMatch(trigger("TempleAccessRelay1"), /"objectId":28/);
  assert.match(trigger("TempleAccessRelay2"), /"objectId":28.*TempleAccessReady/);
  assert.match(trigger("TempleAccessRelay2"), /TempleRelayTime2.*"role":"else"/);
});

test("arcade gates open for either scout and only close when both leave", () => {
  const triggers = gateRequests([{ id: 18, position: { x: 10, y: 10 } }], [7, 9]);
  assert.deepEqual(
    triggers.map((t) => t.calls?.filter((c) => c.kind === "Condition").length),
    [1, 1, 2],
  );
  assert.match(JSON.stringify(triggers[2]), /SupplyDepotRaise/);
});

test("mission bridge can keep engineered terrain on the far bank", () => {
  const river = resolveWorldSpec({
    ...spec,
    zones: [
      { ...zones[0], biome: "natural", anchor: { x: 0.5, y: 0 } },
      { ...zones[1], anchor: { x: 0.5, y: 1 } },
    ],
    starts: ["Z0"],
    objective: "Z1",
    connections: [{ from: "Z0", to: "Z1", kind: "bridge", bankBoundary: true }],
  });
  const layout = planWorld(river);
  const [crossing] = structureLayout(river, layout).crossings;
  const boundary = crossing.start + 8;
  for (const [i, owner] of layout.blocks.entries())
    assert.equal(owner, Math.floor(i / 8) * 8 < boundary ? 0 : 1);
});

test("campaign styles plan stable native mesas and vary their contours by seed", async () => {
  const char = resolveWorldSpec({
    ...spec,
    mode: "mission",
    name: "Volcanic Shelf",
    width: 128,
    height: 128,
    zones: [
      { id: "Ash", tileSet: "Char", biome: "natural", anchor: { x: 0.28, y: 0.16 } },
      { id: "Ridge", tileSet: "Char", biome: "natural", anchor: { x: 0.65, y: 0.78 } },
    ],
    starts: ["Ash"],
    objective: "Ridge",
    connections: [{ from: "Ash", to: "Ridge", kind: "road", width: 5 }],
  });
  const sets = [
    {
      id: "Char",
      cliffs: ["CharCliff0", "CharCliff1"],
      sourcePaths: [],
      textures: [
        "CharDirtLight",
        "CharDirt",
        "CharDirtCracked",
        "CharSponge",
        "CharMud",
        "CharRock",
        "CharRedCracks",
        "CharLavaCracks",
      ],
    },
  ];
  const layout = planWorld(char);
  const first = (await loadCampaignLandscape(char, layout, sets))!;
  const secondSpec = { ...char, seed: char.seed + 1 };
  const second = (await loadCampaignLandscape(secondSpec, planWorld(secondSpec), sets))!;
  assert.deepEqual(first.decorBudget, { min: 45, max: 65 });
  assert.ok(first.zones.every((z) => z.profile === "lava" && z.roles.length === 3));
  assert.ok(first.features.some((f) => new Set(f.strokes.map((a) => a.maxX - a.minX)).size > 1));
  assert.notDeepEqual(first.features, second.features);
  assert.deepEqual(first, await loadCampaignLandscape(char, layout, sets));
  const surface = compileWorldSurface(char, layout, sets, first);
  assert.ok(parseState(surface.files).descriptor.parsed.nodes.some((n) => n.tag === "cc"));
  assert.ok(surface.paintedTextures.includes("CharLavaCracks"));
  assert.equal(campaignLandscapeEnabled({ ...char, landscape: "custom" }), false);
});

test("a forest crossing preserves softened shoulders, a raised laboratory and room floors", async () => {
  const anchor = (x: number, y: number) => ({ x: (x - 10) / 76, y: (y - 10) / 76 });
  const raised = resolveWorldSpec({
    ...spec,
    landscape: "campaign",
    width: 96,
    height: 96,
    zones: [
      { id: "Forest", biome: "natural", tileSet: "BelShir", anchor: anchor(31, 20) },
      {
        id: "Entry",
        biome: "engineered",
        tileSet: "UmojaEx3",
        anchor: anchor(31, 58),
        room: { width: 18, height: 14, floor: "UmojaEx3_3", trim: "UmojaEx3_4" },
      },
      {
        id: "Lab",
        biome: "engineered",
        tileSet: "UmojaEx3",
        anchor: anchor(69, 75),
        room: {
          width: 20,
          height: 14,
          floor: "UmojaEx3_5",
          trim: "UmojaEx3_4",
          doorActor: "UmojanLabDoors02",
        },
      },
    ],
    starts: ["Forest"],
    objective: "Lab",
    connections: [
      { from: "Forest", to: "Entry", kind: "bridge", bankBoundary: true, raisedBank: true },
      { from: "Entry", to: "Lab", kind: "door", waypoints: [{ x: 69, y: 58 }] },
    ],
  });
  const tiles = [
    {
      id: "BelShir",
      cliffs: ["BelShirOrganic"],
      sourcePaths: [],
      textures: [
        "BelShirDirtLight",
        "BelShirDirtDark",
        "BelShirBrush",
        "BelShirGrassLight",
        "BelShirGrassDark",
        "BelShirSmallTiles",
        "BelShirBricksSmall",
        "BelShirBricksLarge",
      ],
    },
    {
      id: "UmojaEx3",
      cliffs: ["UmojaManmade"],
      sourcePaths: [],
      textures: Array.from({ length: 8 }, (_, i) => "UmojaEx3_" + (i + 1)),
    },
  ];
  const layout = planWorld(raised);
  const campaign = await loadCampaignLandscape(raised, layout, tiles);
  const surface = parseState(compileWorldSurface(raised, layout, tiles, campaign).files);
  const layoutStructures = structureLayout(raised, layout);
  const [bank] = layoutStructures.embankments;
  assert.deepEqual(bank.center, { x: 31, y: 42 });
  assert.equal(layoutStructures.chambers[0].gates[1].x, 40);
  assert.deepEqual(layoutStructures.chambers[1].gates[0], {
    x: 69,
    y: 68,
    vertical: false,
    door: true,
    width: 5,
    doorActor: "UmojanLabDoors02",
  });
  assert.equal(surface.descriptor.parsed.nodes.filter((node) => node.tag === "ramp").length, 1);
  assert.ok(Math.abs(surface.heights.z(15, 42) - 4) < 0.001);
  assert.ok(Math.abs(surface.heights.z(15, 48) - 6) < 0.001);
  const weightAt = (x: number, y: number, slot: number) =>
    surface.masks!.weights(Math.floor(x * 8), Math.floor(y * 8))[slot];
  assert.equal(weightAt(31.5, 58.5, 2), 15);
  assert.equal(weightAt(39.5, 58.5, 3), 15);
  assert.equal(weightAt(60.5, 58.5, 1), 15);
  assert.equal(weightAt(69.5, 75.5, 4), 15);
  for (const side of [-1, 1]) {
    const shoulder = Array.from({ length: 64 }, (_, i) => weightAt(31 + (side * i) / 8, 26, 1));
    assert.ok(new Set(shoulder).size >= 9);
    assert.ok(shoulder.every((value, i) => i === 0 || Math.abs(value - shoulder[i - 1]) <= 2));
  }

  const taller = {
    ...raised,
    zones: raised.zones.map((zone) =>
      zone.id === "Entry" ? { ...zone, anchor: anchor(31, 66) } : zone,
    ),
    connections: raised.connections.map((edge) =>
      edge.raisedBank
        ? {
            ...edge,
            bankRise: 2,
            bankWallActor: "UmojanLabCliffWallsTall",
            bankCliffActors: ["UmojanLabWallCap", "UmojanLabMonitorWall"],
          }
        : edge,
    ),
  };
  const tallerLayout = planWorld(taller);
  const [higherBank] = structureLayout(taller, tallerLayout).embankments;
  assert.deepEqual(
    higherBank.steps.map((step) => [step.level, step.face, step.center.y]),
    [
      [2, 40, 40],
      [3, 44, 46],
    ],
  );
  assert.deepEqual(higherBank.cliffActors, ["UmojanLabWallCap", "UmojanLabMonitorWall"]);
  assert.ok(higherBank.steps.every((step) => step.wings.length === 2));
  assert.equal(higherBank.shoreline?.edge, 40);
  assert.equal(higherBank.shoreline?.opening, 31);
  const tallerCampaign = await loadCampaignLandscape(taller, tallerLayout, tiles);
  const higherSurface = parseState(
    compileWorldSurface(taller, tallerLayout, tiles, tallerCampaign).files,
  );
  assert.equal(
    higherSurface.descriptor.parsed.nodes.filter((node) => node.tag === "ramp").length,
    2,
  );
  for (const x of [15, 50]) {
    assert.ok(Math.abs(higherSurface.heights.z(x, 41) - 6) < 0.001);
    assert.ok(Math.abs(higherSurface.heights.z(x, 45) - 8) < 0.001);
  }

  const framed = {
    ...taller,
    zones: taller.zones.map((zone) =>
      zone.biome === "engineered"
        ? {
            ...zone,
            materials: { ...zone.materials, roadEdge: "UmojaEx3_4" },
          }
        : zone,
    ),
    connections: taller.connections.map((edge) =>
      edge.raisedBank
        ? {
            ...edge,
            bankRise: 1,
            bankLift: 1.1,
          }
        : edge,
    ),
  };
  const framedLayout = planWorld(framed);
  const [framedBank] = structureLayout(framed, framedLayout).embankments;
  assert.deepEqual(
    framedBank.steps.map(({ face, wings }) => [face, wings.length]),
    [[40, 0]],
  );
  assert.equal(framedBank.shoreline?.framedSingle, true);
  const framedCampaign = await loadCampaignLandscape(framed, framedLayout, tiles);
  const framedSurface = parseState(
    compileWorldSurface(framed, framedLayout, tiles, framedCampaign).files,
  );
  assert.equal(
    framedSurface.descriptor.parsed.nodes.filter((node) => node.tag === "ramp").length,
    1,
  );
  assert.equal(framedSurface.descriptor.blockSet(31, 39), 1);
  assert.equal(framedSurface.masks!.weights(31 * 8 + 4, 39 * 8 + 4)[1], 15);
  assert.equal(framedSurface.masks!.weights(31 * 8 + 4, 40 * 8 + 4)[1], 15);
  assert.equal(framedSurface.masks!.weights(28 * 8 + 4, 40 * 8 + 4)[3], 15);
  for (const x of [15, 50]) {
    assert.equal(framedSurface.heights.mask(x, 41) & 255, 2);
    assert.ok(Math.abs(framedSurface.heights.z(x, 41) - 7.1) < 0.001);
    assert.ok(Math.abs(framedSurface.heights.z(x, 45) - 7.1) < 0.001);
  }
});

test("a fitted boundary keeps one course and uses dedicated corners away from gates", () => {
  const area = { type: "rectangle" as const, minX: 10, minY: 12, maxX: 40, maxY: 44 };
  const style = {
    actor: "Protoss_Base_OuterWalls",
    spacing: 4.8,
    depth: 1.8,
    height: 2.7,
    faces: "double" as const,
    corner: { actor: "Aiur_CliffCorner", scale: 1.2, rotation: 45 },
  };
  const fit = (paths: Parameters<typeof facilityPerimeter>[2]) =>
    facilityPerimeter(area, style, paths).flatMap((edge) =>
      "corners" in edge ? (edge.corners ?? []) : [],
    );
  const corners = fit([]);
  assert.equal(corners.length, 4);
  assert.equal(new Set(corners.map(({ rotation }) => rotation)).size, 4);
  assert.ok(corners.every(({ actor }) => actor === "Aiur_CliffCorner"));
  for (const { point, rotation } of corners) {
    assert.ok(Math.sin(rotation) * (point.x === area.minX ? 1 : -1) > 0);
    assert.ok(-Math.cos(rotation) * (point.y === area.minY ? 1 : -1) > 0);
  }
  const cut = fit([
    {
      points: [
        { x: 39.5, y: 40 },
        { x: 39.5, y: 47 },
      ],
      halfWidthAt: () => 1.5,
    },
  ]);
  assert.deepEqual(
    cut.map(({ point }) => point),
    corners.filter(({ point }) => point.x !== 40 || point.y !== 44).map(({ point }) => point),
  );
  const wall = wallSections(13, 29, 4.8);
  assert.deepEqual(
    wall.map(({ center }) => center),
    [15, 19, 23, 27],
  );
  assert.equal(wallCourseHeight([6, 6.0625, 6.125]), 6.0625);
  assert.equal(wallCourseHeight([4, 6]), undefined);
  assert.deepEqual(companionPoint({ x: 12, y: 20 }, 0, 3), { x: 15, y: 20 });
});

test("compact work decks and scenic basins respect native grids", () => {
  const room = { center: { x: 48, y: 24 }, width: 18, height: 18 };
  const deck = compactWorkDeck(room, "east")!;
  assert.deepEqual(deck.min, { x: 46, y: 20 });
  assert.deepEqual(deck.max, { x: 54, y: 30 });
  assert.deepEqual(deck.stair, { side: "west", at: 25 });
  assert.equal(compactWorkDeck({ ...room, width: 12 }, "east"), undefined);

  const params = {
    center: { x: 44.8, y: 15.3 },
    radiusX: 7.25,
    radiusY: 5.15,
    bankHeight: 4.15,
    floorHeight: 2.11,
    surfaceHeight: 3.22,
    bedTexture: "Zerus4",
    material: { id: "Backwater", parent: "Agria" },
  };
  const basin = planScenicBasin(params);
  assert.equal(basin.terrain[1].op, "height.set");
  assert.deepEqual(basin.bounds, { type: "rectangle", minX: 32, minY: 8, maxX: 56, maxY: 24 });
  assert.equal(basin.water[1].op, "water.create");
  assert.throws(() => planScenicBasin({ ...params, surfaceHeight: 5 }), /SUBMERGED_FLOOR/);
});

import { materialSeams } from "../modules/world/materialSeams.js";
test("continuous ground mixes four base palettes at native block corners and preserves an authored floor", () => {
  const set = banks[0];
  const spec = resolveWorldSpec({
    version: 1, name: "Four clearings", mode: "mission", landscape: "custom", width:64, height:64, seed:420,
    zones: [0,1,2,3].map(i=>({
      id:"Place"+i, anchor:{x:i % 2 ? .8 : .2, y:i >= 2 ? .8 : .2}, biome:"natural", tileSet:set.id,
      materials:{ground:set.textures[i], scatter:[set.textures[i]], road:set.textures[4], continuousGround:true}
    })),
    starts:["Place0"], objective:"Place3",
    connections:[[0,1],[1,3],[3,2]].map(([i,j])=>({from:"Place"+i,to:"Place"+j,kind:"road",width:4})),
    architecture:{goal:"Reach the clearings",referenceMode:"wol_main",sites:{},
      phases:[{id:"Start",goal:"Reach the end",front:"Place3",changes:[]}],variation:{fixed:["Floor"],variable:[]}},
    siteContours:[{id:"Floor",zone:"Place0",purpose:"Loading platform",material:set.textures[5],
      points:[{x:10,y:11},{x:20,y:11},{x:20,y:20},{x:10,y:20}]}],
  });
  const plan=planWorld(spec);
  for(let i=0;i<64;i++) plan.blocks[i]=Number(i%8>=4)+2*Number(i>=32);
  const state=parseState(compileWorldSurface(spec,plan,[set]).files);
  const result=materialSeams(state,{left:2,bottom:2,right:62,top:62});
  assert.equal(result.status,"clear",JSON.stringify(result));
  assert.ok(state.masks!.get(14*8,15*8,5)>10);
  for(let y=251;y<=261;y++) for(let x=251;x<=261;x++){
    const samples=Array.from({length:8},(_,k)=>state.masks!.get(x,y,k));
    assert.equal(samples.reduce((a,b)=>a+b),15);
    assert.ok(samples.slice(0,4).every(n=>n>0));
  }
  for(const [x,y,i] of [[6,6,0],[56,6,1],[6,56,2],[56,56,3]])
    assert.equal(state.masks!.get(x*8,y*8,i),15);
});
