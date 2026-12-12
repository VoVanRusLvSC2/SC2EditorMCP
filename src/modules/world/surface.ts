import { bendVerge } from "./vergeFinish.js";
import { buildFreightTerraces } from "./freightTerraces.js";
import { buildPortRelief, portPaint, portUniformPaint } from "./portLandscape.js";
import { portCellGrade, portCellPaint } from "./portCells.js";
import { portFrontagePaint } from "./portFrontages.js";
import { portDistrictGrader, portDistrictPaint } from "./portDistricts.js";
import { portShorePassagePaint } from "./portShorePassages.js";
import { placePortSurfaceWorks, placeValhallaFloorObjects, portSurfaceAprons } from "./portSurfaceWorks.js";
import { finishPortArrivalMaterials } from "./portArrivalMaterials.js";
import { placePortGarrisons } from "./portGarrisons.js";
import { freightPlanClearance } from "./freightArchitecture.js";
import { gradeWorkYard, plannedWorkYards, workYardClearance, workYardPaint } from "./workYards.js";
import { holdPaint } from "./holdBoundary.js";
import { writeTerrainShade } from "../terrain/surface/format/formats/vertex-color.js";
import { compileRailways, railClearWidth, railDistance, railSegmentsNear } from "./railways.js";
import { shapeRedstoneLavaArms } from "./redstoneLavaArms.js";
import { gradeRedstoneCauseway, planRedstoneCauseway, redstoneCausewayPaint } from "./redstoneCauseway.js";
import { createFlatTerrain, type TerrainSet } from "../document/codecs/flatTerrainFactory.js";
import { applyOperations, parseState } from "../terrain/operations.js";
import { riverDepth, roomDistance, shorelineWeight, structureLayout } from "./structures.js";
import { areaDistance, cliffRowsFromCells, segmentDistance, valueNoise } from "../../core/geometry.js";
import { editNativeGeometry } from "../terrain/nativeGeometry.js";
import type { CampaignLandscape } from "./missionLandscape.js";
import { facilityPassageDistance, facilitySpaceDistance } from "./facility.js";
import { routeEdgeDistance, seedFor, smoothstep, zoneTerrainDistance, type RouteFootprint, type WorldSpec, type WorldLayout } from "./plan.js";
import { naturalBoundarySampler } from "./naturalTransitions.js";
import { verifyDefenseGround } from "./defenseCheck.js";
import { basinWaterHeight, poolDepth, poolMaterial, poolShorePaint, poolWaterAreas } from "./campaignPools.js";
import { planDefenseLayout, worldDefenseBrief } from "./defenseLayout.js";
import { redstoneRidges, type RedstoneRidge } from "./redstoneRidges.js";
import { regionalRelief, sculptRegionalDryFloors } from "./regionalRelief.js";
import { planRegionalOutcrops, planRegionalRanges, planRegionalUplands, planValleyWall } from "./regionalRanges.js";
import { finishRedstoneCliffs } from "./redstoneCliffFinish.js";
import { planRedstoneWaysides, redstoneWaysidePaint } from "./redstoneWaysides.js";
import { planRedstoneTalus, redstoneTalusPaint } from "./redstoneDressing.js";
import { marsaraRoadPatina } from "./marsaraArt.js";
import { planNaturalEscarpments } from "./naturalEscarpments.js";
import { sculptVolcanicLowlands } from "./volcanicLowlands.js";
import { fitRedstoneSideCanyon, planRedstoneCanyons } from "./redstoneCanyons.js";
import { agriaHabitat, type AgriaHabitat } from "./agriaHabitat.js";
import { findRuralJunction, ruralRouteProfile, ruralWoodlandPaint, shapeRuralWoodland } from "./ruralWoodland.js";
import { jungleBackdropLift, jungleFringeCover, jungleGroveCover, ruralWoodlandPalette } from "./woodlandPalette.js";
import { planAgriaRoadside, roadsidePaint, shapeRedstoneDrainage } from "./roadside.js";
import { planAgriaForestCrests } from "./agriaForestCrests.js";
import { planRegionalBaseContours } from "./regionalBaseContours.js";
import { farmBed, farmClearance } from "./agriaPlanting.js";
import { regionalRoadSurface, type RegionalRoadFootprint } from "./regionalRoadSurface.js";
import { regionalObjectivePad } from "./regionalObjective.js";
import { fitJungleSites, jungleReservoirs, jungleSiteClearance, jungleSitePaint, sculptJungleSites } from "./jungleSites.js";
import { gradeJungleStonework, planJungleStonework } from "./jungleStonework.js";
import { gradeJungleWaterworks, planJungleWaterworks, waterworksClearance } from "./jungleWaterworks.js";
import { planJungleExpedition } from "./jungleExpedition.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";

interface TerrainPaintRoles {
  base?: number;
  slots: number[];
  road: number;
  featheredForest?: boolean;
}

