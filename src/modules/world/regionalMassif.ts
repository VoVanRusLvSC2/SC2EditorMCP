import { areaDistance, cliffRowsFromCells, polylineDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { farmClearance, type FarmPlot } from "./agriaPlanting.js";

type Bounds = Extract<TerrainArea, { type: "rectangle" }>;
type Road = { kind: string; points: Point2[]; width: number; trail?: { width: number }[] };
type Base = { bounds: Bounds; gates: { top: Point2; center: Point2; landing: Point2 }[] };
const gap = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const key = ({ x, y }: Point2) => x + "/" + y;
const neighbors = [[2, 0], [-2, 0], [0, 2], [0, -2]] as const;
const lane = (road: Road) => Math.max(road.width, ...(road.trail?.map(knot => knot.width) ?? [])) / 2;
const midpoint = (a: Point2, b: Point2): Point2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const lengthOf = (points: Point2[]) => points.slice(1).reduce((length, p, i) => length + gap(p, points[i]), 0);

function connector(a: Point2, b: Point2, next: Point2) {
  const span = gap(a, b), heading = gap(b, next);
  const exit = { x: a.x + .29 * (b.x - a.x), y: a.y + .29 * (b.y - a.y) };
  const enter = { x: b.x - .28 * span * (next.x - b.x) / heading,
    y: b.y - .28 * span * (next.y - b.y) / heading };
  const knots = Math.ceil(span / 1.45);
  return [a, ...Array.from({ length: knots - 1 }, (_, i) => {
    const t = (i + 1) / knots, u = 1 - t;
    return { x: u ** 3 * a.x + 3 * u * u * t * exit.x + 3 * u * t * t * enter.x + t ** 3 * b.x,
      y: u ** 3 * a.y + 3 * u * u * t * exit.y + 3 * u * t * t * enter.y + t ** 3 * b.y };
  }), b];
}

function connectedPlateau(cells: Point2[]) {
  const open = new Map(cells.map(p => [key(p), p]));
  let largest: Point2[] = [];
  for (const center of open.values()) {
    const tier = [center];
    open.delete(key(center));
    for (const p of tier) for (const [dx, dy] of neighbors) {
      const id = key({ x: p.x + dx, y: p.y + dy });
      const other = open.get(id);
      if (!other) continue;
      open.delete(id);
      tier.push(other);
    }
    if (tier.length > largest.length) largest = tier;
  }
  return largest;
}

export function fitMassifAroundFields(massif: { center: Point2; cells: number; rows: Bounds[] },
  approach: Road, fields: readonly FarmPlot[],
) {
  const allowed: Point2[] = [];
  for (const row of massif.rows) {
    for (let y = row.minY + 1; y < row.maxY; y += 2) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const p = { x, y };
      if (fields.every(field => farmClearance(field, p) >= 2.45)) allowed.push(p);
      else if (gap(p, massif.center) < 5.5) return;
    }
  }
  const plateau = connectedPlateau(allowed);
  if (plateau.length < Math.max(105, Math.ceil(massif.cells * .74)) ||
      !plateau.some(p => gap(p, massif.center) < 1)) return;
  const gained = plateau.filter(p => polylineDistance(p, approach.points) - lane(approach) < 3.5).length;
  if (gained < 24) return;
  return { cells: plateau.length, gained, rows: cliffRowsFromCells(plateau) };
}

