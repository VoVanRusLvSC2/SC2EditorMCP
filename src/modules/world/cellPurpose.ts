import { polylineDistance } from "../../core/geometry.js";
import type { BuildInputs } from "./workspace.js";

type Spec = BuildInputs["spec"];
type Layout = BuildInputs["layout"];
type Route = Layout["routes"][number];

// A road may be stored in either direction. A mission can also reuse the same
// road on the return trip, so keep both directions when required.
function trips(spec: Spec, route: Route) {
  const result: { from: string; to: string; event: number }[] = [];
  let start = spec.starts;
  for (const [event, stage] of (spec.stages ?? []).entries()) {
    for (const to of [...(stage.via ?? []), stage.zone]) {
      if (start.includes(route.from) && route.to === to)
        result.push({ from: route.from, to, event });
      if (start.includes(route.to) && route.from === to) result.push({ from: route.to, to, event });
      start = [to];
    }
  }
  return result;
}
export function missionTrips(spec: Spec, layout: Layout) {
  return layout.routes.map((r) => trips(spec, r));
}

// Build the same many-to-many links for individual MCP requests and the offline atlas.
// A camera corridor calls for review, not a terrain-pathing restriction.
export function cellPurpose(
  spec: Spec,
  layout: Layout,
  zone: string,
  x: number,
  y: number,
  journeys = missionTrips(spec, layout),
) {
  const center = { x: x + 0.5, y: y + 0.5 };
  const routes: number[] = [],
    actions: string[] = [],
    sightlines: string[] = [];
  for (const [i, r] of layout.routes.entries()) {
    if (polylineDistance(center, r.points) <= r.width / 2) routes.push(i);
  }
  for (const s of layout.architecture?.sites ?? []) {
    const a = s.actionArea;
    if (a && Math.hypot(center.x - a.x, center.y - a.y) <= a.radius) actions.push(s.id);
    if (s.view && polylineDistance(center, [s.view.from, s.view.target]) <= 0.5)
      sightlines.push(s.id);
  }
  const stages = spec.stages ?? [];
  const events: number[] = [];
  for (const [i, s] of stages.entries()) {
    const targets = [s.zone, ...(s.via ?? [])];
    if (
      targets.includes(zone) ||
      actions.some((id) => targets.includes(id)) ||
      routes.some((n) => journeys[n].some((j) => j.event === i))
    )
      events.push(i);
  }
  return { routes, actions, sightlines, events };
}

export function approachCard(spec: Spec, layout: Layout, id: string) {
  const site = layout.architecture?.sites.find((s) => s.id === id);
  const zone = spec.zones.find((z) => z.id === id);
  const links = layout.routes.flatMap((r) => {
    const routeTrips = trips(spec, r);
    return routeTrips.length ? routeTrips : [{ from: r.from, to: r.to, event: -1 }];
  });
  return {
    id,
    purpose: site?.purpose ?? zone?.landscapeScene?.purpose,
    approaches: [...new Set(links.filter((r) => r.to === id).map((r) => r.from))],
    landmark: zone?.landmark,
    reveal: site?.view,
    action: site?.action,
    exits: [...new Set(links.filter((r) => r.from === id).map((r) => r.to))],
    plannedScenes: layout.architecture?.scenes
      ?.filter((s) => s.site === id)
      .map((s) => ({
        phase: s.phase,
        condition: s.condition,
        effect: s.effect,
      })),
  };
}
