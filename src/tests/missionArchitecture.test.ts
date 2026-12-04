import assert from "node:assert/strict";
import test from "node:test";
import type { TerrainState } from "../modules/terrain/operations.js";
import { missionArchitectureSchema, resolveArchitecture } from "../modules/world/missionArchitecture.js";
import { auditMissionArchitecture } from "../modules/world/missionArchitectureAudit.js";
import { resolveWorldSpec } from "../modules/world/plan.js";
import sharp from "sharp";
import { decorDensityCells } from "../modules/world/missionFieldSheet.js";
import { regionContours, spatialTriggerIndex } from "../modules/world/missionTriggerSheet.js";

const start = { x: 16, y: 32 }, goal = { x: 48, y: 32 };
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

test("geometry audit distinguishes a dry route from the same route with a placed obstruction", () => {
  const spec = resolveWorldSpec(raw);
  const plan = resolveArchitecture(spec, layout)!;
  const terrain = { descriptor: { source: '<terrain version="115"><heightMap dim="65 65"/></terrain>', width: 65, height: 65 },
    heights: { sample: () => ({ height: 4, mask: 1 }) }, sources: new Map() } as unknown as TerrainState;
  const open = auditMissionArchitecture(spec, plan, terrain, [], [], undefined, []);
  const blocked = auditMissionArchitecture(spec, plan, terrain, [{ x: 32, y: 32, radius: 4 }], [], undefined, []);
  assert.ok(open.journeys[0].options[0].profiles.every(result => result.passed));
  assert.ok(blocked.journeys[0].options[0].profiles.every(result => !result.passed && result.failedLeg === 0));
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
