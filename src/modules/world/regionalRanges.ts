import { areaDistance, cliffRowsFromCells, polylineDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { CampaignPool } from "./campaignPools.js";
import type { WorldLayout } from "./plan.js";
import { shapeCliffFootprint } from "./cliffFootprint.js";

type Row = Extract<TerrainArea, { type: "rectangle" }>;
type Plateau = { center: Point2; rows: Row[] };
type Range = { from: Point2; to: Point2; centerline: Point2[]; length: number; cells: number; rows: Row[] };
type Outcrop = { center: Point2; cells: number; addedCells: number; attached: boolean; rows: Row[] };
type Upland = { anchor: Point2; cells: number; rows: Row[]; interior: Point2[] };
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const key = ({ x, y }: Point2) => x + "/" + y;
const axes = [[-2, 0], [2, 0], [0, -2], [0, 2]] as const;
const odd = (n: number) => 2 * Math.floor(n / 2) + 1;

function cornerLevels(p: Point2, levelAt: (x: number, y: number) => number) {
  return [
    levelAt(p.x - 1, p.y - 1), levelAt(p.x + 1, p.y - 1),
    levelAt(p.x - 1, p.y + 1), levelAt(p.x + 1, p.y + 1),
  ];
}

function supportedSkirt(p: Point2, levelAt: (x: number, y: number) => number) {
  const [a, b, c, d] = cornerLevels(p, levelAt);
  return Math.max(a, b, c, d) - Math.min(a, b, c, d) <= 1 &&
    (a !== d || b !== c || a === b);
}

function floodCells(start: Point2, cells: ReadonlyMap<string, Point2>) {
  const seen = new Set([key(start)]);
  const work = [start];
  for (const p of work)
    for (const [dx, dy] of axes) {
      const id = key({ x: p.x + dx, y: p.y + dy });
      const next = cells.get(id);
      if (!next || seen.has(id)) continue;
      seen.add(id);
      work.push(next);
    }
  return seen;
}

export function planRegionalOutcrops(width: number, height: number,
  clearance: (point: Point2) => number, levelAt: (x: number, y: number) => number, seed: number,
): Outcrop[] {
  const available = new Map<string, { point: Point2; raised: boolean }>();
  for (let y = 3; y < height - 2; y += 2) for (let x = 3; x < width - 2; x += 2) {
    const corners = [-1, 1].flatMap(dy => [-1, 1].map(dx => ({ x: x + dx, y: y + dy })));
    const levels = corners.map(p => levelAt(p.x, p.y));
    if (levels.some(level => level < 1 || level > 2) || corners.some(p => clearance(p) < 2.75)) continue;
    available.set(key({ x, y }), { point: { x, y }, raised: levels.includes(2) });
  }

  const candidates: { center: Point2; cells: Map<string, Point2>; addedCells: number; score: number }[] = [];
  for (const { point: center, raised } of available.values()) {
    if (raised || (center.x - 3) % 4 || (center.y - 3) % 4) continue;
    const { x, y } = center;
    const grain = valueNoise(x / 9, y / 9, seed);
    const long = 6.1 + 2.3 * grain;
    const wide = 3.75 + .95 * valueNoise(x / 7, y / 11, seed + 1);
    const angle = Math.PI * valueNoise(x / 11, y / 8, seed + 2);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const cells = new Map<string, Point2>();
    let addedCells = 0;
    for (let dy = -10; dy <= 10; dy += 2) for (let dx = -10; dx <= 10; dx += 2) {
      const cell = available.get(key({ x: x + dx, y: y + dy }));
      if (!cell) continue;
      const u = (dx * cos + dy * sin) / long;
      const curl = 1.25 * (u * u - .35) * grain;
      const v = (dy * cos - dx * sin - curl) / (wide * (1 + .19 * Math.max(-1, Math.min(1, u))));
      const rim = 1 + .15 * valueNoise((x + dx) / 3.2, (y + dy) / 3.2, seed + 3);
      if (Math.hypot(u, v) > rim) continue;
      cells.set(key(cell.point), cell.point);
      if (!cell.raised) addedCells++;
    }
    if (addedCells < 6 || addedCells < cells.size * .65 || floodCells(center, cells).size !== cells.size) continue;
    if (addedCells === cells.size) {
      const points = [...cells.values()];
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      const box = (Math.max(...xs) - Math.min(...xs) + 2) * (Math.max(...ys) - Math.min(...ys) + 2);
      if (cells.size * 4 > box * .86) continue;
    }
    const score = Math.min(addedCells, 16) * .36 + grain * 3.4 + (addedCells < cells.size ? 1.8 : 0);
    candidates.push({ center, cells, addedCells, score });
  }

  // Check the full mesh skirt, including cells outside the stroke. This also
  // covers the union of every previously accepted outcrop on the same grid.
  const painted = new Set<number>();
  const id = (x: number, y: number) => y * (width + 1) + x;
  const outcrops: Outcrop[] = [];
  const budget = Math.min(7, Math.ceil(width * height / 2200));
  for (const { center, cells, addedCells } of candidates.sort((a, b) => b.score - a.score)) {
    if (outcrops.length >= budget) break;
    if (outcrops.some(outcrop => distance(center, outcrop.center) < 16)) continue;
    const vertices = new Set<number>();
    const points = [...cells.values()];
    for (const p of points) for (const dx of [-1, 1]) for (const dy of [-1, 1])
      vertices.add(id(p.x + dx, p.y + dy));
    if ([...vertices].some(vertex => painted.has(vertex))) continue;
    const level = (x: number, y: number) => vertices.has(id(x, y)) || painted.has(id(x, y)) ? 2 : levelAt(x, y);
    const halo = new Map<string, Point2>();
    for (const p of points) for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2]) {
      const edge = { x: p.x + dx, y: p.y + dy };
      halo.set(key(edge), edge);
    }
    if ([...halo.values()].some(p => !supportedSkirt(p, level))) continue;
    for (const vertex of vertices) painted.add(vertex);
    outcrops.push({ center, addedCells, cells: cells.size,
      attached: addedCells < cells.size, rows: cliffRowsFromCells(points) });
  }
  return outcrops;
}

