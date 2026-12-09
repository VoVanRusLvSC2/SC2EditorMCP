import type { MissionPack, MissionStage } from "../../mission-sdk.js";
import type { Point2 } from "../terrain/types.js";

export function escortWaypoints(stops: string[], roads: { from: string; to: string; points: Point2[] }[]) {
  const path: Point2[] = [];
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1], to = stops[i];
    const road = roads.find(r => (r.from === from && r.to === to) || (r.from === to && r.to === from));
    if (!road?.points.length) throw Error("WORLD_ESCORT_MISSING_ROAD: " + from + "/" + to);
    const points = road.from === from ? road.points : [...road.points].reverse();
    for (const p of points) {
      const last = path.at(-1);
      if (!last || p.x !== last.x || p.y !== last.y) path.push(p);
    }
  }
  if (path.length < 2) throw Error("WORLD_ESCORT_EMPTY_ROUTE");
  return path;
}

type Route = { from: string; to: string; width: number; trail?: { at: number; width: number }[] };
export function bindMissionStages<R extends Route>(
  mode: string,
  start: string,
  goal: string | undefined,
  connections: R[],
  pack?: MissionPack,
  stages?: MissionStage[],
): R[] {
  if (!pack && !stages) return connections;
  if (mode !== "mission") throw Error("WORLD_PACK_REQUIRES_MISSION");
  if (!stages) return connections;
  if (!pack || stages.at(-1)?.zone !== goal)
    throw Error("WORLD_STAGES_REQUIRE_PACK_AND_FINAL_OBJECTIVE");
  if (new Set(stages.map((s) => s.id)).size !== stages.length) throw Error("WORLD_DUPLICATE_STAGE");
  const routes = connections.map((r) => ({ ...r }));
  let previous = start;
  for (const stage of stages) {
    const rule = pack.mechanics.find((m) => m.id === stage.mechanic);
    if (!rule) throw Error("WORLD_UNKNOWN_MECHANIC: " + stage.mechanic);
    const widen = (index: number) => {
      const route = routes[index];
      route.width = Math.max(rule.approachWidth, route.width);
      if (route.trail) route.trail = route.trail.map(k => ({
        ...k, width: Math.max(k.width, rule.approachWidth),
      }));
    };
    if (stage.via || stage.escortGroup) {
      const stops = [previous, ...(stage.via ?? []), stage.zone];
      for (let i = 1; i < stops.length; i++) {
        const from = stops[i - 1], to = stops[i];
        if (from === to && stops.length === 2) continue;
        const index = routes.findIndex(r => (r.from === from && r.to === to) || (r.to === from && r.from === to));
        if (index < 0) throw Error("WORLD_STAGE_ROUTE_MISSING: " + stage.id + "/" + from + "/" + to);
        widen(index);
      }
      previous = stage.zone;
      continue;
    }
    // Prefer a short chain of declared links. A split bridge keeps both legs.
    const parent = new Map<string, { zone: string; index: number }>();
    const queue = [previous];
    for (let i = 0; i < queue.length && !parent.has(stage.zone); i++) {
      const zone = queue[i];
      routes.forEach((r, index) => {
        const next = r.from === zone ? r.to : r.to === zone ? r.from : undefined;
        if (next && next !== previous && !parent.has(next)) {
          parent.set(next, { zone, index });
          queue.push(next);
        }
      });
    }
    for (let zone = stage.zone; zone !== previous;) {
      const leg = parent.get(zone);
      if (!leg) throw Error("WORLD_STAGE_UNREACHABLE: " + stage.id + "/" + zone);
      widen(leg.index);
      zone = leg.zone;
    }
    previous = stage.zone;
  }
  return routes;
}
