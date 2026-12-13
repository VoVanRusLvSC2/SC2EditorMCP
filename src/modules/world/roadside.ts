import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { farmClearance } from "./agriaPlanting.js";
import type { MarsaraProp } from "./marsaraArt.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import { riverDepth, type Structures } from "./structures.js";

type RoadsideProp = Omit<MarsaraProp, "role"> & { role: "agria-homestead" | "redstone-drainage" };
type Objective = { center: Point2; radius: number };
type Yard = { center: Point2; join: Point2; direction: Point2; scale: number };
type Drainage = { points: Point2[]; floors: Point2[]; depth: number; maxGrade: number; loweredVertices: number };
type Reserved = { center: Point2; join: Point2 };
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const between = (a: Point2, b: Point2, t: number) =>
  ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const sidePoint = (p: Point2, direction: Point2, forward: number, lateral: number) =>
  ({ x: p.x + direction.x * forward - direction.y * lateral,
    y: p.y + direction.y * forward + direction.x * lateral });

function sitesGround(state: TerrainState, spec: WorldSpec, layout: WorldLayout, structures: Structures,
  objective?: Objective, reserved: Reserved[] = []) {
  const bounds = spec.playableBounds ?? { left: 2, right: spec.width - 2, bottom: 2, top: spec.height - 2 };
  const bases = layout.defense?.bases ?? [];
  return (p: Point2, tier: number, maxSlope: number) => {
    if (p.x < bounds.left + 1 || p.x > bounds.right - 1 || p.y < bounds.bottom + 1 || p.y > bounds.top - 1 ||
        ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) &
          (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) ||
        riverDepth(p.x, p.y, structures) > .06 ||
        structures.pools.some(pool => areaDistance(pool.outline ?? pool.bounds, p) > -1.4) ||
        bases.some(base => areaDistance(base.bounds, p) > -.9 ||
          base.gates.some(gate => segmentDistance(p, gate.top, gate.landing) < 3.7)) ||
        (layout.farmPlots ?? []).some(plot => farmClearance(plot, p) < .95) ||
        (objective && distance(objective.center, p) < objective.radius + 1.4) ||
        reserved.some(site => distance(site.center, p) < 4.5 || segmentDistance(p, site.join, site.center) < 2.2)) return false;
    const sample = state.heights.sample(p);
    return (sample.mask & 255) === tier && sample.slope < maxSlope;
  };
}

function samplePath(points: Point2[], check: (p: Point2, tangent: Point2) => boolean) {
  return points.slice(1).every((b, i) => {
    const a = points[i], length = distance(a, b);
    if (length < .01) return true;
    const tangent = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const steps = Math.ceil(length * 2);
    for (let step = 0; step <= steps; step++) {
      if (!check(between(a, b, step / steps), tangent)) return false;
    }
    return true;
  });
}

