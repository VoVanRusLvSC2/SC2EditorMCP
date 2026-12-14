import { railDistance, railSegmentsNear } from "./railways.js";
import { shapeRedstoneLavaArms } from "./redstoneLavaArms.js";
import { applyOperations } from "./terrainAccess.js";
import { roomDistance, shorelineWeight } from "./structures.js";
import { areaDistance, segmentDistance, valueNoise } from "../../core/geometry.js";
import { facilityPassageDistance, facilitySpaceDistance } from "./facility.js";
import { seedFor, smoothstep } from "./plan.js";
import { verifyDefenseGround } from "./defenseCheck.js";
import { marsaraRoadPatina } from "./marsaraArt.js";
import { shapeRuralWoodland } from "./ruralWoodland.js";
import { planAgriaRoadside, shapeRedstoneDrainage } from "./roadside.js";
import { farmBed } from "./agriaPlanting.js";
import { jungleSiteClearance, sculptJungleSites } from "./jungleSites.js";
import { gradeJungleStonework, planJungleStonework } from "./jungleStonework.js";
import {
  gradeJungleWaterworks,
  planJungleWaterworks,
  waterworksClearance,
} from "./jungleWaterworks.js";
import { planJungleExpedition } from "./jungleExpedition.js";
import type { TerrainOperation } from "../terrain/types.js";
import {
  sampleGroundField,
  groundScatter,
  trailShoulder,
  fillNaturalWeights,
  blendTerrainWeights,
  fillForestWeights,
} from "./surfaceBlending.js";
import type { prepareSurface } from "./prepareSurface.js";
import type { shapeRelief } from "./shapeRelief.js";

export function paintMaterials(input: ReturnType<typeof prepareSurface> & ReturnType<typeof shapeRelief>) {
  const biomesStage = prepareBiomes(input);
  const terrainBrushStage = prepareTerrainBrush(biomesStage);
  const {
    height, width, freightSoil, redstoneLavaArms, painted, jungleWaterworks, jungleStonework,
    jungleExpedition, ruralWoodland, roadsideYards, redstoneDrainage
  } = terrainBrushStage;
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) paintCell(terrainBrushStage,x,y);
  return {
    freightSoil,
    jungleWaterworks,
    jungleStonework,
    jungleExpedition,
    ruralWoodland,
    roadsideYards,
    redstoneDrainage,
    redstoneLavaArms,
    transitionTexels:painted.transitionTexels,
    regionalGroundTexels:painted.regionalGroundTexels,
  };
}


function prepareBiomes({
  regionalHills,
  regionalGround,
  defense,
  spec,
  width,
  height,
  fitWoodland,
  state,
  plan,
  structures,
  objectivePad,
  region,
  volcanic,
  redstoneWaysides,
  redstoneCauseway,
  hillCliff,
  sets,
  campaign,
  jungleSites,
  ridges,
  regionalRanges,
  regionalUplands,
  regionalOutcrops,
  escarpments,
  volcanicRims,
  valleyWall,
  massifRows,
  regionalBaseContours,
  woodland,
  crestTops,
  fields,
  railSegments,
  masks,
  zoneAt,
  paletteRoles,
  sourceTileSets,
  naturalBoundary,
  terraceMaterials,
  facilityGrounds,
  facilitySpaces,
  facilityPassages,
  shorelines,
  shoreSlots,
  operationalCourtZones,
  groundFields,
  distanceToRoutes,
  terrainLevel,
  roadSurface,
  ruralRoads,
  bends,
  mixGround,
  sculpted,
  sculptedWeight,
  canyons,
  hillSamples,
  paintedRoutes,
  roadFootprint,
  railDistrictGround,
  dryFloors,
  lowlands,
  weatherMarSara,
  sync,
  textureBanks,
}: ReturnType<typeof prepareSurface> & ReturnType<typeof shapeRelief>) {
  const campaignRoadside =
    regionalHills &&
    regionalGround &&
    defense &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120;
  const ruralWoodland = fitWoodland
    ? shapeRuralWoodland(state, spec, plan, structures, objectivePad)
    : [];
  const roadsideYards =
    region === "Agria" && campaignRoadside
      ? planAgriaRoadside(state, spec, plan, structures, objectivePad)
      : [];
  const redstoneDrainage =
    volcanic && campaignRoadside
      ? shapeRedstoneDrainage(state, spec, plan, structures, objectivePad, redstoneWaysides)
      : undefined;
  const redstoneLavaArms =
    volcanic &&
    campaignRoadside &&
    !spec.fortifiedAccess &&
    !spec.sharedPalette &&
    plan.zones.every(
      (zone) => zone.tileSet === "Redstone" && zone.biome === "natural" && !zone.composition,
    )
      ? shapeRedstoneLavaArms(
          state,
          spec,
          plan,
          structures,
          redstoneWaysides,
          redstoneCauseway?.approach,
          objectivePad,
          hillCliff,
        )
      : undefined;
  if (defense) verifyDefenseGround(defense, state);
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
  const weights = new Int16Array(8),
    neighborWeights = new Int16Array(8);
  if (jungleSites.length) sculptJungleSites(state, spec, plan, jungleSites, hillCliff);
  const jungleStonework = plan.routes.some((route) => route.stoneRoad)
    ? planJungleStonework(spec, plan, state, structures, (point) =>
        jungleSiteClearance(jungleSites, point),
      )
    : undefined;
  if (jungleStonework) gradeJungleStonework(state, jungleStonework);
  const jungleWaterworks = structures.pools.some(
    (pool) => pool.shape === "terraced" || pool.shape === "temple",
  )
    ? planJungleWaterworks(spec, plan, state, structures, (point) =>
        jungleSiteClearance(jungleSites, point),
      )
    : undefined;
  if (jungleWaterworks) gradeJungleWaterworks(state, jungleWaterworks);
  const jungleExpedition = planJungleExpedition(
    spec,
    plan,
    state,
    structures,
    jungleSites,
    (point) => waterworksClearance(jungleWaterworks, point),
  );
  return {
    structures, state, volcanic, sets, ridges, regionalRanges, regionalUplands, regionalOutcrops,
    escarpments, volcanicRims, valleyWall, massifRows, regionalBaseContours, woodland, regionalHills,
    regionalGround, width, height, crestTops, region, campaignRoadside, fields, spec, railSegments,
    weights, masks, zoneAt, plan, paletteRoles, sourceTileSets, naturalBoundary, terraceMaterials,
    facilityGrounds, facilitySpaces, facilityPassages, shorelines, shoreSlots, rooms,
    operationalCourtZones, groundFields, distanceToRoutes, terrainLevel, roadSurface, ruralRoads, bends,
    mixGround, featureDistance, sculpted, sculptedWeight, canyons, hillSamples, paintedRoutes,
    roadFootprint, railDistrictGround, neighborWeights, dryFloors, dryFloorSlot, lowlands,
    redstoneLavaArms, weatherMarSara, sync, textureBanks, jungleWaterworks, jungleStonework,
    jungleExpedition, ruralWoodland, roadsideYards, redstoneDrainage
  };
}

