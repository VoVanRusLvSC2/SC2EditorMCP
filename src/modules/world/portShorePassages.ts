import * as z from "zod/v4";
import { areaDistance, cliffRowsFromCells, connectedCliffCells, gridAreaRows } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { routeEdgeDistance } from "./worldGeometry.js";
import type { MeasuredWorldRoute, WorldLayout, WorldSpec } from "./plan.js";
import { portDistrictArea } from "./portDistricts.js";
import type { PortFloor } from "./portLandscape.js";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
export const portShorePassagesSchema = z.array(z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  basin: z.string(),
  terrace: z.string(),
  yard: z.string(),
  route: z.tuple([z.string(), z.string()]),
  at: point,
  opening: point,
  minWidth: z.number().min(3).max(7),
}).strict()).min(1).max(8);

type Frame = { point: Point2; tangent: Point2 };
type Route = MeasuredWorldRoute & { from: string; to: string };
export type PortShorePassage = z.infer<typeof portShorePassagesSchema>[number] & {
  neck: Frame; outlet: Frame; cells: Point2[]; rows: ReturnType<typeof cliffRowsFromCells>;
};

function routeFrame(road: Route, p: Point2): Frame {
  const footprint = { along: 0, halfWidth: 0 };
  routeEdgeDistance(p, road, footprint);
  const { along } = footprint;
  const segment = road.segments.find(segment => segment.offset + segment.length >= along) ?? road.segments.at(-1)!;
  const tangent = { x: segment.dx / segment.length, y: segment.dy / segment.length };
  const offset = along - segment.offset;
  return { point: { x: segment.from.x + tangent.x * offset, y: segment.from.y + tangent.y * offset }, tangent };
}

function place({ point, tangent }: Frame, along: number, across: number): Point2 {
  return { x: point.x + tangent.x * along - tangent.y * across,
    y: point.y + tangent.y * along + tangent.x * across };
}

export function planPortShorePassages(spec: WorldSpec, roads: readonly Route[],
  floors: readonly PortFloor[]): PortShorePassage[] | undefined {
  const port = spec.portLandscape;
  if (!port?.shorePassages) return;
  if (new Set(port.shorePassages.map(passage => passage.id)).size !== port.shorePassages.length)
    throw Error("WORLD_PORT_DUPLICATE_SHORE_PASSAGE");
  return port.shorePassages.map(passage => {
    const { id, basin, terrace, yard, route, at, opening } = passage;
    const road = roads.find(candidate => candidate.from === route[0] && candidate.to === route[1]);
    const drain = port.drains?.find(candidate => candidate.id === basin);
    const pool = drain && spec.pools?.[drain.basin];
    const upper = floors.find(floor => floor.zone === terrace && floor.level === 2);
    const court = port.districts?.find(district => district.id === yard && district.access);
    if (!road || !pool || !("outline" in pool) || !upper || !court || routeEdgeDistance(at, road) > 0 ||
        routeEdgeDistance(opening, road) > 0 || areaDistance(portDistrictArea(court), opening) < 0 ||
        Math.hypot(at.x - opening.x, at.y - opening.y) < 8)
      throw Error("WORLD_PORT_SHORE_PASSAGE_LINKS: " + id);
    const crest = { type: "polygon" as const, points: upper.outline };
    const water = { type: "polygon" as const, points: pool.outline };
    const neck = routeFrame(road, at), outlet = routeFrame(road, opening);
    const bank = areaDistance(water, neck.point);
    const bankSide = [-1, 1].find(side => areaDistance(water, place(neck, 0, side * 4)) > bank + 1);
    if (!bankSide || bank > -1 || bank < -8)
      throw Error("WORLD_PORT_SHORE_PASSAGE_BANK: " + id);
    const reach = road.width / 2 + 2.4;
    const profile = [[-4.1, reach + 2.3], [-2.5, reach + .7], [-.5, reach],
      [1.6, reach + .5], [2.8, reach + 1.8], [2.2, reach + 7.5], [-4.6, reach + 7.5]];
    const terraceArea = { type: "polygon" as const,
      points: profile.map(([along, across]) => place(neck, along, -bankSide * across)) };
    const reservations = [
      ...(port.districts ?? []).filter(district => district.low).map(portDistrictArea),
      ...(spec.pools ?? []).flatMap(pool => "outline" in pool ? [{ type: "polygon" as const, points: pool.outline }] : []),
    ];
    const cells = gridAreaRows(terraceArea, 2).flatMap(row => {
      const positions = [];
      for (let x = row.minX + 1; x < row.maxX; x += 2) {
        const p = { x, y: row.minY + 1 };
        if (p.x > 2 && p.y > 2 && p.x < spec.width - 2 && p.y < spec.height - 2 &&
            roads.every(candidate => routeEdgeDistance(p, candidate) >= 1.95) &&
            reservations.every(area => areaDistance(area, p) < -.8) &&
            floors.every(floor => floor.level === 1 || floor === upper ||
              areaDistance({ type: "polygon", points: floor.outline }, p) < -1.5) &&
            upper.ramps.every(({ center }) => Math.hypot(p.x - center.x, p.y - center.y) > 5))
          positions.push(p);
      }
      return positions;
    });
    const attached = connectedCliffCells(cells).find(group => group.some(p => areaDistance(crest, p) >= 1.5)) ?? [];
    const extension = attached.filter(p => areaDistance(crest, p) < 0);
    if (extension.length < 2) throw Error("WORLD_PORT_SHORE_PASSAGE_TERRACE_FIT: " + id);
    return { ...passage, neck, outlet, cells: extension, rows: cliffRowsFromCells(extension) };
  });
}

export function shorePassageWidths(passage: PortShorePassage, dry: (point: Point2) => boolean) {
  const width = (frame: Frame) => {
    if (!dry(frame.point)) return 0;
    return [-1, 1].reduce((sum, side) => {
      let step = .25;
      while (step <= 8 && dry(place(frame, 0, side * step))) step += .25;
      return sum + step - .25;
    }, 0);
  };
  return { neck: width(passage.neck), opening: width(passage.outlet) };
}

export function validatePortShoreRelief(state: TerrainState, plan: WorldLayout) {
  const { width, height } = state.descriptor;
  const dry = (p: Point2) => p.x >= 0 && p.y >= 0 && p.x < width - 1 && p.y < height - 1 &&
    (state.heights.sample(p).mask & 255) === 1 &&
    !((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) &
      (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT));
  for (const passage of plan.portShorePassages ?? []) {
    const widths = shorePassageWidths(passage, dry);
    if (widths.neck < passage.minWidth || widths.opening < widths.neck + 2.5)
      throw Error(`WORLD_PORT_SHORE_PASSAGE_WIDTH: ${passage.id} (${widths.neck} → ${widths.opening})`);
  }
}

export function portShorePassagePaint(plan: WorldLayout): TerrainOperation[] {
  return (plan.portShorePassages ?? []).flatMap(({ rows, outlet }): TerrainOperation[] => {
    const opening: TerrainArea = { type: "polygon", points: [
      place(outlet, -3.2, -1.25), place(outlet, -3.2, 1.25),
      place(outlet, 2.9, 3.35), place(outlet, 3.7, -3.55),
    ] };
    return [
      ...rows.map((area): TerrainOperation =>
        ({ op: "texture.blend", area, texture: "PortZionTiles", strength: .93, edgeBlend: .8 })),
      { op: "texture.blend", area: opening, texture: "PortZionTiles", strength: .88, edgeBlend: 1.15 },
    ];
  });
}
