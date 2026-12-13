import { onlyCampaignFill, withCampaignFill, regionalLighting as campaignLighting } from "../modules/world/regionalLighting.js";
import { planWorld as validateLightingPlan } from "../modules/world/plan.js";
import test from "node:test";
import assert from "node:assert/strict";
import { worldCoverage } from "../modules/world/worldCoverage.js";
import {
  assertMissionCirculation,
  auditMissionArchitecture,
} from "../modules/world/missionArchitectureAudit.js";
import { createFlatTerrain } from "../modules/document/codecs/flatTerrainFactory.js";
import { parseState } from "../modules/terrain/operations.js";
import { defenseBrief, planDefenseSkeleton } from "../modules/world/defenseLayout.js";
import type { WorldSpec } from "../modules/world/plan.js";
import type { ResolvedArchitecture } from "../modules/world/missionArchitecture.js";

test("coverage detects missing last cell, duplicate first, corners and absent water independently", () => {
  for (const [width, height] of [
    [256, 256],
    [19, 12],
    [144, 168],
    [184, 184],
  ]) {
    const grid = () => Array.from({ length: height + 1 }, () => Array(width + 1).fill(1));
    const s = { width, height, heightRows: grid(), cliffLevels: grid() };
    const r = worldCoverage(s).rules;
    assert.deepEqual(
      [r.cellCorners.visited, r.vertexGeometry.visited, r.internalEdgeEndpoints.visited],
      [width * height, (width + 1) * (height + 1), 2 * width * height - width - height],
    );
    assert.equal(r.water.status, "unknown");
    const bad = worldCoverage(s, [
      [0, 0, width, height - 1],
      [0, height - 1, width - 1, height],
      [0, 0, 1, 1],
    ]).rules.cellCorners;
    assert.deepEqual([bad.missing, bad.duplicates, bad.status], [1, 1, "failed"]);
    assert.throws(() => worldCoverage(s, [[0, 0, width + 1, height]]));
    for (const y of [0, height]) for (const x of [0, width]) s.heightRows[y][x] = NaN;
    assert.equal(worldCoverage(s).rules.cellCorners.failed, 4);
  }
});
test("blocked production dock fails, sealed ruin without an access contract is valid", () => {
  const terrain = parseState(
    createFlatTerrain(
      256,
      256,
      {
        id: "MarSara",
        cliffs: ["MarSaraCliff0", "MarSaraCliff1"],
        textures: ["MarSaraDirt"],
        sourcePaths: [],
      },
      "MarSaraDirt",
      4,
    ),
  );
  const area = { x: 30, y: 31, radius: 5 };
  const audit = (site: object) =>
    auditMissionArchitecture(
      { width: 256, height: 256, seed: 1 } as WorldSpec,
      {
        detours: [],
        journeys: [],
        routes: [],
        landforms: [],
        sites: [{ actionArea: area, ...site }],
      } as unknown as ResolvedArchitecture,
      terrain,
      [area],
      [{ catalogId: "Crate", position: { x: 31, y: 32, z: 0 } }],
      undefined,
      [],
    );
  const dock = audit({
    id: "Dock",
    scene: { actorCaps: { Crate: 0 } },
    economy: { from: area, to: { x: 125, y: 31 }, kind: "production" },
  });
  assert.equal(dock.sites[0].actionCells, 316);
  assert.equal(dock.sites[0].clearCells, 0);
  assert.throws(() => assertMissionCirculation(dock), /SITE_BLOCKED: Dock.*\n.*ACTOR_CAP/);
  assertMissionCirculation(audit({ id: "Ruin" }));
  assert.throws(
    () => assertMissionCirculation(audit({ id: "Terminal", minimumClearCells: 1 })),
    /ACTION_SPACE/,
  );
  assert.throws(
    () =>
      assertMissionCirculation(
        audit({ id: "Lab", actionArea: undefined, scene: { actorCaps: { Crate: 1 } } }),
      ),
    /MISSING_CAP_AREA/,
  );
});

test("Fort recovers engineering and second depot without moving the approaches", () => {
  const center = { x: 64, y: 64 };
  const brief = defenseBrief.parse({
    width: 128,
    height: 128,
    seed: 1,
    tileSet: "Agria",
    roads: [{ points: [{ x: 16, y: 64 }, center], width: 4 }],
    bases: [{ id: "Fort", center, faction: "terran", halfWidth: 10, halfHeight: 11, minerals: 8 }],
  });
  const plan = planDefenseSkeleton(brief);
  assert.deepEqual(plan, planDefenseSkeleton(brief));
  const b = plan.bases[0];
  assert.deepEqual(b.support.map((o) => o.id).sort(), [
    "Barracks",
    "Bunker",
    "Bunker",
    "EngineeringBay",
    "SupplyDepot",
    "SupplyDepot",
    "VespeneGeyser",
  ]);
  assert.equal(b.gates.length, 2);
  assert.equal(b.minerals.length, 8);
});
import { assessRequiredViews } from "../modules/world/sceneReview.js";
import { lightRepair } from "../modules/world/gameComposition.js";
import type { MissionArchitectureAudit } from "../modules/world/missionArchitectureAudit.js";

test("route policy evaluates complete alternatives and preserves missing obligations", () => {
  const option = (...flags: boolean[]) => ({
    profiles: flags.map((passed, i) => ({ profile: ["vehicle", "infantry"][i], passed })),
  });
  const check = (routePolicy: string, options: object[]) =>
    assertMissionCirculation({
      sites: [],
      detours: [],
      terraceAccess: [],
      journeys: [{ id: "A", required: true, routePolicy, options }],
    } as unknown as MissionArchitectureAudit);
  const split = [option(true, false), option(false, true)];
  assert.throws(() => check("any", split), /JOURNEY_BLOCKED/);
  assert.throws(() => check("all", [...split, option(true, true)]), /JOURNEY_BLOCKED/);
  assert.throws(() => check("primary", [...split, option(true, true)]), /JOURNEY_BLOCKED/);
  check("any", [...split, option(true, true)]);
  assert.throws(() => check("any", []), /MISSING_REQUIRED_PORT/);
});
test("missing, shifted and incomplete views cannot certify a camera", () => {
  const camera = { x: 22, y: 33, z: 4, pitch: 56, yaw: 180, roll: 0, distance: 47, fov: 33 };
  const request = { site: "Gate", phase: "arrival", id: "A", purpose: "Arrival", camera };
  const check = (yaw: number) =>
    assessRequiredViews([request], [
      {
        id: "A",
        frame: {
          camera: { ...camera, target: camera, yaw },
          overview: false,
          measurements: { findings: ["predominantly_dark"] },
          sha256: "a".repeat(64),
        },
      },
    ] as unknown as Parameters<typeof assessRequiredViews>[1]);
  assert.deepEqual(assessRequiredViews([request], []).missing, ["A"]);
  for (const yaw of [NaN, 178]) assert.deepEqual(check(yaw).missing, ["A"]);
  assert.equal(check(180).repairs.length, 1);
});
test("lighting repair is immutable, bounded and requires evidence for ambient fill", () => {
  const scene = (x: number) => ({
    composition: {},
    view: { target: { x, y: 12 }, from: { x, y: 4 } },
  });
  const spec = {
    zones: [{ tileSet: "Agria" }],
    stages: {},
    architecture: { referenceMode: true, sites: { A: scene(8), B: scene(24) } },
  } as unknown as WorldSpec;
  const views = ["A", "B"].map((site) => ({ site, repair: "review_focal_light" }));
  const first = lightRepair(spec, views);
  assert.equal(first.changes.length, 2);
  assert.equal(spec.architecture?.localLights, undefined);
  assert.throws(() => lightRepair(first.candidate, views.slice(1)), /NO_NEW_CHANGE/);
  const second = lightRepair(first.candidate, views);
  assert.equal(second.candidate.architecture?.exposureRepair, 1.5);
  assert.throws(() => lightRepair(second.candidate, views), /NO_NEW_CHANGE/);
  const paired = views.map((v,i) => ({ ...v, repair:i ? null : v.repair, median:i ? 59 : 30, p99Luma:88 }));
  const raised = lightRepair(second.candidate, paired, paired);
  assert.equal(raised.candidate.architecture?.ambientRepair, 1.27);
  const patch = onlyCampaignFill(second.candidate, raised.candidate);
  assert.deepEqual(patch, { exposure: 1.5, ambientGain: 1.27 });
  assert.deepEqual(withCampaignFill(second.candidate, patch!), raised.candidate);
  assert.equal(onlyCampaignFill(second.candidate, { ...raised.candidate, seed: 351 }), undefined);
  assert.equal(onlyCampaignFill(spec, first.candidate), undefined);
  assert.throws(() => withCampaignFill(raised.candidate, patch!), /FILL_UNCHANGED/);
  assert.throws(() => withCampaignFill({ ...spec, stages: undefined }, patch!), /FILL_UNAVAILABLE/);
  const preset = campaignLighting(raised.candidate);
  assert.ok(preset?.op === "lighting.preset");
  assert.deepEqual(preset.ambientColor, [.5334, .5715, .6096]);
  assert.equal(preset.exposure, 1.5);
  assert.throws(() => validateLightingPlan({ ...raised.candidate, stages:undefined }), /AMBIENT_REPAIR/);
  const clipped = paired.map(v => ({...v, median:8}));
  assert.equal(lightRepair(second.candidate, clipped, clipped).candidate.architecture?.ambientRepair,1.35);
  assert.equal(second.candidate.architecture?.ambientRepair, undefined);
  assert.deepEqual(raised.candidate.architecture?.localLights,second.candidate.architecture?.localLights);
  assert.throws(() => lightRepair(raised.candidate, paired, paired), /NO_NEW_CHANGE/);
  for (const other of [paired.slice(0,1), [paired[0],paired[0]],
    [paired[0],{...paired[1],p99Luma:161}], [{...paired[0],median:32},paired[1]],
    [paired[0],{...paired[1],p99Luma:undefined}]])
    assert.throws(() => lightRepair(second.candidate, paired, other), /NO_NEW_CHANGE/);
});