export function compileWorldSurface(
  spec: WorldSpec,
  plan: WorldLayout,
  sets: TerrainSet[],
  campaign?: CampaignLandscape,
  structures = structureLayout(spec, plan),
  zonePalettes?: TerrainSet[],
) {
  if (
    sets.length !== plan.sets.length ||
    sets.some((s, i) => s.id !== plan.sets[i] || s.generic || s.unsupported?.length)
  )
    throw Error("WORLD_UNRESOLVED_PALETTE");
  const { width, height } = spec;
  const workYards = plannedWorkYards(plan);
  const freightBlocks = plan.freightArchitecture?.blocks ?? [];
  const railSegments = plan.railways?.flatMap(rail => rail.segments) ?? [];
  const railDistanceAt = (x: number, y: number, radius: number) => {
    const point = { x, y };
    return railDistance(point, railSegmentsNear(point, railSegments, radius));
  };
  const weatherMarSara = spec.mode === "mission" && spec.landscape !== "custom" &&
    spec.zones.every(zone => zone.tileSet === "MarSara") && !plan.routes.some(route => route.markings?.length);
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
    const localTextures = zonePalettes?.find((palette) => palette.id === zone.tileSet)?.textures ?? textures;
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
      slot, id, maskWeight: 0,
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
      clearance = Math.min(clearance, Math.hypot(x - center.x, y - center.y) - radius - padBlendWidth);
    }
    return clearance;
  };
  const naturalBoundary = naturalBoundarySampler(spec, plan, structures.crossings);
  const region = plan.zones[0].tileSet;
  const volcanic = region === "Redstone";
  const woodland = ruralWoodlandPalette(spec);
  const panels = volcanic ? sets[0].textures.indexOf("RedstonePanels") : -1;
  const regionalGround = spec.landscape === "campaign" && spec.mode === "mission" &&
    (woodland || region === "Agria" || volcanic) && !structures.crossings.length &&
    plan.zones.every(zone => zone.tileSet === region && zone.biome === "natural") &&
    paletteRoles.every(({ base, road, slots }) =>
      base !== undefined && base !== panels && road !== panels && !slots.includes(panels))
    ? regionalGroundPainter(spec, plan, paletteRoles, sets[0].textures, agriaHabitat(spec, plan, structures))
    : undefined;
  const railDistrictGround = plan.railways && campaign && paletteRoles.every(roles => roles.base !== undefined)
    ? regionalGroundPainter(spec, plan, paletteRoles, sets[0].textures, undefined)
    : undefined;
  const roadSurface = regionalGround ? regionalRoadSurface(spec, sets[0].textures) : undefined;
  const projection: RouteFootprint = { halfWidth: 0, along: 0 };
  const ruralRoads = !!woodland;
  const operationalCourtZones = new Set((plan.architecture?.courts ?? []).map(court => court.site));
  const roadFootprint: RegionalRoadFootprint = { halfWidth: 0, along: 0, through: false, fromJunction: 0 };
  const bends = plan.zones.map(zone => {
    const bend=bendVerge(spec,plan,zone.id);
    if(!bend)return;
    const slot=sets[zone.bank].textures.indexOf(bend.material);
    return slot<0?undefined:{...bend,slot};
  });
  const mixGround = continuousGroundMixer(spec, plan, paletteRoles);
  const groundFields = new Map(plan.zones
    .filter(zone => zone.biome === "natural" && zone.materials?.continuousGround)
    .map(zone => [zone.tileSet, { seed: seedFor(spec.seed, zone.tileSet + "/ground"), relief: zone.relief }]));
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
  const sculpted = (campaign?.features ?? []).filter(f => f.form === "hill" || f.form === "basin");
  const foothills = (campaign?.features ?? []).filter(f => f.form === "massif");
  const sculptedWeight = (f: (typeof sculpted)[number], x: number, y: number) => {
    const dx = (x - f.x) / f.rx, dy = (y - f.y) / f.ry;
    const irregular = 1 + 0.11 * Math.sin(3 * Math.atan2(dy, dx) + f.rotation!);
    return smoothstep(1 - Math.hypot(dx, dy) / irregular);
  };
  const fitWoodland = woodland && regionalGround && Math.min(width, height) >= 80 && Math.max(width, height) <= 160;
  const ruralJunction = fitWoodland ? findRuralJunction(spec, plan)?.zone.id : undefined;
  const paintedRoutes = plan.routes.filter(route => route.kind !== "passage").map(route => {
    if (woodland && route.surfaceClass) {
      const road = ruralRouteProfile(route, ruralJunction);
      if (region !== "BelShir") return road;
      const scale = route.surfaceClass === "main" ? .87 : route.surfaceClass === "service" ? .68 : .57;
      return { ...road, width: road.width * scale, trail: road.trail.map(knot => ({ ...knot, width: knot.width * scale })) };
    }
    if (!("paintWidth" in route) || typeof route.paintWidth !== "number" || route.paintWidth === route.width)
      return route;
    const scale = route.paintWidth / route.width;
    return { ...route, width: route.paintWidth,
      trail: route.trail?.map(knot => ({ ...knot, width: scale * knot.width })) };
  });
  function distanceToRoutes(
    x: number, y: number, routes = paintedRoutes, appearance?: RegionalRoadFootprint,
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
        appearance.through = route.surfaceClass ? route.surfaceClass === "main" :
          route.central === true || route.width >= 3.5;
        appearance.fromJunction = Math.min(projection.along, route.length - projection.along);
      }
    }
    return distance;
  }
  const objectivePad = campaign ? regionalObjectivePad(spec, plan, structures) : undefined;
  const jungleSites = fitJungleSites(spec, plan, structures);
  const regionalHills = campaign ? regionalRelief(spec, plan, structures, objectivePad,
    p => Math.min(stagePadClearance(p), jungleSites.length ? jungleSiteClearance(jungleSites, p) - 2 : Infinity)) : undefined;
  const fields = (plan.farmPlots ?? []).filter(plot => plot.access);
  const hillSamples = regionalHills ? new Float32Array((width + 1) * (height + 1)) : undefined;
  const urbanLots = spec.cityRidges ? structures.tarsonisBlocks.filter(b=>b.habitat==="ruins") : [];
  const forestBackdrop = region === "BelShir" && regionalGround ? spec.playableBounds : undefined;
  const backdropSeed = seedFor(spec.seed, "jungle backdrop");
  // Liquid is placed on eight-cell tiles. Keep other shallow folds above its
  // surface within those tiles, and fade the height floor over adjacent land.
  const liquidFloor = structures.pools.length ? new Float32Array((width + 1) * (height + 1)) : undefined;
  const basinWaterAreas = poolWaterAreas(structures.pools, width, height);
  if (liquidFloor) for (const area of basinWaterAreas)
    for (let y = Math.max(0, area.minY - 4); y <= Math.min(height, area.maxY + 4); y++)
      for (let x = Math.max(0, area.minX - 4); x <= Math.min(width, area.maxX + 4); x++) {
        const weight = smoothstep(1 + Math.min(0, areaDistance(area, { x, y })) / 4);
        const vertex = y * (width + 1) + x;
        liquidFloor[vertex] = Math.max(liquidFloor[vertex], (basinWaterHeight + .12) * weight);
      }
  const shapeRelief = () => {
    const districtGrade = portDistrictGrader(spec, plan.routes);
    for (let y = 0; y <= height; y++)
      for (let x = 0; x <= width; x++) {
        const mirror =
          spec.mode === "ladder" && (y > height / 2 || (y === height / 2 && x > width / 2));
        const sx = mirror ? width - x : x,
          sy = mirror ? height - y : y;
        const zone = zoneAt(sx, sy);
        let relief = reliefAt(zone, sx, sy);
        const boundary = naturalBoundary?.(plan.zones.indexOf(zone), sx, sy);
        if (boundary)
          relief += boundary.weight(sx, sy) * (reliefAt(plan.zones[boundary.neighbor], sx, sy) - relief);
        for (const f of sculpted)
          if (f.zone === zone.id)
            relief += (f.form === "hill" ? 3.2 : -2.75) * sculptedWeight(f, sx, sy);
        for (const f of foothills)
          if (f.zone === zone.id)
            relief += 1.6 * sculptedWeight(f, sx, sy);
        const road = Math.min(distanceToRoutes(sx, sy, plan.routes),
          railDistanceAt(sx, sy, railClearWidth + 4) - railClearWidth);
        const ambient = regionalHills?.at({ x: sx, y: sy }, road) ?? 0;
        if (hillSamples) hillSamples[y * (width + 1) + x] = ambient;
        const blend = Math.max(
          0,
          Math.min(
            1,
            road / 4,
            (Math.hypot(sx - zone.center.x, sy - zone.center.y) - 8) / 3,
            ...plan.expansions.map((p) => (Math.hypot(sx - p.x, sy - p.y) - 8) / 3),
          ),
        );
        const old = state.heights.z(x, y);
        const bankRelief = shorelines.reduce((lift, b) => {
          const weight = shorelineWeight(b, sx, sy);
          const irregular = 0.8 + 0.48 * valueNoise(sx / 6, sy / 6, b.seed);
          return (
            lift +
            weight * irregular * smoothstep(road / 3) * (zone.biome === "engineered" ? 1.35 : 0.55)
          );
        }, 0);
        const depth = riverDepth(x, y, structures);
        const dryDepth = structures.dryCuts?.reduce((deep,cut)=>Math.max(deep,poolDepth(x,y,cut)),0) ?? 0;
        const backdrop = forestBackdrop && depth < .08 ? jungleBackdropLift(x, y, forestBackdrop, backdropSeed) : 0;
        let heightAtPoint = Math.max(4 + relief * blend + ambient + bankRelief,
          liquidFloor?.[y * (width + 1) + x] ?? -Infinity) + backdrop - depth - dryDepth * .86;
        if (!depth && !dryDepth && road > 1 && urbanLots.length) {
          let weight = 0;
          for (const lot of urbanLots) {
            const dx=Math.abs(x-lot.center.x), dy=Math.abs(y-lot.center.y);
            if (dx<9 && dy<9) weight=Math.max(weight,smoothstep((9-Math.max(dx,dy))/4));
          }
          heightAtPoint += weight * smoothstep((road-1)/3) * (4.38-heightAtPoint);
        }
        if (!depth && !dryDepth && road > 1) for (const scene of structures.railScenes) {
          if (scene.architecture) continue;
          const d = areaDistance(scene.floor, {x,y});
          if (d < -3) continue;
          const weight = smoothstep((d+3)/4) * smoothstep((road-1)/3);
          const deck = scene.kind === "cut" ? 5.3 + .3*valueNoise(x/4,y/5,spec.seed) : 4.32;
          heightAtPoint += weight*(deck-heightAtPoint);
        }
        if (!depth) for (const lot of structures.tarsonisQuarters) {
          const distance = areaDistance(lot.area, { x, y });
          if (distance < -2.35) continue;
          const terrace = 4.68 + (lot.shore ? .34 : 0);
          const weight = smoothstep((distance + 2.35) / 2.8) * smoothstep((road - 1.15) / 2.2);
          heightAtPoint += weight * (terrace - heightAtPoint);
        }
        if (!depth) for (const bank of structures.tarsonisBanks) {
          const weight = smoothstep((areaDistance(bank.area, { x, y }) + 1.25) / 2.25) *
            smoothstep((road - 1.15) / 2.2);
          heightAtPoint += weight * (4.72 - heightAtPoint);
        }
        if (regionalHills && objectivePad && depth < .08) {
          const distance = Math.hypot(x - objectivePad.center.x, y - objectivePad.center.y);
          const weight = 1 - smoothstep((distance - objectivePad.radius) / 3);
          heightAtPoint += weight * (4 - heightAtPoint);
        }
        for (const field of fields) {
          const weight = 1 - smoothstep(farmClearance(field, { x: sx, y: sy }) / 4);
          heightAtPoint += weight * (4 - heightAtPoint);
        }
        let influenced = false;
        for (const [id, pad] of pads) {
          const distance = Math.hypot(x - pad.center.x, y - pad.center.y);
          const weight = 1 - smoothstep((distance - pad.radius) / padBlendWidth);
          if (!weight) continue;
          if (depth > 0 || influenced) throw Error("WORLD_STAGE_PAD_OVERLAP: " + id);
          influenced = true;
          heightAtPoint += weight * (pad.height - heightAtPoint);
        }
        for (const yard of workYards) heightAtPoint = gradeWorkYard(yard, { x, y }, heightAtPoint);
        for (const block of freightBlocks) {
          const weight = smoothstep((areaDistance(block.floor, { x, y }) + 1.8) / 1.8);
          heightAtPoint += weight * (4.29 - heightAtPoint);
        }
        if (railSegments.length) {
          const keepRelief = smoothstep((railDistanceAt(sx, sy, railClearWidth + 4) - railClearWidth) / 4);
          heightAtPoint = 4 + keepRelief * (heightAtPoint - 4);
        }
        if (plan.portCells) heightAtPoint += portCellGrade(plan.portCells, { x, y }, plan.routes);
        heightAtPoint += districtGrade({ x, y });
        state.sync!.delta(x, y, state.heights.setZ(x, y, heightAtPoint) - old);
      }
    buildPortRelief(state, spec, plan);
    const clearWorkYardStrokes = (rows: ReturnType<typeof cliffRowsFromCells>) => {
      if (!plan.workYards) return rows;
      const cells = [];
      for (const row of rows)
        for (let y = row.minY + 1; y < row.maxY; y += 2)
          for (let x = row.minX + 1; x < row.maxX; x += 2)
            if (workYardClearance(plan.workYards, { x, y }) > 3.2) cells.push({ x, y });
      return cliffRowsFromCells(cells);
    };
    for (const feature of campaign?.features ?? [])
      for (const area of clearWorkYardStrokes(feature.strokes))
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: feature.form === "ravine" ? 0 : 2, cliffSet: feature.cliffSet },
        });
    for (const feature of campaign?.features ?? [])
      for (const area of clearWorkYardStrokes(feature.peak ?? []))
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: 3, cliffSet: feature.cliffSet },
        });
    const hillCliff = campaign?.zones[0].cliffSet ?? -1;
    const terrainLevel = (x: number, y: number) => state.heights.mask(x, y) & 255;
    const paintVolcanicRidges = (ridges: readonly RedstoneRidge[]) => {
      for (const ridge of ridges) {
        for (const area of ridge.rows)
          editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: 0 } });
        for (const area of ridge.crown?.rows ?? [])
          editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 3, cliffSet: 0 } });
      }
    };
    const fitCanyons = () => volcanic && regionalHills && hillCliff >= 0 && spec.shoreRoads && !spec.stages &&
      Math.max(width, height) <= 120
      ? planRedstoneCanyons(spec, structures.pools, regionalHills.rangeClearance, terrainLevel, plan.regionalMassif)
      : undefined;
    let canyons = fitCanyons();
    const regionalMassif = hillCliff >= 0 && !canyons?.cuts.some(cut => cut.principal) ? plan.regionalMassif : undefined;
    const massifRows = regionalMassif?.rows ?? [];
    for (const area of massifRows)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: hillCliff } });
    if (massifRows.length && canyons) canyons = fitCanyons();
    for (const cut of canyons?.cuts ?? []) for (const area of cut.rows)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 0, cliffSet: hillCliff } });
    const reservedRidges = volcanic && regionalHills && regionalGround && hillCliff >= 0 && spec.shoreRoads &&
      !spec.stages && Math.min(width, height) >= 80 && Math.max(width, height) <= 96
      ? redstoneRidges(spec, plan, structures.pools, terrainLevel, objectivePad, { stage: "reserve" }, stagePadClearance) : [];
    const agriaForestCrests = region === "Agria" && regionalHills && regionalGround && hillCliff >= 0 &&
      spec.shoreRoads && !spec.stages && Math.max(width, height) <= 120
      ? planAgriaForestCrests(spec, plan, structures, terrainLevel, objectivePad) : [];
    const crestRows = agriaForestCrests.flatMap(crest => crest.rows);
    const crestTops = agriaForestCrests.flatMap(crest => crest.crown);
    for (const area of crestRows)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: hillCliff } });
    for (const area of crestTops)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 3, cliffSet: hillCliff } });
    const crestClearance = (p: Point2) => {
      let clearance = Infinity;
      for (const row of crestRows) clearance = Math.min(clearance, -areaDistance(row, p) - 2);
      return clearance;
    };
    const rangeClearance = (p: Point2) => Math.min(regionalHills?.rangeClearance(p) ?? Infinity,
      jungleSiteClearance(jungleSites, p),
      canyons?.clearOfRim(p) ?? Infinity, crestClearance(p));
    const rangeLevel = (x: number, y: number) =>
      (canyons && canyons.clearOfRim({ x, y }) <= 0) || crestClearance({ x, y }) <= 0 ? 0 : terrainLevel(x, y);
    const hillTerraces = hillCliff >= 0 ?
      regionalHills?.terraces(rangeLevel) ?? [] : [];
    const hollows = hillTerraces.filter(terrace => terrace.level === 0);
    const raisedTerraces = hillTerraces.filter(terrace => terrace.level === 2);
    const dryFootprints = hollows.flatMap(terrace => terrace.rows);
    // Reserve dry hollows while fitting surrounding ridges without creating
    // a native level-zero void in the heightfield.
    const regionalLevel = (x: number, y: number) => dryFootprints.some(row =>
      x >= row.minX && x <= row.maxX && y >= row.minY && y <= row.maxY) ? 0 : rangeLevel(x, y);
    for (const terrace of raisedTerraces)
      for (const area of terrace.rows)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: terrace.level, cliffSet: hillCliff } });
    for (const terrace of raisedTerraces)
      for (const area of terrace.cap)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 3, cliffSet: hillCliff } });
    for (const edge of structures.edges) {
      if (!edge.area) continue;
      const cliffSet = campaign?.zones.find((zone) => zone.id === edge.zone)?.cliffSet ?? -1;
      if (cliffSet < 0) throw Error("WORLD_EDGE_CLIFF_SET_UNAVAILABLE: " + edge.zone);
      editNativeGeometry(state, {
        op: "cliff.paint",
        area: edge.area,
        parameters: { level: 2, cliffSet },
      });
    }
    const contourCliffs = structures.contours.flatMap(contour => {
      if (!sets[contour.bank].textures.includes(contour.material))
        throw Error("WORLD_SITE_CONTOUR_MATERIAL_UNAVAILABLE: " + contour.id + "/" + contour.material);
      if (contour.cliffLevel === undefined) return [];
      const cliffSet = contour.cliff ? mainSet.cliffs.indexOf(contour.cliff)
        : campaign?.zones.find(zone => zone.id === contour.zone)?.cliffSet ?? 0;
      if (cliffSet < 0) throw Error("WORLD_SITE_CONTOUR_CLIFF_UNAVAILABLE: " + contour.id);
      return [{ ...contour, level: contour.cliffLevel, cliffSet }];
    });
    const paintContourCliff = ({ area, level, cliffSet }: (typeof contourCliffs)[number]) =>
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level, cliffSet } });
    contourCliffs.filter(contour => !contour.terrace).forEach(paintContourCliff);
    const terraces = [...structures.facility.terraces].sort((a, b) => a.level - b.level).map((t) => {
      const cliffSet = t.cliff ? mainSet.cliffs.indexOf(t.cliff)
        : campaign?.zones.find((zone) => zone.id === t.zone)?.cliffSet ?? -1;
      if (cliffSet < 0) throw Error("WORLD_FACILITY_CLIFF_SET_UNAVAILABLE: " + t.id);
      editNativeGeometry(state, {
        op: "cliff.paint",
        area: t.footprint ?? t.area,
        parameters: { level: t.level, cliffSet },
      });
      return { ...t, cliffSet };
    });
    contourCliffs.filter(contour => contour.terrace).forEach(paintContourCliff);
    for (const bank of structures.embankments) {
      const cliffSet = campaign?.zones.find((zone) => zone.id === bank.zone)?.cliffSet ?? -1;
      if (cliffSet < 0) throw Error("WORLD_EMBANKMENT_CLIFF_SET_UNAVAILABLE: " + bank.zone);
      for (const step of bank.steps)
        for (const area of [step.area, ...step.wings])
          editNativeGeometry(state, {
            op: "cliff.paint",
            area,
            parameters: { level: step.level, cliffSet },
          });
      for (const step of bank.steps)
        editNativeGeometry(state, {
          op: "ramp.create",
          parameters: {
            center: step.center,
            direction: bank.direction,
            lowerLevel: step.level - 1,
            cliffSet,
          },
        });
      if (bank.lift > 0) {
        const top = bank.steps.at(-1)!;
        const { area, center, level } = top;
        for (let y = area.minY - 4; y <= area.maxY + 4; y++)
          for (let x = area.minX - 4; x <= area.maxX + 4; x++) {
            if (x < 0 || x > width || y < 0 || y > height) continue;
            const old = state.heights.z(x, y);
            const onTerrace = (state.heights.mask(x, y) & 255) >= level;
            const along = bank.alongY ? y - center.y : x - center.x;
            const lateral = bank.alongY ? x - center.x : y - center.y;
            const onRamp = Math.abs(along) <= 2 && Math.abs(lateral) <= 2;
            const weight = onRamp
              ? Math.max(0, Math.min(1, (old - 4 - (level - 2) * 2) / 2))
              : Number(onTerrace);
            if (weight > 0)
              state.sync!.delta(x, y, state.heights.setZ(x, y, old + bank.lift * weight) - old);
          }
      }
    }
    for (const t of terraces)
      for (const stair of t.stairs)
        editNativeGeometry(state, {
          op: "ramp.create",
          parameters: {
            center: stair.center,
            direction: stair.direction,
            lowerLevel: t.level - 1,
            cliffSet: t.cliffSet,
          },
        });
    const brief = worldDefenseBrief(spec, plan);
    const defense = brief && planDefenseLayout(brief, terrainLevel, plan.defense,
      fields.length || railSegments.length ? point =>
        fields.some(field => farmClearance(field, point) < 1.5) ||
        railDistanceAt(point.x, point.y, railClearWidth + 1.5) < railClearWidth + 1.5 : undefined);
    const naturalVolcanicRidges = campaign && volcanic && plan.defense &&
      plan.zones.every(z => z.tileSet === "Redstone" && z.biome === "natural" && !z.composition) &&
      !structures.crossings.length && !structures.chambers.length && !structures.edges.length &&
      !structures.facility.grounds.length && !structures.facility.spaces.length && !defense?.access;
    const ridges = naturalVolcanicRidges ?
      redstoneRidges(spec, plan, structures.pools, regionalLevel, objectivePad, undefined, stagePadClearance) : [];
    paintVolcanicRidges(ridges);
    const regionalRanges = regionalHills && hillCliff >= 0 ? planRegionalRanges([
      ...raisedTerraces,
      ...(campaign?.features ?? []).filter(feature => feature.form !== "ravine" && feature.strokes.length)
        .map(feature => ({ center: { x: feature.x, y: feature.y }, rows: clearWorkYardStrokes(feature.strokes) })),
      ...ridges,
    ], rangeClearance, regionalLevel,
      seedFor(spec.seed, "regional ridges"), Math.min(width, height) < 120 ? 1 : 3,
      regionalHills.features.filter(feature => feature.amplitude > 0).map(feature => feature.center)) : [];
    for (const range of regionalRanges) for (const area of range.rows)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: hillCliff } });
    const uplandSeed = seedFor(spec.seed, "regional uplands");
    const regionalUplands = regionalHills && hillCliff >= 0 ? planRegionalUplands(regionalRanges, width, height,
      rangeClearance, regionalLevel, uplandSeed) : [];
    for (const upland of regionalUplands) {
      for (const area of upland.rows)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: hillCliff } });
      const adjusted = new Set<number>();
      for (const cell of upland.interior)
        for (let y = cell.y - 1; y <= cell.y + 1; y++)
          for (let x = cell.x - 1; x <= cell.x + 1; x++) {
            const vertex = y * (width + 1) + x;
            if (adjusted.has(vertex) || (state.heights.mask(x, y) & 255) !== 2) continue;
            adjusted.add(vertex);
            const fold = .62 * valueNoise(x / 13, y / 13, uplandSeed + 4) +
              .19 * valueNoise(x / 5, y / 5, uplandSeed + 5);
            const old = state.heights.z(x, y);
            state.sync!.delta(x, y, state.heights.setZ(x, y, old + fold) - old);
          }
    }
    const valleyWall = regionalHills && spec.shoreRoads && !spec.stages && hillCliff >= 0 ?
      planValleyWall(plan.routes, structures.pools, rangeClearance,
        regionalLevel, seedFor(spec.seed, "valley walls")) : undefined;
    for (const area of valleyWall?.rows ?? [])
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: hillCliff } });
    const escarpments = regionalHills && hillCliff >= 0 ? planNaturalEscarpments(width, height,
      regionalLevel, p => Math.min(rangeClearance(p),
        ...(valleyWall?.rows.map(row => -areaDistance(row, p) - 2) ?? [])),
      seedFor(spec.seed, "natural escarpments")) : undefined;
    for (const { area, level } of escarpments?.edits ?? [])
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level, cliffSet: hillCliff } });
    for (const summit of escarpments?.summits ?? [])
      for (const area of summit.rows)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 3, cliffSet: hillCliff } });
    const regionalOutcrops = regionalHills && hillCliff >= 0 && Math.max(width, height) <= 120
      ? planRegionalOutcrops(width, height, p => Math.min(rangeClearance(p),
        ...(valleyWall?.rows.map(row => -areaDistance(row, p) - 2) ?? [])),
        regionalLevel, seedFor(spec.seed, "regional outcrops")) : [];
    for (const outcrop of regionalOutcrops)
      for (const area of outcrop.rows)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: hillCliff } });
    const regionalBaseContours = defense && regionalHills && regionalGround && spec.shoreRoads &&
      !spec.stages && Math.max(width, height) <= 120
      ? planRegionalBaseContours(spec, plan, structures, defense.bases, terrainLevel, objectivePad) : [];
    if (defense) {
      for (const op of defense.cliffs) editNativeGeometry(state, op);
      for (const contour of regionalBaseContours) for (const area of contour.rows)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 2, cliffSet: 0 } });
      for (const op of defense.ramps) editNativeGeometry(state, op);
    }
    // Reserve the same district boundaries for trains, cliffs and surface paint.
    // Clip the two-cell native skirt at real ramp mouths and service roads.
    const districtCliffs = [...(spec.cityRidges ?? []), ...structures.railScenes
      .filter(scene => scene.kind === "cut").map(scene => scene.floor.points)];
    for (const outline of districtCliffs) {
      const area = { type: "polygon" as const, points: outline };
      const cells = [];
      for (let y = 3; y < height - 3; y += 2) for (let x = 3; x < width - 3; x += 2) {
        const p = { x, y };
        if (areaDistance(area, p) < 0 || terrainLevel(x,y) !== 1 ||
            freightPlanClearance(plan.freightArchitecture, p) < 3.2 ||
            railDistanceAt(x,y,9) < 9 || distanceToRoutes(x,y,plan.routes) < 4 ||
            plan.zones.some(zone => Math.hypot(x-zone.center.x,y-zone.center.y) < 8) ||
            plan.defense?.bases.some(base => areaDistance(base.bounds,p) > -2 ||
              base.gates.some(g => segmentDistance(p,g.top,g.landing) < 7))) continue;
        cells.push(p);
      }
      for (const row of cliffRowsFromCells(cells)) editNativeGeometry(state, {op:"cliff.paint",area:row,
        parameters:{level:2,cliffSet:Math.max(0,mainSet.cliffs.indexOf("TarsonisCliff1"))}});
    }
    const interchangeDecks = plan.interchanges?.flatMap(junction => junction.decks) ?? [];
    for (const block of freightBlocks)
      editNativeGeometry(state, { op: "cliff.paint", area: block.ledge,
        parameters: { level:2, cliffSet:Math.max(0, mainSet.cliffs.indexOf("TarsonisCliff1")) } });
    for (const area of interchangeDecks)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: {
        level: 2, cliffSet: Math.max(0, mainSet.cliffs.indexOf("TarsonisCliff1")),
      } });
    const signalTerraces = buildFreightTerraces(spec, plan, structures, state,
      Math.max(0,mainSet.cliffs.indexOf("TarsonisCliff1")));
    const dryFloors = regionalHills && hollows.length
      ? sculptRegionalDryFloors(state, hollows, regionalHills.rangeClearance,
        seedFor(spec.seed, "regional dry floor"),
        liquidFloor && ((x, y) => liquidFloor[y * (width + 1) + x]))
      : undefined;
    const lowlands = volcanic && regionalHills && regionalGround && !spec.stages
      ? sculptVolcanicLowlands(state, spec, plan, structures, valleyWall, objectivePad) : undefined;
    let volcanicRims;
    if (naturalVolcanicRidges && spec.shoreRoads && Math.max(width, height) <= 96) {
      const compactRidges = redstoneRidges(spec, plan, structures.pools, regionalLevel, objectivePad,
        { stage: "finish", ridges, nativeLevel: terrainLevel }, stagePadClearance);
      paintVolcanicRidges(compactRidges);
      ridges.push(...compactRidges);
    }
    if (volcanic && regionalHills && regionalGround && plan.defense && hillCliff >= 0 &&
        spec.shoreRoads && !spec.stages && Math.max(width, height) <= 120) {
      const bases = plan.defense.bases;
      const gates = bases.flatMap(base => base.gates);
      const rimClearance = (p: Point2) => Math.min(
        p.x - 3, width - 3 - p.x, p.y - 3, height - 3 - p.y,
        ...plan.routes.map(route => routeEdgeDistance(p, route) - .85),
        ...bases.map(base => -areaDistance(base.bounds, p) - 1.5),
        ...gates.map(gate => segmentDistance(p, gate.top, gate.landing) - 4.25),
        ...structures.pools.map(pool => pool.outline
          ? -areaDistance(pool.outline, p) - 2.5
          : -areaDistance(pool.bounds, p) - 2.5),
        objectivePad ? Math.hypot(p.x - objectivePad.center.x, p.y - objectivePad.center.y) - objectivePad.radius - 1
          : Infinity,
      );
      volcanicRims = planNaturalEscarpments(width, height, terrainLevel, rimClearance,
        seedFor(spec.seed, "volcanic cliff rims"), true);
      for (const { area, level } of volcanicRims.edits)
        editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level, cliffSet: 0 } });
    }
    const fittedReserves = reservedRidges.filter(ridge => {
      if (ridges.some(other => other.crown &&
          Math.hypot(other.center.x - ridge.center.x, other.center.y - ridge.center.y) < 16)) return false;
      // Recheck the full lower skirt against the finished native ground.
      // A mixed level-one and level-two shoulder can support the mesa,
      // provided it joins neither a canyon floor nor an existing upper crown.
      for (const row of ridge.rows)
        for (let y = row.minY - 2; y <= row.maxY + 2; y += 2)
          for (let x = row.minX - 2; x <= row.maxX + 2; x += 2) {
            const level = terrainLevel(x, y);
            if (level !== 1 && level !== 2) return false;
          }
      return true;
    });
    paintVolcanicRidges(fittedReserves);
    ridges.unshift(...fittedReserves);
    if (canyons && plan.defense && Math.min(width, height) >= 80 && Math.max(width, height) <= 120) {
      const runs = Math.max(width, height) > 96 ? 6 : 1;
      for (let index = 0; index < runs; index++) {
        const sideCanyon = fitRedstoneSideCanyon(spec, plan, structures.pools, terrainLevel, canyons.cuts, objectivePad, index >= 3);
        if (!sideCanyon) break;
        for (const area of sideCanyon.rows)
          editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 0, cliffSet: hillCliff } });
        canyons.cuts.push(sideCanyon);
      }
    }
    let redstoneCauseway = volcanic && regionalHills && regionalGround && defense && spec.shoreRoads &&
      !spec.stages && Math.max(width, height) <= 120
      ? planRedstoneCauseway(spec, plan, state, structures, objectivePad) : undefined;
    if (!redstoneCauseway && canyons && plan.defense && Math.max(width, height) > 96) {
      const interior = fitRedstoneSideCanyon(spec, plan, structures.pools, terrainLevel, canyons.cuts, objectivePad,
        false, true);
      if (interior) {
        for (const area of interior.rows)
          editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level: 0, cliffSet: hillCliff } });
        canyons.cuts.push(interior);
        redstoneCauseway = planRedstoneCauseway(spec, plan, state, structures, objectivePad);
      }
    }
    if (redstoneCauseway) {
      for (const area of redstoneCauseway.rows)
        editNativeGeometry(state, { op: "cliff.paint", area,
          parameters: { level: 1, cliffSet: hillCliff } });
      gradeRedstoneCauseway(state, redstoneCauseway);
    }
    const redstoneCliffFinish = volcanic && regionalHills && regionalGround && defense &&
      spec.shoreRoads && !spec.stages && Math.max(width, height) <= 120
      ? finishRedstoneCliffs(width, height, terrainLevel, p => Math.min(
          ...plan.routes.map(route => routeEdgeDistance(p, route) - 1.65),
          ...defense.bases.map(base => -areaDistance(base.bounds, p)),
          redstoneCauseway ? -areaDistance(redstoneCauseway.area, p) - 2 : Infinity,
          ...defense.bases.flatMap(base => base.gates.map(gate => segmentDistance(p, gate.top, gate.landing) - 5.2)),
          ...structures.pools.map(pool => -areaDistance(pool.outline ?? pool.bounds, p) - 3),
          objectivePad ? Math.hypot(p.x - objectivePad.center.x, p.y - objectivePad.center.y) - objectivePad.radius - 1
            : Infinity,
        )) : undefined;
    for (const { area, level } of redstoneCliffFinish?.edits ?? [])
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level, cliffSet: hillCliff } });
    const redstoneTalus = volcanic && regionalHills && regionalGround && Math.max(width, height) <= 120
      ? planRedstoneTalus(state, spec, plan, structures.pools, objectivePad) : [];
    const redstoneWaysides = volcanic && regionalHills && regionalGround && defense &&
      spec.shoreRoads && !spec.stages && Math.max(width, height) <= 120
      ? planRedstoneWaysides(state, spec, plan, structures, objectivePad) : [];
    return {
      defense, redstoneWaysides, redstoneCauseway, hillCliff, ridges, regionalRanges, regionalUplands,
      regionalOutcrops, escarpments, volcanicRims, valleyWall, massifRows, regionalBaseContours,
      crestTops, terrainLevel, canyons, dryFloors, lowlands, interchangeDecks, signalTerraces,
      redstoneTalus, regionalMassif, redstoneCliffFinish, raisedTerraces, agriaForestCrests,
    };
  };
  const {
    defense, redstoneWaysides, redstoneCauseway, hillCliff, ridges, regionalRanges, regionalUplands,
    regionalOutcrops, escarpments, volcanicRims, valleyWall, massifRows, regionalBaseContours,
    crestTops, terrainLevel, canyons, dryFloors, lowlands, interchangeDecks, signalTerraces,
    redstoneTalus, regionalMassif, redstoneCliffFinish, raisedTerraces, agriaForestCrests,
  } = shapeRelief();
  const paintMaterials = () => {
    const campaignRoadside = regionalHills && regionalGround && defense &&
      spec.shoreRoads && !spec.stages && Math.max(width, height) <= 120;
    const ruralWoodland = fitWoodland ? shapeRuralWoodland(state, spec, plan, structures, objectivePad) : [];
    const roadsideYards = region === "Agria" && campaignRoadside
      ? planAgriaRoadside(state, spec, plan, structures, objectivePad) : [];
    const redstoneDrainage = volcanic && campaignRoadside
      ? shapeRedstoneDrainage(state, spec, plan, structures, objectivePad, redstoneWaysides) : undefined;
    const redstoneLavaArms = volcanic && campaignRoadside && !spec.fortifiedAccess && !spec.sharedPalette &&
      plan.zones.every(zone => zone.tileSet === "Redstone" && zone.biome === "natural" && !zone.composition)
      ? shapeRedstoneLavaArms(state, spec, plan, structures, redstoneWaysides,
        redstoneCauseway?.approach, objectivePad, hillCliff) : undefined;
    if (defense) verifyDefenseGround(defense,state);
    const dryFloorSlot = sets[0].textures.indexOf(volcanic ? "RedstoneRough" : "AgriaRock");
    const rooms = structures.chambers.flatMap((room) => {
      if (!room.room) return [];
      const textures = sets[room.bank].textures;
      const floor = textures.indexOf(room.room.floor);
      const trim = room.room.trim ? textures.indexOf(room.room.trim) : floor;
      if (floor < 0 || trim < 0) throw Error("WORLD_ROOM_MATERIAL_UNAVAILABLE: " + room.id);
      return [{ ...room, floor, trim }];
    });
    const featureDistance = (x: number, y: number, id?: string) => {
      let closest = Infinity;
      for (const f of campaign?.features ?? []) {
        if (id !== undefined && f.zone !== id) continue;
        const distance = (Math.hypot((x - f.x) / f.rx, (y - f.y) / f.ry) - 1) * Math.min(f.rx, f.ry);
        if (Math.abs(distance) < Math.abs(closest)) closest = distance;
      }
      return closest;
    };
    const weights = new Int16Array(8), neighborWeights = new Int16Array(8);
    if (jungleSites.length) sculptJungleSites(state, spec, plan, jungleSites, hillCliff);
    const jungleStonework = plan.routes.some(route => route.stoneRoad) ?
      planJungleStonework(spec, plan, state, structures, point => jungleSiteClearance(jungleSites, point)) : undefined;
    if (jungleStonework) gradeJungleStonework(state, jungleStonework);
    const jungleWaterworks = structures.pools.some(pool => pool.shape === "terraced" || pool.shape === "temple") ?
      planJungleWaterworks(spec, plan, state, structures, point => jungleSiteClearance(jungleSites, point)) : undefined;
    if (jungleWaterworks) gradeJungleWaterworks(state, jungleWaterworks);
    const jungleExpedition = planJungleExpedition(spec, plan, state, structures, jungleSites,
      point => waterworksClearance(jungleWaterworks, point));
    const contourGrades: TerrainOperation[] = structures.contours.flatMap(({ area, grade }) => grade ? [{
      op: grade.offset < 0 ? "height.lower" : "height.raise",
      area,
      amount: Math.abs(grade.offset),
      edgeBlend: grade.feather,
    }] : []);
    if (contourGrades.length) applyOperations(state, contourGrades);
    let transitionTexels = 0;
    let regionalGroundTexels = 0;
    const volcanicStone = volcanic ? sets[0].textures.indexOf("RedstoneRock") : -1;
    const crackSlot = volcanic ? sets[0].textures.indexOf("RedstoneLavaCracks") : -1;
    const ridgeRows = [...ridges, ...regionalRanges, ...regionalUplands, ...regionalOutcrops].flatMap(ridge => ridge.rows)
      .concat(ridges.filter(ridge => ridge.role === "summit").flatMap(ridge => ridge.crown?.rows ?? []),
        escarpments?.summits.flatMap(summit => summit.rows) ?? [],
        escarpments?.edits.filter(edit => edit.level === 2).map(edit => edit.area) ?? [],
        volcanicRims?.edits.filter(edit => edit.level === 2).map(edit => edit.area) ?? [])
      .concat(valleyWall?.rows ?? [], massifRows, regionalBaseContours.flatMap(contour => contour.rows));
    const ridgeSlot = ridgeRows.length ?
      sets[0].textures.indexOf(woodland?.stone ?? (volcanic ? "RedstoneRock" : "AgriaRock")) : -1;
    const hillSlot = regionalHills ? sets[0].textures.indexOf(woodland?.soil ?? (volcanic ? "RedstoneFossils" : "AgriaDirtRough")) : -1;
    const ridgeShoulders = regionalGround && ridgeSlot >= 0 ? new Float32Array(width * height) : undefined;
    if (ridgeShoulders) for (const row of ridgeRows)
      for (let y = Math.max(0, row.minY - 2); y < Math.min(height, row.maxY + 2); y++)
        for (let x = Math.max(0, row.minX - 2); x < Math.min(width, row.maxX + 2); x++) {
          const index = y * width + x;
          const weight = smoothstep((2 + areaDistance(row, { x: x + .5, y: y + .5 })) / 2);
          ridgeShoulders[index] = Math.max(ridgeShoulders[index], weight);
        }
    const foliageSlot = crestTops.length ? sets[0].textures.indexOf("AgriaFoliage") : -1;
    const fieldVergeSlot = region === "Agria" && campaignRoadside ? sets[0].textures.indexOf("AgriaFoliage") : -1;
    const fieldBeds = fieldVergeSlot < 0 ? [] : fields.map(plot => ({ plot, area: farmBed(plot) }));
    const fieldVergeSeed = seedFor(spec.seed, "field verge");
    const landformMarginSlot = campaignRoadside
      ? sets[0].textures.indexOf(volcanic ? "RedstoneRough" : "AgriaFoliage") : -1;
    const landformMarginSeed = seedFor(spec.seed, "landforms along roads");


    const crestSeed = seedFor(spec.seed, "Agria crest foliage");
    const crestCover = foliageSlot >= 0 ? new Float32Array((width + 1) * (height + 1)) : undefined;
    if (crestCover) for (const row of crestTops)
      for (let y = Math.max(0, row.minY - 4); y <= Math.min(height, row.maxY + 4); y++)
        for (let x = Math.max(0, row.minX - 4); x <= Math.min(width, row.maxX + 4); x++) {
          const index = y * (width + 1) + x;
          const weight = smoothstep((4 + areaDistance(row, { x, y })) / 4);
          crestCover[index] = Math.max(crestCover[index], weight);
        }
    const crackSeed = seedFor(spec.seed, "Redstone/ridge-material");
    // Dry freight districts have broad patches of worn grass and dirt between paved compounds.
    const freightSoil = spec.districtDrainage === "dry" ? {
      grass: sets[0].textures.indexOf("TarsonisGrass"), dirt: sets[0].textures.indexOf("TarsonisDirt"),
      concrete: sets[0].textures.indexOf("TarsonisConcrete"), detail: sets[0].textures.indexOf("TarsonisDetail"),
      weights: new Int16Array(8), seed: seedFor(spec.seed, "freight wasteland"),
    } : undefined;
    if (freightSoil && [freightSoil.grass, freightSoil.dirt, freightSoil.concrete, freightSoil.detail].some(slot => slot < 0))
      throw Error("WORLD_DISTRICT_GROUND_UNAVAILABLE");
    let vergeShare = 0;
    const railBed = new Int16Array(8);
    let railCell: typeof railSegments = [];
    if (railSegments.length) {
      const gravel = sets[0].textures.indexOf("TarsonisRubble"), wear = sets[0].textures.indexOf("TarsonisDetail");
      if (gravel < 0 || wear < 0) throw Error("WORLD_RAILWAY_BALLAST_UNAVAILABLE");
      railBed[gravel] = 9;
      railBed[wear] = 6;
    }
    const writeWeights = (x: number, y: number, totals: Uint16Array) => {
      if (freightSoil && vergeShare > 0) {
        const px = (x + .5) / 8, py = (y + .5) / 8;
        const broad = valueNoise(px / 15, py / 12, freightSoil.seed);
        const broken = valueNoise(px / 4.8, py / 4.8, freightSoil.seed + 1);
        const grass = Math.round(15 * smoothstep(.60 + .99 * broad + .39 * broken));
        freightSoil.weights[freightSoil.grass] = grass;
        freightSoil.weights[freightSoil.dirt] = 15 - grass;
        blendTerrainWeights(weights, freightSoil.weights, vergeShare);
      }
      if (railCell.length) {
        const px = (x + .5) / 8, py = (y + .5) / 8;
        const edge = railDistance({ x: px, y: py }, railCell);
        const wear = valueNoise(px / 4, py / 4, spec.seed);
        const share = .77 * (1 - smoothstep((edge - 1.25 + .35 * wear) / 2.85));
        if (share > 0) blendTerrainWeights(weights, railBed, share);
      }
      // Exposed concrete survives in large patches beneath the dust of streets and yards.
      if (freightSoil && weights[freightSoil.detail]) {
        const patch = valueNoise((x + .5) / 74, (y + .5) / 74, freightSoil.seed + 2);
        const paving = Math.round(weights[freightSoil.detail] * (.63 + .28 * patch));
        weights[freightSoil.detail] -= paving;
        weights[freightSoil.concrete] += paving;
      }
      for (let l = 0; l < 8; l++) totals[l] += weights[l];
      masks.setQuantizedWeights(x, y, weights);
    };
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const reflect = spec.mode === "ladder" && y >= height / 2;
        const zone = zoneAt(reflect ? width - 1 - x : x, reflect ? height - 1 - y : y);
        const zoneIndex = plan.zones.indexOf(zone);
        const roles = paletteRoles[zoneIndex];
        const sameSurface = (id: string) => sourceTileSets.get(id) === zone.tileSet;
        const cell = { x: x + 0.5, y: y + 0.5 };
        if (railSegments.length) railCell = railSegmentsNear(cell, railSegments, 5);
        const boundary = naturalBoundary?.(zoneIndex, cell.x, cell.y);
        const terraceSlot = terraceMaterials.find(
          (terrace) => sameSurface(terrace.zone) && areaDistance(terrace.footprint ?? terrace.area, cell) >= 0,
        )?.slot;
        let groundDist = -Infinity;
        const localGround = facilityGrounds.reduce<(typeof facilityGrounds)[number] | undefined>((closest, g) => {
          if (!sameSurface(g.zone)) return closest;
          const d = areaDistance(g.area, cell);
          if (d <= groundDist || (g.exteriorReach !== undefined && d < -g.exteriorReach - 1)) return closest;
          groundDist = d;
          return g;
        }, undefined);
        const hardGround = localGround?.floorJoints && groundDist >= 0;
        const localSpaces = facilitySpaces.filter(
          (f) => sameSurface(f.space.zone) && facilitySpaceDistance(f.space, cell) >= -1,
        );
        const localPasses = facilityPassages.filter(
          (p) => sameSurface(p.pass.zone) && facilityPassageDistance(p.pass, cell) <= 1,
        );
        let shoreSlot = -1,
          shoreBlend = 0;
        for (const [i, bank] of shorelines.entries()) {
          const weight = shorelineWeight(bank, x + 0.5, y + 0.5);
          if (shoreSlots[i][zoneIndex] < 0 || weight <= shoreBlend) continue;
          shoreSlot = shoreSlots[i][zoneIndex];
          shoreBlend = weight;
        }
        const room = rooms.find((entry) => roomDistance(entry, x + 0.5, y + 0.5) < 0);
        const constructed = rooms.some((entry) => sameSurface(entry.id));
        const engineeredComposition = zone.biome === "engineered" ? zone.composition : undefined;
        const paving = engineeredComposition?.pavingRadius;
        const onPad =
          room !== undefined ||
          (!zone.facility &&
            (paving !== undefined
              ? Math.max(Math.abs(x + 0.5 - zone.center.x), Math.abs(y + 0.5 - zone.center.y)) <
                paving
              : !(spec.architecture?.referenceMode && zone.materials?.continuousGround &&
                  operationalCourtZones.has(zone.id) && groundFields.has(zone.tileSet)) && roles.engineering &&
                (!roles.mixed ||
                  Math.max(Math.abs(x + 0.5 - zone.center.x), Math.abs(y + 0.5 - zone.center.y)) <
                    12)));
        const redstoneShoulder = !!plan.defense && zone.tileSet === "Redstone" &&
          zone.biome === "natural" && !onPad && sets[zone.bank].textures[roles.road] !== "RedstonePanels";
        const cellRoadEdge = distanceToRoutes(x + 0.5, y + 0.5);
        if (freightSoil) {
          const baseMargin = Math.min(...(plan.defense?.bases ?? []).map(b => -areaDistance(b.bounds, cell)));
          const shoulder = smoothstep((cellRoadEdge + 1.1) / 4.6);
          vergeShare = .82 * shoulder * smoothstep((baseMargin + 1) / 4);
        }
        const fieldVerge = cellRoadEdge > .35 && !((state.visibility?.raw(x, y) ?? 0) & 5)
          ? fieldBeds.filter(({ area }) => {
            const distance = areaDistance(area, { x: x + .5, y: y + .5 });
            return distance < .25 && distance > -4.3;
          }) : [];

        const rimAtRoute = landformMarginSlot >= 0 && x > 3 && y > 3 && x < width - 4 && y < height - 4 &&
          cellRoadEdge > .5 && cellRoadEdge < 8.25 && !((state.visibility?.raw(x, y) ?? 0) & 5) &&
          [terrainLevel(x-3,y), terrainLevel(x+3,y), terrainLevel(x,y-3), terrainLevel(x,y+3)]
            .some(level => level !== terrainLevel(x,y));
        const roadDetail = roadSurface && !onPad && terraceSlot === undefined && !localGround &&
          shoreSlot < 0 && cellRoadEdge < (ruralRoads ? 4.62 : 3.05) && !((state.visibility?.raw(x, y) ?? 0) & 5);
        const groundField = zone.materials?.continuousGround ? groundFields.get(zone.tileSet) : undefined;
        const bend = groundField && !onPad && bends[zoneIndex];
        const mixContinuous = groundField && !onPad ? mixGround?.(zoneIndex, x, y) : undefined;
        const refineEdge =
          roles.base !== undefined &&
          (roles.featheredForest || (groundField && spec.architecture?.referenceMode)
            ? Math.abs(cellRoadEdge) < 6
            : cellRoadEdge > (redstoneShoulder ? -1.5 : -0.75) && cellRoadEdge < 3);
        const totals = new Uint16Array(8);
        const ridgeEdge = roles.accents.length
          ? featureDistance(x + 0.5, y + 0.5, zone.id)
          : Infinity;
        const basin = sculpted.find(f => f.form === "basin" && f.zone === zone.id);
        const basinWeight = basin && cellRoadEdge > 2.25 && !onPad
          ? Math.round(11 * sculptedWeight(basin, cell.x, cell.y))
          : 0;
        const basinSlot = roles.accents[0] ?? roles.slots.find(slot => slot !== roles.base) ?? roles.road;
        const volcanicRim = regionalGround && crackSlot >= 0 && cellRoadEdge > 2
          ? featureDistance(cell.x, cell.y) : Infinity;
        // Treat the cliff rows as one footprint so material never fades along an internal row edge.
        const ridgeGround = cellRoadEdge > 1 ? ridgeShoulders?.[y * width + x] ?? 0 : 0;
        const canyonFloor = canyons && !((state.visibility?.raw(x, y) ?? 0) & 5) &&
          [terrainLevel(x, y), terrainLevel(x + 1, y), terrainLevel(x, y + 1), terrainLevel(x + 1, y + 1)]
            .every(level => level === 0);
        const lift = hillSamples && hillSlot >= 0 && cellRoadEdge > 1.1
          ? hillSamples[y * (width + 1) + x] : 0;
        for (let dy = 0; dy < 8; dy++)
          for (let dx = 0; dx < 8; dx++) {
            const rawX = x + (dx + 0.5) / 8,
              rawY = y + (dy + 0.5) / 8;
            const px = reflect ? width - rawX : rawX,
              py = reflect ? height - rawY : rawY;
            const roadEdge = roadDetail ? distanceToRoutes(rawX, rawY, paintedRoutes, roadFootprint) :
              refineEdge || (boundary && Math.abs(cellRoadEdge) < 7) ||
              (regionalGround && cellRoadEdge > -2 && cellRoadEdge < 4)
              ? distanceToRoutes(rawX, rawY)
              : cellRoadEdge;
            const point = { x: rawX, y: rawY };
            let facilitySpace: (typeof localSpaces)[number] | undefined;
            let padEdge = Infinity;
            for (const candidate of localSpaces) {
              const edge = facilitySpaceDistance(candidate.space, point);
              if (!(edge >= 0)) continue;
              facilitySpace = candidate;
              padEdge = edge;
              break;
            }
            let facilityPass: (typeof localPasses)[number] | undefined;
            let passageEdge = Infinity;
            for (const candidate of localPasses) {
              const edge = facilityPassageDistance(candidate.pass, point);
              if (!(edge <= 0)) continue;
              facilityPass = candidate;
              passageEdge = edge;
              break;
            }
            const border = facilitySpace?.space.role === "landing" ? 1.25 : 0.75;
            let inlaySlot: number | undefined;
            if (facilitySpace) {
              for (const { area, slot } of facilitySpace.inlays) {
                if (!(areaDistance(area, point) >= 0)) continue;
                inlaySlot = slot;
                break;
              }
            }
            const facilitySlot =
              inlaySlot ??
              terraceSlot ??
              (facilitySpace && padEdge <= border
                ? facilitySpace.trimSlot
                : facilitySpace?.floorSlot);
            if (facilityPass || (facilitySpace && !facilitySpace.space.blend)) {
              const slot = facilityPass
                ? passageEdge >= -0.62
                  ? facilityPass.trimSlot
                  : facilityPass.floorSlot
                : facilitySlot!;
              weights.fill(0);
              weights[slot] = 15;
              masks.setQuantizedWeights(x * 8 + dx, y * 8 + dy, weights);
              totals[slot] += 15;
              continue;
            }
            if (railDistrictGround && !room && terraceSlot === undefined && !localGround &&
                !facilitySpace && shoreSlot < 0) {
              const edge = Math.abs(cellRoadEdge) < 4 ? distanceToRoutes(rawX, rawY) : cellRoadEdge;
              railDistrictGround(weights, px, py, edge);
              writeWeights(x * 8 + dx, y * 8 + dy, totals);
              continue;
            }
            if (regionalGround && !onPad && terraceSlot === undefined && !localGround && !facilitySpace &&
                shoreSlot < 0 && (volcanic || (!basinWeight && !(ridgeEdge >= 0 && ridgeEdge < 5)))) {
              regionalGround(weights, px, py, roadEdge);
              const weather = volcanicRim > -1 && volcanicRim < 6
                ? .28 * smoothstep((volcanicRim + 1) / 2.5) * (1 - smoothstep(volcanicRim / 6)) *
                  smoothstep(.65 + valueNoise(px / 4.5, py / 4.5, crackSeed)) *
                  smoothstep((roadEdge - 2) / 3)
                : 0;
              if (basinWeight || weather) {
                neighborWeights.fill(0);
                neighborWeights[basinWeight ? basinSlot : crackSlot] = 15;
                blendTerrainWeights(weights, neighborWeights, basinWeight ? basinWeight / 15 : weather);
              }
              if (ridgeGround) {
                const mineral = .48 + .21 * valueNoise(px / 6, py / 6, crackSeed);
                neighborWeights.fill(0);
                neighborWeights[ridgeSlot] = 15;
                blendTerrainWeights(weights, neighborWeights, ridgeGround * mineral * smoothstep((roadEdge - 1) / 2));
              }
              if (lift) {
                const weathered = .37 * smoothstep((Math.abs(lift) - .4) / 1.6) *
                  (.6 + .4 * valueNoise(px / 3.8, py / 3.8, crackSeed)) * smoothstep((roadEdge - 1) / 3);
                if (weathered) {
                  neighborWeights.fill(0);
                  neighborWeights[hillSlot] = 15;
                  blendTerrainWeights(weights, neighborWeights, weathered);
                }
              }
              if (dryFloors && dryFloorSlot >= 0) {
                const bed = sampleGroundField(dryFloors.ground, width + 1, x, y, dx, dy);
                if (bed) {
                  neighborWeights.fill(0);
                  neighborWeights[dryFloorSlot] = 15;
                  blendTerrainWeights(weights, neighborWeights, bed * (.77 + .13 * valueNoise(px / 3, py / 3, crackSeed)));
                }
              }
              if (lowlands && crackSlot >= 0) {
                const bed = sampleGroundField(lowlands.ground, width + 1, x, y, dx, dy);
                if (bed) {
                  const track = .46 + .54 * smoothstep((roadEdge + .8) / 3.5);
                  const pattern = .70 + .15 * valueNoise(px / 6.4, py / 6.4, crackSeed + 3);
                  neighborWeights.fill(0);
                  neighborWeights[crackSlot] = 15;
                  blendTerrainWeights(weights, neighborWeights, bed * pattern * track);
                }
              }
              if (redstoneLavaArms && crackSlot >= 0) {
                const scorch = redstoneLavaArms.scorch(x, y) * (.64 + .16 * valueNoise(px / 3, py / 3, crackSeed));
                if (scorch) {
                  neighborWeights.fill(0);
                  neighborWeights[crackSlot] = 15;
                  blendTerrainWeights(weights, neighborWeights, scorch);
                }
              }
              if (redstoneLavaArms && volcanicStone >= 0) {
                const stone = redstoneLavaArms.shoreline.stone(x, y);
                if (stone) {
                  neighborWeights.fill(0);
                  neighborWeights[volcanicStone] = 15;
                  blendTerrainWeights(weights, neighborWeights, stone * .91);
                }
              }
              if (canyonFloor && dryFloorSlot >= 0 && crackSlot >= 0) {
                const fractures = Math.round(9 * smoothstep((valueNoise(px / 6.1, py / 6.1, crackSeed + 8) + .15) / .85));
                neighborWeights.fill(0);
                neighborWeights[crackSlot] = fractures;
                neighborWeights[dryFloorSlot] = 15 - fractures;
                blendTerrainWeights(weights, neighborWeights, .71);
              }
              if (crestCover && roadEdge > 2) {
                const cover = sampleGroundField(crestCover, width + 1, x, y, dx, dy);
                if (cover) {
                  neighborWeights.fill(0);
                  neighborWeights[foliageSlot] = 15;
                  blendTerrainWeights(weights, neighborWeights, cover *
                    (.6 + .18 * valueNoise(px / 4.8, py / 4.8, crestSeed)) * smoothstep((roadEdge - 2) / 2.5));
                }
              }
              if (rimAtRoute && roadEdge > .65) {
                const grain = valueNoise(rawX / 5, rawY / 5, landformMarginSeed);
                const skirt = smoothstep((roadEdge - .65) / 2.15) * (1 - smoothstep((roadEdge - 5.6) / 2.6));
                neighborWeights.fill(0);
                neighborWeights[landformMarginSlot] = 15;
                blendTerrainWeights(weights, neighborWeights, skirt * (.24 + .14 * grain));
              }
              if (fieldVerge.length && roadEdge > .15) {
                const grain = valueNoise(rawX / 4, rawY / 4, fieldVergeSeed);
                const cover = Math.max(...fieldVerge.map(({ plot, area }) => {
                  const distance = -areaDistance(area, point);
                  const access = plot.access
                    ? smoothstep((segmentDistance(point, plot.access.from, plot.access.entrance) - 1.5) / 1.6) : 1;
                  return smoothstep(distance / .8) * (1 - smoothstep((distance - 1) / (2.5 + .6 * grain))) * access;
                }));
                neighborWeights.fill(0);
                neighborWeights[fieldVergeSlot] = 15;
                blendTerrainWeights(weights, neighborWeights, cover * (.49 + .20 * grain) * smoothstep(roadEdge));
              }
              if (roadDetail && roadEdge < (roadFootprint.rural ? 4.45 : 2.95)) {
                const { worn, body, shoulder, vegetation } = roadSurface.sample(px, py, roadEdge, roadFootprint);
                if (body > 0) {
                  neighborWeights.fill(0);
                  neighborWeights[roadSurface.wear] = Math.round(worn * 15);
                  neighborWeights[roadSurface.compacted] = 15 - neighborWeights[roadSurface.wear];
                  blendTerrainWeights(weights, neighborWeights, body);
                }
                if (shoulder > 0) {
                  neighborWeights.fill(0);
                  neighborWeights[roadSurface.verge] = 15;
                  blendTerrainWeights(weights, neighborWeights, shoulder);
                }
                if (vegetation > 0) {
                  neighborWeights.fill(0);
                  neighborWeights[roadSurface.grass] = 15;
                  blendTerrainWeights(weights, neighborWeights, vegetation);
                }
              }
              writeWeights(x * 8 + dx, y * 8 + dy, totals);
              regionalGroundTexels++;
              continue;
            }
            const crossWeight = boundary && !room && terraceSlot === undefined && !localGround &&
              !facilitySpace && shoreSlot < 0 ? boundary.weight(px, py) : 0;
            if (crossWeight > 0 && boundary) {
              fillNaturalWeights(weights, roles, px, py, roadEdge, zone.terrainSeed);
              fillNaturalWeights(
                neighborWeights, paletteRoles[boundary.neighbor], px, py, roadEdge,
                plan.zones[boundary.neighbor].terrainSeed,
              );
              blendTerrainWeights(weights, neighborWeights, crossWeight);
              writeWeights(x * 8 + dx, y * 8 + dy, totals);
              if (crossWeight < 1) transitionTexels++;
              continue;
            }
            let index: number,
              mix = 0,
              next: number | undefined;
            if (room) {
              index = roomDistance(room, rawX, rawY) >= -1 ? room.trim : room.floor;
            } else if (terraceSlot !== undefined) {
              index = terraceSlot;
            } else if (localGround) {
              if (localGround.surfaceOutline && roadEdge > 0) {
                const weathering = valueNoise(px / 3.2, py / 3.2, zone.terrainSeed) - .5;
                const edge = areaDistance(localGround.surfaceOutline, point) + 1.8 * weathering;
                fillNaturalWeights(weights, roles, px, py, roadEdge, zone.terrainSeed);
                neighborWeights.fill(0);
                neighborWeights[localGround.floorSlot] = Math.round(15 * smoothstep((edge + .3) / 2.8));
                neighborWeights[localGround.trimSlot] += 15 - neighborWeights[localGround.floorSlot];
                blendTerrainWeights(weights, neighborWeights, smoothstep((edge + 1.7) / 2.35));
                writeWeights(x * 8 + dx, y * 8 + dy, totals);
                continue;
              }
              const yardEdge = areaDistance(localGround.area, point);
              if (roadEdge <= 0) index = roles.road;
              else if (yardEdge >= 0) index = yardEdge < .95 ? localGround.trimSlot : localGround.floorSlot;
              else if (localGround.exteriorReach === undefined) index = localGround.exteriorSlot;
              else {
                [index, next, mix] = groundScatter(roles, px, py, zone.terrainSeed);
                const edge = smoothstep((yardEdge + localGround.exteriorReach) / 1.5);
                const baseWeight = Math.round((15 - mix) * (1 - edge));
                const scatterWeight = Math.round(mix * (1 - edge));
                weights.fill(0);
                weights[index] = baseWeight;
                weights[next] += scatterWeight;
                weights[localGround.exteriorSlot] += 15 - baseWeight - scatterWeight;
                writeWeights(x * 8 + dx, y * 8 + dy, totals);
                continue;
              }
            } else if ((roles.featheredForest || (groundField && !onPad)) &&
                       roles.base !== undefined && !facilitySpace) {
              const soilSeed = groundField?.seed ?? zone.terrainSeed;
              const rock = shoreBlend * (0.78 + 0.18 * valueNoise(px / 4, py / 4,
                (spec.architecture?.referenceMode && groundField ? groundField.seed : zone.terrainSeed) + 4));
              fillForestWeights(weights, px, py, roadEdge, roles.base, roles.slots, roles.road, soilSeed, shoreSlot, rock);
              mixContinuous?.(weights, px, py, roadEdge, soilSeed, shoreSlot, rock);
              if (bend && !basinWeight && roadEdge>bend.shoulder && roadEdge<7 && !shoreBlend) {
                const reach = smoothstep((bend.radius-Math.hypot(px-bend.center.x,py-bend.center.y))/5);
                const fade = bend.span + .8*valueNoise(px/3,py/3,soilSeed);
                const inset = roadEdge-bend.shoulder;
                const amount = reach*smoothstep(inset/.8)*smoothstep((fade+1-inset)/1.4);
                if(amount>0) {
                  neighborWeights.fill(0);
                  neighborWeights[bend.slot]=15;
                  blendTerrainWeights(weights,neighborWeights,.86*amount);
                }
              }
              if (basinWeight) {
                neighborWeights.fill(0);
                neighborWeights[basinSlot] = 15;
                blendTerrainWeights(weights, neighborWeights, basinWeight / 15);
              }
              writeWeights(x * 8 + dx, y * 8 + dy, totals);
              continue;
            } else if (redstoneShoulder && roadEdge > -1 && roadEdge < 2.6) {
              [index] = groundScatter(roles, px, py, zone.terrainSeed);
              next = roles.road;
              const edgeNoise = .22 * valueNoise(px / 4, py / 4, zone.terrainSeed);
              mix = Math.round(15 * (1 - smoothstep((roadEdge + .78 + edgeNoise) / 3.15)));
            } else if (roadEdge <= 0 && (!engineeredComposition || onPad)) {
              index = onPad && roadEdge >= -0.56 ? (roles.roadEdge ?? roles.road) : roles.road;
              if (weatherMarSara && !onPad && !zone.materials?.road && shoreSlot < 0) {
                const sand = sets[zone.bank].textures.indexOf("MarSaraDarkSand");
                if (sand !== -1) {
                  next = sand;
                  mix = marsaraRoadPatina(px, py, roadEdge, zone.terrainSeed);
                }
              }
            } else if (constructed && onPad) index = roles.base ?? roles.slots[0];
            else if (onPad && paving !== undefined && engineeredComposition?.pavingTexture) {
              const inset = paving - Math.max(Math.abs(px - zone.center.x), Math.abs(py - zone.center.y));
              index = inset < 0.7 ? roles.trim : sets[zone.bank].textures.indexOf(engineeredComposition.pavingTexture);
            } else if (onPad && operationalCourtZones.has(zone.id) && roles.base !== undefined) {
              // Authored court masks add their own finishes over a continuous
              // ground layer. Generic panel rectangles would show through them.
              index = roles.base;
            } else if (onPad) {
              const panelWidth = 5 + ((zone.terrainSeed >>> 0) % 4);
              const panelHeight = 6 + ((zone.terrainSeed >>> 4) % 4);
              const u = px - zone.center.x + width,
                v = py - zone.center.y + height;
              const seam = u % panelWidth < 0.25 || v % panelHeight < 0.25;
              const panelX = Math.floor(u / panelWidth),
                panelY = Math.floor(v / panelHeight);
              const accent = roles.slots[(panelX + 3 * panelY) % roles.slots.length];
              index =
                roles.base !== undefined
                  ? seam
                    ? roles.trim
                    : valueNoise(panelX / 2, panelY / 2, zone.terrainSeed) > 0.3
                      ? accent
                      : roles.base
                  : seam
                    ? roles.trim
                    : accent;
            } else {
              [index, next, mix] = groundScatter(roles, px, py, zone.terrainSeed);
            }
            if (
              !onPad &&
              roles.accents.length &&
              ridgeEdge >= 0 &&
              ridgeEdge < 5 &&
              roadEdge > 2.25
            ) {
              const heat = valueNoise(px / 5, py / 5, zone.terrainSeed + 30);
              if (heat > 0.07) {
                next =
                  roles.accents[
                    Math.min(roles.accents.length - 1, Math.floor(heat * roles.accents.length))
                  ];
                mix = Math.round(12 * Math.min(1, (1 - ridgeEdge / 5) * (0.55 + heat)));
              }
            }
            if (basinWeight) {
              next = basinSlot;
              mix = basinWeight;
            }
            if (zone.artRole === "zerg" && zone.tileSet === "MarSara" && !onPad && roadEdge > 1.25 && !hardGround) {
              const rock = sets[zone.bank].textures.indexOf("MarSaraBlackenedRock");
              const growth = valueNoise(px / 4, py / 4, zone.terrainSeed);
              const edge = (11 - Math.hypot(px - zone.center.x, py - zone.center.y) + 2 * growth) / 5;
              if (rock >= 0 && edge > 0) {
                next = rock;
                mix = Math.max(mix, Math.round(11 * smoothstep(Math.min(1, edge))));
              }
            }
            if (
              roles.base !== undefined &&
              !hardGround &&
              !onPad &&
              !redstoneShoulder &&
              roadEdge > 0 &&
              roadEdge < 2.25 &&
              !engineeredComposition
            ) {
              next = roles.road;
              mix = trailShoulder(roadEdge, px, py, zone.terrainSeed);
            }
            if (engineeredComposition && !hardGround && !onPad && roadEdge < 2.2) {
              next = roles.road;
              mix = Math.round(Math.max(mix * 0.45, 9 * smoothstep((2.2 - roadEdge) / 3)));
            }
            next ??= index;
            const facilityWeight = facilitySpace
              ? Math.round(15 * smoothstep(padEdge / facilitySpace.space.blend))
              : 0;
            const shoreWeight = shoreSlot < 0 || onPad ? 0 : Math.round(15 * shoreBlend);
            const blendedShore = Math.round((shoreWeight * (15 - facilityWeight)) / 15);
            const remaining = 15 - blendedShore - facilityWeight;
            const accentWeight = Math.round((remaining * mix) / 15);
            for (let l = 0; l < 8; l++) {
              const weight =
                (l === index ? remaining - accentWeight : 0) +
                (l === next ? accentWeight : 0) +
                (l === shoreSlot ? blendedShore : 0) +
                (l === facilitySlot ? facilityWeight : 0);
              weights[l] = weight;
            }
            writeWeights(x * 8 + dx, y * 8 + dy, totals);
          }
        const dominant = totals.indexOf(Math.max(...totals));
        sync.set(x, y, zone.bank * 8 + dominant);
        for (const layer of textureBanks[zone.bank].layers) layer.maskWeight += totals[layer.slot];
      }
    return {
      freightSoil, jungleWaterworks, jungleStonework, jungleExpedition, ruralWoodland, roadsideYards,
      redstoneDrainage, redstoneLavaArms, transitionTexels, regionalGroundTexels,
    };
  };
  const {
    freightSoil, jungleWaterworks, jungleStonework, jungleExpedition, ruralWoodland, roadsideYards,
    redstoneDrainage, redstoneLavaArms, transitionTexels, regionalGroundTexels,
  } = paintMaterials();
  const finishDistricts = () => {
    const pocketPaint = plan.zones.flatMap(zone => zone.composition?.pockets.flatMap(
      ({ center, radius, material, paint, deck }): TerrainOperation[] => !deck && paint && material ? [{
        op: "texture.blend",
        area: { type: "circle", center, radius },
        texture: material,
        strength: .92,
        edgeBlend: Math.min(2, radius / 3),
      }] : [],
    ) ?? []);
    const finishedPassages = plan.routes.filter(route => route.kind === "passage" && route.pavement);
    for (const route of [...paintedRoutes, ...finishedPassages]) {
      const finish = route.pavement;
      if (!finish) continue;
      const bank = plan.zones.find(zone => zone.id === route.from)!.bank;
      if (![finish.floor, finish.trim].every(id => sets[bank].textures.includes(id)))
        throw Error("WORLD_PAVED_ROUTE_MATERIAL: " + route.from + "/" + route.to);
      const corridor = { type: "corridor" as const, points: route.points };
      pocketPaint.push(
        { op: "texture.blend", area: { ...corridor, width: route.width + 2 * finish.shoulder },
          texture: finish.trim, strength: .8, edgeBlend: 1.15 },
        { op: "texture.blend", area: { ...corridor, width: route.width + finish.shoulder },
          texture: finish.floor, strength: .95, edgeBlend: .8 },
      );
    }
    for (const contour of structures.contours)
      pocketPaint.push({ op: "texture.blend", area: contour.area, texture: contour.material,
        strength: contour.strength ?? .96, edgeBlend: contour.edgeBlend });
    for (const deck of structures.workDecks) {
      const texture = sets[deck.bank].textures;
      if (!texture.includes(deck.material) || !texture.includes(deck.trim))
        throw Error("WORLD_WORK_DECK_MATERIAL: " + deck.zone);
      pocketPaint.push({ op: "texture.blend", area: deck.area, texture: deck.trim, strength: .88, edgeBlend: 1.1 },
        { op: "texture.blend", area: deck.floor, texture: deck.material, strength: .93, edgeBlend: .8 });
    }
    pocketPaint.push(...holdPaint(spec, plan));
    if (plan.portCells) pocketPaint.push(...portCellPaint(spec, plan.portCells, plan.routes));
    pocketPaint.push(...portPaint(spec, plan, state));
    if (spec.portLandscape?.districts) pocketPaint.push(...portDistrictPaint(spec.portLandscape.districts));
    if (spec.portLandscape?.frontages) pocketPaint.push(...portFrontagePaint(plan, spec.portLandscape.frontages));
    pocketPaint.push(...portShorePassagePaint(plan));
    pocketPaint.push(...portSurfaceAprons(spec, state));
    const uniformPortDecks = portUniformPaint(plan);
    for (const lot of urbanLots) {
      const {x,y}=lot.center, dx=5.8*Math.cos(lot.heading), dy=5.8*Math.sin(lot.heading);
      const points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([along,across])=>({
        x:Math.max(0,Math.min(width,x+along*dx-.74*across*dy)),
        y:Math.max(0,Math.min(height,y+along*dy+.74*across*dx))}));
      pocketPaint.push({op:"texture.blend",area:{type:"polygon",points},texture:"TarsonisDetail",strength:freightSoil ? .53 : .86,edgeBlend:2.4});
    }
    for (const points of spec.cityRidges ?? []) {
      pocketPaint.push({op:"texture.blend",area:{type:"polygon",points},texture:"TarsonisRubble",strength:.72,edgeBlend:3});
      pocketPaint.push({op:"texture.blend",area:{type:"corridor",points:[...points,points[0]],width:3.2},
        texture:"TarsonisDirtRough",strength:.61,edgeBlend:2.4});
    }
    for (const scene of structures.railScenes) {
      if (scene.architecture) continue;
      const {floor,kind}=scene;
      pocketPaint.push({op:"texture.blend",area:floor,texture:kind==="cut" ? "TarsonisDirtRough" : "TarsonisCracks",
        strength:.96,edgeBlend:2.6});
      const core={...floor,points:floor.points.map(p=>({x:scene.center.x+.63*(p.x-scene.center.x),
        y:scene.center.y+.63*(p.y-scene.center.y)}))};
      pocketPaint.push({op:"texture.blend",area:core,texture:kind==="cut" ? "TarsonisRubble" :
        kind==="freight" ? "TarsonisPlating" : "TarsonisConcrete",strength:.93,edgeBlend:1.6});
    }
    for (const area of interchangeDecks)
      pocketPaint.push({ op: "texture.blend", area, texture: "TarsonisConcrete", strength: .88, edgeBlend: 1.4 });
    for (const lot of structures.tarsonisQuarters) {
      pocketPaint.push({ op: "texture.blend", area: lot.area, texture: "TarsonisConcrete", strength: .84, edgeBlend: 1.65 });
      pocketPaint.push({ op: "texture.blend", area: {
        type: "corridor", width: 3.4, points: [lot.center, {
          x: lot.center.x + 3.1 * Math.cos(lot.facing), y: lot.center.y + 3.1 * Math.sin(lot.facing),
        }],
      }, texture: lot.outpost === undefined ? "TarsonisRubble" : "TarsonisPlating", strength: .74, edgeBlend: .95 });
    }
    for (const bank of structures.tarsonisBanks)
      pocketPaint.push({ op: "texture.blend", area: bank.area, texture: "TarsonisPlating", strength: .88, edgeBlend: .8 });
    if (freightSoil) {
      for (const lot of urbanLots) {
        const {x,y}=lot.center, c=Math.cos(lot.heading), s=Math.sin(lot.heading);
        const points=[[-7,-4],[4,-4],[7,-2],[7,4],[-5,4],[-7,2]].map(([u,v])=>({
          x:Math.max(0,Math.min(width,x+c*u-s*v)), y:Math.max(0,Math.min(height,y+s*u+c*v)),
        }));
        pocketPaint.push({op:"texture.blend",area:{type:"polygon",points},texture:"TarsonisConcrete",strength:.29,edgeBlend:2.6});
      }
    }
    for(const site of signalTerraces) for(const area of site.decks)
      pocketPaint.push({op:"texture.blend",area,texture:"TarsonisConcrete",strength:.91,edgeBlend:1.6});
    for (const yard of workYards) pocketPaint.push(...workYardPaint(yard, region));
    for (const block of freightBlocks) {
      const midpoint = ([a, b]: Point2[]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const front = midpoint(block.floor.points);
      pocketPaint.push(
        { op: "texture.blend", area: block.verge, texture: "TarsonisCracks", strength: .88, edgeBlend: .72 },
        { op: "texture.blend", area: block.floor, texture: "TarsonisConcrete", strength: .98, edgeBlend: .85 },
        { op: "texture.blend", area: block.ledge, texture: "TarsonisRubble", strength: .82, edgeBlend: 1.2 },
        { op: "texture.blend", texture: "TarsonisPlating", strength: .78, edgeBlend: .65,
          area: { type: "corridor", width: 3.2, points: [midpoint(block.verge.points), midpoint([front, block.center])] } },
      );
    }
    // Finish the whole occupied deck, including the space between buildings and minerals.
    // Clip to the actual cliff outline so the yard does not spill onto the lower rubble.
    const pavedBaseDecks: TerrainOperation[] = [];
    if (freightSoil) for (const base of defense?.bases ?? []) {
      if (base.faction !== "terran") continue;
      const rows = base.strokes.filter(stroke => stroke.parameters.level === 2).map(stroke => stroke.area);
      if (!rows.length) continue;
      const right = rows.flatMap(({ maxX: x, minY, maxY }) => [{ x, y: minY }, { x, y: maxY }]);
      const left = rows.flatMap(({ minX: x, minY, maxY }) => [{ x, y: minY }, { x, y: maxY }]).reverse();
      for (const gate of base.gates) pavedBaseDecks.push({
        op: "texture.blend", texture: "TarsonisConcrete",
        area: { type: "corridor", points: [gate.center, gate.top], width: 4.25 },
        strength: .8, edgeBlend: .8,
      });
      pavedBaseDecks.push({
        op: "texture.blend", texture: "TarsonisConcrete",
        area: { type: "polygon", points: [...right, ...left] },
        strength: .94, edgeBlend: 1.65,
      });
    }
    const waterworksPaint = jungleWaterworks?.paint ?? [];
    const stoneworkPaint = jungleStonework?.paint ?? [];
    pocketPaint.push(...(spec.templeAssault?.gateRelays ? [...stoneworkPaint, ...waterworksPaint] :
      [...waterworksPaint, ...stoneworkPaint]), ...jungleSitePaint(plan, jungleSites), ...(jungleExpedition?.paint ?? []));
    if (region === "BelShir") for (const pool of jungleReservoirs(structures)) {
      const { minX, minY, maxX, maxY } = pool.bounds;
      pocketPaint.push({ op: "texture.blend", area: { type: "rectangle",
        minX: minX - 1.45, minY: minY - 1.45, maxX: maxX + 1.45, maxY: maxY + 1.45 },
        texture: "BelShirBricksSmall", strength: .94, edgeBlend: .92 });
    }
    for (const plot of plan.farmPlots ?? []) {
      if (plot.access)
        pocketPaint.push({ op: "texture.blend", area: { type: "corridor", width: 2.4,
          points: [plot.access.from, plot.access.entrance] }, texture: "AgriaDirt", strength: .74, edgeBlend: .9 });
      pocketPaint.push({ op: "texture.blend", area: farmBed(plot), texture: "AgriaCrops",
        strength: .92, edgeBlend: plot.rows ? Math.min(1.55, plot.rows.halfWidth * .49) : 2.5 });
    }
    if (defense || structures.pools.length || pocketPaint.length || ruralWoodland.length || uniformPortDecks.length) {
      const available = new Set(sets[0].textures);
      const bankSurfaces = poolShorePaint(structures.pools);
      for (const op of bankSurfaces) if ("texture" in op && !available.has(op.texture))
        throw Error("WORLD_POOL_SHORE_MATERIAL_UNAVAILABLE: " + op.texture);
      const supported = (op: TerrainOperation) => "texture" in op && available.has(op.texture);
      const bed = volcanic ? "RedstoneLavaCracks" : region === "BelShir" ? "BelShirBrush" :
        region === "Tarsonis" ? "TarsonisRubble" : region === "PortZion" ? "PortZionRock" : "AgriaRock";
      applyOperations(state, [
        ...(defense?.materials ?? []).filter(supported),
        ...pocketPaint,
        ...(woodland ? ruralWoodlandPaint(ruralWoodland, woodland.floor).filter(supported) : []),
        ...redstoneTalusPaint(redstoneTalus).filter(supported),
        ...redstoneWaysidePaint(redstoneWaysides).filter(supported),
        ...roadsidePaint(roadsideYards, redstoneDrainage).filter(supported),
        ...redstoneCausewayPaint(redstoneCauseway).filter(supported),
        ...poolMaterial(structures.dryCuts ?? [], "TarsonisCracks").filter(supported),
        ...poolMaterial(structures.pools.filter(pool => pool.shape !== "temple"), bed).filter(supported),
        ...poolMaterial(structures.pools.filter(pool => pool.shape === "temple"), "BelShirBricksLarge").filter(supported),
        ...bankSurfaces,
        ...pavedBaseDecks,
        ...uniformPortDecks.filter(supported),
      ]);
    }
    const portSurfaceWorks = placePortSurfaceWorks(spec, state, basinWaterAreas);
    const valhallaFloorObjects = placeValhallaFloorObjects(spec, state, plan.routes);
    const portUnits = spec.portLandscape?.arrivalTilesOnly ? placePortGarrisons(spec, plan, state) : undefined;
    if (portUnits) finishPortArrivalMaterials(state, plan, portUnits);
    if (defense || structures.pools.length || pocketPaint.length || ruralWoodland.length || uniformPortDecks.length || portUnits) {
      // Material strokes modify the final masks. Report totals from those same bytes.
      for (const bank of textureBanks) for(const layer of bank.layers) layer.maskWeight=0;
      for(let y=0;y<masks.height;y++) for(let x=0;x<masks.width;x++) {
        const bank=textureBanks[blocks[Math.floor(y/64)*(width/8)+Math.floor(x/64)]];
        for(let i=0;i<bank.layers.length;i++) bank.layers[i].maskWeight+=masks.get(x,y,i);
      }
    }
    return { portSurfaceWorks, valhallaFloorObjects, portUnits };
  };
  const { portSurfaceWorks, valhallaFloorObjects, portUnits } = finishDistricts();
  if (plan.railways) files.set("t3HardTile", compileRailways(state, plan.railways));
  if (freightSoil) {
    const shade=new Uint8Array((width+1)*(height+1));
    for(let y=0;y<=height;y++)for(let x=0;x<=width;x++){
      const here=state.heights.z(x,y);
      const rim=Math.max(0,...[[3,0],[-3,0],[0,3],[0,-3]].map(([dx,dy])=>
        state.heights.z(Math.max(0,Math.min(width,x+dx)),Math.max(0,Math.min(height,y+dy)))-here));
      let ruin=0;
      for(const lot of urbanLots) {
        const d=Math.hypot(x-lot.center.x,y-lot.center.y);
        if(d<10)ruin=Math.max(ruin,smoothstep(1-d/10));
      }
      const grain=valueNoise(x/13,y/11,freightSoil.seed+4);
      shade[y*(width+1)+x]=Math.round(250-40*smoothstep(.35+.75*grain)-93*ruin-72*smoothstep(rim/3));
    }
    files.set("t3VertCol",Buffer.from(writeTerrainShade(width,height,shade)));
  }
  const used = new Set(
    textureBanks.flatMap(({ layers }) => layers.filter((l) => l.maskWeight > 0).map((l) => l.id)),
  );
  return {
    files, portSurfaceWorks, valhallaFloorObjects, portUnits, defense, signalTerraces, ridges, regionalMassif, regionalRanges, regionalUplands, regionalOutcrops, valleyWall, redstoneTalus, redstoneWaysides, redstoneCliffFinish,
    regionalHills: regionalHills?.features,
    reliefSelection: regionalHills?.selection,
    objectivePad: regionalHills ? objectivePad : undefined,
    naturalEscarpments: escarpments && {
      before: escarpments.before, after: escarpments.after, edits: escarpments.edits,
      summits: escarpments.summits.map(({ center, cells }) => ({ center, cells })),
    },
    hillTerraces: raisedTerraces.map(({ center, level, cap }) => ({ center, level, upperTier: cap.length > 0 })),
    regionalDryFloors: dryFloors?.pockets ?? [],
    redstoneCanyons: canyons?.cuts ?? [],
    agriaForestCrests, ruralWoodland, roadsideYards, redstoneDrainage, redstoneCauseway, redstoneLavaArms,
    regionalBaseContours, jungleSites, jungleStonework, jungleWaterworks, jungleExpedition,
    volcanicLowlands: lowlands?.report,
    volcanicRims: volcanicRims?.edits.length ? {
      before: volcanicRims.before, after: volcanicRims.after, edits: volcanicRims.edits,
    } : undefined,
    paintedTextures: [...used].sort(), textureBanks,
    ...(spec.blendNaturalBoundaries ? { transitionTexels } : {}),
    ...(regionalGround && volcanic ? { redstoneGroundTexels: regionalGroundTexels } : {}),
    ...(regionalGround && region === "Agria" ? { agriaGroundTexels: regionalGroundTexels } : {}),
  };
}

