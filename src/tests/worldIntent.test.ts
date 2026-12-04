import assert from "node:assert/strict";
import test from "node:test";
import type { TerrainSet } from "../modules/document/codecs/flatTerrainFactory.js";
import { createFlatTerrain } from "../modules/document/codecs/flatTerrainFactory.js";
import { isCargoProp } from "../modules/world/cargo.js";
import { worldDecor } from "../modules/world/decor.js";
import type { DecorPalette } from "../modules/placement/decorPalette.js";
import type { TerrainState } from "../modules/terrain/operations.js";
import { planWorld, resolveWorldSpec, routeEdgeDistance } from "../modules/world/plan.js";
import { structureLayout, structureObjects, worldPathing } from "../modules/world/structures.js";
import { compileWorldIntent, intentChoice, worldIntent } from "../modules/world/intent.js";
import { StyleCatalog } from "../modules/placement/styleCatalog.js";
import { fitsAgriaHabitat, selectDecorCoverage } from "../modules/world/decorCoverage.js";
import { readDecorEvidence } from "../modules/placement/decorEvidence.js";
import { areaDistance, segmentDistance } from "../modules/terrain/geometry.js";
import { resolveSharedPalette } from "../modules/world/palettes.js";
import { loadCampaignLandscape } from "../modules/world/missionLandscape.js";
import { compileWorldSurface } from "../modules/world/surface.js";
import { applyOperations, parseState } from "../modules/terrain/operations.js";
import { placeRegionalBaseScenes } from "../modules/world/regionalBaseScenes.js";
import { basinWaterHeight, poolDepth, poolOverlaps, poolWater, poolWaterAreas } from "../modules/world/campaignPools.js";
import { farmClearance } from "../modules/world/agriaPlanting.js";
import { fitJungleSites, jungleSiteUnits, sculptJungleSites } from "../modules/world/jungleSites.js";
import { gradeJungleStonework, planJungleStonework } from "../modules/world/jungleStonework.js";
import { planJungleWaterworks } from "../modules/world/jungleWaterworks.js";
import { templeWallBlocks } from "../modules/world/jungleTempleComplex.js";
import { regionalDepthFog, regionalLighting } from "../modules/world/regionalLighting.js";
import { paintRegionalRouteYard } from "../modules/world/regionalYards.js";
import type { DecorModel } from "../modules/placement/decorPalette.js";

const palettes: TerrainSet[] = ["BelShir", "UmojaEx3", "Korhal"].map((id) => ({
  id,
  cliffs: [],
  sourcePaths: [],
  textures: Array.from({ length: 8 }, (_, i) => id + "_" + (i + 1)),
}));
const mission = worldIntent.parse({
  version: 1,
  name: "Forest to Laboratory",
  mode: "mission",
  width: 144,
  height: 144,
  zones: [
    { id: "Forest", biome: "natural", tileSet: "BelShir", sector: "south" },
    { id: "Lab", biome: "engineered", tileSet: "UmojaEx3", sector: "north", raised: true },
  ],
  links: [{ from: "Forest", to: "Lab", kind: "bridge" }],
  starts: ["Forest"],
  objective: "Lab",
  textureBudget: 16,
});

test("seeded layout variants change the route graph and retain a repeatable resolved plan", async () => {
  const intent = worldIntent.parse({
    version: 1, name: "Branching world", mode: "mission", width: 104, height: 104,
    starts: ["Camp"], objective: "Gate",
    zones: [
      { id: "Camp", sector: "southwest" }, { id: "Fork", sector: "center" },
      { id: "Tower", sector: "east" }, { id: "Gate", sector: "north" },
    ].map(zone => ({ ...zone, tileSet: "BelShir", biome: "natural" })),
    links: [{ from: "Camp", to: "Fork" }, { from: "Fork", to: "Gate" }, { from: "Fork", to: "Tower" }],
    layoutVariants: [{
      id: "OuterRing", sectors: { Camp: "south", Fork: "west", Tower: "southeast" },
      links: [{ from: "Camp", to: "Fork" }, { from: "Fork", to: "Gate" },
        { from: "Camp", to: "Tower" }, { from: "Tower", to: "Gate" }],
    }],
  });
  const seedForVariant = (variant: number) => Array.from({ length: 20 }, (_, i) => i)
    .find(seed => intentChoice(seed, "layout-variant", 2) === variant)!;
  const base = await compileWorldIntent(intent, seedForVariant(0), palettes);
  const outer = await compileWorldIntent(intent, seedForVariant(1), palettes);
  const repeated = await compileWorldIntent(intent, seedForVariant(1), palettes);
  assert.equal(base.layoutVariant, "base");
  assert.equal(outer.layoutVariant, "OuterRing");
  assert.deepEqual(repeated.spec, outer.spec);
  assert.equal(base.layout.routes.length, 3);
  assert.equal(outer.layout.routes.length, 4);
  assert.ok(outer.layout.routes.some(route => route.from === "Tower" && route.to === "Gate"));
  assert.notDeepEqual(base.layout.zones[0].center, outer.layout.zones[0].center);

  const impossible = worldIntent.parse({
    ...intent,
    layoutVariants: [{ id: "Flooded", basins: [{ sector: "center", radiusX: 26, radiusY: 26 }] }],
  });
  const fallback = await compileWorldIntent(impossible, seedForVariant(1), palettes);
  assert.equal(fallback.layoutVariant, "base");
  assert.equal(fallback.structures.pools.length, 0);
  const seed = seedForVariant(1);
  const courtFallback = await compileWorldIntent(intent, seed, palettes, async ({ layout, spec }) => {
    assert.equal(spec.seed, seed);
    if (layout.routes.length === 4) throw Error("WORLD_ARCHITECTURE_COURT_FAILED: freight gate");
  });
  assert.equal(courtFallback.layoutVariant, "base");
  assert.equal(courtFallback.layoutRejections[0].variant, "OuterRing");
  await assert.rejects(compileWorldIntent(intent, seed, palettes, async () => {
    throw Error("catalog unavailable");
  }), /catalog unavailable/);
  assert.equal(worldIntent.safeParse({ ...intent,
    layoutVariants: [{ id: "Broken", links: [{ from: "Camp", to: "Gate" }] }],
  }).success, false);
});

test("BelShir sites keep a dry connection and use the native ramp lattice", async () => {
  const palette: TerrainSet = { id: "BelShir", cliffs: ["BelShirCliff0"], sourcePaths: [],
    textures: ["BelShirDirtLight", "BelShirDirtDark", "BelShirBrush", "BelShirGrassLight",
      "BelShirGrassDark", "BelShirSmallTiles", "BelShirBricksSmall", "BelShirBricksLarge"] };
  const intent = worldIntent.parse({
    version: 1, name: "Jungle geometry", mode: "mission", width: 112, height: 112,
    starts: ["Camp"], objective: "Sanctuary",
    zones: [
      { id: "Camp", sector: "southwest", jungleSite: "expedition" },
      { id: "Terrace", sector: "center" },
      { id: "Sanctuary", sector: "northeast", jungleSite: "sanctuary" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "BelShir" })),
    links: [{ from: "Camp", to: "Terrace", character: "main" }, { from: "Terrace", to: "Sanctuary", character: "main" }],
    basins: [{ sector: "southeast", radiusX: 7, radiusY: 5, shape: "reservoir" }],
  });
  for (const seed of [315, 1161]) {
    const { spec, layout, structures } = await compileWorldIntent(intent, seed, [palette]);
    const pool = structures.pools[0];
    assert.equal(pool.outline?.points.length, 4);
    assert.ok(pool.outline!.points.every(({ x, y }) =>
      [pool.bounds.minX, pool.bounds.maxX].includes(x) && [pool.bounds.minY, pool.bounds.maxY].includes(y)));
    const sites = fitJungleSites(spec, layout, structures);
    assert.equal(sites.length, 2);
    assert.ok(sites.every(site => !poolOverlaps(pool, site.apron, 3)));
    assert.ok(jungleSiteUnits(sites).some(unit => unit.catalogId === "CommandCenter"));
    const state = parseState(createFlatTerrain(112, 112, palette, palette.textures[0], 4));
    sculptJungleSites(state, spec, layout, sites, 0);
    assert.equal(state.descriptor.parsed.nodes.filter(node => node.tag === "ramp").length, 2);
    const sanctuary = sites.find(site => site.role === "sanctuary")!;
    assert.equal(state.heights.sample(sanctuary.center).mask & 255, 2);
    assert.equal(state.heights.sample(sanctuary.apron).mask & 255, 1);
  }
});