import { indicesInDisc } from "../modules/world/missionArchitectureAudit.js";
test("disc traversal matches row-major full scan including fractional boundary points", () => {
  let state = 43;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 320; i++) {
    const w = 1 + Math.floor(rand() * 96),
      h = 1 + Math.floor(rand() * 96),
      s = [0.5, 1, 2][i % 3];
    const area = {
      x: i % 10 === 0 ? w * s : rand() * w * s,
      y: i % 7 === 0 ? 0 : rand() * h * s,
      radius: i % 5 === 0 ? s * 0.5 : rand() * 18,
    };
    const reference = [];
    for (let n = 0; n < w * h; n++)
      if (
        Math.hypot(((n % w) + 0.5) * s - area.x, (Math.floor(n / w) + 0.5) * s - area.y) <=
        area.radius
      )
        reference.push(n);
    assert.deepEqual(indicesInDisc(area, w, h, s), reference);
  }
});
test("complete service wings preserve seven obligations and vary across seeds", () => {
  const center = { x: 64, y: 64 };
  const layouts = new Set();
  for (let seed = 1; seed <= 8; seed++) {
    const brief = defenseBrief.parse({
      width: 128,
      height: 128,
      seed,
      tileSet: "Agria",
      roads: [{ points: [{ x: 16, y: 64 }, center], width: 4 }],
      bases: [
        {
          id: "Fort",
          center,
          faction: "terran",
          halfWidth: 12,
          halfHeight: 12,
          supportLayout: "complete",
          minerals: 8,
        },
      ],
    });
    const base = planDefenseSkeleton(brief).bases[0];
    assert.equal(base.support.length, 7);
    layouts.add(JSON.stringify(base.support));
  }
  assert.ok(layouts.size >= 4);
});

import { compositionRepair, reduceAccents, quietFlank } from "../modules/world/gameComposition.js";
test("role repair respects existing authored groups and the supplied asset palette", () => {
  const spec = {
    zones: [{ id: "A", actors: ["AgriaTree", "Brambles"] }],
    architecture: { referenceMode: "wol_main", sites: { A: { composition: { role: "forest" } } } },
  } as unknown as WorldSpec;
  const views = [{ site: "A", findings: ["little_spatial_detail_variation"] }];
  const repair = compositionRepair(spec, views);
  assert.deepEqual(repair.changes[0].actors, ["AgriaTree", "Brambles"]);
  assert.equal(repair.candidate.zones[0].decorGroups?.[0].afterDressing, true);
  assert.equal(spec.zones[0].decorGroups, undefined);
  assert.throws(() => compositionRepair(repair.candidate, views), /NO_NEW_CHANGE/);
  const target = repair.candidate;
  const group = target.zones[0].decorGroups![0];
  const initial = structuredClone(group);
  assert.deepEqual(reduceAccents(target, ["other"], 0), []);
  assert.deepEqual(group, initial);
  assert.deepEqual(reduceAccents(target, [group.id], 0)[0].after, ["Brambles"]);
  reduceAccents(target, [group.id], 1);
  assert.ok(group.placement.kind === "anchor" && initial.placement.kind === "anchor");
  assert.equal(group.placement.offset.x, -initial.placement.offset.x);
  assert.deepEqual(reduceAccents(target, [group.id], 2)[0].after, []);
  assert.equal(target.zones[0].decorGroups, undefined);
  delete initial.afterDressing;
  target.zones[0].decorGroups = [initial];
  assert.deepEqual(reduceAccents(target, [initial.id], 2), []);
  assert.deepEqual(target.zones[0].decorGroups, [initial]);
});

import { woodlandOrder, woodlandSamples, crownClearance } from "../modules/world/sceneWoodland.js";
import type { WorldLayout } from "../modules/world/plan.js";
test("woodland mass and ranked samples survive irregular chunk seams without duplicates", () => {
  const spec = {
    width: 64,
    height: 48,
    seed: 49073,
    architecture: {
      referenceMode: "wol_main",
      sites: { Grove: { composition: { surroundings: "woodland" } } },
    },
  } as unknown as WorldSpec;
  const layout = {
    zones: [{ id: "Grove", biome: "natural", actors: ["AgriaTree", "AgriaShrub"], density: 0.9 }],
    blocks: Array(48).fill(0),
  } as unknown as WorldLayout;
  const sample = (left: number, right: number) =>
    woodlandSamples(spec, layout, { left, right, bottom: 0, top: 48 });
  const whole = sample(0, 64).sort(woodlandOrder);
  assert.ok(whole.length > 200);
  assert.equal(new Set(whole.map((p) => p.x + "," + p.y)).size, whole.length);
  for (const x of [7, 15.2, 32, 55.55])
    assert.deepEqual([...sample(x, 64), ...sample(0, x)].sort(woodlandOrder), whole);
  assert.ok(whole.some((p) => p.role === "woodland-scenic-crown"));
  assert.ok(whole.some((p) => p.role === "woodland-scenic-edge"));
  assert.deepEqual(
    woodlandSamples({ ...spec, architecture: undefined }, layout, {
      left: 0,
      right: 64,
      bottom: 0,
      top: 48,
    }),
    [],
  );
});
test("a clear trunk cannot certify the visual envelope of its crown", () => {
  assert.equal(crownClearance(6, 8, 1, 3), false);
  assert.equal(crownClearance(6, 8, 1, 5.7), true);
  assert.equal(crownClearance(6, 8, 2, 5.7), false);
  assert.equal(crownClearance(6, NaN, 1, 7), false);
});

import { PlacementDocument } from "../modules/placement/document.js";
import { placeCampaignMarkers, verifyCampaignMarkers } from "../modules/world/campaignMarkers.js";
import { stageTriggers } from "../modules/world/gameplay.js";
test("campaign wave, rescue and objective use the recorded placed points", () => {
  const doc = PlacementDocument.create();
  const wave = {
    id: "Raid",
    title: "Raid",
    owner: 2,
    profile: "infantry" as const,
    through: [],
    from: "Gate",
    afterSeconds: 2,
    units: [{ catalogId: "Marine", count: 2 }],
    points: [
      { x: 21, y: 19 },
      { x: 31, y: 25 },
    ],
  };
  const stages = [
    {
      id: "Gate",
      title: "Reach gate",
      seconds: 5,
      radius: 4,
      point: { x: 31, y: 25 },
      waves: [wave],
    },
  ];
  const side = [
    {
      id: "Team",
      title: "Scouts",
      description: "Rescue the team",
      radius: 4,
      point: { x: 42, y: 40 },
      activePhase: 0,
      squad: [71],
    },
  ];
  const { markers, bindings } = placeCampaignMarkers(doc, stages, side);
  const gui = JSON.stringify(stageTriggers(70, stages, true, side, bindings));
  assert.doesNotMatch(gui, /"function":"Point"/);
  for (const m of markers) assert.ok(gui.includes('"kind":"point","objectId":' + m.id));
  assert.ok(markers.some((m) => m.name === "Wave Raid spawn"));
  const script = markers.map((m) => "PointFromId(" + m.id + ")").join("\n");
  verifyCampaignMarkers(markers, doc.list(), script);
  assert.throws(() => verifyCampaignMarkers(markers, doc.list(), "//" + script), /UNUSED/);
  assert.throws(() => verifyCampaignMarkers(markers, doc.list().slice(1), script), /READBACK/);
  assert.throws(() => stageTriggers(70, stages, true, side, new Map()), /UNBOUND/);
});

import { scanMaterialSeams } from "../modules/world/materialSeams.js";
test("mask seam evidence separates sustained block jumps, local edges and missing banks", () => {
  const bounds = { left: 0, bottom: 0, right: 24, top: 16 };
  const smooth = scanMaterialSeams(bounds, () => 0.04);
  assert.equal(smooth.status, "clear");
  assert.equal(smooth.visited, 448);
  const step = scanMaterialSeams(bounds, (x, y, u) =>
    u === 64 && x === 63 && y < 40 ? 0.8 : 0.04,
  );
  assert.equal(step.extended, 1);
  assert.equal(step.examples[0].length, 5);
  assert.equal(scanMaterialSeams(bounds, () => undefined).unknown, 448);
});