export function planRegionalRanges(
  plateaus: Plateau[], clearance: (point: Point2) => number,
  levelAt: (x: number, y: number) => number, seed: number, budget: number,
  hills: Point2[] = [],
): Range[] {
  const corners = (p: Point2) => cornerLevels(p, levelAt);
  const raised = new Map<string, Point2>();
  const anchors = plateaus.flatMap(({ center, rows }) => {
    let anchor: Point2 | undefined, closest = Infinity;
    for (const { minX, maxX, minY, maxY } of rows)
      for (let y = minY + 1; y < maxY; y += 2)
        for (let x = minX + 1; x < maxX; x += 2) {
          const p = { x, y };
          if (!corners(p).every(level => level >= 2)) continue;
          raised.set(key(p), p);
          const offset = distance(p, center);
          if (offset < closest && clearance(p) >= 3.7) { anchor = p; closest = offset; }
        }
    return anchor ? [anchor] : [];
  });
  const pairs = anchors.flatMap((a, i) => anchors.slice(i + 1).flatMap(b => {
    const gap = distance(a, b);
    return gap >= 16 && gap <= 65 ? [{ a, b, gap }] : [];
  })).sort((a, b) => Math.abs(a.gap - 39) - Math.abs(b.gap - 39));
  const extensions = anchors.flatMap(a => hills.flatMap(hill => {
    const b = { x: odd(hill.x), y: odd(hill.y) };
    const gap = distance(a, b);
    return gap >= 24 && gap <= 52 && clearance(b) >= 5.5 && levelAt(b.x, b.y) === 1 ?
      [{ a, b, gap }] : [];
  })).sort((a, b) => Math.abs(a.gap - 36) - Math.abs(b.gap - 36));
  const reserved = new Set<string>();
  const clear = new Map<string, number>();
  function room(p: Point2) {
    const id = key(p);
    if (!clear.has(id)) clear.set(id, clearance(p));
    return clear.get(id)!;
  }
  function* routes(a: Point2, b: Point2, gap: number) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const side = valueNoise(a.x, b.y, seed) >= 0 ? 1 : -1;
    const steps = Math.ceil(gap / 2);
    for (const bend of [side * gap * .16, -side * gap * .16, side * gap * .31, -side * gap * .31, 0])
      yield Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps;
        const shift = bend * Math.sin(Math.PI * t) * (1 + .32 * Math.cos(2 * Math.PI * t));
        return { x: a.x + dx * t - dy / gap * shift, y: a.y + dy * t + dx / gap * shift };
      });
    // A wide obstacle can require a bend on both sides of the straight segment.
    const queue = [a];
    const prior = new Map<string, Point2 | null>([[key(a), null]]);
    for (const p of queue) {
      if (key(p) === key(b)) {
        const path: Point2[] = [];
        for (let here: Point2 | null = p; here; here = prior.get(key(here))!) path.push(here);
        if (path.length <= steps * 1.55 + 4) yield path.reverse();
        return;
      }
      for (const [dx, dy] of axes) {
        const next = { x: p.x + dx, y: p.y + dy };
        if (prior.has(key(next)) || distance(next, a) + distance(next, b) > gap * 1.42 + 4 ||
            room(next) < 3.7 || levelAt(next.x, next.y) < 1 || reserved.has(key(next))) continue;
        prior.set(key(next), p);
        queue.push(next);
      }
    }
  }
  const result: Range[] = [];
  for (const { a, b, gap } of [...pairs, ...extensions]) {
    if (floodCells(a, raised).has(key(b))) continue;
    for (const centerline of routes(a, b, gap)) {
      if (centerline.some(p => clearance(p) < 3.7)) continue;
      const additions = new Map<string, Point2>();
      const shoulders = new Map<string, Point2>();
      const band = 8;
      const minY = Math.min(...centerline.map(p => p.y)), maxY = Math.max(...centerline.map(p => p.y));
      const minX = Math.min(...centerline.map(p => p.x)), maxX = Math.max(...centerline.map(p => p.x));
      for (let y = odd(minY - band); y <= maxY + band; y += 2)
        for (let x = odd(minX - band); x <= maxX + band; x += 2) {
          const p = { x, y };
          const id = key(p);
          if (raised.has(id) || reserved.has(id) || room(p) < 3.35) continue;
          const width = 4.25 + 2.4 * valueNoise(x / 6, y / 6, seed);
          if (!centerline.slice(1).some((end, i) => segmentDistance(p, centerline[i], end) <= width)) continue;
          // Native cliff shoulders can extend beyond the source operation's rectangle.
          // Include full high cells and fill mixed level-one/two cells at their seam.
          const levels = corners(p);
          if (levels.every(level => level >= 2)) shoulders.set(id, p);
          else if (levels.every(level => level === 1 || level === 2)) additions.set(id, p);
        }
      if (additions.size < Math.max(19, .72 * gap)) continue;
      const existing = new Map([...raised, ...shoulders]);
      if (floodCells(a, existing).has(key(b))) continue;
      const union = new Map([...existing, ...additions]);
      const connected = floodCells(a, union);
      if (!connected.has(key(b))) continue;
      const cells = [...additions].flatMap(([id, p]) => connected.has(id) ? [p] : []);
      if (cells.length < Math.max(19, .72 * gap)) continue;
      for (const [id, p] of shoulders) raised.set(id, p);
      for (const p of cells) raised.set(key(p), p);
      for (const p of cells) for (const [dx, dy] of axes)
        reserved.add(key({ x: p.x + dx, y: p.y + dy }));
      const span = centerline.slice(1).reduce((length, p, i) => length + distance(p, centerline[i]), 0);
      result.push({ from: a, to: b, centerline, length: Math.round(span), cells: cells.length,
        rows: cliffRowsFromCells(cells) });
      break;
    }
    if (result.length >= budget) break;
  }
  return result;
}

