import type { DecorModel, DecorPalette } from "../placement/decorPalette.js";
import { measuredFootprintsIntersect } from "../placement/groupClearance.js";
import { areaDistance, segmentDistance } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import type { planDefenseLayout } from "./defenseLayout.js";
import { routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import { riverDepth, type Structures } from "./structures.js";
import { regionalObjectivePad, regionalObjectiveSite } from "./regionalObjective.js";
import { farmClearance } from "./agriaPlanting.js";
import { poolOverlaps } from "./campaignPools.js";

type Base = ReturnType<typeof planDefenseLayout>["bases"][number];
type Reservation = Point2 & { radius: number; passage?: true };
type Recipe = { role: string; slots: readonly (readonly string[])[]; scale: number; loose?: boolean; focal?: boolean };
type Request = Recipe & { near: Point2; heading: number; ramp?: boolean };

const unavailableActorErrors = new Set([
  "DECOR_SELECTOR_NOT_UNIQUE_OR_AVAILABLE",
  "DECOR_NOT_PLACEABLE_DOODAD",
  "DECOR_MODEL_FILE_UNRESOLVED",
  "DECOR_MODEL_ASSET_NOT_FOUND",
  "DECOR_VARIATION_OUT_OF_RANGE",
  "DECOR_RANDOM_MODEL_SCALE_REQUIRES_EXPLICIT_FIXED_MODEL",
]);

const fieldStores = {
  role: "field_stores", scale: .94, slots: [["BraxisAlphaBarrels", "WaterTankTall"],
    ["Crate"], ["Crate"], ["Floodlight", "LandingLights"]],
};
const irrigation = {
  role: "irrigation_service", scale: .92, slots: [["PipesStack", "PipesSmallLong"],
    ["Crate", "BraxisAlphaBarrels"], ["WaterTankTall", "BraxisAlphaBarrels"]],
};
const loadingBay = {
  role: "loading_bay", scale: .96, slots: [["BraxisAlphaBarrels", "SupplyTanks"],
    ["Crate"], ["Crate"], ["SpacePlatformCautionLights"]],
};
const pipeService = {
  role: "pipe_service", scale: .95, slots: [["PipesSmallLong", "PipesStack"],
    ["BraxisAlphaBarrels", "Crate"], ["SupplyTanks", "WaterTankTall"]],
};
const checkpoint = {
  role: "ramp_checkpoint", scale: .91, slots: [["SpacePlatformBarrier", "NewFolsomSandbags"],
    ["SpacePlatformCautionLights", "LandingLights"], ["BraxisAlphaBarrels", "Crate"]],
};
const shelter = {
  role: "wooded_shelter", scale: .87, loose: true, slots: [["AgriaUnderbrush", "AgriaTree"],
    ["AgriaFoliage", "Vines"], ["Rock", "RockLarge"]],
};
const forestRim = {
  role: "forest_rim", scale: .92, loose: true, slots: [["RockLarge", "Rock"],
    ["AgriaUnderbrush", "AgriaFoliage"], ["Vines", "AgriaFoliage"]],
};
const volcanicSpur = {
  role: "volcanic_spur", scale: .87, loose: true, slots: [["RedstoneRockSpiresNoBase", "RockLarge"],
    ["RedstonePlant", "CharBlisterEgg"], ["Rock", "BrokenGroundEdging"]],
};
const fracturedRim = {
  role: "fractured_rim", scale: .94, loose: true, slots: [["BrokenGroundEdging", "RockLarge"],
    ["RedstoneRockSpiresNoBase", "Rock"], ["RedstonePlant", "CharBlisterEgg"]],
};
const overtakenMachinery = {
  role: "overtaken_machinery", scale: .91, loose: true, slots: [["RooftopACCreeped", "MiningBotWrecked"],
    ["BrokenGroundEdging", "Rock"], ["RedstonePlant", "CharBlisterEgg"]],
};
const farmService = {
  role: "farm_service", scale: 1, focal: true, slots: [
    ["WindTurbine", "WaterTankTall"], ["WaterTankTall", "WaterTank"],
    ["PipesSmallLong", "PipesStack"], ["ColonistSupplies", "Crate"],
  ],
};
const pressureWorks = {
  role: "pressure_works", scale: 1, focal: true, slots: [
    ["SpacePlatformSignTowerLarge", "SupplyTanks"], ["SupplyTanks", "WaterTank"],
    ["PipesSmallLong", "PipesStack"], ["SpacePlatformCautionLights", "LandingLights"],
  ],
};
const fieldWorkshop: Recipe[] = [
  { role: "field_workshop", scale: 1, focal: true,
    slots: [["Garage"], ["WaterTankTall"], ["ColonistSupplies", "Crate"], ["ChainLinkFenceStraight", "PipesSmallLong"]] },
  { role: "field_workshop", scale: 1.14, focal: true,
    slots: [["WindTurbine"], ["WaterTankTall"], ["ColonistSupplies", "Crate"]] },
];
const oreTransfer: Recipe[] = [
  { role: "ore_transfer", scale: 1, focal: true,
    slots: [["MarSaraConveyorBelt"], ["MiningBot", "MiningBotWrecked"], ["Crate"], ["SpacePlatformCautionLights"]] },
  { role: "ore_transfer", scale: 1, focal: true,
    slots: [["MarSaraConveyorBelt"], ["Crate"], ["SpacePlatformCautionLights"]] },
  { role: "ore_transfer", scale: 1.06, focal: true,
    slots: [["MiningBot", "MiningBotWrecked"], ["SupplyTanks", "PipesSmallLong"], ["SpacePlatformCautionLights", "Crate"]] },
  { role: "ore_transfer", scale: 1.1, focal: true,
    slots: [["WaterTank"], ["MiningBot", "MiningBotWrecked"], ["PipesStack"], ["SpacePlatformCautionLights", "Crate"]] },
];
const compactOreTransfer: Recipe[] = [
  { role: "ore_transfer", scale: .9, focal: true,
    slots: [["MiningBotWrecked", "MiningBot"], ["Crate", "BraxisAlphaBarrels"], ["LandingLights", "SpacePlatformCautionLights"]] },
  { role: "ore_transfer", scale: .88, focal: true,
    slots: [["PipesStack", "PipesSmallLong"], ["Crate", "BraxisAlphaBarrels"], ["LandingLights", "SpacePlatformCautionLights"]] },
];

function facing(from: Point2, to: Point2) {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

function requests(site: Base, agria: boolean, seed: number): Request[] {
  if (site.faction === "terran") {
    const buildings = site.support.flatMap(({ id, position }) => {
      const recipe = id === "Barracks" ? (agria ? fieldStores : loadingBay) :
        id === "EngineeringBay" ? (agria ? irrigation : pipeService) : undefined;
      return recipe ? [{ ...recipe, near: position, heading: facing(site.center, position) }] : [];
    });
    return [...buildings, ...site.gates.map(gate => ({
      ...(agria ? { ...checkpoint, slots: [["NewFolsomSandbags"], ["LandingLights"], ["Crate"]] } : checkpoint),
      near: gate.top, heading: facing(gate.top, gate.landing) + Math.PI / 2, ramp: true,
    }))];
  }
  const dominant = site.zergBase === "stronghold" || site.zergBase === "relay";
  const industry = !agria && site.zergBase === "brood";
  const production = industry && site.support.find(unit => unit.id === "RoachWarren")?.position;
  const heading = facing(site.center, site.gates[0].top) + Math.PI + (seed & 1 ? .4 : -.4);
  const primary = agria ? (dominant ? forestRim : shelter) : industry ? overtakenMachinery :
    dominant ? fracturedRim : volcanicSpur;
  return [
    { ...primary, near: production || site.center, heading },
    ...(dominant ? [{ ...(agria ? shelter : volcanicSpur), near: site.center, heading: heading + Math.PI / 2 }] : []),
  ];
}

function worldPoint(origin: Point2, angle: number, x: number, y: number): Point2 {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: origin.x + x * cos - y * sin, y: origin.y + x * sin + y * cos };
}

async function resolveRecipe(recipe: Recipe, resolve: (id: string) => Promise<DecorModel | null>) {
  const members = [];
  for (const [index, candidates] of recipe.slots.entries()) {
    for (const id of candidates) {
      const model = await resolve(id);
      if (!model || (recipe.focal && members[0]?.id === model.actor.id)) continue;
      const { min, max } = model.measured.measurement.bounds;
      const span = Math.min(max[0] - min[0], max[1] - min[1]);
      if (!Number.isFinite(span) || span <= .01) continue;
      const fixedFootprint = model.footprint?.map(id => /^FootprintDoodad(\d{1,2})x(\d{1,2})$/i.exec(id))
        .find(match => match && Number(match[1]) > 0 && Number(match[2]) > 0);
      const pathing = fixedFootprint && { x: Number(fixedFootprint[1]) / 2, y: Number(fixedFootprint[2]) / 2 };
      members.push({ id: model.actor.id, min, max, pathing });
      break;
    }
    if (index === 0 && recipe.focal && !members.length) return [];
  }
  return members.length >= 3 ? members : [];
}

type Measured = Awaited<ReturnType<typeof resolveRecipe>>;

function placeMembers(models: Measured, request: Request, anchor: Point2, angle: number, seed: number,
  scale: number, compact: boolean,
) {
  const gap = request.loose ? .56 : .3;
  const widths = models.map(({ min, max }) => (max[0] - min[0]) * scale);
  const depths = models.map(({ min, max }) => (max[1] - min[1]) * scale);
  const rows = request.focal
    ? compact ? [[0], [1], models.slice(2).map((_, i) => i + 2)] : [[0], models.slice(1).map((_, i) => i + 1)] :
    compact ? [[0, 1], models.slice(2).map((_, i) => i + 2)] : [models.map((_, i) => i)];
  const rowDepths = rows.map(row => Math.max(...row.map(i => depths[i])));
  let y = -(rowDepths.reduce((sum, depth) => sum + depth, 0) + gap * (rows.length - 1)) / 2;
  return rows.flatMap((row, rowIndex) => {
    const rowDepth = rowDepths[rowIndex], across = y + rowDepth / 2;
    y += rowDepth + gap;
    let x = -(row.reduce((sum, i) => sum + widths[i], 0) + gap * (row.length - 1)) / 2;
    return row.map(index => {
      const { id, min, max, pathing } = models[index];
      const jitter = ((seed >>> (index * 5)) & 31) / 31 - .5;
      const center = worldPoint(anchor, angle, x + widths[index] / 2, across + (request.loose ? jitter * 1.3 : 0));
      x += widths[index] + gap;
      const rotation = angle + (request.loose ? jitter * .38 : 0);
      const minX = min[0] * scale, maxX = max[0] * scale, minY = min[1] * scale, maxY = max[1] * scale;
      const position = worldPoint(center, rotation, -(minX + maxX) / 2, -(minY + maxY) / 2);
      const corners = [minX, maxX].flatMap(x => [minY, maxY].map(y => worldPoint(position, rotation, x, y)));
      return { catalogId: id, scale, variation: 0, position, rotation, center, corners,
        halfWidth: widths[index] / 2, halfDepth: depths[index] / 2, pathing };
    });
  });
}

type Candidate = ReturnType<typeof placeMembers>[number];

function hitsReserved(member: Pick<Candidate, "center" | "rotation" | "halfWidth" | "halfDepth">, other: Reservation) {
  const { x, y } = worldPoint({ x: 0, y: 0 }, -member.rotation, other.x - member.center.x, other.y - member.center.y);
  return Math.hypot(Math.max(0, Math.abs(x) - member.halfWidth),
    Math.max(0, Math.abs(y) - member.halfDepth)) < other.radius + .2;
}

function terrainSamples(member: Pick<Candidate, "center" | "rotation" | "halfWidth" | "halfDepth" | "position">) {
  const { center, rotation, halfWidth, halfDepth } = member;
  const columns = Math.max(1, Math.ceil(halfWidth * 2)), rows = Math.max(1, Math.ceil(halfDepth * 2));
  const points = [member.position, center];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= columns; col++) {
      points.push(worldPoint(center, rotation, halfWidth * (2 * col / columns - 1),
        halfDepth * (2 * row / rows - 1)));
    }
  }
  return points;
}