import { courtWear } from "../modules/world/courtWear.js";
test("repeated hardstand repair aligns with a gate, keeps the floor dominant and refuses a narrow apron", () => {
  const spec = {
    zones: [{ id: "A", materials: { road: "Dirt", trim: "Trim", continuousGround: true } }],
    architecture: {
      sites: { A: { actionArea: { x: 20, y: 20, radius: 4 }, composition: { role: "loading" } } },
      courts: [
        {
          site: "A",
          footprint: "A",
          approaches: [
            {
              id: "Gate",
              points: [
                { x: 20, y: 0 },
                { x: 20, y: 20 },
              ],
              width: 5,
            },
          ],
        },
        { site: "B", footprint: "B" },
      ],
    },
    siteContours: [
      {
        id: "A",
        zone: "A",
        material: "Concrete",
        points: [
          { x: 8, y: 8 },
          { x: 32, y: 8 },
          { x: 32, y: 32 },
          { x: 8, y: 32 },
        ],
      },
      { id: "B", zone: "B", material: "Concrete" },
    ],
  } as unknown as WorldSpec;
  const marks = courtWear(spec, "A");
  const base=structuredClone(spec);
  base.architecture!.referenceMode="wol_main";
  base.architecture!.sites.A.composition!.evidence="measured";
  base.zones[0].actors=["ValhallaCabinet","PortZionBarrel"];
  const view={site:"A",findings:["little_spatial_detail_variation"],width:1920,height:1080,
    camera:{target:{x:20,y:20},pitch:54.84,yaw:0,distance:28},
    sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:i===6?0:3,tonalRange:17}))};
  const first=compositionRepair(base,[view]);
  assert.equal(first.candidate.siteContours!.length,4);
  const retry=compositionRepair(base,[view],undefined,true,true);
  assert.deepEqual(retry.candidate.siteContours,base.siteContours);
  assert.deepEqual(retry.changes[0].actors,base.zones[0].actors);
  assert.equal(base.zones[0].decorGroups,undefined);
  assert.throws(()=>compositionRepair(base,[{...view,camera:undefined}],undefined,true,true),/NO_NEW_CHANGE/);
  assert.equal(marks.length, 2);
  assert.ok(marks.every((m) => m.strength! < 0.5 && m.points.every((p) => p.y < 20 && p.y > 8)));
  assert.ok(marks[0].points.every((p) => p.x < 20) && marks[1].points.every((p) => p.x > 20));
  spec.siteContours!.push(...marks);
  assert.deepEqual(courtWear(spec, "A"), []);
  spec.siteContours!.splice(2);
  spec.siteContours![1].material = "Other";
  assert.deepEqual(courtWear(spec, "A"), []);
  spec.siteContours![1].material = "Concrete";
  spec.siteContours![0].points.forEach((p) => {
    if (p.y === 8) p.y = 16;
  });
  assert.deepEqual(courtWear(spec, "A"), []);
});

test("closing the only crossing invalidates the global journey even on an unchanged surface", () => {
  const terrain = parseState(
    createFlatTerrain(
      64,
      64,
      {
        id: "MarSara",
        cliffs: ["MarSaraCliff0", "MarSaraCliff1"],
        textures: ["MarSaraDirt"],
        sourcePaths: [],
      },
      "MarSaraDirt",
      4,
    ),
  );
  const stops = [
    { x: 8, y: 32 },
    { x: 56, y: 32 },
  ];
  const plan = {
    sites: [],
    landforms: [],
    detours: [],
    routes: [{ id: "Causeway", points: stops, width: 10 }],
    journeys: [
      {
        id: "Escape",
        required: true,
        profiles: ["infantry"],
        requiredProfiles: [],
        options: [{ title: "Only road", legs: [0], stops }],
      },
    ],
  } as unknown as ResolvedArchitecture;
  const audit = (closed: boolean) =>
    auditMissionArchitecture(
      { width: 64, height: 64, seed: 1 } as WorldSpec,
      plan,
      terrain,
      Array.from({ length: 64 }, (_, y) => ({ x: 32, y: y + 0.5, radius: 1 })).filter(
        (p) => closed || Math.abs(p.y - 32) > 3,
      ),
      [],
      undefined,
      [],
    );
  const open = audit(false);
  assertMissionCirculation(open);
  assert.equal(open.journeys[0].options[0].profiles[0].passed, true);
  const blocked = audit(true);
  assert.equal(blocked.journeys[0].options[0].profiles[0].failedLeg, 0);
  assert.throws(() => assertMissionCirculation(blocked), /JOURNEY_BLOCKED/);
  assert.deepEqual(audit(false), open);
  // T05 a visual span cannot open an otherwise impassable crossing.
  const span = auditMissionArchitecture(
    { width:64, height:64, seed:1 } as WorldSpec, plan, terrain,
    [...Array.from({length:64},(_,y)=>({x:32,y:y+.5,radius:1}))],
    [{catalogId:"Bridge",position:{x:32,y:32,z:0}}],undefined,[]);
  assert.throws(()=>assertMissionCirculation(span),/JOURNEY_BLOCKED/);
  // T04 two solid rectangles meet at one corner across the only crossing.
  const diagonal = structuredClone(plan);
  const ends = [{x:16,y:48},{x:48,y:16}];
  diagonal.routes[0].points = ends;
  diagonal.journeys[0].options[0].stops = ends;
  const corner = auditMissionArchitecture(
    { width:64, height:64, seed:1 } as WorldSpec, diagonal, terrain,
    [{x:16,y:16,radius:23,halfWidth:16},{x:48,y:48,radius:23,halfWidth:16}],
    [],undefined,[]);
  assert.throws(()=>assertMissionCirculation(corner),/JOURNEY_BLOCKED/);
});

import { movementMasks } from "../modules/world/missionArchitectureAudit.js";
test("movement evidence separates absent, truncated, unsupported and complete masks", () => {
  const terrain = parseState(
    createFlatTerrain(
      64,
      64,
      {
        id: "MarSara",
        cliffs: ["MarSaraCliff0", "MarSaraCliff1"],
        textures: ["MarSaraDirt"],
        sourcePaths: [],
      },
      "MarSaraDirt",
      4,
    ),
  );
  const file = "CellAttribute_Pnp";
  const sources = new Map(terrain.sources);
  const probe = () => movementMasks({ ...terrain, sources }, 64, 64);
  sources.delete(file);
  assert.equal(probe().sources[0].status, "absent_optional");
  const block = () =>
    assertMissionCirculation({
      sites: [],
      journeys: [],
      detours: [],
      terraceAccess: [],
      maskSources: probe().sources,
    } as unknown as MissionArchitectureAudit);
  sources.set(file, Buffer.alloc(3));
  assert.throws(block, /MASK_CORRUPT/);
  const bytes = Buffer.alloc(4100);
  sources.set(file, bytes);
  assert.throws(block, /MASK_UNKNOWN/);
  bytes.writeUInt32LE(4096 * 8);
  bytes[4099] = 255;
  assert.equal(probe().sources[0].status, "verified");
  assert.equal(probe().cells[0][4095], 255);
  block();
});

import { connectedCourtFloor, protectCourtFloors } from "../modules/world/operationalCourts.js";
import { frontageAxes, readFrontage } from "../modules/world/sceneFrontage.js";
test("disconnected courtyards cannot pool their free area or move the gate to the other component", () => {
  const points = Array.from({ length: 60 }, (_, i) => ({
    x: 0.25 + 0.5 * (i % 20),
    y: 0.25 + Math.floor(i / 20) * 0.5,
  }));
  const floor = {
    area: {
      type: "polygon" as const,
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 1.5 },
        { x: 0, y: 1.5 },
      ],
    },
    points,
    spacing: 0.5,
    minimumCells: 30,
    access: [{ x: 0.25, y: 0.75 }],
  };
  const fit = protectCourtFloors([floor]);
  assert.equal(fit([{ x: 5, y: 0.75, radius: 0.4 }]), false);
  assert.equal(fit([{ x: 9, y: 0.75, radius: 0.4 }]), true);
  const split = points.filter((p) => p.x < 3 || p.x > 4);
  const measured = connectedCourtFloor(split, 0.5, floor.access);
  assert.equal(measured.usable, 18);
  assert.equal(measured.largest, 36);
  assert.equal(connectedCourtFloor(split, 0.5, [...floor.access, { x: 8, y: 0.75 }]).usable, 0);
  assert.equal(
    connectedCourtFloor(points, 0.5, floor.access, (a, b) => a.x < 2 === b.x < 2).usable,
    12,
  );
  assert.equal(
    connectedCourtFloor(
      [
        { x: 0.25, y: 0.25 },
        { x: 0.75, y: 0.75 },
      ],
      0.5,
      [],
    ).largest,
    1,
  );
});
test("frontage spacing and direction follow the arrival even on diagonal roads", () => {
  const a = frontageAxes({ x: 4, y: 3 }, { x: 0, y: 0 })!;
  const p = a.offset(5, 0),
    q = a.offset(0, 5);
  assert.deepEqual(p, { x: 4, y: 3 });
  assert.equal(p.x * q.x + p.y * q.y, 0);
  assert.equal(Math.hypot(q.x, q.y), 5);
  assert.equal(frontageAxes({ x: 3, y: 3 }, { x: 3, y: 3 }), undefined);
});

