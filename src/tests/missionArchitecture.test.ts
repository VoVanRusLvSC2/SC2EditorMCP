import assert from "node:assert/strict";
import test from "node:test";
import type { TerrainState } from "../modules/terrain/operations.js";
import { encounterConcentrations } from "../modules/world/comparePlans.js";
import { auditBaseScale } from "../modules/world/baseScale.js";
import type { Survey } from "../modules/world/tacticalScheme.js";
import { missionArchitectureSchema, resolveArchitecture } from "../modules/world/missionArchitecture.js";
import { architectureStoryLayers } from "../modules/world/architectureSurface.js";
import { assertMissionCirculation, assertOperationalCourts, auditMissionArchitecture, measureMissionClearance } from "../modules/world/missionArchitectureAudit.js";
import { protectCourtFloors, resolveOperationalCourts } from "../modules/world/operationalCourts.js";
import { placeArchitectureForces } from "../modules/world/architectureForces.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";
import sharp from "sharp";
import { structureLayout, worldPathing } from "../modules/world/structures.js";
import { decorDensityCells } from "../modules/world/missionFieldSheet.js";
import { regionContours, spatialTriggerIndex } from "../modules/world/missionTriggerSheet.js";

const start = { x: 16, y: 32 }, goal = { x: 48, y: 32 };

test("mission clearance preserves the bounded stencil and exterior obstacle distances", () => {
  for (const [width, height] of [[3, 5], [19, 26], [68, 51]]) {
    const cells = new Uint8Array(width * height);
    for (let i = 0; i < cells.length; i++) cells[i] = Number(i % 79 === 18 || i % 163 === 2);
    const expected = Float32Array.from(cells, (blocked, i) => {
      if (blocked) return 0;
      const x = i % width, y = Math.floor(i / width);
      let nearest = Infinity;
      for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || cells[ny * width + nx])
          nearest = Math.min(nearest, .5 * Math.hypot(Math.max(0, Math.abs(dx) - .5),
            Math.max(0, Math.abs(dy) - .5)));
      }
      return nearest === Infinity ? 3 : nearest;
    });
    assert.deepEqual(measureMissionClearance(cells, width, height), expected);
  }
});

const layout = {
  zones: [{ id: "Start", center: start }, { id: "Goal", center: goal }],
  routes: [{ from: "Start", to: "Goal", points: [start, goal], width: 4 }],
};
const architecture = missionArchitectureSchema.parse({
  goal: "Cross the valley", phases: [{ id: "Crossing", goal: "Reach the pass", front: "Goal", changes: [] }],
  sites: { Start: { action: "Assemble", purpose: "Launch point", actionArea: { ...start, radius: 2 } } },
  routes: [{ between: ["Goal", "Start"], role: "main", reason: "Only dry crossing", risk: 1 }],
  journeys: [{ id: "Valley", title: "Valley crossing", via: ["Start", "Goal"], profiles: ["infantry", "vehicle"],
    requiredProfiles: ["vehicle"] }],
  variation: { fixed: ["Connected valley"], variable: ["Ground wear"] },
});
const raw = { version: 1, name: "Valley", mode: "mission", landscape: "custom", seed: 1, width: 64, height: 64,
  starts: ["Start"], objective: "Goal", zones: [
    { id: "Start", tileSet: "MarSara", biome: "engineered", anchor: { x: .25, y: .5 } },
    { id: "Goal", tileSet: "MarSara", biome: "engineered", anchor: { x: .75, y: .5 } }],
  connections: [{ from: "Start", to: "Goal", kind: "road", width: 4 }], architecture };

test("architecture resolves ordered journeys and rejects nonexistent and mismatched alternatives", () => {
  const spec = resolveWorldSpec(raw);
  const plan = resolveArchitecture(spec, layout)!;
  assert.equal(plan.routes[0].role, "main");
  assert.deepEqual(plan.journeys[0].options[0].stops, [start, goal]);
  assert.equal(plan.journeys[0].options[0].risk, 1);
  assert.throws(() => resolveArchitecture(spec, { ...layout, routes: [] }), /UNKNOWN_ROUTE/);
  const invalid = structuredClone(spec);
  invalid.architecture!.journeys[0].alternatives.push({ title: "Backwards", via: ["Goal", "Start"] });
  assert.throws(() => resolveArchitecture(invalid, layout), /ALTERNATIVE_ENDPOINTS/);
});

