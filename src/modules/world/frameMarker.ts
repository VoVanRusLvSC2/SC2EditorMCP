import { sampleArchitectureCliffs, sampleArchitectureWater } from "./architectureSurface.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { insidePlayableBounds, routeEdgeDistance } from "./worldGeometry.js";
import { polylineDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { interfaceEnvelope } from "./gameSilhouette.js";
import { gameFrameCost } from "./sceneFrontage.js";
import { riverDepth, type Structures } from "./structures.js";

export type MarkerSize = { radius: number; roof: number };
type Disc = Point2 & { radius: number };

// Conservative horizontal projection of the two camera rays onto local ground.
// A half-cell step with a half-step margin covers the gaps between disc centres.
// Only the archived triangle probe can confirm a hit.
export function markerAcrossTravel(p: Disc, roof: number, roads: readonly { points: Point2[] }[]) {
  if (roof <= 0.35) return false;
  const length = (roof - 0.35) / Math.tan((54.8438 * Math.PI) / 180);
  const steps = Math.max(1, Math.ceil(length * 2));
  const clearance = p.radius + 0.65 + length / (2 * steps);
  return roads.some(({ points }) => {
    if (polylineDistance(p, points) > clearance + length) return false;
    for (let i = 0; i <= steps; i++) {
      const shift = (i * length) / steps;
      if (
        polylineDistance({ x: p.x + shift, y: p.y }, points) <= clearance ||
        polylineDistance({ x: p.x, y: p.y + shift }, points) <= clearance
      )
        return true;
    }
    return false;
  });
}

export function frameMarker(
  center: Point2,
  offset: Point2,
  size: MarkerSize,
  ground: (p: Point2) => number,
  allowed: (p: Disc) => boolean,
  travelRisk?: (p: Disc) => boolean,
  allowSideChange = false,
) {
  const elevation = ground(center);
  function assess(x: number, y: number) {
    const point = { x: center.x + x, y: center.y + y, radius: size.radius };
    const spill = gameFrameCost(center, point, size.roof, ground(point) - elevation);
    return { point, offset: { x, y }, spill };
  }
  const first = assess(offset.x, offset.y);
  const exposed = travelRisk?.(first.point) ?? false;
  let best = first,
    score = exposed ? Infinity : first.spill,
    feasible = 0;
  // An already framed subject should stay where its author put it.
  let searchReach = 0;
  if (allowSideChange) {
    // Prefer a whole silhouette with room above the interface. Enumerate on
    // both shoulders only with explicit permission. Check the same path,
    // station, terrain and action constraints as the local search.
    const envelope = (trial: typeof first) =>
      interfaceEnvelope(
        trial.offset.x,
        trial.offset.y,
        size.radius,
        size.roof,
        ground(trial.point) - elevation,
      );
    const original = envelope(first);
    const cost = (trial: typeof first, frame: ReturnType<typeof envelope>) =>
      trial.spill + 8 * (frame.risk + frame.outside) + (frame.inside ? 0 : 1);
    const incumbent = cost(first, original);
    let minimum = exposed ? Infinity : incumbent;
    if (incumbent > 0 || exposed) {
      for (let ix = -22; ix <= 22; ix++)
        for (let iy = -36; iy <= 36; iy++) {
          const x = ix / 4,
            y = iy / 4;
          if (Math.hypot(x, y) < size.radius + 2.5) continue;
          const shift = Math.hypot(x - offset.x, y - offset.y);
          searchReach = Math.max(searchReach, shift);
          const trial = assess(x, y),
            frame = envelope(trial);
          if (original.inside && !frame.inside) continue;
          const value = cost(trial, frame);
          if (value > incumbent || (!exposed && value === incumbent)) continue;
          const opposite = x * offset.x + y * offset.y < 0;
          const quality =
            value + shift * 0.035 + Math.abs(Math.abs(y) - 6) * 0.04 + (opposite ? 0.25 : 0);
          if (quality >= minimum || !allowed(trial.point) || travelRisk?.(trial.point)) continue;
          feasible++;
          minimum = quality;
          best = trial;
        }
    }
    return {
      searchReach,
      changed: best !== first,
      travelRisk: travelRisk ? { before: exposed, after: exposed && best === first } : undefined,
      before: first.spill,
      after: best.spill,
      original: offset,
      selected: best.offset,
      improvingSteps: feasible,
      interfaceFrame: {
        profile: "standard16x9",
        before: original,
        after: envelope(best),
        crossed: best.offset.x * offset.x + best.offset.y * offset.y < 0,
      },
    };
  }
  if (first.spill > 0 || exposed) {
    // Preserve the local solution whenever one exists. A far authored offset
    // can otherwise exclude the entire visible shoulder of a wide courtyard.
    // Bound the second pass by the farthest possible same-side point of
    // the search rectangle. A radial bound misses diagonal displacements.
    const diagonal = Math.hypot(offset.x, offset.y, 5.5, 9);
    for (const reach of [9, Math.min(16, diagonal)]) {
      searchReach = reach;
      for (let ix = -11; ix <= 11; ix++)
        for (let iy = -18; iy <= 18; iy++) {
          const x = ix / 2,
            y = iy / 2;
          const shift = Math.hypot(x - offset.x, y - offset.y);
          if (shift > reach || Math.hypot(x, y) < size.radius + 2.5) continue;
          if (reach > 9 && (shift <= 9 || x * offset.x + y * offset.y <= 0)) continue;
          const trial = assess(x, y);
          const cost = trial.spill + shift * 0.07 + Math.abs(Math.abs(y) - 6) * 0.04;
          if (
            (exposed ? trial.spill > first.spill : cost >= first.spill) ||
            !allowed(trial.point) ||
            travelRisk?.(trial.point)
          )
            continue;
          feasible++;
          if (cost < score) {
            score = cost;
            best = trial;
          }
        }
      if (best !== first) break;
    }
  }
  return {
    searchReach,
    changed: best !== first,
    travelRisk: travelRisk ? { before: exposed, after: exposed && best === first } : undefined,
    before: first.spill,
    after: best.spill,
    original: offset,
    selected: best.offset,
    feasible,
  };
}

// Enumerate every cell with positive intersection, including slivers missed by polar samples.
export function markerSupport(p: Disc, valid: (x: number, y: number) => boolean) {
  for (let y = Math.floor(p.y - p.radius); y < Math.ceil(p.y + p.radius); y++)
    for (let x = Math.floor(p.x - p.radius); x < Math.ceil(p.x + p.radius); x++) {
      const dx = Math.max(0, x - p.x, p.x - x - 1),
        dy = Math.max(0, y - p.y, p.y - y - 1);
      if (dx * dx + dy * dy < p.radius * p.radius && !valid(x, y)) return false;
    }
  return true;
}

export function fitSceneMarkers(
  spec: WorldSpec,
  layout: WorldLayout,
  structures: Structures,
  terrain: TerrainState,
  forces: Disc[],
  sizes: Map<string, MarkerSize>,
  editable: Set<string>,
  flexible = new Set<string>(),
) {
  const { waterCells } = sampleArchitectureWater(terrain);
  const cliffs = new Set(
    sampleArchitectureCliffs(terrain).cliffTiles.map((t) => t.y * spec.width + t.x),
  );
  const decisions = [];
  const height = (p: Point2) => terrain.heights.sample(p).height;
  const reserved = new Map<string, Disc>();
  for (const zone of layout.zones) {
    const m = zone.landmark;
    if (!m) continue;
    reserved.set(zone.id, {
      x: zone.center.x + m.offset.x,
      y: zone.center.y + m.offset.y,
      radius: sizes.get(zone.id)!.radius,
    });
  }
  const courts = spec.architecture?.courts ?? [];
  const lanes = courts.flatMap((c) => c.approaches);
  const stations = courts.flatMap((c) => c.stations.map((s) => s.area));
  const actions = Object.values(spec.architecture?.sites ?? {}).flatMap((s) =>
    s.actionArea ? [s.actionArea] : [],
  );
  for (const [index, zone] of layout.zones.entries()) {
    const marker = spec.zones[index].landmark;
    const view = spec.architecture?.sites[zone.id]?.view;
    if (!marker || !view || !editable.has(zone.id)) continue;
    const size = sizes.get(zone.id)!;
    const obstacles = [
      ...forces,
      ...stations,
      ...actions,
      ...Array.from(reserved, ([id, p]) => (id === zone.id ? [] : [p])).flat(),
    ];
    const result = frameMarker(
      zone.center,
      marker.offset,
      size,
      height,
      (p) => {
        const r = p.radius;
        if (
          Math.min(p.x, p.y, spec.width - p.x, spec.height - p.y) < Math.max(4, r + 1) ||
          obstacles.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < r + q.radius + 0.5) ||
          layout.routes.some((route) => routeEdgeDistance(p, route) < r + 0.5) ||
          lanes.some((g) => polylineDistance(p, g.points) < r + g.width / 2 + 0.5)
        )
          return false;
        const z = height(p);
        if (
          !markerSupport(p, (x, y) => {
            if (
              cliffs.has((y - (y % 2)) * spec.width + x - (x % 2)) ||
              waterCells?.[y]?.[x] ||
              (terrain.visibility?.raw(x, y) ?? 0) & 5 ||
              layout.blocks[Math.floor(y / 8) * (spec.width / 8) + Math.floor(x / 8)] !== index
            )
              return false;
            const sample = terrain.heights.sample({ x: x + 0.5, y: y + 0.5 });
            return sample.slope <= 0.3 && Math.abs(sample.height - z) <= 0.4;
          })
        )
          return false;
        for (let i = 0; i < 17; i++) {
          const angle = (i * Math.PI) / 8;
          const q = i === 16 ? p : { x: p.x + r * Math.cos(angle), y: p.y + r * Math.sin(angle) };
          if (
            !insidePlayableBounds(spec.playableBounds, q) ||
            layout.blocks[Math.floor(q.y / 8) * (spec.width / 8) + Math.floor(q.x / 8)] !== index ||
            (terrain.visibility?.raw(Math.floor(q.x), Math.floor(q.y)) ?? 0) & 5 ||
            riverDepth(q.x, q.y, structures) > 0.1 ||
            terrain.heights.sample(q).slope > 0.3 ||
            Math.abs(height(q) - z) > 0.4
          )
            return false;
        }
        return true;
      },
      (p) => markerAcrossTravel(p, size.roof, layout.routes),
      flexible.has(zone.id),
    );
    decisions.push({ site: zone.id, actor: marker.actor, ...size, ...result });
    if (!result.changed) continue;
    marker.offset = result.selected;
    view.target = { x: zone.center.x + result.selected.x, y: zone.center.y + result.selected.y };
    reserved.set(zone.id, { ...view.target, radius: size.radius });
  }
  return decisions;
}

// A thin tower has a much longer silhouette than its ground footprint.
// Reserve the projected height for later decoration only. Do not mark the lane impassable.
export function markerBackdrop(base: Disc, roof: number) {
  // Low props can disappear entirely behind foreground foliage.
  // Leave room for a four-tile canopy at the base of the viewing ray.
  if (roof < 1.5 && base.radius < 1) {
    const run = (4 - Math.max(0, roof)) / Math.tan((55 * Math.PI) / 180);
    const count = Math.ceil(run);
    return Array.from({ length: count }, (_, i) => ({
      x: base.x - (run * (i + 1)) / count,
      y: base.y,
      radius: Math.max(0.75, base.radius),
    }));
  }
  if (roof < 2 * base.radius || roof < 1.5) return [];
  const length = Math.min(5, roof / Math.tan((55 * Math.PI) / 180));
  const steps = Math.ceil(length);
  return Array.from({ length: steps }, (_, i) => ({
    x: base.x + ((i + 1) * length) / steps,
    y: base.y,
    radius: Math.max(0.75, base.radius),
  }));
}