import {
  checkOperatorRun,
  readWorkplaces,
  workplaceProbes,
} from "../modules/world/workplaceAccess.js";
test("operator side must be reachable inside the court from the named gate, not across a wall", () => {
  const terrain = parseState(
    createFlatTerrain(
      64,
      64,
      {
        id: "MarSara",
        cliffs: ["MarSaraCliff0", "MarSaraCliff1"],
        textures: ["MarSaraDirt"],
        sourcePaths: [],
      },
      "MarSaraDirt",
      4,
    ),
  );
  const work = { group: "Panel", approach: "Door", id: "Readout" };
  const court = {
    id: "Lab",
    site: "Station",
    workplaces: [work],
    purpose: "Test",
    stations: [],
    approaches: [
      {
        id: "Door",
        points: [
          { x: 16, y: 32 },
          { x: 30, y: 32 },
        ],
        width: 4,
        profiles: ["infantry"],
      },
    ],
    area: {
      type: "polygon",
      points: [
        { x: 22, y: 26 },
        { x: 45, y: 26 },
        { x: 45, y: 38 },
        { x: 22, y: 38 },
      ],
    },
  };
  const spec = {
    width: 64,
    height: 64,
    seed: 1,
    architecture: { courts: [court] },
    zones: [
      {
        id: "Station",
        decorGroups: [
          { id: "Panel", members: [{ actor: "CastanarWorkstation", variation: 0, count: 1 }] },
        ],
      },
    ],
  } as unknown as WorldSpec;
  const object = {
    id: 9,
    kind: "ObjectDoodad",
    catalogId: "CastanarWorkstation",
    position: "36,32,0",
    rotation: String(Math.PI * 1.5),
    variation: "0",
    nodeId: 0,
    attributes: {},
    flags: {},
  };
  const groups = [{ zone: "Station", id: "Panel", center: { x: 36, y: 32 }, heading: 270 }];
  const targets = readWorkplaces(spec, groups, [object]);
  const courts = spec.architecture!.courts!;
  const probes = workplaceProbes(courts, targets, 1, []);
  assert.equal(probes.routes.length, 1);
  assert.equal(probes.routes[0].bidirectional, true);
  assert.deepEqual(probes.points.operator0Target, targets[0].point);
  const manifest = { ...probes, routes: probes.routes.map((r) => ({ ...r, expected: "arrive" })) };
  const checks = ["forward", "reverse"].map((direction) => ({
    id: "route:operator0:" + direction,
    status: "passed",
    evidence: { arrived: true, orderSubmitted: true, type: "Marine" },
  }));
  assert.equal(checkOperatorRun(targets, manifest, checks)[0].confirmed, true);
  assert.equal(checkOperatorRun(targets, manifest, checks.slice(1))[0].confirmed, false);
  assert.equal(
    checkOperatorRun(
      targets,
      { ...manifest, points: { ...manifest.points, operator0Target: { x: 1, y: 5 } } },
      checks,
    )[0].confirmed,
    false,
  );
  assert.equal(checkOperatorRun(targets, undefined, checks)[0].confirmed, false);
  assert.throws(() => workplaceProbes(courts, [], 1, []), /EVIDENCE_MISSING/);
  assert.throws(() => workplaceProbes(courts, targets, 1, ["operator0Start"]), /PROBE_NAME/);
  assert.ok(Math.abs(targets[0].point.x - 33.4) < 0.001);
  assert.throws(
    () => readWorkplaces(spec, groups, [{ ...object, variation: "1" }]),
    /OBJECT_MISMATCH/,
  );
  assert.throws(() => readWorkplaces(spec, groups, [object, object]), /OBJECT_MISMATCH/);
  const plan = {
    sites: [],
    landforms: [],
    detours: [],
    routes: [],
    journeys: [],
  } as unknown as ResolvedArchitecture;
  const audit = (wall: boolean) =>
    auditMissionArchitecture(
      spec,
      plan,
      terrain,
      wall ? Array.from({ length: 14 }, (_, y) => ({ x: 32, y: 25 + y, radius: 0.8 })) : [],
      [],
      undefined,
      [],
      [],
      [court] as unknown as Parameters<typeof auditMissionArchitecture>[8],
      undefined,
      undefined,
      targets,
    );
  const clear = audit(false);
  assertMissionCirculation(clear);
  assert.ok(clear.operationalCourts![0].workplaces![0].path.length);
  const blocked = audit(true);
  assert.ok(blocked.operationalCourts![0].approaches[0].profiles[0].passed);
  assert.throws(() => assertMissionCirculation(blocked), /Readout/);
});

test("frontage records bind each requested run to unique saved objects or an explicit failure", () => {
  const spec = {zones:[{id:"A"}],siteContours:[{id:"Yard"}],architecture:{
    sites:{A:{composition:{role:"base",frontage:true}}},
    courts:[{site:"A",footprint:"Yard",approaches:[{}]}]
  }} as unknown as Parameters<typeof readFrontage>[0];
  const run = {site:"A",id:"Frontage0Run0",status:"placed" as const,attempts:1,purpose:"fuel reserve",
    actors:["SupplyTanks"],positions:[{x:1,y:2}],rotations:[-Math.PI]};
  const missing = {site:"A",id:"Frontage0Run1",status:"unresolved" as const,attempts:1,purpose:"maintenance",reason:"collision"};
  const obj = {kind:"ObjectDoodad" as const,catalogId:"SupplyTanks",position:"1,2,0",rotation:String(Math.PI),id:5};
  assert.deepEqual(readFrontage(spec,[run,missing],[obj]).map(x=>x.objectIds),[[5],[]]);
  assert.throws(()=>readFrontage(spec,[run],[obj]),/MISSING/);
  assert.throws(()=>readFrontage(spec,[run,{...missing,reason:""}],[obj]),/EVIDENCE/);
  assert.throws(()=>readFrontage(spec,[run,{...run,id:missing.id}],[obj]),/READBACK/);
  for(const change of [{position:"1,3,0"},{variation:"1"},{rotation:"0"},{catalogId:"PipesShort"}])
    assert.throws(()=>readFrontage(spec,[run,missing],[{...obj,...change}]),/READBACK/);
});

test("camera-guided repair follows the quiet flank and preserves the operator console through retries",()=>{
 const consoleGroup={id:"Console",members:[{actor:"CastanarWorkstation"}]};
 const spec={zones:[{id:"A",actors:["WaterTank","CableLight"],decorGroups:[consoleGroup]}],
   architecture:{referenceMode:"wol_main",sites:{A:{composition:{role:"laboratory",frontage:true}}}}} as unknown as WorldSpec;
 const view={site:"A",findings:["little_spatial_detail_variation"],width:1920,height:1080,
   camera:{target:{x:50,y:50},pitch:54.84,yaw:0,distance:28},
   sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:i===6?0:3,tonalRange:17}))};
 assert.deepEqual(quietFlank(view)?.offset,{x:-4.5,y:7.5});
 assert.equal(quietFlank({...view,camera:{...view.camera,yaw:90}}),undefined);
 assert.equal(quietFlank({...view,width:800}),undefined);
 const repair=compositionRepair(spec,[view]);
 const groups=repair.candidate.zones[0].decorGroups!;
 assert.equal(groups.length,2);
 assert.deepEqual(groups[0],consoleGroup);
 assert.equal(groups[1].id,"Accent0");
 assert.deepEqual(reduceAccents(repair.candidate,["Console"],0),[]);
 assert.deepEqual(reduceAccents(repair.candidate,["Accent0"],0)[0].after,["CableLight"]);
 reduceAccents(repair.candidate,["Accent0"],1,["Accent0"]);
 assert.ok(groups[1].placement.kind==="anchor"&&groups[1].placement.offset.y>0&&groups[1].placement.offset.x<0);
 reduceAccents(repair.candidate,["Accent0"],2);
 assert.deepEqual(repair.candidate.zones[0].decorGroups,[consoleGroup]);
 assert.deepEqual(spec.zones[0].decorGroups,[consoleGroup]);
});

import {gameFrameCost} from "../modules/world/sceneFrontage.js";
test("gameplay framing checks the entire group and accounts for roof height and the east-facing camera",()=>{
 const c={x:20,y:10};
 const cost=(x:number,y:number,h=0,z=0)=>gameFrameCost(c,{x:20+x,y:10+y,radius:.5},h,z);
 assert.equal(cost(4,4,1),0);
 assert.equal(cost(0,7),0);
 assert.ok(cost(7,0,4)>cost(7,0));
 assert.ok(cost(7,0,4,1)>cost(7,0,4));
 assert.ok(cost(0,11)>0);
 assert.equal(cost(-50,0),5);
});

