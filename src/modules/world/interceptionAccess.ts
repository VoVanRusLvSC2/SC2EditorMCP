import type { Point2 } from "../terrain/types.js";
import type { WorldLayout } from "./plan.js";
import { tarsonisOpenCrossings } from "./tarsonisDressing.js";

/** Walk distances follow the final routed ramps and streets. Combat time and
 * arbitrary shortcuts across open terrain are deliberately outside this estimate. */
export function interceptionAccess(layout: WorldLayout, start: string) {
  const crossings = tarsonisOpenCrossings(layout);
  return (layout.railways ?? []).flatMap((rail) => {
    if (!rail.interception) return [];
    const site = crossings.find((p) => p.route === rail.id);
    if (!site) throw Error("WORLD_DISTRICT_INTERCEPTION_UNREACHABLE: " + rail.id);
    const graph = new Map<string, { to: string; length: number }[]>();
    const link = (a: string, b: string, length: number) => {
      if (!graph.has(a)) graph.set(a, []);
      graph.get(a)!.push({ to: b, length });
    };
    const stop = "@crossing";
    for (const road of layout.routes) {
      link(road.from, road.to, road.length);
      link(road.to, road.from, road.length);
      let walked = 0,
        closest = Infinity,
        along = 0;
      for (const seg of road.segments) {
        const t = Math.max(
          0,
          Math.min(
            1,
            ((site.x - seg.from.x) * seg.dx + (site.y - seg.from.y) * seg.dy) / seg.length ** 2,
          ),
        );
        const offset = Math.hypot(
          site.x - seg.from.x - t * seg.dx,
          site.y - seg.from.y - t * seg.dy,
        );
        if (offset < closest) {
          closest = offset;
          along = walked + t * seg.length;
        }
        walked += seg.length;
      }
      if (closest <= road.width / 2) {
        link(road.from, stop, along + closest);
        link(road.to, stop, road.length - along + closest);
      }
    }
    const choices = (graph.get(start) ?? [])
      .flatMap((exit) => {
        if (exit.to === stop) return [{ first: stop, cells: exit.length }];
        const costs = new Map([[exit.to, exit.length]]);
        const open = new Set([exit.to]);
        while (open.size) {
          const id = [...open].reduce((a, b) => (costs.get(a)! < costs.get(b)! ? a : b));
          open.delete(id);
          if (id === stop) return [{ first: exit.to, cells: Math.round(costs.get(id)!) }];
          for (const edge of graph.get(id) ?? []) {
            const cost = costs.get(id)! + edge.length;
            if (edge.to === start || cost >= (costs.get(edge.to) ?? Infinity)) continue;
            costs.set(edge.to, cost);
            open.add(edge.to);
          }
        }
        return [];
      })
      .sort((a, b) => a.cells - b.cells);
    if (!choices.length) throw Error("WORLD_DISTRICT_NO_APPROACH: " + rail.id);
    const position: Point2 = { x: site.x, y: site.y };
    return [{ route: rail.id, ...rail.interception, position, approaches: choices }];
  });
}
