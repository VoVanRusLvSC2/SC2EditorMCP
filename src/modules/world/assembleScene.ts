import { sightAssets, warmSightAssets } from "./sceneVisibility.js";
import { architecturePlacements, sampleArchitectureWater } from "./architectureSurface.js";
import { auditBaseScale } from "./baseScale.js";
import { protectCourtFloors, type CourtFloor } from "./operationalCourts.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseState } from "./terrainAccess.js";
import { pathingFiles } from "../terrain/paintedCellMasks.js";
import { routeEdgeDistance } from "./plan.js";
import { railClearWidth, railDistance } from "./railways.js";
import { interchangeActor, railInterchangeScene } from "./railInterchanges.js";
import { freightBlockClearance } from "./freightBlocks.js";
import { traceFacilityFloorJoints } from "./floorJoints.js";
import { worldDecor } from "./decor.js";
import { templeWallBlocks } from "./jungleTempleComplex.js";
import { applyEnvironment } from "./applyEnvironment.js";
import { riverDepth, worldPathing, structureObjects, waterOperations } from "./structures.js";
import { assertMissionCirculation, auditMissionArchitecture } from "./missionArchitectureAudit.js";
import { portSurfaceWorkBlocks } from "./portSurfaceWorks.js";
import { portSceneryBlockers } from "./portLandscape.js";
import { regionalBaseProps } from "./regionalBases.js";
import { redstoneWaysideAisles } from "./redstoneWaysides.js";
import { roadsideAisles } from "./roadside.js";
import { planCanyonLava } from "./redstoneLava.js";
import { placeRegionalBaseScenes } from "./regionalBaseScenes.js";
import {
  paintRegionalBaseYards,
  paintRegionalRouteYard,
  placeRegionalYardMarkings,
} from "./regionalYards.js";
import { plannedTerrain, summarizeCoverage } from "./buildSupport.js";
import type { BuildInputs } from "./workspace.js";
import type { buildFoundation } from "./buildFoundation.js";

type AssemblyInputs = BuildInputs & Awaited<ReturnType<typeof buildFoundation>>;
export async function assembleScene(input: AssemblyInputs){
  const {browse,resources,scope,objects,authoredIds,starts,draftLayout}=input;
  const {
    assembled,
    decoration,
    sightModels,
    gates,
    relays,
    baseScenes,
    baseYards,
    yardMarkings,
    routeYard,
    canyonLava,
    architecturePreflight,
  } = await browse.withSnapshot(() => assembleFromSnapshot(input));
  const decor = decoration.placements;

  const scenicTypes = new Set(decoration.scenicTypes);
  if (resources.coverage) {
    const placed = decoration.qualifyingTypes.length;
    if (placed < resources.coverage.minimum)
      throw Error(
        "WORLD_DECOR_REFERENCE_SHORTFALL: " +
          JSON.stringify({
            ...summarizeCoverage(resources.coverage),
            placed,
          }),
      );
  } else if (resources.campaign) {
    const { min, max } = resources.campaign.decorBudget;
    if (scenicTypes.size < min || scenicTypes.size > max)
      throw Error(
        "WORLD_CAMPAIGN_DECOR_BUDGET: " + scenicTypes.size + " expected " + min + ".." + max,
      );
  }
  if (scope !== "full")
    for (const object of objects.list()) {
      if (
        object.id === undefined ||
        object.kind === "ObjectDoodad" ||
        (draftLayout && (authoredIds.has(object.id) || starts.includes(object.id)))
      )
        continue;
      objects.remove(object.id);
    }
  return {
    relays,
    gates,
    assembled,
    decoration,
    decor,
    sightModels,
    architecturePreflight,
    baseYards,
    routeYard,
    canyonLava,
    baseScenes,
    yardMarkings,
    scenicTypes,
  };
}