test("campaign light anchors accept stock light actors in the map margin", () => {
  const light = { actor: "LightOmniRedLarge", at: { x: 2, y: 58 }, purpose: "Illuminate the service gate" };
  const spec = resolveWorldSpec({ ...raw, playableBounds: { left: 8, bottom: 8, right: 56, top: 56 },
    architecture: { ...architecture, localLights: [light] } });
  assert.doesNotThrow(() => resolveArchitecture(spec, layout));
  assert.equal(spec.architecture!.localLights![0].heightAboveGround, 0);
  spec.architecture!.localLights![0].at.x = 64;
  assert.throws(() => resolveArchitecture(spec, layout), /LOCAL_LIGHT_OUTSIDE_MAP/);
  assert.equal(missionArchitectureSchema.safeParse({ ...architecture,
    localLights: [{ ...light, actor: "MetalWall" }] }).success, false);
});

test("Terran headquarters get a native plateau unless the design keeps a base low", () => {
  const forceGroups = [{ site: "Goal", id: "Headquarters", owner: 2, role: "garrison",
    position: { x: 48, y: 32, radius: 5 }, members: [{ catalogId: "CommandCenter", radius: 2.5,
      count: 1, stationary: true, plots: [{ x: 48, y: 32 }] }] }];
  const make = (baseCliffs: unknown) => resolveWorldSpec({ ...raw, architecture: { ...architecture, forceGroups, baseCliffs } });
  const spec = make({ cliff: "MarSaraCliff1" });
  const features = structureLayout(spec, planWorld(spec)).facility.terraces;
  assert.equal(features.length, 1);
  assert.equal(features[0].zone, "Goal");
  assert.equal(features[0].cliff, "MarSaraCliff1");
  assert.equal(features[0].stairs[0].side, "west");
  const flat = make({ sites: { Goal: { mode: "flat", reason: "Preserve the open approach" } } });
  assert.equal(structureLayout(flat, planWorld(flat)).facility.terraces.length, 0);
  const bad = make({ sites: { Start: { mode: "flat", reason: "There is no base here" } } });
  assert.throws(() => structureLayout(bad, planWorld(bad)), /BASE_CLIFF_UNKNOWN_BASE/);
});

test("geometry audit distinguishes a dry route from the same route with a placed obstruction", () => {
  const spec = resolveWorldSpec(raw);
  const plan = resolveArchitecture(spec, layout)!;
  const terrain = { descriptor: { source: '<terrain version="115"><heightMap dim="65 65"/></terrain>', width: 65, height: 65 },
    heights: { sample: () => ({ height: 4, mask: 1 }) }, sources: new Map() } as unknown as TerrainState;
  const open = auditMissionArchitecture(spec, plan, terrain, [], [], undefined, []);
  const blocked = auditMissionArchitecture(spec, plan, terrain, [{ x: 32, y: 32, radius: 4 }], [], undefined, []);
  assert.ok(open.journeys[0].options[0].profiles.every(result => result.passed));
  assert.doesNotThrow(() => assertMissionCirculation(open));
  assert.throws(() => assertMissionCirculation(blocked), /WORLD_ARCHITECTURE_JOURNEY_BLOCKED.*failedLeg/);
  assert.ok(blocked.journeys[0].options[0].profiles.every(result => !result.passed && result.failedLeg === 0));
  const occupiedStart = [{ ...start, radius: 1 }];
  const permissiveStart = auditMissionArchitecture(spec, plan, terrain, occupiedStart, [], undefined, []);
  assert.ok(permissiveStart.journeys[0].options[0].profiles.every(result => result.passed));
  const fixedStart = structuredClone(spec);
  fixedStart.architecture!.journeys[0].startRadius = .75;
  const fixedPlan = resolveArchitecture(fixedStart, layout)!;
  const fixedAudit = auditMissionArchitecture(fixedStart, fixedPlan, terrain, occupiedStart, [], undefined, []);
  assert.ok(fixedAudit.journeys[0].options[0].profiles.every(result => !result.passed && result.failedLeg === 0));
  const constrained = [{ x: 32, y: 32, radius: 1.8 }];
  const stockVehicle = auditMissionArchitecture(spec, plan, terrain, constrained, [], undefined, []);
  const largeVehicle = structuredClone(spec);
  largeVehicle.architecture!.journeys[0].profileRadii = { vehicle: 1.43 };
  const heavyPlan = resolveArchitecture(largeVehicle, layout)!;
  const heavyAudit = auditMissionArchitecture(largeVehicle, heavyPlan, terrain, constrained, [], undefined, []);
  assert.equal(stockVehicle.journeys[0].options[0].profiles[1].passed, true);
  assert.equal(heavyAudit.journeys[0].options[0].profiles[1].radius, 1.43);
  assert.equal(heavyAudit.journeys[0].options[0].profiles[1].passed, false);
});

