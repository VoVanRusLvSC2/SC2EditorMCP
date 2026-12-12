import test from "node:test";
import assert from "node:assert/strict";
import { worldCoverage, CoverageCache } from "../modules/world/worldCoverage.js";

test("local proofs match full results across edits, including boundary vertices and changed validity", () => {
  const width = 67,
    height = 53;
  const grid = <T>(v: T) => Array.from({ length: height + 1 }, () => Array<T>(width + 1).fill(v));
  const s = {
    width,
    height,
    heightRows: grid(1),
    cliffLevels: grid(2),
    waterCells: grid(0),
    materialCells: grid("A"),
  };
  const cache = new CoverageCache();
  let i = 0;
  function check() {
    const { coverage, work } = cache.check(s, String(++i));
    assert.deepEqual(coverage, worldCoverage(s));
    assert.equal(work.reused + work.rechecked, width * height);
    assert.equal(work.globalNavigation, "recompute");
    assert.equal(work.reuseFrames, false);
    coverage.rules.material.status = "failed";
    return work;
  }
  assert.equal(check().mode, "full");
  assert.equal(check().rechecked, 0);
  s.heightRows[16][16] = 4;
  assert.equal(check().rechecked, 1024);
  for (let k = 0; k < 120; k++) {
    const x = (k * 13) % width,
      y = (k * 11) % height;
    s.heightRows[y][x] = k;
    s.waterCells[y][x] = k % 2;
    s.materialCells[y][x] = "B";
    s.cliffLevels[y][x] = k % 16;
    assert.equal(check().mode, "local");
  }
  s.cliffLevels[height][width] = 16;
  assert.equal(check().mode, "full");
  s.cliffLevels[height][width] = 0;
  check();
  s.waterCells[height - 1][width - 1] = 2;
  check();
  s.waterCells[height - 1][width - 1] = 1;
  check();
  s.materialCells[0][0] = "";
  check();
  s.materialCells[0][0] = "A";
  check();
  s.heightRows[0][0] = NaN;
  check();
  assert.equal(
    cache.check({ ...s, waterCells: undefined }, "final").coverage.rules.water.status,
    "unknown",
  );
});
test("moving a tree schedules both neighbourhoods and cameras without carrying screenshots forward", () => {
  const cache = new CoverageCache();
  const grid = <T>(v: T) => Array.from({ length: 81 }, () => Array<T>(81).fill(v));
  const s = {
    width: 80,
    height: 80,
    heightRows: grid(1),
    cliffLevels: grid(2),
    waterCells: grid(0),
    materialCells: grid("A"),
  };
  const tree = { x: 16, y: 16, kind: "Doodad", id: "Tree" };
  cache.check(s, "a", [tree]);
  const { work } = cache.check(
    s,
    "b",
    [{ ...tree, x: 64, y: 64 }],
    [16, 64].map((x) => ({ id: String(x), camera: { x, y: x, distance: 20 } })),
  );
  assert.deepEqual(work.priorityViews, ["16", "64"]);
  assert.ok("objectNeighbourhoods" in work);
  assert.equal(work.objectNeighbourhoods.length, 8);
  assert.equal(work.reuseFrames, false);
  assert.equal(work.reused, 6400);
});

import { inspectArea, inspectionArea } from "../modules/world/inspectArea.js";
test("area inspection uses southwest cells, includes the last vertex and rejects invalid regions", () => {
  const survey = {
    width: 3,
    height: 2,
    heightRows: [
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [8, 9, 10, 11],
    ],
    cliffLevels: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [1, 1, 1, 1],
    ],
    roads: {
      Exit: [
        [1, 1.5],
        [3, 1.5],
      ],
    },
    roadWidths: { Exit: 1 },
    placements: [
      { x: 2.5, y: 1.75 },
      { x: 1.9, y: 1.9 },
    ],
  } as unknown as Parameters<typeof inspectArea>[1];
  const composition = {
    purpose: {
      expected: 6,
      encoding: "southwest row-major uint8",
      roles: ["unknown", "route"],
      regionIds: ["East"],
      mask: Buffer.from([0, 0, 0, 0, 0, 1]).toString("base64"),
      regionMaskOneBased: Buffer.from([0, 0, 0, 0, 0, 1]).toString("base64"),
    },
    scenes: [{ id: "East" }],
  } as unknown as Parameters<typeof inspectArea>[2];
  const area = inspectionArea.parse({ x: 2, y: 1 });
  const r = inspectArea(area, survey, composition, []);
  assert.deepEqual(r.heights, [
    [6, 7],
    [10, 11],
  ]);
  assert.equal(r.objects.length, 1);
  assert.equal(r.scenes.length, 1);
  assert.equal(r.cells[0].water, "unknown");
  assert.equal(r.cells[0].role, "route");
  assert.deepEqual(r.cells[0].routes, ["Exit"]);
  assert.throws(() => inspectArea({ ...area, width: 2 }, survey, composition, []), /OUTSIDE/);
  composition.purpose.mask = "";
  assert.throws(() => inspectArea(area, survey, composition, []), /MASK/);
});

