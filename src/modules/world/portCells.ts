import * as z from "zod/v4";
import { areaDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import type { PortFloor } from "./portLandscape.js";
import { portFrontageArea } from "./portFrontages.js";
import { portDistrictArea } from "./portDistricts.js";
import { resolvePortFinishing } from "./portFinishing.js";
import type { PortShorePassage } from "./portShorePassages.js";
import { insidePlayableBounds, routeEdgeDistance, seedFor } from "./worldGeometry.js";
import type { MeasuredWorldRoute, WorldSpec } from "./plan.js";

const step = 5;
const use = z.enum(["water", "bank", "ramp", "route", "yard", "equipment", "rim", "ground", "apron"]);
const finish = z.enum(["Dirt", "DirtCracked", "Tiles", "Rock", "Grating", "Junk", "ConveyorBelt", "Mesh"]);
const cell = z.object({
  use,
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  finish,
  relief: z.enum(["fixed", "even", "rise", "dip"]),
  dressing: z.enum(["clear", "sparse", "grouped", "industrial"]),
  subject: z.string().max(85).optional(),
  frontage: z.string().max(48).optional(),
  scenery: z.literal(true).optional(),
  approach: z.string().max(85).optional(),
  district: z.string().max(48).optional(),
  waterfront: z.string().max(48).optional(),
  access: z.string().max(48).optional(),
  passage: z.string().max(53).optional(),
  finishRuns: z.array(z.string().max(48)).max(64).optional(),
}).strict();
export const portCellPlanSchema = z.object({
  step: z.literal(step),
  columns: z.number().int().min(13).max(52),
  rows: z.number().int().min(13).max(52),
  cells: z.array(cell).max(2704),
}).strict();

export type PortCells = z.infer<typeof portCellPlanSchema>;
type Cell = z.infer<typeof cell>;
type Route = MeasuredWorldRoute & { from: string; to: string };
const yardFinish: Record<PortFloor["role"], Cell["finish"]> = {
  arrival: "Tiles", exchange: "Tiles", customs: "Tiles", mining: "DirtCracked", breaking: "Grating",
  pumping: "Mesh", utility: "Grating", scrap: "Junk", shore: "Rock", rim: "Mesh",
};

function gridPoint(spec: Pick<WorldSpec, "width" | "height">, column: number, row: number): Point2 {
  return { x: Math.min(spec.width - .5, (column + .5) * step), y: Math.min(spec.height - .5, (row + .5) * step) };
}

export function designPortCells(spec: WorldSpec, floors: readonly PortFloor[], roads: readonly Route[],
  passages: readonly PortShorePassage[] = []): PortCells {
  const columns = Math.ceil(spec.width / step), rows = Math.ceil(spec.height / step);
  const decks = floors.map((floor, index) => ({ floor, id: floor.zone ?? (floor.industry ?? floor.role) + (index + 1),
    area: { type: "polygon" as const, points: floor.outline } })).sort((a, b) => b.floor.level - a.floor.level);
  const ramps = decks.flatMap(({ floor, id }) => floor.ramps.map(({ center }) => ({ center, level: floor.level, id })));
  const basins = (spec.pools ?? []).flatMap((pool, index) => "outline" in pool ?
    [{ area: { type: "polygon" as const, points: pool.outline }, index,
      drain: spec.portLandscape?.drains?.find(drain => drain.basin === index) }] : []);
  const frontages = (spec.portLandscape?.frontages ?? []).map(frontage => ({ ...frontage, area: portFrontageArea(frontage) }));
  const scenery = spec.portLandscape?.floors.some(floor => floor.sceneryOnly);
  const districts = (spec.portLandscape?.districts ?? []).map(district => ({ ...district, area: portDistrictArea(district) }));
  const finishRuns = resolvePortFinishing(spec, floors);
  const stages = spec.portLandscape?.approaches?.flatMap(approach =>
    approach.stages.map(stage => ({ ...stage, base: approach.base }))) ?? [];
  const passageSites = passages.flatMap(({ id, neck, outlet }) =>
    [{ id: id + "/neck", p: neck.point }, { id: id + "/yard", p: outlet.point }]);
  const terraceRows = passages.flatMap(({ id, rows }) => rows.map(area => ({ id: id + "/deck", area })));
  const cells: Cell[] = [];
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const p = gridPoint(spec, column, row);
    const deck = decks.find(({ area }) => areaDistance(area, p) >= 0);
    const terrace = terraceRows.find(({ area }) => areaDistance(area, p) >= 0);
    const level = deck?.floor.level ?? (terrace ? 2 : 1);
    const nearRamp = ramps.find(({ center }) => Math.hypot(center.x - p.x, center.y - p.y) <= 3.9);
    const road = roads.find(route => routeEdgeDistance(p, route) <= .55);
    const background = !insidePlayableBounds(spec.playableBounds, p);
    const excluded = scenery && (background ||
      deck?.floor.sceneryOnly && roads.every(route => routeEdgeDistance(p, route) > 1.5));
    const basin = basins.find(({ area }) => areaDistance(area, p) >= 0);
    const bank = basins.find(({ area }) => areaDistance(area, p) >= -4.5);
    const machine = decks.find(({ floor }) => floor.machinery &&
      Math.hypot(p.x - floor.machinery.x, p.y - floor.machinery.y) <= 4.1);
    const scene = spec.portLandscape?.approachScenes?.find(scene =>
      Math.hypot(p.x - scene.center.x, p.y - scene.center.y) <= scene.radius);
    const approach = stages.find(stage =>
      Math.hypot(p.x - stage.at.x, p.y - stage.at.y) <= 3.2);
    const continuous = deck?.floor.uniformFinish;
    const district = !continuous && !basin ? districts.find(({ area, access }) => access && areaDistance(area, p) >= 0) ??
      districts.find(({ area }) => areaDistance(area, p) >= 0) : undefined;
    const frontage = !continuous && !basin ? frontages.find(({ area }) => areaDistance(area, p) >= 0) : undefined;
    if (nearRamp) cells.push({ use: "ramp", level: nearRamp.level, finish: continuous ?? "Grating", relief: "fixed",
      dressing: "clear", subject: nearRamp.id, ...(frontage ? { frontage: frontage.id } : {}) });
    else if (road) cells.push({ use: "route", level, finish: continuous ?? frontage?.finish ??
      (level > 1 ? "Grating" : road.width < 5 ? "DirtCracked" : "Dirt"),
      relief: "fixed", dressing: "clear", subject: scene?.id ?? road.from + "/" + road.to,
      ...(frontage ? { frontage: frontage.id } : {}) });
    else if (basin) cells.push({ use: "water", level: basin.drain && areaDistance(basin.area, p) >= basin.drain.inset ? 0 : 1,
      finish: "Rock", relief: "fixed", dressing: "clear", subject: basin.drain?.id ?? "D" + (basin.index + 1) });
    else if (terrace) cells.push({ use: "yard", level, finish: "Tiles", relief: "fixed",
      dressing: "sparse", subject: terrace.id });
    else if (machine) cells.push({ use: "equipment", level, finish: "Junk", relief: "even",
      dressing: "industrial", subject: machine.id });
    else if (frontage) cells.push({ use: "apron", level, finish: frontage.finish, relief: "fixed",
      dressing: "industrial", frontage: frontage.id });
    else if (district) cells.push({ use: "yard", level, finish: district.finish, relief: "fixed",
      dressing: district.equipment ? "grouped" : "sparse", subject: district.id });
    else if (deck) cells.push({ use: deck.floor.role === "rim" ? "rim" : deck.floor.role === "shore" ? "bank" : "yard",
      level, finish: continuous ?? yardFinish[deck.floor.role], relief: "fixed",
      dressing: deck.floor.industry ? "industrial" : deck.floor.zone ? "sparse" : "grouped", subject: deck.id });
    else if (bank) cells.push({ use: "bank", level, finish: "Rock", relief: "even",
      dressing: "grouped", subject: bank.drain?.id ?? "D" + (bank.index + 1) });
    else if (scene) cells.push({ use: "ground", level: 1, finish: scene.type === "checkpoint" || scene.type === "inspection"
      ? "Tiles" : scene.type === "transfer" ? "Junk" : "DirtCracked",
      relief: scene.type === "drainage" ? "dip" : "even", dressing: "grouped", subject: scene.id });
    else {
      const noise = valueNoise(p.x / 14, p.y / 13, seedFor(spec.seed, "port ground cells"));
      cells.push({ use: background ? "rim" : "ground", level: 1,
        finish: background ? "Rock" : noise > .3 ? "Junk" : noise < -.29 ? "DirtCracked" : "Dirt",
        relief: background ? "even" : noise > .46 ? "rise" : noise < -.46 ? "dip" : "even",
        dressing: background || noise > .33 ? "grouped" : "sparse" });
    }
    if (excluded) cells[cells.length - 1].scenery = true;
    if (approach) cells[cells.length - 1].approach = approach.base + "/" + approach.role;
    if (district) cells[cells.length - 1].district = district.id;
    if (district?.waterfront) cells[cells.length - 1].waterfront = district.waterfront.basin;
    if (district?.access) cells[cells.length - 1].access = district.id;
    if (spec.portLandscape?.arrivalTilesOnly && continuous !== "Tiles" && cells[cells.length - 1].finish === "Tiles")
      cells[cells.length - 1].finish = "Grating";
    const passage = passageSites.find(site => Math.hypot(site.p.x - p.x, site.p.y - p.y) <= 3.6);
    if (terrace || passage) cells[cells.length - 1].passage = (terrace ?? passage)!.id;
    const runs = finishRuns.filter(({ trace }) => areaDistance({ type: "corridor", points: trace, width: 5 }, p) >= 0);
    if (runs.length) cells[cells.length - 1].finishRuns = runs.map(run => run.id);
  }
  return { step, columns, rows, cells };
}