export function planRegionalUplands(
  ranges: Range[], width: number, height: number, clearance: (point: Point2) => number,
  levelAt: (x: number, y: number) => number, seed: number,
): Upland[] {
  if (Math.min(width, height) < 96 || !ranges.length)
    return Math.max(width, height) <= 120 ? growRegionalTerraces(width, height, clearance, levelAt, seed) : [];
  const raised = new Map<string, Point2>();
  const available: Point2[] = [];
  for (let y = 3; y < height - 2; y += 2)
    for (let x = 3; x < width - 2; x += 2) {
      const p = { x, y };
      const levels = cornerLevels(p, levelAt);
      const wave = valueNoise(x / 7, y / 7, seed);
      const room = clearance(p);
      if (levels.every(level => level >= 2)) {
        if (room >= 3.35) raised.set(key(p), p);
      } else if (room >= 4.15 + 1.35 * wave && levels.every(level => level === 1 || level === 2)) {
        available.push(p);
      }
    }
  const footprints = ranges.map(range => {
    const backbone = range.centerline;
    const direction = {
      x: (range.to.x - range.from.x) / distance(range.to, range.from),
      y: (range.to.y - range.from.y) / distance(range.to, range.from),
    };
    const midpoint = backbone[Math.floor(backbone.length / 2)];
    const candidates = available.flatMap(p => {
      const along = (p.x - midpoint.x) * direction.x + (p.y - midpoint.y) * direction.y;
      const side = Math.sign((p.y - midpoint.y) * direction.x - (p.x - midpoint.x) * direction.y);
      // Uneven lobes widen one flank and let the other retreat. The road and
      // water reserves still clip the footprint before it can touch their banks.
      const reach = 16 + 5 * valueNoise(along / 13, side * 2, seed + 1) +
        5 * side * valueNoise(along / 22, 0, seed + 2) + 2.2 * valueNoise(p.x / 5, p.y / 5, seed + 3);
      if (Math.abs(along) > range.length / 2 + 24) return [];
      const offset = polylineDistance(p, backbone);
      return offset <= reach ? [{ p, offset }] : [];
    });
    return { range, candidates };
  }).sort((a, b) => b.candidates.length - a.candidates.length);
  const uplands: Upland[] = [];
  const claimed = new Set<string>();
  for (const { range, candidates } of footprints) {
    if (claimed.has(key(range.from))) continue;
    // Major ranges get deeper flanks. Smaller complexes leave broad open land
    // available for contrasting lightly sculpted terrain.
    const limit = uplands.length ? .004 : .01;
    const budget = Math.round(width * height * limit);
    const cells = new Map(raised);
    const growth = candidates.filter(({ p }) => !raised.has(key(p))).sort((a, b) => a.offset - b.offset);
    for (const { p } of growth) cells.set(key(p), p);
    if (!raised.has(key(range.from))) continue;
    const connected = floodCells(range.from, cells);
    const additions = growth.filter(({ p }) => connected.has(key(p))).slice(0, budget).map(({ p }) => p);
    if (additions.length < 26) continue;
    // Budget clipping can sever the tip of an otherwise reachable lobe.
    const clipped = new Map(raised);
    for (const p of additions) clipped.set(key(p), p);
    const retained = floodCells(range.from, clipped);
    const accepted = additions.filter(p => retained.has(key(p)));
    if (accepted.length < 26) continue;
    for (const id of retained) claimed.add(id);
    for (const p of accepted) raised.set(key(p), p);
    const interior = [...retained].map(id => raised.get(id)!).filter(p =>
      axes.every(([dx, dy]) => retained.has(key({ x: p.x + dx, y: p.y + dy }))));
    uplands.push({ anchor: range.from, cells: accepted.length, rows: cliffRowsFromCells(accepted), interior });
  }
  return uplands.length || Math.max(width, height) > 120
    ? uplands : growRegionalTerraces(width, height, clearance, levelAt, seed);
}

