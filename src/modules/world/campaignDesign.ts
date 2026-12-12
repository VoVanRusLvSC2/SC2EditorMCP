import { sceneRole } from "./sceneEvidence.js";
import { z } from "zod/v4";
import type { Point2 } from "../terrain/types.js";
import { areaDistance, gridAreaRows, polylineDistance } from "../../core/geometry.js";
import { worldId, worldSize, worldSpec, seedFor } from "./plan.js";
import { routeKey, missionArchitectureSchema } from "./missionArchitecture.js";
import { sectors } from "./sectors.js";
import { measuredFacing } from "./facings.js";
import { roadFlank, roadFlankContour } from "./roadRelief.js";
import { missionSideObjectiveSchema, missionWaveSchema } from "../../mission-sdk.js";

const phrase = z.string().trim().min(1).max(170);
const title = z.string().trim().min(1).max(48);
const coord = z.tuple([z.number().finite(), z.number().finite()]);
const zone = worldSpec.shape.zones.element.shape;
const force = missionArchitectureSchema.shape.forceGroups.unwrap().element.shape;
const road = worldSpec.shape.connections.element.shape;
const movement = z.enum(["infantry", "vehicle", "column"]);
const member = z
  .object({ ...force.members.element.shape, plots: z.array(coord).min(1).max(24).optional() })
  .strict();
const group = z
  .object({
    id: worldId,
    purpose: phrase,
    at: coord,
    owner: force.owner,
    role: force.role,
    radius: z.number().min(1).max(24),
    members: z.array(member).min(1).max(12),
    resourceLine: force.resourceLine,
  })
  .strict();
const yard = z
  .object({
    width: z.number().min(10).max(52),
    depth: z.number().min(10).max(48),
    floor: worldId,
    form: z.enum(["apron", "dogleg", "fork"]).default("apron"),
    outline: z.array(coord).min(3).max(32).optional(),
    aisle: z.number().min(3).max(10).default(5),
    clearArea: z.number().positive().optional(),
    workplaces: missionArchitectureSchema.shape.courts.unwrap().element.shape.workplaces,
    floorShare: z.number().gt(0).max(1).optional(),
  })
  .strict();
const site = z
  .object({
    id: worldId,
    title,
    purpose: phrase,
    trace: phrase,
    operationRole: z.enum(["approach", "base", "assault", "exit"]).optional(),
    at: z.union([coord, z.enum(sectorsKeys())]),
    biome: zone.biome,
    tileSet: worldId.optional(),
    landform: zone.landform,
    relief: zone.relief.optional(),
    material: zone.materials,
    dressing: z
      .object({
        actors: z.array(worldId).min(1).max(128),
        density: zone.density,
        clusters: z
          .array(z.object({ at: coord, radius: z.number().min(4).max(24) }).strict())
          .min(1)
          .max(12),
      })
      .strict()
      .optional(),
    surfaces: zone.landscapeScene.unwrap().shape.surfaces,
    landmark: zone.landmark,
    decor: zone.decorGroups,
    facility: zone.facility,
    artRole: zone.artRole,
    viewLight: phrase.optional(),
    lights: z.array(missionArchitectureSchema.shape.localLights.unwrap().element
      .extend({ at: coord })).min(1).max(4).optional(),
    yard: yard.optional(),
    groups: z.array(group).max(12).default([]),
  })
  .strict();
function sectorsKeys(): [keyof typeof sectors, ...(keyof typeof sectors)[]] {
  return Object.keys(sectors) as [keyof typeof sectors, ...(keyof typeof sectors)[]];
}
const task = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("reach") }).strict(),
  z.object({
    kind: z.literal("hold"), seconds: z.number().int().min(2).max(600),
    waves: z.array(missionWaveSchema).min(1).max(3).optional(),
  }).strict(),
  z.object({ kind: z.literal("clear"), group: worldId }).strict(),
  z.object({ kind: z.literal("escort"), group: worldId }).strict(),
]);
const beat = z
  .object({
    id: worldId,
    title,
    site: worldId,
    through: z.array(worldId).max(16).default([]),
    task,
    why: phrase,
    outcome: phrase,
    risk: z.number().int().min(0).max(3).default(1),
    radius: z.number().min(1).max(12).default(4),
    width: road.width.optional(),
  })
  .strict();
