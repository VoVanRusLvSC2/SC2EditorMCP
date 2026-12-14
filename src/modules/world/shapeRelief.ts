import { buildFreightTerraces } from "./freightTerraces.js";
import { buildPortRelief } from "./portLandscape.js";
import { portCellGrade } from "./portCells.js";
import { portDistrictGrader } from "./portDistricts.js";
import { freightPlanClearance } from "./freightArchitecture.js";
import { gradeWorkYard, workYardClearance } from "./workYards.js";
import { railClearWidth } from "./railways.js";
import { gradeRedstoneCauseway, planRedstoneCauseway } from "./redstoneCauseway.js";
import { riverDepth, shorelineWeight } from "./structures.js";
import {
  areaDistance,
  cliffRowsFromCells,
  segmentDistance,
  valueNoise,
} from "../../core/geometry.js";
import { editNativeGeometry } from "./terrainAccess.js";
import { routeEdgeDistance, seedFor, smoothstep } from "./plan.js";
import { poolDepth } from "./campaignPools.js";
import { planDefenseLayout, worldDefenseBrief } from "./defenseLayout.js";
import { redstoneRidges, type RedstoneRidge } from "./redstoneRidges.js";
import { sculptRegionalDryFloors } from "./regionalRelief.js";
import {
  planRegionalOutcrops,
  planRegionalRanges,
  planRegionalUplands,
  planValleyWall,
} from "./regionalRanges.js";
import { finishRedstoneCliffs } from "./redstoneCliffFinish.js";
import { planRedstoneWaysides } from "./redstoneWaysides.js";
import { planRedstoneTalus } from "./redstoneDressing.js";
import { planNaturalEscarpments } from "./naturalEscarpments.js";
import { sculptVolcanicLowlands } from "./volcanicLowlands.js";
import { fitRedstoneSideCanyon, planRedstoneCanyons } from "./redstoneCanyons.js";
import { jungleBackdropLift } from "./woodlandPalette.js";
import { planAgriaForestCrests } from "./agriaForestCrests.js";
import { planRegionalBaseContours } from "./regionalBaseContours.js";
import { farmClearance } from "./agriaPlanting.js";
import { jungleSiteClearance } from "./jungleSites.js";
import type { Point2 } from "../terrain/types.js";
import type { prepareSurface } from "./prepareSurface.js";

