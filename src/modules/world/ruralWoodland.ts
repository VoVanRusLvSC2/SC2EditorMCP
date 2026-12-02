import { areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import { farmClearance } from "./agriaPlanting.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { WoodlandPalette } from "./woodlandPalette.js";
import { riverDepth, type Structures } from "./structures.js";

type Belt = {
  center: Point2;
  angle: number;
  length: number;
  width: number;
  rise: number;
  cells: Point2[];
  junction?: string;
  side?: -1 | 1;
  westShoulder?: true;
};
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const ridgeRadius = (u: number, v: number, length: number, width: number) => {
  const along = u / length;
  const bend = .36 * along * along - .18 * along;
  return Math.hypot(along, (v / width - bend) / (1 + .15 * along));
};
const pointAt = (belt: Pick<Belt, "center" | "angle">, u: number, v: number) => ({
  x: belt.center.x + u * Math.cos(belt.angle) - v * Math.sin(belt.angle),
  y: belt.center.y + u * Math.sin(belt.angle) + v * Math.cos(belt.angle),
});

export function findRuralJunction(spec: WorldSpec, layout: WorldLayout) {
  const core = { x: spec.width / 2, y: spec.height / 2 };
  return layout.zones.filter(zone => distance(core, zone.center) < Math.min(spec.width, spec.height) * .23)
    .map(zone => ({ zone, roads: layout.routes.filter(road => road.from === zone.id || road.to === zone.id) }))
    .filter(site => site.roads.length >= 3 && site.roads.some(road => road.surfaceClass === "main"))
    .sort((a, b) => b.roads.length - a.roads.length || distance(core, a.zone.center) - distance(core, b.zone.center))[0];
}

export function ruralRouteProfile(road: WorldLayout["routes"][number], junction?: string) {
  const width = road.surfaceClass === "main" ? 5.8 : road.surfaceClass === "service" ? 3.4 : 3.1;
  const pinch = road.surfaceClass === "main" ? 4.2 : 3.1;
  const shoulder = Math.min(.45, 12 / road.length);
  const points = [{ at: 0, width: pinch }, { at: shoulder * .44, width: pinch + .1 },
    { at: shoulder, width }, { at: 1, width }];
  const trail = road.from === junction ? points : road.to === junction
    ? points.map(knot => ({ ...knot, at: 1 - knot.at })).reverse() : [
      { at: 0, width }, { at: .28, width: width + .35 }, { at: .65, width: width - .3 }, { at: 1, width },
    ];
  return { ...road, width, trail };
}

function junctionAxis(junction: NonNullable<ReturnType<typeof findRuralJunction>>) {
  const { zone, roads } = junction;
  const exits = roads.filter(road => road.surfaceClass === "main").map(road => {
    const fromStart = road.from === zone.id;
    const points = fromStart ? road.points : [...road.points].reverse();
    const exit = points.find(point => distance(zone.center, point) >= 9) ?? points.at(-1)!;
    const reach = distance(exit, zone.center);
    return { x: (exit.x - zone.center.x) / reach, y: (exit.y - zone.center.y) / reach };
  });
  const first = exits[0];
  const other = exits.slice(1).sort((a, b) => (a.x - b.x) * first.x + (a.y - b.y) * first.y)[0];
  if (!other) return first;
  const chord = { x: first.x - other.x, y: first.y - other.y };
  return Math.hypot(chord.x, chord.y) >= .45 ? chord : first;
}

function extendWestGrove(belt: Belt, junction: Point2, cells: ReadonlyMap<string, number>,
  neighbors: Belt[], seed: number,
) {
  const key = (p: Point2) => p.x + "/" + p.y;
  const occupied = new Set(neighbors.flatMap(other => other.cells.map(key)));
  const planted = new Set(belt.cells.map(key));
  const fringe = new Map<string, { cell: Point2; rank: number }>();
  const reach = Math.min(11, Math.max(6.5, belt.length * .83));
  function border(cell: Point2) {
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const next = { x: cell.x + dx, y: cell.y + dy };
      const id = key(next);
      if (planted.has(id) || occupied.has(id) || fringe.has(id) || !cells.has(id)) continue;
      const root = { x: next.x + .5, y: next.y + .5 };
      const span = distance(root, belt.center);
      if (root.x > junction.x - 1.9 || span > reach || distance(root, junction) > 19.5) continue;
      const grain = valueNoise(next.x / 4.7, next.y / 4.7, seed);
      const rank = .52 * grain - .17 * span - .11 * Math.abs(Math.min(9, cells.get(id)!) - 3);
      fringe.set(id, { cell: next, rank });
    }
  }
  belt.cells.forEach(border);
  const limit = Math.min(140, Math.max(58, Math.ceil(belt.cells.length * 1.62)));
  while (belt.cells.length < limit && fringe.size) {
    const { cell } = [...fringe.values()].reduce((a, b) => a.rank >= b.rank ? a : b);
    const id = key(cell);
    fringe.delete(id);
    planted.add(id);
    belt.cells.push(cell);
    border(cell);
  }
}