import { changedRegions, repairPlacements } from "../modules/world/repairScope.js";
test("repair scope detects unrequested losses even when a duplicate survives or order changes", () => {
  const a = { x: 0.5, y: 0.5, kind: "Doodad", id: "Pipe", owner: 0, rotation: 0 } as const,
    b = { ...a, x: 1.5 };
  const before = { width: 2, height: 1, placements: [a, a, b] };
  const owners = {
    regionMaskOneBased: Buffer.from([1, 2]).toString("base64"),
    regionIds: ["Base", "Market"],
  };
  assert.deepEqual(
    changedRegions(before, { ...before, placements: [b, a, a] }, owners, []).regions,
    [],
  );
  const delta = changedRegions(
    before,
    { ...before, placements: [a, { ...b, rotation: 90 }] },
    owners,
    ["Market"],
  );
  assert.deepEqual(delta.unrequested, ["Base"]);
  assert.equal(delta.regions.find((r) => r.site === "Base")?.removed, 1);
});

import { TextureMasks, SyncTextureInfo } from "../modules/terrain/document.js";
import { changedMaterialRegions, protectedSurfaceChanges } from "../modules/world/repairScope.js";
test("repair scope checks every texture nibble across blocks and prevents terrain drift", () => {
  const bytes = Buffer.alloc(64 + 128 * 64 * 4);
  bytes.write("MASK");
  bytes.writeUInt32LE(102, 4);
  bytes.writeUInt32LE(128, 12);
  bytes.writeUInt32LE(64, 16);
  const a = new TextureMasks(bytes),
    b = new TextureMasks(Buffer.from(bytes));
  const owner = Buffer.alloc(128, 1);
  owner[127] = 2;
  owner[8] = 0;
  const mask = { regionIds: ["Yard", "Outside"], regionMaskOneBased: owner.toString("base64") };
  for (const [x, y, l] of [
    [0, 0, 0],
    [0, 0, 1],
    [1, 0, 7],
    [64, 0, 5],
    [127, 63, 7],
    [126, 63, 6],
  ])
    b.set(x, y, l, 15);
  const delta = changedMaterialRegions(a, b, mask, ["Yard"], 16, 8);
  assert.equal(delta.cells, 3);
  assert.deepEqual(delta.changed, [
    { site: "Yard", x: 0.5, y: 0.5 },
    { site: "(unassigned)", x: 8.5, y: 0.5 },
    { site: "Outside", x: 15.5, y: 7.5 },
  ]);
  assert.equal(delta.texels, 5);
  assert.equal(delta.texels, b.changedPixels(a));
  assert.deepEqual(delta.unrequested, ["(unassigned)", "Outside"]);
  assert.throws(() => changedMaterialRegions(a, b, mask, [], 8, 16), /INCOMPATIBLE_GRID/);
  assert.deepEqual(
    protectedSurfaceChanges(
      { t3HeightMap: "a", t3TextureMasks: "b", t3Water: "x", "t3Terrain.version": "1" },
      { t3HeightMap: "c", t3TextureMasks: "d", CellAttribute_Pnp: "a", t3SyncTextureInfo: "e" },
    ),
    ["CellAttribute_Pnp", "t3HeightMap", "t3SyncTextureInfo", "t3Water"],
  );
});