function sampleGroundField(field: Float32Array, stride: number, x: number, y: number, dx: number, dy: number) {
  const vertex = y * stride + x;
  const u = (dx + .5) / 8, v = (dy + .5) / 8;
  return (1 - v) * (field[vertex] * (1 - u) + field[vertex + 1] * u) +
    v * (field[vertex + stride] * (1 - u) + field[vertex + stride + 1] * u);
}

/** Sample continuous regional influence at terrain vertices, independent of the ownership grid. */
function regionalGroundPainter(
  spec: WorldSpec, layout: WorldLayout, roles: TerrainPaintRoles[], textures: string[], habitat?: AgriaHabitat,
) {
  const columns = spec.width + 1;
  const soil = new Float32Array(columns * (spec.height + 1) * 8);
  const road = new Float32Array(soil.length);
  const tileSet = layout.zones[0].tileSet;
  const volcanic = tileSet === "Redstone";
  const jungle = tileSet === "BelShir";
  const seed = seedFor(spec.seed, tileSet + "/ground");
  const dirt = habitat ? textures.indexOf("AgriaDirt") : -1;
  const roughDirt = habitat ? textures.indexOf("AgriaDirtRough") : -1;
  const jungleClay = jungle ? textures.indexOf("BelShirDirtLight") : -1;
  const jungleLitter = jungle ? textures.indexOf("BelShirBrush") : -1;
  const groveFloor = jungle ? textures.indexOf("BelShirGrassDark") : -1;
  const gladeFloor = jungle ? textures.indexOf("BelShirGrassLight") : -1;
  const groveSeed = seedFor(spec.seed, "rainforest masses");
  const distances = new Float64Array(roles.length);
  for (let y = 0; y <= spec.height; y++)
    for (let x = 0; x <= spec.width; x++) {
      let nearest = Infinity;
      for (const [i, zone] of layout.zones.entries()) {
        const distance = zoneTerrainDistance(zone, x, y);
        distances[i] = distance;
        nearest = Math.min(nearest, distance);
      }
      const blendWidth = 11 + 3 * valueNoise(x / 18, y / 18, seed);
      const broad = valueNoise(x / 13, y / 13, seed + 1);
      const detail = valueNoise(x / 3, y / 3, seed + 2);
      const scatter = volcanic
        ? Math.max(.09, Math.min(.7, .40 + .23 * broad + .20 * detail))
        : Math.max(.08, Math.min(.58, .28 + .20 * broad + .18 * detail));
      const offset = 8 * (y * columns + x);
      let total = 0, openGround = 0, forest = 0;
      for (const [i, local] of roles.entries()) {
        const share = smoothstep(1 - (distances[i] - nearest) / blendWidth);
        if (!share) continue;
        const accent = (broad + 1) * .5 * (local.slots.length - 1);
        const lower = Math.floor(accent), upper = Math.min(lower + 1, local.slots.length - 1);
        const fraction = accent - lower;
        soil[offset + local.base!] += share * (1 - scatter);
        soil[offset + local.slots[lower]] += share * scatter * (1 - fraction);
        soil[offset + local.slots[upper]] += share * scatter * fraction;
        road[offset + local.road] += share;
        total += share;
        if (jungle) {
          const density = layout.zones[i].density;
          openGround += share * Math.max(0, .47 - density);
          forest += share * smoothstep((density - .20) / .38);
        }
      }
      if (habitat && dirt >= 0 && roughDirt >= 0) {
        const { clearing, roughness } = habitat(x, y);
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - clearing;
        soil[offset + dirt] += total * clearing * (1 - roughness);
        soil[offset + roughDirt] += total * clearing * roughness;
      }
      if (openGround > 0 && jungleClay >= 0 && jungleLitter >= 0) {
        const opening = smoothstep(.52 + .65 * broad + .12 * detail);
        const weight = Math.min(.75, (1.15 + 1.85 * opening) * openGround / total);
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - weight;
        soil[offset + jungleClay] += total * weight * (.28 + .42 * opening);
        soil[offset + jungleLitter] += total * weight * (.72 - .42 * opening);
      }
      if (forest > 0 && groveFloor >= 0 && gladeFloor >= 0) {
        const grove = jungleGroveCover(x, y, groveSeed);
        const shade = .63 * smoothstep((grove - .35) / .57);
        const glade = .45 * (1 - smoothstep(grove / .50)) * smoothstep(.58 + .64 * broad);
        const cover = (shade + glade) * forest / total;
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - cover;
        soil[offset + groveFloor] += forest * shade;
        soil[offset + gladeFloor] += forest * glade;
      }
      if (groveFloor >= 0 && jungleLitter >= 0) {
        const fringe = .78 * jungleFringeCover(x, y, spec.playableBounds, groveSeed);
        for (let i = offset; i < offset + 8; i++) soil[i] *= 1 - fringe;
        soil[offset + groveFloor] += total * fringe * .78;
        soil[offset + jungleLitter] += total * fringe * .22;
      }
      for (let i = offset; i < offset + 8; i++) {
        soil[i] /= total;
        road[i] /= total;
      }
    }
  return (weights: Int16Array, x: number, y: number, edge: number) => {
    const left = Math.floor(x), bottom = Math.floor(y);
    const u = x - left, v = y - bottom;
    const offset = 8 * (bottom * columns + left);
    const sample = (layer: Float32Array, i: number) => {
      const a = offset + i, b = a + 8 * columns;
      return (1 - v) * ((1 - u) * layer[a] + u * layer[a + 8]) +
        v * ((1 - u) * layer[b] + u * layer[b + 8]);
    };
    const shoulder = edge > -2 && edge < 4
      ? (volcanic ? .33 : .48) * valueNoise(x / 3.8, y / 3.8, seed + 3) : 0;
    const edgeSmudge = jungle ? .55 * valueNoise(x / 5, y / 5, seed + 4) : 0;
    const cover = (jungle ? .61 + .15 * valueNoise(x / 8.5, y / 8.5, seed + 5) : 1) *
      (1 - smoothstep(volcanic ? (edge + .78 + shoulder) / 3.15 : (edge + .35 + shoulder + edgeSmudge) / 3.1));
    let emitted = 0, cumulative = 0;
    for (let i = 0; i < 8; i++) {
      cumulative += cover * sample(road, i) + (1 - cover) * sample(soil, i);
      const next = Math.round(15 * cumulative);
      weights[i] = next - emitted;
      emitted = next;
    }
  };
}