export function shapeRelief(input: ReturnType<typeof prepareSurface>) {
  const worldHeightsStage = gradeWorldHeights(input);
  const reliefFeaturesStage = planReliefFeatures(worldHeightsStage);
  const contourHeightsStage = applyContourHeights(reliefFeaturesStage);
  const transitTerracesStage = fitTransitTerraces(contourHeightsStage);
  const {
    volcanic, regionalHills, regionalGround, spec, state, plan, structures, valleyWall, objectivePad,
    naturalVolcanicRidges, width, height, regionalLevel, ridges, terrainLevel, stagePadClearance,
    paintVolcanicRidges, hillCliff, reservedRidges, canyons, defense, regionalRanges, regionalUplands,
    regionalOutcrops, escarpments, massifRows, regionalBaseContours, crestTops, dryFloors,
    interchangeDecks, signalTerraces, regionalMassif, raisedTerraces, agriaForestCrests
  } = transitTerracesStage;
  const lowlands =
    volcanic && regionalHills && regionalGround && !spec.stages
      ? sculptVolcanicLowlands(state, spec, plan, structures, valleyWall, objectivePad)
      : undefined;
  let volcanicRims;
  if (naturalVolcanicRidges && spec.shoreRoads && Math.max(width, height) <= 96) {
    const compactRidges = redstoneRidges(
      spec,
      plan,
      structures.pools,
      regionalLevel,
      objectivePad,
      { stage: "finish", ridges, nativeLevel: terrainLevel },
      stagePadClearance,
    );
    paintVolcanicRidges(compactRidges);
    ridges.push(...compactRidges);
  }
  if (
    volcanic &&
    regionalHills &&
    regionalGround &&
    plan.defense &&
    hillCliff >= 0 &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
  ) {
    const bases = plan.defense.bases;
    const gates = bases.flatMap((base) => base.gates);
    const rimClearance = (p: Point2) =>
      Math.min(
        p.x - 3,
        width - 3 - p.x,
        p.y - 3,
        height - 3 - p.y,
        ...plan.routes.map((route) => routeEdgeDistance(p, route) - 0.85),
        ...bases.map((base) => -areaDistance(base.bounds, p) - 1.5),
        ...gates.map((gate) => segmentDistance(p, gate.top, gate.landing) - 4.25),
        ...structures.pools.map((pool) =>
          pool.outline ? -areaDistance(pool.outline, p) - 2.5 : -areaDistance(pool.bounds, p) - 2.5,
        ),
        objectivePad
          ? Math.hypot(p.x - objectivePad.center.x, p.y - objectivePad.center.y) -
              objectivePad.radius -
              1
          : Infinity,
      );
    volcanicRims = planNaturalEscarpments(
      width,
      height,
      terrainLevel,
      rimClearance,
      seedFor(spec.seed, "volcanic cliff rims"),
      true,
    );
    for (const { area, level } of volcanicRims.edits)
      editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level, cliffSet: 0 } });
  }
  const fittedReserves = reservedRidges.filter((ridge) => {
    if (
      ridges.some(
        (other) =>
          other.crown &&
          Math.hypot(other.center.x - ridge.center.x, other.center.y - ridge.center.y) < 16,
      )
    )
      return false;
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
      const sideCanyon = fitRedstoneSideCanyon(
        spec,
        plan,
        structures.pools,
        terrainLevel,
        canyons.cuts,
        objectivePad,
        index >= 3,
      );
      if (!sideCanyon) break;
      for (const area of sideCanyon.rows)
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: 0, cliffSet: hillCliff },
        });
      canyons.cuts.push(sideCanyon);
    }
  }
  let redstoneCauseway =
    volcanic &&
    regionalHills &&
    regionalGround &&
    defense &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
      ? planRedstoneCauseway(spec, plan, state, structures, objectivePad)
      : undefined;
  if (!redstoneCauseway && canyons && plan.defense && Math.max(width, height) > 96) {
    const interior = fitRedstoneSideCanyon(
      spec,
      plan,
      structures.pools,
      terrainLevel,
      canyons.cuts,
      objectivePad,
      false,
      true,
    );
    if (interior) {
      for (const area of interior.rows)
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: 0, cliffSet: hillCliff },
        });
      canyons.cuts.push(interior);
      redstoneCauseway = planRedstoneCauseway(spec, plan, state, structures, objectivePad);
    }
  }
  if (redstoneCauseway) {
    for (const area of redstoneCauseway.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 1, cliffSet: hillCliff },
      });
    gradeRedstoneCauseway(state, redstoneCauseway);
  }
  const redstoneCliffFinish =
    volcanic &&
    regionalHills &&
    regionalGround &&
    defense &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
      ? finishRedstoneCliffs(width, height, terrainLevel, (p) =>
          Math.min(
            ...plan.routes.map((route) => routeEdgeDistance(p, route) - 1.65),
            ...defense.bases.map((base) => -areaDistance(base.bounds, p)),
            redstoneCauseway ? -areaDistance(redstoneCauseway.area, p) - 2 : Infinity,
            ...defense.bases.flatMap((base) =>
              base.gates.map((gate) => segmentDistance(p, gate.top, gate.landing) - 5.2),
            ),
            ...structures.pools.map((pool) => -areaDistance(pool.outline ?? pool.bounds, p) - 3),
            objectivePad
              ? Math.hypot(p.x - objectivePad.center.x, p.y - objectivePad.center.y) -
                  objectivePad.radius -
                  1
              : Infinity,
          ),
        )
      : undefined;
  for (const { area, level } of redstoneCliffFinish?.edits ?? [])
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: { level, cliffSet: hillCliff },
    });
  const redstoneTalus =
    volcanic && regionalHills && regionalGround && Math.max(width, height) <= 120
      ? planRedstoneTalus(state, spec, plan, structures.pools, objectivePad)
      : [];
  const redstoneWaysides =
    volcanic &&
    regionalHills &&
    regionalGround &&
    defense &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
      ? planRedstoneWaysides(state, spec, plan, structures, objectivePad)
      : [];
  return {
    defense,
    redstoneWaysides,
    redstoneCauseway,
    hillCliff,
    ridges,
    regionalRanges,
    regionalUplands,
    regionalOutcrops,
    escarpments,
    volcanicRims,
    valleyWall,
    massifRows,
    regionalBaseContours,
    crestTops,
    terrainLevel,
    canyons,
    dryFloors,
    lowlands,
    interchangeDecks,
    signalTerraces,
    redstoneTalus,
    regionalMassif,
    redstoneCliffFinish,
    raisedTerraces,
    agriaForestCrests,
  };
}