test("detour validation distinguishes a terrain barrier, a barricade, and complete isolation", () => {
  const detours = [{ id: "RockSpine", purpose: "The road follows the ridge", from: start, to: goal,
    shortcut: { min: { x: 13, y: 26 }, max: { x: 51, y: 38 } }, profiles: ["infantry", "vehicle"] }];
  const spec = resolveWorldSpec({ ...raw, architecture: { ...architecture, detours } });
  const plan = resolveArchitecture(spec, layout)!;
  const survey = (minY: number, maxY: number) => ({
    descriptor: { source: '<terrain version="115"><heightMap dim="65 65"/></terrain>', width: 65, height: 65 },
    heights: { sample: () => ({ height: 4, mask: 1 }) }, sources: new Map(),
    visibility: { raw: (x: number, y: number) => +(x >= 30 && x <= 32 && y >= minY && y <= maxY) },
  } as unknown as TerrainState);
  const audit = (terrain: TerrainState, footprints: { x: number; y: number; radius: number }[] = []) =>
    auditMissionArchitecture(spec, plan, terrain, footprints, [], undefined, []).detours[0].profiles;
  assert.ok(audit(survey(24, 40)).every(row => row.passed && row.detourLength! > 35));
  assert.ok(audit(survey(1, 0), [{ x: 31, y: 32, radius: 11 }]).every(row => !row.shortcutBlocked));
  assert.ok(audit(survey(0, 63)).every(row => row.shortcutBlocked && !row.passed && row.detourLength === null));
});

test("story overlays retain the approach beacon and numbered assault route", () => {
  const marker = { x: 45.5, y: 33.5 };
  const brief = structuredClone(architecture);
  brief.sites.Goal = { action: "Activate", purpose: "Beacon", actionArea: { ...marker, radius: 2 } };
  brief.journeys[0].checkpoints = { Goal: marker };
  brief.firstLook = { approach: ["Valley"], advance: "Valley", stops: [
    { site: "Start", kind: "assault", title: "Main yard" },
    { site: "Goal", kind: "approach", title: "Beacon" },
  ] };
  const spec = resolveWorldSpec({ ...raw, architecture: brief });
  const plan = planWorld(spec);
  const story = architectureStoryLayers(spec, plan, structureLayout(spec, plan));
  assert.deepEqual(story.firstLook?.stops[1].at, [45.5, 33.5]);
  assert.deepEqual(story.firstLook?.routes[0].points.at(-1), [45.5, 33.5]);
  assert.equal(story.firstLook?.stops[0].kind, "assault");
  const scenes = [
    { id: "1", site: "Start", phase: "Crossing", title: "Departure", role: "start",
      condition: "Start the mission", effect: "Reveal the route", presentation: "once" },
    { id: "2", site: "Goal", phase: "Crossing", title: "Arrival", role: "objective",
      condition: "Reach the beacon", effect: "Secure the pass", presentation: "gameplay" },
  ];
  const staged = resolveWorldSpec({ ...raw, architecture: { ...brief, scenes,
    actorJourney: { journey: "Valley", title: "Transport", events: ["1", "2"] } } });
  const stagedPlan = planWorld(staged);
  const stagedStory = architectureStoryLayers(staged, stagedPlan, structureLayout(staged, stagedPlan));
  assert.deepEqual(stagedStory.designedScenes?.[1].at, [45.5, 33.5]);
  assert.deepEqual(stagedStory.designedActorRoute?.points.at(-1), [45.5, 33.5]);
  staged.architecture!.actorJourney!.events.reverse();
  assert.throws(() => planWorld(staged), /WORLD_ARCHITECTURE_ACTOR_SCENE_ORDER/);
});

