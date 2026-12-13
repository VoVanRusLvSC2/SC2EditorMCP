import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { poolWaterAreas } from "./campaignPools.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";
import type { regionalObjectivePad } from "./regionalObjective.js";

interface LowlandPassage {
  from: string;
  to: string;
  passage: Point2;
  bank: Point2;
  crest: Point2;
}

/** A dry level-one height field. Native terraces, their cliff feet and liquid tiles stay fixed. */
export function sculptVolcanicLowlands(
  state: TerrainState, spec: WorldSpec, layout: WorldLayout, structures: Structures,
  valley: LowlandPassage | undefined,
  objectivePad?: ReturnType<typeof regionalObjectivePad>,
) {
  const { heights, sync, visibility } = state;
  const { width, height } = heights;
  const { bases } = layout.defense!;
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 2, right: width - 3, bottom: 2, top: height - 3 };
  const seed = seedFor(spec.seed, "volcanic lowlands");
  const liquid = poolWaterAreas(structures.pools, width - 1, height - 1);
  const sites = layout.zones.filter(zone => !zone.terrainOnly && !bases.some(base => base.id === zone.id));
  const gates = bases.flatMap(base => base.gates);
  const passageRoad = valley && layout.routes.find(road => road.from === valley.from && road.to === valley.to);
  const markers = valley ? [valley.passage, valley.bank, valley.crest] : [];
  const wetOrHidden = TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT;
  const distance = new Float32Array(width * height).fill(Infinity);
  const ground = new Float32Array(width * height);
  const prior = new Float32Array(width * height);
  const proposed = new Float32Array(width * height);
  const containsReservedGround = (p: Point2) =>
    bases.some(base => areaDistance(base.bounds, p) >= -1.25) ||
    gates.some(gate => segmentDistance(p, gate.top, gate.landing) <= 4) ||
    sites.some(site => Math.hypot(p.x - site.center.x, p.y - site.center.y) <= 7) ||
    !!(objectivePad && Math.hypot(p.x - objectivePad.center.x, p.y - objectivePad.center.y) <= objectivePad.radius) ||
    liquid.some(area => areaDistance(area, p) >= -1.5) ||
    markers.some(point => Math.hypot(p.x - point.x, p.y - point.y) <= 5) ||
    !!(passageRoad && valley && Math.hypot(p.x - valley.passage.x, p.y - valley.passage.y) <= 18 &&
      routeEdgeDistance(p, passageRoad) <= 2.5);

  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    prior[i] = proposed[i] = heights.z(x, y);
    if ((heights.mask(x, y) & 255) !== 1 || x < 2 || y < 2 || x >= width - 2 || y >= height - 2 ||
        visibility && [-1, 0].some(dx => [-1, 0].some(dy => visibility.raw(x + dx, y + dy) & wetOrHidden)) ||
        containsReservedGround({ x, y })) distance[i] = 0;
  }

  // Approximate Euclidean distance to the fixed terrain on the vertex grid.
  const diagonal = Math.SQRT2;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    distance[i] = Math.min(distance[i], distance[i - 1] + 1, distance[i - width] + 1,
      distance[i - width - 1] + diagonal, distance[i - width + 1] + diagonal);
  }
  for (let y = height - 2; y > 0; y--) for (let x = width - 2; x > 0; x--) {
    const i = y * width + x;
    distance[i] = Math.min(distance[i], distance[i + 1] + 1, distance[i + width] + 1,
      distance[i + width - 1] + diagonal, distance[i + width + 1] + diagonal);
  }

  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    if (!distance[i]) continue;
    // Broad catchments have a varied floor. Keep shoulders where the
    // terrain trends high, and let trails descend along with the land.
    const basin = valueNoise(x / 39, y / 39, seed);
    const folds = valueNoise(x / 16, y / 16, seed + 1);
    const exposure = smoothstep((basin + .20 * folds + 1.20) / .60);
    const weight = exposure * smoothstep(distance[i] / 4.6);
    const bed = .19 + .20 * basin + .22 * folds + .11 * valueNoise(x / 6, y / 6, seed + 2) +
      .16 * Math.max(0, prior[i] - 4);
    proposed[i] = prior[i] - weight * Math.max(0, prior[i] - Math.max(.12, bed));
    ground[i] = weight;
  }

  // Limit the extra grade introduced between native level-one neighbours.
  // Existing steep faces are retained and the lower side blends into them.
  const approach = (i: number, j: number) =>
    proposed[j] - Math.max(.49, Math.abs(prior[i] - prior[j]));
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      if (ground[i]) proposed[i] = Math.max(proposed[i], approach(i, i - 1), approach(i, i - width));
    }
    for (let y = height - 3; y >= 2; y--) for (let x = width - 3; x >= 2; x--) {
      const i = y * width + x;
      if (ground[i]) proposed[i] = Math.max(proposed[i], approach(i, i + 1), approach(i, i + width));
    }
  }

  let gradedVertices = 0, maximumDrop = 0;
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    const drop = prior[i] - proposed[i];
    if (!ground[i] || drop <= 0) {
      ground[i] = 0;
      continue;
    }
    const old = heights.z(x, y);
    const next = heights.setZ(x, y, proposed[i]);
    if (old === next) {
      ground[i] = 0;
      continue;
    }
    sync?.delta(x, y, next - old);
    // Fade the bright fractures into the background at the playable rim.
    const rim = Math.min(x - left, right - x, y - bottom, top - y);
    const fadeWidth = 10 + 3 * valueNoise(x / 10, y / 10, seed + 3);
    ground[i] *= smoothstep((old - next) / 1.4) * smoothstep(rim / fadeWidth);
    gradedVertices++;
    maximumDrop = Math.max(maximumDrop, old - next);
  }
  return { ground, report: { gradedVertices, maximumDrop } };
}