function prepareTerrainBrush(stageInput: ReturnType<typeof prepareBiomes>) {
  const {
    structures, state, volcanic, sets, ridges, regionalRanges, regionalUplands, regionalOutcrops,
    escarpments, volcanicRims, valleyWall, massifRows, regionalBaseContours, woodland, regionalHills,
    regionalGround, width, height, crestTops, region, campaignRoadside, fields, spec, railSegments,
    weights, masks, zoneAt, plan, paletteRoles, sourceTileSets, naturalBoundary, terraceMaterials,
    facilityGrounds, facilitySpaces, facilityPassages, shorelines, shoreSlots, rooms,
    operationalCourtZones, groundFields, distanceToRoutes, terrainLevel, roadSurface, ruralRoads, bends,
    mixGround, featureDistance, sculpted, sculptedWeight, canyons, hillSamples, paintedRoutes,
    roadFootprint, railDistrictGround, neighborWeights, dryFloors, dryFloorSlot, lowlands,
    redstoneLavaArms, weatherMarSara, sync, textureBanks, jungleWaterworks, jungleStonework,
    jungleExpedition, ruralWoodland, roadsideYards, redstoneDrainage
  } = stageInput;
  const contourGrades: TerrainOperation[] = structures.contours.flatMap(({ area, grade }) =>
    grade
      ? [
          {
            op: grade.offset < 0 ? "height.lower" : "height.raise",
            area,
            amount: Math.abs(grade.offset),
            edgeBlend: grade.feather,
          },
        ]
      : [],
  );
  if (contourGrades.length) applyOperations(state, contourGrades);
  const painted = {transitionTexels:0,regionalGroundTexels:0};

  const volcanicStone = volcanic ? sets[0].textures.indexOf("RedstoneRock") : -1;
  const crackSlot = volcanic ? sets[0].textures.indexOf("RedstoneLavaCracks") : -1;
  const ridgeRows = [...ridges, ...regionalRanges, ...regionalUplands, ...regionalOutcrops]
    .flatMap((ridge) => ridge.rows)
    .concat(
      ridges.filter((ridge) => ridge.role === "summit").flatMap((ridge) => ridge.crown?.rows ?? []),
      escarpments?.summits.flatMap((summit) => summit.rows) ?? [],
      escarpments?.edits.filter((edit) => edit.level === 2).map((edit) => edit.area) ?? [],
      volcanicRims?.edits.filter((edit) => edit.level === 2).map((edit) => edit.area) ?? [],
    )
    .concat(
      valleyWall?.rows ?? [],
      massifRows,
      regionalBaseContours.flatMap((contour) => contour.rows),
    );
  const ridgeSlot = ridgeRows.length
    ? sets[0].textures.indexOf(woodland?.stone ?? (volcanic ? "RedstoneRock" : "AgriaRock"))
    : -1;
  const hillSlot = regionalHills
    ? sets[0].textures.indexOf(woodland?.soil ?? (volcanic ? "RedstoneFossils" : "AgriaDirtRough"))
    : -1;
  const ridgeShoulders =
    regionalGround && ridgeSlot >= 0 ? new Float32Array(width * height) : undefined;
  if (ridgeShoulders)
    for (const row of ridgeRows)
      for (let y = Math.max(0, row.minY - 2); y < Math.min(height, row.maxY + 2); y++)
        for (let x = Math.max(0, row.minX - 2); x < Math.min(width, row.maxX + 2); x++) {
          const index = y * width + x;
          const weight = smoothstep((2 + areaDistance(row, { x: x + 0.5, y: y + 0.5 })) / 2);
          ridgeShoulders[index] = Math.max(ridgeShoulders[index], weight);
        }
  const foliageSlot = crestTops.length ? sets[0].textures.indexOf("AgriaFoliage") : -1;
  const fieldVergeSlot =
    region === "Agria" && campaignRoadside ? sets[0].textures.indexOf("AgriaFoliage") : -1;
  const fieldBeds = fieldVergeSlot < 0 ? [] : fields.map((plot) => ({ plot, area: farmBed(plot) }));
  const fieldVergeSeed = seedFor(spec.seed, "field verge");
  const landformMarginSlot = campaignRoadside
    ? sets[0].textures.indexOf(volcanic ? "RedstoneRough" : "AgriaFoliage")
    : -1;
  const landformMarginSeed = seedFor(spec.seed, "landforms along roads");

  const crestSeed = seedFor(spec.seed, "Agria crest foliage");
  const crestCover = foliageSlot >= 0 ? new Float32Array((width + 1) * (height + 1)) : undefined;
  if (crestCover)
    for (const row of crestTops)
      for (let y = Math.max(0, row.minY - 4); y <= Math.min(height, row.maxY + 4); y++)
        for (let x = Math.max(0, row.minX - 4); x <= Math.min(width, row.maxX + 4); x++) {
          const index = y * (width + 1) + x;
          const weight = smoothstep((4 + areaDistance(row, { x, y })) / 4);
          crestCover[index] = Math.max(crestCover[index], weight);
        }
  const crackSeed = seedFor(spec.seed, "Redstone/ridge-material");
  // Dry freight districts have broad patches of worn grass and dirt between paved compounds.
  const freightSoil =
    spec.districtDrainage === "dry"
      ? {
          grass: sets[0].textures.indexOf("TarsonisGrass"),
          dirt: sets[0].textures.indexOf("TarsonisDirt"),
          concrete: sets[0].textures.indexOf("TarsonisConcrete"),
          detail: sets[0].textures.indexOf("TarsonisDetail"),
          weights: new Int16Array(8),
          seed: seedFor(spec.seed, "freight wasteland"),
        }
      : undefined;
  if (
    freightSoil &&
    [freightSoil.grass, freightSoil.dirt, freightSoil.concrete, freightSoil.detail].some(
      (slot) => slot < 0,
    )
  )
    throw Error("WORLD_DISTRICT_GROUND_UNAVAILABLE");
  const brush = {vergeShare:0, railCell:[] as typeof railSegments};
  const railBed = new Int16Array(8);

  if (railSegments.length) {
    const gravel = sets[0].textures.indexOf("TarsonisRubble"),
      wear = sets[0].textures.indexOf("TarsonisDetail");
    if (gravel < 0 || wear < 0) throw Error("WORLD_RAILWAY_BALLAST_UNAVAILABLE");
    railBed[gravel] = 9;
    railBed[wear] = 6;
  }
  const writeWeights = (x: number, y: number, totals: Uint16Array) => {
    if (freightSoil && brush.vergeShare > 0) {
      const px = (x + 0.5) / 8,
        py = (y + 0.5) / 8;
      const broad = valueNoise(px / 15, py / 12, freightSoil.seed);
      const broken = valueNoise(px / 4.8, py / 4.8, freightSoil.seed + 1);
      const grass = Math.round(15 * smoothstep(0.6 + 0.99 * broad + 0.39 * broken));
      freightSoil.weights[freightSoil.grass] = grass;
      freightSoil.weights[freightSoil.dirt] = 15 - grass;
      blendTerrainWeights(weights, freightSoil.weights, brush.vergeShare);
    }
    if (brush.railCell.length) {
      const px = (x + 0.5) / 8,
        py = (y + 0.5) / 8;
      const edge = railDistance({ x: px, y: py }, brush.railCell);
      const wear = valueNoise(px / 4, py / 4, spec.seed);
      const share = 0.77 * (1 - smoothstep((edge - 1.25 + 0.35 * wear) / 2.85));
      if (share > 0) blendTerrainWeights(weights, railBed, share);
    }
    // Exposed concrete survives in large patches beneath the dust of streets and yards.
    if (freightSoil && weights[freightSoil.detail]) {
      const patch = valueNoise((x + 0.5) / 74, (y + 0.5) / 74, freightSoil.seed + 2);
      const paving = Math.round(weights[freightSoil.detail] * (0.63 + 0.28 * patch));
      weights[freightSoil.detail] -= paving;
      weights[freightSoil.concrete] += paving;
    }
    for (let l = 0; l < 8; l++) totals[l] += weights[l];
    masks.setQuantizedWeights(x, y, weights);
  };
  return {
    height, width, spec, zoneAt, plan, paletteRoles, sourceTileSets, railSegments, brush,
    naturalBoundary, terraceMaterials, facilityGrounds, facilitySpaces, facilityPassages, shorelines,
    shoreSlots, rooms, operationalCourtZones, groundFields, sets, distanceToRoutes, freightSoil, state,
    fieldBeds, landformMarginSlot, terrainLevel, roadSurface, ruralRoads, bends, mixGround,
    featureDistance, sculpted, sculptedWeight, regionalGround, crackSlot, ridgeShoulders, canyons,
    hillSamples, hillSlot, paintedRoutes, roadFootprint, weights, masks, railDistrictGround,
    writeWeights, volcanic, crackSeed, neighborWeights, ridgeSlot, dryFloors, dryFloorSlot, lowlands,
    redstoneLavaArms, volcanicStone, crestCover, foliageSlot, crestSeed, landformMarginSeed,
    fieldVergeSeed, fieldVergeSlot, painted, weatherMarSara, sync, textureBanks, jungleWaterworks,
    jungleStonework, jungleExpedition, ruralWoodland, roadsideYards, redstoneDrainage
  };
}