function groundScatter(roles: TerrainPaintRoles, x: number, y: number, seed: number): [number, number, number] {
  if (roles.base !== undefined) {
    const broad = valueNoise(x / 13, y / 13, seed);
    const detail = valueNoise(x / 3, y / 3, seed + 1);
    const field = (broad + 1) * 0.5 * roles.slots.length;
    return [
      roles.base,
      roles.slots[Math.min(roles.slots.length - 1, Math.floor(field))],
      Math.round(15 * Math.min(0.7, Math.max(0, 0.27 + Math.abs(broad) * 0.47 + detail * 0.19))),
    ];
  }
  const field = (valueNoise(x / 6, y / 6, seed) + 1) * 0.5 * (roles.slots.length - 1);
  const layer = Math.floor(field);
  return [
    roles.slots[layer], roles.slots[Math.min(layer + 1, roles.slots.length - 1)],
    Math.round((field - layer) * 15),
  ];
}

function trailShoulder(edge: number, x: number, y: number, seed: number) {
  const noise = valueNoise(x / 2.8, y / 2.8, seed);
  return Math.round(15 * Math.min(0.95, Math.max(0, 1 - edge / 2.25 + 0.18 * noise)));
}

function fillNaturalWeights(
  weights: Int16Array, roles: TerrainPaintRoles, x: number, y: number, edge: number, seed: number,
) {
  if (roles.featheredForest && roles.base !== undefined) {
    fillForestWeights(weights, x, y, edge, roles.base, roles.slots, roles.road, seed, -1, 0);
    return;
  }
  weights.fill(0);
  if (edge <= 0) {
    weights[roles.road] = 15;
    return;
  }
  const [base, scatterSlot, scatterWeight] = groundScatter(roles, x, y, seed);
  const [other, mix] = roles.base !== undefined && edge < 2.25
    ? [roles.road, trailShoulder(edge, x, y, seed)]
    : [scatterSlot, scatterWeight];
  weights[base] = 15 - mix;
  weights[other] += mix;
}