import {tryAccents,ReplanAccents} from "../modules/world/accentTrials.js";
test("failed late anchors probe individual reductions in one pass and force a fresh plan",async()=>{
 const groups=["Accent1","Accent2","Known"].map(id=>({id,zone:"Lab",afterDressing:true,placement:{kind:"anchor"},tolerance:0})) as unknown as Parameters<typeof tryAccents>[0];
 const calls:string[]=[];
 const fit=async([g]:typeof groups)=>{
   calls.push(g.id+"/"+g.tolerance);
   if(g.id!=="Known"&&g.tolerance<2)throw Error("WORLD_DECOR_GROUP_NO_CLEARANCE: "+g.id+"/any material");
   return g.id;
 };
 await assert.rejects(tryAccents(groups,fit,(g,i)=>g.id==="Accent1"?{...g,tolerance:i+1}:null),ReplanAccents);
 assert.deepEqual(calls,["Accent1/0","Accent1/1","Accent1/2","Accent2/0","Known/0"]);
 assert.deepEqual(await tryAccents([{...groups[0],tolerance:2},groups[2]],fit),["Accent1","Known"]);
 await assert.rejects(tryAccents(groups,fit),/Accent1,Accent2/);
 const clearanceError = Error("WORLD_DECOR_GROUP_NO_CLEARANCE: Accent1/any material");
 await assert.rejects(
   tryAccents(groups, async () => { throw clearanceError; }, g => ({...g, id: "Other"})),
   (e: unknown) => e instanceof Error && e.message === "WORLD_INVALID_ACCENT_RETRY" && e.cause === clearanceError,
 );
 await assert.rejects(tryAccents(groups,async()=>{throw Error("ASSET_UNAVAILABLE")},()=>null),/ASSET_UNAVAILABLE/);
});

import {accentOptions} from "../modules/world/gameComposition.js";
test("screen alternatives preserve measured groups across all flanks before losing the focal model", async()=>{
 const view={site:"A",findings:["little_spatial_detail_variation"],width:1920,height:1080,
   camera:{target:{x:50,y:50},pitch:54.84,yaw:0,distance:28},
   sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:i===6?0:3,tonalRange:17}))};
 const spec={zones:[{id:"A",actors:["AgriaTree","AgriaShrub"]}],
   architecture:{referenceMode:"wol_main",sites:{A:{composition:{role:"forest"}}}}} as unknown as WorldSpec;
 const group=compositionRepair(spec,[view]).candidate.zones[0].decorGroups![0];
 const prior=structuredClone(group);
 const choices=accentOptions(view,group);
 assert.equal(choices.length,30);
 assert.deepEqual(choices[0].placement,group.placement);
 assert.equal(new Set(choices.slice(0,18).map(c=>JSON.stringify(c.placement))).size,18);
 assert.ok(choices.slice(0,18).every(c=>c.members.length===2));
 assert.ok(choices.slice(18,24).every(c=>c.members[0].actor==="AgriaTree"&&c.members.length===1));
 assert.ok(choices.slice(24).every(c=>c.members[0].actor==="AgriaShrub"));
 assert.deepEqual(group,prior);
 assert.deepEqual(accentOptions(view,{...group,afterDressing:undefined}),[]);
 assert.deepEqual(accentOptions({...view,camera:{...view.camera,yaw:45}},group),[]);
 let count=0;
 const initial={...group,zone:"A"};
 await assert.rejects(tryAccents([initial],async([g])=>{
   if(++count<30)throw Error("WORLD_DECOR_GROUP_NO_CLEARANCE: "+g.id+"/any material");
   return true;
 },(g,i)=>({...g,...choices[i+1]})),ReplanAccents);
 assert.equal(count,30);
});

test("a local entry light needs a measured dim building flank after dressing and cannot recur",()=>{
 const group={afterDressing:true,id:"Accent0"};
 const landmark={actor:"ColonistHutDoodad",offset:{x:-7,y:5}};
 const spec={zones:[{id:"A",actors:[],landmark,decorGroups:[group]}],
   architecture:{referenceMode:"wol_main",sites:{A:{composition:{role:"forest"},view:{target:{x:43,y:55}}}}}} as unknown as WorldSpec;
 const view={site:"A",findings:["little_spatial_detail_variation"],width:1920,height:1080,
   camera:{target:{x:50,y:50},pitch:54.84,yaw:0,distance:28},
   sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:2,tonalRange:17,medianLuma:i===6?24:41}))};
 const trial=compositionRepair(spec,[view]);
 assert.equal(trial.candidate.architecture!.localLights!.length,1);
 assert.equal(trial.changes[0].site,"A");
 assert.ok(!spec.architecture!.localLights);
 assert.deepEqual(trial.candidate.zones,spec.zones);
 assert.throws(()=>compositionRepair(trial.candidate,[view]),/NO_NEW_CHANGE/);
 assert.throws(()=>compositionRepair(spec,[{...view,camera:{...view.camera,yaw:90}}]),/NO_NEW_CHANGE/);
 assert.throws(()=>compositionRepair(spec,[{...view,sectors:view.sectors.map(s=>({...s,medianLuma:32}))}]),/NO_NEW_CHANGE/);
 assert.throws(()=>compositionRepair(spec,[{...view,camera:{...view.camera,target:{x:51,y:50}}}]),/NO_NEW_CHANGE/);
 landmark.actor="Tree";
 assert.throws(()=>compositionRepair(spec,[view]),/NO_NEW_CHANGE/);
});

import { courtMarkings,dropCourtTrial } from "../modules/world/courtMarkings.js";

test("court markings follow the gate, respect paired support and preserve the original floor",()=>{
 const target={x:50,y:50};
 const gate={points:[{x:50,y:62},target],width:5};
 const floor={id:"Deck",zone:"A",material:"AgriaConcrete",
  points:[{x:40,y:40},{x:60,y:40},{x:60,y:60},{x:40,y:60}]};
 const composition={role:"laboratory",frontage:true};
 const spec={zones:[{id:"A",actors:[],decorGroups:[{id:"Accent0",afterDressing:true}]}],siteContours:[floor],
   architecture:{referenceMode:"wol_main",sites:{A:{composition,actionArea:{...target,radius:4}}},
   courts:[{site:"A",footprint:"Deck",approaches:[gate]}]}} as unknown as WorldSpec;
 const view={site:"A",findings:["little_spatial_detail_variation"],width:1920,height:1080,
   camera:{target,pitch:54.84,yaw:0,distance:28},
   sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:2,tonalRange:17,medianLuma:41}))};
 const trial=compositionRepair(spec,[view]);
 assert.equal(trial.candidate.zones[0].courtMarkings,true);
 assert.equal(spec.zones[0].courtMarkings,undefined);
 assert.deepEqual(trial.candidate.siteContours,spec.siteContours);
 assert.throws(()=>compositionRepair(trial.candidate,[view]),/NO_NEW_CHANGE/);
 assert.throws(()=>compositionRepair(spec,[{...view,camera:{...view.camera,target:{x:52,y:50}}}]),/NO_NEW_CHANGE/);
 assert.equal(dropCourtTrial(trial.candidate,trial.candidate,"A"),false);
 assert.equal(dropCourtTrial(trial.candidate,spec,"A"),true);
 assert.equal(dropCourtTrial(trial.candidate,spec,"A"),false);
 assert.deepEqual(trial.candidate,spec);
 const paint=(ok:(p:{x:number;y:number},material:string)=>boolean)=>courtMarkings(spec,"A",ok);
 const rows=paint((p,m)=>m==="AgriaConcrete"&&(p.x<50||p.y<57.5));
 assert.equal(rows.length,6);
 assert.ok(rows.every(p=>p.y<57.5&&Math.abs(p.x-50)===2.5&&p.variation===1));
 assert.equal(paint(p=>p.y>58).length,0);
 assert.equal(paint(p=>p.y>55).length,6);
 composition.role="loading";
 gate.points[0]={x:41,y:41};
 const diagonal=paint(()=>true);
 assert.equal(diagonal.filter(p=>p.variation===21).length,2);
 assert.ok(diagonal.every(p=>Math.abs(p.rotation-Math.PI*1.75)<.00001));
 floor.material="AgriaGrassGreen";
 assert.equal(paint(()=>true).length,0);
 floor.material="Valhalla7";
 composition.role="base";
 gate.points[0]={x:50,y:62};
 spec.zones[0].biome="engineered";
 assert.equal(paint(()=>true).length,0);
 spec.zones[0].courtMarkings="landing";
 const landing=paint((_,m)=>m==="Valhalla7");
 assert.equal(landing.filter(p=>Math.abs(p.x-50)===5).length,6);
 assert.ok(landing.every(p=>Math.hypot(p.x-50,p.y-50)>4));
 assert.equal(paint(()=>false).length,0);
 assert.equal(paint(p=>p.x<50).length,0);
 spec.zones[0].biome="natural";
 assert.equal(paint(()=>true).length,0);
 spec.zones[0].biome="engineered";
 composition.role="forest";
 assert.equal(paint(()=>true).length,0);
 delete spec.zones[0].courtMarkings;
 floor.material="AgriaConcrete";
 composition.role="forest";
 assert.equal(paint(()=>true).length,0);
});