test("BelShir keeps requested base sizes and fits a full economy outside the gate", async () => {
  const palette: TerrainSet = { id: "BelShir", cliffs: ["BelShirCliff0", "BelShirCliff1"], sourcePaths: [],
    textures: ["BelShirDirtLight", "BelShirDirtDark", "BelShirBrush", "BelShirGrassLight",
      "BelShirGrassDark", "BelShirSmallTiles", "BelShirBricksSmall", "BelShirBricksLarge"] };
  const intent = worldIntent.parse({
    version: 1, name: "Full-scale jungle", mode: "mission", width: 144, height: 168,
    starts: ["Camp"], objective: "Temple",
    zones: [
      { id: "Camp", sector: "southwest", jungleSite: "expedition", jungleBaseSize: { width: 32, depth: 28 } },
      { id: "Fort", sector: "east", jungleSite: "garrison", jungleBaseSize: { width: 36, depth: 36 } },
      { id: "Temple", sector: "northwest" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "BelShir" })),
    links: [{ from: "Camp", to: "Fort", character: "main" }, { from: "Fort", to: "Temple", character: "main" }],
  });
  const { spec, layout, structures } = await compileWorldIntent(intent, 734119, [palette]);
  const sites = fitJungleSites(spec, layout, structures);
  assert.deepEqual(sites.map(site => [2 * site.halfWidth, 2 * site.halfDepth]), [[32, 28], [36, 36]]);
  assert.ok(sites.every(site => site.deck.length >= 7));
  assert.ok(sites.every(site => site.forecourt && areaDistance(site.forecourt.area, site.apron) > 0));
  const units = jungleSiteUnits(sites);
  assert.equal(units.filter(unit => unit.catalogId === "MineralField").length, 16);
  assert.equal(units.filter(unit => ["VespeneGeyser", "Refinery", "Assimilator"].includes(unit.catalogId)).length, 4);
  assert.equal(units.filter(unit => unit.catalogId === "Stargate").length, 4);
  const fort = sites.find(site => site.zone === "Fort")!;
  const interior = fort.interior!;
  assert.ok(interior && fort.deck.length > 9);
  assert.ok(fort.economy!.filter(unit => unit.catalogId !== "Probe").every(unit =>
    Math.abs(unit.x - interior.center.x) >= interior.halfLength + unit.radius ||
    Math.abs(unit.y - interior.center.y) >= interior.halfWidth + unit.radius));
  for (const [i, unit] of units.entries())
    assert.ok(units.slice(i + 1).every(other =>
      Math.hypot(unit.x - other.x, unit.y - other.y) > unit.radius + other.radius));
  const state = parseState(createFlatTerrain(144, 168, palette, palette.textures[0], 4));
  sculptJungleSites(state, spec, layout, sites, 0);
  assert.deepEqual(state.descriptor.parsed.nodes.filter(node => node.tag === "ramp").map(node => node.attrs.cid), ["0", "1"]);
  assert.ok(units.every(unit => Math.abs(state.heights.sample(unit).height - 6) < .01));

  const compact = resolveWorldSpec({ ...spec, zones: spec.zones.map(zone => zone.id === "Fort"
    ? { ...zone, jungleBaseSize: { width: 28, depth: 28 } } : zone) });
  const compactLayout = planWorld(compact);
  const compactSites = fitJungleSites(compact, compactLayout, structureLayout(compact, compactLayout));
  const compactState = parseState(createFlatTerrain(144, 168, palette, palette.textures[0], 4));
  sculptJungleSites(compactState, compact, compactLayout, compactSites, 0);
  assert.deepEqual(compactSites.map(site => site.cliff?.id), ["BelShirCliff0", "BelShirCliff1"]);
  assert.deepEqual(compactState.descriptor.parsed.nodes.filter(node => node.tag === "ramp").map(node => node.attrs.cid), ["0", "1"]);
});

test("BelShir joins marked stone roads with a paved junction and keeps scenery beside the route", async () => {
  const palette: TerrainSet = { id: "BelShir", cliffs: ["BelShirCliff0"], sourcePaths: [],
    textures: ["BelShirDirtLight", "BelShirDirtDark", "BelShirBrush", "BelShirGrassLight",
      "BelShirGrassDark", "BelShirSmallTiles", "BelShirBricksSmall", "BelShirBricksLarge"] };
  const input = worldIntent.parse({
    version: 1, name: "Connected courtyards", mode: "mission", width: 104, height: 104,
    starts: ["West"], objective: "East",
    zones: [
      { id: "West", sector: "west" }, { id: "Court", sector: "center" }, { id: "East", sector: "east" },
    ].map(zone => ({ ...zone, tileSet: "BelShir", biome: "natural" })),
    links: [
      { from: "West", to: "Court", character: "main", stoneRoad: true },
      { from: "Court", to: "East", character: "service", stoneRoad: true },
    ],
  });
  const { spec, layout, structures } = await compileWorldIntent(input, 517, [palette]);
  const state = parseState(createFlatTerrain(spec.width, spec.height, palette, palette.textures[0], 4));
  const stonework = planJungleStonework(spec, layout, state, structures, () => Infinity);
  assert.equal(stonework.roads.length, 2);
  const junction = stonework.pads.find(pad => pad.kind === "junction");
  assert.ok(junction);
  assert.ok(stonework.props.length > 0);
  assert.ok(stonework.props.every(prop => layout.routes.every(route => routeEdgeDistance(prop, route) > 1)));
  gradeJungleStonework(state, stonework);
  applyOperations(state, stonework.paint);
  assert.ok(state.masks!.get(junction.center.x * 8, junction.center.y * 8, 5) > 0);
  assert.equal(state.heights.sample(junction.center).mask & 255, 1);
});

test("BelShir water courts stay dry and join the stone road using the native starting light", () => {
  const palette: TerrainSet = { id: "BelShir", cliffs: ["BelShirCliff0"], sourcePaths: [],
    textures: ["BelShirDirtLight", "BelShirDirtDark", "BelShirBrush", "BelShirGrassLight",
      "BelShirGrassDark", "BelShirSmallTiles", "BelShirBricksSmall", "BelShirBricksLarge"] };
  const spec = resolveWorldSpec({
    version: 1, name: "Water court", mode: "mission", landscape: "campaign", width: 104, height: 104, seed: 517,
    starts: ["West"], objective: "East",
    playableBounds: { left: 6, bottom: 8, right: 98, top: 96 },
    zones: [{ id: "West", anchor: { x: .2, y: .5 } }, { id: "East", anchor: { x: .8, y: .5 } }]
      .map(zone => ({ ...zone, tileSet: "BelShir", biome: "natural" })),
    connections: [{ from: "West", to: "East", kind: "road", surfaceClass: "main", stoneRoad: true, width: 4 }],
    pools: [{ shape: "terraced", bankWidth: 1.55, outline: [
      { x: 42, y: 28 }, { x: 46, y: 25 }, { x: 59, y: 25 }, { x: 63, y: 29 },
      { x: 63, y: 37 }, { x: 60, y: 40 }, { x: 45, y: 40 }, { x: 42, y: 37 },
    ] }],
  });
  const layout = planWorld(spec);
  const structures = structureLayout(spec, layout);
  const state = parseState(createFlatTerrain(104, 104, palette, palette.textures[0], 4));
  const works = planJungleWaterworks(spec, layout, state, structures, () => Infinity);
  assert.ok(works.banks.some(bank => bank.kind === "court"));
  assert.ok(works.approaches.some(({ to }) => routeEdgeDistance(to, layout.routes[0]) < 0));
  assert.ok(works.props.some(prop => prop.actor === "TempleSpout"));
  assert.ok(works.props.every(prop => !poolOverlaps(structures.pools[0], prop, .42) &&
    routeEdgeDistance(prop, layout.routes[0]) >= .75));
  assert.deepEqual(regionalLighting(spec), { op: "lighting.assign", id: "BelShir" });
  assert.deepEqual(regionalDepthFog("BelShir"), {
    color: [255, 22, 33, 61], density: .07, falloff: .15, startHeight: 0,
  });
  const material = poolWater(structures.pools, "BelShir", spec.width, spec.height)[0];
  assert.equal(material.op, "water.material");
  assert.deepEqual(material.color, [0, .231373, .239216, .337]);
  assert.equal(material.height, basinWaterHeight);
  const pathing = worldPathing(spec, structures);
  const flags = (x: number, y: number) => pathing[4 + y * spec.width + x];
  assert.equal(flags(5, 52), 255);
  assert.equal(flags(52, 96), 255);
  assert.equal(flags(52, 52), 0);
});

test("a temple basin shares waterfront paving, two courts and a gated wall footprint", () => {
  const terrain: TerrainSet = { id: "BelShir", cliffs: ["BelShirCliff0"], sourcePaths: [],
    textures: ["BelShirDirtLight", "BelShirDirtDark", "BelShirBrush", "BelShirGrassLight",
      "BelShirGrassDark", "BelShirSmallTiles", "BelShirBricksSmall", "BelShirBricksLarge"] };
  const spec = resolveWorldSpec({
    version: 1, name: "Temple waterfront", mode: "mission", landscape: "campaign",
    width: 104, height: 104, seed: 517, starts: ["West"], objective: "East",
    zones: [{ id: "West", anchor: { x: .2, y: .65 } }, { id: "East", anchor: { x: .8, y: .65 } }]
      .map(zone => ({ ...zone, tileSet: "BelShir", biome: "natural" })),
    connections: [{ from: "West", to: "East", kind: "road", stoneRoad: true, width: 4 }],
    pools: [{ shape: "temple", bankWidth: 1.55, outline: [
      { x: 40, y: 26 }, { x: 45, y: 23 }, { x: 60, y: 23 }, { x: 65, y: 27 },
      { x: 65, y: 38 }, { x: 60, y: 41 }, { x: 45, y: 41 }, { x: 40, y: 38 },
    ] }],
  });
  const layout = planWorld(spec), structures = structureLayout(spec, layout);
  const state = parseState(createFlatTerrain(104, 104, terrain, terrain.textures[0], 4));
  const [pool] = structures.pools;
  for (let y = pool.bounds.minY; y <= pool.bounds.maxY; y++)
    for (let x = pool.bounds.minX; x <= pool.bounds.maxX; x++)
      state.sync!.delta(x, y, state.heights.setZ(x, y, 4 - poolDepth(x, y, pool)) - 4);
  const works = planJungleWaterworks(spec, layout, state, structures, () => Infinity);
  assert.equal(works.islets.length, 1);
  const [islet] = works.islets;
  const crest = state.heights.sample(islet.center);
  assert.equal(crest.mask & 255, 2);
  assert.ok(crest.height > basinWaterHeight);
  const path = worldPathing(spec, structures);
  assert.equal(path[4 + islet.center.y * spec.width + islet.center.x], 255);
  assert.ok(islet.rows.every(row => routeEdgeDistance({ x: row.minX, y: row.minY }, layout.routes[0]) > 2));
  const [complex] = works.complexes;
  assert.ok(complex);
  assert.equal(complex.courts.length, 2);
  assert.equal(complex.walls.length, 6);
  assert.deepEqual(complex.walls[0].to, complex.walls[1].from);
  assert.deepEqual(complex.walls[2].to, complex.walls[3].from);
  assert.deepEqual(complex.walls[0].from, complex.walls[4].from);
  assert.deepEqual(complex.walls[3].to, complex.walls[5].to);
  assert.ok(complex.courts.every(court => court.points.every(p => areaDistance(complex.area, p) > 0)));
  assert.ok(complex.quay.every(p => !poolOverlaps(structures.pools[0], p, .44)));
  assert.ok(routeEdgeDistance(complex.entrance.to, layout.routes[0]) < 0);
  const { from, to } = complex.walls[0];
  const wallMiddle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  assert.equal(templeWallBlocks(wallMiddle, complex.walls), true);
  assert.ok(complex.walk.every(p => !templeWallBlocks(p, complex.walls)));
  applyOperations(state, works.paint);
  const [edge] = complex.quay;
  assert.ok(state.masks!.get(Math.floor(edge.x * 8), Math.floor(edge.y * 8), 5) > 0);

  const uneven = parseState(createFlatTerrain(104, 104, terrain, terrain.textures[0], 4));
  for (let y = 44; y <= 53; y++) for (let x = 39; x <= 66; x++)
    uneven.sync!.delta(x, y, uneven.heights.setZ(x, y, 2.1) - 4);
  const [graded] = planJungleWaterworks(spec, layout, uneven, structures, () => Infinity).complexes;
  assert.ok(graded.gradeCourt);
  assert.ok(uneven.heights.sample(graded.walk[0]).height > basinWaterHeight);
  assert.ok(Math.abs(uneven.heights.sample(graded.entrance.to).height - graded.roadHeight) < .02);
  assert.ok(graded.walk.every(point => !templeWallBlocks(point, graded.walls)));
});

