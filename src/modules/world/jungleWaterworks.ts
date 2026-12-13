import { areaDistance, segmentDistance } from "../../core/geometry.js";
import { editNativeGeometry } from "../terrain/nativeGeometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { basinWaterHeight, poolDepth, poolOverlaps, type CampaignPool } from "./campaignPools.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";
import { fitTemplePrecinct } from "./jungleTemplePrecinct.js";
import { fitJungleTempleComplex, gradeTempleFoundation } from "./jungleTempleComplex.js";

type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type Rectangle = Extract<TerrainArea, { type: "rectangle" }>;
type Bank = { kind: "promenade" | "court"; pool: Point2; area: Polygon; height: number; gradeTolerance?: number; edgeBlend?: number; tier?: number };
type Landmark = Point2 & { actor: string; scale: number; rotation: number; role: "jungle-waterworks" | "jungle-temple" | "jungle-pool-islet" };
type PoolIslet = { center: Point2; rows: Rectangle[] };

function shapePoolIslets(spec: WorldSpec, state: TerrainState, pool: CampaignPool, clearance: (p: Point2) => number) {
  const cliff = state.descriptor.cliffSets.find(set => set.name === "BelShirCliff0");
  if (!cliff || !pool.outline || pool.radiusX * pool.radiusY < 70) return [];
  const fits: (PoolIslet & { score: number })[] = [];
  const { minX, minY, maxX, maxY } = pool.bounds;
  const seed = seedFor(pool.seed, "stone islets");
  for (let y = Math.ceil((minY + 4) / 2) * 2; y <= maxY - 4; y += 2)
    for (let x = Math.ceil((minX + 4) / 2) * 2; x <= maxX - 4; x += 2) {
      const vertical = (seedFor(seed, x + "/" + y) & 1) === 0;
      const horizontalReach = vertical ? 2 : 4;
      const verticalReach = vertical ? 4 : 2;
      const center = { x, y };
      let supported = true;
      for (let dy = -verticalReach - 2; dy <= verticalReach + 2 && supported; dy++)
        for (let dx = -horizontalReach - 2; dx <= horizontalReach + 2; dx++) {
          const p = { x: x + dx, y: y + dy };
          if (p.x < 2 || p.y < 2 || p.x > spec.width - 2 || p.y > spec.height - 2 ||
              poolDepth(p.x, p.y, pool) < 1.23 || clearance(p) < 2 ||
              ((state.visibility?.raw(p.x, p.y) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) ||
              (state.heights.mask(p.x, p.y) & 255) !== 1 || state.heights.z(p.x, p.y) > basinWaterHeight - .22) {
            supported = false;
            break;
          }
        }
      if (!supported) continue;
      const sign = seedFor(seed, y + "/" + x) & 1 ? 1 : -1;
      const row = (a: number, b: number, c: number, d: number): Rectangle =>
        ({ type: "rectangle", minX: x + a, minY: y + b, maxX: x + c, maxY: y + d });
      const rows = vertical ? [row(-2,-2,2,2), row(sign - 1,2,sign + 1,4)] :
        [row(-2,-2,2,2), row(2,sign - 1,4,sign + 1)];
      const distanceFromMiddle = Math.hypot((x - pool.x) / pool.radiusX, (y - pool.y) / pool.radiusY);
      fits.push({ center, rows, score: distanceFromMiddle + (seedFor(seed, "pick/" + x + "/" + y) >>> 0) / 2 ** 35 });
    }
  const islets: PoolIslet[] = [];
  const limit = pool.radiusX * pool.radiusY >= 131 ? 2 : 1;
  for (const { center, rows } of fits.sort((a, b) => b.score - a.score)) {
    if (islets.length >= limit) break;
    if (islets.some(other => Math.hypot(other.center.x - center.x, other.center.y - center.y) < 14)) continue;
    for (const area of rows) editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: Number(cliff.i) } });
    islets.push({ center, rows });
  }
  return islets;
}

function project(point: Point2, a: Point2, b: Point2) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const fraction = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return { x: a.x + fraction * dx, y: a.y + fraction * dy };
}

