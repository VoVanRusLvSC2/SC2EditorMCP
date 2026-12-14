import { areaDistance, cliffRowsFromCells, connectedCliffCells, segmentDistance, valueNoise } from "../../core/geometry.js";
import { rampFrameOverlaps } from "../terrain/rampProfile.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import { poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { cliffFacePenalty, shapeCliffFootprint } from "./cliffFootprint.js";
import { routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { regionalObjectivePad } from "./regionalObjective.js";

type Row = Extract<TerrainArea, { type: "rectangle" }>;
type Base = NonNullable<WorldLayout["defense"]>["bases"][number];
type Route = WorldLayout["routes"][number];
export type RedstoneRidge = {
  role: "canyon" | "buttress" | "mesa" | "summit";
  base?: string;
  reserved?: true;
  center: Point2;
  rows: Row[];
  cells: number;
  crown?: { rows: Row[]; cells: number };
};

type CompactRidgeStep =
  | { stage: "reserve" }
  | { stage: "finish"; ridges: readonly RedstoneRidge[]; nativeLevel: (x: number, y: number) => number };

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

function ridgeGeometry(
  spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[],
  levelAt: (x: number, y: number) => number,
  objectivePad?: ReturnType<typeof regionalObjectivePad>,
  compact?: CompactRidgeStep,
  stagePadClearance: (p: Point2) => number = () => Infinity,
) {
  const { bases, central } = layout.defense!;
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 4, right: spec.width - 4, bottom: 4, top: spec.height - 4 };
  const reserved: Point2[] = [];
  const clearance = new Map<string, boolean>();
  const gates = bases.flatMap(b => b.gates);
  const pads = layout.zones.filter(z => !z.terrainOnly && !bases.some(b => b.id === z.id));
  const clearFeatures = (p: Point2) =>
    stagePadClearance(p) >= Math.SQRT2 &&
    bases.every(b => areaDistance(b.bounds, p) < 0) &&
    pads.every(z => distance(z.center, p) >= (z.landform === "plain" ? 9 : 7)) &&
    (!objectivePad || distance(objectivePad.center, p) >= objectivePad.radius + 1.5) &&
    layout.routes.every(road => routeEdgeDistance(p, road) >= 2.6) &&
    gates.every(g => segmentDistance(p, g.top, g.landing) >= 5.5) &&
    pools.every(pool => !poolOverlaps(pool, p, 3));

  function insidePlayable(p: Point2, margin: number) {
    return p.x >= left + margin && p.x <= right - margin &&
      p.y >= bottom + margin && p.y <= top - margin;
  }

  function free(p: Point2, margin = 3) {
    if (!insidePlayable(p, margin) ||
        (margin < 0 && (p.x < 5 || p.x > spec.width - 5 || p.y < 5 || p.y > spec.height - 5))) return false;
    const id = p.x + "/" + p.y;
    if (!clearance.has(id))
      clearance.set(id, [-1, 1].every(dx => [-1, 1].every(dy => levelAt(p.x + dx, p.y + dy) === 1)) &&
        clearFeatures(p));
    return clearance.get(id) === true && reserved.every(q => distance(p, q) >= 4);
  }
  function shape(anchor: Point2, origin: Point2, direction: Point2,
    halfLength: number, halfWidth: number, fits: (p: Point2) => boolean = free) {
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
        if (fits({ x, y })) cells.set(x + "/" + y, { x, y });
      }
    return connected(anchor, cells);
  }
  function record(cells: Point2[], role: RedstoneRidge["role"], base?: Base) {
    const center = cells.reduce((point, p) => ({ x: point.x + p.x / cells.length,
      y: point.y + p.y / cells.length }), { x: 0, y: 0 });
    reserved.push(...cells);
    const rows = cliffRowsFromCells(cells);
    if (role === "summit") return { role, center, rows: [], cells: 0, crown: { rows, cells: cells.length } };
    return { role, ...(base ? { base: base.id } : {}), center, rows, cells: cells.length };
  }
  function supportedCrown(cells: Point2[]) {
    const ground = new Set(cells.map(({ x, y }) => x + "/" + y));
    return cells.filter(({ x, y }) => [-2, 0, 2].every(dx => [-2, 0, 2].every(dy =>
      ground.has((x + dx) + "/" + (y + dy)))));
  }
  function crown(cells: Point2[], minimum = 6, inside = false) {
    const supported = supportedCrown(cells);
    const core = inside ? supported.filter(({ x, y }) =>
      x >= left + 1 && x <= right - 1 && y >= bottom + 1 && y <= top - 1) : supported;
    const largest = connectedCliffCells(core).sort((a, b) => b.length - a.length)[0];
    return largest && largest.length >= minimum ? largest : [];
  }
  function at(road: Route, t: number) {
    const length = t * road.length;
    const segment = road.segments.find(s => s.offset + s.length >= length)!;
    const k = (length - segment.offset) / segment.length;
    return { x: segment.from.x + segment.dx * k, y: segment.from.y + segment.dy * k };
  }

  return {
    bases, central, left, right, bottom, top, reserved, clearance, gates, pads, clearFeatures,
    insidePlayable, free, shape, record, supportedCrown, crown, at
  };
}

