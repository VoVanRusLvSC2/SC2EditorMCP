import { campaignCatalog } from "./campaignCatalog.js";
import { z } from "zod";
import type { Point2 } from "../terrain/types.js";
import type { WorldSpec } from "./plan.js";
import { baseCliffPolicy } from "./baseCliffs.js";
import { eastPerimeter } from "./eastPerimeter.js";

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const text = z.string().trim().min(1).max(300);

const point = z.object({ x: z.number().min(0).max(256), y: z.number().min(0).max(256) }).strict();
const area = point.extend({ radius: z.number().min(1).max(24) }).strict();
const role = z.enum(["main", "bypass", "return", "reward", "reinforcement", "service"]);
const movement = z.enum(["infantry", "vehicle", "column"]);
const courtSchema = z.object({
  id: key,
  site: key,
  footprint: key,
  purpose: text,
  minimumClearArea: z.number().positive().optional(),
  workplaces:z.array(z.object({id:key,group:key,approach:key}).strict()).min(1).max(12).optional(),
  finishes: z.array(z.object({
    material: key, purpose: text, minimumShare: z.number().gt(0).max(1),
  }).strict()).max(8).optional(),
  approaches: z.array(z.object({
    id: key,
    purpose: text,
    points: z.array(point).min(2).max(12),
    width: z.number().min(1.5).max(10),
    profiles: z.array(movement).min(1).max(3),
  }).strict()).min(1).max(16),
  stations: z.array(z.object({
    id: key,
    purpose: text,
    area,
    owner: z.number().int().min(1).max(15),
    minimum: z.number().int().min(1).max(48),
    catalogIds: z.array(key).min(1).max(20),
  }).strict()).max(12).default([]),
}).strict();
export const plannedScene = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{1,3}$/), phase: key, site: key,
  title: z.string().trim().min(1).max(64), at: point.optional(),
  role: z.enum(["start", "reward", "spawn", "attack", "nuke", "camera", "vision", "objective"]),
  condition: z.string().trim().min(1).max(260), effect: z.string().trim().min(1).max(260),
  presentation: z.enum(["once", "cinematic", "gameplay"]),
}).strict();
const baseScaleTarget = z.object({
  minimumArea: z.number().positive(),
  minimumWidth: z.number().positive(),
  minimumHeight: z.number().positive(),
  previousAssaultDistance: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  garrison: z.object({
    center: point.optional(),
    owner: z.number().int().min(1).max(15),
    within6: z.number().int().min(0),
    within10: z.number().int().min(0),
    within20: z.number().int().min(0),
  }).strict().refine(g => g.within6 <= g.within10 && g.within10 <= g.within20),
}).strict().refine(t => !t.previousAssaultDistance ||
  t.previousAssaultDistance[0] <= t.previousAssaultDistance[1]);