test("work deck geometry follows the authored bearing and reserves a trim border", () => {
  const zoned = { ...raw, zones: [raw.zones[0], { ...raw.zones[1], composition: { pockets: [{
    center: { x: 50, y: 44 }, radius: 8, facing: 90, count: 6, paint: true, material: "MarSaraDirt",
    actors: ["SupplyTanks"], deck: { length: 20, width: 10, trim: "MarSaraRock", focalActors: ["SpacePlatformFan"] },
  }] } }] };
  const spec = resolveWorldSpec(zoned);
  const [deck] = structureLayout(spec, planWorld(spec)).workDecks;
  assert.equal(deck.zone, "Goal");
  assert.deepEqual(deck.area.points.map(p => Math.round(p.x)).sort((a, b) => a - b),
    [45, 45, 48, 48, 53, 53, 55, 55]);
  assert.ok(Math.max(...deck.floor.points.map(p => p.y)) < Math.max(...deck.area.points.map(p => p.y)));
});

test("campaign force groups fit deterministically and leave stationary units beside the route", () => {
  const spec = resolveWorldSpec({ ...raw, architecture: { ...architecture, forceGroups: [{
    id: "Gate", site: "Goal", owner: 2, position: { x: 41, y: 33, radius: 8 }, role: "checkpoint",
    buildingGap: 1.2,
    members: [{ catalogId: "Bunker", count: 2, radius: 1.6, stationary: true },
      { catalogId: "Marine", count: 6, radius: .55 }],
  }] } });
  const plan = planWorld(spec);
  const structures = structureLayout(spec, plan);
  const terrain = { heights: { sample: () => ({ height: 4, slope: 0 }) } } as unknown as TerrainState;
  const forces = placeArchitectureForces(spec, plan, structures, terrain);
  assert.deepEqual(placeArchitectureForces(spec, plan, structures, terrain), forces);
  assert.equal(forces.length, 8);
  assert.equal(new Set(forces.map(force => force.x + "," + force.y)).size, 8);
  assert.ok(Math.abs(forces[0].y - 32) >= 4.4);
  assert.ok(Math.hypot(forces[0].x - forces[1].x, forces[0].y - forces[1].y) >= 4.48);
});

test("angular yard walls keep real gates in both geometry and pathing", () => {
  const spec = resolveWorldSpec({ ...raw, zones: [raw.zones[0], { ...raw.zones[1], composition: {
    pockets: [{ center: { x: 48, y: 40 }, radius: 5 }], edges: [{
    actor: "MetalWall", points: [{ x: 36, y: 20 }, { x: 44, y: 44 }], spacing: 5,
    height: 2, depth: 2, blocking: true, gateClearance: 1.5,
  }] } }] });
  const laid = structureLayout(spec, planWorld(spec));
  const [south, north] = laid.edges;
  assert.equal(laid.edges.length, 2);
  assert.deepEqual(south.from, { x: 36, y: 20 });
  assert.deepEqual(north.to, { x: 44, y: 44 });
  assert.ok(south.to.y < 28 && north.from.y > 36);
  const bytes = worldPathing(spec, laid);
  const at = (x: number, y: number) => bytes[4 + y * spec.width + x];
  assert.equal(at(40, 32), 0);
  assert.equal(at(37, 24), 255);
  assert.equal(at(43, 42), 255);
});