import { textureCoverage } from "../modules/world/worldCoverage.js";
test("generated 256-square masks require all four million texels including last odd and even nibbles", () => {
  const n = 2048,
    bytes = Buffer.alloc(64 + n * n * 4);
  bytes.write("MASK");
  bytes.writeUInt32LE(102, 4);
  bytes.writeUInt32LE(n, 12);
  bytes.writeUInt32LE(n, 16);
  bytes.fill(255, 64, 64 + (n * n) / 2);
  const masks = new TextureMasks(bytes);
  const clean = textureCoverage(masks, 256, 256);
  assert.equal(clean.status, "passed");
  assert.equal(clean.visited, 4194304);
  assert.equal(clean.cells, 65536);
  masks.set(0, 0, 0, 0);
  masks.set(n - 2, n - 1, 7, 2);
  masks.set(n - 1, n - 1, 0, 14);
  const dirty = textureCoverage(masks, 256, 256);
  assert.equal(dirty.failed, 3);
  assert.equal(dirty.invalidCells, 2);
  assert.deepEqual(dirty.examples?.at(-1), { x: 255, y: 255, u: 7, v: 7, sum: 14 });
  assert.equal(textureCoverage(undefined, 256, 256).status, "unknown");
  assert.throws(() => textureCoverage(masks, 256, 128), /TEXTURE_GRID/);
});

import { coveragePlacements } from "../modules/world/worldCoverage.js";
test("C02 north-east vertex and both internal edge families report southwest coordinates", () => {
  const grid = () => Array.from({ length: 5 }, () => Array(8).fill(1));
  const s = { width: 7, height: 4, heightRows: grid(), cliffLevels: grid() };
  s.heightRows[4][7] = NaN;
  const a = worldCoverage(s).rules;
  assert.deepEqual(a.vertexGeometry.examples, [{ x: 7, y: 4, index: 39, reason: "failed" }]);
  assert.deepEqual(a.cellCorners.examples, [{ x: 6, y: 3, index: 27, reason: "failed" }]);
  s.heightRows[2][4] = NaN;
  const b = worldCoverage(s).rules.internalEdgeEndpoints.examples;
  assert.deepEqual(
    b.map((e) => [e.x, e.y, e.side]),
    [
      [3, 1, "east"],
      [3, 1, "north"],
      [4, 1, "north"],
      [3, 2, "east"],
    ],
  );
  const c = worldCoverage(s, [[0, 0, 6, 4]]).rules.internalEdgeEndpoints.examples;
  assert.ok(c.some((e) => e.x === 6 && e.y === 0 && e.side === "north" && e.reason === "missing"));
});
test("V03 a fixed pivot still invalidates dependent views for a new canopy, tint or height", () => {
  const cache = new CoverageCache();
  const grid = <T>(v: T) => Array.from({ length: 65 }, () => Array(65).fill(v));
  const s = {
    width: 64,
    height: 64,
    heightRows: grid(1),
    cliffLevels: grid(2),
    waterCells: grid(0),
    materialCells: grid("A"),
  };
  const tree = {
    id: 5,
    nodeId: 7,
    catalogId: "Tree",
    position: "27,27,1",
    kind: "ObjectDoodad",
    attributes: { Scale: "1,1,1" },
    flags: { HeightAbsolute: "1" },
  };
  const views = [
    { id: "Close", camera: { x: 19, y: 27, distance: 20 } },
    { id: "Far", camera: { x: 61, y: 62, distance: 20 } },
  ];
  let n = 0;
  const run = (o: typeof tree) =>
    cache.check(s, String(++n), coveragePlacements([o], []), views).work;
  run(tree);
  assert.deepEqual(run(tree).priorityViews, []);
  for (const edit of [
    { variation: "2" },
    { scale: "1,2,1" },
    { position: "27,27,8" },
    { attributes: { Scale: "1,1,1", TintColor: "255,255,255" } },
  ]) {
    const work = run({ ...tree, ...edit });
    assert.deepEqual(work.priorityViews, ["Close"]);
    assert.equal(work.reuseFrames, false);
    assert.deepEqual(run(tree).priorityViews, ["Close"]);
  }
});