async function assembleFromSnapshot(input:AssemblyInputs){
  const structuralObjectsStage = await assembleStructuralObjects(input);
  const sceneYardsStage = await placeSceneYards(structuralObjectsStage);
  const {
    arms, canyonLava, surface, layout, spec, structures, dir, copy, browse, lighting, depthFog,
    finishStage, architecture, state, signal, baseYards, routeYard, scope, objects, authoredForces,
    landscapeOnly, assembled, permanentFootprints, economy, courts, attempt, planId, key, palette,
    resources, defenseReserved, retryAccent, gates, relays, baseScenes, yardMarkings
  } = sceneYardsStage;
    const liquid =
      arms || canyonLava
        ? (x: number, y: number) =>
            arms?.contains(x, y) === true || canyonLava?.contains(x, y) === true
        : undefined;
    const templeWalls =
      surface.jungleWaterworks?.complexes.flatMap((complex) => complex.walls) ?? [];
    const sceneryBlocked = portSceneryBlockers(layout);
    const pathBlocked =
      templeWalls.length || sceneryBlocked || surface.portSurfaceWorks.length
        ? (x: number, y: number) =>
            templeWallBlocks({ x, y }, templeWalls) ||
            sceneryBlocked?.(x, y) === true ||
            portSurfaceWorkBlocks({ x, y }, surface.portSurfaceWorks) ||
            liquid?.(x, y) === true
        : liquid;
    const pathing = worldPathing(spec, structures, pathBlocked);
    await fs.writeFile(path.join(dir, pathingFiles.noPathing), pathing);
    const water = [
      ...waterOperations(spec, structures),
      ...(arms?.operations ?? []),
      ...(canyonLava?.operations ?? []),
    ];
    await applyEnvironment({ copy, browse, dir, lighting, depthFog, spec, layout }, water);
    finishStage("structuresAndWater");
    let architecturePreflight;
    const hasShoreDressing = structures.pools.some((pool) => pool.shore?.length);
    let shoreWater: ReturnType<typeof sampleArchitectureWater>["waterCells"];
    if (hasShoreDressing && !architecture)
      shoreWater = sampleArchitectureWater(
        plannedTerrain(spec, structures, state.sources),
      ).waterCells;
    const courtFloors: CourtFloor[] = [];
    if (architecture) {
      signal?.throwIfAborted();
      const files = new Map(state.sources);
      files.set(pathingFiles.noPathing, pathing);
      const changedComponents = [
        ...(baseYards.length || routeYard ? ["t3TextureMasks", "t3SyncTextureInfo"] : []),
        ...(water.length
          ? [
              "t3Water",
              "Base.SC2Data/GameData/WaterData.xml",
              pathingFiles.cliffBlocking,
              pathingFiles.deepWater,
            ]
          : []),
      ];
      await Promise.all(
        changedComponents.map(async (file) => {
          try {
            files.set(file, await fs.readFile(path.join(dir, file)));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            files.delete(file);
          }
        }),
      );
      // Scope filtering later removes supplemental units in scenery and layout builds.
      const units =
        scope === "full"
          ? architecturePlacements(objects.list(), spec.width, spec.height).filter(
              (unit) => unit.kind === "Unit",
            )
          : authoredForces.map((unit) => ({ ...unit, id: unit.catalogId }));
      const baseScale = landscapeOnly ? [] : auditBaseScale(spec, layout, structures, units);
      const terrain = parseState(files);
      if (hasShoreDressing) shoreWater = sampleArchitectureWater(terrain).waterCells;
      const movement = auditMissionArchitecture(
        spec,
        architecture,
        terrain,
        [...assembled.reserved, ...permanentFootprints],
        [],
        lighting?.id,
        economy,
        structures.facility.terraces,
        courts,
        landscapeOnly ? undefined : units,
        (floor) => courtFloors.push(floor),
      );
      assertMissionCirculation(movement);
      const file = path.join(attempt, "Architecture-Preflight.json");
      await fs.writeFile(
        file,
        JSON.stringify({ ...movement, stage: "beforeDecoration", planId, baseScale }),
      );
      architecturePreflight = key(file);
      finishStage("architecturePreflight");
    }
    const decoration = await worldDecor(
      spec,
      layout,
      structures,
      palette,
      state,
      resources.campaign,
      assembled.objects.map((o) => o.catalogId),
      [...assembled.reserved, ...defenseReserved],
      resources.coverage,
      surface.ridges,
      baseYards.length > 0,
      surface.redstoneTalus,
      surface.redstoneCanyons,
      surface.agriaForestCrests,
      surface.redstoneWaysides,
      surface.ruralWoodland,
      surface.roadsideYards,
      surface.redstoneDrainage,
      liquid,
      arms?.shoreline,
      surface.jungleSites,
      surface.jungleStonework,
      surface.jungleWaterworks,
      surface.jungleExpedition,
      protectCourtFloors(courtFloors),
      shoreWater,
      retryAccent,
    );
    objects.addMany(decoration.placements);
    const sightModels = sightAssets(palette, decoration.measuredActor);
    if (spec.architecture?.referenceMode)
      await warmSightAssets(objects.list(), sightModels, signal);
    return {
      assembled,
      decoration,
      sightModels,
      gates,
      relays,
      baseScenes,
      baseYards,
      yardMarkings,
      routeYard,
      canyonLava,
      architecturePreflight,
    };
}