function segmentEnd(segment: { from: Point2; dx: number; dy: number }) {
  return { x: segment.from.x + segment.dx, y: segment.from.y + segment.dy };
}

/** Fit dry masonry to the actual polygon banks after native cliffs and sites are in place. */
export function planJungleWaterworks(spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  clearance: (point: Point2) => number,
) {
  const banks: Bank[] = [];
  const props: Landmark[] = [];
  const islets: PoolIslet[] = [];
  const paint: TerrainOperation[] = [];
  const complexes: NonNullable<ReturnType<typeof fitJungleTempleComplex>>[] = [];
  let precinct: ReturnType<typeof fitTemplePrecinct> | undefined;
  const approaches: { from: Point2; to: Point2 }[] = [];
  const roadSegments = layout.routes.filter(route => route.kind === "road").flatMap(route =>
    route.segments.map(segment => ({ ...segment, stone: !!route.stoneRoad })));
  const { left, bottom, right, top } = spec.playableBounds ?? { left: 2, bottom: 2, right: spec.width - 2, top: spec.height - 2 };
  const dry = (p: Point2) => p.x > left + 1 && p.x < right - 1 && p.y > bottom + 1 && p.y < top - 1 &&
    !structures.pools.some(pool => poolOverlaps(pool, p, .42));
  const stable = (p: Point2, height: number) => {
    if (!dry(p) || clearance(p) < 1 ||
        (state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)) return false;
    const sample = state.heights.sample(p);
    return (sample.mask & 255) === 1 && Math.abs(sample.height - height) < .82;
  };
  const stone = (area: TerrainArea, texture: string, strength: number, edgeBlend: number) =>
    paint.push({ op: "texture.blend", area, texture, strength, edgeBlend });

  for (const pool of structures.pools) {
    if (pool.shape === "temple") {
      const courtClearance = (point: Point2) => Math.min(clearance(point),
        ...complexes.map(other => -areaDistance(other.area, point)));
      const complex = fitJungleTempleComplex(spec, layout, state, structures.pools, pool, courtClearance);
      if (!complex) throw Error(`WORLD_TEMPLE_COMPLEX_CLEARANCE: ${pool.x},${pool.y}`);
      gradeTempleFoundation(state, complex, layout, structures.pools, courtClearance);
      complexes.push(complex);
      banks.push({ kind: "court", pool: complex.pool, area: complex.area, height: complex.height, gradeTolerance: 1.45 });
      stone(complex.area, "BelShirBricksLarge", .98, .66);
      for (const [index, court] of complex.courts.entries())
        stone(court, index === 0 ? "BelShirBricksSmall" : "BelShirSmallTiles", .94, .69);
      stone({ type: "corridor", points: complex.waterline, width: 4.4 }, "BelShirBricksLarge", .98, .38);
      stone({ type: "corridor", points: complex.quay, width: 2.2 }, "BelShirSmallTiles", .95, .44);
      stone({ type: "corridor", points: complex.walk, width: 4.5 }, "BelShirSmallTiles", .95, .65);
      props.push(...complex.props.map(prop => ({ ...prop, role: "jungle-temple" as const })));
      const fittedIslets = shapePoolIslets(spec, state, pool, p => Math.min(clearance(p),
        ...layout.routes.map(road => routeEdgeDistance(p, road))));
      islets.push(...fittedIslets);
      for (const [i, { center }] of fittedIslets.entries())
        props.push({ ...center, actor: i ? "TempleDebris" : "TempleColumn", scale: i ? .72 : .85,
          rotation: Math.PI / (i + 2), role: "jungle-pool-islet" });
      if (spec.templeAssault?.precinct) {
        precinct = fitTemplePrecinct(spec, layout, state, structures.pools, complex, clearance);
        complex.walls.push(...precinct.walls);
        for (const road of precinct.roads) {
          // Paint segment by segment, including road shoulders through a bend.
          const fromFort = spec.templeAssault.targets.includes(road.from) || spec.templeAssault.reserve === road.from;
          const length = road.points.slice(1).reduce((sum, point, i) =>
            sum + Math.hypot(point.x - road.points[i].x, point.y - road.points[i].y), 0);
          let progress = 0;
          for (let i = 1; i < road.points.length; i++) {
            const start = road.points[i - 1], end = road.points[i];
            const span = Math.hypot(end.x - start.x, end.y - start.y);
            const count = road.role === "frontier" ? Math.ceil(span / 5) : 1;
            const pointAt = (fraction: number) => ({
              x: start.x + fraction * (end.x - start.x), y: start.y + fraction * (end.y - start.y),
            });
            for (let j = 0; j < count; j++) {
              const t = (progress + (j + .5) * span / count) / length;
              const stoneWeight = road.role === "frontier" ? smoothstep(((fromFort ? 1 - t : t) - .25) / .56) : 1;
              const strip = { type: "corridor" as const, points: [pointAt(j / count), pointAt((j + 1) / count)], width: road.width };
              if (road.role !== "masonry")
                stone(strip, "BelShirDirtLight", .68, 1.18);
              if (road.role !== "expedition" && stoneWeight > .05)
                stone(strip, "BelShirBricksSmall", .70 * stoneWeight, .75);
            }
            progress += span;
          }
        }
        for (const plaza of precinct.plazas) {
          banks.push({ kind: "court", pool: complex.pool, area: plaza.area, height: plaza.height, gradeTolerance: 2.35, edgeBlend: .72, tier: plaza.tier });
          stone(plaza.area, "BelShirBricksLarge", .98, .82);
          stone({ type: "corridor", points: plaza.access, width: 4.4 }, "BelShirSmallTiles", .94, .62);
          approaches.push({ from: plaza.access[0], to: plaza.access[1] });
        }
      }
      approaches.push({ from: complex.entrance.from, to: complex.entrance.to });
      continue;
    }
    if (pool.shape !== "terraced" || !pool.outline) continue;
    const points = pool.outline.points;
    const edges = points.map((a, i) => {
      const b = points[(i + 1) % points.length];
      return { a, b, length: Math.hypot(b.x - a.x, b.y - a.y) };
    });
    const winding = Math.sign(edges.reduce((area, { a, b }) => area + a.x * b.y - a.y * b.x, 0));
    if (!winding) continue;
    let courtBuilt = false, approachBuilt = false;
    const ranked = edges.map(edge => {
      const nearest = Math.min(...layout.routes.flatMap(route => route.segments.map(segment =>
        segmentDistance({ x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 }, segment.from, segmentEnd(segment)))));
      return { ...edge, priority: edge.length - .6 * nearest };
    }).sort((a, b) => b.priority - a.priority);
    for (const { a, b, length } of ranked) {
      if (length < 6) continue;
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      const at = (along: number, out: number) => ({ x: a.x + u.x * along + winding * u.y * out,
        y: a.y + u.y * along - winding * u.x * out });
      const heading = Math.atan2(u.y, u.x);
      const center = at(length * .5, 3.2);
      const height = state.heights.sample(center).height;
      const corner = Math.min(2.1, length * .2);
      const room = (x: number, y: number) => layout.routes.every(road => routeEdgeDistance({ x, y }, road) >= .75);
      for (const depth of (courtBuilt || length < 11.5 ? [4.4, 3.1] : [7.2, 4.4, 3.1])) {
        const area: Polygon = { type: "polygon", points: [at(corner, .85), at(length - corner, .85),
          at(length - .7, depth - 1.4), at(length - corner, depth), at(corner, depth), at(.7, depth - 1.4)] };
        const probes = [center, ...area.points, at(length * .5, depth), at(length * .5, .85),
          at(length * .28, depth - .7), at(length * .72, depth - .7)];
        if (probes.some(p => !stable(p, height) || !room(p.x, p.y))) continue;
        const large = depth > 6;
        banks.push({ kind: large ? "court" : "promenade", pool: { x: pool.x, y: pool.y }, area, height });
        stone(area, "BelShirBricksLarge", .93, 1.06);
        stone({ type: "corridor", points: [at(corner, 1.25), at(length - corner, 1.25)], width: 1.3 },
          "BelShirBricksSmall", .83, .51);
        if (large) stone({ type: "corridor", points: [at(length * .28, 4.9), at(length * .72, 4.9)], width: 2.5 },
          "BelShirSmallTiles", .83, .72);
        const landmark = (actor: string, along: number, out: number, scale: number, facing: number) => {
          const p = at(along * length, out);
          if (stable(p, height) && room(p.x, p.y))
            props.push({ ...p, actor, scale, rotation: heading + facing, role: "jungle-waterworks" });
        };
        if (large) {
          landmark("TempleSpout", .48, 3.2, 1.05, -winding * Math.PI / 2);
          landmark("TempleStatue", .25, 4.1, 1.0, -winding * Math.PI / 2);
          landmark("TempleStatue", .76, 4.1, .92, -winding * Math.PI / 2);
          landmark("TempleColumn", .13, 5.8, .96, 0);
          landmark("TempleColumn", .86, 5.8, .91, .2);
          courtBuilt = true;
        } else {
          landmark("TempleWall90", .37, Math.max(2.9, depth - .6), .75, 0);
          landmark(length >= 10 ? "TempleColumn" : "TempleBricks", .72, Math.max(2.9, depth - .6), .82, .2);
        }
        if (!approachBuilt) {
          const from = at(length * .54, depth - .35);
          const endpoints = roadSegments.map(segment => {
            const to = project(from, segment.from, segmentEnd(segment));
            const distance = Math.hypot(to.x - from.x, to.y - from.y);
            return { to, distance, cost: distance + (segment.stone ? 0 : 2) };
          }).filter(({ distance }) => distance > 1 && distance <= 13).sort((a, b) => a.cost - b.cost);
          for (const { to, distance } of endpoints) {
            const intervals = Math.ceil(distance);
            const probes = Array.from({ length: intervals + 1 }, (_, i) => {
              const t = i / intervals;
              return { x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y) };
            });
            if (!probes.every(p => stable(p, height) && !structures.pools.some(pool => poolOverlaps(pool, p, 1.7)))) continue;
            stone({ type: "corridor", points: [from, to], width: 3.3 }, "BelShirSmallTiles", .80, .75);
            approaches.push({ from, to });
            approachBuilt = true;
            break;
          }
        }
        break;
      }
    }
  }
  return { banks, approaches, paint, props, complexes, precinct, islets };
}