function gradeWorldHeights({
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
}: ReturnType<typeof prepareSurface>) {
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
        relief +=
          boundary.weight(sx, sy) * (reliefAt(plan.zones[boundary.neighbor], sx, sy) - relief);
      for (const f of sculpted)
        if (f.zone === zone.id)
          relief += (f.form === "hill" ? 3.2 : -2.75) * sculptedWeight(f, sx, sy);
      for (const f of foothills) if (f.zone === zone.id) relief += 1.6 * sculptedWeight(f, sx, sy);
      const road = Math.min(
        distanceToRoutes(sx, sy, plan.routes),
        railDistanceAt(sx, sy, railClearWidth + 4) - railClearWidth,
      );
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
      const dryDepth =
        structures.dryCuts?.reduce((deep, cut) => Math.max(deep, poolDepth(x, y, cut)), 0) ?? 0;
      const backdrop =
        forestBackdrop && depth < 0.08 ? jungleBackdropLift(x, y, forestBackdrop, backdropSeed) : 0;
      let heightAtPoint =
        Math.max(
          4 + relief * blend + ambient + bankRelief,
          liquidFloor?.[y * (width + 1) + x] ?? -Infinity,
        ) +
        backdrop -
        depth -
        dryDepth * 0.86;
      if (!depth && !dryDepth && road > 1 && urbanLots.length) {
        let weight = 0;
        for (const lot of urbanLots) {
          const dx = Math.abs(x - lot.center.x),
            dy = Math.abs(y - lot.center.y);
          if (dx < 9 && dy < 9) weight = Math.max(weight, smoothstep((9 - Math.max(dx, dy)) / 4));
        }
        heightAtPoint += weight * smoothstep((road - 1) / 3) * (4.38 - heightAtPoint);
      }
      if (!depth && !dryDepth && road > 1)
        for (const scene of structures.railScenes) {
          if (scene.architecture) continue;
          const d = areaDistance(scene.floor, { x, y });
          if (d < -3) continue;
          const weight = smoothstep((d + 3) / 4) * smoothstep((road - 1) / 3);
          const deck =
            scene.kind === "cut" ? 5.3 + 0.3 * valueNoise(x / 4, y / 5, spec.seed) : 4.32;
          heightAtPoint += weight * (deck - heightAtPoint);
        }
      if (!depth)
        for (const lot of structures.tarsonisQuarters) {
          const distance = areaDistance(lot.area, { x, y });
          if (distance < -2.35) continue;
          const terrace = 4.68 + (lot.shore ? 0.34 : 0);
          const weight = smoothstep((distance + 2.35) / 2.8) * smoothstep((road - 1.15) / 2.2);
          heightAtPoint += weight * (terrace - heightAtPoint);
        }
      if (!depth)
        for (const bank of structures.tarsonisBanks) {
          const weight =
            smoothstep((areaDistance(bank.area, { x, y }) + 1.25) / 2.25) *
            smoothstep((road - 1.15) / 2.2);
          heightAtPoint += weight * (4.72 - heightAtPoint);
        }
      if (regionalHills && objectivePad && depth < 0.08) {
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
        const keepRelief = smoothstep(
          (railDistanceAt(sx, sy, railClearWidth + 4) - railClearWidth) / 4,
        );
        heightAtPoint = 4 + keepRelief * (heightAtPoint - 4);
      }
      if (plan.portCells) heightAtPoint += portCellGrade(plan.portCells, { x, y }, plan.routes);
      heightAtPoint += districtGrade({ x, y });
      state.sync!.delta(x, y, state.heights.setZ(x, y, heightAtPoint) - old);
    }
  return {
    state, spec, plan, campaign, volcanic, regionalHills, width, height, structures, regionalGround,
    objectivePad, stagePadClearance, region, jungleSites, sets, mainSet, fields, railSegments,
    railDistanceAt, distanceToRoutes, freightBlocks, liquidFloor
  };
}

