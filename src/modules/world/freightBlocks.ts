import { areaDistance, gridAreaRows, polylineDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { planDefenseSkeleton } from "./defenseLayout.js";
import type { FreightYard } from "./workYards.js";
import type {MeasuredWorldRoute} from "./worldGeometry.js";
import type {WorldSpec} from "./layoutContracts.js";

import { railClearWidth, railDistance, type RailRoute } from "./railways.js";

type Road = MeasuredWorldRoute & { from: string; to: string; points: Point2[] };
type Base = ReturnType<typeof planDefenseSkeleton>["bases"][number];
type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type Corridor = Extract<TerrainArea, { type: "corridor" }>;
type BlockRole = "exchange" | "repair" | "transfer";
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const actors = {
  // Rounded-up native variant-zero extents about the original pivots.
  KorhalBuildingWrecked: [3.45, 2.51],
  BarracksWrecked: [2.80, 2.79],
  WreckedMule: [1.43, 1.17],
  Crate: [.39, .39],
} as const;

export type FreightBlock = {
  role: BlockRole;
  center: Point2;
  street: string;
  floor: Polygon;
  ledge: Polygon;
  verge: Corridor;
  props: { actor: keyof typeof actors; x: number; y: number; rotation: number; scale: number }[];
};
type BlockCandidate = Omit<FreightBlock, "role"> & { mass: number };

export function freightBlockClearance(blocks: readonly FreightBlock[], point: Point2) {
  let clearance = Infinity;
  for (const { floor, ledge, verge } of blocks)
    clearance = Math.min(clearance, -Math.max(areaDistance(floor, point), areaDistance(ledge, point), areaDistance(verge, point)));
  return clearance;
}

export function planFreightBlocks(
  spec: WorldSpec, roads: Road[], rails: RailRoute[], bases: Base[],
  obstacles: TerrainArea[], markers: Point2[], yards: FreightYard[],
) {
  const railSegments = rails.flatMap(rail => rail.segments);
  const mapCenter = { x: spec.width / 2, y: spec.height / 2 };
  const closed = [...obstacles, ...yards.flatMap(yard => [yard.floor, yard.approach])];
  const clearTerrain = (p: Point2, margin: number) =>
    p.x >= (spec.playableBounds?.left ?? 4) + margin &&
    p.x <= (spec.playableBounds?.right ?? spec.width - 4) - margin &&
    p.y >= (spec.playableBounds?.bottom ?? 4) + margin &&
    p.y <= (spec.playableBounds?.top ?? spec.height - 4) - margin &&
    railDistance(p, railSegments) >= railClearWidth + margin + .65 &&
    closed.every(area => areaDistance(area, p) < -margin) &&
    bases.every(base => areaDistance(base.bounds, p) < -margin - 1.5 &&
      base.gates.every(gate => segmentDistance(p, gate.top, gate.landing) >= margin + 4));
  const clearStreet = (p: Point2, margin: number) =>
    roads.every(road => polylineDistance(p, road.points) >= road.width / 2 + margin);
  const candidates: BlockCandidate[] = [];
  for (const road of roads) for (const segment of road.segments) {
    if (segment.length < 6.8) continue;
    const tx = segment.dx / segment.length, ty = segment.dy / segment.length;
    const rotation = Math.atan2(ty, tx);
    for (let d = 2.8; d <= segment.length - 2.8; d += 2.8) {
      const axis = { x: segment.from.x + tx * d, y: segment.from.y + ty * d };
      for (const side of [-1, 1]) for (const profile of [
        { span: 11, depth: 8.8, main: 1.52, partner: 1.01, shell: true },
        { span: 9, depth: 7.6, main: 1.24, partner: .9, shell: true },
        { span: 7, depth: 6.5, main: 1.09, partner: 1, shell: false },
        { span: 5.85, depth: 5.3, main: .93, partner: .84, shell: false },
        { span: 4.65, depth: 5.05, main: .87, partner: 1.28, shell: false },
      ]) {
        const { span, depth } = profile;
        const inset = road.width / 2 + 1.25;
        const at = (u: number, v: number) => ({
          x: axis.x + tx * u - ty * side * (inset + v),
          y: axis.y + ty * u + tx * side * (inset + v),
        });
        const center = at(0, depth / 2);
        if (!clearTerrain(center, 1.75)) continue;
        const floor = { type: "polygon" as const, points: [
          at(-span + .65, 0), at(span - 1, 0), at(span, 1.4),
          at(span - .5, depth - .8), at(span - 2.4, depth), at(-span + 1, depth), at(-span, depth - 1.2),
        ] };
        if (!floor.points.every(p => clearTerrain(p, .7) && clearStreet(p, .45))) continue;
        const narrow = span < 5;
        const main = { actor: "KorhalBuildingWrecked" as const, u: -span * (narrow ? .13 : .30), v: depth * .51, scale: profile.main };
        const partner = { actor: profile.shell ? "BarracksWrecked" as const : narrow ? "Crate" as const : "WreckedMule" as const,
          u: span * (narrow ? .71 : .51), v: depth * .57, scale: profile.partner };
        const props = [main, partner].map(({actor, u, v, scale}) => ({ actor, ...at(u, v), scale, rotation }));
        // Existing map landmarks reserve their full radius during assembly.
        if (props.some(prop => markers.some(marker => distance(marker, prop) < 5.2))) continue;
        const groundFits = [main, partner].every(({actor, u, v, scale}) => {
          const [x, y] = actors[actor];
          return [-1, 0, 1].every(ix => [-1, 0, 1].every(iy => {
            const p = at(u + ix * x * scale, v + iy * y * scale);
            return areaDistance(floor, p) >= .15 && clearTerrain(p, .85) && clearStreet(p, 1.25) &&
              markers.every(marker => distance(marker, p) > 2.5);
          }));
        });
        if (!groundFits) continue;
        const verge = { type:"corridor" as const, width: 2.65, points: [at(-span+2, -.8), at(span-2, -.8)] };
        const ledges = [];
        const shoulders = [
          ...[0, -span * .32, span * .32].map(center => ({ center, from: depth + 1.2, extent: span * .68 })),
          ...[-1, 1].map(sign => ({ center: sign * (span + 3.9), from: 1.2, extent: 2.8 })),
        ];
        for (const { center: shift, from, extent } of shoulders) for (const reach of [5.4, 4.1, 3.35]) {
          const min = shift - extent, max = shift + extent;
          const ledge = { type: "polygon" as const, points: [
            at(min, from + .9), at(min + 1.45, from), at(max - 1.05, from + .32), at(max, from + 1.5),
            at(max - 1.2, from + reach - .1), at(min + 1.8, from + reach),
          ] };
          if (!ledge.points.every(p => clearTerrain(p, 2.0) && clearStreet(p, 2.2))) continue;
          const rows = gridAreaRows(ledge, 2);
          const area = rows.reduce((sum, row) => sum + (row.maxX - row.minX) * 2, 0);
          if (area < (profile.shell ? 24 : 16) || rows.some(row => {
            for (let x = row.minX; x <= row.maxX; x += 2)
              for (const y of [row.minY, row.maxY])
                if (!clearTerrain({x,y}, 2.3) || !clearStreet({x,y}, 2.15) ||
                    markers.some(marker => distance(marker,{x,y}) < 4.4)) return true;
            return false;
          })) continue;
          // A native cliff replaces two cells of ground outside the raised part.
          // Check that skirt against the actual rotated model footprint.
          const skirtBlocked = [main, partner].some(({ actor, u, v, scale }) => {
            const [halfU, halfV] = actors[actor];
            return rows.some(row => {
              for (let y = row.minY - 1.5; y < row.maxY + 2; y++)
                for (let x = row.minX - 1.5; x < row.maxX + 2; x++) {
                  const dx = x - axis.x, dy = y - axis.y;
                  if (Math.abs(dx * tx + dy * ty - u) <= scale * halfU + .45 &&
                      Math.abs(side * (dy * tx - dx * ty) - inset - v) <= scale * halfV + .45) return true;
                }
              return false;
            });
          });
          if (skirtBlocked) continue;
          ledges.push({ ledge, area });
        }
        const backing = ledges.sort((a,b) => b.area-a.area)[0];
        if (!backing) continue;
        candidates.push({ center, street:road.from + "/" + road.to, floor, ledge:backing.ledge, verge, props,
          mass: span * 1.6 + .065 * backing.area + valueNoise(center.x/14,center.y/13,spec.seed) });
      }
    }
  }
  const result: FreightBlock[] = [];
  const choose = (role: BlockRole, pool: BlockCandidate[], rank: (candidate: BlockCandidate) => number) => {
    const choice = pool.filter(candidate => result.every(block => distance(block.center,candidate.center) >= 24))
      .sort((a,b) => rank(b) - rank(a))[0];
    if (!choice) return;
    const { center, street, floor, ledge, verge, props } = choice;
    result.push({ role, center, street, floor, ledge, verge, props });
  };
  choose("exchange", candidates, c => .75 * c.mass - 1.9 * distance(c.center, mapCenter));
  for (const yard of yards) {
    const endpoints = yard.street.split("/");
    const connected = candidates.filter(candidate => candidate.street.split("/").some(node => endpoints.includes(node)));
    choose(yard.role, connected, c => .78 * c.mass - 1.3 * distance(c.center, yard.center) + 12 * Number(c.street === yard.street));
  }
  return result;
}
