import { areaDistance, cliffRowsFromCells, segmentDistance } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import { farmClearance } from "./agriaPlanting.js";
import { poolOverlaps } from "./campaignPools.js";
import { shapeCliffFootprint } from "./cliffFootprint.js";
import type { planDefenseLayout } from "./defenseLayout.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import type { regionalObjectivePad } from "./regionalObjective.js";
import type { Structures } from "./structures.js";

export function planRegionalBaseContours(
  spec: WorldSpec, layout: WorldLayout, structures: Structures,
  bases: ReturnType<typeof planDefenseLayout>["bases"], levelAt: (x: number, y: number) => number,
  objective?: ReturnType<typeof regionalObjectivePad>,
) {
  return bases.flatMap(base => {
    const deck = base.strokes.filter(s => s.parameters.level === 2).flatMap(({ area }) => {
      const points: Point2[] = [];
      for (let y = area.minY + 1; y < area.maxY; y += 2)
        for (let x = area.minX + 1; x < area.maxX; x += 2) points.push({ x, y });
      return points;
    });
    const original = new Set(deck);
    const canGrow = (p: Point2) => {
      const { x, y } = p;
      if (x < 3 || y < 3 || x > spec.width - 3 || y > spec.height - 3 ||
          areaDistance(base.bounds, p) < -3 ||
          bases.some(other => other !== base && areaDistance(other.bounds, p) > -4) ||
          bases.some(other => other.gates.some(gate => segmentDistance(p, gate.top, gate.landing) < 6)) ||
          layout.routes.some(road => routeEdgeDistance(p, road) < 2.6) ||
          structures.pools.some(pool => poolOverlaps(pool, p, 4.2)) ||
          (layout.farmPlots ?? []).some(plot => farmClearance(plot, p) < 3) ||
          (objective && Math.hypot(objective.center.x - x, objective.center.y - y) < objective.radius + 3)) return false;
      for (const dy of [-3, -1, 1, 3]) for (const dx of [-3, -1, 1, 3]) {
        const level = levelAt(x + dx, y + dy);
        if (level !== 1 && level !== 2) return false;
      }
      return [-1, 1].some(dx => [-1, 1].some(dy => levelAt(x + dx, y + dy) === 1));
    };
    // Keep the complete economy and its playable apron. Shape the exposed
    // outside face by attaching shelves wherever the low ground has room.
    const expanded = shapeCliffFootprint(deck, seedFor(spec.seed, base.id + "/base contour"), {
      keep: original, canGrow,
      ...(layout.zones[0].tileSet === "Agria" ? { maxStraightRun: 10 } : {}),
    }).filter(p => !original.has(p));
    return expanded.length ? [{ base: base.id, cells: expanded.length, rows: cliffRowsFromCells(expanded) }] : [];
  });
}