function planReliefFeatures(stageInput: ReturnType<typeof gradeWorldHeights>) {
  const {
    state, spec, plan, campaign, volcanic, regionalHills, width, height, structures, regionalGround,
    objectivePad, stagePadClearance, region, jungleSites, sets, mainSet, fields, railSegments,
    railDistanceAt, distanceToRoutes, freightBlocks, liquidFloor
  } = stageInput;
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
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: 2, cliffSet: 0 },
        });
      for (const area of ridge.crown?.rows ?? [])
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: 3, cliffSet: 0 },
        });
    }
  };
  const fitCanyons = () =>
    volcanic &&
    regionalHills &&
    hillCliff >= 0 &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
      ? planRedstoneCanyons(
          spec,
          structures.pools,
          regionalHills.rangeClearance,
          terrainLevel,
          plan.regionalMassif,
        )
      : undefined;
  let canyons = fitCanyons();
  const regionalMassif =
    hillCliff >= 0 && !canyons?.cuts.some((cut) => cut.principal) ? plan.regionalMassif : undefined;
  const massifRows = regionalMassif?.rows ?? [];
  for (const area of massifRows)
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: { level: 2, cliffSet: hillCliff },
    });
  if (massifRows.length && canyons) canyons = fitCanyons();
  for (const cut of canyons?.cuts ?? [])
    for (const area of cut.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 0, cliffSet: hillCliff },
      });
  const reservedRidges =
    volcanic &&
    regionalHills &&
    regionalGround &&
    hillCliff >= 0 &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.min(width, height) >= 80 &&
    Math.max(width, height) <= 96
      ? redstoneRidges(
          spec,
          plan,
          structures.pools,
          terrainLevel,
          objectivePad,
          { stage: "reserve" },
          stagePadClearance,
        )
      : [];
  const agriaForestCrests =
    region === "Agria" &&
    regionalHills &&
    regionalGround &&
    hillCliff >= 0 &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
      ? planAgriaForestCrests(spec, plan, structures, terrainLevel, objectivePad)
      : [];
  const crestRows = agriaForestCrests.flatMap((crest) => crest.rows);
  const crestTops = agriaForestCrests.flatMap((crest) => crest.crown);
  for (const area of crestRows)
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: { level: 2, cliffSet: hillCliff },
    });
  for (const area of crestTops)
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: { level: 3, cliffSet: hillCliff },
    });
  const crestClearance = (p: Point2) => {
    let clearance = Infinity;
    for (const row of crestRows) clearance = Math.min(clearance, -areaDistance(row, p) - 2);
    return clearance;
  };
  const rangeClearance = (p: Point2) =>
    Math.min(
      regionalHills?.rangeClearance(p) ?? Infinity,
      jungleSiteClearance(jungleSites, p),
      canyons?.clearOfRim(p) ?? Infinity,
      crestClearance(p),
    );
  const rangeLevel = (x: number, y: number) =>
    (canyons && canyons.clearOfRim({ x, y }) <= 0) || crestClearance({ x, y }) <= 0
      ? 0
      : terrainLevel(x, y);
  const hillTerraces = hillCliff >= 0 ? (regionalHills?.terraces(rangeLevel) ?? []) : [];
  const hollows = hillTerraces.filter((terrace) => terrace.level === 0);
  const raisedTerraces = hillTerraces.filter((terrace) => terrace.level === 2);
  const dryFootprints = hollows.flatMap((terrace) => terrace.rows);
  // Reserve dry hollows while fitting surrounding ridges without creating
  // a native level-zero void in the heightfield.
  const regionalLevel = (x: number, y: number) =>
    dryFootprints.some((row) => x >= row.minX && x <= row.maxX && y >= row.minY && y <= row.maxY)
      ? 0
      : rangeLevel(x, y);
  for (const terrace of raisedTerraces)
    for (const area of terrace.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: terrace.level, cliffSet: hillCliff },
      });
  for (const terrace of raisedTerraces)
    for (const area of terrace.cap)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 3, cliffSet: hillCliff },
      });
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
  const contourCliffs = structures.contours.flatMap((contour) => {
    if (!sets[contour.bank].textures.includes(contour.material))
      throw Error(
        "WORLD_SITE_CONTOUR_MATERIAL_UNAVAILABLE: " + contour.id + "/" + contour.material,
      );
    if (contour.cliffLevel === undefined) return [];
    const cliffSet = contour.cliff
      ? mainSet.cliffs.indexOf(contour.cliff)
      : (campaign?.zones.find((zone) => zone.id === contour.zone)?.cliffSet ?? 0);
    if (cliffSet < 0) throw Error("WORLD_SITE_CONTOUR_CLIFF_UNAVAILABLE: " + contour.id);
    return [{ ...contour, level: contour.cliffLevel, cliffSet }];
  });
  return {
    contourCliffs, state, structures, mainSet, campaign, width, height, spec, plan, terrainLevel, fields,
    railSegments, railDistanceAt, volcanic, regionalLevel, objectivePad, stagePadClearance,
    paintVolcanicRidges, regionalHills, hillCliff, raisedTerraces, clearWorkYardStrokes, rangeClearance,
    regionalGround, distanceToRoutes, freightBlocks, hollows, liquidFloor, reservedRidges, canyons,
    massifRows, crestTops, regionalMassif, agriaForestCrests
  };
}