async function assembleStructuralObjects({
  browse,
  structures,
  palette,
  pointOnGround,
  state,
  defenseReserved,
  localLights,
  placedLocalLights,
  access,
  spec,
  surface,
  layout,
  addGroundUnit,
  outposts,
  freightBlocks,
  garrisonDefenders,
  resources,
  dir,
  railSegments,
  objects,
  lighting,
  copy,
  depthFog,
  finishStage,
  architecture,
  signal,
  scope,
  authoredForces,
  landscapeOnly,
  permanentFootprints,
  economy,
  courts,
  attempt,
  planId,
  retryAccent,



  key,
}:AssemblyInputs) {
    const assembled = await structureObjects(
      structures,
      palette,
      pointOnGround,
      traceFacilityFloorJoints(structures, state),
    );
    const perimeterProps = new Map(
      await Promise.all(
        [...new Set(structures.eastPerimeter.map((prop) => prop.actor))].map(
          async (id) => [id, await palette.resolve({ id, variation: 0, preview: false })] as const,
        ),
      ),
    );
    for (const prop of structures.eastPerimeter) {
      const actor = perimeterProps.get(prop.actor)!;
      const { width, depth } = actor.measured.measurement.dimensions;
      const scale = Math.min(1, 7.5 / Math.max(width, depth));
      assembled.objects.push({
        kind: "Doodad",
        catalogId: actor.actor.id,
        position: pointOnGround(prop),
        rotation: prop.rotation,
        variation: 0,
        scale: { x: scale, y: scale, z: scale },
        flags: { HeightAbsolute: "1" },
      });
      defenseReserved.push({
        ...prop,
        radius: Math.max(1.1, (scale * Math.max(width, depth)) / 2),
      });
    }
    const nativeLights = new Map(
      await Promise.all(
        [...new Set(localLights.map((light) => light.actor))].map(
          async (id) => [id, await palette.resolveOmniLight(id)] as const,
        ),
      ),
    );
    for (const { actor, at, heightAboveGround, purpose } of localLights) {
      const light = nativeLights.get(actor)!;
      const ground = pointOnGround(at);
      const position = { ...ground, z: ground.z + heightAboveGround };
      assembled.objects.push({
        kind: "Doodad",
        catalogId: light.id,
        position,
        variation: 0,
        rotation: 0,
        flags: { HeightAbsolute: "1" },
      });
      placedLocalLights.push({ actor: light.id, asset: light.asset, ...position, purpose });
    }
    if (access) {
      for (const prop of access.props) {
        await palette.resolve({ id: prop.catalogId, variation: 0, preview: false });
        const { position, rotation, scale, catalogId } = prop;
        assembled.objects.push({
          kind: "Doodad",
          catalogId,
          position: pointOnGround(position),
          rotation,
          scale: { x: scale, y: scale, z: scale },
          variation: 0,
        });
        defenseReserved.push({ ...position, radius: 1.5 });
      }
    }
    const tileSet = spec.zones[0].tileSet;
    if (surface.defense && (tileSet === "Agria" || tileSet === "Redstone")) {
      for (const prop of regionalBaseProps(tileSet, surface.defense.bases)) {
        const { position, catalogId, rotation, scale } = prop;
        const cell = state.heights.sample(position);
        if (
          !cell.mask ||
          cell.slope > 0.32 ||
          layout.routes.some((route) => routeEdgeDistance(position, route) < 1.1)
        )
          continue;
        const actor = await palette.resolve({ id: catalogId, variation: 0, preview: false });
        const { width, depth } = actor.measured.measurement.dimensions;
        const radius = Math.max(0.55, Math.hypot(width, depth) * scale * 0.38);
        if (
          [...assembled.reserved, ...defenseReserved].some(
            (p) => Math.hypot(position.x - p.x, position.y - p.y) < radius + p.radius,
          )
        )
          continue;
        assembled.objects.push({
          kind: "Doodad",
          catalogId,
          position: pointOnGround(position),
          rotation,
          scale: { x: scale, y: scale, z: scale },
          variation: 0,
        });
        defenseReserved.push({ ...position, radius });
      }
    }
    for (const zone of layout.zones.filter((zone) => zone.defensePost)) {
      const candidates = [5.75, 7.75, 9.75].flatMap((distance) =>
        Array.from({ length: 16 }, (_, i) => {
          const angle = (i * Math.PI) / 8;
          const snap = (v: number) => Math.floor(v) + 0.5;
          return {
            x: snap(zone.center.x + Math.cos(angle) * distance),
            y: snap(zone.center.y + Math.sin(angle) * distance),
          };
        }),
      );
      const bounds = spec.playableBounds ?? {
        left: 0,
        bottom: 0,
        right: spec.width,
        top: spec.height,
      };
      const occupied = [...assembled.reserved, ...defenseReserved];
      const position = candidates.find((p) => {
        if (
          p.x < bounds.left + 4 ||
          p.x > bounds.right - 4 ||
          p.y < bounds.bottom + 4 ||
          p.y > bounds.top - 4
        )
          return false;
        const cell = state.heights.sample(p);
        return (
          cell.mask &&
          cell.slope < 0.23 &&
          riverDepth(p.x, p.y, structures) < 0.1 &&
          layout.routes.every((route) => routeEdgeDistance(p, route) > 2.4) &&
          occupied.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= q.radius + 2.5)
        );
      });
      if (!position) throw Error("WORLD_DEFENSE_POST_NO_FOOTING: " + zone.id);
      addGroundUnit("Bunker", 1, position);
      defenseReserved.push({ ...position, radius: 2.7 });
      outposts.push({ zone: zone.id, position });
    }
    const bounds = spec.playableBounds ?? {
      left: 0,
      bottom: 0,
      right: spec.width,
      top: spec.height,
    };
    const startCenter = layout.zones.find((zone) => zone.id === spec.starts[0])!.center;
  return {
    layout, startCenter, bounds, state, freightBlocks, structures, assembled, defenseReserved,
    addGroundUnit, garrisonDefenders, resources, surface, spec, palette, pointOnGround, dir,
    railSegments, objects, copy, browse, lighting, depthFog, finishStage, architecture, signal, scope,
    authoredForces, landscapeOnly, permanentFootprints, economy, courts, attempt, planId, key,
    retryAccent
  };
}