import { coverageIssues } from "../modules/world/worldCoverage.js";
test("C05 a positive summary cannot hide a missing rule, shortened domain or unknown channel", () => {
  const grid = <T>(v: T) => Array.from({ length: 9 }, () => Array(9).fill(v));
  const s = {
    width: 8,
    height: 8,
    heightRows: grid(1),
    cliffLevels: grid(2),
    waterCells: grid(0),
    materialCells: grid("A"),
  };
  const proof = worldCoverage(s);
  assert.deepEqual(coverageIssues(proof), []);
  for (const key of Object.keys(proof.rules) as (keyof typeof proof.rules)[]) {
    const clone = structuredClone(proof);
    Reflect.deleteProperty(clone.rules, key);
    assert.deepEqual(coverageIssues(clone), [key]);
    const reduced = structuredClone(proof);
    reduced.rules[key].expected--;
    reduced.rules[key].visited--;
    assert.deepEqual(coverageIssues(reduced), [key]);
  }
  const unknown = worldCoverage({ ...s, waterCells: undefined });
  assert.deepEqual(coverageIssues(unknown), []);
  assert.deepEqual(coverageIssues({ ...unknown, status: "passed" }), ["summary"]);
  const texture = {
    cells: 64,
    status: "passed" as const,
    expected: 4096,
    visited: 4095,
    missing: 0,
    failed: 0,
    invalidCells: 0,
    examples: [],
  };
  assert.deepEqual(coverageIssues(proof, texture), ["textureWeights"]);
});

test("repair boundary uses archived appearance, permits only cosmetic renumbering and retains unit bindings", () => {
  const xml =
    '<PlacedObjects Version="27"><ObjectDoodad Id="11" Position="1.5,0.5,2" Variation="1" Type="Decal" Scale="1,1,1"><Flag Index="HeightAbsolute" Value="1"/></ObjectDoodad><ObjectUnit Id="2" Position="0.5,0.5,0" Player="1" UnitType="Marine"/></PlacedObjects>';
  const survey = (s: string) => ({ width: 2, height: 1, placements: repairPlacements(s, []) });
  const owners = {
    regionMaskOneBased: Buffer.from([1, 2]).toString("base64"),
    regionIds: ["A", "B"],
  };
  const check = (s: string) => changedRegions(survey(xml), survey(s), owners, []).unrequested;
  assert.deepEqual(check(xml.replace('Id="11"', 'Id="21"')), []);
  for (const s of [
    xml.replace("0.5,2", "0.5,3"),
    xml.replace("1,1,1", "1,2,1"),
    xml.replace('Variation="1"', 'Variation="2"'),
    xml.replace('Value="1"', 'Value="0"'),
  ])
    assert.deepEqual(check(s), ["B"]);
  assert.deepEqual(check(xml.replace('Id="2"', 'Id="5"')), ["A"]);
});

import { derivedLayerChanges } from "../modules/world/repairScope.js";
test("sync changes require exact dominant layers on both masks, untouched bank and byte-identical surroundings", () => {
  const raw = Buffer.alloc(64 + 64 * 64 * 4);
  raw.write("MASK");
  raw.writeUInt32LE(102, 4);
  raw.writeUInt32LE(64, 12);
  raw.writeUInt32LE(64, 16);
  const old = new TextureMasks(raw);
  const next = new TextureMasks(Buffer.from(raw));
  const changed = [{ x: 7.5, y: 7.5 }];
  for (let y = 56; y < 64; y++)
    for (let x = 56; x < 64; x++) {
      old.set(x, y, 0, 15);
      next.set(x, y, 5, 15);
    }
  for (const v of [100, 101]) {
    const head = v === 101 ? 20 : 16;
    const names = Buffer.from("A\0".repeat(8));
    const b = Buffer.alloc(head + names.length + 64 * (v === 101 ? 8 : 4));
    b.write("RTXT");
    b.writeUInt32LE(v, 4);
    b.writeUInt32LE(8, 8);
    b.writeUInt32LE(8, 12);
    if (v === 101) b.writeUInt32LE(1, 16);
    names.copy(b, head);
    const from = new SyncTextureInfo(b),
      to = new SyncTextureInfo(Buffer.from(b));
    to.set(7, 7, 5);
    const check = () => derivedLayerChanges(from, to, old, next, changed);
    assert.deepEqual(check(), { visited: 1, updates: 1 });
    assert.equal(derivedLayerChanges(from, to, old, next, []), undefined);
    assert.equal(derivedLayerChanges(from, from, old, next, changed), undefined);
    for (const at of [
      head,
      to.cellOffset(0, 0),
      to.cellOffset(7, 7),
      to.cellOffset(7, 7) + 1,
      ...(v === 101 ? [to.cellOffset(7, 7) + 4] : []),
    ]) {
      to.bytes[at] ^= 1;
      assert.equal(check(), undefined);
      to.bytes[at] ^= 1;
    }
    from.set(7, 7, 4);
    assert.equal(check(), undefined);
  }
});