function applyContourHeights(stageInput: ReturnType<typeof planReliefFeatures>) {
  const {
    contourCliffs, state, structures, mainSet, campaign, width, height, spec, plan, terrainLevel, fields,
    railSegments, railDistanceAt, volcanic, regionalLevel, objectivePad, stagePadClearance,
    paintVolcanicRidges, regionalHills, hillCliff, raisedTerraces, clearWorkYardStrokes, rangeClearance,
    regionalGround, distanceToRoutes, freightBlocks, hollows, liquidFloor, reservedRidges, canyons,
    massifRows, crestTops, regionalMassif, agriaForestCrests
  } = stageInput;
  const paintContourCliff = ({ area, level, cliffSet }: (typeof contourCliffs)[number]) =>
    editNativeGeometry(state, { op: "cliff.paint", area, parameters: { level, cliffSet } });
  contourCliffs.filter((contour) => !contour.terrace).forEach(paintContourCliff);
  const terraces = [...structures.facility.terraces]
    .sort((a, b) => a.level - b.level)
    .map((t) => {
      const cliffSet = t.cliff
        ? mainSet.cliffs.indexOf(t.cliff)
        : (campaign?.zones.find((zone) => zone.id === t.zone)?.cliffSet ?? -1);
      if (cliffSet < 0) throw Error("WORLD_FACILITY_CLIFF_SET_UNAVAILABLE: " + t.id);
      editNativeGeometry(state, {
        op: "cliff.paint",
        area: t.footprint ?? t.area,
        parameters: { level: t.level, cliffSet },
      });
      return { ...t, cliffSet };
    });
  contourCliffs.filter((contour) => contour.terrace).forEach(paintContourCliff);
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
  const defense =
    brief &&
    planDefenseLayout(
      brief,
      terrainLevel,
      plan.defense,
      fields.length || railSegments.length
        ? (point) =>
            fields.some((field) => farmClearance(field, point) < 1.5) ||
            railDistanceAt(point.x, point.y, railClearWidth + 1.5) < railClearWidth + 1.5
        : undefined,
    );
  const naturalVolcanicRidges =
    campaign &&
    volcanic &&
    plan.defense &&
    plan.zones.every((z) => z.tileSet === "Redstone" && z.biome === "natural" && !z.composition) &&
    !structures.crossings.length &&
    !structures.chambers.length &&
    !structures.edges.length &&
    !structures.facility.grounds.length &&
    !structures.facility.spaces.length &&
    !defense?.access;
  const ridges = naturalVolcanicRidges
    ? redstoneRidges(
        spec,
        plan,
        structures.pools,
        regionalLevel,
        objectivePad,
        undefined,
        stagePadClearance,
      )
    : [];
  paintVolcanicRidges(ridges);
  const regionalRanges =
    regionalHills && hillCliff >= 0
      ? planRegionalRanges(
          [
            ...raisedTerraces,
            ...(campaign?.features ?? [])
              .filter((feature) => feature.form !== "ravine" && feature.strokes.length)
              .map((feature) => ({
                center: { x: feature.x, y: feature.y },
                rows: clearWorkYardStrokes(feature.strokes),
              })),
            ...ridges,
          ],
          rangeClearance,
          regionalLevel,
          seedFor(spec.seed, "regional ridges"),
          Math.min(width, height) < 120 ? 1 : 3,
          regionalHills.features
            .filter((feature) => feature.amplitude > 0)
            .map((feature) => feature.center),
        )
      : [];
  for (const range of regionalRanges)
    for (const area of range.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 2, cliffSet: hillCliff },
      });
  const uplandSeed = seedFor(spec.seed, "regional uplands");
  const regionalUplands =
    regionalHills && hillCliff >= 0
      ? planRegionalUplands(
          regionalRanges,
          width,
          height,
          rangeClearance,
          regionalLevel,
          uplandSeed,
        )
      : [];
  for (const upland of regionalUplands) {
    for (const area of upland.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 2, cliffSet: hillCliff },
      });
    const adjusted = new Set<number>();
    for (const cell of upland.interior)
      for (let y = cell.y - 1; y <= cell.y + 1; y++)
        for (let x = cell.x - 1; x <= cell.x + 1; x++) {
          const vertex = y * (width + 1) + x;
          if (adjusted.has(vertex) || (state.heights.mask(x, y) & 255) !== 2) continue;
          adjusted.add(vertex);
          const fold =
            0.62 * valueNoise(x / 13, y / 13, uplandSeed + 4) +
            0.19 * valueNoise(x / 5, y / 5, uplandSeed + 5);
          const old = state.heights.z(x, y);
          state.sync!.delta(x, y, state.heights.setZ(x, y, old + fold) - old);
        }
  }
  return {
    regionalHills, spec, hillCliff, plan, structures, rangeClearance, regionalLevel, state, width,
    height, defense, regionalGround, terrainLevel, objectivePad, railDistanceAt, distanceToRoutes,
    mainSet, freightBlocks, hollows, liquidFloor, volcanic, naturalVolcanicRidges, ridges,
    stagePadClearance, paintVolcanicRidges, reservedRidges, canyons, regionalRanges, regionalUplands,
    massifRows, crestTops, regionalMassif, raisedTerraces, agriaForestCrests
  };
}