export function redstoneRidges(
  spec: WorldSpec, layout: WorldLayout, pools: CampaignPool[],
  levelAt: (x: number, y: number) => number,
  objectivePad?: ReturnType<typeof regionalObjectivePad>,
  compact?: CompactRidgeStep,
  stagePadClearance: (p: Point2) => number = () => Infinity,
): RedstoneRidge[] {
  const geometry=ridgeGeometry(spec, layout, pools, levelAt, objectivePad, compact, stagePadClearance);
  const { bases, central, free, shape, record, crown, at }=geometry;
  const centralRoad = layout.routes[central];
  if (compact) return fitCompactRidges(compact, geometry, spec, layout, levelAt, objectivePad, centralRoad);

  const result: RedstoneRidge[] = [];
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

  function fitCompactRidges(step: CompactRidgeStep, geometry:ReturnType<typeof ridgeGeometry>, spec:WorldSpec, layout:WorldLayout, levelAt:(x:number,y:number)=>number, objectivePad:ReturnType<typeof regionalObjectivePad>|undefined, centralRoad:WorldLayout['routes'][number]) {
  const { bases, left, right, bottom, top, reserved, gates, clearFeatures, insidePlayable, free, shape, record, supportedCrown, crown }=geometry;
    const existing = step.stage === "finish" ? step.ridges : [];
    const nativeLevel = step.stage === "finish" ? step.nativeLevel : levelAt;
    const additions: RedstoneRidge[] = [];
    for (const ridge of existing) for (const row of ridge.rows)
      for (let x = row.minX + 1; x < row.maxX; x += 2) reserved.push({ x, y: row.minY + 1 });
    const rampFrames = gates.map(({ center, top, landing }) => {
      const length = distance(top, landing);
      const up = [(top.x - landing.x) / length, (top.y - landing.y) / length];
      return { center: [center.x, center.y], up, right: [up[1], -up[0]] };
    });
    const roadSkirts = new Map<string, boolean>();
    const clearSkirt = (p: Point2) => {
      const id = p.x + "/" + p.y;
      // The lower cliff mesh reaches beyond the painted two-cell square.
      if (!roadSkirts.has(id)) {
        const clear = layout.routes.every(road => routeEdgeDistance(p, road) >= 4.25) &&
          rampFrames.every(({ center, up, right }) =>
            !rampFrameOverlaps(center, up, right, p.x - 3, p.y - 3, p.x + 3, p.y + 3));
        roadSkirts.set(id, clear);
      }
      return roadSkirts.get(id) === true;
    };
    const fits = (p: Point2, margin = 3) => free(p, margin) && clearSkirt(p);
    const candidates = (margin: number, accepts = (p: Point2) => fits(p, margin)) => {
      const cells: Point2[] = [];
      for (let y = grid(bottom + margin); y <= top - margin; y += 2)
        for (let x = grid(left + margin); x <= right - margin; x += 2)
          if (accepts({ x, y })) cells.push({ x, y });
      return cells;
    };
    const fitMesa = (margin: number, accepts = (p: Point2) => fits(p, margin), shortFaces = false) => {
      const anchors = supportedCrown(candidates(margin, accepts));
      const fitProfile = (long: number, wide: number) => {
        let best: { cells: Point2[]; high: Point2[]; score: number } | undefined;
        for (const anchor of anchors) {
          const variance = valueNoise(anchor.x / 7, anchor.y / 7, spec.seed);
          for (let heading = 0; heading < 8; heading++) {
            const angle = heading * Math.PI / 8 + .27 * variance;
            const direction = { x: Math.cos(angle), y: Math.sin(angle) };
            const cells = shape(anchor, anchor, direction, long, wide, accepts);
            const high = crown(cells, 3, true);
            if (!high.length) continue;
            const lowerFace = cliffFacePenalty(cells, 12);
            const upperFace = cliffFacePenalty(high, shortFaces ? 10 : 12);
            if (shortFaces && (lowerFace || upperFace)) continue;
            const outside = cells.filter(p => !insidePlayable(p, 0)).length;
            const score = cells.length + 5 * high.length - outside * 1.7 + 1.3 * variance -
              lowerFace - 1.5 * upperFace;
            if (!best || score > best.score) best = { cells, high, score };
          }
        }
        return best;
      };
      const narrow = fitProfile(10.8, 5.7);
      const broad = fitProfile(11.8, 6.85);
      const best = broad && (!narrow || broad.high.length > narrow.high.length && broad.score >= narrow.score)
        ? broad : narrow;
      if (!best) return;
      const { cells, high } = best;
      const keep = new Set(cells.filter(p => high.some(q => Math.abs(p.x - q.x) <= 2 && Math.abs(p.y - q.y) <= 2)));
      return { high, cells: shapeCliffFootprint(cells, spec.seed, {
        keep, maxStraightRun: 12, canGrow: accepts,
      }) };
    };
    const clearPads = (p: Point2) =>
      (!objectivePad || distance(p, objectivePad.center) >= objectivePad.radius + 3) &&
      bases.every(base => areaDistance(base.bounds, p) < -2.5 &&
        base.minerals.every(mineral => distance(p, mineral) >= 4.5));
    const solidShoulder = (p: Point2, tier: number) =>
      p.x >= 3 && p.x <= spec.width - 3 && p.y >= 3 && p.y <= spec.height - 3 &&
      [-3, -1, 1, 3].every(dx => [-3, -1, 1, 3].every(dy => nativeLevel(p.x + dx, p.y + dy) === tier));
    const crownedMesa = ({ cells, high }: NonNullable<ReturnType<typeof fitMesa>>): RedstoneRidge => ({
      ...record(cells, "mesa"), crown: { rows: cliffRowsFromCells(high), cells: high.length },
    });
    const fitClearMesa = (accepts: (p: Point2) => boolean, interiorMinimum = 6) => {
      const search = (margin: number) => fitMesa(margin, p =>
        fits(p, margin) && clearPads(p) && solidShoulder(p, 1) && accepts(p), true);
      const interior = search(0);
      // An outer row of the lower collar may use the non-playable margin.
      const edge = !interior || interior.high.length < interiorMinimum ? search(-1) : undefined;
      return edge && (!interior || edge.high.length > interior.high.length) ? edge : interior;
    };
    if (step.stage === "reserve") {
      // Commit the two-tier landforms before smaller hollows and terraces
      // divide the remaining ground.
      // These forms are installed after graded ground. Leave the full
      // native synchronization halo outside the defended and objective pads.
      const clearReserve = (p: Point2) =>
        (!objectivePad || distance(p, objectivePad.center) >= objectivePad.radius + 4.5) &&
        bases.every(base => areaDistance(base.bounds, p) < -4.5) &&
        (layout.regionalMassif?.rows ?? []).every(row => areaDistance(row, p) < -2);
      const first = fitClearMesa(clearReserve, 8);
      if (!first || first.high.length < 7) return additions;
      const lead = crownedMesa(first);
      additions.push({ ...lead, reserved: true });
      const companion = fitClearMesa(p => distance(p, lead.center) >= 18 && clearReserve(p));
      if (companion && companion.high.length >= 6) additions.push({ ...crownedMesa(companion), reserved: true });
      return additions;
    }
    if (!existing.some(ridge => ridge.crown)) {
      // Both tiers stay on native cells. If the playable strip is too narrow,
      // the lower talus may extend to the unused side of the boundary.
      const interior = fitMesa(3);
      const mesa = interior && interior.high.length >= 6 ? interior : fitMesa(-3) ?? interior;
      if (mesa) additions.push(crownedMesa(mesa));
    }

    // On a tight map the sampled axes above can miss the wedge between roads.
    // Align smaller shoulders to the nearest real road segment in those gaps.
    const roads = layout.routes.filter(route => route.kind === "road");
    const shoulders = existing.filter(ridge => ridge.role === "canyon");
    while (shoulders.length < 2) {
      let best: Point2[] = [], bestScore = -Infinity;
      for (const anchor of candidates(3)) {
        if (shoulders.some(ridge => distance(ridge.center, anchor) < 13)) continue;
        let nearest: Route | undefined, edge = Infinity;
        for (const road of roads) {
          const clearance = routeEdgeDistance(anchor, road);
          if (clearance >= edge) continue;
          nearest = road;
          edge = clearance;
        }
        if (!nearest || edge > 9) continue;
        let direction: Point2 | undefined, nearestSegment = Infinity;
        for (const segment of nearest.segments) {
          const { from, dx, dy, length } = segment;
          const d = segmentDistance(anchor, from, { x: from.x + dx, y: from.y + dy });
          if (d >= nearestSegment) continue;
          nearestSegment = d;
          direction = { x: dx / length, y: dy / length };
        }
        if (!direction) continue;
        const cells = shape(anchor, anchor, direction, 6.6, 3.35, fits);
        const mainEdge = centralRoad ? routeEdgeDistance(anchor, centralRoad) : edge;
        const score = cells.length - .24 * edge - .1 * mainEdge + valueNoise(anchor.x / 5, anchor.y / 5, spec.seed);
        if (cells.length < 5 || score <= bestScore) continue;
        best = cells;
        bestScore = score;
      }
      if (!best.length) break;
      const shoulder = record(best, "canyon");
      shoulders.push(shoulder);
      additions.push(shoulder);
    }
    const peaks = [...existing, ...additions].filter(ridge => ridge.crown).map(ridge => ridge.center);
    const nearPeak = (p: Point2) => peaks.some(peak => distance(peak, p) < 15);
    // A finishing pass can use gaps that remain after the reserved ridges,
    // existing foothills and playable approaches have been shaped.
    const gapMesa = fitClearMesa(p => !nearPeak(p));
    if (gapMesa && gapMesa.high.length >= 4) {
      const ridge = crownedMesa(gapMesa);
      additions.push(ridge);
      peaks.push(ridge.center);
    }

    // A narrow protected valley may already have enough lower rock to carry
    // a small summit. Use the actual native shoulder and leave its rim.
    const capSites = candidates(3, p => !nearPeak(p) && clearFeatures(p) &&
      clearSkirt(p) && clearPads(p) && solidShoulder(p, 2));
    const support = new Set(capSites.map(({ x, y }) => x + "/" + y));
    let bestCap: Point2[] = [], bestScore = -Infinity;
    for (const anchor of capSites) {
      const variance = valueNoise(anchor.x / 6, anchor.y / 6, spec.seed + 8);
      for (let heading = 0; heading < 4; heading++) {
        const angle = heading * Math.PI / 4 + .28 * variance;
        const cells = shape(anchor, anchor, { x: Math.cos(angle), y: Math.sin(angle) },
          5.7, 3.9, p => support.has(p.x + "/" + p.y));
        if (cells.length < 4 || cliffFacePenalty(cells, 10)) continue;
        const score = cells.length + 1.6 * variance;
        if (score <= bestScore) continue;
        bestCap = cells;
        bestScore = score;
      }
    }
    if (bestCap.length) {
      const xs = new Set(bestCap.map(p => p.x)), ys = new Set(bestCap.map(p => p.y));
      if (xs.size > 1 && ys.size > 1 && xs.size * ys.size === bestCap.length) {
        // A short cliff can still look like a square pedestal. Recess the
        // corner facing the valley while keeping the remaining crown joined.
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const valleyDistance = (p: Point2) =>
          Math.min(spec.width + spec.height, ...roads.map(road => routeEdgeDistance(p, road)));
        const corners = bestCap.filter(p => (p.x === minX || p.x === maxX) && (p.y === minY || p.y === maxY));
        const cut = corners.sort((a, b) => valleyDistance(a) - valleyDistance(b))[0];
        bestCap = bestCap.filter(point => point !== cut);
      }
      additions.push(record(bestCap, "summit"));
    }
    return additions;
  }