test("a regional brief fits a seeded basin between roads and preserves its base role and density", async () => {
  const draft = worldIntent.parse({
    version: 1, name: "Flood board", mode: "mission", width: 160, height: 144,
    fortifiedBases: true, starts: ["Depot"], objective: "Beacon",
    campaignRelays: [{ id: "Nest", captureGarrison: true, holdSeconds: 8 }, "Fields"],
    playableBounds: { left: 8, bottom: 8, right: 152, top: 136 },
    referenceDensity: { width: 160, height: 144, doodads: 1180 },
    basins: [{ sector: "southeast", radiusX: 10, radiusY: 8 }],
    zones: [
      { id: "Depot", sector: "southwest", artRole: "terran" },
      { id: "Fields", sector: "west", farmPlot: { radius: 7 }, landform: "plain" },
      { id: "Nest", sector: "northwest", artRole: "zerg", zergBase: "satellite", zergGarrison: true },
      { id: "Beacon", sector: "northeast" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria" })),
    links: [
      { from: "Depot", to: "Fields" }, { from: "Fields", to: "Nest" },
      { from: "Fields", to: "Beacon" },
    ],
  });
  const set = { id: "Agria", cliffs: [], sourcePaths: [], textures: ["AgriaDirt", "AgriaRock"] };
  const { spec, layout, structures } = await compileWorldIntent(draft, 315, [set]);
  assert.equal(spec.decorTarget, 1180);
  const nest = layout.defense?.bases.find(base => base.id === "Nest");
  assert.equal(nest?.zergBase, "satellite");
  assert.equal(nest.zergGarrison, true);
  assert.deepEqual(nest.minerals, []);
  assert.deepEqual(nest.workers, []);
  assert.ok(!nest.support.some(site => site.id === "VespeneGeyser"));
  assert.deepEqual(nest.garrison?.map(unit => unit.id), ["Zergling", "Zergling", "Zergling", "Roach"]);
  assert.equal(layout.defense?.bases.find(base => base.id === "Depot")?.minerals.length, 8);
  assert.equal(layout.campaignRelays?.find(relay => relay.id === "Nest")?.captureGarrison, true);
  assert.throws(() => planWorld(resolveWorldSpec({
    ...spec, campaignRelays: [{ id: "Fields", captureGarrison: true }, "Nest"],
  })), /WORLD_RELAY_CAPTURE_REQUIRES_GARRISON/);
  assert.equal(layout.farmPlots?.[0]?.zone, "Fields");
  assert.equal(structures.pools.length, 1);
  const pool = structures.pools[0];
  assert.ok(pool.outline && pool.outline.points.length >= 20);
  const length = Math.max(...pool.outline.points.flatMap(a =>
    pool.outline!.points.map(b => Math.hypot(a.x - b.x, a.y - b.y))));
  assert.ok(length >= 30);
  assert.ok(pool.outline.points.some((point, i, ring) => {
    const before = ring[(i + ring.length - 1) % ring.length], after = ring[(i + 1) % ring.length];
    return (point.x - before.x) * (after.y - point.y) - (point.y - before.y) * (after.x - point.x) < 0;
  }));
  assert.ok(pool.x > 100 && pool.y < 65);
  assert.deepEqual((await compileWorldIntent(draft, 315, [set])).spec.pools, spec.pools);
});

test("Haven uses the shared winding roads and wooded junction with its native palette", async () => {
  const draft = worldIntent.parse({
    version: 1, name: "Woodland crossroads", mode: "mission", width: 112, height: 112,
    starts: ["Camp"], objective: "Lookout",
    zones: [
      { id: "Camp", sector: "south" }, { id: "Fork", sector: "center" },
      { id: "Lookout", sector: "north" }, { id: "WestFarm", sector: "west" },
      { id: "EastGrove", sector: "east" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Haven" })),
    links: [
      { from: "Camp", to: "Fork", character: "main" },
      { from: "Fork", to: "Lookout", character: "main" },
      { from: "WestFarm", to: "Fork", character: "service" },
      { from: "Fork", to: "EastGrove", character: "service" },
    ],
  });
  const sets = [{ id: "Haven", cliffs: ["HavenCliff0"], sourcePaths: [],
    textures: ["HavenDirt", "HavenLeaves", "HavenGrassDark", "HavenGrass", "HavenGrassLight",
      "HavenGrassRocky", "HavenRockSmooth", "HavenRockRough"] }];
  const { spec, layout, structures } = await compileWorldIntent(draft, 812641, sets);
  assert.equal(layout.routes[0].surfaceClass, "main");
  assert.equal(layout.routes[2].surfaceClass, "service");
  assert.ok(layout.ruralMeanders?.length);
  const campaign = await loadCampaignLandscape(spec, layout, sets, structures);
  const surface = compileWorldSurface(spec, layout, sets, campaign, structures);
  assert.ok(surface.ruralWoodland.some(belt => belt.junction === "Fork" && belt.westShoulder));
  const leaves = surface.textureBanks[0].layers.find(layer => layer.id === "HavenLeaves");
  assert.ok(leaves && leaves.maskWeight > 0);
});

test("a compact mission lengthens narrow basins without moving its high-ground bases or flooding routes", async () => {
  const draft = worldIntent.parse({
    version: 1, name: "Mill country", mode: "mission", width: 120, height: 120,
    decorTarget: 600,
    fortifiedBases: true, starts: ["Depot"], objective: "Granary",
    campaignRelays: ["HillNest", "Rookery"],
    playableBounds: { left: 8, bottom: 8, right: 112, top: 112 },
    basins: [
      { sector: "south", radiusX: 11, radiusY: 5 },
      { sector: "north", radiusX: 11, radiusY: 5 },
    ],
    zones: [
      { id: "Depot", sector: "southwest", artRole: "terran" },
      { id: "Rookery", sector: "northwest", artRole: "zerg", zergBase: "brood", zergGarrison: true },
      { id: "HillNest", sector: "southeast", artRole: "zerg", zergBase: "satellite", zergGarrison: true },
      { id: "Granary", sector: "northeast", landform: "plain" },
      { id: "MillCrossing", sector: "center", landform: "plain" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Agria" })),
    links: [
      { from: "Depot", to: "MillCrossing", character: "main" },
      { from: "MillCrossing", to: "Granary", character: "main" },
      { from: "Depot", to: "Rookery", character: "service" },
      { from: "Rookery", to: "Granary", character: "service" },
      { from: "Depot", to: "HillNest", character: "service" },
      { from: "HillNest", to: "Granary", character: "service" },
    ],
  });
  const sets = [{ id: "Agria", cliffs: ["AgriaCliff0", "AgriaCliff1"], sourcePaths: [],
    textures: ["AgriaDirt", "AgriaDirtRough", "AgriaRock", "AgriaGrassYellow", "AgriaGrassGreen",
      "AgriaFoliage", "AgriaCrops", "AgriaConcrete"] }];
  const dry = await compileWorldIntent({ ...draft, basins: undefined }, 18472, sets);
  const { layout, structures, spec } = await compileWorldIntent(draft, 18472, sets);
  assert.deepEqual(layout.zones.map(zone => zone.center), dry.layout.zones.map(zone => zone.center));
  assert.deepEqual(layout.defense?.bases.map(base => base.gates), dry.layout.defense?.bases.map(base => base.gates));
  assert.deepEqual(layout.defense?.bases.map(base => base.gates.length), [2, 2, 1]);
  const depot = layout.defense!.bases[0];
  const verticalRoute = depot.gates.find(gate => gate.top.x === gate.landing.x)!;
  const deckY = verticalRoute.center.y + (verticalRoute.top.y - verticalRoute.center.y) * .75;
  for (const x of [verticalRoute.center.x - 4, verticalRoute.center.x + 4])
    assert.ok(depot.strokes.some(({ area, parameters }) => parameters.level === 2 &&
      deckY >= area.minY && deckY <= area.maxY && x >= area.minX && x <= area.maxX));
  assert.equal(structures.pools.length, 2);
  for (const pool of structures.pools) {
    assert.ok(pool.radiusX >= 9 && pool.radiusY >= 4 && pool.radiusX > 1.7 * pool.radiusY);
    assert.ok(pool.outline?.points.every(point => layout.routes.every(route => routeEdgeDistance(point, route) >= 3)));
  }
  assert.ok(structures.pools.every(pool => pool.outline?.points.length === 32 && pool.radiusX >= 14));
  const tight = await compileWorldIntent({ ...draft, width: 96, height: 96, decorTarget: 759,
    playableBounds: { left: 8, bottom: 8, right: 88, top: 88 } }, 18473, sets);
  assert.deepEqual(tight.layout.defense?.bases.map(base => base.gates.length), [2, 2, 1]);
  assert.equal(tight.structures.pools.length, 2);
  assert.ok(tight.structures.pools[0].y < 48 && tight.structures.pools[1].y > 48);
  for (const pool of tight.structures.pools) {
    assert.ok(pool.radiusX >= 9 && pool.radiusY >= 4);
    assert.ok(pool.outline?.points.every(point =>
      tight.layout.routes.every(road => routeEdgeDistance(point, road) >= 3)));
  }
  const campaign = await loadCampaignLandscape(spec, layout, sets);
  const surface = compileWorldSurface(spec, layout, sets, campaign);
  const state = parseState(surface.files);
  assert.ok(surface.regionalBaseContours.length > 0);
  for (const { rows } of surface.regionalBaseContours) {
    for (const row of rows) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const point = { x, y: row.minY + 1 };
      assert.equal(state.heights.mask(point.x, point.y) & 255, 2);
      assert.ok(layout.routes.every(road => routeEdgeDistance(point, road) >= 2.6));
      assert.ok(structures.pools.every(pool => !poolOverlaps(pool, point, 4.2)));
    }
  }
  assert.ok(surface.agriaForestCrests.length > 0);
  for (const crest of surface.agriaForestCrests) {
    assert.ok(crest.cells > crest.canopyCells && crest.canopyCells > 0);
    for (const row of crest.crown) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const point = { x, y: row.minY + 1 };
      assert.equal(state.heights.mask(point.x, point.y) & 255, 3);
      for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2])
        assert.ok(crest.rows.some(shoulder => areaDistance(shoulder, { x: point.x + dx, y: point.y + dy }) > 0));
      assert.ok(layout.routes.every(route => routeEdgeDistance(point, route) > 3));
      assert.ok(structures.pools.every(pool => !poolOverlaps(pool, point, 3)));
    }
  }
  const palette = { resolve: async ({ id }: { id: string }) => {
    const scale = id === "WindTurbine" ? 2 : id === "Garage" ? 1.4 : .6;
    return { actor: { id }, footprint: id === "Garage" ? ["FootprintDoodad3x3"] : [], measured: { measurement: {
      bounds: { min: [-scale, -scale, 0], max: [scale, scale, scale * 2] },
    } } } as DecorModel;
  } };
  const result = await placeRegionalBaseScenes(surface.defense!.bases, spec, layout, state, structures, palette, []);
  const { objective } = result;
  assert.equal(objective?.status, "placed");
  assert.equal(objective.members[0].catalogId, "WindTurbine");
  const goal = layout.zones.find(({ id }) => id === spec.objective)!.center;
  for (const point of objective.footprint) {
    assert.ok(Math.hypot(point.x - goal.x, point.y - goal.y) >= 5.5);
    assert.ok(layout.routes.every(route => routeEdgeDistance(point, route) > .8));
  }
  assert.ok(objective.reservations.every(reservation => result.reservations.includes(reservation)));
  const { routeLandmark } = result;
  assert.ok(routeLandmark);
  assert.equal(routeLandmark.zone, "MillCrossing");
  assert.equal(routeLandmark.members[0].catalogId, "Garage");
  assert.ok(routeLandmark.footprint.every(point =>
    layout.routes.filter(route => route.kind === "road").every(route => routeEdgeDistance(point, route) >= 1.15)));
  assert.ok(Math.abs(state.heights.sample(routeLandmark.entrance).height -
    state.heights.sample(routeLandmark.join).height) < .68);
  assert.ok(routeLandmark.reservations.every(reservation => result.reservations.includes(reservation)));
  const sameApproach = await placeRegionalBaseScenes(surface.defense!.bases, spec, layout, state, structures, palette,
    [{ ...routeLandmark.join, radius: 2, passage: true }]);
  assert.deepEqual(sameApproach.routeLandmark?.entrance, routeLandmark.entrance);
  const wideFootprint = await placeRegionalBaseScenes(surface.defense!.bases, spec, layout, state, structures, {
    async resolve(request) {
      const model = await palette.resolve({ id: request.id! });
      return request.id === "Garage" ? { ...model, footprint: ["FootprintDoodad32x4"] } : model;
    },
  }, []);
  assert.equal(wideFootprint.routeLandmark?.members[0].catalogId, "WindTurbine");
  const heightBefore = Buffer.from(state.sources.get("t3HeightMap")!);
  const yard = paintRegionalRouteYard(routeLandmark, spec, layout, state, structures, surface.textureBanks);
  assert.equal(yard?.finish, "AgriaConcrete");
  assert.ok(yard.texels > 0 && yard.finishIncrease > 0 && yard.approachTexels > 0);
  assert.deepEqual(state.sources.get("t3HeightMap"), heightBefore);

  const farmBrief = { ...draft, decorTarget: 1186 };
  for (const [seed, minimumFields] of [[18473, 2], [18474, 4]]) {
    const generated = await compileWorldIntent(farmBrief, seed, sets);
    const farms = generated.layout.farmPlots ?? [];
    assert.ok(farms.length >= minimumFields, "farm sites across seed " + seed);
    const massif = generated.layout.regionalMassif;
    assert.ok(massif && massif.cells >= 105);
    for (const row of massif.rows) for (let x = row.minX + 1; x < row.maxX; x += 2)
      for (const farm of farms)
        assert.ok(farmClearance(farm, { x, y: row.minY + 1 }) >= 2.45);
    const landscape = await loadCampaignLandscape(generated.spec, generated.layout, sets, generated.structures);
    const terrain = parseState(compileWorldSurface(generated.spec, generated.layout, sets, landscape).files);
    assert.ok(terrain.visibility);
    for (const farm of farms) {
      assert.ok(farm.access);
      const { from, entrance } = farm.access;
      const run = Math.ceil(Math.hypot(entrance.x - from.x, entrance.y - from.y));
      for (let i = 0; i <= run; i++) {
        const x = from.x + (entrance.x - from.x) * i / run;
        const y = from.y + (entrance.y - from.y) * i / run;
        assert.equal(terrain.heights.mask(Math.round(x), Math.round(y)) & 255, 1, "field access tier");
        assert.equal(terrain.visibility.raw(Math.floor(x), Math.floor(y)) & 5, 0, "field access cliff flags");
      }
    }
  }
  await verifyCompactShore(draft, 18473, sets, 527);
});

test("80- and 88-cell volcanic missions keep both basins and all five ramp landings", async () => {
  const draft = worldIntent.parse({
    version: 1, name: "Narrow volcanic valley", mode: "mission", width: 88, height: 88,
    fortifiedBases: true, decorTarget: 297, starts: ["Command"], objective: "PressureStation",
    campaignRelays: ["CinderPicket", "CinderBrood"],
    playableBounds: { left: 8, bottom: 8, right: 80, top: 80 },
    basins: [
      { sector: "south", radiusX: 11, radiusY: 5 },
      { sector: "north", radiusX: 11, radiusY: 5 },
    ],
    zones: [
      { id: "Command", sector: "southwest", artRole: "terran" },
      { id: "CinderBrood", sector: "northwest", artRole: "zerg", zergBase: "brood", zergGarrison: true },
      { id: "CinderPicket", sector: "southeast", artRole: "zerg", zergBase: "satellite", zergGarrison: true },
      { id: "PressureStation", sector: "northeast", landform: "plain" },
      { id: "Crucible", sector: "center", landform: "plain" },
    ].map(zone => ({ ...zone, biome: "natural", tileSet: "Redstone" })),
    links: [
      { from: "Command", to: "Crucible", character: "main" },
      { from: "Crucible", to: "PressureStation", character: "main" },
      { from: "Command", to: "CinderBrood", character: "service" },
      { from: "CinderBrood", to: "PressureStation", character: "service" },
      { from: "Command", to: "CinderPicket", character: "service" },
      { from: "CinderPicket", to: "PressureStation", character: "service" },
    ],
  });
  const sets: TerrainSet[] = [{ id: "Redstone", cliffs: ["RedstoneOrganicCliff"], sourcePaths: [],
    textures: ["RedstoneDirt", "RedstoneRock", "RedstoneLavaCracks", "RedstonePanels", "RedstoneRough",
      "RedstoneRockyDirt", "RedstoneFossils", "RedstoneMud"] }];
  for (const seed of [419027, 419028]) {
    const { layout, spec, structures } = await compileWorldIntent(draft, seed, sets);
    assert.equal(structures.pools.length, 2);
    assert.deepEqual(layout.defense?.bases.map(base => base.gates.length), [2, 2, 1]);
    const landscape = await loadCampaignLandscape(spec, layout, sets, structures);
    const surface = compileWorldSurface(spec, layout, sets, landscape, structures);
    const state = parseState(surface.files);
    assert.ok(state.visibility);
    const side = surface.redstoneCanyons.find(canyon => canyon.sideCut);
    assert.ok(side?.sideCut && side.sideCut.playableCells >= 7, "side canyon opens into the playable ground");
    if (seed === 419028) assert.ok(side.sideCut.adjoiningCells > 0, "extend the established canyon floor");
    for (const row of side.rows) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const point = { x, y: row.minY + 1 };
      assert.equal(state.heights.mask(point.x, point.y) & 255, 0);
      assert.ok(layout.routes.every(route => routeEdgeDistance(point, route) >= 4.25));
      assert.ok(structures.pools.every(pool => !poolOverlaps(pool, point, 5.15)));
    }
    const peaks = surface.ridges.flatMap(ridge => ridge.crown ? [ridge.crown] : []);
    const reservedRidges = surface.ridges.filter(ridge => ridge.reserved);
    assert.ok(reservedRidges.some(ridge => ridge.crown!.cells >= 10), "reserve a broad native summit beside the canyons");
    assert.ok(peaks.length >= 2);
    for (const ridge of reservedRidges)
      assert.ok(surface.ridges.every(other => other === ridge || !other.crown ||
        Math.hypot(ridge.center.x - other.center.x, ridge.center.y - other.center.y) >= 16));
    for (const { role, crown } of surface.ridges) {
      if (role !== "summit" || !crown) continue;
      const dx = Math.max(...crown.rows.map(row => row.maxX)) - Math.min(...crown.rows.map(row => row.minX));
      const dy = Math.max(...crown.rows.map(row => row.maxY)) - Math.min(...crown.rows.map(row => row.minY));
      if (dx > 2 && dy > 2) assert.ok(4 * crown.cells < dx * dy, "crowns avoid rectangular pedestals");
    }
    for (const { rows } of peaks) for (const row of rows)
      for (let x = row.minX + 1; x < row.maxX; x += 2) {
        const y = row.minY + 1;
        assert.equal(state.heights.mask(x, y) & 255, 3);
        assert.ok(layout.routes.every(route => routeEdgeDistance({ x, y }, route) >= 4.25));
        assert.ok(structures.pools.every(pool => !poolOverlaps(pool, { x, y }, 3)));
        for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2])
          assert.ok((state.heights.mask(x + dx, y + dy) & 255) >= 2, "upper cliff keeps its lower collar");
      }
    for (const base of surface.defense!.bases) for (const gate of base.gates) {
      assert.equal(state.heights.mask(gate.landing.x, gate.landing.y) & 255, 1);
      assert.equal(state.visibility.raw(gate.landing.x, gate.landing.y) & 5, 0);
    }
  }
  await verifyCompactShore(draft, 419027, sets, 245);
});