import { sceneAudit } from "../modules/world/sceneAudit.js";
test("overlapping court, entry, station and action keep their identities in area readback", () => {
  const survey = {
    width: 10, height: 9, ramps: [], cliffTiles: [], placements: [],
    heightRows: Array.from({length:10},()=>Array(11).fill(4)),
    cliffLevels: Array.from({length:10},()=>Array(11).fill(1)),
  } as unknown as Parameters<typeof inspectArea>[1];
  const point={x:7.5,y:7.5};
  const plan={
    sites:[{id:"Gate",actionArea:{...point,radius:1}}],
    routes:[{id:"Supply",points:[{x:1,y:7.5},point],width:2}],
    landforms:[],
    courts:[{id:"Deck",site:"Gate",approaches:[{id:"West",width:2,points:[{x:4,y:7.5},point]}],
      stations:[{id:"Worker",area:{...point,radius:1}}]}],
  } as unknown as Parameters<typeof sceneAudit>[0];
  const audit={operationalCourts:[{site:"Gate",outline:[{x:6,y:6},{x:9,y:6},{x:9,y:9},{x:6,y:9}]}]} as unknown as Parameters<typeof sceneAudit>[2];
  const layout={zones:[{id:"Gate"}],blocks:[0,0,0,0]} as unknown as Parameters<typeof sceneAudit>[3];
  const evidence=sceneAudit(plan,survey,audit,layout);
  const area=inspectionArea.parse({x:7,y:7,width:3,height:2});
  const result=inspectArea(area,survey,evidence,[]);
  assert.equal(result.cells[0].role,"action");
  assert.deepEqual(result.cells[0].memberships?.map(m=>m.role+"/"+m.id).sort(),
    ["action/Gate","approach/Deck/West","court/Gate","route/Supply","station/Deck/Worker"]);
  assert.deepEqual(result.cells.at(-1)?.memberships,[]);
  assert.equal(result.cells.at(-1)?.role,"unresolved");
  const broken=structuredClone(evidence);
  broken.purpose.layers.runs=broken.purpose.layers.runs.slice(0,-8);
  assert.throws(()=>inspectArea(area,survey,broken,[]),/WORLD_AREA_INVALID_LAYERS/);
});

test("dressing intent stops at the authored disc and the assigned region", () => {
  const survey = {
    width:16, height:8, ramps:[], cliffTiles:[], placements:[],
    heightRows:Array.from({length:9},()=>Array(17).fill(4)),
    cliffLevels:Array.from({length:9},()=>Array(17).fill(1)),
  } as unknown as Parameters<typeof inspectArea>[1];
  const plan={sites:[],routes:[],landforms:[]} as unknown as Parameters<typeof sceneAudit>[0];
  const layout={zones:[{id:"A",composition:{pockets:[{center:{x:7,y:4},radius:4}]}},{id:"B"}],
    blocks:[0,1]} as unknown as Parameters<typeof sceneAudit>[3];
  const audit=sceneAudit(plan,survey,{sites:[]} as unknown as Parameters<typeof sceneAudit>[2],layout);
  const cells=inspectArea(inspectionArea.parse({x:0,y:4,width:16}),survey,audit,[]).cells;
  assert.equal(cells[0].role,"unresolved");
  assert.deepEqual(cells[7].memberships,[{role:"dressing",id:"A/0"}]);
  assert.equal(cells[8].role,"unresolved");
  assert.equal(audit.purpose.status,"unknown");
});