/** Round the cumulative share so the eight native weights always sum to 15. */
function blendTerrainWeights(weights: Int16Array, other: Int16Array, share: number) {
  let accumulated = 0, emitted = 0;
  for (let l = 0; l < weights.length; l++) {
    accumulated += weights[l] * (1 - share) + other[l] * share;
    const next = Math.round(accumulated);
    weights[l] = next - emitted;
    emitted = next;
  }
}

function fillForestWeights(
  weights: Int16Array,
  x: number,
  y: number,
  roadEdge: number,
  base: number,
  scatter: number[],
  road: number,
  seed: number,
  shoreSlot: number,
  shoreBlend: number,
) {
  const broad = valueNoise(x / 17, y / 17, seed);
  const detail = valueNoise(x / 6, y / 6, seed + 1);
  const field = (1 + broad * 0.78 + detail * 0.22) * 0.5 * (scatter.length - 1);
  const slot = Math.floor(field);
  const edgeNoise = valueNoise(x / 6, y / 6, seed + 2);
  const t = Math.max(0, Math.min(1, (roadEdge + 1.25 + 0.75 * edgeNoise) / 6));
  const rockWeight = shoreSlot < 0 ? 0 : Math.round(15 * shoreBlend);
  const trailWeight = Math.round((15 - rockWeight) * (1 - t * t * (3 - 2 * t)));
  const grassWeight = 15 - rockWeight - trailWeight;
  const scatterWeight = Math.round(grassWeight * (0.32 + 0.12 * broad + 0.12 * detail));
  const adjacentWeight = Math.round(scatterWeight * (field - slot));
  const a = scatter[slot],
    b = scatter[Math.min(slot + 1, scatter.length - 1)];
  for (let l = 0; l < 8; l++) {
    weights[l] =
      (l === road ? trailWeight : 0) +
      (l === shoreSlot ? rockWeight : 0) +
      (l === base ? grassWeight - scatterWeight : 0) +
      (l === a ? scatterWeight - adjacentWeight : 0) +
      (l === b ? adjacentWeight : 0);
  }
}