async function verifyCompactShore(draft: ReturnType<typeof worldIntent.parse>, seed: number, sets: TerrainSet[],
  decorTarget: number) {
  const playableBounds = { left: 8, bottom: 8, right: 72, top: 72 };
  const { layout, spec, structures } = await compileWorldIntent({
    ...draft, width: 80, height: 80, playableBounds, decorTarget,
  }, seed, sets);
  assert.deepEqual(spec.playableBounds, playableBounds);
  const { pools } = structures;
  assert.equal(pools.length, 2);
  if (spec.zones[0].tileSet === "Agria")
    assert.ok(layout.farmPlots?.some(plot => plot.bed && plot.access));
  assert.ok(pools[0].bounds.minY < playableBounds.bottom || pools[1].bounds.maxY > playableBounds.top);
  assert.ok(pools.every(({ bounds }) => bounds.minX >= 5 && bounds.minY >= 5 &&
    bounds.maxX <= 75 && bounds.maxY <= 75));
  const landscape = await loadCampaignLandscape(spec, layout, sets, structures);
  const surface = compileWorldSurface(spec, layout, sets, landscape, structures);
  const state = parseState(surface.files);
  assert.ok(surface.defense && state.visibility);
  if (spec.zones[0].tileSet === "Redstone") {
    const mesa = surface.ridges.find(ridge => ridge.role === "mesa");
    assert.ok(mesa?.crown && mesa.crown.cells >= 3);
    assert.ok(surface.ridges.some(ridge => ridge.role === "canyon"));
    for (const row of mesa.rows)
      for (let x = row.minX + 1; x < row.maxX; x += 2) {
        const center = { x, y: row.minY + 1 };
        assert.ok(layout.routes.every(route => routeEdgeDistance(center, route) >= 4.25));
        assert.ok(pools.every(pool => !poolOverlaps(pool, center, 3)));
      }
    for (const row of mesa.crown.rows)
      for (let x = row.minX + 1; x < row.maxX; x += 2)
        assert.equal(state.heights.mask(x, row.minY + 1) & 255, 3);
  }
  assert.deepEqual(surface.defense.bases.map(base => base.gates.length), [2, 2, 1]);
  for (const base of surface.defense.bases) for (const { landing, top } of base.gates) {
    assert.equal(state.heights.mask(landing.x, landing.y) & 255, 1);
    assert.equal(state.heights.mask(top.x, top.y) & 255, 2);
    assert.equal(state.visibility.raw(landing.x, landing.y) & 5, 0);
  }
  const tiles = poolWaterAreas(pools, spec.width, spec.height);
  const wet = [0, 0];
  for (let y = playableBounds.bottom; y <= playableBounds.top; y++)
    for (let x = playableBounds.left; x <= playableBounds.right; x++) {
      const point = { x, y };
      if (state.heights.z(x, y) >= basinWaterHeight || !tiles.some(tile => areaDistance(tile, point) >= 0)) continue;
      assert.ok(layout.routes.every(route => routeEdgeDistance(point, route) >= 0));
      const index = pools.findIndex(pool => areaDistance(pool.outline!, point) >= 0);
      if (index >= 0) wet[index]++;
    }
  assert.ok(wet.every(count => count >= 32));
}