test("assigned production stays in its named space and clear of its aisle", () => {
  const zoned = { ...raw, zones: [raw.zones[0], { ...raw.zones[1], facility: { spaces: [{
    id: "Depot", role: "production", center: { x: 45, y: 44 }, width: 18, height: 14,
    floor: "MarSaraDirt", aisles: [{ from: { x: 37, y: 44 }, to: { x: 53, y: 44 }, width: 4 }],
  }] } }] };
  const force = { id: "Production", site: "Goal", owner: 2, position: { x: 45, y: 44, radius: 11 },
    role: "garrison", members: [{ catalogId: "Barracks", count: 2, radius: 1.8, stationary: true }] };
  const spec = (space: string) => resolveWorldSpec({ ...zoned,
    architecture: { ...architecture, forceGroups: [{ ...force, space }] } });
  const valid = spec("Depot");
  const plan = planWorld(valid);
  const terrain = { heights: { sample: () => ({ height: 4, slope: 0 }) } } as unknown as TerrainState;
  const units = placeArchitectureForces(valid, plan, structureLayout(valid, plan), terrain);
  assert.equal(units.length, 2);
  assert.ok(units.every(unit => Math.abs(unit.x - 45) <= 7.2 &&
    Math.abs(unit.y - 44) >= 3.8 && Math.abs(unit.y - 44) <= 5.2));
  assert.throws(() => planWorld(spec("Other")), /WORLD_ARCHITECTURE_UNKNOWN_FORCE_SPACE/);
});

test("building plots reserve the requested coordinates and keep native facing", () => {
  const architectureWithPlots = { ...architecture, forceGroups: [{ id: "Yard", site: "Goal", owner: 2,
    position: { x: 43.5, y: 42.5, radius: 8 }, role: "garrison", members: [
      { catalogId: "Barracks", count: 2, radius: 1.8, stationary: true, facingDegrees: 315,
        plots: [{ x: 41.5, y: 42.5 }, { x: 46.5, y: 42.5 }] },
      { catalogId: "Marine", count: 1, radius: .55 },
    ],
  }] };
  const spec = resolveWorldSpec({ ...raw, architecture: architectureWithPlots });
  const plan = planWorld(spec);
  const terrain = { heights: { sample: () => ({ height: 4, slope: 0 }) } } as unknown as TerrainState;
  const forces = placeArchitectureForces(spec, plan, structureLayout(spec, plan), terrain);
  assert.deepEqual(forces.slice(0, 2).map(({ x, y, rotation }) => [x, y, rotation]), [
    [41.5, 42.5, 315 * Math.PI / 180], [46.5, 42.5, 315 * Math.PI / 180],
  ]);
  const bad = structuredClone(spec);
  bad.architecture!.forceGroups![0].members[0].plots![1] = { x: 42.5, y: 42.5 };
  const badPlan = planWorld(bad);
  assert.throws(() => placeArchitectureForces(bad, badPlan, structureLayout(bad, badPlan), terrain),
    /WORLD_ARCHITECTURE_FORCE_FIT: Yard\/Barracks 2\/2 at 42.5,42.5/);
});

test("spatial trigger index retains anchor kind, source position and unresolved references", () => {
  const index = spatialTriggerIndex([
    "// PointFromId(91) is commentary",
    "void OnEntry() {",
    '    Print("CameraInfoFromId(92)");',
    "    Use(RegionFromId(5), PointFromId(44));",
    "}",
  ].join("\n"), '<Regions><region id="5"><name value="Entrance"/><shape type="circle">' +
    '<center value="12,14"/><radius value="3"/></shape></region></Regions>', []);
  assert.deepEqual(index.anchors[0].shapes, [{ at: [12, 14], radius: 3 }]);
  assert.deepEqual(index.functions[0], { name: "OnEntry", line: 2, registrations: [], references: [
    { key: "region:5", line: 4, resolved: true }, { key: "point:44", line: 4, resolved: false },
  ] });
});