async function placeSceneYards(stageInput: Awaited<ReturnType<typeof assembleStructuralObjects>>) {
  const {
    layout, startCenter, bounds, state, freightBlocks, structures, assembled, defenseReserved,
    addGroundUnit, garrisonDefenders, resources, surface, spec, palette, pointOnGround, dir,
    railSegments, objects, copy, browse, lighting, depthFog, finishStage, architecture, signal, scope,
    authoredForces, landscapeOnly, permanentFootprints, economy, courts, attempt, planId, key,
    retryAccent
  } = stageInput;
    const relays = layout.campaignRelays?.map((relay) => {
      const { x, y } = relay.position;
      const facing = Math.atan2(startCenter.y - y, startCenter.x - x);
      const candidates = [4.5, 6, 7.5].flatMap((distance) =>
        Array.from({ length: 16 }, (_, i) => {
          const side = i % 2 ? -(i + 1) / 2 : i / 2;
          const angle = facing + (side * Math.PI) / 8;
          return { x: x + distance * Math.cos(angle), y: y + distance * Math.sin(angle) };
        }),
      );
      const placeRoster = (roster: string[] | undefined, player: number) =>
        roster?.map((catalogId) => {
          const position = candidates.find((point) => {
            if (
              point.x < bounds.left + 1 ||
              point.x > bounds.right - 1 ||
              point.y < bounds.bottom + 1 ||
              point.y > bounds.top - 1
            )
              return false;
            const cell = state.heights.sample(point);
            const flags = state.visibility?.raw(Math.floor(point.x), Math.floor(point.y)) ?? 0;
            return (
              cell.mask &&
              !(flags & 5) &&
              cell.slope <= 0.34 &&
              freightBlockClearance(freightBlocks, point) > 1.6 &&
              riverDepth(point.x, point.y, structures) < 0.1 &&
              [...assembled.reserved, ...defenseReserved].every(
                (other) => Math.hypot(point.x - other.x, point.y - other.y) >= other.radius + 1.1,
              )
            );
          });
          if (!position) throw Error("WORLD_RELAY_UNIT_NO_FOOTING: " + relay.id + "/" + catalogId);
          defenseReserved.push({ ...position, radius: 1.1 });
          return { objectId: addGroundUnit(catalogId, player, position), catalogId, position };
        });
      const guards = relay.captureGarrison
        ? garrisonDefenders.get(relay.id)
        : placeRoster(relay.defenders, 15);
      const reinforcementUnits = placeRoster(relay.reinforcements, 0);
      return {
        ...relay,
        ...(guards ? { guards } : {}),
        ...(reinforcementUnits ? { reinforcementUnits } : {}),
      };
    });
    const baseScenes =
      resources.campaign && surface.defense
        ? await placeRegionalBaseScenes(
            surface.defense.bases,
            spec,
            layout,
            state,
            structures,
            palette,
            [
              ...assembled.reserved,
              ...defenseReserved,
              ...redstoneWaysideAisles(surface.redstoneWaysides),
              ...roadsideAisles(surface.roadsideYards, surface.redstoneDrainage).map((p) => ({
                ...p,
                passage: true as const,
              })),
            ],
            true,
          )
        : undefined;
    if (baseScenes) {
      const objective = baseScenes.objective;
      for (const scene of [
        ...baseScenes.scenes,
        objective?.status === "placed" ? objective : undefined,
        baseScenes.routeLandmark,
      ]) {
        if (!scene) continue;
        for (const { catalogId, position, rotation, scale, variation } of scene.members)
          assembled.objects.push({
            kind: "Doodad",
            catalogId,
            position: pointOnGround(position),
            rotation,
            scale: { x: scale, y: scale, z: scale },
            variation,
            flags: { HeightAbsolute: "1" },
          });
      }
      defenseReserved.push(...baseScenes.reservations);
    }
    const baseYards =
      resources.campaign && surface.defense
        ? paintRegionalBaseYards(
            surface.defense.bases,
            baseScenes?.scenes ?? [],
            spec,
            layout,
            state,
            structures,
            surface.textureBanks,
          )
        : [];
    const yardMarkings = await placeRegionalYardMarkings(baseYards, state, palette, [
      ...assembled.reserved,
      ...defenseReserved,
    ]);
    const routeYard = baseScenes?.routeLandmark
      ? paintRegionalRouteYard(
          baseScenes.routeLandmark,
          spec,
          layout,
          state,
          structures,
          surface.textureBanks,
        )
      : undefined;
    if (baseYards.length || routeYard) {
      for (const key of ["t3TextureMasks", "t3SyncTextureInfo"])
        await fs.writeFile(path.join(dir, key), state.sources.get(key)!);
    }
    assembled.objects.push(...yardMarkings.map((mark) => mark.object));
    const onRailway = assembled.objects.find(
      ({ position }) => railDistance(position, railSegments) < railClearWidth,
    );
    if (onRailway) throw Error("WORLD_STRUCTURE_ON_RAILWAY: " + onRailway.catalogId);
    if (layout.interchanges?.length) {
      await palette.resolve({ id: interchangeActor, variation: 0, preview: false });
      for (const interchange of layout.interchanges) {
        const scene = railInterchangeScene(interchange, pointOnGround);
        assembled.objects.push(scene.object);
        assembled.reserved.push(...scene.reserved);
      }
    }
    objects.addMany(assembled.objects);
    const gates = assembled.doors.map((p) => ({
      position: p,
      id: addGroundUnit("SupplyDepot", 1, p),
    }));
    const arms = surface.redstoneLavaArms;
    const canyonLava = planCanyonLava(
      spec,
      layout,
      state,
      structures,
      surface.redstoneWaysides,
      arms?.covers,
    );
  return {
    arms, canyonLava, surface, layout, spec, structures, dir, copy, browse, lighting, depthFog,
    finishStage, architecture, state, signal, baseYards, routeYard, scope, objects, authoredForces,
    landscapeOnly, assembled, permanentFootprints, economy, courts, attempt, planId, key, palette,
    resources, defenseReserved, retryAccent, gates, relays, baseScenes, yardMarkings
  };
}