export function planAgriaRoadside(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  structures: Structures, objective?: Objective) {
  const ground = sitesGround(state, spec, layout, structures, objective);
  const roadEdge = (p: Point2) => Math.min(...layout.routes.map(route => routeEdgeDistance(p, route)));
  const forks = layout.zones.filter(z => layout.routes.filter(r => r.from === z.id || r.to === z.id).length >= 3);
  const candidates: { yard: Yard; score: number }[] = [];
  for (const route of layout.routes) for (const segment of route.segments) {
    if (segment.length < 7) continue;
    for (let along = 3; along < segment.length - 2; along += 2.7) {
      const join = { x: segment.from.x + segment.dx * along / segment.length,
        y: segment.from.y + segment.dy * along / segment.length };
      for (const side of [-1, 1]) for (const slant of [-.55, -.25, 0, .25, .55])
          for (const offset of [6.3, 8.2, 10.3, 12.5, 15.3]) {
        const heading = Math.atan2(side * segment.dx, -side * segment.dy) + slant;
        const direction = { x: Math.cos(heading), y: Math.sin(heading) };
        const center = sidePoint(join, direction, offset, 0);
        if (center.x < 1 || center.x > spec.width - 1 || center.y < 1 || center.y > spec.height - 1 ||
            layout.zones.some(z => distance(z.center, center) < 6.8)) continue;
        const tier = state.heights.sample(center).mask & 255;
        if (!tier) continue;
        const scale = [1, .84, .71].find(size =>
          [-3.9, -1.8, 0, 1.8, 3.9].every(a => [-4.5, -2.3, 0, 2.3, 4.5].every(b => {
            const p = sidePoint(center, direction, a * size, b * size);
            return roadEdge(p) > .85 && ground(p, tier, .46);
          })));
        if (scale === undefined) continue;
        if (!samplePath([join, center], (p, tangent) =>
          [-1, 0, 1].every(b => ground(sidePoint(p, tangent, 0, b), tier, .6)))) continue;
        const fork = Math.min(70, ...forks.map(z => distance(z.center, join)));
        const score = .7 * scale - .12 * fork + valueNoise(center.x / 6, center.y / 6, spec.seed) * .56;
        candidates.push({ yard: { center, join, direction, scale }, score });
      }
    }
  }
  const yards: Yard[] = [];
  for (const { yard } of candidates.sort((a, b) => b.score - a.score)) {
    if (yards.length >= 3) break;
    if (yards.every(other => distance(other.center, yard.center) > 16 && distance(other.join, yard.join) > 12))
      yards.push(yard);
  }
  return yards;
}

export function shapeRedstoneDrainage(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  structures: Structures, objective?: Objective, reserved: Reserved[] = []): Drainage | undefined {
  const ground = sitesGround(state, spec, layout, structures, objective, reserved);
  const roadEdge = (p: Point2) => Math.min(...layout.routes.map(route => routeEdgeDistance(p, route)));
  const seed = seedFor(spec.seed, "connected volcanic drainage");
  const candidates: { points: Point2[]; floors: Point2[]; score: number }[] = [];
  for (const road of layout.routes) for (const segment of road.segments) {
    if (segment.length < 12) continue;
    const axis = { x: segment.dx / segment.length, y: segment.dy / segment.length };
    for (const length of [30, 24, 19, 15, 12, 10, 8]) for (let start = 2; start + length <= segment.length - 2; start += 2.5) {
      const entry = sidePoint(segment.from, axis, start, 0);
      const exit = sidePoint(entry, axis, length, 0);
      for (const side of [-1, 1]) for (const setback of [4.7, 5.7, 6.5, 8.4, 10.5, 13.3])
        for (const sway of [-2, 0, 2]) {
        const pocket = (t: number, bias: number) => sidePoint(entry, axis, length * t,
          side * (setback + bias + sway * (t - .5) * 2));
        const floors = [pocket(.22, 1.1), pocket(.78, .85)];
        const points = [entry, pocket(.10, -3.5), floors[0], pocket(.5, -1.1), floors[1], pocket(.9, -3.5), exit];
        if (!floors.every(floor => roadEdge(floor) > 1.9 && ground(floor, 1, .56) &&
            [0, 1, 2, 3, 4, 5, 6, 7].filter(i => {
              const direction = { x: Math.cos(i * Math.PI / 4), y: Math.sin(i * Math.PI / 4) };
              const p = sidePoint(floor, direction, 1.8, 0);
              return ground(p, 1, .56) && roadEdge(p) > .4;
          }).length >= 3)) continue;
        if (!samplePath(points, (p, tangent) =>
          [-.85, 0, .85].every(b => ground(sidePoint(p, tangent, 0, b), 1, .7)))) continue;
        const variation = valueNoise(entry.x / 5, entry.y / 5, seed);
        candidates.push({ points, floors, score: length + setback * .21 + variation });
      }
    }
  }
  for (const { points, floors } of candidates.sort((a, b) => b.score - a.score)) {
    const bounds = { left: Math.max(1, Math.floor(Math.min(...points.map(p => p.x)) - 6)),
      right: Math.min(spec.width - 1, Math.ceil(Math.max(...points.map(p => p.x)) + 6)),
      bottom: Math.max(1, Math.floor(Math.min(...points.map(p => p.y)) - 6)),
      top: Math.min(spec.height - 1, Math.ceil(Math.max(...points.map(p => p.y)) + 6)) };
    const taper = (p: Point2) => smoothstep((roadEdge(p) - .15) / 3.65);
    const bedDistance = (p: Point2) => Math.min(...points.slice(1).map((b, i) => segmentDistance(p, points[i], b)));
    const edits: (Point2 & { original: number; change: number })[] = [];
    for (let y = bounds.bottom; y <= bounds.top; y++) for (let x = bounds.left; x <= bounds.right; x++) {
      const p = { x, y };
      if (!ground(p, 1, 1.2) || state.heights.protected(x, y)) continue;
      const bed = .78 * (1 - smoothstep(bedDistance(p) / 4.3));
      const bowl = 1.34 * (1 - smoothstep(Math.min(...floors.map(floor => distance(p, floor))) / 5.2));
      const change = -.71 * Math.max(bed, bowl) * taper(p);
      if (change < -.018) edits.push({ ...p, original: state.heights.z(x, y), change });
    }
    for (const e of edits) state.heights.setZ(e.x, e.y, e.original + e.change);
    let maxGrade = 0;
    const open = edits.length >= 27 && samplePath(points, (p, tangent) =>
      [-.82, 0, .82].every(b => {
        const sample = state.heights.sample(sidePoint(p, tangent, 0, b));
        maxGrade = Math.max(maxGrade, sample.slope);
        return (sample.mask & 255) === 1 && sample.slope <= .85;
      }));
    const lowestExit = Math.min(state.heights.sample(points[0]).height,
      state.heights.sample(points.at(-1)!).height);
    const highestFloor = Math.max(...floors.map(floor => state.heights.sample(floor).height));
    if (!open || lowestExit - highestFloor < .22) {
      for (const e of edits) state.heights.setZ(e.x, e.y, e.original);
      continue;
    }
    for (const e of edits) state.sync?.delta(e.x, e.y, state.heights.z(e.x, e.y) - e.original);
    return { points, floors, depth: Math.max(...edits.map(e => e.original - state.heights.z(e.x, e.y))),
      maxGrade, loweredVertices: edits.length };
  }
}