test("region plans preserve native rectangle, diamond, cutout and unrecognized geometry", async () => {
  const xml = '<Regions><region id="3"><shape type="rect"><quad value="10,10,50,50"/></shape>' +
    '<shape type="diamond"><center value="70,30"/><width value="24"/><height value="12"/></shape>' +
    '<shape type="circle"><center value="30,30"/><radius value="8"/><negative/></shape>' +
    '<shape type="other"/></region></Regions>';
  const [region] = spatialTriggerIndex("", xml, []).anchors;
  assert.deepEqual(region.shapes, [{ bounds: [[10,10],[50,50]], diamond: false },
    { bounds: [[58,24],[82,36]], diamond: true }, { at: [30,30], radius: 8, negative: true }]);
  assert.deepEqual(region.unresolvedShapeTypes, ["other"]);
  const contours = regionContours(region, x => x, y => y, 1, 1, 1);
  const pixels = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="70">
    <rect width="100%" height="100%" fill="black"/>${contours}</svg>`)).removeAlpha().raw().toBuffer();
  const filled = (x: number, y: number) => pixels[(y * 100 + x) * 3] > 100;
  assert.equal(filled(15, 15), true);
  assert.equal(filled(30, 30), false);
  assert.equal(filled(70, 30), true);
  assert.equal(filled(59, 25), false);
});

test("decor coverage counts placed props once and clips the final five-cell bin", () => {
  const prop = { kind: "Doodad", id: "Crate", x: 5, y: 7 } as const;
  const cells = decorDensityCells({ width: 7, height: 9, placements: [
    prop, { ...prop, x: 6.9 }, { ...prop, x: 4.9 }, { ...prop, x: 7 },
    { ...prop, x: -1 }, { ...prop, y: 9 }, { ...prop, id: "PathingBlocker2x2" },
    { ...prop, kind: "TerrainObject" }, { ...prop, kind: "Unit" },
  ] });
  assert.deepEqual(cells, [
    { x: 5, y: 5, width: 2, height: 4, count: 2 },
    { x: 0, y: 5, width: 5, height: 4, count: 1 },
  ]);
});

test("authored site cliffs preserve the width of reserved roads", () => {
  const shape = { id: "Ridge", zone: "Start", purpose: "Frame the valley floor",
    points: [{ x: 19, y: 38 }, { x: 30, y: 38 }, { x: 29, y: 47 }, { x: 22, y: 49 }],
    material: "MarSaraDirt", cliffLevel: 2 } as const;
  const open = resolveWorldSpec({ ...raw, siteContours: [shape] });
  assert.equal(structureLayout(open, planWorld(open)).contours[0].area.type, "polygon");
  const closed = resolveWorldSpec({ ...raw, siteContours: [{
    ...shape, points: shape.points.map(p => ({ ...p, y: p.y - 6 })),
  }] });
  assert.throws(() => structureLayout(closed, planWorld(closed)), /WORLD_SITE_CONTOUR_BLOCKS_ACCESS/);
  const graded = resolveWorldSpec({ ...raw, siteContours: [{
    ...shape, cliffLevel: undefined, grade: { offset: 1.5, feather: 3 },
    points: shape.points.map(p => ({ ...p, y: p.y - 6 })),
  }] });
  assert.throws(() => structureLayout(graded, planWorld(graded)), /WORLD_SITE_CONTOUR_BLOCKS_ACCESS/);
});

test("level-zero site contours remain native cliffs and cannot cut reserved roads", () => {
  const ravine = {
    id: "Ravine", zone: "Start", purpose: "Sink the outer rim below the road",
    points: [{ x: 19, y: 38 }, { x: 30, y: 38 }, { x: 29, y: 47 }, { x: 22, y: 49 }],
    material: "MarSaraDirt", cliffLevel: 0 as const,
  };
  const open = resolveWorldSpec({ ...raw, siteContours: [ravine] });
  assert.equal(structureLayout(open, planWorld(open)).contours[0].cliffLevel, 0);
  const closed = resolveWorldSpec({ ...raw, siteContours: [{
    ...ravine, points: ravine.points.map(p => ({ ...p, y: p.y - 6 })),
  }] });
  assert.throws(() => structureLayout(closed, planWorld(closed)), /WORLD_SITE_CONTOUR_BLOCKS_ACCESS/);
});

test("declared cliff joins require a shared native tile edge", () => {
  const shape = { id: "Ridge", zone: "Start", purpose: "Frame the valley floor",
    points: [{ x: 14, y: 44 }, { x: 22, y: 44 }, { x: 22, y: 50 }, { x: 14, y: 50 }],
    material: "MarSaraDirt", cliffLevel: 2 } as const;
  const make = (dx: number) => resolveWorldSpec({ ...raw, siteContours: [shape, {
    ...shape, id: "Shoulder", joins: ["Ridge"], points: shape.points.map(p => ({ ...p, x: p.x + dx })),
  }] });
  const joined = make(8);
  assert.equal(structureLayout(joined, planWorld(joined)).contours.length, 2);
  const gap = make(10);
  assert.throws(() => structureLayout(gap, planWorld(gap)), /WORLD_SITE_CONTOUR_JOIN/);
});

test("encounter counts pair bases and assaults at the same physical radii", () => {
  const firstLook: Survey["firstLook"] = { routes: [{ kind: "advance", points: [[10, 10], [50, 50]] }],
    stops: [{ at: [10, 10], kind: "base", title: "Repair yard", outline: [[8, 8], [12, 8], [12, 12], [8, 12]],
      outlineEvidence: "photo" }, { at: [50, 50], kind: "assault", title: "Factory" },
      { at: [80, 90], kind: "assault", title: "Airfield" }] };
  const materialCells = Array.from({ length: 13 }, () => Array.from({ length: 13 }, (_, x) => x < 11 ? "dirt" : "metal"));
  const survey = (positions: Survey["placements"]) => ({ firstLook, placements: positions, materialCells });
  const unit = (x: number, y: number, owner: number) => ({ kind: "Unit" as const, id: "Marine", x, y, owner });
  const result = encounterConcentrations(survey([unit(16, 10, 1), unit(60, 50, 2), unit(50, 50, 0)]),
    survey([unit(30, 10, 1), unit(56, 50, 2)]));
  assert.deepEqual(result.map(row => [row.role, row.reference.counts, row.candidate.counts]), [
    ["base", [1, 1, 1, 1], [0, 0, 0, 1]],
    ["assault", [0, 1, 1, 1], [1, 1, 1, 1]],
    ["assault", [0, 0, 0, 0], [0, 0, 0, 0]],
  ]);
  assert.deepEqual(result.map(row => row.reference.fromPreviousAssault), [undefined, undefined, 50]);
  assert.deepEqual(result[0].reference.footprint, { evidence: "photo", width: 4, height: 4, area: 16, unitsInside: 0,
    materials: [{ id: "dirt", percent: 75 }, { id: "metal", percent: 25 }] });
});

test("base scale checks count the intended owner and use ordered assault centers", () => {
  const firstLook = { approach: ["Valley"], advance: "Valley", stops: [
    { site: "Start", kind: "assault", title: "Gate" },
    { site: "Goal", kind: "assault", title: "Factory", footprint: "FactoryFloor", scaleTarget: {
      minimumArea: 64, minimumWidth: 8, minimumHeight: 8, previousAssaultDistance: [31, 33],
      garrison: { owner: 2, within6: 1, within10: 2, within20: 2 },
    } },
  ] };
  const zones = raw.zones.map((zone, i) => ({ ...zone, anchor: { x: ([16, 48][i] - 10) / 44, y: .5 } }));
  const spec = resolveWorldSpec({ ...raw, zones, architecture: { ...architecture, firstLook },
    siteContours: [{ id: "FactoryFloor", zone: "Goal", material: "MarSaraDirt", purpose: "Machinery court",
      points: [{ x: 44, y: 28 }, { x: 52, y: 28 }, { x: 52, y: 36 }, { x: 44, y: 36 }] }] });
  const plan = planWorld(spec);
  const structures = structureLayout(spec, plan);
  const forces = [{ x: 49, y: 31, owner: 2 }, { x: 56, y: 32, owner: 2 }, { x: 46, y: 32, owner: 1 }];
  const [verified] = auditBaseScale(spec, plan, structures, forces);
  assert.equal(verified.measured.previousAssaultDistance, 32);
  assert.equal(verified.measured.within6, 1);
  assert.equal(verified.measured.unitsInside, 1);
  assert.throws(() => auditBaseScale(spec, plan, structures, forces.filter(p => p.x !== 56)),
    /WORLD_ARCHITECTURE_BASE_SCALE.*within10/);
});

test("operational courts reserve approach and require the right force at its station", () => {
  const approach = { id: "Entry", purpose: "Vehicle access", profiles: ["vehicle"],
    width: 4, points: [{ x: 40, y: 33 }, { x: 48, y: 33 }] };
  const station = { id: "Watch", purpose: "Approach guard", owner: 2, minimum: 2,
    catalogIds: ["Marine"], area: { x: 49, y: 40, radius: 3 } };
  const spec = resolveWorldSpec({ ...raw,
    siteContours: [{ id: "Apron", zone: "Goal", material: "MarSaraDirt", purpose: "Apron",
      points: [{ x: 44, y: 29 }, { x: 56, y: 29 }, { x: 56, y: 44 }, { x: 44, y: 44 }] }],
    architecture: { ...architecture, courts: [{ id: "Works", site: "Goal", footprint: "Apron",
      purpose: "Stage vehicles", minimumClearArea: 100, approaches: [approach], stations: [station] }],
      forceGroups: [{ id: "Guards", site: "Goal", station: station.id, owner: 2, role: "checkpoint",
        position: { x: 49, y: 38, radius: 6 },
        members: [{ catalogId: "Marine", count: 2, radius: .55 }] }],
    } });
  const world = planWorld(spec), structures = structureLayout(spec, world);
  const terrain = { descriptor: { source: '<terrain version="115"><heightMap dim="65 65"/></terrain>', width: 65, height: 65 },
    heights: { sample: () => ({ height: 4, mask: 1, slope: 0 }) }, sources: new Map() } as unknown as TerrainState;
  const courts = resolveOperationalCourts(world.architecture, structures);
  const units = placeArchitectureForces(spec, world, structures, terrain).map(unit => ({ ...unit, id: unit.catalogId }));
  const audit = (force: typeof units, blocked = false) => auditMissionArchitecture(spec, world.architecture!, terrain,
    blocked ? [{ x: 44, y: 33, radius: 2 }] : [], [], undefined, [], [], courts, force);
  const fitDecor = protectCourtFloors([{
    area: courts[0].area, spacing: .5, minimumCells: 2,
    points: [{ x: 46, y: 33 }, { x: 48, y: 33 }, { x: 50, y: 33 }],
  }]);
  assert.equal(fitDecor([{ x: 46, y: 33, radius: .5 }, { x: 48, y: 33, radius: .5 }]), false);
  assert.equal(fitDecor([{ x: 46, y: 33, radius: .5 }]), true);
  assert.equal(fitDecor([{ x: 46, y: 33, radius: .5 }]), true);
  assert.equal(fitDecor([{ x: 48, y: 33, radius: .5 }]), false);
  const open = audit(units);
  assertOperationalCourts(open);
  assert.equal(open.operationalCourts?.[0].stations?.[0].placements.length, 2);
  assert.throws(() => assertOperationalCourts(audit(units.map(unit => ({ ...unit, owner: 1 })))),
    /WORLD_ARCHITECTURE_COURT_FAILED.*Watch/);
  assert.throws(() => assertOperationalCourts(audit(units, true)), /WORLD_ARCHITECTURE_COURT_FAILED.*Entry/);
  const invalid = structuredClone(spec);
  invalid.architecture!.courts![0].approaches[0].points[0] = { x: 46, y: 33 };
  assert.throws(() => resolveOperationalCourts(planWorld(invalid).architecture, structures), /COURT_APPROACH_ENDPOINTS/);
});
