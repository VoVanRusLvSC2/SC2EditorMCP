import { areaDistance, cliffRowsFromCells, connectedCliffCells, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { regionalObjectivePad } from "./regionalObjective.js";

type Row = Extract<TerrainArea, { type: "rectangle" }>;
type Base = NonNullable<WorldLayout["defense"]>["bases"][number];
type Route = WorldLayout["routes"][number];
export type RedstoneRidge = {
  role: "canyon" | "buttress";
  base?: string;
  center: Point2;
  rows: Row[];
  cells: number;
  crown?: { rows: Row[]; cells: number };
};

const axes = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }];
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const grid = (n: number) => 2 * Math.floor(n / 2) + 1;

function connected(start: Point2, cells: Map<string, Point2>) {
  const key = ({ x, y }: Point2) => x + "/" + y;
  if (!cells.has(key(start))) return [];
  const seen = new Set([key(start)]);
  const result = [start];
  for (const p of result)
    for (const n of axes) {
      const id = key({ x: p.x + 2 * n.x, y: p.y + 2 * n.y });
      const cell = cells.get(id);
      if (!cell || seen.has(id)) continue;
      seen.add(id);
      result.push(cell);
    }
  return result;
}

export function redstoneRidges(
  spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[],
  levelAt: (x: number, y: number) => number,
  objectivePad?: ReturnType<typeof regionalObjectivePad>,
): RedstoneRidge[] {
  const { bases, central } = layout.defense!;
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 4, right: spec.width - 4, bottom: 4, top: spec.height - 4 };
  const reserved: Point2[] = [];
  const clearance = new Map<string, boolean>();
  const gates = bases.flatMap(b => b.gates);
  const pads = layout.zones.filter(z => !z.terrainOnly && !bases.some(b => b.id === z.id));
  function free(p: Point2) {
    const id = p.x + "/" + p.y;
    if (!clearance.has(id))
      clearance.set(id, p.x >= left + 3 && p.x <= right - 3 && p.y >= bottom + 3 && p.y <= top - 3 &&
        [-1, 1].every(dx => [-1, 1].every(dy => levelAt(p.x + dx, p.y + dy) === 1)) &&
        bases.every(b => areaDistance(b.bounds, p) < 0) &&
        pads.every(z => distance(z.center, p) >= (z.landform === "plain" ? 9 : 7)) &&
        (!objectivePad || distance(objectivePad.center, p) >= objectivePad.radius + 1.5) &&
        layout.routes.every(road => routeEdgeDistance(p, road) >= 2.6) &&
        gates.every(g => segmentDistance(p, g.top, g.landing) >= 5.5) &&
        pools.every(pool => !poolOverlaps(pool, p, 3)));
    return clearance.get(id) && reserved.every(q => distance(p, q) >= 4);
  }
  function shape(anchor: Point2, origin: Point2, direction: Point2, halfLength: number, halfWidth: number) {
    const span = Math.ceil(halfLength + halfWidth);
    const cells = new Map<string, Point2>();
    for (let y = grid(origin.y - span); y <= origin.y + span; y += 2)
      for (let x = grid(origin.x - span); x <= origin.x + span; x += 2) {
        const dx = x - origin.x, dy = y - origin.y;
        const along = (dx * direction.x + dy * direction.y) / halfLength;
        if (Math.abs(along) >= 1) continue;
        const tear = valueNoise(x / 4, y / 4, spec.seed);
        const across = (dy * direction.x - dx * direction.y) / halfWidth;
        if (Math.abs(across - .16 * Math.sin(along * 4 + 1)) >
            Math.sqrt(1 - along * along) * (.88 + .22 * tear)) continue;
        if (free({ x, y })) cells.set(x + "/" + y, { x, y });
      }
    return connected(anchor, cells);
  }
  function record(cells: Point2[], role: RedstoneRidge["role"], base?: Base) {
    const center = cells.reduce((point, p) => ({ x: point.x + p.x / cells.length,
      y: point.y + p.y / cells.length }), { x: 0, y: 0 });
    reserved.push(...cells);
    return { role, ...(base ? { base: base.id } : {}), center, rows: cliffRowsFromCells(cells), cells: cells.length };
  }
  function crown(cells: Point2[]) {
    const ground = new Set(cells.map(({ x, y }) => x + "/" + y));
    const core = cells.filter(({ x, y }) => [-2, 0, 2].every(dx => [-2, 0, 2].every(dy =>
      ground.has((x + dx) + "/" + (y + dy)))));
    const largest = connectedCliffCells(core).sort((a, b) => b.length - a.length)[0];
    return largest && largest.length >= 6 ? largest : [];
  }
  function at(road: Route, t: number) {
    const length = t * road.length;
    const segment = road.segments.find(s => s.offset + s.length >= length)!;
    const k = (length - segment.offset) / segment.length;
    return { x: segment.from.x + segment.dx * k, y: segment.from.y + segment.dy * k };
  }

  const result: RedstoneRidge[] = [];
  const centralRoad = layout.routes[central];
  if (centralRoad && centralRoad.length >= 20) {
    const size = Math.max(.72, Math.min(1.27, Math.min(spec.width, spec.height) / 144));
    const compact = spec.shoreRoads && Math.max(spec.width, spec.height) <= 120;
    for (const side of [-1, 1]) {
      let best: Point2[] = [], bestScore = -Infinity;
      let bestCrown: Point2[] = [];
      for (const t of [.26, .39, .52, .65, .78]) {
        const from = at(centralRoad, t - .12), to = at(centralRoad, t + .12);
        const length = distance(from, to);
        if (length < 1) continue;
        const direction = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
        const cross = at(centralRoad, t);
        for (const offset of compact ? [12, 17, 22, 26] : [12, 17, 22]) {
          const anchor = { x: grid(cross.x - side * offset * direction.y),
            y: grid(cross.y + side * offset * direction.x) };
          for (const width of compact ? [4.6, 7.8] : [4.6]) {
            const cells = shape(anchor, anchor, direction, (width > 5 ? 15 : 12) * size, width * size);
            const high = compact ? crown(cells) : [];
            // Give the summit a full lower shoulder. A broad two-tier
            // profile fits only where both tiers clear the approaches.
            if (width > 5 && !high.length) continue;
            const score = cells.length + 1.8 * high.length - 8 * Math.abs(t - .5) - .18 * offset;
            if (cells.length < 10 || score <= bestScore) continue;
            best = cells;
            bestCrown = high;
            bestScore = score;
          }
        }
      }
      if (best.length) result.push({ ...record(best, "canyon"),
        ...(bestCrown.length ? { crown: { rows: cliffRowsFromCells(bestCrown), cells: bestCrown.length } } : {}) });
    }
  }

  for (const base of bases) {
    let best: Point2[] = [], bestScore = -Infinity;
    const raised = base.strokes.filter(stroke => stroke.parameters.level === 2);
    for (const axis of axes) {
      const { minX, maxX, minY, maxY } = base.bounds;
      const low = axis.x ? minY : minX, high = axis.x ? maxY : maxX;
      const wall = axis.x === -1 ? minX : axis.x === 1 ? maxX : axis.y === -1 ? minY : maxY;
      for (let cross = low + 3; cross <= high - 3; cross += 2) {
        const anchor = axis.x ? { x: wall + axis.x, y: cross } : { x: cross, y: wall + axis.y };
        const deck = { x: anchor.x - 2 * axis.x, y: anchor.y - 2 * axis.y };
        if (!raised.some(({ area }) => areaDistance(area, deck) > 0) || !free(anchor)) continue;
        const origin = { x: anchor.x + 3 * axis.x, y: anchor.y + 3 * axis.y };
        const cells = shape(anchor, origin, axis, 7.1, 4.25);
        const score = cells.length + valueNoise(anchor.x, anchor.y, spec.seed);
        if (cells.length < 9 || score <= bestScore) continue;
        best = cells;
        bestScore = score;
      }
    }
    if (best.length) result.push(record(best, "buttress", base));
  }
  return result;
}