function growRegionalTerraces(width: number, height: number, clearance: (p: Point2) => number,
  levelAt: (x: number, y: number) => number, seed: number,
): Upland[] {
  const room = new Map<string, Point2>();
  const raised = new Map<string, Point2>();
  const contours = new Map<string, number>();
  for (let y = 3; y < height - 2; y += 2) for (let x = 3; x < width - 2; x += 2) {
    const p = { x, y };
    const levels = cornerLevels(p, levelAt);
    if (levels.some(level => level < 1 || level > 2)) continue;
    const margin = Math.min(...[-1, 1].flatMap(dy => [-1, 1].map(dx => clearance({ x: x + dx, y: y + dy }))));
    if (margin < 1.85) continue;
    const id = key(p);
    room.set(id, p);
    contours.set(id, Math.min(margin, 8) * .32 +
      2.8 * valueNoise(x / 12, y / 10, seed) + 1.2 * valueNoise(x / 4, y / 5, seed + 1));
    if (levels.every(level => level === 2)) raised.set(id, p);
  }
  const unseen = new Map(room);
  const pockets: { cells: Set<string>; nucleus: Set<string>; lowCells: number }[] = [];
  for (const p of unseen.values()) {
    const cells = floodCells(p, room);
    const high = new Map<string, Point2>();
    for (const id of cells) {
      unseen.delete(id);
      const terrace = raised.get(id);
      if (terrace) high.set(id, terrace);
    }
    const lowCells = cells.size - high.size;
    if (lowCells < 24) continue;
    let nucleus = new Set<string>();
    for (const start of high.values()) {
      const shelf = floodCells(start, high);
      for (const id of shelf) high.delete(id);
      if (shelf.size > nucleus.size) nucleus = shelf;
    }
    if (nucleus.size >= 4) pockets.push({ cells, nucleus, lowCells });
  }
  pockets.sort((a, b) => b.lowCells + b.nucleus.size * .6 - a.lowCells - a.nucleus.size * .6);
  const uplands: Upland[] = [];
  const painted = new Set<number>();
  const vertex = (x: number, y: number) => y * (width + 1) + x;
  for (const { cells, nucleus, lowCells } of pockets) {
    if (uplands.length === 2) break;
    const budget = Math.min(Math.floor(lowCells * .76),
      Math.round(width * height * (uplands.length ? .008 : .011)));
    const anchor = room.get(nucleus.values().next().value!)!;
    const grown = new Set(nucleus);
    const accepted: Point2[] = [];
    const patch = new Set<number>();
    const frontier = new Map<string, number>();
    const expose = (p: Point2, step: number) => {
      for (const [dx, dy] of axes) {
        const id = key({ x: p.x + dx, y: p.y + dy });
        if (cells.has(id) && !grown.has(id) && step < (frontier.get(id) ?? Infinity)) frontier.set(id, step);
      }
    };
    for (const id of nucleus) expose(room.get(id)!, 1);
    while (accepted.length < budget && frontier.size) {
      const ordered = [...frontier].sort(([a, aStep], [b, bStep]) =>
        aStep - contours.get(a)! - (bStep - contours.get(b)!));
      const next = ordered.find(([id]) => {
        const { x, y } = room.get(id)!;
        const level = (vx: number, vy: number) => Math.abs(vx - x) === 1 && Math.abs(vy - y) === 1 ||
          patch.has(vertex(vx, vy)) || painted.has(vertex(vx, vy)) ? 2 : levelAt(vx, vy);
        return [-2, 0, 2].every(dx => [-2, 0, 2].every(dy => supportedSkirt({ x: x + dx, y: y + dy }, level)));
      });
      if (!next) break;
      const [id, step] = next;
      const p = room.get(id)!;
      frontier.delete(id);
      grown.add(id);
      expose(p, step + 1);
      if (raised.has(id)) continue;
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) patch.add(vertex(p.x + dx, p.y + dy));
      accepted.push(p);
    }
    if (accepted.length < 24) continue;
    for (const id of patch) painted.add(id);
    const interior = [...grown].map(id => room.get(id)!).filter(p =>
      axes.every(([dx, dy]) => grown.has(key({ x: p.x + dx, y: p.y + dy }))));
    uplands.push({ anchor, cells: accepted.length, rows: cliffRowsFromCells(accepted), interior });
  }
  return uplands;
}