export function shapeRuralWoodland(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  structures: Structures, objective?: { center: Point2; radius: number },
) {
  const { width, height } = spec;
  const seed = seedFor(spec.seed, "regional woodland");
  const bases = layout.defense?.bases ?? [];
  const gates = bases.flatMap(base => base.gates);
  const core = { x: width / 2, y: height / 2 };
  const junction = findRuralJunction(spec, layout);
  const axis = junction && junctionAxis(junction);
  const sideOf = (p: Point2) => (axis && junction &&
    (p.x - junction.zone.center.x) * axis.y - (p.y - junction.zone.center.y) * axis.x < 0 ? -1 : 1);
  const junctionRoads = junction?.roads.map(road => ruralRouteProfile(road, junction.zone.id)) ?? [];
  const atJunction = (p: Point2) => junction && distance(junction.zone.center, p) < 19;
  const otherRoads = layout.routes.filter(road => !junction?.roads.includes(road));
  const nearbySites = layout.zones.filter(zone => !zone.terrainOnly);
  const clearance = (p: Point2) => Math.min(
    p.x - width * .17, width * .83 - p.x, p.y - height * .18, height * .83 - p.y,
    ...(atJunction(p)
      ? [
          ...junctionRoads.map(road => routeEdgeDistance(p, road) - 1.05),
          ...otherRoads.map(road => routeEdgeDistance(p, road) - 1.15),
        ]
      : layout.routes.map(road => routeEdgeDistance(p, road) - 2.1)),
    ...bases.map(base => -areaDistance(base.bounds, p) - 2.5),
    ...gates.map(gate => segmentDistance(p, gate.top, gate.landing) - 5.5),
    ...(layout.farmPlots ?? []).map(field => farmClearance(field, p) - 1.2),
    ...nearbySites.map(zone => distance(p, zone.center) - (zone === junction?.zone ? 3.5 : 6.7)),
    ...structures.pools.map(pool => -areaDistance(pool.outline ?? pool.bounds, p) - 2.8),
    objective ? distance(p, objective.center) - objective.radius - 2 : Infinity,
  );
  const safe = (p: Point2, margin = 0) => {
    if (clearance(p) < margin || riverDepth(p.x, p.y, structures) > .05) return false;
    if ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) return false;
    const sample = state.heights.sample(p);
    const level = sample.mask & 255;
    return (level === 1 || level === 2 && atJunction(p)) && sample.slope < (atJunction(p) ? .47 : .34);
  };
  const cells = new Map<string, number>();
  for (let y = 3; y < height - 3; y++) for (let x = 3; x < width - 3; x++) {
    const cell = { x: x + .5, y: y + .5 };
    if (safe(cell, .36)) cells.set(x + "/" + y, atJunction(cell) ?
      Math.min(...junctionRoads.map(road => routeEdgeDistance(cell, road))) : Infinity);
  }
  const candidates: { belt: Belt; score: number }[] = [];
  const starts: Point2[] = [];
  for (let y = Math.ceil(height * .20); y < height * .80; y += 3)
    for (let x = Math.ceil(width * .20); x < width * .80; x += 3) starts.push({ x, y });
  if (junction) for (let dy = -13; dy <= 13; dy += 2)
    for (let dx = -13; dx <= 13; dx += 2) starts.push({ x: junction.zone.center.x + dx, y: junction.zone.center.y + dy });
  for (const { x, y } of starts) {
    const center = { x: x + valueNoise(x, y, seed), y: y + valueNoise(x, y, seed + 1) };
    if (!safe(center)) continue;
    const bend = valueNoise(x / 6, y / 6, seed + 2) * .26;
    for (const heading of [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4]) {
      const dimensions = [[15, 6.5], [12, 5.8], [10, 4.6], [8, 3.9], [6.6, 3.4], [5.6, 2.55]];
      const local = atJunction(center);
      if (local) dimensions.push([4.6, 2.65], [3.9, 2.35]);
      for (const [length, breadth] of dimensions) {
        const angle = heading + bend;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const cellsByKey = new Map<string, Point2>();
        const extent = Math.ceil(length);
        for (let py = Math.floor(center.y) - extent; py <= Math.floor(center.y) + extent; py++) {
          for (let px = Math.floor(center.x) - extent; px <= Math.floor(center.x) + extent; px++) {
            const dx = px + .5 - center.x, dy = py + .5 - center.y;
            if (ridgeRadius(dx * cos + dy * sin, -dx * sin + dy * cos, length, breadth) >= 1) continue;
            const key = px + "/" + py;
            if (cells.has(key) && (!local || sideOf({ x: px + .5, y: py + .5 }) === sideOf(center)))
              cellsByKey.set(key, { x: px, y: py });
          }
        }
        const key = Math.floor(center.x) + "/" + Math.floor(center.y);
        const first = cellsByKey.get(key);
        if (!first) continue;
        cellsByKey.delete(key);
        const connected = [first];
        for (const p of connected) for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const neighbor = (p.x + dx) + "/" + (p.y + dy);
          const cell = cellsByKey.get(neighbor);
          if (!cell) continue;
          connected.push(cell);
          cellsByKey.delete(neighbor);
        }
        const frontage = connected.filter(cell => (cells.get(cell.x + "/" + cell.y) ?? Infinity) <= 4.35).length;
        const shoulder = local && frontage >= 8;
        if (connected.length < Math.max(shoulder ? 17 : 22, Math.PI * length * breadth * (shoulder ? .29 : .53))) continue;
        const nearBend = layout.ruralMeanders && layout.routes.some(road => road.surfaceClass === "main" &&
          routeEdgeDistance(center, road) >= 2 && routeEdgeDistance(center, road) <= 8);
        const belt: Belt = { center, length, width: breadth, angle, cells: connected,
          rise: shoulder ? 2.5 + .092 * length + .28 * valueNoise(x, y, seed + 3)
            : (length / 12) * (2.15 + (nearBend ? .32 : 0) + .33 * valueNoise(x, y, seed + 3)),
          ...(shoulder ? { junction: junction.zone.id, side: sideOf(center) } : {}) };
        const centerDistance = distance(center, core);
        candidates.push({ belt, score: connected.length * .13 - .14 * centerDistance + bend +
          (nearBend ? 5 : 0) + (shoulder ? 16 + Math.min(24, frontage) * .48 -
            .42 * distance(center, junction.zone.center) : 0) });
        break;
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const belts: Belt[] = [];
  const fitsBeside = (belt: Belt, other: Belt) => {
    const minSpacing = belt.junction && other.junction ?
      (belt.side === other.side ? 10 : 5.6) : Math.max(12, .78 * (belt.length + other.length));
    return distance(other.center, belt.center) >= minSpacing &&
      !other.cells.some(a => belt.cells.some(b => a.x === b.x && a.y === b.y));
  };
  // Reserve the facing pair before an extra ridge can claim the open side.
  const sides = [-1, 1].map(side => candidates.filter(({ belt }) => belt.side === side).slice(0, 18));
  let pair: { belts: [Belt, Belt]; score: number } | undefined;
  for (const left of sides[0]) for (const right of sides[1]) {
    if (!fitsBeside(left.belt, right.belt)) continue;
    const score = left.score + right.score - .35 * distance(left.belt.center, right.belt.center);
    if (!pair || score > pair.score) pair = { belts: [left.belt, right.belt], score };
  }
  if (pair) belts.push(...pair.belts);
  const western = junction && candidates.filter(({ belt }) => belt.junction && belt.center.x < junction.zone.center.x - 2)
    .sort((a, b) => (b.score - a.score) +
      .53 * (distance(a.belt.center, junction.zone.center) - distance(b.belt.center, junction.zone.center)));
  const west = western?.find(({ belt }) => belts.includes(belt) || belts.every(other => fitsBeside(belt, other)))?.belt;
  if (west && !belts.includes(west)) belts.push(west);
  for (const { belt } of candidates) {
    if (belts.length >= 5) break;
    if (belt.junction && belts.filter(other => other.junction).length >= 3) continue;
    if (belts.every(other => fitsBeside(belt, other))) belts.push(belt);
  }
  if (junction && west) {
    west.westShoulder = true;
    extendWestGrove(west, junction.zone.center, cells, belts.filter(belt => belt !== west), seed + 9);
  }
  for (const belt of belts) {
    const limit = Math.ceil(belt.length);
    const cx = Math.round(belt.center.x), cy = Math.round(belt.center.y);
    const cos = Math.cos(belt.angle), sin = Math.sin(belt.angle);
    const footprint = new Set(belt.cells.map(cell => cell.x + "/" + cell.y));
    for (let y = cy - limit; y <= cy + limit; y++) for (let x = cx - limit; x <= cx + limit; x++) {
      const dx = x - belt.center.x, dy = y - belt.center.y;
      const radius = ridgeRadius(dx * cos + dy * sin, -dx * sin + dy * cos, belt.length, belt.width);
      if (radius >= 1 || (state.heights.mask(x, y) & 255) !== 1 || !safe({ x, y }) ||
          ![-1, 0].every(dy => [-1, 0].every(dx => footprint.has((x + dx) + "/" + (y + dy))))) continue;
      const blend = smoothstep(1 - radius * radius) * smoothstep(clearance({ x, y }) / (belt.junction ? 2.2 : 1.2));
      const old = state.heights.z(x, y);
      const heightChange = state.heights.setZ(x, y, old + belt.rise * blend) - old;
      state.sync?.delta(x, y, heightChange);
    }
  }
  return belts;
}

export function ruralWoodlandPaint(belts: Belt[], texture: string): TerrainOperation[] {
  return belts.flatMap(belt => {
    const strips: { type: "rectangle"; minX: number; minY: number; maxX: number; maxY: number }[] = [];
    for (const { x, y } of [...belt.cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const previous = strips.at(-1);
      if (previous?.minY === y && previous.maxX === x) previous.maxX++;
      else strips.push({ type: "rectangle", minX: x, minY: y, maxX: x + 1, maxY: y + 1 });
    }
    return strips.map(area => ({ op: "texture.blend", texture, strength: .66, edgeBlend: .54, area }));
  });
}

export function ruralWoodlandUnderstory(belt: Belt, seed: number, palette: WoodlandPalette) {
  return belt.cells.flatMap(({ x, y }) => {
    const grain = valueNoise(x / 2.1, y / 2.1, seed);
    if (grain < -.26) return [];
    return [{ x: x + .52 + .21 * grain, y: y + .44 + .18 * valueNoise(x, y, seed),
      actor: grain > .36 ? palette.shrub : palette.underbrush,
      scale: .72 + .20 * grain, rotation: Math.PI * (1 + grain), role: "woodland-junction-understory" }];
  });
}

export function ruralWoodlandProps(belt: Belt, seed: number, palette: WoodlandPalette) {
  if (belt.junction) {
    // Clipping the ridge against a junction can leave a slim crescent.
    // Place from the surviving footprint so that crescent still gets a canopy.
    const offsets = belt.westShoulder ? [.22, .50, .78] : [.31, .69];
    return belt.cells.flatMap(({ x, y }) => offsets.map((shift, index) => {
      const grain = valueNoise(x / 3.5, y / 3.5, seed);
      const detail = valueNoise(x, y, seed + 6 + index);
      const ox = x + shift + .13 * detail;
      const oy = y + (1 - shift) + .12 * grain;
      return { x: ox, y: oy, actor: palette.tree,
        scale: (belt.westShoulder ? 1.11 : 1.02) + .20 * grain + .13 * detail, rotation: Math.PI * (1 + detail),
        role: "woodland-junction-grove", score: grain + .3 * detail - .05 * distance(belt.center, { x: ox, y: oy }),
      };
    })).sort((a, b) => b.score - a.score);
  }
  const props = [];
  const footprint = new Set(belt.cells.map(cell => cell.x + "/" + cell.y));
  for (let u = -belt.length + 1.25; u < belt.length - 1; u += 1.55) {
    for (let v = -belt.width + .8; v < belt.width - .5; v += 1.48) {
      const grain = valueNoise(u, v, seed);
      if (ridgeRadius(u, v, belt.length, belt.width) > .9 || grain < -.64) continue;
      const point = pointAt(belt, u + .65 * grain, v + .46 * valueNoise(u, v, seed + 1));
      if (!footprint.has(Math.floor(point.x) + "/" + Math.floor(point.y))) continue;
      props.push({ ...point,
        actor: grain < -.27 || Math.abs(v) > belt.width * .72 ? palette.underbrush : palette.tree,
        scale: 1.02 + .27 * grain, rotation: Math.PI * (1 + grain), role: "woodland-center-belt" });
    }
  }
  return props;
}