function paintCell(context:ReturnType<typeof prepareTerrainBrush>, x:number, y:number) {
  const materialCellStage = sampleMaterialCell(context, x, y);
  const {
    reflect, width, height, roadDetail, distanceToRoutes, paintedRoutes, roadFootprint, refineEdge,
    boundary, cellRoadEdge, regionalGround, localSpaces, localPasses, terraceSlot, weights, masks,
    totals, railDistrictGround, room, localGround, shoreSlot, writeWeights, neighborWeights, painted,
    roles, zone, paletteRoles, plan, sync, textureBanks
  } = materialCellStage;
  const applyGround=createGroundPainter(materialCellStage);
  const applyRegion=createRegionPainter(materialCellStage);
      for (let dy = 0; dy < 8; dy++)
        for (let dx = 0; dx < 8; dx++) {
          const rawX = x + (dx + 0.5) / 8,
            rawY = y + (dy + 0.5) / 8;
          const px = reflect ? width - rawX : rawX,
            py = reflect ? height - rawY : rawY;
          const roadEdge = roadDetail
            ? distanceToRoutes(rawX, rawY, paintedRoutes, roadFootprint)
            : refineEdge ||
                (boundary && Math.abs(cellRoadEdge) < 7) ||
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
          if (
            railDistrictGround &&
            !room &&
            terraceSlot === undefined &&
            !localGround &&
            !facilitySpace &&
            shoreSlot < 0
          ) {
            const edge = Math.abs(cellRoadEdge) < 4 ? distanceToRoutes(rawX, rawY) : cellRoadEdge;
            railDistrictGround(weights, px, py, edge);
            writeWeights(x * 8 + dx, y * 8 + dy, totals);
            continue;
          }
          if(applyRegion(dx,dy,rawX,rawY,px,py,point,roadEdge,facilitySpace)) continue;
          const crossWeight =
            boundary &&
            !room &&
            terraceSlot === undefined &&
            !localGround &&
            !facilitySpace &&
            shoreSlot < 0
              ? boundary.weight(px, py)
              : 0;
          if (crossWeight > 0 && boundary) {
            fillNaturalWeights(weights, roles, px, py, roadEdge, zone.terrainSeed);
            fillNaturalWeights(
              neighborWeights,
              paletteRoles[boundary.neighbor],
              px,
              py,
              roadEdge,
              plan.zones[boundary.neighbor].terrainSeed,
            );
            blendTerrainWeights(weights, neighborWeights, crossWeight);
            writeWeights(x * 8 + dx, y * 8 + dy, totals);
            if (crossWeight < 1) painted.transitionTexels++;
            continue;
          }
          applyGround(dx,dy,rawX,rawY,px,py,point,roadEdge,facilitySpace,facilitySlot,padEdge);
        }
      const dominant = totals.indexOf(Math.max(...totals));
      sync.set(x, y, zone.bank * 8 + dominant);
      for (const layer of textureBanks[zone.bank].layers) layer.maskWeight += totals[layer.slot];
}