// Sample the four nearest block centers in map space. Only the ground paint
// crosses the boundary. Placement, room surfaces and bank ownership stay local.
function continuousGroundMixer(spec: WorldSpec, layout: WorldLayout, roles: TerrainPaintRoles[]) {
  if (!spec.architecture?.referenceMode) return;
  const keys = layout.zones.map((zone, i) => zone.materials?.continuousGround && roles[i].base !== undefined
    ? JSON.stringify([zone.tileSet, zone.bank, roles[i].base, roles[i].slots, roles[i].road])
    : undefined);
  if (new Set(keys.filter(Boolean)).size < 2) return;
  const columns = spec.width / 8;
  const rows = spec.height / 8;
  const other = new Int16Array(8);
  const total = new Float64Array(8);
  return (owner: number, x: number, y: number) => {
    if (!keys[owner]) return;
    const left = Math.floor((x - 4) / 8);
    const bottom = Math.floor((y - 4) / 8);
    const zone = layout.zones[owner];
    const corners: { j: number; i: number }[] = [];
    let mixed = false;
    for (let j = 0; j < 4; j++) {
      const col = Math.max(0, Math.min(columns - 1, left + (j & 1)));
      const row = Math.max(0, Math.min(rows - 1, bottom + (j >> 1)));
      const i = layout.blocks[row * columns + col];
      if (!keys[i] || layout.zones[i].tileSet !== zone.tileSet || layout.zones[i].bank !== zone.bank)
        continue;
      mixed ||= keys[i] !== keys[owner];
      corners.push({ j, i });
    }
    if (!mixed) return;
    return (out: Int16Array, px: number, py: number, edge: number, seed: number, shore: number, rock: number) => {
      const u = smoothstep((px - 4) / 8 - left);
      const v = smoothstep((py - 4) / 8 - bottom);
      let mass = 0;
      total.fill(0);
      for (const { j, i } of corners) {
        const share = (j & 1 ? u : 1 - u) * (j & 2 ? v : 1 - v);
        if (!share) continue;
        const paint = roles[i];
        if (keys[i] !== keys[owner])
          fillForestWeights(other, px, py, edge, paint.base!, paint.slots, paint.road, seed, shore, rock);
        const source = keys[i] === keys[owner] ? out : other;
        mass += share;
        for (let k = 0; k < 8; k++) total[k] += share * source[k];
      }
      // Cumulative rounding preserves the native 15 weight units at triple joins.
      let cumulative = 0, emitted = 0;
      for (let k = 0; k < 8; k++) {
        cumulative += total[k];
        const next = Math.round(cumulative / mass);
        out[k] = next - emitted;
        emitted = next;
      }
    };
  };
}