import { vergeFinish } from "../modules/world/vergeFinish.js";
test("woodland verge follows route tangents and protects the interaction disc and neighbouring sites",()=>{
 const center={x:32,y:32};
 const zone={id:"A",center,decorGroups:[{afterDressing:true}],materials:{continuousGround:true,ground:"Grass",scatter:["Foliage","YellowDry"]}};
 const site={composition:{role:"forest",surroundings:"woodland"},actionArea:{x:32,y:32,radius:4}};
 const spec={width:64,height:64,architecture:{sites:{A:site}},zones:[zone]} as unknown as WorldSpec;
 const road={from:"A",to:"B",width:5,length:20,segments:[{from:center,dx:20,dy:0,length:20,offset:0}]};
 const blocks=Array(64).fill(0);
 const layout={zones:[zone],blocks,routes:[road]} as unknown as import("../modules/world/plan.js").WorldLayout;
 const generate=()=>vergeFinish(spec,layout,"A",{x:0,y:-7});
 const marks=generate();
 assert.ok(marks.length>=1);
 assert.ok(marks[0].points.every(p=>p.y<30));
 assert.deepEqual(generate(),marks);
 spec.siteContours=marks;
 assert.deepEqual(generate(),[]);
 delete spec.siteContours;
 site.actionArea.y=25;
 assert.ok(generate().every(m=>m.points.every(p=>Math.hypot(p.x-32,p.y-25)>4)));
 blocks.fill(1);
 assert.deepEqual(generate(),[]);
 blocks.fill(0);
 zone.decorGroups=[];
 assert.deepEqual(generate(),[]);
});

import { materialStudies } from "../modules/world/materialStudies.js";
import { studiedEdge } from "../modules/world/vergeFinish.js";
test("WoL ground measurements cover every source cell and preserve reciprocal adjacency",async()=>{
 const {campaignIndex}=await import("../modules/world/sceneEvidence.js");
 const {sources}=await campaignIndex();
 assert.equal(materialStudies.length,29);
 assert.equal(new Set(materialStudies.map(m=>m.id)).size,29);
 let visited=0;
 for(const study of materialStudies){
  const source=sources.find(s=>s.id===study.id);
  assert.equal(study.revision,source?.revision);
  assert.match(study.sha,/^[0-9a-f]{64}$/);
  assert.equal(study.layers.reduce((n,l)=>n+l.cells,0),study.width*study.height);
  visited+=study.width*study.height;
  for(const layer of study.layers){
   const [q1,q2,q3]=layer.span;
   assert.ok(q1>=1&&q1<=q2&&q2<=q3);
   for(const [id,n] of layer.neighbors){
    assert.notEqual(layer.id,id);
    assert.ok(n>0);
    assert.equal(study.layers.find(l=>l.id===id)?.neighbors.find(([k])=>k===layer.id)?.[1],n);
   }
  }
 }
 assert.equal(visited,866944);
 const {id,revision}=materialStudies.find(m=>m.id==="thorner02")!;
 const edge=studiedEdge(id,revision,"PortZionTiles","PortZionGrating")!;
 assert.equal(edge.contacts,960);
 assert.deepEqual(edge.span,[2,4,7]);
 assert.equal(studiedEdge(id,"stale","PortZionTiles","PortZionGrating"),undefined);
 assert.equal(studiedEdge(id,revision,"AgriaConcrete","PortZionGrating"),undefined);
});

import { verticalTrials,verticalPalette } from "../modules/world/gameComposition.js";
test("vertical repair preserves existing groups, prefers role landmarks and requires a centered game camera",()=>{
 const view={site:"A",findings:["little_spatial_detail_variation"],width:1920,height:1080,
   camera:{target:{x:50,y:50},pitch:54.84,yaw:0,distance:28},
   sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:i===6?0:3,tonalRange:17}))};
 const spec={zones:[{id:"A",actors:["AgriaTree","RockTower"],decorGroups:[{id:"Accent0",afterDressing:true}]}],
   architecture:{referenceMode:"wol_main",sites:{A:{composition:{role:"forest"}}}}} as unknown as WorldSpec;
 const layout={zones:[{id:"A",center:{x:50,y:50}}]} as unknown as NonNullable<Parameters<typeof compositionRepair>[2]>;
 const options=verticalTrials(view,verticalPalette("forest",spec.zones[0]));
 assert.equal(options.length,12);
 assert.deepEqual(options[0].placement.offset,{x:-4,y:6.25});
 assert.deepEqual(verticalTrials({...view,camera:{...view.camera,yaw:90}},["AgriaTree"]),[]);
 const trial=compositionRepair(spec,[view],layout);
 assert.deepEqual(trial.candidate.zones[0].decorGroups?.[1].placement,options[0].placement);
 assert.equal(spec.zones[0].decorGroups?.length,1);
 reduceAccents(trial.candidate,["Spire0"],11);
 assert.deepEqual(trial.candidate,spec);
});

test("U01 touching only the corner cannot certify a vehicle entrance to a town yard",()=>{
 const terrain=parseState(createFlatTerrain(64,64,{id:"MarSara",cliffs:["MarSaraCliff0","MarSaraCliff1"],textures:["MarSaraDirt"],sourcePaths:[]},"MarSaraDirt",4));
 const plan={sites:[],landforms:[],detours:[],routes:[],journeys:[]} as unknown as ResolvedArchitecture;
 const audit=(end:number,omit?:'yard'|'gate'|'vehicle')=>{
  const court={id:"Yard",site:"Town",purpose:"Deliver",stations:[],approaches:[{
   id:"Gate",points:[{x:12,y:12},{x:end,y:end}],width:4,profiles:["vehicle"]}],
   area:{type:"polygon",points:[{x:20,y:20},{x:36,y:20},{x:36,y:36},{x:20,y:36}]}};
  const spec={width:64,height:64,seed:1,architecture:{referenceMode:"wol_main",courts:[court]}} as unknown as WorldSpec;
  const found=structuredClone(court);
  if(omit==="gate")found.approaches=[];
  if(omit==="vehicle")found.approaches[0].profiles=["infantry"];
  return auditMissionArchitecture(spec,plan,terrain,[],[],undefined,[],[],(omit==="yard"?[]:[found]) as unknown as Parameters<typeof auditMissionArchitecture>[8]);
 };
 assertMissionCirculation(audit(26));
 for(const omission of ["yard","gate","vehicle"] as const)
   assert.throws(()=>audit(26,omission),/COURT_OBLIGATION_MISSING.*Yard.*Gate/);
 const tip=audit(20.01);
 assert.equal(tip.operationalCourts![0].approaches[0].profiles[0].passed,false);
 assert.throws(()=>assertMissionCirculation(tip),/Gate/);
});

import {frameMarker} from "../modules/world/frameMarker.js";
test("game camera recovers clipped landmarks without forcing invalid moves or changing framed anchors",()=>{
 const center={x:32,y:32},size={roof:4,radius:1.75},offset={x:-7,y:5};
 const frame=(permit:boolean)=>frameMarker(center,offset,size,()=>4,p=>permit&&p.y>=38&&p.x<=30);
 const trial=frame(true);
 assert.ok(trial.after<trial.before);
 assert.ok(trial.selected.y>=6&&trial.selected.x<=-2);
 assert.deepEqual(frame(true),trial);
 assert.deepEqual(offset,{x:-7,y:5});
 assert.deepEqual(frame(false).selected,offset);
 const visible=frameMarker(center,{x:0,y:5},size,()=>4,()=>{throw Error("unnecessary placement")});
 assert.equal(visible.before,0);
 assert.deepEqual(visible.selected,{x:0,y:5});
});

import {markerSupport} from "../modules/world/frameMarker.js";
test("T03 landmark center on the plateau cannot excuse a sliver of support on a cliff",()=>{
 const p={x:10.1,y:11.5,radius:1.101};
 const hit=new Set<string>();
 assert.ok(markerSupport(p,(x,y)=>{hit.add(x+"/"+y);return true;}));
 assert.ok(hit.has("8/11"));
 assert.ok(!hit.has("8/10"));
 assert.equal(markerSupport(p,(x,y)=>x!==8||y!==11),false);
 assert.equal(markerSupport({...p,radius:1.09},x=>x!==8),true);
});

import {markerBackdrop} from "../modules/world/frameMarker.js";
test("east camera separates a sign from its background without an extra movement obstacle",()=>{
 const base={x:10,y:15,radius:.75};
 const behind=markerBackdrop(base,4);
 assert.ok(behind.every(p=>p.x>10&&p.y===15));
 assert.ok(behind.at(-1)!.x>12.5&&behind.at(-1)!.x<13);
 assert.deepEqual(markerBackdrop({...base,radius:3},4),[]);
 const front=markerBackdrop(base,.5);
 assert.ok(front.length>1&&front.every(q=>q.x<base.x&&q.y===base.y));
 assert.ok(front.some(q=>Math.hypot(q.x-7.5,q.y-13.5)<q.radius+1));
 assert.deepEqual(base,{x:10,y:15,radius:.75});
});

import {frontageRuns} from "../modules/world/sceneFrontage.js";
test("freight uses a compact pair only from the allowed palette and keeps full stack priority",()=>{
  const compact=frontageRuns("loading",0,["PortZionBarrel"]);
  assert.deepEqual(compact.map(v=>v.run),[["PortZionBarrel","PortZionBarrel"]]);
  const all=frontageRuns("loading",0,["PipesStack","BraxisAlphaBarrels","PortZionBarrel"]);
  assert.deepEqual(all[0].run,["PipesStack","PipesStack","BraxisAlphaBarrels"]);
  assert.deepEqual(all.at(-1),compact[0]);
  assert.deepEqual(frontageRuns("loading",1,["PortZionBarrel"]),[]);
  assert.deepEqual(frontageRuns("loading",0,["LandingLights"]),[]);
});