function fitTransitTerraces(stageInput: ReturnType<typeof applyContourHeights>) {
  const {
    regionalHills, spec, hillCliff, plan, structures, rangeClearance, regionalLevel, state, width,
    height, defense, regionalGround, terrainLevel, objectivePad, railDistanceAt, distanceToRoutes,
    mainSet, freightBlocks, hollows, liquidFloor, volcanic, naturalVolcanicRidges, ridges,
    stagePadClearance, paintVolcanicRidges, reservedRidges, canyons, regionalRanges, regionalUplands,
    massifRows, crestTops, regionalMassif, raisedTerraces, agriaForestCrests
  } = stageInput;
  const valleyWall =
    regionalHills && spec.shoreRoads && !spec.stages && hillCliff >= 0
      ? planValleyWall(
          plan.routes,
          structures.pools,
          rangeClearance,
          regionalLevel,
          seedFor(spec.seed, "valley walls"),
        )
      : undefined;
  for (const area of valleyWall?.rows ?? [])
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: { level: 2, cliffSet: hillCliff },
    });
  const escarpments =
    regionalHills && hillCliff >= 0
      ? planNaturalEscarpments(
          width,
          height,
          regionalLevel,
          (p) =>
            Math.min(
              rangeClearance(p),
              ...(valleyWall?.rows.map((row) => -areaDistance(row, p) - 2) ?? []),
            ),
          seedFor(spec.seed, "natural escarpments"),
        )
      : undefined;
  for (const { area, level } of escarpments?.edits ?? [])
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: { level, cliffSet: hillCliff },
    });
  for (const summit of escarpments?.summits ?? [])
    for (const area of summit.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 3, cliffSet: hillCliff },
      });
  const regionalOutcrops =
    regionalHills && hillCliff >= 0 && Math.max(width, height) <= 120
      ? planRegionalOutcrops(
          width,
          height,
          (p) =>
            Math.min(
              rangeClearance(p),
              ...(valleyWall?.rows.map((row) => -areaDistance(row, p) - 2) ?? []),
            ),
          regionalLevel,
          seedFor(spec.seed, "regional outcrops"),
        )
      : [];
  for (const outcrop of regionalOutcrops)
    for (const area of outcrop.rows)
      editNativeGeometry(state, {
        op: "cliff.paint",
        area,
        parameters: { level: 2, cliffSet: hillCliff },
      });
  const regionalBaseContours =
    defense &&
    regionalHills &&
    regionalGround &&
    spec.shoreRoads &&
    !spec.stages &&
    Math.max(width, height) <= 120
      ? planRegionalBaseContours(spec, plan, structures, defense.bases, terrainLevel, objectivePad)
      : [];
  if (defense) {
    for (const op of defense.cliffs) editNativeGeometry(state, op);
    for (const contour of regionalBaseContours)
      for (const area of contour.rows)
        editNativeGeometry(state, {
          op: "cliff.paint",
          area,
          parameters: { level: 2, cliffSet: 0 },
        });
    for (const op of defense.ramps) editNativeGeometry(state, op);
  }
  // Reserve the same district boundaries for trains, cliffs and surface paint.
  // Clip the two-cell native skirt at real ramp mouths and service roads.
  const districtCliffs = [
    ...(spec.cityRidges ?? []),
    ...structures.railScenes
      .filter((scene) => scene.kind === "cut")
      .map((scene) => scene.floor.points),
  ];
  for (const outline of districtCliffs) {
    const area = { type: "polygon" as const, points: outline };
    const cells = [];
    for (let y = 3; y < height - 3; y += 2)
      for (let x = 3; x < width - 3; x += 2) {
        const p = { x, y };
        if (
          areaDistance(area, p) < 0 ||
          terrainLevel(x, y) !== 1 ||
          freightPlanClearance(plan.freightArchitecture, p) < 3.2 ||
          railDistanceAt(x, y, 9) < 9 ||
          distanceToRoutes(x, y, plan.routes) < 4 ||
          plan.zones.some((zone) => Math.hypot(x - zone.center.x, y - zone.center.y) < 8) ||
          plan.defense?.bases.some(
            (base) =>
              areaDistance(base.bounds, p) > -2 ||
              base.gates.some((g) => segmentDistance(p, g.top, g.landing) < 7),
          )
        )
          continue;
        cells.push(p);
      }
    for (const row of cliffRowsFromCells(cells))
      editNativeGeometry(state, {
        op: "cliff.paint",
        area: row,
        parameters: { level: 2, cliffSet: Math.max(0, mainSet.cliffs.indexOf("TarsonisCliff1")) },
      });
  }
  const interchangeDecks = plan.interchanges?.flatMap((junction) => junction.decks) ?? [];
  for (const block of freightBlocks)
    editNativeGeometry(state, {
      op: "cliff.paint",
      area: block.ledge,
      parameters: { level: 2, cliffSet: Math.max(0, mainSet.cliffs.indexOf("TarsonisCliff1")) },
    });
  for (const area of interchangeDecks)
    editNativeGeometry(state, {
      op: "cliff.paint",
      area,
      parameters: {
        level: 2,
        cliffSet: Math.max(0, mainSet.cliffs.indexOf("TarsonisCliff1")),
      },
    });
  const signalTerraces = buildFreightTerraces(
    spec,
    plan,
    structures,
    state,
    Math.max(0, mainSet.cliffs.indexOf("TarsonisCliff1")),
  );
  const dryFloors =
    regionalHills && hollows.length
      ? sculptRegionalDryFloors(
          state,
          hollows,
          regionalHills.rangeClearance,
          seedFor(spec.seed, "regional dry floor"),
          liquidFloor && ((x, y) => liquidFloor[y * (width + 1) + x]),
        )
      : undefined;
  return {
    volcanic, regionalHills, regionalGround, spec, state, plan, structures, valleyWall, objectivePad,
    naturalVolcanicRidges, width, height, regionalLevel, ridges, terrainLevel, stagePadClearance,
    paintVolcanicRidges, hillCliff, reservedRidges, canyons, defense, regionalRanges, regionalUplands,
    regionalOutcrops, escarpments, massifRows, regionalBaseContours, crestTops, dryFloors,
    interchangeDecks, signalTerraces, regionalMassif, raisedTerraces, agriaForestCrests
  };
}