const link = z
  .object({
    from: worldId,
    to: worldId,
    why: phrase,
    bends: z.array(coord).max(8).optional(),
    flanks: z.array(roadFlank).max(4).optional(),
    width: road.width.optional(),
    kind: road.kind.default("road"),
    pavement: road.pavement,
    role: missionArchitectureSchema.shape.routes.unwrap().element.shape.role.default("main"),
    risk: z.number().int().min(0).max(3).default(0),
    reward: phrase.optional(),
  })
  .strict();
export const campaignDesign = z
  .object({
    version: z.literal(1),
    name: worldSpec.shape.name,
    goal: phrase,
    compositionSearch: z.object({
      mode:z.enum(["fast","explore"]).default("explore"),
      inferSurroundings:z.literal(true).optional(),
      attempts:z.number().int().min(1).max(16).default(6),
      budgetMs:z.number().int().positive().max(3600000).optional(),
      eventStudy:z.string().regex(/^[a-z0-9_]{1,48}$/).optional(),
      concepts:z.number().int().min(1).max(3).optional(),
      previousPlanIds:z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(32).optional(),
      minimumDifference:z.number().min(.01).max(1).optional(),
      optionalLinks:z.array(link).max(4).optional(),
      excludeStructures:z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(512).optional(),
      sites:z.record(worldId,z.object({
        role:sceneRole, surroundings:z.enum(["woodland","buffer","service","settlement","pasture"]).optional(),
        vary:z.array(z.enum(["form","proportions","clusters","approach","stations","landform","frontage","landmark","landmarkSide"])).max(9).default([])
          .refine(v=>!v.includes("landmarkSide")||v.includes("landmark"),"landmarkSide requires landmark freedom"),
        reference:z.object({mission:z.string().regex(/^[a-z0-9_]{1,48}$/),revision:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),
        rule:z.object({source:phrase,revision:z.string().regex(/^[a-f0-9]{64}$/),
          widthDepthRatio:z.number().min(.4).max(2.5),required:z.boolean().default(false)}).strict().optional(),
      }).strict()),
    }).strict().optional(),
    size: z.tuple([worldSize, worldSize]),
    tileSet: worldId,
    material: zone.materials,
    mainPavement: road.pavement,
    facings: worldSpec.shape.missionPack.unwrap().shape.facings.default([]),
    start: worldId,
    lead: worldId.optional(),
    sites: z.array(site).min(2).max(16),
    beats: z.array(beat).min(1).max(9),
    sideObjectives: z.array(missionSideObjectiveSchema.omit({zone: true}).extend({
      site: worldId,
      through: z.array(worldId).max(4).default([]),
      reward: phrase,
    })).max(3).default([]),
    roads: z.array(link).max(48).default([]),
    profiles: z.array(movement).min(1).max(3).default(["infantry"]),
    bounds: worldSpec.shape.playableBounds,
    dependencies: worldSpec.shape.dependencies,
    terrain: worldSpec.shape.siteContours,
    pools: worldSpec.shape.pools,
    reliefDressing: worldSpec.shape.reliefDressing,
    baseCliffs: missionArchitectureSchema.shape.baseCliffs,
    decorBudget: worldSpec.shape.decorBudget,
    playerColors: missionArchitectureSchema.shape.playerColors,
  })
  .strict();
export type CampaignDesign = z.output<typeof campaignDesign>;
type Spec = z.input<typeof worldSpec>;
type Architecture = z.input<typeof missionArchitectureSchema>;
type XY = [number, number];
const point = ([x, y]: XY): Point2 => ({ x, y });
const towards = (from: Point2, to: Point2) => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!length) throw Error("CAMPAIGN_ZERO_LENGTH_APPROACH");
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
};
const yardOutlines: Record<z.output<typeof yard>["form"], XY[]> = {
  apron: [
    [-0.7, -1],
    [0.72, -1],
    [1, -0.68],
    [1, 0.62],
    [0.64, 1],
    [-0.65, 1],
    [-1, 0.68],
    [-1, -0.7],
  ],
  dogleg: [
    [-0.8, -1],
    [0.45, -1],
    [0.72, -0.72],
    [0.72, -0.12],
    [1, 0.12],
    [1, 0.8],
    [0.78, 1],
    [-0.67, 1],
    [-1, 0.64],
    [-1, -0.73],
  ],
  fork: [
    [-0.68, -1],
    [0.67, -1],
    [1, -0.61],
    [1, 0.76],
    [0.75, 1],
    [0.31, 1],
    [0.15, 0.62],
    [-0.22, 0.62],
    [-0.41, 1],
    [-0.75, 1],
    [-1, 0.66],
    [-1, -0.69],
  ],
};