export function roadsidePaint(yards: Yard[], drainage?: Drainage): TerrainOperation[] {
  const operations: TerrainOperation[] = [];
  for (const { center, join, scale } of yards) {
    operations.push(
      { op: "texture.blend", texture: "AgriaDirt", strength: .89, edgeBlend: 1.08,
        area: { type: "corridor", width: 3.25, points: [join, center] } },
      { op: "texture.blend", texture: "AgriaDirtRough", strength: .82, edgeBlend: 1.35,
        area: { type: "circle", center, radius: 4.6 * scale } },
    );
  }
  if (drainage) {
    operations.push({ op: "texture.blend", texture: "RedstoneRough", strength: .68, edgeBlend: 1.4,
      area: { type: "corridor", width: 4.4, points: drainage.points } });
    for (const center of drainage.floors)
      operations.push({ op: "texture.blend", texture: "RedstoneRock", strength: .32, edgeBlend: 1.75,
        area: { type: "circle", center, radius: 3.75 } });
    for (const points of drainageApproaches(drainage))
      operations.push({ op: "texture.blend", texture: "RedstoneRockyDirt", strength: .83, edgeBlend: .9,
        area: { type: "corridor", width: 2.8, points } });
  }
  return operations;
}

export function roadsideAisles(yards: Yard[], drainage?: Drainage) {
  const paths = yards.map(yard => [yard.join, sidePoint(yard.center, yard.direction, -1, 0)]);
  if (drainage) paths.push(drainage.points);
  const points: (Point2 & { radius: number })[] = [];
  for (const path of paths) samplePath(path, p => {
    points.push({ ...p, radius: 1.13 });
    return true;
  });
  return points;
}

