import type { Point2 } from "../terrain/types.js";
import { areaDistance, valueNoise } from "../terrain/geometry.js";
import { editNativeGeometry } from "../terrain/nativeGeometry.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import { insidePlayableBounds, routeEdgeDistance } from "./plan.js";
import type { Structures } from "./structures.js";
import { tarsonisOpenCrossings } from "./tarsonisDressing.js";
import { railDistance } from "./railways.js";
import { freightSiteClearance } from "./freightArchitecture.js";

type State = Parameters<typeof editNativeGeometry>[0];
const directions = { north: [0, 1], east: [1, 0], south: [0, -1], west: [-1, 0] } as const;
function terrace(
  x: number,
  y: number,
  direction: keyof typeof directions,
  hand: number,
  compact: boolean,
) {
  const [dx, dy] = directions[direction];
  const at = (along: number, side: number) => ({
    x: x + dx * along - dy * side,
    y: y + dy * along + dx * side,
  });
  const rect = (a: number, b: number, c: number, d: number) => {
    const p = at(a, b),
      q = at(c, d);
    return {
      type: "rectangle" as const,
      minX: Math.min(p.x, q.x),
      minY: Math.min(p.y, q.y),
      maxX: Math.max(p.x, q.x),
      maxY: Math.max(p.y, q.y),
    };
  };
  return {
    direction,
    ramp: at(0, 1),
    landing: at(-4, 1),
    console: at(6, 1),
    tower: at(compact ? 6 : 8, -3 * hand),
    decks: compact ? [rect(2, -4, 8, 4)] : [rect(2, -4, 10, 6), rect(6, 4 * hand, 12, 8 * hand)],
  };
}

/** Fit high-ground signal boxes to a real road/rail crossing. Orient the entrance
 * toward the approach, joining existing cliffs where they can support a deck. */
export function buildFreightTerraces(
  spec: WorldSpec,
  layout: WorldLayout,
  structures: Structures,
  state: State,
  cliffSet: number,
) {
  const result: (ReturnType<typeof terrace> & { route: string; crossing: Point2 })[] = [];
  if (!spec.districtDrainage) return result;
  const rails = layout.railways?.flatMap((r) => r.segments) ?? [];
  const level = (p: Point2) => state.heights.mask(Math.round(p.x), Math.round(p.y)) & 255;
  for (const crossing of tarsonisOpenCrossings(layout)) {
    const landmark =
      structures.railScenes.find((s) => s.atCrossing && s.route === crossing.route)?.center ??
      crossing;
    const choices = [];
    for (let x = 2 * Math.round(crossing.x / 2) - 32; x <= crossing.x + 32; x += 2)
      for (let y = 2 * Math.round(crossing.y / 2) - 32; y <= crossing.y + 32; y += 2) {
        if (x < 14 || y < 14 || x > spec.width - 14 || y > spec.height - 14) continue;
        for (const direction of Object.keys(directions) as (keyof typeof directions)[]) {
          const [dx, dy] = directions[direction],
            vx = x - crossing.x,
            vy = y - crossing.y;
          const distance = Math.hypot(vx, vy);
          if (distance < 8 || distance > 32 || vx * dx + vy * dy < distance * 0.66) continue;
          for (const compact of [false, true]) {
            const site = terrace(
              x,
              y,
              direction,
              valueNoise(x / 9, y / 9, spec.seed) > 0 ? 1 : -1,
              compact,
            );
            const toLandmark = Math.hypot(site.console.x - landmark.x, site.console.y - landmark.y);
            choices.push({
              site,
              score:
                0.45 * distance +
                toLandmark +
                0.35 * Math.abs(vx * dy - vy * dx) +
                Number(compact) * 4 -
                4 * Number(level(site.tower) === 2),
            });
          }
        }
      }
    for (const { site } of choices.sort((a, b) => a.score - b.score)) {
      const [dx, dy] = directions[site.direction];
      const safe = (p: Point2) =>
        insidePlayableBounds(spec.playableBounds, p) &&
        !layout.defense?.bases.some(
          (b) =>
            areaDistance(b.bounds, p) > -3 ||
            b.gates.some((g) => Math.hypot(p.x - g.center.x, p.y - g.center.y) < 9),
        ) &&
        !layout.interchanges?.some((j) => j.decks.some((a) => areaDistance(a, p) > -3)) &&
        freightSiteClearance(layout.freightArchitecture?.yards ?? [], p) > 2.8 &&
        !structures.pools.some((c) => areaDistance(c.outline ?? c.bounds, p) > -1) &&
        !structures.railScenes.some((s) => s.neutralStation && areaDistance(s.floor, p) > -2) &&
        !result.some((s) => Math.hypot(s.ramp.x - p.x, s.ramp.y - p.y) < 15);
      const samples = site.decks.flatMap((a) => {
        const pts = [];
        for (let i = a.minX - 2; i <= a.maxX + 2; i += 2)
          for (let j = a.minY - 2; j <= a.maxY + 2; j += 2) pts.push({ x: i, y: j });
        return pts;
      });
      if (
        samples.some(
          (p) =>
            !safe(p) ||
            railDistance(p, rails) < 3.5 ||
            layout.routes.some((r) => routeEdgeDistance(p, r) < 0.7),
        )
      )
        continue;
      let clear = true;
      for (let i = 0; i <= 12 && clear; i++)
        for (const side of [-2, 0, 2]) {
          const t = i / 12,
            p = {
              x: site.ramp.x * (1 - t) + crossing.x * t - dy * side,
              y: site.ramp.y * (1 - t) + crossing.y * t + dx * side,
            };
          if (!safe(p) || level(p) !== 1) {
            clear = false;
            break;
          }
        }
      if (!clear) continue;
      for (const area of site.decks)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet } });
      editNativeGeometry(state, {
        op: "ramp.create",
        parameters: { center: site.ramp, direction: site.direction, lowerLevel: 1, cliffSet },
      });
      result.push({ ...site, route: crossing.route, crossing: { x: crossing.x, y: crossing.y } });
      break;
    }
  }
  const highCut = layout.railways?.find((r) => r.interception?.approach === "high-cut");
  if (highCut && !result.some((s) => s.route === highCut.id))
    throw Error("WORLD_DISTRICT_HIGH_SIGNAL_NO_ACCESS");
  return result;
}