/** Lower a single authored mission into the same editable, hash-pinned WorldSpec used by the map writer. */
export function compileCampaignDesign(design: CampaignDesign, seed: number): Spec {
  const [width, height] = design.size;
  const bounds = design.bounds ?? { left: 0, bottom: 0, right: width, top: height };
  const positions = new Map<string, Point2>();
  const sitesById = new Map(design.sites.map((s) => [s.id, s]));
  if (sitesById.size !== design.sites.length) throw Error("CAMPAIGN_DUPLICATE_SITE");
  if (new Set(design.beats.map((b) => b.id)).size !== design.beats.length)
    throw Error("CAMPAIGN_DUPLICATE_BEAT");
  const center = (id: string) => {
    const p = positions.get(id);
    if (!p) throw Error("CAMPAIGN_UNKNOWN_SITE: " + id);
    return p;
  };
  // Pinned sites have priority. Relative sites fit into their requested sector on this seed.
  for (const s of [...design.sites].sort(
    (a, b) => Number(typeof a.at === "string") - Number(typeof b.at === "string"),
  )) {
    const candidate = (i: number): Point2 => {
      if (typeof s.at !== "string") return point(s.at);
      const [x, y] = sectors[s.at];
      const drift = (axis: string, span: number) => {
        const range = Math.max(2, Math.floor(span * 0.085));
        return ((seedFor(seed, s.id + "/" + i + "/" + axis) >>> 0) % (2 * range + 1)) - range;
      };
      return {
        x: Math.round(bounds.left + x * (bounds.right - bounds.left)) + drift("x", width),
        y: Math.round(bounds.bottom + y * (bounds.top - bounds.bottom)) + drift("y", height),
      };
    };
    const radius = (s: CampaignDesign["sites"][number]) =>
      s.yard?.outline
        ? Math.max(...s.yard.outline.map(([x, y]) => Math.hypot(x, y)))
        : s.yard
          ? Math.hypot(s.yard.width, s.yard.depth) / 2
          : 3;
    const margin = typeof s.at === "string" && s.yard ? Math.ceil(radius(s)) : 0;
    const free = (p: Point2) =>
      Number.isInteger(p.x) &&
      Number.isInteger(p.y) &&
      p.x >= 10 &&
      p.x <= width - 10 &&
      p.y >= 10 &&
      p.y <= height - 10 &&
      p.x >= bounds.left + margin &&
      p.x < bounds.right - margin &&
      p.y >= bounds.bottom + margin &&
      p.y < bounds.top - margin &&
      [...positions].every(
        ([id, q]) => Math.hypot(p.x - q.x, p.y - q.y) > radius(s) + radius(sitesById.get(id)!),
      );
    let at = candidate(0);
    for (let i = 1; typeof s.at === "string" && !free(at) && i < 64; i++) at = candidate(i);
    if (!free(at)) throw Error("CAMPAIGN_SITE_DOES_NOT_FIT: " + s.id);
    positions.set(s.id, at);
  }
  center(design.start);
  const roads = new Map<string, z.output<typeof link>>();
  function addRoad(r: z.output<typeof link>) {
    center(r.from);
    center(r.to);
    const key = routeKey(r.from, r.to);
    if (r.from === r.to || roads.has(key)) throw Error("CAMPAIGN_DUPLICATE_OR_LOOP_ROAD: " + key);
    roads.set(key, r);
  }
  design.roads.forEach(addRoad);
  const march = [design.start];
  const arrivals = new Map<string, Map<string, { points: Point2[]; why: string }>>();
  function arrival(from: string, to: string) {
    const r = roads.get(routeKey(from, to))!;
    const bends = (r.bends ?? []).map(point);
    if (r.from !== from) bends.reverse();
    function register(site: string, neighbor: string, points: Point2[]) {
      const links = arrivals.get(site) ?? new Map();
      links.set(neighbor, { points, why: r.why });
      arrivals.set(site, links);
    }
    register(from, to, [...bends, center(to)]);
    register(to, from, [...bends.reverse(), center(from)]);
  }
  const legs = design.beats.map((b) => {
    const stops = [march.at(-1)!, ...b.through, b.site];
    stops.forEach(center);
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1],
        to = stops[i];
      if (from === to && stops.length === 2) continue;
      if (!roads.has(routeKey(from, to)))
        addRoad({ from, to, why: b.why, risk: b.risk, kind: "road", role: "main" });
      arrival(from, to);
      march.push(to);
    }
    return stops;
  });
  const sideLegs = design.sideObjectives.map(objective => {
    const activation = objective.after && design.beats.find(b => b.id === objective.after);
    if (objective.after && (!activation || activation === design.beats.at(-1)))
      throw Error("CAMPAIGN_SIDE_OBJECTIVE_ACTIVATION: " + objective.id);
    const stops = [activation ? activation.site : design.start, ...objective.through, objective.site];
    if (new Set(stops).size !== stops.length)
      throw Error("CAMPAIGN_SIDE_OBJECTIVE_LOOP: " + objective.id);
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1], to = stops[i];
      if (!roads.has(routeKey(from, to))) addRoad({ from, to, kind: "road", role: "reward", risk: 0,
        why: objective.title, reward: objective.reward });
    }
    return stops;
  });
  const attackWaves = design.beats.flatMap(beat => beat.task.kind === "hold" ?
    (beat.task.waves ?? []).map(wave => ({wave, beat, stops: [wave.from, ...wave.through, beat.site]})) : []);
  if (attackWaves.length > 3) throw Error("CAMPAIGN_TOO_MANY_WAVES");
  for (const {wave, stops} of attackWaves) {
    if (new Set(stops).size !== stops.length) throw Error("CAMPAIGN_WAVE_ROUTE_LOOP: " + wave.id);
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1], to = stops[i];
      if (!roads.has(routeKey(from, to))) addRoad({ from, to, kind: "road", role: "reinforcement",
        width: wave.profile === "vehicle" ? 5 : 4, risk: 2, why: wave.title });
    }
  }
  for (const r of roads.values()) arrival(r.from, r.to);
  if (march.length < 2 || march.at(-1) === design.start)
    throw Error("CAMPAIGN_NEEDS_DISTINCT_FINAL_SITE");
  const sites: Architecture["sites"] = Object.create(null);
  const contours: NonNullable<Spec["siteContours"]> = [...(design.terrain ?? [])];
  const flankContours = [];
  for (const road of roads.values()) {
    if (!road.flanks?.length) continue;
    const path = [center(road.from), ...(road.bends ?? []).map(point), center(road.to)];
    const width = road.width ?? (road.role === "main" ? 6 : 4);
    const key = routeKey(road.from, road.to);
    const reserved = legs.reduce((w, stops, i) => stops.some((s, j) => j > 0 && routeKey(stops[j - 1], s) === key)
      ? Math.max(w, design.beats[i].width ?? 4) : w, width);
    for (const flank of road.flanks) flankContours.push(roadFlankContour(road.from, path, reserved, flank));
  }
  const courts: NonNullable<Architecture["courts"]> = [];
  const groups: NonNullable<Architecture["forceGroups"]> = [];
  const lights: NonNullable<Architecture["localLights"]> = [];
  const zones: Spec["zones"] = [];
  for (const s of design.sites) {
    const at = center(s.id);
    if (
      s.landmark?.faceZone &&
      !measuredFacing(s.landmark.actor, s.landmark.variation ?? 0, design.facings)
    )
      throw Error("WORLD_LANDMARK_FACING_UNRESOLVED: " + s.landmark.actor);
    const entrances = [...(arrivals.get(s.id)?.values() ?? [])];
    const near = entrances[0]?.points.find((p) => p.x !== at.x || p.y !== at.y);
    if (!near) throw Error("CAMPAIGN_UNUSED_SITE: " + s.id);
    const forward = towards(near, at);
    const local = ([u, v]: XY): Point2 => ({
      x: Math.round(100 * (at.x + forward.y * u + forward.x * v)) / 100,
      y: Math.round(100 * (at.y - forward.x * u + forward.y * v)) / 100,
    });
    const stage = design.beats.find((b) => b.site === s.id);
    for (const light of s.lights ?? []) lights.push({...light, at: local(light.at)});
    const secondary = design.sideObjectives.find(objective => objective.site === s.id);
    const y = s.yard;
    const localApproach = local([
      0,
      -Math.min(Math.hypot(at.x - near.x, at.y - near.y), (y?.depth ?? 12) / 2 + 5),
    ]);
    sites[s.id] = {
      title: s.title,
      purpose: s.purpose,
      action: stage?.title ?? secondary?.title ?? s.purpose,
      ...((stage || secondary) && {
        actionArea: {
          ...at,
          radius: Math.max(...[...design.beats, ...design.sideObjectives].filter(b => b.site === s.id).map(b => b.radius)),
        },
      }),
      view: {
        from: localApproach,
        target: s.landmark ? { x: at.x + s.landmark.offset.x, y: at.y + s.landmark.offset.y } : at,
        landmark: s.trace,
        lighting: s.viewLight ?? "Use the local terrain lighting.",
      },
      scene: {
        focus: s.trace,
        support: s.groups.map((g) => g.purpose).slice(0, 8),
        contrast: s.purpose,
      },
    };
    const stationRows: NonNullable<Architecture["courts"]>[number]["stations"] = [];
    for (const g of s.groups) {
      const bounded = y && g.owner > 0;
      const position = { ...local(g.at), radius: g.radius };
      const members = g.members.map((m) => ({ ...m, plots: m.plots?.map(local) }));
      groups.push({
        id: g.id,
        site: s.id,
        owner: g.owner,
        role: g.role,
        members,
        position,
        ...(g.resourceLine && { resourceLine: true }),
        ...(bounded && { station: g.id }),
      });
      if (bounded)
        stationRows.push({
          id: g.id,
          purpose: g.purpose,
          area: position,
          owner: g.owner,
          minimum: members.reduce((n, m) => n + m.count, 0),
          catalogIds: [...new Set(members.map((m) => m.catalogId))],
        });
    }
    if (y) {
      const points = (
        y.outline ??
        yardOutlines[y.form].map(([u, v]): XY => [(u * y.width) / 2, (v * y.depth) / 2])
      )
        .map(local)
        .map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }));
      const polygon = { type: "polygon" as const, points };
      if (
        areaDistance(polygon, at) <= 0 ||
        points.some(
          (p) =>
            p.x < bounds.left || p.x >= bounds.right || p.y < bounds.bottom || p.y >= bounds.top,
        )
      )
        throw Error("CAMPAIGN_COURT_OUTSIDE_PLAYABLE_OR_CENTER: " + s.id);
      contours.push({ id: s.id, zone: s.id, purpose: s.purpose, material: y.floor, points });
      // Follow the physical road back past the rim, keeping bends that fall inside the court.
      const approaches: NonNullable<Architecture["courts"]>[number]["approaches"] = [];
      for (const entrance of entrances) {
        const approach = [at];
        let outside = false;
        for (const end of entrance.points) {
          const start = approach.at(-1)!;
          const samples = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y));
          for (let step = 1; step <= samples; step++) {
            const t = step / samples;
            const p = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
            if (areaDistance(polygon, p) <= -y.aisle / 2) {
              approach.push(p);
              outside = true;
              break;
            }
          }
          if (outside) break;
          if (samples > 0) approach.push(end);
        }
        if (!outside) throw Error("CAMPAIGN_ROAD_NEVER_LEAVES_COURT: " + s.id);
        approach.reverse();
        if (
          !approaches.some(
            (gate) =>
              Math.hypot(gate.points[0].x - approach[0].x, gate.points[0].y - approach[0].y) <= 1 &&
              gate.points.every((p) => polylineDistance(p, approach) <= 1) &&
              approach.every((p) => polylineDistance(p, gate.points) <= 1),
          )
        ) {
          approaches.push({
            id: approaches.length ? "Gate" + (approaches.length + 1) : "Gate",
            purpose: approaches.length ? entrance.why : sites[s.id].action,
            points: approach,
            width: y.aisle,
            profiles: design.profiles,
          });
        }
      }
      sites[s.id].view!.from = approaches[0].points[0];
      courts.push({
        id: s.id,
        site: s.id,
        footprint: s.id,
        purpose: s.purpose,
        minimumClearArea: y.clearArea,
        ...(y.workplaces&&{workplaces:y.workplaces}),
        ...(y.floorShare && {
          finishes: [{ material: y.floor, purpose: s.purpose, minimumShare: y.floorShare }],
        }),
        approaches,
        stations: stationRows,
      });
    }
    zones.push({
      id: s.id,
      biome: s.biome,
      tileSet: s.tileSet ?? design.tileSet,
      anchor: { x: (at.x - 10) / (width - 20), y: (at.y - 10) / (height - 20) },
      relief: s.relief,
      landform: s.landform,
      materials:
        (!s.tileSet || s.tileSet === design.tileSet) && design.material
          ? { ...design.material, ...s.material }
          : s.material,
      ...(s.dressing && {
        actors: s.dressing.actors,
        density: s.dressing.density,
        composition: {
          pockets: s.dressing.clusters.map((cluster) => {
            const p = local(cluster.at);
            return { center: { x: Math.round(p.x), y: Math.round(p.y) }, radius: cluster.radius };
          }),
        },
      }),
      landmark: s.landmark,
      decorGroups: s.decor,
      facility: s.facility,
      artRole: s.artRole,
      landscapeScene: {
        purpose: s.purpose,
        trace: s.trace,
        surfaces: s.surfaces,
        clueGroups: s.decor?.map((g) => g.id),
      },
    });
  }
  for (const flank of flankContours) {
    if (flank.points.some(p => p.x < 4 || p.y < 4 || p.x > width - 4 || p.y > height - 4))
      throw Error("CAMPAIGN_RELIEF_OUTSIDE_MAP: " + flank.id);
    const area = { type: "polygon" as const, points: flank.points };
    for (const row of gridAreaRows(area, 2)) for (let x = row.minX + 1; x < row.maxX; x += 2) {
      const p = { x, y: row.minY + 1 };
      const overlap = contours.find(c => areaDistance({ type: "polygon", points: c.points }, p) >= 0);
      if (overlap) throw Error("CAMPAIGN_RELIEF_OVERLAP: " + flank.id + "/" + overlap.id);
      const station = groups.find(g => g.position && Math.hypot(g.position.x - x, g.position.y - p.y) <= g.position.radius);
      if (station) throw Error("CAMPAIGN_RELIEF_OCCUPIED: " + flank.id + "/" + station.id);
    }
    contours.push(flank);
  }
  const scenes = design.beats.map((b, i) => ({
    id: String(i + 1),
    phase: b.id,
    site: b.site,
    title: b.title,
    role: "objective" as const,
    presentation: "gameplay" as const,
    condition:
      b.task.kind === "clear"
        ? "Clear " + b.task.group + " and reach the site."
        : b.task.kind === "hold"
          ? "Hold the site for " + b.task.seconds + " consecutive game seconds."
          : b.task.kind === "escort"
            ? "Deliver " + b.task.group + " along " +
              (legs[i].join(" → ").length <= 135 ? legs[i].join(" → ") : (legs[i].length - 1) + " road segments") +
              ". Loss of the escort ends the mission."
            : "Reach the site.",
    effect: b.outcome,
  }));
  const firstLeg = legs.find((leg) => leg[0] !== leg.at(-1))!;
  const firstEnd = firstLeg.length - 1,
    rest = march.slice(firstEnd);
  const journey = (id: string, title: string, via: string[]) => ({
    id,
    title,
    via,
    profiles: design.profiles,
    required: true,
  });
  const journeys = [journey("Operation", design.goal, march)];
  if (rest.length > 1)
    journeys.push(
      journey("Arrival", design.beats[legs.indexOf(firstLeg)].title, firstLeg),
      journey("Advance", design.name, rest),
    );
  const orderedStops = [
    ...new Set([
      design.start,
      ...design.beats.map((b) => b.site),
      ...design.sites.filter((s) => s.operationRole).map((s) => s.id),
      ...design.sideObjectives.map(objective => objective.site),
    ]),
  ];
  const architecture: Architecture = {
    goal: design.goal,
    sites,
    scenes: [...scenes, ...design.sideObjectives.map((objective, i) => ({
      id: "B" + (i + 1),
      phase: objective.after ?? design.beats[0].id,
      site: objective.site,
      title: objective.title,
      role: "reward" as const,
      presentation: "once" as const,
      condition: objective.description,
      effect: objective.reward,
    })), ...attackWaves.map(({wave, beat}, i) => ({
      id: "W" + (i + 1), phase: beat.id, site: wave.from, title: wave.title,
      role: "attack" as const, presentation: "once" as const,
      condition: "After " + wave.afterSeconds + " consecutive seconds at " + beat.site,
      effect: wave.units.reduce((n, unit) => n + unit.count, 0) + " hostile units move to " + beat.site,
    }))],
    journeys: [...journeys, ...sideLegs.map((stops, i) => ({
      ...journey("Side" + (i + 1), design.sideObjectives[i].title, stops),
      profiles: ["infantry" as const],
    })), ...attackWaves.map(({wave, stops}, i) => ({
      ...journey("Wave" + (i + 1), wave.title, stops), profiles: [wave.profile],
      startRadius: .75,
      ...(wave.minimumPassage !== undefined && { profileRadii: { [wave.profile]: wave.minimumPassage / 2 } }),
    }))],
    ...(scenes.length > 1 && {
      actorJourney: {
        journey: "Operation",
        title: design.name.slice(0, 64),
        events: scenes.map((s) => s.id),
      },
    }),
    phases: design.beats.map((b) => ({
      id: b.id,
      goal: b.title,
      front: b.site,
      changes: [b.outcome],
    })),
    routes: [...roads.values()].map((r) => ({
      between: [r.from, r.to],
      role: r.role,
      reason: r.why,
      risk: r.risk,
      reward: r.reward,
    })),
    firstLook: {
      approach: [rest.length > 1 ? "Arrival" : "Operation"],
      advance: rest.length > 1 ? "Advance" : "Operation",
      ...(sideLegs.length ? {
        sideRoutes: sideLegs.map(stops => [stops.at(-2)!, stops.at(-1)!] as [string, string]),
      } : {}),
      stops: orderedStops.map((id, i) => ({
        site: id,
        title: sites[id].title!,
        kind:
          sitesById.get(id)?.operationRole ??
          (i === 0 ? "approach" : id === march.at(-1) ? "exit" :
            design.beats.some(beat => beat.site === id) ? "assault" : "bonus"),
        ...(courts.some((c) => c.id === id) && { footprint: id }),
      })),
    },
    variation: {
      fixed: [design.goal],
      variable: ["Seeded site fitting and environmental dressing."],
    },
    ...(groups.length && { forceGroups: groups }),
    ...(lights.length && {localLights: lights}),
    ...(courts.length && { courts }),
    playerColors: design.playerColors,
    baseCliffs:
      design.baseCliffs ??
      (groups.some((g) =>
        g.members.some((m) =>
          ["CommandCenter", "PlanetaryFortress", "OrbitalCommand"].includes(m.catalogId),
        ),
      )
        ? { sites: {} }
        : undefined),
  };
  return {
    version: 1,
    name: design.name,
    width,
    height,
    seed,
    mode: "mission",
    landscape: "campaign",
    architecture,
    zones,
    starts: [design.start],
    objective: march.at(-1),
    missionLead: design.lead,
    ...(design.sideObjectives.length ? {sideObjectives: design.sideObjectives.map(
      ({site, id, after, title, description, radius, rescueGroup}) =>
        ({zone: site, id, after, title, description, radius, rescueGroup}))} : {}),
    playableBounds: bounds,
    dependencies: design.dependencies,
    siteContours: contours.length ? contours : undefined,
    pools: design.pools,
    reliefDressing: design.reliefDressing,
    decorBudget: design.decorBudget,
    connections: [...roads.values()].map((r) => ({
      from: r.from,
      to: r.to,
      kind: r.kind,
      width: r.width ?? (r.role === "main" ? 6 : 4),
      waypoints: r.bends?.map(point),
      pavement:
        r.pavement ??
        (r.kind === "road" &&
        r.role === "main" &&
        [r.from, r.to].every(
          (id) => (sitesById.get(id)?.tileSet ?? design.tileSet) === design.tileSet,
        )
          ? design.mainPavement
          : undefined),
    })),
    missionPack: {
      apiVersion: 1,
      id: "CampaignOperations",
      facings: design.facings,
      mechanics: design.beats.map((b) => ({
        id: b.id,
        seconds: b.task.kind === "hold" ? b.task.seconds : 1,
        radius: b.radius,
        approachWidth: b.width ?? 4,
      })),
    },
    stages: design.beats.map((b) => ({
      id: b.id,
      zone: b.site,
      mechanic: b.id,
      title: b.title,
      via: b.through,
      ...(b.task.kind === "clear" && { clearGroup: b.task.group }),
      ...(b.task.kind === "escort" && { escortGroup: b.task.group }),
      ...(b.task.kind === "hold" && b.task.waves && { waves: b.task.waves }),
    })),
  };
}
