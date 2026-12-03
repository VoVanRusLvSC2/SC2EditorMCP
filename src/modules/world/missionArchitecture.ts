import { z } from "zod";
import type { Point2 } from "../terrain/types.js";
import type { WorldSpec } from "./plan.js";

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const text = z.string().trim().min(1).max(300);
const point = z.object({ x: z.number().min(0).max(256), y: z.number().min(0).max(256) }).strict();
const area = point.extend({ radius: z.number().min(1).max(24) }).strict();
const role = z.enum(["main", "bypass", "return", "reward", "reinforcement", "service"]);
export function missionBrief(spec: WorldSpec) {
  const arch = spec.architecture;
  return arch && { goal: arch.goal, stages: arch.phases.map(p => p.goal),
    zones: Object.fromEntries(Object.entries(arch.sites).map(([id, site]) => [id, site.purpose])) };
}
export const missionArchitectureSchema = z.object({
  goal: text,
  phases: z.array(z.object({ id: key, goal: text, front: key,
    changes: z.array(text).max(8) }).strict()).min(1).max(12),
  sites: z.record(key, z.object({
    title: text.optional(), purpose: text, action: text, actionArea: area.optional(),
    view: z.object({ from: point, target: point, landmark: text, lighting: text }).strict().optional(),
    encounter: z.object({ entry: point, retreat: point, pressure: text }).strict().optional(),
    economy: z.object({ kind: z.enum(["mining", "salvage", "production"]), from: point, to: point }).strict().optional(),
    scene: z.object({ focus: text, support: z.array(text).max(8), contrast: text,
      actorCaps: z.record(key, z.number().int().min(0).max(100)).optional() }).strict().optional(),
  }).strict()),
  routes: z.array(z.object({ between: z.tuple([key, key]), role, reason: text,
    risk: z.number().int().min(0).max(3), reward: text.optional() }).strict()).max(96).default([]),
  landforms: z.array(area.extend({ id: key, kind: z.enum(["water", "raised", "background"]), purpose: text }).strict()).max(48).default([]),
  journeys: z.array(z.object({ id: key, title: text,
    via: z.array(key).min(2).max(32), checkpoints: z.record(key, point).default({}),
    alternatives: z.array(z.object({ title: text, via: z.array(key).min(2).max(32) }).strict()).max(5).default([]),
    profiles: z.array(z.enum(["infantry", "vehicle", "column"])).min(1).max(3),
    required: z.boolean().default(false),
    requiredProfiles: z.array(z.enum(["infantry", "vehicle", "column"])).max(3).default([]),
  }).strict()).max(12).default([]),
  variation: z.object({ fixed: z.array(text).min(1).max(12), variable: z.array(text).max(12) }).strict(),
}).strict();

export type MissionArchitecture = z.infer<typeof missionArchitectureSchema>;
export const routeKey = (a: string, b: string) => [a, b].sort().join("/");
const length = (points: Point2[]) => points.slice(1).reduce((sum, p, i) =>
  sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);
const rounded = (n: number) => Math.round(n * 10) / 10;
const unique = (ids: string[]) => ids.length === new Set(ids).size;