export function fitRegionalMassif(roads: Road[], pools: CampaignPool[], playable: Bounds,
  bases: Base[], sites: Point2[], seed: number, shoreIndex?: number, fields: readonly FarmPlot[] = [],
) {
  const size = Math.min(playable.maxX - playable.minX, playable.maxY - playable.minY);
  const widths = roads.map(lane);
  const gates = bases.flatMap(base => base.gates.flatMap(gate => [gate.top, gate.center, gate.landing]));
  const protectedDistance = (p: Point2) => Math.min(
    areaDistance(playable, p),
    ...bases.map(base => -areaDistance(base.bounds, p) - 3),
    ...gates.map(gate => gap(gate, p) - 4),
    ...sites.map(site => gap(site, p) - 8),
    ...fields.map(field => farmClearance(field, p) - 1.4),
  );
  const ground: { p: Point2; gaps: number[] }[] = [];
  for (let y = 2 * Math.ceil(playable.minY / 2) + 3; y < playable.maxY - 2; y += 2)
    for (let x = 2 * Math.ceil(playable.minX / 2) + 3; x < playable.maxX - 2; x += 2) {
      const p = { x, y };
      if (protectedDistance(p) < 3.3 || pools.some(pool => poolOverlaps(pool, p, 5))) continue;
      ground.push({ p, gaps: roads.map((road, i) => polylineDistance(p, road.points) - widths[i]) });
    }
  let best: { road: number; points: Point2[]; center: Point2; cells: number; gained: number;
    before: number; after: number; rows: Bounds[]; junction?: { road: number; at: Point2 } } | undefined;
  let bestScore = 0;
  for (const [road, route] of roads.entries()) {
    if (road === shoreIndex || route.kind !== "road") continue;
    const half = widths[road], margin = half + 1.5;
    const staysClear = (p: Point2, q: Point2) => gap(p, q) <= .1 ||
      (protectedDistance(q) >= margin && !pools.some(pool => poolOverlaps(pool, q, margin)) &&
        roads.every((other, i) => i === road ||
          polylineDistance(q, other.points) >= half + widths[i] + 1 ||
          polylineDistance(p, other.points) < half + widths[i] + 1));
    const spare = ground.filter(cell => cell.gaps.every((clearance, i) => i === road || clearance >= 3.5));
    const { points } = route;
    const reserve = (curved: Point2[], a: Point2, b: Point2, direction: number,
      before: number, after: number, junction?: { road: number; at: Point2 },
    ) => {
      const span = gap(a, b), along = { x: (b.x - a.x) / span, y: (b.y - a.y) / span };
      const length = Math.min(size * .32, span * .88), width = size * .235;
      const margin = fields.length ? Math.max(72, size * .95) : Math.max(105, size * 1.45);
      for (const setback of [0, 7, 14, 21]) {
        const bearing = direction * setback;
        const center = { x: (a.x + b.x) / 2 - along.y * bearing, y: (a.y + b.y) / 2 + along.x * bearing };
        const grown = spare.flatMap(({ p, gaps }) => {
          const x = p.x - center.x, y = p.y - center.y;
          const u = (x * along.x + y * along.y) / length;
          const v = (-x * along.y + y * along.x) / width;
          if (Math.abs(u) > 1.17 || Math.abs(v) > 1.46) return [];
          const rim = 1 + .10 * valueNoise(p.x / 7, p.y / 7, seed) + .07 * valueNoise(p.x / 4, p.y / 4, seed + 1);
          if (Math.hypot(u, v + .28 * u * u) > rim ||
              polylineDistance(p, curved) - half < 3.5) return [];
          return [{ p, recovered: gaps[road] < 3.5 }];
        });
        if (grown.length < margin) continue;
        const cells = connectedPlateau(grown.map(cell => cell.p));
        const recovered = new Set(grown.filter(cell => cell.recovered).map(cell => key(cell.p)));
        const gained = cells.filter(p => recovered.has(key(p))).length;
        if (cells.length < margin || gained < (fields.length ? 16 : 24)) continue;
        const score = cells.length + gained * 1.2 - (after - before) * 4;
        if (score <= bestScore) continue;
        bestScore = score;
        best = { road, points: curved, center: cells.reduce((a, b) => gap(a, center) < gap(b, center) ? a : b),
          cells: cells.length, gained, before, after, rows: cliffRowsFromCells(cells), junction };
      }
    };
    for (let i = 0; i < points.length - 1; i++) for (let j = i + 1; j < points.length; j++) {
      const a = points[i], b = points[j], span = gap(a, b);
      if (span < 23 || span > 55) continue;
      const old = points.slice(i, j + 1);
      if (old.slice(1, -1).some(p => protectedDistance(p) < margin)) continue;
      const lengths = old.slice(1).map((p, k) => gap(p, old[k]));
      const before = lengths.reduce((sum, length) => sum + length, 0);
      if (before > span * 1.14) continue;
      const along = { x: (b.x - a.x) / span, y: (b.y - a.y) / span };
      const side = { x: -along.y, y: along.x };
      const sample = old.slice(1).flatMap((p, k) => {
        const q = old[k], count = Math.ceil(lengths[k] / 1.75);
        const from = lengths.slice(0, k).reduce((sum, length) => sum + length, 0);
        return Array.from({ length: count }, (_, n) => {
          const t = (n + 1) / count;
          return { p: n + 1 === count ? p : { x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t },
            t: (from + t * lengths[k]) / before };
        });
      });
      for (const offset of [-14, -10, -7, 7, 10, 14]) {
        const moved = [a];
        let valid = true, after = 0;
        let previous = a;
        for (const { p, t } of sample) {
          const room = protectedDistance(p) - margin;
          const weight = Math.max(0, Math.min(1, room / 5));
          const slide = offset * Math.sin(Math.PI * t) ** 2 * weight * weight;
          const q = t >= 1 ? b : { x: p.x + side.x * slide, y: p.y + side.y * slide };
          const last = moved.at(-1)!;
          if (!staysClear(p, q) || !staysClear(midpoint(previous, p), midpoint(last, q))) { valid = false; break; }
          after += gap(last, q);
          moved.push(q);
          previous = p;
        }
        if (!valid || after > before * 1.25 ||
            points.length + moved.length - old.length > 100) continue;
        const curved = [...points.slice(0, i), ...moved, ...points.slice(j + 1)];
        reserve(curved, a, b, -Math.sign(offset), before, after);
      }
    }
    const destination = points.at(-1)!;
    if (bases.some(base => areaDistance(base.bounds, destination) >= -1)) continue;
    // Approaches with the same destination may converge away from the site.
    // Reusing that last stretch releases ground between neighboring lanes.
    for (const [shared, other] of roads.entries()) {
      if (shared === road || other.kind !== "road" || gap(other.points.at(-1)!, destination) > .1) continue;
      const allowance = half + widths[shared] + 1;
      const clear = (p: Point2) => protectedDistance(p) >= margin &&
        !pools.some(pool => poolOverlaps(pool, p, margin)) &&
        roads.every((path, index) => index === road || index === shared ||
          polylineDistance(p, path.points) >= half + widths[index] + 1 ||
          polylineDistance(p, route.points) < half + widths[index] + 1);
      for (let i = 1; i < points.length - 1; i++) {
        const a = points[i], before = lengthOf(points.slice(i));
        if (before < 25 || before > 72 || protectedDistance(a) < margin) continue;
        for (let j = 1; j < other.points.length - 1; j++) {
          const b = other.points[j], next = other.points[j + 1], span = gap(a, b);
          if (span < 9 || span > 34 || protectedDistance(b) < margin || gap(b, destination) < 14) continue;
          const turning = ((b.x - a.x) * (next.x - b.x) + (b.y - a.y) * (next.y - b.y)) / (span * gap(b, next));
          if (turning < -.18) continue;
          const link = connector(a, b, next);
          const after = lengthOf(link) + lengthOf(other.points.slice(j));
          if (after > before * 1.2 || after < before * .78) continue;
          if (link.some((p, k) => !clear(p) || (k > 0 && !clear(midpoint(link[k - 1], p))) ||
              (gap(p, b) > allowance * 1.7 && polylineDistance(p, other.points) < allowance))) continue;
          const curved = [...points.slice(0, i), ...link, ...other.points.slice(j + 1)];
          if (curved.length > 100) continue;
          const turn = (destination.x - a.x) * (b.y - a.y) - (destination.y - a.y) * (b.x - a.x);
          reserve(curved, a, destination, -Math.sign(turn), before, after, { road: shared, at: b });
        }
      }
    }
  }
  return best;
}