export { landscapeBrief as missionBrief } from "./landscapeSemantics.js";
export const missionArchitectureSchema = z.object({
  goal: text,
  referenceMode: campaignCatalog.optional(),
  placedMarkers: z.literal(true).optional(),
  exposureRepair:z.number().min(1).max(1.8).optional(),
  ambientRepair:z.number().min(1.05).max(1.35).optional(),
  phases: z.array(z.object({ id: key, goal: text, front: key,
    changes: z.array(text).max(8) }).strict()).min(1).max(12),
  sites: z.record(key, z.object({
    composition:z.object({rockFringe:z.object({rocks:z.number().int().positive(),plants:z.number().int().positive(),
        near:z.number().nonnegative(),median:z.number().nonnegative(),far:z.number().nonnegative()}).strict().optional(),surroundingsBasis:z.enum(["rockPass","grove","staffedCourt"]).optional(),fitRelief:z.literal(true).optional(),roadVerge:z.enum(["contact","trim"]).optional(),omitSpareLight:z.object({x:z.number().finite(),y:z.number().finite(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),landmarkFrame:z.literal("east28").optional(),interfaceFrame:z.literal("standard16x9").optional(),gameFrame:z.literal("east28").optional(),rampStudy:z.string().regex(/^[0-9a-f]{64}$/).optional(),frontage:z.literal(true).optional(),surroundings:z.enum(["woodland","buffer","service","settlement","pasture"]).optional(),surveyRevision:z.string().regex(/^[0-9a-f]{64}$/).optional(),role:z.string().max(32),source:text,revision:text,relationship:text,
      evidence:z.enum(["measured","author","unknown"]),family:text,requestedRatio:z.number().positive().optional(),
      observedRatio:z.number().positive().optional(),reason:text}).strict().optional(),
    title: text.optional(), purpose: text, action: text, actionArea: area.optional(), minimumClearCells: z.number().int().positive().optional(),
    view: z.object({ from: point, target: point, landmark: text, lighting: text }).strict().optional(),
    encounter: z.object({ entry: point, retreat: point, pressure: text }).strict().optional(),
    economy: z.object({ kind: z.enum(["mining", "salvage", "production"]), from: point, to: point }).strict().optional(),
    scene: z.object({ focus: text, support: z.array(text).max(8), contrast: text,
      actorCaps: z.record(key, z.number().int().min(0).max(100)).optional() }).strict().optional(),
  }).strict()),
  routes: z.array(z.object({ between: z.tuple([key, key]), role, reason: text,
    risk: z.number().int().min(0).max(3), reward: text.optional() }).strict()).max(96).default([]),
  forces: z.array(z.object({
    site: key,
    catalogId: key,
    owner: z.number().int().min(1).max(15),
    at: point,
  }).strict()).max(512).optional(),
  forceGroups: z.array(z.object({
    id: key,
    site: key,
    owner: z.number().int().min(0).max(15),
    position: area,
    space: key.optional(),
    station: key.optional(),
    buildingGap: z.number().min(0).max(4).optional(),
    resourceLine: z.literal(true).optional(),
    role: z.enum(["garrison", "checkpoint", "reserve", "economy"]),
    members: z.array(z.object({
      catalogId: key,
      count: z.number().int().min(1).max(24),
      radius: z.number().min(.35).max(4),
      stationary: z.boolean().default(false),
      plots: z.array(point).min(1).max(24).optional(),
      facingDegrees: z.number().min(0).lt(360).optional(),
    }).strict().refine(member => !member.plots || (member.stationary && member.plots.length === member.count),
      "Provide one plot per stationary member")).min(1).max(12),
  }).strict().refine(group => !group.resourceLine || (group.owner === 0 && group.role === "economy" &&
    group.members.some(member => /^(?:Rich)?MineralField/.test(member.catalogId)) &&
    group.members.every(member => member.stationary && !member.plots && /^(?:(?:Rich)?MineralField|.*Geyser)/.test(member.catalogId))),
  "Resource lines require unanchored neutral minerals and optional gas")).min(1).max(48).optional(),
  baseCliffs: baseCliffPolicy.optional(),
  eastPerimeter: eastPerimeter.optional(),
  localLights: z.array(z.object({
    actor: z.string().regex(/^LightOmni(?:Red|Blue|White|Green|Yellow|Purple|Cyan)(?:Large)?$/),
    at: point,
    heightAboveGround: z.number().min(0).max(8).default(0),
    purpose: text,
  }).strict()).min(1).max(40).optional(),
  playerColors: z.array(z.object({ player: z.number().int().min(1).max(15),
    color: z.number().int().min(1).max(15) }).strict()).min(1).max(15)
    .refine(rows => new Set(rows.map(row => row.player)).size === rows.length, "Duplicate player color").optional(),
  courts: z.array(courtSchema).min(1).max(16).optional(),
  scenes: z.array(plannedScene).min(1).max(15).optional(),
  actorJourney: z.object({ journey: key, title: z.string().trim().min(1).max(64),
    events: z.array(plannedScene.shape.id).min(2).max(12) }).strict().optional(),
  landforms: z.array(area.extend({ id: key, kind: z.enum(["water", "raised", "background"]), purpose: text }).strict()).max(48).default([]),
  detours: z.array(z.object({ id: key, purpose: text, from: point, to: point,
    shortcut: z.object({ min: point, max: point }).strict(),
    profiles: z.array(z.enum(["infantry", "vehicle", "column"])).min(1).max(3),
  }).strict()).max(12).default([]),
  journeys: z.array(z.object({ id: key, title: text,
    via: z.array(key).min(2).max(32), checkpoints: z.record(key, point).default({}),
    startRadius: z.number().min(.36).max(3).optional(),
    alternatives: z.array(z.object({ title: text, via: z.array(key).min(2).max(32) }).strict()).max(5).default([]),
    profiles: z.array(z.enum(["infantry", "vehicle", "column"])).min(1).max(3),
    profileRadii: z.object({
      infantry: z.number().min(.45).max(2.5).optional(),
      vehicle: z.number().min(.75).max(2.5).optional(),
      column: z.number().min(1.35).max(2.5).optional(),
    }).strict().optional(),
    routePolicy:z.enum(["primary","any","all"]).optional(),
    required: z.boolean().default(false),
    requiredProfiles: z.array(z.enum(["infantry", "vehicle", "column"])).max(3).default([]),
  }).strict()).max(12).default([]),
  firstLook: z.object({
    approach: z.array(key).min(1).max(3),
    advance: key,
    service: z.tuple([key, key]).optional(),
    sideRoutes: z.array(z.tuple([key, key])).max(3).optional(),
    serviceNote: z.string().trim().min(1).max(130).optional(),
    stops: z.array(z.object({
      site: key,
      footprint: key.optional(),
      scaleTarget: baseScaleTarget.optional(),
      kind: z.enum(["approach", "base", "assault", "exit", "bonus"]),
      title: z.string().trim().min(1).max(48),
    }).strict()).min(2).max(13),
  }).strict().optional(),
  variation: z.object({ fixed: z.array(text).min(1).max(12), variable: z.array(text).max(12) }).strict(),
}).strict();

export type MissionArchitecture = z.infer<typeof missionArchitectureSchema>;
export type OperationalCourt = z.infer<typeof courtSchema>;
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
  for (const { at } of brief.localLights ?? []) {
    if (at.x < 0 || at.x >= spec.width || at.y < 0 || at.y >= spec.height)
      throw Error("WORLD_LOCAL_LIGHT_OUTSIDE_MAP: " + at.x + "," + at.y);
  }
  for (const phase of brief.phases) known(phase.front);
  const scenes = brief.scenes?.map(scene => {
    known(scene.site);
    if (!brief.phases.some(phase => phase.id === scene.phase))
      throw Error("WORLD_ARCHITECTURE_UNKNOWN_SCENE_PHASE: " + scene.id);
    const area = brief.sites[scene.site]?.actionArea;
    const at = scene.at ?? (area ? { x: area.x, y: area.y } : centers[scene.site]);
    playable(at);
    return { ...scene, at };
  });
  if (scenes && !unique(scenes.map(scene => scene.id))) throw Error("WORLD_ARCHITECTURE_DUPLICATE_SCENE");
  const courts = brief.courts ?? [];
  const stations = courts.flatMap(court => court.stations.map(station => ({ ...station, site: court.site })));
  if (!unique(courts.map(court => court.id)) || !unique(stations.map(station => station.id)))
    throw Error("WORLD_ARCHITECTURE_DUPLICATE_COURT_OR_STATION");
  validateCourts(spec,brief,courts,known,playable);
  validateForceGroups(spec, brief, stations, known, playable);
  if (brief.forces) {
    for (const force of brief.forces) {
      known(force.site);
      playable(force.at);
    }
    if (!unique(brief.forces.map(({ at }) => at.x + "," + at.y)))
      throw Error("WORLD_ARCHITECTURE_DUPLICATE_FORCE_POSITION");
  }
  if (!unique(brief.phases.map(p => p.id)) || !unique(brief.landforms.map(p => p.id)) ||
      !unique(brief.journeys.map(p => p.id)) || !unique(brief.detours.map(p => p.id))) throw Error("WORLD_ARCHITECTURE_DUPLICATE_ID");
  for (const { id, from, to, shortcut: { min, max }, profiles } of brief.detours) {
    playable(min); playable(max);
    const inside = (p: Point2) => p.x > min.x && p.x < max.x && p.y > min.y && p.y < max.y;
    if (!inside(from) || !inside(to) || (from.x === to.x && from.y === to.y) || !unique(profiles))
      throw Error("WORLD_ARCHITECTURE_INVALID_SHORTCUT: " + id);
  }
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
    if (Object.keys(journey.profileRadii ?? {}).some(profile =>
      !journey.profiles.some(active => active === profile)))
      throw Error("WORLD_ARCHITECTURE_UNUSED_PROFILE_RADIUS: " + journey.id);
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
    return { id: journey.id, title: journey.title, ...(journey.routePolicy && {routePolicy:journey.routePolicy}), required: journey.required, requiredProfiles: journey.requiredProfiles,
      profiles: journey.profiles, ...(journey.profileRadii && { profileRadii: journey.profileRadii }),
      ...(journey.startRadius !== undefined && {startRadius: journey.startRadius}), options };
  });
  const actorJourney = brief.actorJourney;
  if (actorJourney) {
    const journey = journeys.find(candidate => candidate.id === actorJourney.journey);
    let previous = -1;
    let lastSite: string | undefined;
    for (const event of actorJourney.events) {
      const scene = scenes?.find(item => item.id === event);
      const next = scene && lastSite === scene.site ? previous :
        journey?.options[0].via.findIndex((site, i) => i > previous && site === scene?.site) ?? -1;
      if (next < 0 || !unique(actorJourney.events)) throw Error("WORLD_ARCHITECTURE_ACTOR_SCENE_ORDER: " + event);
      previous = next;
      lastSite = scene?.site;
    }
  }
  if (brief.firstLook) {
    for (const id of [...brief.firstLook.approach, brief.firstLook.advance])
      if (!journeys.some(journey => journey.id === id)) throw Error("WORLD_ARCHITECTURE_UNKNOWN_OVERVIEW_JOURNEY: " + id);
    let hasPreviousAssault = false;
    for (const stop of brief.firstLook.stops) {
      known(stop.site);
      if (stop.scaleTarget?.garrison.center) playable(stop.scaleTarget.garrison.center);
      if (stop.footprint && !spec.siteContours?.some(contour => contour.id === stop.footprint && contour.zone === stop.site))
        throw Error("WORLD_ARCHITECTURE_UNKNOWN_OVERVIEW_FOOTPRINT: " + stop.footprint);
      if (stop.scaleTarget && (!stop.footprint || (stop.kind !== "base" && stop.kind !== "assault") ||
          (stop.scaleTarget.previousAssaultDistance && (stop.kind !== "assault" || !hasPreviousAssault))))
        throw Error("WORLD_ARCHITECTURE_INVALID_BASE_SCALE_TARGET: " + stop.site);
      if (stop.kind === "assault") hasPreviousAssault = true;
    }
    if (!unique(brief.firstLook.stops.map(stop => stop.site)))
      throw Error("WORLD_ARCHITECTURE_DUPLICATE_OVERVIEW_STOP");
    if ([...(brief.firstLook.sideRoutes ?? []), ...(brief.firstLook.service ? [brief.firstLook.service] : [])]
      .some(pair => !routeById.has(routeKey(...pair))))
      throw Error("WORLD_ARCHITECTURE_UNKNOWN_OVERVIEW_SERVICE_ROUTE");
  }
  return { version: 1 as const, seed: spec.seed, goal: brief.goal, phases: brief.phases, starts: spec.starts,
    ...(brief.forces && { forces: brief.forces }),
    ...(brief.forceGroups && { forceGroups: brief.forceGroups }),
    ...(brief.courts && { courts: brief.courts }),
    ...(scenes && { scenes }),
    ...(actorJourney && { actorJourney }),
    objective: spec.objective, routes, journeys, landforms: brief.landforms, variation: brief.variation,
    detours: brief.detours,
    sites: layout.zones.map(({ id, center }) => ({ id, center, ...brief.sites[id] })),
    reservations: Object.values(brief.sites).flatMap(site => site.actionArea ? [site.actionArea] : []) };
}