test("Agria reference dressing favors local vegetation and grounded generic details", async () => {
  const evidence = await readDecorEvidence();
  const seen = new Set(["AgriaTree", "Rock"]);
  for (const id of ["AgriaTree", "HavenFoliage", "Rock"]) assert.ok(fitsAgriaHabitat(evidence, id, seen));
  for (const id of ["ZerusLargeTree", "ZerusBrambles", "Purifier_Trees_Giant", "CharCrystalLarge", "CharCrystalHuge"])
    assert.ok(!fitsAgriaHabitat(evidence, id, seen));
});

test("stock decor covers missions and training and guides automatic references", async () => {
  const catalog = new StyleCatalog();
  const lab = await catalog.query({ mission: "zlab02", limit: 3 });
  assert.ok("mission" in lab && lab.mission);
  assert.equal(lab.mission.types, 90);
  assert.equal(lab.mission.instances, 1212);
  assert.equal(lab.items[0].id, "Decal");
  assert.equal(lab.compositionRules?.marking?.placement, "layout");
  const evolution = await catalog.query({ section: "missions", query: "evolution" });
  const challenges = await catalog.query({ section: "missions", query: "challenge" });
  assert.ok("total" in evolution && "total" in challenges);
  assert.equal(evolution.total, 7);
  assert.equal(challenges.total, 9);

  const { spec, layout } = await compileWorldIntent(mission, 197, palettes);
  assert.equal(spec.decorReference, "auto");
  const automatic = await selectDecorCoverage(layout, spec.decorReference);
  const forest = automatic.zones.find((zone) => zone.id === "Forest")!;
  const laboratory = automatic.zones.find((zone) => zone.id === "Lab")!;
  assert.ok(
    forest.trainingSources.some(
      ({ mission, role }) => mission === "zevolutionroach" && role === "evolution",
    ),
  );
  assert.ok(forest.trainingSources.some(({ role }) => role === "challenge"));
  assert.equal(laboratory.reference?.mission, "zlab02");
  assert.equal(laboratory.reference?.match, "family");
  assert.equal(automatic.minimum, laboratory.reference?.eligibleTypes);
  const explicit = await selectDecorCoverage(layout, "zevolutionroach");
  assert.equal(
    explicit.zones.find((zone) => zone.id === "Forest")?.reference?.mapRole,
    "evolution",
  );
  assert.equal(explicit.zones.find((zone) => zone.id === "Forest")?.reference?.match, "requested");
  await assert.rejects(
    selectDecorCoverage(layout, "zstorylab"),
    /WORLD_DECOR_REFERENCE_UNAVAILABLE/,
  );
});

test("an intent keeps its material and markings as the route changes across seeds", async () => {
  const markings = [{ variation: 3, material: "BelShir_2", spacing: 5, start: 0.1, end: 0.9 }];
  const intent = worldIntent.parse({
    ...mission,
    zones: [
      { ...mission.zones[0], materials: { road: "BelShir_2" } },
      { id: "Clearing", biome: "natural", tileSet: "BelShir", sector: "north" },
    ],
    objective: "Clearing",
    links: [{ from: "Forest", to: "Clearing", kind: "route", markings }],
  });
  const plans = await Promise.all([197, 317, 911].map(seed => compileWorldIntent(intent, seed, palettes)));
  assert.equal(new Set(plans.map(({ layout }) => JSON.stringify(layout.routes[0].points))).size, 3);
  for (const { layout } of plans) {
    assert.deepEqual(layout.routes[0].markings, [{ ...markings[0], offset: 0, rotationOffset: 0 }]);
    assert.equal(layout.zones[0].materials?.road, "BelShir_2");
  }
  assert.equal(worldIntent.safeParse({ ...intent, links: [{ ...intent.links[0], kind: "bridge" }] }).success, false);
});

test("mission intent carries group relationships and unpainted travel into the world plan", async () => {
  const intent = worldIntent.parse({
    ...mission,
    zones: [mission.zones[0], { id: "Clearing", biome: "natural", tileSet: "BelShir", sector: "north",
      decorGroups: [
        { id: "Bench", placement: { kind: "relative", target: "Camp", side: "left", distance: 7 },
          members: [{ actor: "BenchProp", count: 2 }] },
        { id: "Camp", placement: { kind: "anchor", offset: { x: 7, y: 6 }, heading: 90 },
          members: [{ actor: "CampProp" }] },
      ],
    }],
    objective: "Clearing",
    links: [{ from: "Forest", to: "Clearing", kind: "passage" }],
  });
  const plans = await Promise.all([197, 911].map(seed => compileWorldIntent(intent, seed, palettes)));
  for (const { layout } of plans) {
    assert.deepEqual(layout.decorGroups.map(group => group.id), ["Camp", "Bench"]);
    assert.equal(layout.routes[0].kind, "passage");
    assert.equal(layout.routes[0].trail, undefined);
  }
  assert.notDeepEqual(plans[0].layout.zones[1].center, plans[1].layout.zones[1].center);
  assert.deepEqual(plans[0].layout.decorGroups, plans[1].layout.decorGroups);
});