export function resolvePortCells(spec: WorldSpec, floors: readonly PortFloor[], roads: readonly Route[],
  passages?: readonly PortShorePassage[]) {
  const authored = spec.portLandscape?.cellPlan;
  if (!authored) return;
  const expected = designPortCells(spec, floors, roads, passages);
  if (authored === "auto") return expected;
  if (authored.columns !== expected.columns || authored.rows !== expected.rows || authored.cells.length !== expected.cells.length)
    throw Error("WORLD_PORT_CELL_PLAN_DIMENSIONS");
  const uniformDecks = floors.filter(floor => floor.uniformFinish)
    .map(floor => ({ type: "polygon" as const, points: floor.outline }));
  authored.cells.forEach((value, i) => {
    const required = expected.cells[i];
    if (required.frontage !== value.frontage || required.frontage && value.finish !== required.finish)
      throw Error("WORLD_PORT_CELL_PLAN_FRONTAGE: " + i);
    if (required.scenery !== value.scenery)
      throw Error("WORLD_PORT_CELL_PLAN_SCENERY: " + i);
    if (required.approach !== value.approach)
      throw Error("WORLD_PORT_CELL_PLAN_APPROACH: " + i);
    if (required.district !== value.district || required.district && value.finish !== required.finish)
      throw Error("WORLD_PORT_CELL_PLAN_DISTRICT: " + i);
    if (required.waterfront !== value.waterfront)
      throw Error("WORLD_PORT_CELL_PLAN_WATERFRONT: " + i);
    if (required.access !== value.access)
      throw Error("WORLD_PORT_CELL_PLAN_ACCESS: " + i);
    if (required.passage !== value.passage)
      throw Error("WORLD_PORT_CELL_PLAN_SHORE_PASSAGE: " + i);
    if ((required.finishRuns ?? []).join("/") !== (value.finishRuns ?? []).join("/"))
      throw Error("WORLD_PORT_CELL_PLAN_FINISH_RUN: " + i);
    if (["route", "ramp", "water"].includes(required.use) &&
        (value.use !== required.use || value.level !== required.level || value.dressing !== "clear" || value.relief !== "fixed"))
      throw Error("WORLD_PORT_CELL_PLAN_RESERVED: " + i + "/" + required.use);
    if (value.level !== required.level || value.use !== required.use ||
        value.relief !== required.relief && required.use !== "ground")
      throw Error("WORLD_PORT_CELL_PLAN_TOPOLOGY: " + i);
    if (value.finish !== required.finish && uniformDecks.some(deck =>
      areaDistance(deck, gridPoint(spec, i % authored.columns, Math.floor(i / authored.columns))) >= 0))
      throw Error("WORLD_PORT_CELL_PLAN_UNIFORM_FINISH: " + i);
  });
  return authored;
}