function fixedPathingShape(member: Candidate) {
  if (!member.pathing) return;
  // The campaign conveyor's stock footprint remains aligned to the world grid
  // in game when its visible model is scaled or rotated.
  return { center: member.position, position: member.position, rotation: 0,
    halfWidth: member.pathing.x + .25, halfDepth: member.pathing.y + .25 };
}

const placementOf = ({ catalogId, position, rotation, scale, variation }: Candidate) =>
  ({ catalogId, position, rotation, scale, variation });

const reservationOf = (member: Candidate) =>
  ({ ...member.center, radius: Math.hypot(member.halfWidth, member.halfDepth) + .25 });

async function placeObjectiveLandmark(
  spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  resolve: (id: string) => Promise<DecorModel | null>, occupied: Reservation[],
) {
  const site = regionalObjectiveSite(spec, layout);
  if (!site) return;
  const { goal, start } = site;
  const recipe = goal.tileSet === "Agria" ? farmService : pressureWorks;
  const models = await resolveRecipe(recipe, resolve);
  const info = { zone: goal.id, role: recipe.role };
  if (!models.length) return { ...info, status: "catalog_unavailable" as const };
  const pad = regionalObjectivePad(spec, layout, structures);
  const seed = seedFor(spec.seed, goal.id + "/landmark");
  const heading = facing(start.center, goal.center);
  const request = { ...recipe, near: goal.center, heading };
  const level = state.heights.sample(goal.center);
  const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const onClearing = (point: Point2) => {
    if (point.x <= bounds.left + 1.2 || point.x >= bounds.right - 1.2 ||
        point.y <= bounds.bottom + 1.2 || point.y >= bounds.top - 1.2 ||
        Math.hypot(point.x - goal.center.x, point.y - goal.center.y) < 5.5) return false;
    const flags = state.visibility?.raw(Math.floor(point.x), Math.floor(point.y)) ?? 0;
    const cell = state.heights.sample(point);
    return !(flags & 5) && !!cell.mask && cell.mask === level.mask && cell.slope <= .38 &&
      Math.abs(cell.height - level.height) <= 1.05 &&
      riverDepth(point.x, point.y, structures) < .08 &&
      layout.routes.every(road => routeEdgeDistance(point, road) > .8) &&
      (layout.campaignRelays ?? []).every(relay =>
        Math.hypot(point.x - relay.position.x, point.y - relay.position.y) >= relay.radius + .8) &&
      (layout.farmPlots ?? []).every(plot =>
        Math.hypot(point.x - plot.center.x, point.y - plot.center.y) >= plot.radius + .6);
  };
  const turn = seed & 1 ? 1 : -1;
  const bearings = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8];
  const anchors = [8.5, 10, 12, 14].flatMap(distance => bearings.map(step => {
    const direction = heading + step * turn * Math.PI / 8;
    return { anchor: worldPoint(goal.center, direction, distance, 0), direction };
  }));
  if (pad) anchors.unshift({ anchor: pad.center, direction: pad.bearing });
  const formations = [
    { scale: 1, compact: false }, { scale: 1, compact: true },
    { scale: .86, compact: false }, { scale: .86, compact: true },
  ];
  for (const { scale, compact } of formations) {
    for (const { anchor, direction } of anchors) {
      const group = placeMembers(models, request, anchor, direction - Math.PI / 2, seed, scale, compact);
      if (group.some((member, i) =>
        occupied.some(other => hitsReserved(member, other)) ||
        group.slice(0, i).some(other => measuredFootprintsIntersect(member.corners, other.corners)) ||
        !terrainSamples(member).every(onClearing))) continue;
      return { ...info, status: "placed" as const, anchor,
        footprint: group.flatMap(member => member.corners),
        members: group.map(placementOf), reservations: group.map(reservationOf) };
    }
  }
  return { ...info, status: "no_clear_ground" as const };
}