import {frontagePenalty} from "../modules/world/sceneFrontage.js";
test("a fully framed lower-priority alternative outranks a clipped or invisible frontage",()=>{
 const whole=frontagePenalty({cost:5,rim:0,outside:0})+5*5;
 const partial=frontagePenalty({cost:0,rim:1,outside:0});
 assert.ok(whole<partial);
 assert.ok(partial<frontagePenalty({cost:0,rim:0,outside:1}));
 assert.equal(frontagePenalty({cost:0,rim:0,outside:0}),0);
});

test("compact base groups keep the reserve and maintenance functions distinct",()=>{
 const palette=["PortZionBarrel","PipesShort","PipesSmallLong","PipesSmallCorner"];
 assert.deepEqual(frontageRuns("base",0,palette).map(v=>v.run),[["PortZionBarrel","PortZionBarrel"]]);
 assert.deepEqual(frontageRuns("base",1,palette).map(v=>v.run),[["PipesSmallLong","PipesSmallCorner"],["PipesShort"]]);
 assert.deepEqual(frontageRuns("base",0,["PipesShort"]),[]);
});

test("a distant clipped marker can reach a legal shoulder beyond nine tiles without crossing the action",()=>{
  const center={x:32,y:32},size={roof:.8,radius:2.7},offset={x:-12,y:-2};
  const trial=frameMarker(center,offset,size,()=>4,p=>p.x===30 && p.y===25);
  assert.deepEqual(trial.selected,{x:-2,y:-7});
  assert.ok(trial.after<trial.before);
  const opposite=frameMarker(center,offset,size,()=>4,p=>p.x===34 && p.y===39);
  assert.deepEqual(opposite.selected,offset);
  const nearby=frameMarker(center,offset,size,()=>4,p=>p.x===29 && p.y===30);
  assert.deepEqual(nearby.selected,offset);
});

test("a wide vehicle fits a diagonal shoulder only when both reserve discs clear its support",()=>{
  const origin={x:22,y:22},offset={x:-8,y:1};
  const station=[{x:16.55,y:18.79,r:3},{x:28.08,y:22.28,r:4}];
  const result=frameMarker(origin,offset,{radius:3.03,roof:1.82},()=>4,p=>
    p.x===20.5 && p.y===13 && station.every(s=>Math.hypot(s.x-p.x,s.y-p.y)>=s.r+p.radius+.5));
  assert.deepEqual(result.selected,{x:-1.5,y:-9});
  assert.ok(result.after<result.before);
});

import { frontageProgram } from "../modules/world/sceneFrontage.js";
test("dock programs require distinct signals and access equipment, preserving normal freight",()=>{
 const palette=["SignsWarning","AlarmLight","SpacePlatformBarrier","PortZionBarrel"];
 assert.deepEqual(frontageProgram("loading",palette).map(m=>m.purpose),["freight staging","gate signal","access control"]);
 assert.equal(frontageProgram("loading",palette.slice(0,2))[1].purpose,"landing guide");
 assert.equal(frontageProgram("loading",[...palette,"WreckedMule","LandingLights"])[2].purpose,"haulage");
 assert.equal(frontageProgram("base",["LandingLights"],"AircraftAssembly")[0].purpose,"apron guidance");
 assert.equal(frontageProgram("base",["LandingLights"])[0].purpose,"fuel reserve");
 assert.equal(frontageProgram("base",[],"AircraftAssembly")[0].purpose,"fuel reserve");
 assert.deepEqual(frontageProgram("constructor",palette),[]);
});

import { sceneAudit } from "../modules/world/sceneAudit.js";
test("repair regions survive missing surroundings without certifying unknown cells", () => {
  const regions = sceneAudit(
    {sites:[],landforms:[],routes:[]} as unknown as Parameters<typeof sceneAudit>[0],
    {width:11,height:9,cliffTiles:[],ramps:[]} as unknown as Parameters<typeof sceneAudit>[1],
    {sites:[]} as unknown as Parameters<typeof sceneAudit>[2],
    {zones:[{id:"A"},{id:"B"}],blocks:[0,1,1,-1]} as unknown as Parameters<typeof sceneAudit>[3],
  ).purpose;
  assert.equal(regions.status,"unknown");
  assert.equal(regions.counts.unresolved,99);
  const owners=Buffer.from(regions.regionMaskOneBased,"base64");
  assert.deepEqual([owners[0],owners[7],owners[8],owners[87],owners[88],owners[98]],[1,1,2,2,2,0]);
});

import { addonPad, assertAddonClear, assertSavedAddon } from "../modules/world/defenseLayout.js";
import { planWorld, resolveWorldSpec } from "../modules/world/plan.js";
test("B03 an addon clear before snapping cannot overlap its neighbour afterwards",()=>{
  const anchor={x:22,y:20.5};
  const pad=addonPad(anchor,{offset:{x:2.51,y:-.5},radius:1.42});
  assert.equal(pad.x,25);
  const other={x:28,y:20,radius:1.4};
  assertAddonClear("Fort",{...pad,x:24.51},[other]);
  assert.throws(()=>assertAddonClear("Fort",pad,[other]),/ADDON_COLLISION: Fort/);
});
test("a fortified world preserves the requested production pad during joint placement",()=>{
  const spec=resolveWorldSpec({"version":1,"name":"Reserve Yard","mode":"mission","landscape":"campaign","fortifiedBases":true,"width":160,"height":144,"seed":224,"decorTarget":1600,"starts":["Depot"],"objective":"Barn","zones":[{"id":"Depot","anchor":{"x":0.18,"y":0.35},"artRole":"terran","supportLayout":"complete","barracksAddon":{"offset":{"x":2.5,"y":-0.5},"radius":1.42},"biome":"natural","tileSet":"Agria","landform":"plain"},{"id":"Orchard","anchor":{"x":0.45,"y":0.65},"biome":"natural","tileSet":"Agria","landform":"plain"},{"id":"Barn","anchor":{"x":0.82,"y":0.52},"artRole":"zerg","zergBase":"satellite","biome":"natural","tileSet":"Agria","landform":"plain"}],"connections":[{"from":"Depot","to":"Orchard","kind":"road","width":5},{"from":"Orchard","to":"Barn","kind":"road","width":5}],"pools":[{"x":95,"y":32,"radiusX":8,"radiusY":6}]});
  const base=planWorld(spec).defense!.bases.find(b=>b.id==="Depot")!;
  assert.ok(base.addon);
  assert.equal(base.search?.status,"solved");
  const parent=base.support.find(s=>s.id==="Barracks")!;
  assert.deepEqual(base.addon,addonPad(parent.position,spec.zones[0].barracksAddon!));
  assertAddonClear(base.id,base.addon,base.support.flatMap((s,i)=>s===parent?[]:
    [{...s.position,radius:base.supportRadii![i]}]));
});

test("B03 archived scenery cannot reclaim an addon pad after support placement",()=>{
  const request={offset:{x:2.5,y:-.5},radius:1.42};
  const pad=addonPad({x:41.5,y:48.5},request);
  const parent={kind:"ObjectUnit" as const,id:5,catalogId:"Barracks",position:"41.5,48.5,0"};
  const check=(position:string)=>assertSavedAddon("Depot",pad,request,5,new Map([[5,2.4]]),[
    parent,{kind:"ObjectDoodad",id:9,catalogId:"Crate",position}]);
  assert.throws(()=>check("45.048706,47.25,6.000001"),/ADDON_COLLISION: Depot/);
  check("41.604555,44.685084,6.000001");
  parent.position="43.5,48.5,0";
  assert.throws(()=>check("41.604555,44.685084,6.000001"),/ADDON_READBACK/);
});

import {markerAcrossTravel} from "../modules/world/frameMarker.js";
test("a fully framed landmark can obstruct travel in either camera and move only to a legal clear site",()=>{
 const center={x:32,y:32},size={roof:1.85,radius:1.2},offset={x:2,y:-6};
 const roads=[{points:[center,{x:40,y:19}]}];
 const risk=(p:typeof center & {radius:number})=>markerAcrossTravel(p,size.roof,roads);
 const fit=(permit:boolean)=>frameMarker(center,offset,size,()=>4,p=>permit&&p.x<=30,risk);
 const ok=fit(true);
 assert.equal(ok.before,0);
 assert.equal(ok.after,0);
 assert.deepEqual(ok.travelRisk,{before:true,after:false});
 assert.ok(ok.changed&&ok.selected.x<=-2);
 const fixed=fit(false);
 assert.deepEqual(fixed.selected,offset);
 assert.deepEqual(fixed.travelRisk,{before:true,after:true});
 assert.equal(fixed.changed,false);
 const p={x:20,y:20,radius:0.5};
 for(const points of [[{x:22,y:15},{x:22,y:25}],[{x:15,y:22},{x:25,y:22}]]){
   assert.equal(markerAcrossTravel(p,3,[{points}]),true);
   assert.equal(markerAcrossTravel(p,0.2,[{points}]),false);
   assert.equal(markerAcrossTravel({...p,x:30,y:30},3,[{points}]),false);
 }
});