function sampleMaterialCell(context:ReturnType<typeof prepareTerrainBrush>, x:number, y:number) {
  const {
    height, width, spec, zoneAt, plan, paletteRoles, sourceTileSets, railSegments, brush,
    naturalBoundary, terraceMaterials, facilityGrounds, facilitySpaces, facilityPassages, shorelines,
    shoreSlots, rooms, operationalCourtZones, groundFields, sets, distanceToRoutes, freightSoil, state,
    fieldBeds, landformMarginSlot, terrainLevel, roadSurface, ruralRoads, bends, mixGround,
    featureDistance, sculpted, sculptedWeight, regionalGround, crackSlot, ridgeShoulders, canyons,
    hillSamples, hillSlot, paintedRoutes, roadFootprint, weights, masks, railDistrictGround,
    writeWeights, volcanic, crackSeed, neighborWeights, ridgeSlot, dryFloors, dryFloorSlot, lowlands,
    redstoneLavaArms, volcanicStone, crestCover, foliageSlot, crestSeed, landformMarginSeed,
    fieldVergeSeed, fieldVergeSlot, painted, weatherMarSara, sync, textureBanks
  } = context;
      const reflect = spec.mode === "ladder" && y >= height / 2;
      const zone = zoneAt(reflect ? width - 1 - x : x, reflect ? height - 1 - y : y);
      const zoneIndex = plan.zones.indexOf(zone);
      const roles = paletteRoles[zoneIndex];
      const sameSurface = (id: string) => sourceTileSets.get(id) === zone.tileSet;
      const cell = { x: x + 0.5, y: y + 0.5 };
      if (railSegments.length) brush.railCell = railSegmentsNear(cell, railSegments, 5);
      const boundary = naturalBoundary?.(zoneIndex, cell.x, cell.y);
      const terraceSlot = terraceMaterials.find(
        (terrace) =>
          sameSurface(terrace.zone) && areaDistance(terrace.footprint ?? terrace.area, cell) >= 0,
      )?.slot;
      let groundDist = -Infinity;
      const localGround = facilityGrounds.reduce<(typeof facilityGrounds)[number] | undefined>(
        (closest, g) => {
          if (!sameSurface(g.zone)) return closest;
          const d = areaDistance(g.area, cell);
          if (d <= groundDist || (g.exteriorReach !== undefined && d < -g.exteriorReach - 1))
            return closest;
          groundDist = d;
          return g;
        },
        undefined,
      );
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
            : !(
                spec.architecture?.referenceMode &&
                zone.materials?.continuousGround &&
                operationalCourtZones.has(zone.id) &&
                groundFields.has(zone.tileSet)
              ) &&
              roles.engineering &&
              (!roles.mixed ||
                Math.max(Math.abs(x + 0.5 - zone.center.x), Math.abs(y + 0.5 - zone.center.y)) <
                  12)));
      const redstoneShoulder =
        !!plan.defense &&
        zone.tileSet === "Redstone" &&
        zone.biome === "natural" &&
        !onPad &&
        sets[zone.bank].textures[roles.road] !== "RedstonePanels";
      const cellRoadEdge = distanceToRoutes(x + 0.5, y + 0.5);
      if (freightSoil) {
        const baseMargin = Math.min(
          ...(plan.defense?.bases ?? []).map((b) => -areaDistance(b.bounds, cell)),
        );
        const shoulder = smoothstep((cellRoadEdge + 1.1) / 4.6);
        brush.vergeShare = 0.82 * shoulder * smoothstep((baseMargin + 1) / 4);
      }
      const fieldVerge =
        cellRoadEdge > 0.35 && !((state.visibility?.raw(x, y) ?? 0) & 5)
          ? fieldBeds.filter(({ area }) => {
              const distance = areaDistance(area, { x: x + 0.5, y: y + 0.5 });
              return distance < 0.25 && distance > -4.3;
            })
          : [];

      const rimAtRoute =
        landformMarginSlot >= 0 &&
        x > 3 &&
        y > 3 &&
        x < width - 4 &&
        y < height - 4 &&
        cellRoadEdge > 0.5 &&
        cellRoadEdge < 8.25 &&
        !((state.visibility?.raw(x, y) ?? 0) & 5) &&
        [
          terrainLevel(x - 3, y),
          terrainLevel(x + 3, y),
          terrainLevel(x, y - 3),
          terrainLevel(x, y + 3),
        ].some((level) => level !== terrainLevel(x, y));
      const roadDetail =
        roadSurface &&
        !onPad &&
        terraceSlot === undefined &&
        !localGround &&
        shoreSlot < 0 &&
        cellRoadEdge < (ruralRoads ? 4.62 : 3.05) &&
        !((state.visibility?.raw(x, y) ?? 0) & 5);
      const groundField = zone.materials?.continuousGround
        ? groundFields.get(zone.tileSet)
        : undefined;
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
      const basin = sculpted.find((f) => f.form === "basin" && f.zone === zone.id);
      const basinWeight =
        basin && cellRoadEdge > 2.25 && !onPad
          ? Math.round(11 * sculptedWeight(basin, cell.x, cell.y))
          : 0;
      const basinSlot =
        roles.accents[0] ?? roles.slots.find((slot) => slot !== roles.base) ?? roles.road;
      const volcanicRim =
        regionalGround && crackSlot >= 0 && cellRoadEdge > 2
          ? featureDistance(cell.x, cell.y)
          : Infinity;
      // Treat the cliff rows as one footprint so material never fades along an internal row edge.
      const ridgeGround = cellRoadEdge > 1 ? (ridgeShoulders?.[y * width + x] ?? 0) : 0;
      const canyonFloor =
        canyons &&
        !((state.visibility?.raw(x, y) ?? 0) & 5) &&
        [
          terrainLevel(x, y),
          terrainLevel(x + 1, y),
          terrainLevel(x, y + 1),
          terrainLevel(x + 1, y + 1),
        ].every((level) => level === 0);
      const lift =
        hillSamples && hillSlot >= 0 && cellRoadEdge > 1.1 ? hillSamples[y * (width + 1) + x] : 0;
  return {
    x, y, reflect, width, height, roadDetail, distanceToRoutes, paintedRoutes, roadFootprint, refineEdge,
    boundary, cellRoadEdge, regionalGround, localSpaces, localPasses, terraceSlot, weights, masks,
    totals, railDistrictGround, room, localGround, shoreSlot, writeWeights, onPad, volcanic, basinWeight,
    ridgeEdge, volcanicRim, crackSeed, neighborWeights, basinSlot, crackSlot, ridgeGround, ridgeSlot,
    lift, hillSlot, dryFloors, dryFloorSlot, lowlands, redstoneLavaArms, volcanicStone, canyonFloor,
    crestCover, foliageSlot, crestSeed, rimAtRoute, landformMarginSeed, landformMarginSlot, fieldVerge,
    fieldVergeSeed, fieldVergeSlot, roadSurface, painted, roles, zone, paletteRoles, plan, groundField,
    shoreBlend, spec, mixContinuous, bend, redstoneShoulder, engineeredComposition, weatherMarSara, sets,
    constructed, paving, operationalCourtZones, hardGround, sync, textureBanks
  };
}


