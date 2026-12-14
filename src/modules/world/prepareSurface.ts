import { bendVerge } from "./vergeFinish.js";
import { plannedWorkYards, workYardClearance } from "./workYards.js";
import { railDistance, railSegmentsNear } from "./railways.js";
import { createFlatTerrain, type TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import { parseState } from "./terrainAccess.js";
import { shorelineWeight, structureLayout } from "./structures.js";
import { areaDistance, valueNoise } from "../../core/geometry.js";
import type { CampaignLandscape } from "./missionLandscape.js";
import {
  routeEdgeDistance,
  seedFor,
  smoothstep,
  type RouteFootprint,
  type WorldSpec,
  type WorldLayout,
} from "./plan.js";
import { naturalBoundarySampler } from "./naturalTransitions.js";
import { basinWaterHeight, poolWaterAreas } from "./campaignPools.js";
import { regionalRelief } from "./regionalRelief.js";
import { agriaHabitat } from "./agriaHabitat.js";
import { findRuralJunction, ruralRouteProfile } from "./ruralWoodland.js";
import { ruralWoodlandPalette } from "./woodlandPalette.js";
import { regionalRoadSurface, type RegionalRoadFootprint } from "./regionalRoadSurface.js";
import { regionalObjectivePad } from "./regionalObjective.js";
import { fitJungleSites, jungleSiteClearance } from "./jungleSites.js";
import { regionalGroundPainter, continuousGroundMixer } from "./surfaceBlending.js";
export function prepareSurface(
  spec: WorldSpec,
  plan: WorldLayout,
  sets: TerrainSet[],
  campaign?: CampaignLandscape,
  structures = structureLayout(spec, plan),
  zonePalettes?: TerrainSet[],
) {
  const terrainPaletteStage = prepareTerrainPalette(spec, plan, sets, campaign, structures, zonePalettes);
  const groundCoverageStage = measureGroundCoverage(terrainPaletteStage);
  const {
    woodland, regionalGround, width, height, region, projection, stagePadClearance, zoneAt, reliefAt,
    naturalBoundary, railDistanceAt, state, shorelines, pads, padBlendWidth, workYards, freightBlocks,
    railSegments, volcanic, mainSet, masks, paletteRoles, sourceTileSets, terraceMaterials,
    facilityGrounds, facilitySpaces, facilityPassages, shoreSlots, operationalCourtZones, groundFields,
    roadSurface, ruralRoads, bends, mixGround, roadFootprint, railDistrictGround, weatherMarSara, sync,
    textureBanks, blocks, files
  } = groundCoverageStage;
  const sculpted = (campaign?.features ?? []).filter(
    (f) => f.form === "hill" || f.form === "basin",
  );
  const foothills = (campaign?.features ?? []).filter((f) => f.form === "massif");
  const sculptedWeight = (f: (typeof sculpted)[number], x: number, y: number) => {
    const dx = (x - f.x) / f.rx,
      dy = (y - f.y) / f.ry;
    const irregular = 1 + 0.11 * Math.sin(3 * Math.atan2(dy, dx) + f.rotation!);
    return smoothstep(1 - Math.hypot(dx, dy) / irregular);
  };
  const fitWoodland =
    woodland && regionalGround && Math.min(width, height) >= 80 && Math.max(width, height) <= 160;
  const ruralJunction = fitWoodland ? findRuralJunction(spec, plan)?.zone.id : undefined;
  const paintedRoutes = plan.routes
    .filter((route) => route.kind !== "passage")
    .map((route) => {
      if (woodland && route.surfaceClass) {
        const road = ruralRouteProfile(route, ruralJunction);
        if (region !== "BelShir") return road;
        const scale =
          route.surfaceClass === "main" ? 0.87 : route.surfaceClass === "service" ? 0.68 : 0.57;
        return {
          ...road,
          width: road.width * scale,
          trail: road.trail.map((knot) => ({ ...knot, width: knot.width * scale })),
        };
      }
      if (
        !("paintWidth" in route) ||
        typeof route.paintWidth !== "number" ||
        route.paintWidth === route.width
      )
        return route;
      const scale = route.paintWidth / route.width;
      return {
        ...route,
        width: route.paintWidth,
        trail: route.trail?.map((knot) => ({ ...knot, width: scale * knot.width })),
      };
    });
  function distanceToRoutes(
    x: number,
    y: number,
    routes = paintedRoutes,
    appearance?: RegionalRoadFootprint,
  ) {
    let distance = Infinity;
    const point = { x, y };
    for (const route of routes) {
      const edge = routeEdgeDistance(point, route, appearance ? projection : undefined);
      if (edge >= distance) continue;
      distance = edge;
      if (appearance) {
        appearance.rural = !!woodland && route.surfaceClass !== undefined;
        appearance.halfWidth = projection.halfWidth;
        appearance.along = projection.along;
        appearance.through = route.surfaceClass
          ? route.surfaceClass === "main"
          : route.central === true || route.width >= 3.5;
        appearance.fromJunction = Math.min(projection.along, route.length - projection.along);
      }
    }
    return distance;
  }
  const objectivePad = campaign ? regionalObjectivePad(spec, plan, structures) : undefined;
  const jungleSites = fitJungleSites(spec, plan, structures);
  const regionalHills = campaign
    ? regionalRelief(spec, plan, structures, objectivePad, (p) =>
        Math.min(
          stagePadClearance(p),
          jungleSites.length ? jungleSiteClearance(jungleSites, p) - 2 : Infinity,
        ),
      )
    : undefined;
  const fields = (plan.farmPlots ?? []).filter((plot) => plot.access);
  const hillSamples = regionalHills ? new Float32Array((width + 1) * (height + 1)) : undefined;
  const urbanLots = spec.cityRidges
    ? structures.tarsonisBlocks.filter((b) => b.habitat === "ruins")
    : [];
  const forestBackdrop = region === "BelShir" && regionalGround ? spec.playableBounds : undefined;
  const backdropSeed = seedFor(spec.seed, "jungle backdrop");
  // Liquid is placed on eight-cell tiles. Keep other shallow folds above its
  // surface within those tiles, and fade the height floor over adjacent land.
  const liquidFloor = structures.pools.length
    ? new Float32Array((width + 1) * (height + 1))
    : undefined;
  const basinWaterAreas = poolWaterAreas(structures.pools, width, height);
  if (liquidFloor)
    for (const area of basinWaterAreas)
      for (let y = Math.max(0, area.minY - 4); y <= Math.min(height, area.maxY + 4); y++)
        for (let x = Math.max(0, area.minX - 4); x <= Math.min(width, area.maxX + 4); x++) {
          const weight = smoothstep(1 + Math.min(0, areaDistance(area, { x, y })) / 4);
          const vertex = y * (width + 1) + x;
          liquidFloor[vertex] = Math.max(liquidFloor[vertex], (basinWaterHeight + 0.12) * weight);
        }
  return {
    spec,
    plan,
    height,
    width,
    zoneAt,
    reliefAt,
    naturalBoundary,
    sculpted,
    sculptedWeight,
    foothills,
    distanceToRoutes,
    railDistanceAt,
    regionalHills,
    hillSamples,
    state,
    shorelines,
    structures,
    forestBackdrop,
    backdropSeed,
    liquidFloor,
    urbanLots,
    objectivePad,
    fields,
    pads,
    padBlendWidth,
    workYards,
    freightBlocks,
    railSegments,
    campaign,
    volcanic,
    regionalGround,
    stagePadClearance,
    region,
    jungleSites,
    sets,
    mainSet,
    fitWoodland,
    woodland,
    masks,
    paletteRoles,
    sourceTileSets,
    terraceMaterials,
    facilityGrounds,
    facilitySpaces,
    facilityPassages,
    shoreSlots,
    operationalCourtZones,
    groundFields,
    roadSurface,
    ruralRoads,
    bends,
    mixGround,
    paintedRoutes,
    roadFootprint,
    railDistrictGround,
    weatherMarSara,
    sync,
    textureBanks,
    basinWaterAreas,
    blocks,
    files,
  };
}


function prepareTerrainPalette(
  spec: WorldSpec,
  plan: WorldLayout,
  sets: TerrainSet[],
  campaign?: CampaignLandscape,
  structures = structureLayout(spec, plan),
  zonePalettes?: TerrainSet[],) {
  if (
    sets.length !== plan.sets.length ||
    sets.some((s, i) => s.id !== plan.sets[i] || s.generic || s.unsupported?.length)
  )
    throw Error("WORLD_UNRESOLVED_PALETTE");
  const { width, height } = spec;
  const workYards = plannedWorkYards(plan);
  const freightBlocks = plan.freightArchitecture?.blocks ?? [];
  const railSegments = plan.railways?.flatMap((rail) => rail.segments) ?? [];
  const railDistanceAt = (x: number, y: number, radius: number) => {
    const point = { x, y };
    return railDistance(point, railSegmentsNear(point, railSegments, radius));
  };
  const weatherMarSara =
    spec.mode === "mission" &&
    spec.landscape !== "custom" &&
    spec.zones.every((zone) => zone.tileSet === "MarSara") &&
    !plan.routes.some((route) => route.markings?.length);
  const facilityMaterials = (bank: number, floor: string, trim: string | undefined) => {
    const floorSlot = sets[bank].textures.indexOf(floor);
    const trimSlot = trim ? sets[bank].textures.indexOf(trim) : floorSlot;
    if (floorSlot < 0 || trimSlot < 0)
      throw Error("WORLD_FACILITY_MATERIAL_UNAVAILABLE: " + (floorSlot < 0 ? floor : trim));
    return { floorSlot, trimSlot };
  };
  const facilitySpaces = structures.facility.spaces.map((space) => ({
    space,
    ...facilityMaterials(space.bank, space.floor, space.trim),
    inlays: space.inlays.map(({ min, max, floor }) => ({
      area: { type: "rectangle" as const, minX: min.x, minY: min.y, maxX: max.x, maxY: max.y },
      slot: facilityMaterials(space.bank, floor, undefined).floorSlot,
    })),
  }));
  const facilityPassages = structures.facility.passages.map((pass) => ({
    pass,
    ...facilityMaterials(pass.bank, pass.floor, pass.trim),
  }));
  const facilityGrounds = structures.facility.grounds.map((ground) => ({
    ...ground,
    ...facilityMaterials(ground.bank, ground.floor, ground.trim),
    exteriorSlot: facilityMaterials(ground.bank, ground.exterior, undefined).floorSlot,
  }));
  const terraceMaterials = structures.facility.terraces.flatMap((terrace) =>
    terrace.floor
      ? [{ ...terrace, slot: facilityMaterials(terrace.bank, terrace.floor, undefined).floorSlot }]
      : [],
  );
  const blocks = plan.blocks.map((zone) => plan.zones[zone].bank);
  const mainSet = campaign ? { ...sets[0], cliffs: campaign.cliffSets } : sets[0];
  const files = createFlatTerrain(width, height, mainSet, sets[0].textures[0], 4, { sets, blocks });
  const state = parseState(files);
  const masks = state.masks!,
    sync = state.syncTextures!;
  const sourceTileSets = new Map(plan.zones.map((zone) => [zone.id, zone.tileSet]));
  const paletteRoles = plan.zones.map((zone, i) => {
    const textures = sets[zone.bank].textures;
    const localTextures =
      zonePalettes?.find((palette) => palette.id === zone.tileSet)?.textures ?? textures;
    const slot = (id: string) => {
      const n = textures.indexOf(id);
      if (n < 0) throw Error("WORLD_MATERIAL_UNAVAILABLE: " + zone.id + "/" + id);
      return n;
    };
    const styled = campaign?.zones[i];
    const preferred = styled?.materials ?? zone.materials;
    const engineering =
      styled?.style === "hard_zones" || (styled?.style !== "blend" && zone.biome === "engineered");
    const accents = styled?.materials.accent.map(slot) ?? [];
    const mixed = styled?.style === "mixed";
    const slots = (preferred?.scatter ?? localTextures).map(slot);
    if (preferred?.ground) {
      const base = slot(preferred.ground);
      return {
        base,
        slots,
        engineering,
        featheredForest:
          (styled?.profile === "forest" || styled?.spatial === "groves") &&
          zone.biome === "natural",
        mixed,
        accents,
        roadEdge: zone.materials?.roadEdge ? slot(zone.materials.roadEdge) : undefined,
        road: slot(preferred.road ?? localTextures[Math.min(1, localTextures.length - 1)]),
        trim: slot(preferred.trim ?? localTextures.at(-1)!),
      };
    }
    return {
      base: undefined,
      slots,
      engineering,
      mixed,
      accents,
      roadEdge: zone.materials?.roadEdge ? slot(zone.materials.roadEdge) : undefined,
      road: slot(preferred?.road ?? localTextures[Math.min(1, localTextures.length - 1)]),
      trim: slot(preferred?.trim ?? localTextures.at(-1)!),
    };
  });
  const shorelines = structures.crossings.filter((b) => b.route.shoreline);
  const shoreSlots = shorelines.map((b) =>
    plan.zones.map((zone) => {
      const styles = b.route.shoreline!;
      const id = zone.biome === "natural" ? styles.naturalRock : styles.builtRock;
      const slot = sets[zone.bank].textures.indexOf(id);
      if (
        slot < 0 &&
        plan.blocks.some(
          (owner, block) =>
            plan.zones[owner] === zone &&
            shorelineWeight(
              b,
              ((block % (width / 8)) + 0.5) * 8,
              (Math.floor(block / (width / 8)) + 0.5) * 8,
            ) > 0,
        )
      )
        throw Error("WORLD_SHORE_MATERIAL_UNAVAILABLE: " + zone.id + "/" + id);
      return slot;
    }),
  );
  const textureBanks = sets.map((set, bank) => ({
    bank,
    tileSet: set.id,
    blockCount: 0,
    layers: set.textures.map((id, slot) => ({
      slot,
      id,
      maskWeight: 0,
      ...(spec.sharedPalette ? { sourceTileSet: spec.sharedPalette[slot].tileSet } : {}),
    })),
  }));
  for (const bank of blocks) textureBanks[bank].blockCount++;
  const zoneAt = (x: number, y: number) =>
    plan.zones[
      plan.blocks[
        (Math.min(height / 8 - 1, Math.floor(y / 8)) * width) / 8 +
          Math.min(width / 8 - 1, Math.floor(x / 8))
      ]
    ];
  return {
    spec, plan, structures, sets, paletteRoles, campaign, width, height, zoneAt, railDistanceAt, state,
    shorelines, workYards, freightBlocks, railSegments, mainSet, masks, sourceTileSets, terraceMaterials,
    facilityGrounds, facilitySpaces, facilityPassages, shoreSlots, weatherMarSara, sync, textureBanks,
    blocks, files
  };
}

function measureGroundCoverage(stageInput: ReturnType<typeof prepareTerrainPalette>) {
  const {
    spec, plan, structures, sets, paletteRoles, campaign, width, height, zoneAt, railDistanceAt, state,
    shorelines, workYards, freightBlocks, railSegments, mainSet, masks, sourceTileSets, terraceMaterials,
    facilityGrounds, facilitySpaces, facilityPassages, shoreSlots, weatherMarSara, sync, textureBanks,
    blocks, files
  } = stageInput;
  const pads = new Map<
    string,
    { center: { x: number; y: number }; radius: number; height: number }
  >();
  for (const stage of spec.stages ?? []) {
    const rule = spec.missionPack!.mechanics.find((m) => m.id === stage.mechanic)!;
    if (!rule.landform) continue;
    const zone = plan.zones.find((z) => z.id === stage.zone)!;
    if (zone.room || zone.facility) throw Error("WORLD_STAGE_PAD_REQUIRES_OPEN_ZONE: " + zone.id);
    const height = { levelPad: 4, overlook: 5.5, sunkenYard: 3 }[rule.landform];
    const prior = pads.get(zone.id);
    if (prior && prior.height !== height) throw Error("WORLD_STAGE_PAD_CONFLICT: " + zone.id);
    pads.set(zone.id, {
      center: zone.center,
      radius: Math.max(rule.radius, prior?.radius ?? 0),
      height,
    });
  }
  const padBlendWidth = 6;
  const stagePadClearance = ({ x, y }: { x: number; y: number }) => {
    let clearance = workYardClearance(plan.workYards ?? [], { x, y }) - 3.2;
    for (const { center, radius } of pads.values()) {
      clearance = Math.min(
        clearance,
        Math.hypot(x - center.x, y - center.y) - radius - padBlendWidth,
      );
    }
    return clearance;
  };
  const naturalBoundary = naturalBoundarySampler(spec, plan, structures.crossings);
  const region = plan.zones[0].tileSet;
  const volcanic = region === "Redstone";
  const woodland = ruralWoodlandPalette(spec);
  const panels = volcanic ? sets[0].textures.indexOf("RedstonePanels") : -1;
  const regionalGround =
    spec.landscape === "campaign" &&
    spec.mode === "mission" &&
    (woodland || region === "Agria" || volcanic) &&
    !structures.crossings.length &&
    plan.zones.every((zone) => zone.tileSet === region && zone.biome === "natural") &&
    paletteRoles.every(
      ({ base, road, slots }) =>
        base !== undefined && base !== panels && road !== panels && !slots.includes(panels),
    )
      ? regionalGroundPainter(
          spec,
          plan,
          paletteRoles,
          sets[0].textures,
          agriaHabitat(spec, plan, structures),
        )
      : undefined;
  const railDistrictGround =
    plan.railways && campaign && paletteRoles.every((roles) => roles.base !== undefined)
      ? regionalGroundPainter(spec, plan, paletteRoles, sets[0].textures, undefined)
      : undefined;
  const roadSurface = regionalGround ? regionalRoadSurface(spec, sets[0].textures) : undefined;
  const projection: RouteFootprint = { halfWidth: 0, along: 0 };
  const ruralRoads = !!woodland;
  const operationalCourtZones = new Set(
    (plan.architecture?.courts ?? []).map((court) => court.site),
  );
  const roadFootprint: RegionalRoadFootprint = {
    halfWidth: 0,
    along: 0,
    through: false,
    fromJunction: 0,
  };
  const bends = plan.zones.map((zone) => {
    const bend = bendVerge(spec, plan, zone.id);
    if (!bend) return;
    const slot = sets[zone.bank].textures.indexOf(bend.material);
    return slot < 0 ? undefined : { ...bend, slot };
  });
  const mixGround = continuousGroundMixer(spec, plan, paletteRoles);
  const groundFields = new Map(
    plan.zones
      .filter((zone) => zone.biome === "natural" && zone.materials?.continuousGround)
      .map((zone) => [
        zone.tileSet,
        { seed: seedFor(spec.seed, zone.tileSet + "/ground"), relief: zone.relief },
      ]),
  );
  const reliefAt = (zone: WorldLayout["zones"][number], x: number, y: number) => {
    const field = groundFields.get(zone.tileSet);
    if (field && zone.materials?.continuousGround) {
      const pad = zone.composition?.pavingRadius;
      const offset = Math.max(Math.abs(x - zone.center.x), Math.abs(y - zone.center.y));
      const fade = pad === undefined ? 1 : smoothstep((offset - pad) / 4);
      return fade * field.relief * valueNoise(x / 10, y / 10, field.seed);
    }
    return zone.biome === "natural" && zone.landform !== "plain"
      ? zone.relief * valueNoise(x / 10, y / 10, zone.terrainSeed)
      : 0;
  };
  return {
    woodland, regionalGround, width, height, region, projection, stagePadClearance, zoneAt, reliefAt,
    naturalBoundary, railDistanceAt, state, shorelines, pads, padBlendWidth, workYards, freightBlocks,
    railSegments, volcanic, mainSet, masks, paletteRoles, sourceTileSets, terraceMaterials,
    facilityGrounds, facilitySpaces, facilityPassages, shoreSlots, operationalCourtZones, groundFields,
    roadSurface, ruralRoads, bends, mixGround, roadFootprint, railDistrictGround, weatherMarSara, sync,
    textureBanks, blocks, files
  };
}
