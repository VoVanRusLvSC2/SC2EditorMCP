import { areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import { basinWaterHeight, poolDepth, poolWaterAreas } from "./campaignPools.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import { fitSharpLavaBanks, shapeRedstoneShore } from "./redstoneShore.js";
import type { Structures } from "./structures.js";

const tile = 8;
const waterFloor = basinWaterHeight - 1.18;
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const at = (a: Point2, b: Point2, t: number) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
const key = ({ x, y }: Point2) => Math.floor(x / tile) + "/" + Math.floor(y / tile);

type Branch = {
  points: Point2[];
  crossing: { point: Point2; from: string; to: string; deck: Point2[] };
  direction: Point2;
  score: number;
};

export function shapeRedstoneLavaArms(state: TerrainState, spec: WorldSpec, layout: WorldLayout,
  structures: Structures, drySites: readonly {center: Point2}[], dryCrossing: Point2[] = [],
  objective?: { center: Point2; radius: number }, cliffSet = 0,
) {
  const { width, height } = spec;
  const center = { x: width / 2, y: height / 2 };
  const pool = structures.pools.slice().sort((a, b) => distance(a, center) - distance(b, center))[0];
  if (!pool || !layout.defense || Math.max(width, height) <= 96 || distance(pool, center) > Math.min(width, height) * .27)
    return;
  const bounds = spec.playableBounds ?? { left: 5, right: width - 5, bottom: 5, top: height - 5 };
  const bases = layout.defense.bases;
  const gates = bases.flatMap(base => base.gates);
  const sites = [...drySites, ...layout.zones.filter(zone => !zone.terrainOnly)];
  const seed = seedFor(spec.seed, "lava arms");
  const body = new Float32Array((width + 1) * (height + 1));
  const roadMargins = new Float32Array(body.length);
  const deckGrade = new Float32Array(body.length);
  const reserve = (p: Point2) => Math.min(
    p.x - bounds.left - 1, bounds.right - 1 - p.x, p.y - bounds.bottom - 1, bounds.top - 1 - p.y,
    ...bases.map(base => -areaDistance(base.bounds, p) - 1.2),
    ...gates.map(gate => segmentDistance(p, gate.top, gate.landing) - 5.6),
    ...sites.map(site => distance(site.center, p) - 4.8),
    ...dryCrossing.slice(1).map((b, i) => segmentDistance(p, dryCrossing[i], b) - 2.8),
    objective ? distance(objective.center, p) - objective.radius - .8 : Infinity,
  );
  const roadMargin = (p: Point2) => Math.min(...layout.routes.map(road => routeEdgeDistance(p, road)));
  const dryRim = (p: Point2) => Math.min(reserve(p), roadMargin(p) - 1.2);
  const ground = (p: Point2) => state.heights.sample(p);
  const riverFree = (p: Point2) => structures.pools.every(basin => poolDepth(p.x, p.y, basin) < .25);
  const crossingLand = (p: Point2) => {
    const sample = ground(p);
    return (sample.mask & 255) === 1 && riverFree(p) &&
      !((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5);
  };
  const available = (p: Point2) => dryRim(p) > .3 && (ground(p).mask & 255) <= 1;

  const fits: Branch[] = [];
  for (const road of layout.routes) for (let along = 7; along < road.length - 6; along += 2.75) {
    const segment = road.segments.find(s => s.offset + s.length >= along);
    if (!segment) continue;
    const t = (along - segment.offset) / segment.length;
    const point = at(segment.from, { x: segment.from.x + segment.dx, y: segment.from.y + segment.dy }, t);
    const gap = distance(pool, point);
    if (gap < 14 || gap > Math.min(width, height) * .41 || reserve(point) < .25 ||
        distance(point, center) > Math.min(width, height) * .37) continue;
    const direction = { x: (point.x - pool.x) / gap, y: (point.y - pool.y) / gap };
    const tangent = { x: segment.dx / segment.length, y: segment.dy / segment.length };
    const transverse = Math.abs(direction.x * tangent.y - direction.y * tangent.x);
    if (transverse < .65) continue;
    const deck = Array.from({ length: 11 }, (_, i) =>
      ({ x: point.x + (i - 5) * tangent.x, y: point.y + (i - 5) * tangent.y }));
    const sides = [-1.35, 0, 1.35];
    if (deck.some(p => sides.some(side =>
      !crossingLand({ x: p.x - side * tangent.y, y: p.y + side * tangent.x })))) continue;
    const normal = { x: -direction.y, y: direction.x };
    for (const bend of [-5, 5, -2.5, 2.5]) {
      const reach = 13 + 2 * valueNoise(point.x / 7, point.y / 7, seed);
      const tail = { x: point.x + reach * direction.x + .65 * bend * normal.x,
        y: point.y + reach * direction.y + .65 * bend * normal.y };
      const points = Array.from({ length: 13 }, (_, i) => {
        const t = i / 12;
        const p = at(pool, point, t);
        return { x: p.x + bend * Math.sin(Math.PI * t) * normal.x,
          y: p.y + bend * Math.sin(Math.PI * t) * normal.y };
      }).concat([at(point, tail, .42), at(point, tail, .76), tail]);
      const inlet = points.filter((p, i) => i > 3 && i < 12 && available(p)).length;
      const outlet = [at(point, tail, .57), at(point, tail, .82), tail].filter(available).length;
      if (inlet < 2 || outlet < 2) continue;
      const score = 3.1 * inlet + 5.5 * outlet + 5 * transverse - .29 * distance(point, center) -
        .15 * (gap - 22) + valueNoise(point.x, point.y, seed + 3);
      fits.push({ points, crossing: { point, from: road.from, to: road.to, deck }, direction, score });
    }
  }
  const arms: Branch[] = [];
  for (const fit of fits.sort((a, b) => b.score - a.score)) {
    if (arms.length >= 3) break;
    if (arms.some(arm => distance(arm.crossing.point, fit.crossing.point) < 16 ||
      arm.direction.x * fit.direction.x + arm.direction.y * fit.direction.y > .42)) continue;
    arms.push(fit);
  }
  if (!arms.length) return;

  const coverage = new Set<string>();
  const nativePools = poolWaterAreas(structures.pools, width, height);
  const inNativePool = (p: Point2) => nativePools.some(area =>
    p.x >= area.minX && p.x < area.maxX && p.y >= area.minY && p.y < area.maxY);
  for (let y = bounds.bottom; y <= bounds.top; y++) for (let x = bounds.left; x <= bounds.right; x++) {
    const p = { x, y };
    const margin = dryRim(p);
    const i = y * (width + 1) + x;
    roadMargins[i] = margin;
    const distanceFromDeck = Math.min(...arms.map(({ crossing }) =>
      segmentDistance(p, crossing.deck[0], crossing.deck.at(-1)!)));
    deckGrade[i] = 1 - smoothstep((distanceFromDeck - 2.3) / 2.55);
    if (margin <= 0 || (state.heights.mask(x, y) & 255) > 1) continue;
    const noise = valueNoise(x / 4.5, y / 4.5, seed + 1);
    let weight = 0;
    for (const { points, crossing } of arms) {
      const halfWidth = 4.5 + 1.55 * noise + 1.15 * smoothstep(distance(p, crossing.point) / 12);
      const edge = Math.min(...points.slice(1).map((b, i) => segmentDistance(p, points[i], b)));
      const shaped = smoothstep((halfWidth + 2.2 - edge) / 3.8) * smoothstep(margin / 2.3);
      weight = Math.max(weight, shaped);
    }
    body[i] = weight;
    if (weight < .52) continue;
    for (const dx of [-.1, .1]) for (const dy of [-.1, .1]) {
      const q = { x: x + dx, y: y + dy };
      if (!inNativePool(q)) coverage.add(key(q));
    }
  }
  if (!coverage.size) return;

  const covers = (x: number, y: number) => coverage.has(key({ x, y }));
  const operations: TerrainOperation[] = [];
  for (let y = 0; y < height; y += tile) for (let x = 0; x < width; x += tile) {
    if (!covers(x, y)) continue;
    operations.push({ op: "water.create", template: "WorldBasinLiquid", area: {
      type: "rectangle", minX: x, minY: y, maxX: Math.min(width, x + tile), maxY: Math.min(height, y + tile),
    } });
  }
  for (let y = 1; y < height; y++) for (let x = 1; x < width; x++) {
    const i = y * (width + 1) + x;
    const weight = body[i];
    const old = state.heights.z(x, y);
    const inPool = inNativePool({ x, y });
    const hasLiquid = inPool || [-.1, .1].some(dx => [-.1, .1].some(dy => covers(x + dx, y + dy)));
    if (!hasLiquid && !deckGrade[i]) continue;
    const dry = basinWaterHeight + .26;
    const tier = state.heights.mask(x, y) & 255;
    if (tier > 1) continue;
    const floor = waterFloor + .19 * valueNoise(x / 3.1, y / 3.1, seed + 2);
    const target = weight > 0 && roadMargins[i] > 0
      ? Math.min(old, dry + (floor - dry) * weight) : old;
    // A wet tile is an eight-cell rectangle. Hold shallow adjacent ground above the plane
    // while keeping the basin and adjoining native level-zero pockets at their existing depth.
    const keptDry = hasLiquid && !inPool && tier === 1 && weight < .18 && old < dry ? dry : target;
    const deck = tier === 1 && riverFree({ x, y }) ? deckGrade[i] * Math.max(0, 3.86 - keptDry) : 0;
    const shape = keptDry + deck;
    state.sync?.delta(x, y, state.heights.setZ(x, y, shape) - old);
  }

  const liquidTile = (x: number, y: number) => covers(x, y) || inNativePool({ x, y });
  const dryDeck = (p: Point2) => Math.min(dryRim(p),
    ...arms.map(({ crossing }) => segmentDistance(p, crossing.deck[0], crossing.deck.at(-1)!) - 3.2));
  const shoreline = shapeRedstoneShore(state, spec, pool, liquidTile, dryDeck);
  const sharpBanks = cliffSet < 0 ? [] : fitSharpLavaBanks(state, spec, pool, cliffSet, liquidTile,
    p => Math.min(dryDeck(p), ...gates.map(gate => distance(p, gate.center) - 8.75)), shoreline.islands);
  const contains = (x: number, y: number) => {
    const p = { x, y };
    const crossesBasinTile = inNativePool(p) &&
      (body[Math.round(y) * (width + 1) + Math.round(x)] > .28 || shoreline.altered(x, y));
    return (covers(x, y) || crossesBasinTile) && state.heights.sample(p).height < basinWaterHeight;
  };
  let centralCells = 0;
  for (let y = bounds.bottom; y < bounds.top; y++) for (let x = bounds.left; x < bounds.right; x++)
    if (distance({ x, y }, center) < .31 * Math.min(width, height) && riverFree({ x: x + .5, y: y + .5 }) &&
        contains(x + .5, y + .5)) centralCells++;
  const scorch = (x: number, y: number) => {
    const weight = body[y * (width + 1) + x];
    return smoothstep(weight * 2.2) * (1 - .45 * weight);
  };
  return { arms: arms.map(({ points, crossing }) => ({ points, crossing })), shoreline, sharpBanks,
    covers, operations, contains, centralCells, scorch };
}