function createRegionPainter(context:ReturnType<typeof sampleMaterialCell>) {
  const {
    x, y, width, roadDetail, roadFootprint, regionalGround, terraceSlot, weights, totals, localGround,
    shoreSlot, writeWeights, onPad, volcanic, basinWeight, ridgeEdge, volcanicRim, crackSeed,
    neighborWeights, basinSlot, crackSlot, ridgeGround, ridgeSlot, lift, hillSlot, dryFloors,
    dryFloorSlot, lowlands, redstoneLavaArms, volcanicStone, canyonFloor, crestCover, foliageSlot,
    crestSeed, rimAtRoute, landformMarginSeed, landformMarginSlot, fieldVerge, fieldVergeSeed,
    fieldVergeSlot, roadSurface, painted
  } = context;
return (dx:number, dy:number, rawX:number, rawY:number, px:number, py:number, point:{x:number;y:number}, roadEdge:number, facilitySpace:ReturnType<typeof sampleMaterialCell>["localSpaces"][number]|undefined)=> {
          if (
            regionalGround &&
            !onPad &&
            terraceSlot === undefined &&
            !localGround &&
            !facilitySpace &&
            shoreSlot < 0 &&
            (volcanic || (!basinWeight && !(ridgeEdge >= 0 && ridgeEdge < 5)))
          ) {
            regionalGround(weights, px, py, roadEdge);
            const weather =
              volcanicRim > -1 && volcanicRim < 6
                ? 0.28 *
                  smoothstep((volcanicRim + 1) / 2.5) *
                  (1 - smoothstep(volcanicRim / 6)) *
                  smoothstep(0.65 + valueNoise(px / 4.5, py / 4.5, crackSeed)) *
                  smoothstep((roadEdge - 2) / 3)
                : 0;
            if (basinWeight || weather) {
              neighborWeights.fill(0);
              neighborWeights[basinWeight ? basinSlot : crackSlot] = 15;
              blendTerrainWeights(
                weights,
                neighborWeights,
                basinWeight ? basinWeight / 15 : weather,
              );
            }
            if (ridgeGround) {
              const mineral = 0.48 + 0.21 * valueNoise(px / 6, py / 6, crackSeed);
              neighborWeights.fill(0);
              neighborWeights[ridgeSlot] = 15;
              blendTerrainWeights(
                weights,
                neighborWeights,
                ridgeGround * mineral * smoothstep((roadEdge - 1) / 2),
              );
            }
            if (lift) {
              const weathered =
                0.37 *
                smoothstep((Math.abs(lift) - 0.4) / 1.6) *
                (0.6 + 0.4 * valueNoise(px / 3.8, py / 3.8, crackSeed)) *
                smoothstep((roadEdge - 1) / 3);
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
                blendTerrainWeights(
                  weights,
                  neighborWeights,
                  bed * (0.77 + 0.13 * valueNoise(px / 3, py / 3, crackSeed)),
                );
              }
            }
            if (lowlands && crackSlot >= 0) {
              const bed = sampleGroundField(lowlands.ground, width + 1, x, y, dx, dy);
              if (bed) {
                const track = 0.46 + 0.54 * smoothstep((roadEdge + 0.8) / 3.5);
                const pattern = 0.7 + 0.15 * valueNoise(px / 6.4, py / 6.4, crackSeed + 3);
                neighborWeights.fill(0);
                neighborWeights[crackSlot] = 15;
                blendTerrainWeights(weights, neighborWeights, bed * pattern * track);
              }
            }
            if (redstoneLavaArms && crackSlot >= 0) {
              const scorch =
                redstoneLavaArms.scorch(x, y) *
                (0.64 + 0.16 * valueNoise(px / 3, py / 3, crackSeed));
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
                blendTerrainWeights(weights, neighborWeights, stone * 0.91);
              }
            }
            if (canyonFloor && dryFloorSlot >= 0 && crackSlot >= 0) {
              const fractures = Math.round(
                9 * smoothstep((valueNoise(px / 6.1, py / 6.1, crackSeed + 8) + 0.15) / 0.85),
              );
              neighborWeights.fill(0);
              neighborWeights[crackSlot] = fractures;
              neighborWeights[dryFloorSlot] = 15 - fractures;
              blendTerrainWeights(weights, neighborWeights, 0.71);
            }
            if (crestCover && roadEdge > 2) {
              const cover = sampleGroundField(crestCover, width + 1, x, y, dx, dy);
              if (cover) {
                neighborWeights.fill(0);
                neighborWeights[foliageSlot] = 15;
                blendTerrainWeights(
                  weights,
                  neighborWeights,
                  cover *
                    (0.6 + 0.18 * valueNoise(px / 4.8, py / 4.8, crestSeed)) *
                    smoothstep((roadEdge - 2) / 2.5),
                );
              }
            }
            if (rimAtRoute && roadEdge > 0.65) {
              const grain = valueNoise(rawX / 5, rawY / 5, landformMarginSeed);
              const skirt =
                smoothstep((roadEdge - 0.65) / 2.15) * (1 - smoothstep((roadEdge - 5.6) / 2.6));
              neighborWeights.fill(0);
              neighborWeights[landformMarginSlot] = 15;
              blendTerrainWeights(weights, neighborWeights, skirt * (0.24 + 0.14 * grain));
            }
            if (fieldVerge.length && roadEdge > 0.15) {
              const grain = valueNoise(rawX / 4, rawY / 4, fieldVergeSeed);
              const cover = Math.max(
                ...fieldVerge.map(({ plot, area }) => {
                  const distance = -areaDistance(area, point);
                  const access = plot.access
                    ? smoothstep(
                        (segmentDistance(point, plot.access.from, plot.access.entrance) - 1.5) /
                          1.6,
                      )
                    : 1;
                  return (
                    smoothstep(distance / 0.8) *
                    (1 - smoothstep((distance - 1) / (2.5 + 0.6 * grain))) *
                    access
                  );
                }),
              );
              neighborWeights.fill(0);
              neighborWeights[fieldVergeSlot] = 15;
              blendTerrainWeights(
                weights,
                neighborWeights,
                cover * (0.49 + 0.2 * grain) * smoothstep(roadEdge),
              );
            }
            if (roadSurface && roadDetail && roadEdge < (roadFootprint.rural ? 4.45 : 2.95)) {
              const { worn, body, shoulder, vegetation } = roadSurface.sample(
                px,
                py,
                roadEdge,
                roadFootprint,
              );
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
            painted.regionalGroundTexels++;
            return true;
          }
  return false;
};
}