test("one mission brief produces repeatable and distinct routes, crossings and interiors", async () => {
  const seeds = [197, 317, 911];
  const designs = await Promise.all(
    seeds.map((seed) => compileWorldIntent(mission, seed, palettes)),
  );
  assert.deepEqual(designs[0], await compileWorldIntent(mission, seeds[0], palettes));
  const distinct = (select: (layout: (typeof designs)[number]) => unknown) =>
    new Set(designs.map((layout) => JSON.stringify(select(layout)))).size;
  assert.equal(
    distinct(({ structures }) => structures.crossings[0].center),
    3,
  );
  assert.equal(
    distinct(({ layout }) => layout.routes[0].points.slice(1, -1)),
    3,
  );
  assert.equal(
    distinct(({ structures }) =>
      structures.facility.spaces.map((room) => [room.role, room.center]),
    ),
    3,
  );
  assert.ok(
    distinct(({ structures }) =>
      structures.facility.passages.map((p) => p.ports.map((port) => port.space.role)),
    ) >= 2,
  );
  for (const { layout, structures } of designs) {
    assert.ok(layout.routes[0].trail);
    assert.equal(structures.perimeter.filter((edge) => edge.spans.length === 2).length, 1);
    assert.equal(structures.facility.terraces[0].stairs.length, 1);
    const storage = structures.facility.spaces.find((space) => space.role === "storage")!;
    const cargo = storage.fixtures.filter((fixture) => isCargoProp(fixture.actor));
    assert.equal(
      cargo.reduce((count, row) => count + row.count, 0),
      7,
    );
    assert.ok(new Set(cargo.map(({ inset }) => inset)).size > 1);
    assert.equal(storage.cargoBays?.[0].kind, "freight");
    assert.ok(storage.fixtures.some(({ actor }) => actor === "LandingLights"));
  }
  await assert.rejects(
    compileWorldIntent({ ...mission, textureBudget: 8 }, 197, palettes),
    /WORLD_INTENT_TEXTURE_BUDGET/,
  );
});

test("a shared palette keeps forest materials on the forest side and lab floors on the lab side", async () => {
  const sets = palettes.slice(0, 2).map((set) => ({
    ...set,
    cliffs: [set.id === "BelShir" ? "BelShirCliff0" : "LabCliff1"],
    textures: set.id === "BelShir"
      ? ["BelShirGrassDark", "BelShirGrassLight", "BelShirDirtDark", "BelShirDirtLight", "BelShirBrush"]
      : set.textures,
  }));
  const request = worldIntent.parse({ ...mission, texturePolicy: "shared", textureBudget: 8 });
  const { spec, layout, structures } = await compileWorldIntent(request, 317, sets);
  assert.equal(spec.sharedPalette?.length, 8);
  assert.equal(new Set(spec.sharedPalette?.map(({ tileSet }) => tileSet)).size, 2);
  assert.equal(layout.sets.length, 1);
  assert.ok(layout.zones.every((zone) => zone.bank === 0));
  assert.equal(layout.zones.find((z) => z.id === "Lab")!.tileSet, "UmojaEx3");
  const { physical, logical } = resolveSharedPalette(sets, spec.sharedPalette!);
  const campaign = await loadCampaignLandscape(spec, layout, physical, structures, logical);
  const surface = compileWorldSurface(spec, layout, physical, campaign, structures, logical);
  assert.equal(surface.textureBanks[0].blockCount, (spec.width * spec.height) / 64);
  assert.ok(surface.textureBanks[0].layers.every(({ maskWeight }) => maskWeight > 0));
  const state = parseState(surface.files);
  const forest = layout.zones[0].center;
  const weights = state.masks!.weights(forest.x * 8 + 4, forest.y * 8 + 4);
  assert.ok(weights.some((weight) => weight > 0));
  for (const layer of surface.textureBanks[0].layers) {
    if (layer.sourceTileSet === "UmojaEx3") assert.equal(weights[layer.slot], 0, layer.id);
  }
  await assert.rejects(
    compileWorldIntent({ ...request, textureBudget: 3 }, 317, sets),
    /WORLD_SHARED_PALETTE_BUDGET: UmojaEx3\/path/,
  );
  const short = sets.map((set) => ({ ...set, textures: ["Common"] }));
  const overlapping = await compileWorldIntent({ ...request, textureBudget: 1 }, 317, short);
  assert.equal(overlapping.spec.sharedPalette?.length, 1);
  assert.equal(resolveSharedPalette(short, overlapping.spec.sharedPalette!).logical.length, 2);
  assert.throws(() => resolveSharedPalette(sets, [{ id: "Missing", tileSet: "UmojaEx3" }]),
    /WORLD_SHARED_TEXTURE_UNAVAILABLE/);
});

test("dry natural boundaries feather both source palettes and retain the reserved trail height", async () => {
  const sets: TerrainSet[] = [
    { id: "BelShir", textures: ["BelShirGrassDark", "BelShirDirtDark", "BelShirBrush"], cliffs: [], sourcePaths: [] },
    { id: "Char", textures: ["CharRock", "CharDirtLight", "CharDirt"], cliffs: [], sourcePaths: [] },
  ];
  const brief = worldIntent.parse({
    version: 1, name: "Dry border", mode: "mission", width: 64, height: 64,
    zones: [
      { id: "Forest", tileSet: "BelShir", biome: "natural", sector: "west" },
      { id: "Ash", tileSet: "Char", biome: "natural", sector: "east" },
    ],
    starts: ["Forest"], objective: "Ash",
    links: [{ from: "Forest", to: "Ash", kind: "route" }],
    texturePolicy: "shared",
  });
  const { spec, layout, structures } = await compileWorldIntent(brief, 317, sets);
  assert.equal(spec.blendNaturalBoundaries, true);
  const { physical, logical } = resolveSharedPalette(sets, spec.sharedPalette!);
  const soft = compileWorldSurface(spec, layout, physical, undefined, structures, logical);
  const plain = compileWorldSurface({ ...spec, blendNaturalBoundaries: undefined }, layout, physical, undefined, structures, logical);
  const masks = parseState(soft.files).masks!;
  const control = parseState(plain.files).masks!;
  assert.ok((soft.transitionTexels ?? 0) > 6000);
  const forest = spec.sharedPalette!.flatMap((slot, i) => slot.tileSet === "BelShir" ? [i] : []);
  let overlapped = 0;
  const centerLines = new Set<number>();
  for (let y = 8; y < 56; y++) {
    for (let x = 8; x < 56; x++) {
      const weights = masks.weights(x * 8 + 4, y * 8 + 4);
      const total = weights.reduce((a, b) => a + b, 0);
      assert.equal(total, 15);
      const forestWeight = forest.reduce((sum, slot) => sum + weights[slot], 0);
      if (forestWeight > 0 && forestWeight < 15) overlapped++;
      if (forestWeight === 7 || forestWeight === 8) centerLines.add(x);
      const unblended = forest.reduce((sum, slot) => sum + control.get(x * 8 + 4, y * 8 + 4, slot), 0);
      assert.ok(unblended === 0 || unblended === 15);
    }
  }
  assert.ok(overlapped > 100);
  assert.ok(centerLines.size > 2);
  const state = parseState(soft.files);
  for (const point of layout.routes[0].points) {
    assert.ok(Math.abs(state.heights.z(point.x, point.y) - 4) < 0.002);
  }
  assert.deepEqual(compileWorldSurface(spec, layout, physical, undefined, structures, logical).files, soft.files);
});

test("city defaults reserve a main street and distinct uses of adjoining blocks", async () => {
  const request = worldIntent.parse({
    ...mission,
    name: "City",
    zones: [
      mission.zones[0],
      { id: "Lab", biome: "engineered", tileSet: "Korhal", sector: "north", layout: "city" },
    ],
  });
  const { structures } = await compileWorldIntent(request, 197, palettes);
  assert.equal(structures.facility.spaces[0].id, "MainStreet");
  assert.ok(
    structures.facility.spaces.some(
      (space) => space.id !== "MainStreet" && space.role === "courtyard",
    ),
  );
});