export type ResolvedArchitecture = NonNullable<ReturnType<typeof resolveArchitecture>>;

function validateCourts(spec:WorldSpec,brief:NonNullable<WorldSpec["architecture"]>,
 courts:NonNullable<typeof brief.courts>, known:(site:string)=>void, playable:(point:Point2,radius?:number)=>void){
  for (const court of courts) {
    known(court.site);
    if (!spec.siteContours?.some(contour => contour.id === court.footprint && contour.zone === court.site))
      throw Error("WORLD_ARCHITECTURE_UNKNOWN_COURT_FOOTPRINT: " + court.id + "/" + court.footprint);
    if(court.workplaces){
      if(!unique(court.workplaces.map(w=>w.id))||!unique(court.workplaces.map(w=>w.group)))throw Error("WORLD_COURT_DUPLICATE_WORKPLACE: "+court.id);
      for(const work of court.workplaces){
        const group=spec.zones.find(z=>z.id===court.site)?.decorGroups?.find(g=>g.id===work.group);
        if(!group||group.members.length!==1||group.members[0].count!==1||!court.approaches.some(a=>a.id===work.approach))
          throw Error("WORLD_COURT_WORKPLACE_REFERENCE: "+court.id+"/"+work.id);
      }
    }
    if (!unique(court.approaches.map(approach => approach.id)))
      throw Error("WORLD_ARCHITECTURE_DUPLICATE_COURT_APPROACH: " + court.id);
    if (court.finishes && (!unique(court.finishes.map(finish => finish.material)) ||
        court.finishes.reduce((sum, finish) => sum + finish.minimumShare, 0) > 1 + 1e-9))
      throw Error("WORLD_ARCHITECTURE_INVALID_COURT_FINISHES: " + court.id);
    for (const approach of court.approaches) {
      approach.points.forEach(at => playable(at));
      if (!unique(approach.profiles) || approach.points.slice(1).some((p, i) =>
        p.x === approach.points[i].x && p.y === approach.points[i].y))
        throw Error("WORLD_ARCHITECTURE_INVALID_COURT_APPROACH: " + court.id + "/" + approach.id);
    }
    for (const station of court.stations) {
      playable(station.area);
      if (!unique(station.catalogIds)) throw Error("WORLD_ARCHITECTURE_DUPLICATE_STATION_UNIT: " + station.id);
    }
  }
}