export function waterworksClearance(waterworks: ReturnType<typeof planJungleWaterworks> | undefined, point: Point2) {
  return Math.min(Infinity, ...(waterworks?.banks.map(bank => -areaDistance(bank.area, point)) ?? []),
    ...(waterworks?.complexes.map(({ entrance, waterline }) => Math.min(
      segmentDistance(point, entrance.from, entrance.to) - 2.25,
      segmentDistance(point, waterline[0], waterline[1]) - 2.2,
    )) ?? []));
}

export function gradeJungleWaterworks(state: TerrainState, waterworks: ReturnType<typeof planJungleWaterworks>) {
  for (const { area, height, gradeTolerance = .82, edgeBlend = 1.55, tier = 1 } of waterworks.banks) {
    const { points } = area;
    const minX = Math.floor(Math.min(...points.map(p => p.x)));
    const minY = Math.floor(Math.min(...points.map(p => p.y)));
    const maxX = Math.ceil(Math.max(...points.map(p => p.x)));
    const maxY = Math.ceil(Math.max(...points.map(p => p.y)));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const weight = smoothstep(areaDistance(area, { x, y }) / edgeBlend);
      if (!weight || (state.heights.mask(x, y) & 255) !== tier ||
          ((state.visibility?.raw(x, y) ?? 0) & (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT))) continue;
      const old = state.heights.z(x, y);
      if (Math.abs(height - old) <= gradeTolerance)
        state.sync!.delta(x, y, state.heights.setZ(x, y, old + weight * (height - old)) - old);
    }
  }
}