test("room passports fit role-specific modules around aisles and on a raised work surface", async () => {
  const request = worldIntent.parse({
    ...mission,
    zones: [
      mission.zones[0],
      {
        ...mission.zones[1],
        rooms: [
          { role: "lab", activity: "containment", placement: "upper", density: "busy" },
          { role: "command", activity: "briefing", placement: "island" },
          "storage",
          { role: "production", condition: "abandoned" },
        ],
      },
    ],
  });
  const { structures } = await compileWorldIntent(request, 317, palettes);
  const deck = structures.facility.terraces[0].area;
  const terrace = structures.facility.terraces[0];
  const stair = terrace.stairs[0];
  assert.equal(terrace.faceStyle, "square");
  const across = stair.side === "north" || stair.side === "south" ? "x" : "y";
  assert.equal(
    stair.at,
    across === "x" ? (deck.minX + deck.maxX) / 2 : (deck.minY + deck.maxY) / 2,
  );
  const deckInsets = structures.facility.spaces.find(({ role }) => role === "lab")!.inlays[0];
  const deckBuffer = {
    south: deckInsets.min.y - deck.minY,
    north: deck.maxY - deckInsets.max.y,
    west: deckInsets.min.x - deck.minX,
    east: deck.maxX - deckInsets.max.x,
  };
  assert.equal(deckBuffer[structures.facility.terraces[0].stairs[0].side], 2);
  assert.ok(structures.facility.grounds[0].floorJoints);
  assert.ok(structures.facility.passages.every(({ threshold }) => !threshold));
  assert.equal(structures.facility.spaces[0].trim, structures.facility.spaces[0].floor);
  const mock = {
    resolveAsset: async (id: string) => ({ actor: { id } }),
    resolve: async ({ id, variation }: { id: string; variation: number }) => {
      const halfSize = id === "LandingLights" ? 0.1 : 0.5;
      const longPanel = id === "UmojanLabWallConsoles";
      const halfWidth = longPanel ? 2.12 + variation * 0.03 : halfSize;
      const halfDepth = longPanel ? (variation === 2 ? 2.25 : 0.65) : halfSize;
      const pivot = longPanel ? variation * 0.12 : 0;
      return {
        actor: { id },
        variation,
        variants: longPanel ? ["monitor_00.m3", "monitor_01.m3", "monitor_02.m3"] : [],
        measured: {
          measurement: {
            center: [0, 0, 0.5],
            bounds: {
              min: [pivot - halfWidth, -halfDepth, 0],
              max: [pivot + halfWidth, halfDepth, 1],
            },
            dimensions: { width: 2 * halfWidth, depth: 2 * halfDepth, height: 1 },
          },
        },
      };
    },
    catalog: { pack: async () => ({ sections: { decor: [] } }) },
  } as unknown as DecorPalette;
  const built = await structureObjects(structures, mock, (p) => ({
    ...p,
    z: p.x >= deck.minX && p.x <= deck.maxX && p.y >= deck.minY && p.y <= deck.maxY ? 6 : 4,
  }));
  assert.equal(built.roomCompositions.length, 5);
  const chamber = built.roomCompositions.find(({ activity }) => activity === "containment")!;
  assert.equal(chamber.fitted[0].actor, "UmojanLabZergChamberLarge");
  assert.equal(chamber.fitted[0].position.z, 4);
  assert.ok(chamber.workApproach);
  assert.ok(chamber.secondaryApproach);
  const lowerBench = chamber.fitted.find(({ slot }) => slot === "labBench")!;
  assert.equal(lowerBench.actor, "UmojanLabDissectionTable");
  assert.equal(lowerBench.position.z, 4);
  const lowerConsole = chamber.fitted.find(({ slot }) => slot === "console")!;
  assert.equal(lowerConsole.position.z, 4);
  const analysis = chamber.fitted.filter(({ slot }) => slot === "analysisConsole");
  assert.equal(analysis.length, 3);
  assert.ok(analysis.every(({ actor }) => actor === "UmojanLabWallConsoles"));
  assert.deepEqual(
    analysis.map(({ variation }) => variation),
    [0, 1, 0],
  );
  const low = across === "x" ? "minX" : "minY";
  const high = across === "x" ? "maxX" : "maxY";
  const bank = analysis.map(({ operator }) => operator!.footprint).sort((a, b) => a[low] - b[low]);
  const bankWidth = bank.at(-1)![high] - bank[0][low];
  assert.ok(bankWidth > (deck[high] - deck[low]) * 0.9);
  for (let i = 1; i < bank.length; i++)
    assert.ok(Math.abs(bank[i][low] - bank[i - 1][high] - 0.2) < 1e-6);
  const sideConsoles = chamber.fitted.filter(({ slot }) => slot === "sideConsole");
  assert.equal(sideConsoles.length, 2);
  assert.ok(
    sideConsoles.every(
      ({ actor, position }) =>
        actor === "UmojanLabMonitorFloor" &&
        position.z === 6 &&
        Math.abs(position[across] - stair.at) > Math.abs(analysis[0].position[across] - stair.at),
    ),
  );
  const chamberSpace = structures.facility.spaces.find(({ id }) => id === chamber.space)!;
  const { position: anchor, rotation } = chamber.fitted[0];
  const center = chamberSpace.center;
  const towardInterior =
    (center.x - anchor.x) * Math.sin(rotation) - (center.y - anchor.y) * Math.cos(rotation);
  assert.ok(towardInterior > 0 && Math.abs(Math.sin(2 * rotation)) < 1e-6);
  assert.ok((anchor[across] - center[across]) * (lowerBench.position[across] - center[across]) < 0);
  const rearAxis = across === "x" ? "y" : "x";
  assert.ok(
    (anchor[rearAxis] - center[rearAxis]) *
      (stair.direction === "north" || stair.direction === "east" ? 1 : -1) >
      0,
  );
  assert.ok(analysis.every(({ position }) => position.z === 6));
  assert.equal(
    new Set(analysis.map(({ position }) => (across === "x" ? position.y : position.x))).size,
    1,
  );
  assert.equal(chamber.stairLights.length, 2);
  assert.deepEqual(
    chamber.stairLights.map((pair) => pair[0].z),
    [4, 6],
  );
  for (const [left, right] of chamber.stairLights) {
    assert.equal(left.z, right.z);
    assert.ok(Math.abs((left[across] + right[across]) / 2 - stair.at) < 1e-6);
  }
  assert.ok(built.roomCompositions.find(({ activity }) => activity === "briefing")?.workApproach);
  assert.ok(built.roomCompositions.every(({ fit }) => fit === "placed"));
  const power = built.roomCompositions.find(({ activity }) => activity === "power")!;
  assert.equal(power.lightRuns.length, 0);
  assert.equal(power.stairLights.length, 0);
  assert.ok(power.fitted.every(({ slot }) => slot !== "pathLight"));
  assert.ok(chamber.lightRuns.length + chamber.entryLights.length > 0);
  assert.ok(chamber.fitted.filter(({ slot }) => slot === "sampleStation").length >= 4);
  assert.ok(chamber.fitted.some(({ slot }) => slot === "sampleAux"));
  const gallery = built.roomCompositions.find(({ activity }) => activity === "circulation")!;
  const gallerySpace = structures.facility.spaces.find(({ id }) => id === gallery.space)!;
  const tallGallery = gallerySpace.height > gallerySpace.width;
  const axis = tallGallery ? "x" : "y";
  const roadHalfWidth = (tallGallery ? gallerySpace.width : gallerySpace.height) / 2;
  assert.ok(gallery.galleryLights.length >= 2);
  for (const [a, b] of gallery.galleryLights) {
    assert.equal(a[tallGallery ? "y" : "x"], b[tallGallery ? "y" : "x"]);
    assert.equal((a[axis] + b[axis]) / 2, gallerySpace.center[axis]);
    assert.ok(Math.abs(a[axis] - gallerySpace.center[axis]) > roadHalfWidth);
  }
  assert.equal(gallery.postOutline?.length, 8);
  assert.equal(gallery.postDecal?.actor, "Terran_Target_Splat");
  assert.ok(built.objects.some(({ catalogId }) => catalogId === gallery.postDecal?.actor));
  assert.ok(gallery.fitted.filter(({ slot }) => slot === "postSupply").length >= 2);
  const caps = built.objects.filter(
    ({ catalogId, scale }) => catalogId === terrace.faceActor && scale?.z === 0.16,
  );
  assert.ok(caps.length >= 2);
  const cross = across === "x" ? "y" : "x";
  assert.equal(new Set(caps.map(({ position }) => position[cross])).size, 1);
  const expectedCapAngle =
    (across === "x" ? 0 : Math.PI / 2) +
    (stair.side === "east" || stair.side === "south" ? 0 : Math.PI);
  assert.ok(caps.every(({ rotation }) => rotation === expectedCapAngle));
  for (const report of built.roomCompositions) {
    const planned = structures.facility.spaces.find(({ id }) => id === report.space)!;
    assert.ok(planned.aisles?.length);
    assert.deepEqual(
      report.fitted.filter(({ slot }) => slot === "pathLight").map(({ position }) => position),
      [
        ...report.stairLights.flat(),
        ...report.entryLights.flat(),
        ...report.galleryLights.flat(),
        ...report.lightRuns.flatMap(({ positions }) => positions),
      ],
    );
    for (const { from, to, spacing, positions } of report.lightRuns) {
      assert.ok(positions.length >= 2);
      for (const [i, point] of positions.slice(1).entries()) {
        const previous = positions[i];
        const dx = point.x - previous.x,
          dy = point.y - previous.y;
        assert.ok(Math.abs(Math.hypot(dx, dy) - spacing) < 1e-6);
        assert.ok(Math.abs(dx * (to.y - from.y) - dy * (to.x - from.x)) < 1e-6);
      }
    }
    assert.ok(
      report.fitted.every(
        ({ actor }) => actor !== "UmojanLabConsoleSmall" && actor !== "UmojanLabAlarms",
      ),
    );
    const consoles = report.fitted.flatMap(({ operator, position, slot }) =>
      operator ? [{ ...operator, z: position.z, slot }] : [],
    );
    for (const [i, current] of consoles.entries()) {
      const b = current.footprint,
        a = current.approach;
      const workingSide = {
        north: a.minY >= b.maxY,
        south: a.maxY <= b.minY,
        west: a.maxX <= b.minX,
        east: a.minX >= b.maxX,
      };
      assert.ok(workingSide[current.front]);
      for (const other of consoles
        .slice(0, i)
        .filter((item) => Math.abs(item.z - current.z) < 0.75)) {
        const c = other.footprint;
        const sameBank = current.slot === "analysisConsole" && other.slot === current.slot;
        assert.ok(
          Math.hypot(
            Math.max(0, b.minX - c.maxX, c.minX - b.maxX),
            Math.max(0, b.minY - c.maxY, c.minY - b.maxY),
          ) >=
            (sameBank ? 0.2 : 3) - 1e-6,
        );
      }
    }
    assert.ok(
      report.fitted.every(({ position }) =>
        planned.aisles!.every(
          ({ from, to, width }) => segmentDistance(position, from, to) > width / 2,
        ),
      ),
    );
  }
});

test("ladder and arcade briefs use their existing mode-specific constraints", async () => {
  const common = {
    version: 1,
    name: "Opposite sides",
    width: 144,
    height: 144,
    zones: [
      { id: "One", biome: "natural", tileSet: "BelShir", sector: "west" },
      { id: "Two", biome: "natural", tileSet: "BelShir", sector: "east" },
      { id: "Middle", biome: "natural", tileSet: "BelShir", sector: "center" },
    ],
    links: [
      { from: "One", to: "Middle" },
      { from: "Two", to: "Middle" },
    ],
    starts: ["One", "Two"],
  };
  const ladder = await compileWorldIntent(
    worldIntent.parse({
      ...common,
      mode: "ladder",
      zones: [common.zones[0], { ...common.zones[1], mirrorOf: "One" }, common.zones[2]],
    }),
    197,
    palettes,
  );
  assert.equal(ladder.layout.zones[0].center.x + ladder.layout.zones[1].center.x, 144);
  assert.equal(ladder.layout.expansions.length, 2);
  const arcade = await compileWorldIntent(
    worldIntent.parse({
      ...common,
      mode: "arcade",
      objective: "Middle",
    }),
    197,
    palettes,
  );
  assert.equal(arcade.spec.objective, "Middle");
  assert.equal(arcade.layout.routes.length, 2);
});