export function portCellAt(plan: PortCells, point: Point2) {
  const x = Math.floor(point.x / step), y = Math.floor(point.y / step);
  return x < 0 || y < 0 || x >= plan.columns || y >= plan.rows ? undefined : plan.cells[y * plan.columns + x];
}

export function portCellGrade(plan: PortCells, p: Point2, roads: readonly Route[]): number {
  const local = portCellAt(plan, p);
  if (local?.use !== "ground" || local.relief !== "rise" && local.relief !== "dip" ||
      roads.some(road => routeEdgeDistance(p, road) < 2)) return 0;
  const envelope = Math.sin(Math.PI * (p.x % step) / step) * Math.sin(Math.PI * (p.y % step) / step);
  return (local.relief === "rise" ? .19 : -.16) * envelope * envelope;
}

export function portCellPaint(spec: WorldSpec, plan: PortCells, roads: readonly Route[]): TerrainOperation[] {
  return plan.cells.flatMap((cell, index): TerrainOperation[] => {
    if ((cell.use !== "ground" && cell.use !== "bank" && cell.use !== "equipment") || cell.finish === "Dirt") return [];
    const center = gridPoint(spec, index % plan.columns, Math.floor(index / plan.columns));
    const radius = Math.min(3.35, center.x, center.y, spec.width - center.x, spec.height - center.y,
      ...roads.map(road => routeEdgeDistance(center, road) - .65));
    if (radius < 1.65) return [];
    return [{ op: "texture.blend", area: { type: "circle", center, radius },
      texture: "PortZion" + cell.finish, strength: cell.use === "equipment" ? .56 : .41, edgeBlend: 1.25 }];
  });
}
