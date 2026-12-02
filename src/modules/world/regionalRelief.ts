import { areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";
import type { TerrainState } from "../terrain/operations.js";
import { routeEdgeDistance, seedFor, smoothstep, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";
import { marsaraCliffRows } from "./marsaraArt.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { farmClearance } from "./agriaPlanting.js";
import type { regionalObjectivePad } from "./regionalObjective.js";

type ReliefFeature = {
  center: Point2;
  amplitude: number;
  angle: number;
  cos: number;
  sin: number;
  rx: number;
  ry: number;
  score: number;
};

export function regionalRelief(spec: WorldSpec, layout: WorldLayout, structures: Structures,
  objectivePad?: ReturnType<typeof regionalObjectivePad>,
  siteClearance?: (point: Point2) => number,
) {
  const terrain = layout.zones[0].tileSet;
  const volcanic = terrain === "Redstone";
  const fortifiedTerrain = layout.defense && (volcanic || terrain === "Agria");
  if ((!fortifiedTerrain && !ruralWoodlandPalette(spec)) ||
      layout.zones.some(zone => zone.tileSet !== terrain || zone.biome !== "natural" || zone.composition) ||
      structures.crossings.length || structures.edges.length || structures.chambers.length ||
      structures.facility.grounds.length || spec.fortifiedAccess) return;

  const initialSeed = seedFor(spec.seed, terrain + "/rolling terrain");
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 2, right: spec.width - 2, bottom: 2, top: spec.height - 2 };
  const bases = layout.defense?.bases ?? [];
  const sites = layout.zones.filter(zone => !zone.terrainOnly && !bases.some(base => base.id === zone.id));
  const distance = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.y - q.y);
  const poolClearance = (p: Point2) => Math.min(Infinity, ...structures.pools.map(pool => (
    pool.outline ? -areaDistance(pool.outline, p) :
      (Math.hypot((p.x - pool.x) / pool.radiusX, (p.y - pool.y) / pool.radiusY) - 1) *
        Math.min(pool.radiusX, pool.radiusY)
  ) - 3));
  const clearance = (p: Point2) => Math.min(
    p.x - left, right - p.x, p.y - bottom, top - p.y,
    ...bases.map(base => -areaDistance(base.bounds, p) - 2),
    ...sites.map(site => distance(site.center, p) - 6.5),
    objectivePad ? distance(objectivePad.center, p) - objectivePad.radius - 1.2 : Infinity,
    ...(layout.farmPlots ?? []).map(plot => farmClearance(plot, p) - 1.7),
    siteClearance?.(p) ?? Infinity,
    poolClearance(p),
  );
  const budget = Math.max(5, Math.round(((right - left) * (top - bottom)) / (volcanic ? 1060 : 890)));
  function propose(seed: number) {
    const candidates: ReliefFeature[] = [];
    for (let y = bottom + 7; y < top - 7; y += 7)
      for (let x = left + 7; x < right - 7; x += 7) {
        const p = { x: x + 3 * valueNoise(x, y, seed), y: y + 3 * valueNoise(x, y, seed + 1) };
        const edge = Math.min(clearance(p), ...layout.routes.map(route => routeEdgeDistance(p, route) - 1));
        if (edge < 4.5) continue;
        const scale = (1 + valueNoise(x, y, seed + 2)) / 2;
        const long = (1 + valueNoise(x, y, seed + 3)) / 2;
        const hollow = valueNoise(x, y, seed + 4) < -.43;
        const amplitude = hollow ? -(1.02 + .65 * scale) : .92 + 2.18 * scale;
        let angle = Math.PI * (1 + valueNoise(x / 8, y / 8, seed + 5));
        if (terrain === "BelShir") {
          // The low routes form valleys: the adjacent slopes follow the travel axis.
          let nearest = 12;
          for (const route of layout.routes) for (let i = 1; i < route.points.length; i++) {
            const a = route.points[i - 1], b = route.points[i];
            const d = segmentDistance(p, a, b);
            if (d >= nearest || (a.x === b.x && a.y === b.y)) continue;
            nearest = d;
            angle = Math.atan2(b.y - a.y, b.x - a.x) + .22 * valueNoise(x / 8, y / 8, seed + 5);
          }
        }
        candidates.push({
          center: p, amplitude, angle, cos: Math.cos(angle), sin: Math.sin(angle),
          rx: Math.min(6 + 13 * scale, 2 * edge), ry: Math.min(4.1 + 7.8 * long, 1.2 * edge),
          score: valueNoise(x, y, seed + 6) + .017 * Math.min(edge, 28),
        });
      }
    const features: ReliefFeature[] = [];
    for (const feature of candidates.sort((a, b) => b.score - a.score)) {
      if (features.some(other => distance(other.center, feature.center) <
        4 + .45 * (other.ry + feature.ry))) continue;
      features.push(feature);
      if (features.length >= budget) break;
    }
    const largest = Math.max(0, ...features.filter(f => f.amplitude > 0).map(f => f.rx * f.ry));
    const occupied = new Set(features.map(f =>
      (f.center.x > (left + right) / 2 ? 1 : 0) + (f.center.y > (bottom + top) / 2 ? 2 : 0)));
    const hollows = features.filter(f => f.amplitude < 0).length;
    const score = 5 * features.length + 6 * occupied.size + Math.min(largest, 165) / 12 +
      (hollows > 0 && hollows < features.length / 2 ? 5 : 0);
    return { seed, candidates, features, score };
  }
  const variants = [initialSeed, seedFor(initialSeed, "relief alternate 1"),
    seedFor(initialSeed, "relief alternate 2")].map(propose);
  const selected = variants.reduce((best, option) => option.score > best.score ? option : best);
  const { seed, candidates, features } = selected;
  const summary = features.map(({ center, amplitude, angle, rx, ry }) => ({ center, amplitude, angle, rx, ry }));
  const gates = bases.flatMap(base => base.gates);
  return {
    features: summary,
    selection: { selected: variants.indexOf(selected), scores: variants.map(option => option.score) },
    rangeClearance(p: Point2) {
      return Math.min(clearance(p), p.x - 2, p.y - 2, spec.width - p.x - 2, spec.height - p.y - 2,
        ...layout.routes.map(route => routeEdgeDistance(p, route)),
        ...gates.map(gate => segmentDistance(p, gate.top, gate.landing) - 2.25));
    },
    terraces(levelAt: (x: number, y: number) => number) {
      const terraces: { center: Point2; level: 0 | 2; rows: ReturnType<typeof marsaraCliffRows>;
        cap: ReturnType<typeof marsaraCliffRows> }[] = [];
      const fits = (point: Point2) => clearance(point) >= 1.5 &&
        layout.routes.every(route => routeEdgeDistance(point, route) >= 2.25) &&
        levelAt(point.x, point.y) === 1;
      const options = [...features, ...candidates.filter(candidate => !features.includes(candidate))];
      for (const feature of options) {
        const level = feature.amplitude < 0 ? 0 : 2;
        const count = terraces.filter(t => t.level === level).length;
        if (count >= (level === 2 ? volcanic || terrain === "BelShir" ? 3 : 5 : 2) ||
            terraces.some(t => distance(feature.center, t.center) < 19)) continue;
        const { x, y } = feature.center;
        const center = { x: 2 * Math.round(x / 2), y: 2 * Math.round(y / 2) };
        const rx = Math.max(4, Math.min(10, 2 * Math.floor(.56 * feature.rx / 2)));
        const ry = Math.max(4, Math.min(8, 2 * Math.floor(.69 * feature.ry / 2)));
        let rows: ReturnType<typeof marsaraCliffRows> | undefined;
        for (const [wide, long] of [[rx, ry], [ry, rx], [Math.max(4, rx - 2), Math.max(4, ry - 2)]]) {
          const attempt = marsaraCliffRows(center, wide, long, feature.angle);
          if (!attempt.every(row => {
            for (let y = row.minY; y <= row.maxY; y += 2)
              for (let x = row.minX; x <= row.maxX; x += 2)
                if (!fits({ x, y })) return false;
            return true;
          })) continue;
          rows = attempt;
          break;
        }
        if (!rows) continue;
        const terraceRows = rows;
        const inside = (x: number, y: number) => terraceRows.some(row =>
          x > row.minX && x < row.maxX && y > row.minY && y < row.maxY);
        const cap: typeof rows = [];
        if (level === 2 && !terraces.some(t => t.cap.length)) {
          for (let y = center.y - 3; y <= center.y + 3; y += 2)
            for (let x = center.x - 5; x <= center.x + 5; x += 2) {
              if (![-2, 0, 2].every(dx => [-2, 0, 2].every(dy => inside(x + dx, y + dy)))) continue;
              const last = cap.at(-1);
              if (last?.minY === y - 1 && last.maxX === x - 1) last.maxX += 2;
              else cap.push({ type: "rectangle", minX: x - 1, maxX: x + 1, minY: y - 1, maxY: y + 1 });
            }
        }
        terraces.push({ center, rows, cap, level });
      }
      return terraces;
    },
    at(p: Point2, road: number) {
      const protection = smoothstep((road - 1.5) / 4.5) * smoothstep(clearance(p) / 5);
      if (!protection) return 0;
      let hill = 0, hollow = 0;
      for (const f of features) {
        const dx = p.x - f.center.x, dy = p.y - f.center.y;
        if (Math.abs(dx) > f.rx + f.ry || Math.abs(dy) > f.rx + f.ry) continue;
        const x = (dx * f.cos + dy * f.sin) / f.rx;
        const y = (dy * f.cos - dx * f.sin) / f.ry;
        const irregular = 1 + .15 * Math.sin(3 * Math.atan2(y, x) + f.angle);
        const radius = Math.hypot(x, y) / irregular;
        const elevation = f.amplitude * smoothstep(1 - radius * radius);
        hill = Math.max(hill, elevation);
        hollow = Math.min(hollow, elevation);
      }
      const folds = .71 * valueNoise(p.x / 11, p.y / 11, seed) +
        .26 * valueNoise(p.x / 4.5, p.y / 4.5, seed + 7);
      return (hill + hollow + folds) * protection;
    },
  };
}