test("engineered zones keep cargo props out of ambient scatter", async () => {
  assert.ok(!isCargoProp("Blast_Craters"));
  assert.ok(isCargoProp("JarbanMinor_Pallete_Large"));
  const { spec: generated } = await compileWorldIntent(mission, 197, palettes);
  const spec = resolveWorldSpec({
    ...generated,
    zones: generated.zones.map((zone) =>
      zone.biome === "engineered" ? { ...zone, distinctActors: 1, actors: ["Crate"] } : zone,
    ),
  });
  const layout = planWorld(spec);
  const attempts: string[] = [];
  const palette = {
    resolve: (selector: { id: string }) => {
      attempts.push(selector.id);
      throw Error("unexpected asset lookup");
    },
  } as unknown as DecorPalette;
  await assert.rejects(
    worldDecor(spec, layout, structureLayout(spec, layout), palette, {} as TerrainState),
    /WORLD_DECOR_QUOTA/,
  );
  assert.deepEqual(attempts, []);
});

test("measured workstation fixtures leave an authored aisle clear", async () => {
  const map = {
    version: 1,
    mode: "mission",
    name: "Work aisle",
    width: 64,
    height: 64,
    seed: 1,
    zones: [
      { id: "Entry", biome: "natural", tileSet: "SetA", anchor: { x: 0.2, y: 0.1 } },
      {
        id: "Lab",
        biome: "engineered",
        tileSet: "SetA",
        anchor: { x: 0.2, y: 0.8 },
        facility: {
          spaces: [
            {
              id: "Workbench",
              role: "lab",
              center: { x: 44, y: 46 },
              width: 16,
              height: 16,
              floor: "SetA_1",
              workstations: [{ kind: "experiment", side: "south" }],
            },
          ],
        },
      },
    ],
    starts: ["Entry"],
    objective: "Lab",
    connections: [{ from: "Entry", to: "Lab", kind: "road" }],
  };
  const mock = {
    resolve: async ({ id }: { id: string }) => ({
      actor: { id },
      measured: { measurement: { dimensions: { width: 1, depth: 1, height: 1 } } },
    }),
  } as unknown as DecorPalette;
  const build = (
    aisles: { from: { x: number; y: number }; to: { x: number; y: number }; width: number }[],
    briefing = false,
  ) => {
    const spec = resolveWorldSpec({
      ...map,
      zones: map.zones.map((zone) =>
        zone.facility
          ? {
              ...zone,
              facility: {
                spaces: zone.facility.spaces.map((space) => ({
                  ...space,
                  aisles,
                  ...(briefing
                    ? {
                        workstations: undefined,
                        roomComposition: { focus: { kind: "briefing", side: "north" } },
                      }
                    : {}),
                })),
              },
            }
          : zone,
      ),
    });
    return structureObjects(structureLayout(spec, planWorld(spec)), mock, (p) => ({ ...p, z: 4 }));
  };
  const atNorth = await build([{ from: { x: 39, y: 51 }, to: { x: 49, y: 51 }, width: 3 }]);
  assert.equal(atNorth.facilityObjects[0].fixtures, 4);
  await assert.rejects(
    build([{ from: { x: 39, y: 43 }, to: { x: 49, y: 43 }, width: 3 }]),
    /WORLD_FACILITY_FIXTURE_CLEARANCE: Workbench\/UmojanLabDissectionTable/,
  );
  const briefing = await build([], true);
  assert.deepEqual(
    briefing.objects
      .filter((prop) => prop.scale)
      .map(({ catalogId, scale }) => ({ catalogId, scale })),
    [{ catalogId: "UmojanLabHoloProjector", scale: { x: 1.3, y: 1.3, z: 1.3 } }],
  );
  await assert.rejects(
    build([{ from: { x: 39, y: 48 }, to: { x: 49, y: 48 }, width: 2.4 }], true),
    /WORLD_FACILITY_FIXTURE_CLEARANCE: Workbench\/UmojanLabHoloProjector/,
  );
});

test("Nova preserves one dark lab brief across distinct room and passage layouts", async () => {
  const set: TerrainSet = {
    id: "BlackopsLab_A",
    cliffs: [],
    sourcePaths: [],
    textures: Array.from({ length: 8 }, (_, i) => "BlackOpsLabA" + (i + 1)),
  };
  const request = worldIntent.parse({
    version: 1,
    name: "Nova research annex",
    mode: "mission",
    width: 128,
    height: 128,
    zones: [
      { id: "Access", biome: "engineered", tileSet: set.id, sector: "south", layout: "open" },
      {
        id: "NovaLab",
        biome: "engineered",
        tileSet: set.id,
        sector: "north",
        rooms: [
          { role: "lab", activity: "containment", placement: "upper" },
          { role: "command", activity: "briefing" },
          { role: "storage", activity: "sorting" },
          { role: "production", activity: "power" },
        ],
      },
    ],
    links: [{ from: "Access", to: "NovaLab" }],
    starts: ["Access"],
    objective: "NovaLab",
  });
  const seeds = [197, 317, 911];
  const layouts = await Promise.all(seeds.map((seed) => compileWorldIntent(request, seed, [set])));
  assert.deepEqual(layouts[0], await compileWorldIntent(request, seeds[0], [set]));
  const graphs = layouts.map(({ spec, structures: { facility } }) => {
    assert.deepEqual(spec.decorBudget, { min: 45, max: 65 });
    assert.equal(facility.grounds[0].floorJoints?.actor, "DOM_GroundTrims");
    assert.notEqual(facility.spaces[0].trim, facility.spaces[0].floor);
    const lab = facility.spaces.find(({ role }) => role === "lab")!;
    assert.equal(lab.walls?.actor, "DOM_LabGlassWalls");
    assert.equal(lab.inlays.length, 1);
    assert.equal(facility.terraces[0].stairs.length, 1);
    return facility.passages.map(({ ports }) => ports.map(({ space }) => space.role));
  });
  assert.equal(new Set(graphs.map((graph) => JSON.stringify(graph))).size, 3);
});

test("constructed Aiur and Slayn reserve separate functional pads and trim families", async () => {
  for (const [tileSet, pattern, decoration, joint] of [
    ["Aiur4City", "Aiur4City", "garden", "Protoss_Base_GroundTrim"],
    ["SlaynTemple", "Slayn", "ritual", "Slayn_Road_Inlay"],
  ] as const) {
    const set: TerrainSet = {
      id: tileSet,
      cliffs: [],
      sourcePaths: [],
      textures: Array.from({ length: 8 }, (_, i) => pattern + (i + 1)),
    };
    const request = worldIntent.parse({
      version: 1,
      name: "Protoss settlement",
      mode: "mission",
      width: 128,
      height: 128,
      zones: [
        { id: "Approach", biome: "engineered", tileSet, sector: "south", layout: "open" },
        { id: "Site", biome: "engineered", tileSet, sector: "north" },
      ],
      links: [{ from: "Approach", to: "Site" }],
      starts: ["Approach"],
      objective: "Site",
    });
    const {
      structures: { facility },
    } = await compileWorldIntent(request, 197, [set]);
    assert.equal(facility.grounds[0].floorJoints?.actor, joint);
    assert.ok(
      facility.spaces.some(
        ({ roomComposition }) =>
          roomComposition &&
          "activity" in roomComposition &&
          roomComposition.activity === decoration,
      ),
    );
  }
});

test("a compact facility brief changes its circulation topology without losing room access", async () => {
  for (const [tileSet, texture, layout] of [
    ["BlackopsLab_A", "BlackOpsLabA", "lab"],
    ["Aiur4City", "Aiur4City", "base"],
  ] as const) {
    const set: TerrainSet = {
      id: tileSet,
      cliffs: [],
      sourcePaths: [],
      textures: Array.from({ length: 8 }, (_, i) => texture + (i + 1)),
    };
    for (const sector of ["south", "east", "north", "west"] as const) {
      const intent = worldIntent.parse({
        version: 1,
        name: "Compact facility",
        mode: "mission",
        width: 64,
        height: 64,
        zones: [
          { id: "Arrival", biome: "engineered", tileSet, sector, layout: "open" },
          { id: "Facility", biome: "engineered", tileSet, sector: "center", layout },
        ],
        links: [{ from: "Arrival", to: "Facility" }],
        starts: ["Arrival"],
        objective: "Facility",
        decorBudget: { min: 45, max: 65 },
      });
      for (const [seed, id] of [
        [198, "MainGallery"],
        [199, "CrossHall"],
        [200, "CentralCourt"],
      ] as const) {
        const result = await compileWorldIntent(intent, seed, [set]);
        const { spaces, passages } = result.structures.facility;
        assert.deepEqual(result.spec.decorBudget, { min: 45, max: 65 });
        assert.equal(spaces[0].id, id);
        assert.equal(spaces.length, 5);
        assert.equal(passages.length, 5);
        assert.equal(passages[0].ports[0].side, sector);
        assert.deepEqual(
          passages.slice(1).map((pass) => pass.ports[1].space.id),
          ["Room1", "Room2", "Room3", "Room4"],
        );
        for (const pass of passages.slice(1)) {
          const room = pass.ports[1].space;
          assert.equal(room.openings.length, 1);
          assert.ok(room.aisles?.length);
          assert.equal(
            room.roomComposition &&
              "activity" in room.roomComposition &&
              room.roomComposition.tileSet,
            tileSet,
          );
        }
      }
    }
  }
});