function createGroundPainter(context:ReturnType<typeof sampleMaterialCell>) {
  const {x,y}=context;
  const {
    width, height, terraceSlot, weights, totals, room, localGround, shoreSlot, writeWeights, onPad,
    basinWeight, ridgeEdge, neighborWeights, basinSlot, roles, zone, groundField, shoreBlend, spec,
    mixContinuous, bend, redstoneShoulder, engineeredComposition, weatherMarSara, sets, constructed,
    paving, operationalCourtZones, hardGround
  } = context;
function finishGroundWeights(index:number,next:number|undefined,mix:number,px:number,py:number,roadEdge:number,facilitySpace:ReturnType<typeof sampleMaterialCell>["localSpaces"][number]|undefined,padEdge:number,facilitySlot:number|undefined,dx:number,dy:number){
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
          if (
            zone.artRole === "zerg" &&
            zone.tileSet === "MarSara" &&
            !onPad &&
            roadEdge > 1.25 &&
            !hardGround
          ) {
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
return (dx:number, dy:number, rawX:number, rawY:number, px:number, py:number, point:{x:number;y:number}, roadEdge:number, facilitySpace:ReturnType<typeof sampleMaterialCell>["localSpaces"][number]|undefined,facilitySlot:number|undefined,padEdge:number)=> {
          let index: number,
            mix = 0,
            next: number | undefined;
          if (room) {
            index = roomDistance(room, rawX, rawY) >= -1 ? room.trim : room.floor;
          } else if (terraceSlot !== undefined) {
            index = terraceSlot;
          } else if (localGround) {
            if (localGround.surfaceOutline && roadEdge > 0) {
              const weathering = valueNoise(px / 3.2, py / 3.2, zone.terrainSeed) - 0.5;
              const edge = areaDistance(localGround.surfaceOutline, point) + 1.8 * weathering;
              fillNaturalWeights(weights, roles, px, py, roadEdge, zone.terrainSeed);
              neighborWeights.fill(0);
              neighborWeights[localGround.floorSlot] = Math.round(
                15 * smoothstep((edge + 0.3) / 2.8),
              );
              neighborWeights[localGround.trimSlot] += 15 - neighborWeights[localGround.floorSlot];
              blendTerrainWeights(weights, neighborWeights, smoothstep((edge + 1.7) / 2.35));
              writeWeights(x * 8 + dx, y * 8 + dy, totals);
              return;
            }
            const yardEdge = areaDistance(localGround.area, point);
            if (roadEdge <= 0) index = roles.road;
            else if (yardEdge >= 0)
              index = yardEdge < 0.95 ? localGround.trimSlot : localGround.floorSlot;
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
              return;
            }
          } else if (
            (roles.featheredForest || (groundField && !onPad)) &&
            roles.base !== undefined &&
            !facilitySpace
          ) {
            const soilSeed = groundField?.seed ?? zone.terrainSeed;
            const rock =
              shoreBlend *
              (0.78 +
                0.18 *
                  valueNoise(
                    px / 4,
                    py / 4,
                    (spec.architecture?.referenceMode && groundField
                      ? groundField.seed
                      : zone.terrainSeed) + 4,
                  ));
            fillForestWeights(
              weights,
              px,
              py,
              roadEdge,
              roles.base,
              roles.slots,
              roles.road,
              soilSeed,
              shoreSlot,
              rock,
            );
            mixContinuous?.(weights, px, py, roadEdge, soilSeed, shoreSlot, rock);
            if (bend && !basinWeight && roadEdge > bend.shoulder && roadEdge < 7 && !shoreBlend) {
              const reach = smoothstep(
                (bend.radius - Math.hypot(px - bend.center.x, py - bend.center.y)) / 5,
              );
              const fade = bend.span + 0.8 * valueNoise(px / 3, py / 3, soilSeed);
              const inset = roadEdge - bend.shoulder;
              const amount = reach * smoothstep(inset / 0.8) * smoothstep((fade + 1 - inset) / 1.4);
              if (amount > 0) {
                neighborWeights.fill(0);
                neighborWeights[bend.slot] = 15;
                blendTerrainWeights(weights, neighborWeights, 0.86 * amount);
              }
            }
            if (basinWeight) {
              neighborWeights.fill(0);
              neighborWeights[basinSlot] = 15;
              blendTerrainWeights(weights, neighborWeights, basinWeight / 15);
            }
            writeWeights(x * 8 + dx, y * 8 + dy, totals);
            return;
          } else if (redstoneShoulder && roadEdge > -1 && roadEdge < 2.6) {
            [index] = groundScatter(roles, px, py, zone.terrainSeed);
            next = roles.road;
            const edgeNoise = 0.22 * valueNoise(px / 4, py / 4, zone.terrainSeed);
            mix = Math.round(15 * (1 - smoothstep((roadEdge + 0.78 + edgeNoise) / 3.15)));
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
            const inset =
              paving - Math.max(Math.abs(px - zone.center.x), Math.abs(py - zone.center.y));
            index =
              inset < 0.7
                ? roles.trim
                : sets[zone.bank].textures.indexOf(engineeredComposition.pavingTexture);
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
          finishGroundWeights(index,next,mix,px,py,roadEdge,facilitySpace,padEdge,facilitySlot,dx,dy);

};
}