async function placeRouteLandmark(
  bases: Base[], spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  resolve: (id: string) => Promise<DecorModel | null>, occupied: Reservation[],
) {
  const site = regionalObjectiveSite(spec, layout);
  const theme = site?.goal.tileSet;
  if (!site || spec.decorTarget === undefined || Math.max(spec.width, spec.height) > 120 ||
      !layout.zones.every(zone => zone.tileSet === theme && zone.biome === "natural" && !zone.composition) ||
      structures.crossings.length || structures.chambers.length || structures.facility.spaces.length ||
      structures.facility.grounds.length) return;
  const roads = layout.routes.filter(route => route.kind === "road");
  const { goal } = site;
  const { left, right, bottom, top } = spec.playableBounds ??
    { left: 2, right: spec.width - 2, bottom: 2, top: spec.height - 2 };
  const center = { x: (left + right) / 2, y: (bottom + top) / 2 };
  const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
  const hub = layout.zones.filter(zone => zone.id !== goal.id && !zone.artRole && !zone.terrainOnly &&
    !spec.starts.includes(zone.id) && roads.filter(road => road.to === zone.id || road.from === zone.id).length >= 2)
    .sort((a, b) => distance(a.center, center) - distance(b.center, center))[0];
  if (!hub) return;
  const nearHub = (road: typeof roads[number]) => road.from === hub.id || road.to === hub.id;
  const searchRadius = theme === "Redstone" ? .48 * Math.min(spec.width, spec.height) : 31;
  const gates = bases.flatMap(base => base.gates);
  const farms = layout.farmPlots ?? [];
  const dryGround = (p: Point2) => {
    if (p.x < left + 1.5 || p.x > right - 1.5 || p.y < bottom + 1.5 || p.y > top - 1.5 ||
        distance(p, goal.center) < 11 || bases.some(base => areaDistance(base.bounds, p) > -2.2) ||
        gates.some(gate => segmentDistance(p, gate.top, gate.landing) < 2.7) ||
        (layout.campaignRelays ?? []).some(relay => distance(p, relay.position) < relay.radius + 2) ||
        farms.some(plot => farmClearance(plot, p) < 1) ||
        riverDepth(p.x, p.y, structures) > .08 || structures.pools.some(pool => poolOverlaps(pool, p, 1.15)) ||
        layout.routes.some(road => routeEdgeDistance(p, road) < 1.15)) return false;
    return !((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5);
  };
  const anchors = roads.flatMap(road => {
    // Equal distances keep the candidates independent of how densely the road is sampled.
    const anchors = [];
    for (let along = 5; along < road.length - 5; along += 2) {
      const segment = road.segments.find(s => s.offset + s.length >= along)!;
      const heading = Math.atan2(segment.dy, segment.dx);
      const join = worldPoint(segment.from, heading, along - segment.offset, 0);
      if (distance(join, hub.center) > searchRadius) continue;
      for (const lateral of [5.2, -5.2, 6.2, -6.2, 7.3, -7.3, 8.5, -8.5, 10, -10, 11.5, -11.5, 13, -13, 15, -15]) {
        const anchor = worldPoint(join, heading, 0, lateral);
        if (!dryGround(anchor) || occupied.some(p => distance(p, anchor) < p.radius + 1.1)) continue;
        const sample = state.heights.sample(anchor);
        if (!sample.mask || sample.slope > .30) continue;
        const steps = Math.ceil(Math.abs(lateral));
        const access = Array.from({ length: steps + 1 }, (_, i) => worldPoint(join, heading, 0, lateral * i / steps));
        if (access.some(p => [-.7, 0, .7].some(offset => {
          const edge = worldPoint(p, heading, offset, 0);
          const grade = state.heights.sample(edge);
          return !grade.mask || grade.slope > .39 || Math.abs(grade.height - sample.height) > .68 ||
            ((state.visibility?.raw(Math.floor(edge.x), Math.floor(edge.y)) ?? 0) & 5) !== 0 ||
            riverDepth(edge.x, edge.y, structures) > .08 ||
            farms.some(plot => farmClearance(plot, edge) < 0);
        }))) continue;
        const field = Math.min(12, ...farms.map(plot => distance(plot.center, anchor) - plot.radius));
        const rank = distance(anchor, hub.center) + (nearHub(road) ? 0 : 6) + .35 * Math.abs(Math.abs(lateral) - 8.5) +
          6 * sample.slope + (theme === "Agria" ? .28 * Math.abs(field - 4) : 0);
        anchors.push({ anchor, road, heading, join, sample, rank, access });
      }
    }
    return anchors;
  }).sort((a, b) => a.rank - b.rank);
  const seed = seedFor(spec.seed, hub.id + "/route-landmark");
  const forms = [[1, true], [1, false], [.88, true], [.88, false], [.78, true], [.78, false]] as const;
  const turns = [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4];
  const recipes = theme === "Agria" ? fieldWorkshop :
    Math.max(spec.width, spec.height) <= 104 ? [...oreTransfer, ...compactOreTransfer] : oreTransfer;
  for (const recipe of recipes) {
    const models = await resolveRecipe(recipe, resolve);
    if (!models.length) continue;
    for (const turn of turns) for (const { anchor, road, heading, join, sample, access } of anchors) {
      for (const [scale, compact] of forms) {
        const angle = heading + turn;
        const request = { ...recipe, near: anchor, heading: angle };
        const members = placeMembers(models, request, anchor, angle, seed, recipe.scale * scale, compact);
        const clears = (p: Point2) => {
          if (!dryGround(p)) return false;
          const ground = state.heights.sample(p);
          return ground.mask === sample.mask && ground.slope <= .39 &&
            Math.abs(sample.height - ground.height) <= .82;
        };
        const clearance = [...members, ...members.flatMap(member => fixedPathingShape(member) ?? [])];
        if (clearance.some(member => occupied.some(other => hitsReserved(member, other)) ||
            !terrainSamples(member).every(clears)) ||
            members.some((member, index) =>
              members.slice(0, index).some(other => measuredFootprintsIntersect(member.corners, other.corners)))) continue;
        const obstacle = access.findIndex(p => clearance.some(member => hitsReserved(member, { ...p, radius: .7 })));
        const driveway = obstacle < 0 ? access : access.slice(0, obstacle);
        const entrance = driveway.at(-1);
        if (!entrance || routeEdgeDistance(entrance, road) < .6 ||
            driveway.some(p => occupied.some(other => !other.passage && distance(p, other) < other.radius + .7))) continue;
        const verge = driveway.filter(p => routeEdgeDistance(p, road) > .5).map(p => ({ ...p, radius: .9 }));
        return { zone: hub.id, role: recipe.role, anchor, join, entrance, road: { from: road.from, to: road.to },
          footprint: members.flatMap(member => member.corners),
          reservations: [...members.map(reservationOf), ...verge], members: members.map(placementOf) };
      }
    }
  }
}


type CompositionPart = { ids: string[]; offset: [number, number]; scale: number; turn?: number };
type CompositionSite = { anchor: Point2; join: Point2; heading: number; access: Point2[];
  road: WorldLayout["routes"][number]; rank: number };

const millCourt: CompositionPart[] = [
  { ids: ["WindTurbine"], offset: [0, 0], scale: 1.75 },
  { ids: ["Garage", "ColonistHutDoodad"], offset: [-3.8, 2.3], scale: 1.04 },
  { ids: ["ColonistHutDoodad"], offset: [3.55, 1.75], scale: .99 },
  { ids: ["WaterTankTall"], offset: [-2.7, -2.55], scale: 1.16 },
  { ids: ["WindTurbine", "WaterTank"], offset: [4.5, -1.4], scale: 1.18 },
  { ids: ["ChainLinkFenceStraight"], offset: [-4.85, -1.3], scale: 1, turn: Math.PI / 2 },
  { ids: ["ChainLinkFenceStraight"], offset: [4.9, 2.9], scale: .94 },
  { ids: ["Crate", "ColonistSupplies"], offset: [.35, 2.7], scale: .9 },
  { ids: ["Crate", "WaterTank"], offset: [2.7, -3.05], scale: .82 },
];

const basaltWorks: CompositionPart[] = [
  { ids: ["SpacePlatformSignTowerLarge", "SupplyTanks"], offset: [0, 0], scale: 1.52 },
  { ids: ["MarSaraConveyorBelt", "PipesLong", "PipesSmallLong"], offset: [2.1, -2.65], scale: 1.04 },
  { ids: ["SupplyTanks", "WaterTankTall"], offset: [-4.2, 1.6], scale: 1.27 },
  { ids: ["MiningBot", "MiningBotWrecked"], offset: [3.6, 2.3], scale: 1.09 },
  { ids: ["PipesSmallLong", "PipesStack"], offset: [-4.25, -1.6], scale: 1.05 },
  { ids: ["WaterTankTall"], offset: [-2.2, -3.1], scale: 1.13 },
  { ids: ["SpacePlatformCautionLights"], offset: [-1.7, 3.25], scale: 1.03 },
  { ids: ["SpacePlatformCautionLights", "LandingLights"], offset: [4.2, .1], scale: 1.02 },
  { ids: ["Crate", "BraxisAlphaBarrels"], offset: [1.2, 3.15], scale: 1 },
  { ids: ["SpacePlatformBarrier"], offset: [4.25, -3], scale: 1.01, turn: Math.PI / 2 },
];

async function placeWatersideComposition(
  bases: Base[], spec: WorldSpec, layout: WorldLayout, state: TerrainState, structures: Structures,
  resolve: (id: string) => Promise<DecorModel | null>, occupied: Reservation[],
) {
  const theme = spec.zones[0].tileSet;
  if (!spec.shoreRoads || spec.stages || spec.sharedPalette || !structures.pools.length ||
      !["Agria", "Redstone"].includes(theme) || Math.max(spec.width, spec.height) > 120 ||
      layout.zones.some(z => z.tileSet !== theme || z.biome !== "natural" || z.composition || z.materials) ||
      structures.crossings.length || structures.chambers.length || structures.facility.spaces.length ||
      structures.facility.grounds.length) return;
  const agria = theme === "Agria";
  const bounds = spec.playableBounds ?? { left: 2, right: spec.width - 2, bottom: 2, top: spec.height - 2 };
  const farms = layout.farmPlots ?? [];
  const roads = layout.routes.filter(r => r.kind === "road");
  const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
  const objective = regionalObjectivePad(spec, layout, structures);
  const dry = (p: Point2, minRoad: number) => {
    if (p.x < bounds.left + 1.5 || p.x > bounds.right - 1.5 || p.y < bounds.bottom + 1.5 || p.y > bounds.top - 1.5 ||
        ((state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) & 5) ||
        riverDepth(p.x, p.y, structures) > .05 ||
        structures.pools.some(pool => poolOverlaps(pool, p, .65)) ||
        bases.some(base => areaDistance(base.bounds, p) > -1.5 ||
          base.gates.some(gate => segmentDistance(p, gate.landing, gate.top) < 3.1)) ||
        farms.some(plot => farmClearance(plot, p) < .65) ||
        (layout.campaignRelays ?? []).some(relay => distance(p, relay.position) < relay.radius + 1.3) ||
        (objective && distance(p, objective.center) < objective.radius + .9)) return false;
    return roads.every(road => routeEdgeDistance(p, road) >= minRoad);
  };
  const sites: CompositionSite[] = [];
  for (const road of roads) for (let along = 5; along < road.length - 4; along += 2.1) {
    const segment = road.segments.find(s => s.length > 0 && s.offset + s.length >= along);
    if (!segment) continue;
    const yaw = Math.atan2(segment.dy, segment.dx);
    const join = worldPoint(segment.from, yaw, along - segment.offset, 0);
    for (const side of [-1, 1]) for (const reach of [7.3, 9.4, 11.6, 14, 16.6]) {
      const heading = yaw + (side === 1 ? 0 : Math.PI);
      const anchor = worldPoint(join, heading, 0, reach);
      if (!dry(anchor, 2.4)) continue;
      const grade = state.heights.sample(anchor);
      if ((grade.mask & 255) !== 1 || grade.slope > .4) continue;
      const shore = Math.min(...structures.pools.map(pool => -areaDistance(pool.outline ?? pool.bounds, anchor)));
      if (shore > 23 || shore < 2) continue;
      const access = Array.from({ length: Math.ceil(reach * 2) }, (_, i) =>
        worldPoint(join, heading, 0, i * reach / Math.ceil(reach * 2)));
      let clear = 0;
      for (const point of access) {
        if (![-.8, 0, .8].every(width => {
          const p = worldPoint(point, heading, width, 0);
          if (!dry(p, -Infinity)) return false;
          const sample = state.heights.sample(p);
          return (sample.mask & 255) === 1 && sample.slope <= .65;
        })) break;
        clear++;
      }
      if (clear < access.length - 4) continue;
      const core = { x: (bounds.left + bounds.right) / 2, y: (bounds.bottom + bounds.top) / 2 };
      const field = Math.min(18, ...farms.map(plot => Math.max(0, farmClearance(plot, anchor))));
      const rank = .42 * Math.abs(shore - 5) + grade.slope * 6 + .16 * distance(anchor, core) +
        (agria ? .15 * Math.abs(field - 5) : 0);
      sites.push({ anchor, join, heading, access: access.slice(0, clear), road, rank });
    }
  }
  if (!sites.length) return;
  const parts = agria ? millCourt : basaltWorks;
  const models = await Promise.all(parts.map(async part => ({
    part, models: (await Promise.all(part.ids.map(resolve))).filter((model): model is DecorModel => !!model),
  })));
  if (!models[0].models.length) return;
  let best;
  for (const site of sites.sort((a, b) => a.rank - b.rank).slice(0, 46)) {
    for (const spread of [1, .78]) for (const lean of [0, .4, -.4]) {
      const angle = site.heading + lean;
      const selected: Candidate[] = [];
      const drive = site.access.filter(p => distance(p, site.anchor) >= 2.9);
      const entrances = drive.filter(p => routeEdgeDistance(p, site.road) >= .8);
      const driveway = drive.map(p => ({ ...p, radius: .9, passage: true as const }));
      if (!entrances.length || driveway.some(p => occupied.some(q => !q.passage && distance(p,q) < p.radius + q.radius)))
        continue;
      for (const [i, { part, models: alternatives }] of models.entries()) {
        const rotation = angle + (part.turn ?? 0);
        let member;
        for (const model of alternatives) {
          const { min, max } = model.measured.measurement.bounds;
          for (const [dx, dy] of [[0, 0], [-.9, 0], [.9, 0], [0, 1], [-1.35, -.8], [1.35, -.8]]) {
            const center = worldPoint(site.anchor, angle, part.offset[0] * spread + dx, part.offset[1] * spread + dy);
            if (!dry(center, .9)) continue;
            const sample = state.heights.sample(center);
            if ((sample.mask & 255) !== 1 || sample.slope > .44) continue;
            const scale = part.scale * (spread === 1 ? 1 : .83);
            const halfWidth = (max[0] - min[0]) * scale / 2, halfDepth = (max[1] - min[1]) * scale / 2;
            if (halfWidth <= .01 || halfDepth <= .01) continue;
            const position = worldPoint(center, rotation, -(min[0] + max[0]) * scale / 2, -(min[1] + max[1]) * scale / 2);
            const corners = [-halfWidth, halfWidth].flatMap(x =>
              [-halfDepth, halfDepth].map(y => worldPoint(center, rotation, x, y)));
            const found = model.footprint?.map(id => /^FootprintDoodad(\d{1,2})x(\d{1,2})$/i.exec(id))
              .find(match => match && Number(match[1]) > 0 && Number(match[2]) > 0);
            const pathing = found ? { x: Number(found[1]) / 2, y: Number(found[2]) / 2 } : undefined;
            const candidate = { catalogId: model.actor.id, scale, variation: 0, position, rotation, center, corners,
              halfWidth, halfDepth, pathing };
            const footprints = [candidate, ...(fixedPathingShape(candidate) ? [fixedPathingShape(candidate)!] : [])];
            if (footprints.some(shape => occupied.some(other => hitsReserved(shape, other)) ||
                driveway.some(p => hitsReserved(shape, p)) ||
                !terrainSamples(shape).every(p => {
                  if (!dry(p, .78)) return false;
                  const ground = state.heights.sample(p);
                  return (ground.mask & 255) === 1 && ground.slope <= .58 &&
                    Math.abs(ground.height - sample.height) < .78;
                })) || selected.some(other => measuredFootprintsIntersect(candidate.corners, other.corners))) continue;
            member = candidate;
            break;
          }
          if (member) break;
        }
        if (member) selected.push(member);
        else if (i === 0) break;
      }
      if (selected.length < 4) continue;
      const score = selected.length * 3.2 + (spread === 1 ? 2 : 0) - site.rank * .44 +
        (agria ? 0 : selected.some(p => p.catalogId === "MarSaraConveyorBelt") ? 3.4 : 0);
      if (best && best.score >= score) continue;
      const zone = layout.zones.filter(z => !z.terrainOnly).reduce((a, b) =>
        distance(a.center, site.anchor) < distance(b.center, site.anchor) ? a : b);
      best = { score, composition: { zone: zone.id, role: agria ? "waterside_mill_court" : "basalt_transfer_works",
        anchor: site.anchor, join: site.join, entrance: entrances.at(-1)!,
        road: { from: site.road.from, to: site.road.to },
        footprint: selected.flatMap(member => member.corners),
        reservations: [...selected.map(reservationOf), ...driveway],
        members: selected.map(placementOf) } };
    }
  }
  return best?.composition;
}


export async function placeRegionalBaseScenes(
  bases: Base[], spec: WorldSpec, layout: WorldLayout,
  state: TerrainState, structures: Structures, palette: Pick<DecorPalette, "resolve">, reserved: Reservation[],
  watersideComposition = false,
) {
  const cache = new Map<string, Promise<DecorModel | null>>();
  const resolve = (id: string) => {
    let pending = cache.get(id);
    if (!pending) {
      pending = palette.resolve({ id, variation: 0, preview: false }).catch((error: unknown) => {
        const code = error instanceof Error ? error.message.split(":", 1)[0] : "";
        if (unavailableActorErrors.has(code)) return null;
        throw error;
      });
      cache.set(id, pending);
    }
    return pending;
  };
  const scenes = [];
  const occupied = [...reserved];
  const reservations: Reservation[] = [];
  const bounds = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const clearGround = (p: Point2, site: Base, height: number, loose: boolean) => {
    if (p.x < bounds.left + .8 || p.x > bounds.right - .8 ||
        p.y < bounds.bottom + .8 || p.y > bounds.top - .8) return false;
    const flags = state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
    if (flags & 5) return false;
    const cell = state.heights.sample(p);
    if (!cell.mask || cell.slope > (loose ? .42 : .24) || Math.abs(cell.height - height) > (loose ? 1.2 : .65) ||
        riverDepth(p.x, p.y, structures) > .08) return false;
    return layout.routes.every(route => routeEdgeDistance(p, route) > .65) &&
      site.gates.every(gate => segmentDistance(p, gate.landing, gate.top) > 3.5 &&
        segmentDistance(p, gate.top, site.center) > 2.3) &&
      site.minerals.every(mineral => segmentDistance(p, mineral, site.center) > 1.3);
  };
  for (const site of bases) {
    const zone = layout.zones.find(zone => zone.id === site.id);
    if (zone?.biome !== "natural" || (zone.tileSet !== "Agria" && zone.tileSet !== "Redstone")) continue;
    const seed = seedFor(spec.seed, site.id + "/base-scenes");
    for (const [index, request] of requests(site, zone.tileSet === "Agria", seed).entries()) {
      const models = await resolveRecipe(request, resolve);
      if (!models.length) continue;
      const distances = request.ramp ? [5.75, 7, 9, 11] :
        request.near === site.center ? [7.5, 9.5, 11.5, 13.5] : [4.5, 5.75, 7, 8.5, 10];
      const turn = seedFor(seed, request.role + "/" + index) & 1 ? 1 : -1;
      const headings = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8];
      const anchors = distances.flatMap(distance => headings.map(step => {
        const heading = request.heading + step * turn * Math.PI / 8;
        return { point: worldPoint(request.near, heading, distance, 0), heading };
      }));
      const height = state.heights.sample(site.center).height;
      let placed: Candidate[] | undefined;
      const formations = request.ramp
        ? [{ scale: 1, compact: false }, { scale: .86, compact: false }]
        : [{ scale: 1, compact: false }, { scale: .93, compact: true }, { scale: .78, compact: true }];
      for (const { scale, compact } of formations) {
        for (const anchor of anchors) {
          const angle = request.ramp ? request.heading + Math.PI / 2 : anchor.heading + Math.PI / 2;
          const members = placeMembers(models, request, anchor.point, angle, seed + index * 97,
            request.scale * scale, compact);
          if (members.every((member, i) =>
            Math.hypot(member.center.x - site.center.x, member.center.y - site.center.y) <= 15.5 &&
            occupied.every(other => !hitsReserved(member, other)) &&
            members.slice(0, i).every(other => !measuredFootprintsIntersect(member.corners, other.corners)) &&
            terrainSamples(member).every(point => clearGround(point, site, height, request.loose ?? false)))) {
            placed = members;
            break;
          }
        }
        if (placed) break;
      }
      if (!placed) continue;
      const spaces = placed.map(reservationOf);
      occupied.push(...spaces);
      reservations.push(...spaces);
      scenes.push({ base: site.id, role: request.role, anchor: request.near,
        footprint: placed.flatMap(member => member.corners),
        members: placed.map(placementOf) });
    }
  }
  const objective = await placeObjectiveLandmark(spec, layout, state, structures, resolve, occupied);
  if (objective?.status === "placed") {
    reservations.push(...objective.reservations);
    occupied.push(...objective.reservations);
  }
  const composition = watersideComposition
    ? await placeWatersideComposition(bases, spec, layout, state, structures, resolve, occupied) : undefined;
  const routeLandmark = composition ?? await placeRouteLandmark(bases, spec, layout, state, structures, resolve, occupied);
  if (routeLandmark) reservations.push(...routeLandmark.reservations);
  return { scenes, reservations, objective, routeLandmark };
}