function validateForceGroups(
  spec: WorldSpec, brief: NonNullable<WorldSpec["architecture"]>,
  stations: Array<NonNullable<typeof brief.courts>[number]["stations"][number] & {site:string}>,
  known: (site:string)=>void, playable: (point:Point2,radius?:number)=>void,
) {
  if (brief.forceGroups) {
    if (!unique(brief.forceGroups.map(group => group.id)))
      throw Error("WORLD_ARCHITECTURE_DUPLICATE_FORCE_GROUP");
    const count = brief.forceGroups.reduce((total, group) =>
      total + group.members.reduce((size, member) => size + member.count, 0), brief.forces?.length ?? 0);
    if (count > 600) throw Error("WORLD_ARCHITECTURE_FORCE_LIMIT");
    const spacesBySite = new Map(spec.zones.map(zone => [zone.id, zone.facility?.spaces]));
    for (const group of brief.forceGroups) {
      known(group.site);
      playable(group.position);
      if (group.space && !spacesBySite.get(group.site)?.some(space => space.id === group.space))
        throw Error(`WORLD_ARCHITECTURE_UNKNOWN_FORCE_SPACE: ${group.site}/${group.space}`);
      if (group.station) {
        const station = stations.find(item => item.id === group.station);
        if (!station || station.site !== group.site || station.owner !== group.owner ||
            group.members.some(member => !station.catalogIds.includes(member.catalogId)))
          throw Error("WORLD_ARCHITECTURE_INVALID_FORCE_STATION: " + group.id + "/" + group.station);
      }
      for (const { plots, radius } of group.members) for (const plot of plots ?? []) {
        playable(plot, radius);
        if (Math.hypot(plot.x - group.position.x, plot.y - group.position.y) > group.position.radius)
          throw Error(`WORLD_ARCHITECTURE_PLOT_OUTSIDE_GROUP: ${group.id} at ${plot.x},${plot.y}`);
      }
    }
  }
}
