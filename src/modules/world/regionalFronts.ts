import { areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { farmBed, farmClearance } from "./agriaPlanting.js";
import { routeEdgeDistance, seedFor, type WorldSpec, type WorldLayout } from "./plan.js";
import { riverDepth, type Structures } from "./structures.js";

type Prop = Point2 & { actor: string; rotation: number; scale: number; role: string };

export function regionalFronts(spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  canyonLiquid?: (x: number, y: number) => boolean,
) {
  const agria = spec.zones[0].tileSet === "Agria";
  const role = agria ? "agria-slope-belt" : "redstone-rim-group";
  const bounds = spec.playableBounds ?? { left: 3, bottom: 3, right: spec.width - 3, top: spec.height - 3 };
  const seed = seedFor(spec.seed, role);
  const terrainLevel = (x: number, y: number) => state.heights.mask(x, y) & 255;
  const contours = [];
  for (let y = Math.max(4, bounds.bottom); y < Math.min(spec.height - 4, bounds.top); y += 2) {
    for (let x = Math.max(4, bounds.left); x < Math.min(spec.width - 4, bounds.right); x += 2) {
      for (const axis of [{ x: 1, y: 0 }, { x: 0, y: 1 }]) {
        const high = terrainLevel(x + 2 * axis.x, y + 2 * axis.y);
        const low = terrainLevel(x, y);
        if (Math.abs(high - low) !== 1) continue;
        const origin = { x: x + axis.x, y: y + axis.y };
        const direction = high < low ? axis : { x: -axis.x, y: -axis.y };
        const grain = valueNoise(origin.x / 8, origin.y / 8, seed);
        if (grain < (agria ? -.4 : -.45)) continue;
        const edge = Math.min(...layout.routes.map(route => routeEdgeDistance(origin, route)));
        const approach = edge >= 1.3 && edge <= 11;
        contours.push({ origin, direction, grain, approach });
      }
    }
  }
  const groups = { edge: [] as Prop[], mass: [] as Prop[], accents: [] as Prop[] };
  const dry = (p: Point2) => p.x > bounds.left + .85 && p.x < bounds.right - .85 &&
    p.y > bounds.bottom + .85 && p.y < bounds.top - .85 &&
    !((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) &&
    riverDepth(p.x, p.y, structures) < .06 && !canyonLiquid?.(p.x, p.y) &&
    layout.routes.every(route => routeEdgeDistance(p, route) > .55);
  for (const { origin, direction, grain } of contours.sort((a, b) =>
    b.grain - a.grain + .46 * (Number(b.approach) - Number(a.approach)))) {
    const rotation = Math.atan2(direction.y, direction.x) + Math.PI / 2;
    const wetFoot = canyonLiquid?.(origin.x + direction.x * 2.1, origin.y + direction.y * 2.1);
    const setbacks = wetFoot ? [1.15, 1.85, 2.6, 3.25] : [1.55, 2.35, 3.2];
    if (!agria) for (const sign of (wetFoot ? [-1, 1] : [1, -1])) {
      for (const distance of [1.45, 2, 2.65, 3.4, 4.15]) for (const lateral of [0, -.8, .8]) {
        const p = { x: origin.x + sign * distance * direction.x - direction.y * lateral,
          y: origin.y + sign * distance * direction.y + direction.x * lateral };
        if (!dry(p) || state.heights.sample(p).slope > .36) continue;
        groups.edge.push({ ...p, actor: "BrokenGroundEdging", scale: .54 + .09 * (grain + 1),
          rotation, role: "redstone-bank-edging" });
      }
    }
    for (const sign of (agria || wetFoot ? [-1, 1] : [1, -1])) for (const distance of setbacks) {
      const lateral = .45 * valueNoise(origin.x, origin.y, seed + 5);
      const p = { x: origin.x + sign * distance * direction.x - direction.y * lateral,
        y: origin.y + sign * distance * direction.y + direction.x * lateral };
      if (!dry(p)) continue;
      const { slope } = state.heights.sample(p);
      if (slope > .31) continue;
      const push = (target: Prop[], actor: string, scale: number) =>
        target.push({ ...p, actor, scale, rotation, role });
      if (agria) {
        push(groups.mass, "AgriaTree", .86 + .28 * (grain + 1));
        if (grain > .2) push(groups.accents, "AgriaUnderbrush", .75);
      } else {
        push(groups.mass, "RockLarge", .65 + .16 * (grain + 1));
        push(groups.accents, grain > .2 ? "RedstoneTree" : "SpacePlatformCautionLights", .79);
      }
    }
  }
  const nearCliff = (p: Point2) => {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const level = terrainLevel(x, y);
    for (const dx of [-2, 0, 2]) for (const dy of [-2, 0, 2])
      if (terrainLevel(x + dx, y + dy) !== level) return true;
    return false;
  };
  for (const kind of Object.keys(groups) as (keyof typeof groups)[]) {
    const candidates = groups[kind];
    groups[kind] = [...candidates.filter(nearCliff), ...candidates.filter(prop => !nearCliff(prop))];
  }
  return groups;
}

export function agriaRoadWoodland(spec: WorldSpec, layout: WorldLayout, state: TerrainState): Prop[] {
  const bent = layout.agriaMeanders;
  if (!bent?.length) return [];
  const roads = layout.routes.filter(road => bent.some(link => link.from === road.from && link.to === road.to));
  const bounds = spec.playableBounds ?? { left: 3, bottom: 3, right: spec.width - 3, top: spec.height - 3 };
  const seed = seedFor(spec.seed, "woodland along bends");
  const stems: (Prop & {score: number})[] = [];
  for (let y = bounds.bottom + 1.8; y < bounds.top - 1.6; y += 1.1) {
    for (let x = bounds.left + 1.8; x < bounds.right - 1.6; x += 1.1) {
      const grain = valueNoise(x / 4.1, y / 4.1, seed);
      const p = { x: x + .31 * grain, y: y + .24 * valueNoise(x, y, seed + 1) };
      const edge = Math.min(...roads.map(road => routeEdgeDistance(p, road)));
      if (edge < 1.15 || edge > 10.5) continue;
      const ground = state.heights.sample(p);
      if ((ground.mask & 255) === 0 || ground.slope < .18 || ground.slope > .48) continue;
      const stemsOnGround = [-.65, .65].every(d => {
        const a = state.heights.sample({ x: p.x + d, y: p.y });
        const b = state.heights.sample({ x: p.x, y: p.y + d });
        return (a.mask & 255) === (ground.mask & 255) && (b.mask & 255) === (ground.mask & 255);
      });
      if (!stemsOnGround) continue;
      const score = .72 * grain - .08 * Math.abs(edge - 3.0) + .7 * ground.slope;
      stems.push({ ...p, score, actor: "AgriaTree", rotation: Math.PI * (grain + 1),
        scale: .99 + .26 * grain, role: "agria-road-woodland" });
    }
  }
  return stems.sort((a, b) => b.score - a.score);
}

export function farmMarginDetails(spec: WorldSpec, layout: WorldLayout, state: TerrainState) {
  const seed = seedFor(spec.seed, "Agria working field edge");
  return (layout.farmPlots ?? []).map(plot => {
    const bed = farmBed(plot);
    const positions: (Point2 & { rotation: number; distance: number; score: number })[] = [];
    const extent = Math.ceil(plot.radius + 9);
    for (let y = Math.floor(plot.center.y) - extent; y <= plot.center.y + extent; y += 1) {
      for (let x = Math.floor(plot.center.x) - extent; x <= plot.center.x + extent; x += 1) {
        const p = { x: x + .5, y: y + .5 };
        if (p.x < 3 || p.y < 3 || p.x > spec.width - 3 || p.y > spec.height - 3) continue;
        const distance = -areaDistance(bed, p);
        if (distance < .9 || distance > 5 || farmClearance(plot, p) < .9) continue;
        if (plot.access && segmentDistance(p, plot.access.from, plot.access.entrance) < 2.7) continue;
        const { mask, slope } = state.heights.sample(p);
        if ((mask & 255) !== 1 || slope > .28 ||
          layout.routes.some(r => routeEdgeDistance(p, r) < .8)) continue;
        const rotation = (plot.facing ?? 0) * Math.PI / 180;
        const score = Math.abs(distance - 2.8) * .23 - valueNoise(x / 5, y / 5, seed) * .56;
        positions.push({ ...p, rotation, distance, score });
      }
    }
    const candidates = positions.sort((a, b) => a.score - b.score);
    return ["WaterTankTall", "PipesSmallLong", "ChainLinkFenceStraight", "PowerLine", "Crate"].map(actor =>
      candidates.map(({ x, y, rotation }): Prop => ({
        x, y, rotation, actor, scale: actor === "PowerLine" ? .85 : .8, role: "agria-field-edge",
      })));
  });
}
