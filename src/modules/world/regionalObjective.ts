import { areaDistance, segmentDistance } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import { farmClearance } from "./agriaPlanting.js";
import { poolOverlaps } from "./campaignPools.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

export function regionalObjectiveSite(spec: WorldSpec, layout: WorldLayout) {
  const goal = layout.zones.find(zone => zone.id === spec.objective);
  const start = layout.zones.find(zone => zone.id === spec.starts[0]);
  if (!goal || !start || !spec.campaignRelays || goal.biome !== "natural" ||
      (goal.tileSet !== "Agria" && goal.tileSet !== "Redstone") || goal.artRole ||
      spec.zones.find(zone => zone.id === goal.id)?.composition) return;
  return { goal, start };
}

export function regionalObjectivePad(spec: WorldSpec, layout: WorldLayout, structures: Structures) {
  const site = regionalObjectiveSite(spec, layout);
  if (!site) return;
  const { goal, start } = site;
  const direction = Math.atan2(goal.center.y - start.center.y, goal.center.x - start.center.x);
  const turn = seedFor(spec.seed, goal.id + "/landmark-pad") & 1 ? 1 : -1;
  const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const bases = layout.defense?.bases ?? [];
  const margin = (p: Point2) => Math.min(
    p.x - bounds.left, p.y - bounds.bottom, bounds.right - p.x, bounds.top - p.y,
    ...layout.routes.map(route => routeEdgeDistance(p, route)),
    ...bases.flatMap(base => [-areaDistance(base.bounds, p),
      ...base.gates.map(gate => segmentDistance(p, gate.top, gate.landing) - 2)]),
    ...(layout.campaignRelays ?? []).map(relay =>
      Math.hypot(p.x - relay.position.x, p.y - relay.position.y) - relay.radius),
    ...(layout.farmPlots ?? []).map(plot => farmClearance(plot, p)),
    ...(layout.regionalMassif?.rows ?? []).map(row => -areaDistance(row, p)),
  );
  for (const radius of [6.5, 5.5]) {
    for (const distance of [10, 12, 14]) {
      for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8]) {
        const bearing = direction + step * turn * Math.PI / 8;
        const center = { x: goal.center.x + distance * Math.cos(bearing),
          y: goal.center.y + distance * Math.sin(bearing) };
        if (margin(center) < radius + 1.25 ||
            structures.pools.some(pool => poolOverlaps(pool, center, radius + 3.5))) continue;
        return { center, radius, bearing };
      }
    }
  }
}