export function roadsideProps(yards: Yard[]): RoadsideProp[][] {
  return yards.map(({ center, direction, scale: fit }, i): RoadsideProp[] => {
    const facing = Math.atan2(direction.y, direction.x);
    const cottage = i === 2 ? "Garage" : "ColonistHutDoodad";
    const entries: [string, number, number, number, number?][] = [
      [cottage, 1.65, -1.8, .93], ["ColonistHutDoodad", 1.6, 2.22, .76, .26],
      ["ChainLinkFenceStraight", -2.75, -3.18, .87, Math.PI / 2],
      ["ChainLinkFenceStraight", -2.75, 3.18, .87, Math.PI / 2],
      ["ChainLinkFenceStraight", .34, -4.25, .74],
      ["ChainLinkFenceStraight", .34, 4.25, .74],
      ["ChainLinkFencePost", -2.75, -1.64, .9], ["ChainLinkFencePost", -2.75, 1.64, .9],
      ["WaterTankTall", 3.75, -.16, .83], ["ColonistSupplies", -.68, -1.9, .72],
      ["Crate", -.75, 2.37, .73], ["AgriaUnderbrush", 3.3, -3.9, .76],
    ];
    return entries.map(([actor, forward, lateral, scale, angle = 0]) =>
      ({ ...sidePoint(center, direction, forward * fit, lateral * fit), actor, scale: scale * fit, rotation: facing + angle,
        role: "agria-homestead" }));
  });
}

function drainageApproaches({ points }: Drainage) {
  return [points.slice(0, 3), points.slice(-3).reverse()];
}

export function drainageMarkerOptions(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  structures: Structures, drainage: Drainage, reserved: Reserved[]) {
  const ground = sitesGround(state, spec, layout, structures, undefined, reserved);
  return drainageApproaches(drainage).map(([join, bend, floor]) => {
    const length = distance(floor, join);
    const heading = { x: (floor.x - join.x) / length, y: (floor.y - join.y) / length };
    const angle = Math.atan2(heading.y, heading.x);
    const positions: (Point2 & { side: number; score: number })[] = [];
    for (let y = Math.floor(join.y) - 8; y <= join.y + 8; y += .5) {
      for (let x = Math.floor(join.x) - 8; x <= join.x + 8; x += .5) {
        const p = { x, y };
        const reach = distance(join, p);
        if (reach > 8 || !ground(p, 1, .33)) continue;
        const roadEdge = Math.min(...layout.routes.map(route => routeEdgeDistance(p, route)));
        if (roadEdge < 1.07) continue;
        const distanceToApproach = Math.min(segmentDistance(p, join, bend), segmentDistance(p, bend, floor));
        if (distanceToApproach < 1.95 || distanceToApproach > 5.6) continue;
        const side = Math.sign(heading.x * (y - join.y) - heading.y * (x - join.x));
        positions.push({ ...p, side, score: reach * .38 + distanceToApproach });
      }
    }
    return [-1, 1].map(side => {
      const slots = positions.filter(p => p.side === side).sort((a, b) => a.score - b.score).slice(0, 36);
      const actors: [string, number][] = [
        ["SpacePlatformCautionLights", .72], ["LandingLights", .78],
        ["BraxisAlphaBarrels", .75], ["Crate", .67],
      ];
      return actors.flatMap(([actor, scale]): RoadsideProp[] => slots.map(({ x, y }) =>
        ({ x, y, actor, scale, rotation: angle, role: "redstone-drainage" })));
    });
  });
}

export function homesteadFenceOptions(yard: Yard): RoadsideProp[] {
  const facing = Math.atan2(yard.direction.y, yard.direction.x);
  return [-1, 1].flatMap(side => [4.35, 3.8, 4.85].flatMap(lateral => [-1.35, -.4, 1.3, 2.3]
    .map(forward => ({
      ...sidePoint(yard.center, yard.direction, forward * yard.scale, side * lateral * yard.scale),
      actor: "ChainLinkFenceStraight", role: "agria-homestead" as const,
      scale: .66 * yard.scale, rotation: facing,
    }))));
}