export function resolveArchitecture(spec: WorldSpec, layout: {
  zones: { id: string; center: Point2 }[];
  routes: { from: string; to: string; width: number; points: Point2[] }[];
}) {
  const brief = spec.architecture;
  if (!brief) return;
  const centers = Object.fromEntries(layout.zones.map(z => [z.id, z.center]));
  const known = (id: string) => {
    if (!Object.hasOwn(centers, id)) throw Error("WORLD_ARCHITECTURE_UNKNOWN_SITE: " + id);
  };
  const playable = (p: Point2, radius = 0) => {
    const b = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
    if (p.x - radius < b.left || p.x + radius > b.right || p.y - radius < b.bottom || p.y + radius > b.top)
      throw Error("WORLD_ARCHITECTURE_OUTSIDE_PLAYABLE: " + p.x + "," + p.y);
  };
  for (const [id, site] of Object.entries(brief.sites)) {
    known(id);
    if (site.actionArea) playable(site.actionArea, site.actionArea.radius);
    if (site.view) { playable(site.view.from); playable(site.view.target); }
    if (site.encounter) { playable(site.encounter.entry); playable(site.encounter.retreat); }
    if (site.economy) { playable(site.economy.from); playable(site.economy.to); }
  }
  for (const phase of brief.phases) known(phase.front);
  if (!unique(brief.phases.map(p => p.id)) || !unique(brief.landforms.map(p => p.id)) ||
      !unique(brief.journeys.map(p => p.id))) throw Error("WORLD_ARCHITECTURE_DUPLICATE_ID");
  for (const area of brief.landforms) {
    if (area.x + area.radius > spec.width || area.x - area.radius < 0 ||
        area.y + area.radius > spec.height || area.y - area.radius < 0)
      throw Error("WORLD_ARCHITECTURE_LANDFORM_OUTSIDE_MAP: " + area.id);
  }
  const descriptions = new Map(brief.routes.map(route => [routeKey(...route.between), route]));
  if (descriptions.size !== brief.routes.length) throw Error("WORLD_ARCHITECTURE_DUPLICATE_ROUTE");
  const routes = layout.routes.map((route, i) => {
    const id = routeKey(route.from, route.to);
    const authored = descriptions.get(id);
    descriptions.delete(id);
    return { id, index: i, from: route.from, to: route.to, width: route.width, points: route.points,
      length: rounded(length(route.points)), role: authored?.role ?? "service",
      reason: authored?.reason ?? null, risk: authored?.risk ?? null, reward: authored?.reward ?? null };
  });
  if (descriptions.size) throw Error("WORLD_ARCHITECTURE_UNKNOWN_ROUTE: " + [...descriptions.keys()].join(", "));
  const routeById = new Map(routes.map(route => [route.id, route]));
  const journeys = brief.journeys.map(journey => {
    if (!journey.requiredProfiles.every(profile => journey.profiles.includes(profile)))
      throw Error("WORLD_ARCHITECTURE_REQUIRED_PROFILE_NOT_TESTED: " + journey.id);
    for (const [id, p] of Object.entries(journey.checkpoints)) {
      known(id); playable(p);
      if (![journey, ...journey.alternatives].some(option => option.via.includes(id)))
        throw Error("WORLD_ARCHITECTURE_UNUSED_CHECKPOINT: " + id);
    }
    const options = [journey, ...journey.alternatives].map(({ title, via }) => {
      via.forEach(known);
      if (via[0] !== journey.via[0] || via.at(-1) !== journey.via.at(-1))
        throw Error("WORLD_ARCHITECTURE_ALTERNATIVE_ENDPOINTS: " + title);
      const legs = via.slice(1).map((next, i) => {
        const route = routeById.get(routeKey(via[i], next));
        if (!route) throw Error("WORLD_ARCHITECTURE_JOURNEY_ROUTE_MISSING: " + via[i] + "/" + next);
        return route.index;
      });
      const usedRoutes = [...new Set(legs)].map(i => routes[i]);
      return { title, via, legs, stops: via.map(id => journey.checkpoints[id] ?? centers[id]),
        length: rounded(legs.reduce((sum, i) => sum + routes[i].length, 0)),
        risk: usedRoutes.some(route => route.risk === null) ? null :
          usedRoutes.reduce((sum, route) => sum + route.risk!, 0),
        rewards: [...new Set(usedRoutes.flatMap(route => route.reward ? [route.reward] : []))] };
    });
    return { id: journey.id, title: journey.title, required: journey.required, requiredProfiles: journey.requiredProfiles, profiles: journey.profiles, options };
  });
  return { version: 1 as const, seed: spec.seed, goal: brief.goal, phases: brief.phases, starts: spec.starts,
    objective: spec.objective, routes, journeys, landforms: brief.landforms, variation: brief.variation,
    sites: layout.zones.map(({ id, center }) => ({ id, center, ...brief.sites[id] })),
    reservations: Object.values(brief.sites).flatMap(site => site.actionArea ? [site.actionArea] : []) };
}

export type ResolvedArchitecture = NonNullable<ReturnType<typeof resolveArchitecture>>;