test("single-species buffers open the inside of bends across chunk and route boundaries",()=>{
 const spec={width:64,height:48,seed:49073,architecture:{referenceMode:'wol_main',sites:{Grove:{composition:{surroundings:'buffer'}}}}} as unknown as WorldSpec;
 const points=[{x:12,y:24},{x:32,y:24},{x:32,y:44}];
 const route={from:'Grove',to:'B',width:6,points};
 const sample=(routes:typeof route[],left=0,right=64,actors=['Brambles'])=>woodlandSamples(spec,{
   zones:[{id:'Grove',biome:'natural',actors,density:0.9}],blocks:Array(48).fill(0),routes
 } as unknown as WorldLayout,{left,right,bottom:0,top:48}).sort(woodlandOrder);
 const raw=sample([]), open=sample([route]);
 assert.ok(raw.length>open.length && open.length>400);
 assert.ok(!open.some(p=>p.x<32&&p.y>24&&Math.hypot(p.x-32,p.y-24)<9));
 assert.deepEqual(open,sample([{...route,points:[...points].reverse()}]));
 assert.deepEqual(open,[...sample([route],0,27.5),...sample([route],27.5,64)].sort(woodlandOrder));
 assert.deepEqual(open,sample([{...route,from:'A',to:'Grove',points:points.slice(0,2)},{...route,points:points.slice(1)}]));
 assert.deepEqual(raw,sample([{...route,points:[points[0],points[1],{x:52,y:24}]}]));
 const mixed=['Brambles','Shrub'];
 assert.deepEqual(sample([],0,64,mixed),sample([route],0,64,mixed));
});

test("worn shoulder needs a measured material contact, compatible decks and a real turn",async()=>{
 const {bendVerge}=await import("../modules/world/vergeFinish.js");
 const c={roadVerge:"contact",role:"transition",surroundings:"buffer",source:"thorner03",revision:"d85ad851da00912d2b370d99a9a31d47ba78b51c7323e02312da72b5dad36731",evidence:"measured"};
 const spec={architecture:{referenceMode:true,sites:{Turn:{composition:c}}}};
 const pavement={floor:"Valhalla5",trim:"Valhalla8",shoulder:1.1};
 const layout={zones:[{id:"Turn",biome:"natural",materials:{continuousGround:true,ground:"Valhalla1",trim:"Valhalla6",scatter:["Valhalla1","Valhalla2"]}}],
 routes:[{kind:"road",width:4,to:"Turn",pavement,points:[{x:1,y:4},{x:7,y:4}]},
 {kind:"road",width:4,from:"Turn",pavement:{...pavement},points:[{x:7,y:4},{x:10,y:9}]}]};
 const probe=()=>bendVerge(spec as unknown as Parameters<typeof bendVerge>[0],layout as unknown as Parameters<typeof bendVerge>[1],"Turn");
 assert.equal(probe()?.span,2);
 assert.equal(probe()?.material,"Valhalla2");
 c.roadVerge="trim";
 assert.equal(probe()?.material,"Valhalla6");
 layout.zones[0].materials.trim="AgriaDirt";
 assert.equal(probe(),undefined);
 layout.zones[0].materials.trim="Valhalla6";
 const {compositionRepair}=await import("../modules/world/gameComposition.js");
 c.roadVerge="contact";
 const result=compositionRepair({...spec,zones:layout.zones} as unknown as WorldSpec,
   [{site:"Turn",findings:["little_spatial_detail_variation"]}],layout as unknown as Parameters<typeof bendVerge>[1]);
 assert.equal(result.candidate.architecture?.sites.Turn.composition?.roadVerge,"trim");
 assert.equal(c.roadVerge,"contact");
 assert.equal(result.changes[0].site,"Turn");
 layout.routes[1].points[1].y=4;assert.equal(probe(),undefined);
 layout.routes[1].points[1].y=9;layout.routes[1].pavement.shoulder=.5;assert.equal(probe(),undefined);
 layout.routes[1].pavement.shoulder=1.1;c.roadVerge="";assert.equal(probe(),undefined);
 c.roadVerge="contact";c.revision="";assert.equal(probe(),undefined);
});

test("a measured transition can replace a rejected run with a different silhouette on a lit flank",async()=>{
 const {compositionRepair}=await import("../modules/world/gameComposition.js");
 const zone={id:"Bend",actors:["ChiseledRock","BrokenRocks","ChiseledRockLarge","RockLarge"]};
 const spec={zones:[zone],architecture:{referenceMode:true,sites:{Bend:{composition:{role:"transition",evidence:"measured"}}}}} as unknown as WorldSpec;
 const view={site:"Bend",findings:["little_spatial_detail_variation"],width:160,height:90,
   camera:{target:{x:10,y:15},distance:28,pitch:55,yaw:0},
   sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:i,tonalRange:20,medianLuma:i===5?50:20}))};
 const trial=(rank:number)=>compositionRepair(spec,[view],undefined,true,true,rank).candidate.zones[0].decorGroups![0];
 assert.deepEqual(trial(0).members.map(m=>m.actor),["ChiseledRock","BrokenRocks"]);
 const next=trial(1);
 assert.deepEqual(next.members.map(m=>m.actor),["ChiseledRockLarge"]);
 assert.ok(next.placement.kind==="anchor" && next.placement.offset.y<0);
 assert.equal(trial(2).members[0].actor,"RockLarge");
 assert.throws(()=>trial(3),/NO_NEW_CHANGE/);
 assert.equal(spec.zones[0].decorGroups,undefined);
});

test("repeated flank clusters use source statistics, two lit observations and only authorized variants",async()=>{
  const {clusterEvidence}=await import("../modules/world/sceneEvidence.js");
  const {compositionRepair}=await import("../modules/world/gameComposition.js");
  const rocks=Array.from({length:20},(_,i)=>({kind:"ObjectDoodad",Type:"Spires",Variation:String(i%2),
    Position:[Math.floor(i/2)*10,i%2*2,0].join(","),Rotation:String(i%2*Math.PI/2)}));
  const evidence=clusterEvidence("sample","verified",[...rocks,...rocks]);
  assert.deepEqual(evidence,[{actor:"Spires",source:"sample",revision:"verified",samples:20,close:20,
    variants:[0,1],distance:2,turn:90}]);
  assert.deepEqual(clusterEvidence("sample","x",rocks.slice(0,8)),[]);
  const across=rocks.map((o,i)=>({...o,Position:[Math.floor(i/2)*12,(i%2*2)-1,0].join(",")}));
  assert.deepEqual(clusterEvidence("sample","verified",across),evidence);
  const boundary=rocks.map((o,i)=>({...o,Position:[Math.floor(i/2)*12,i%2*6,0].join(",")}));
  assert.deepEqual(clusterEvidence("sample","verified",boundary),[]);
  const zone={id:"Turn",actors:["Spires","RockSmall"]};
  const composition={role:"transition",evidence:"measured",source:"sample",revision:"verified"};
  const spec={zones:[zone],architecture:{referenceMode:true,sites:{Turn:{composition}}}} as unknown as WorldSpec;
  const trial=(light:number,rank=0)=>compositionRepair(spec,[{site:"Turn",findings:["little_spatial_detail_variation"],
    width:160,height:90,camera:{target:{x:10,y:15},distance:28,pitch:55,yaw:0},
    sectors:Array.from({length:9},(_,i)=>({row:Math.floor(i/3),column:i%3,edgeContrast:i,tonalRange:20,
      medianLuma:60,minimumLuma:i===5?light:20}))}],undefined,true,false,rank,evidence).candidate.zones[0].decorGroups![0];
  const group=trial(37);
  assert.deepEqual(group.members.map(m=>[m.actor,m.variation,m.rotationOffset]),[["Spires",0,0],["Spires",1,90]]);
  assert.ok(group.placement.kind==="anchor" && group.placement.offset.y<0);
  const lateral=trial(37,1);
  assert.ok(lateral.placement.kind==="anchor" && lateral.placement.heading===90);
  assert.equal(lateral.minPivotDistance,2);
  assert.equal(trial(31).members[0].actor,"RockSmall");
  composition.revision="other";
  assert.equal(trial(37).members[0].actor,"RockSmall");
  composition.revision="verified";
  zone.actors=["RockSmall"];
  assert.equal(trial(37).members[0].actor,"RockSmall");
});

test("a measured run respects pivot separation and never shrinks the clearance of unequal models",async()=>{
  const {measuredRunOffsets}=await import("../modules/world/linkedDecor.js");
  const part=(x:number,y:number)=>({min:[-x,-.2+y],max:[x,.2+y],member:{rotationOffset:0}});
  const parts=[part(.2,0),part(.25,.5),part(4,0)];
  const [a,b,c]=measuredRunOffsets(parts,.1,2);
  assert.ok(Math.abs(Math.hypot(a.forward-b.forward,a.left-b.left)-2)<1e-8);
  assert.ok(c.forward-b.forward>=4.35-1e-8);
  assert.deepEqual(measuredRunOffsets(parts,.1,.1),measuredRunOffsets(parts,.1));
});