type DryPocket = { center: Point2; rows: Extract<TerrainArea, { type: "rectangle" }>[] };

export function sculptRegionalDryFloors(state: TerrainState, hollows: DryPocket[],
  clearance: (p: Point2) => number, seed: number, minimumHeight?: (x: number, y: number) => number,
) {
  const { heights, sync, visibility } = state;
  const ground = new Float32Array(heights.width * heights.height);
  const pockets = [];
  const levelAt = (x: number, y: number) => heights.mask(x, y) & 255;
  for (const { center, rows } of hollows) {
    const left = Math.max(2, Math.min(...rows.map(row => row.minX)) - 4);
    const bottom = Math.max(2, Math.min(...rows.map(row => row.minY)) - 4);
    const right = Math.min(heights.width - 3, Math.max(...rows.map(row => row.maxX)) + 4);
    const top = Math.min(heights.height - 3, Math.max(...rows.map(row => row.maxY)) + 4);
    let vertices = 0, min = Infinity, maxLowering = 0;
    for (let y = bottom; y <= top; y++) for (let x = left; x <= right; x++) {
      if (levelAt(x, y) !== 1) continue;
      const p = { x, y };
      const protection = smoothstep((clearance(p) - 1.1) / 2.1);
      const edge = Math.max(...rows.map(row => areaDistance(row, p)));
      const reach = 1 - smoothstep(Math.max(0, -edge) / 3.6);
      if (!protection || !reach) continue;
      if (visibility && [-1, 0].some(dx => [-1, 0].some(dy => visibility.raw(x + dx, y + dy) & 5)))
        continue;
      const cliffFoot = [-2, 0, 2].some(dx => [-2, 0, 2].some(dy => levelAt(x + dx, y + dy) !== 1));
      const prior = heights.z(x, y);
      const bed = 1.18 + .22 * valueNoise(x / 3.8, y / 3.8, seed);
      const lowering = Math.max(0, Math.min(2.95, prior - bed)) * protection * reach * (cliffFoot ? .48 : 1);
      const floor = Math.min(prior, minimumHeight?.(x, y) ?? -Infinity);
      const desired = prior - lowering;
      const target = Math.max(desired, floor);
      if (prior - target < .025) continue;
      const result = heights.setZ(x, y, target);
      sync?.delta(x, y, result - prior);
      const index = y * heights.width + x;
      const exposure = target === desired ? 1 : (prior - target) / lowering;
      ground[index] = Math.max(ground[index], protection * reach * exposure);
      min = Math.min(min, result);
      maxLowering = Math.max(maxLowering, prior - result);
      vertices++;
    }
    if (vertices) pockets.push({ center, vertices, minimumHeight: min, maxLowering });
  }
  return { ground, pockets };
}