export function planValleyWall(
  roads: WorldLayout["routes"], pools: CampaignPool[], clearance: (point: Point2) => number,
  levelAt: (x: number, y: number) => number, seed: number,
) {
  const wet = pools.flatMap((pool, index) => pool.outline ? [{ outline: pool.outline, index }] : []);
  if (!wet.length) return;
  const available = new Map<string, number>();
  function terrain(p: Point2) {
    const id = key(p);
    if (!available.has(id)) {
      const levels = clearance(p) >= 2.6 ? cornerLevels(p, levelAt) : [];
      const value = !levels.length || levels.some(level => level < 1) ? 0 :
        levels.every(level => level >= 2) ? 2 : levels.some(level => level > 2) ? 0 : 1;
      available.set(id, value);
    }
    return available.get(id)!;
  }

  let best: { from: string; to: string; basin: number; passage: Point2; bank: Point2;
    crest: Point2; cells: number; span: number; joined: boolean; rows: Row[] } | undefined;
  let fit: { cells: Point2[]; direction: Point2 } | undefined;
  let bestScore = -Infinity;
  for (const road of roads) {
    if (road.kind !== "road" || road.length < 24) continue;
    function at(along: number) {
      const { from, dx, dy, length, offset } = road.segments.find(segment =>
        segment.offset + segment.length >= along)!;
      return { x: from.x + dx * (along - offset) / length, y: from.y + dy * (along - offset) / length };
    }
    for (let along = 11; along <= road.length - 10; along += 3) {
      const passage = at(along);
      if (levelAt(Math.round(passage.x), Math.round(passage.y)) !== 1) continue;
      const a = at(along - 5), b = at(along + 5);
      const length = distance(a, b);
      if (length < 5) continue;
      const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
      for (const side of [-1, 1]) {
        const nx = -side * uy, ny = side * ux;
        let water: { bank: Point2; basin: number; reach: number } | undefined;
        for (let reach = 5; reach <= 17 && !water; reach++) {
          const p = { x: passage.x - nx * reach, y: passage.y - ny * reach };
          const liquid = wet.find(pool => areaDistance(pool.outline, p) >= 1);
          if (liquid) water = { bank: p, basin: liquid.index, reach };
        }
        if (!water) continue;
        for (const offset of [7.5, 10, 12.5]) for (const [halfLength, halfWidth] of [[15, 4], [11, 4.7], [17, 3.1]]) {
          const origin = { x: passage.x + nx * offset, y: passage.y + ny * offset };
          const size = halfLength + halfWidth;
          const footprint = new Map<string, Point2>();
          for (let y = odd(origin.y - size); y <= origin.y + size; y += 2)
            for (let x = odd(origin.x - size); x <= origin.x + size; x += 2) {
              const dx = x - origin.x, dy = y - origin.y;
              const t = (dx * ux + dy * uy) / halfLength;
              if (Math.abs(t) >= 1) continue;
              const wave = .8 * Math.sin(t * 4 + .8) + .45 * t;
              const edge = Math.sqrt(1 - t * t) * halfWidth *
                (.91 + .34 * valueNoise(x / 6, y / 6, seed));
              const p = { x, y };
              if (Math.abs(dx * nx + dy * ny - wave) <= edge && terrain(p)) footprint.set(key(p), p);
            }
          const throat = [...footprint.values()].filter(p => terrain(p) === 1 &&
            Math.abs((p.x - passage.x) * ux + (p.y - passage.y) * uy) <= 3 &&
            (p.x - passage.x) * nx + (p.y - passage.y) * ny <= offset + 2);
          for (const crest of throat) {
            const connected = [...floodCells(crest, footprint)].map(id => footprint.get(id)!);
            const added = connected.filter(p => terrain(p) === 1);
            const joined = connected.length >= added.length + 5;
            if (added.length < (joined ? 10 : 20)) continue;
            const projected = connected.map(p => (p.x - origin.x) * ux + (p.y - origin.y) * uy);
            const span = Math.max(...projected) - Math.min(...projected) + 2;
            if (span < 14) continue;
            const score = added.length + span * .7 + (joined ? 12 : 0) -
              .52 * (water.reach + distance(passage, crest));
            if (score <= bestScore) continue;
            bestScore = score;
            fit = { cells: connected, direction: { x: ux, y: uy } };
            best = { from: road.from, to: road.to, basin: water.basin, passage,
              bank: water.bank, crest, cells: added.length, span, joined, rows: cliffRowsFromCells(added) };
          }
        }
      }
    }
  }
  if (!best || !fit) return best;
  const { crest, passage, joined } = best;
  const toward = { x: passage.x - crest.x, y: passage.y - crest.y };
  const length = Math.hypot(toward.x, toward.y);
  const anchor = fit.cells.find(p => terrain(p) === 1 && distance(p, crest) <= 2.9 &&
    (crest.x - p.x) * toward.x + (crest.y - p.y) * toward.y >= 1.6 * length) ?? crest;
  const keep = new Set(fit.cells.filter(p => terrain(p) === 2 || p === anchor));
  const shaped = shapeCliffFootprint(fit.cells, seed + 5, { keep, toward });
  const added = shaped.filter(p => terrain(p) === 1);
  const projection = shaped.map(p => p.x * fit.direction.x + p.y * fit.direction.y);
  const span = Math.max(...projection) - Math.min(...projection) + 2;
  if (added.length < (joined ? 10 : 20) || span < 14) return best;
  const fittedCrest = shaped.includes(crest) ? crest : anchor;
  return { ...best, crest: fittedCrest, cells: added.length, span, rows: cliffRowsFromCells(added) };
}
