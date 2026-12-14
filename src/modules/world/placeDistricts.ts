import { railDistrictEnsemble } from "./railDistrictScenes.js";
import {
  portApproachProps,
  portDeckMarkings,
  portDetailGroups,
  portDressing,
  portServiceStops,
} from "./portLandscape.js";
import { portFrontageGroups } from "./portFrontages.js";
import { portDistrictArea, portDistrictGroups } from "./portDistricts.js";
import {
  portFinishProtection,
  portFinishingGroup,
  portFinishingPositions,
  resolvePortFinishing,
} from "./portFinishing.js";
import {
  tarsonisRuinGroups,
  tarsonisRuinedFrontages,
  tarsonisRailTerminals,
  tarsonisBaseApproaches,
  tarsonisQuarterProps,
  tarsonisBankProps,
  tarsonisCornerBlockProps,
} from "./tarsonisDressing.js";
import { railClearWidth, railDistance } from "./railways.js";
import { agriaRoadWoodland, farmMarginDetails, regionalFronts } from "./regionalFronts.js";
import type { PlacementObject } from "../placement/types.js";
import { gridAreaRows } from "../../core/geometry.js";
import { fittedPanel, riverDepth } from "./structures.js";
import { scenicActor } from "../../core/authoring/decorEvidence.js";
import { insidePlayableBounds, routeEdgeDistance, seedFor } from "./plan.js";
import { redstoneWaysideAisles, redstoneWaysideProps } from "./redstoneWaysides.js";
import { redstoneTalusProps } from "./redstoneDressing.js";
import { redstoneCanyonProps } from "./redstoneCanyons.js";
import { agriaFarmStations } from "./agriaPlanting.js";
import { redstoneIslandProps } from "./redstoneShore.js";
import { ruralWoodlandProps, ruralWoodlandUnderstory } from "./ruralWoodland.js";
import { jungleDressing } from "./jungleDressing.js";
import { jungleRampPoint, jungleReservoirProps, jungleSiteProps } from "./jungleSites.js";
import {
  drainageMarkerOptions,
  homesteadFenceOptions,
  roadsideAisles,
  roadsideProps,
} from "./roadside.js";
import { wallCourseHeight, wallSections } from "./composition.js";
import { templeWallWidth } from "./jungleTempleComplex.js";
import { dominantMaterial } from "./linkedDecor.js";
import { marsaraDressing, marsaraRouteClearance } from "./marsaraArt.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { edgeStations } from "./edgeDressing.js";
import type { prepareDecor } from "./prepareDecor.js";

export async function placeDistricts(input: Awaited<ReturnType<typeof prepareDecor>>) {
  const portAndShoreStage = await placePortAndShore(input);
  const workYardDistrictsStage = await placeWorkYardDistricts(portAndShoreStage);
  const freightAndExpeditionStage = await placeFreightAndExpedition(workYardDistrictsStage);
  const regionalSceneryStage = await placeRegionalScenery(freightAndExpeditionStage);
  const {
    campaign, plan, spec, sites, routes, appendLandscape, marsaraInput, structures, placements,
    roadsideBudget, addedActors, used, railSegments, jungleLayer, redstoneWaysideDecor, roadsideDecor,
    woodlandDecor, builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts,
    builtPortFinishing, cliffDressing, shoreDressing, builtWorkYards, builtFreightBlocks
  } = regionalSceneryStage;
  if (campaign && plan.zones.every((zone) => zone.tileSet === "MarSara")) {
    for (const [index, zone] of plan.zones.entries()) {
      if (zone.density <= 0) continue;
      const role = zone.artRole ?? (spec.starts.includes(zone.id) ? "terran" : undefined);
      if (role && !plan.workYards?.some((yard) => yard.zone === zone.id))
        sites.push({ role, center: zone.center, radius: role === "terran" ? 12 : 9 });
      if (zone.biome !== "natural" || role === "zerg") continue;
      const candidates = plan.blocks
        .flatMap((owner, i) => {
          if (owner !== index) return [];
          const columns = spec.width / 8;
          const center = { x: (i % columns) * 8 + 4, y: Math.floor(i / columns) * 8 + 4 };
          return marsaraRouteClearance(center, routes) > 4 &&
            Math.hypot(center.x - zone.center.x, center.y - zone.center.y) > 10
            ? [{ center, rank: seedFor(zone.decorSeed, String(i)) }]
            : [];
        })
        .sort((a, b) => a.rank - b.rank);
      for (const { center } of candidates.slice(0, role === "grove" ? 3 : 2))
        sites.push({ role: "grove", center, radius: 8 });
    }
    await appendLandscape(marsaraDressing(marsaraInput), Infinity);
  }
  const railScenes = [];
  for (const scene of structures.railScenes) {
    if (scene.architecture) continue;
    const first = placements.length;
    for (const options of railDistrictEnsemble(scene))
      await appendLandscape(options, Math.min(1, roadsideBudget()));
    railScenes.push({
      route: scene.route,
      kind: scene.kind,
      center: scene.center,
      atCrossing: scene.atCrossing,
      ...(scene.street ? { street: scene.street } : {}),
      ...(scene.neutralStation ? { neutralStation: true } : {}),
      members: addedActors(first),
    });
  }
  const tarsonisQuarters = [];
  for (const lot of structures.tarsonisQuarters) {
    const [main, ...details] = tarsonisQuarterProps(lot);
    const first = placements.length;
    await appendLandscape(main, Math.min(1, roadsideBudget()));
    if (placements.length === first) continue;
    for (const options of details) await appendLandscape(options, Math.min(1, roadsideBudget()));
    const objects = placements.slice(first);
    tarsonisQuarters.push({
      ...lot,
      anchor: objects[0].catalogId,
      members: objects.map((o) => o.catalogId),
    });
  }
  const tarsonisBanks = [];
  for (const bank of structures.tarsonisBanks) {
    const first = placements.length;
    for (const props of tarsonisBankProps(bank))
      await appendLandscape(props, Math.min(1, roadsideBudget()));
    tarsonisBanks.push({ ...bank, members: placements.slice(first).map((p) => p.catalogId) });
  }
  const tarsonisSites = [];
  if (plan.railways)
    for (const site of [...tarsonisRailTerminals(plan), ...tarsonisBaseApproaches(plan)]) {
      const first = placements.length;
      for (const options of site.props)
        await appendLandscape(options, Math.min(1, roadsideBudget()));
      const members = placements.length - first;
      tarsonisSites.push(
        "route" in site
          ? { route: site.route, end: site.end, members }
          : { base: site.base, members },
      );
    }
  const frontages = spec.railInterchanges
    ? tarsonisRuinedFrontages(spec, plan, structures.pools)
    : [];
  if (spec.districtDrainage === "dry")
    for (const frontage of frontages)
      await appendLandscape(frontage, Math.min(1, roadsideBudget()));
  const tarsonisBlocks = [];
  for (const block of structures.tarsonisBlocks) {
    const first = placements.length;
    await appendLandscape(tarsonisCornerBlockProps(block), Math.min(1, roadsideBudget()));
    const placed = placements[first];
    if (placed)
      tarsonisBlocks.push({
        corner: block.corner,
        habitat: block.habitat,
        position: placed.position,
        actor: placed.catalogId,
      });
  }
  if (spec.districtDrainage !== "dry")
    for (const frontage of frontages)
      await appendLandscape(frontage, Math.min(1, roadsideBudget()));
  const tarsonisRuins: {
    band: "rim" | "shoulder";
    center: PlacementObject["position"];
    anchor: string;
    members: number;
    railGap: number;
    roadGap: number;
  }[] = [];
  if (plan.railways)
    for (const group of tarsonisRuinGroups(spec, plan, structures.pools)) {
      if (
        tarsonisRuins.some(
          ({ center }) =>
            Math.hypot(center.x - group.center.x, center.y - group.center.y) <
            (group.band === "rim" ? 8.5 : 15),
        )
      )
        continue;
      const first = placements.length;
      await appendLandscape(group.anchors, Math.min(1, roadsideBudget()));
      const anchor = placements[first];
      if (!anchor) continue;
      for (const options of group.companions(anchor.position))
        await appendLandscape(options, Math.min(1, roadsideBudget()));
      const footprints = used.slice(used.length - (placements.length - first));
      tarsonisRuins.push({
        band: group.band,
        center: anchor.position,
        anchor: anchor.catalogId,
        members: placements.length - first,
        railGap: Math.min(
          ...footprints.map((p) => railDistance(p, railSegments) - p.radius - railClearWidth),
        ),
        roadGap: Math.min(
          ...footprints.flatMap((p) =>
            plan.routes.map((route) => routeEdgeDistance(p, route) - p.radius),
          ),
        ),
      });
    }
  return {
    jungleLayer,
    roadsideBudget,
    redstoneWaysideDecor,
    roadsideDecor,
    woodlandDecor,
    builtPortFloors,
    builtPortApproaches,
    builtPortFrontages,
    builtPortDistricts,
    builtPortFinishing,
    cliffDressing,
    shoreDressing,
    tarsonisRuins,
    tarsonisSites,
    railScenes,
    tarsonisQuarters,
    builtWorkYards,
    builtFreightBlocks,
    tarsonisBanks,
    tarsonisBlocks,
  };
}


async function placePortAndShore({
  dressedEdges,
  placements,
  appendLandscape,
  surface,
  structures,
  spec,
  plan,
  palette,
  used,
  scenicTypes,
  marsaraDetails,
  workYards,
  freightBlocks,
  waysides,
  roadsideYards,
  redstoneDrainage,
  structureActors,
  jungleExpedition,
  jungleSites,
  measuredActor,
  evidence,
  qualifying,
  jungleDetails,
  jungleWaterworks,
  jungleStonework,
  woodlandPalette,
  reserved,
  ruralWoodland,
  lavaShore,
  canyonLiquid,
  talus,
  canyons,
  campaign,
  sites,
  routes,
  marsaraInput,
  railSegments,
  rejectionReason,
}: Awaited<ReturnType<typeof prepareDecor>>) {
  const cliffDressing = [];
  for (const contour of dressedEdges) {
    const stations = edgeStations(contour.dressing!);
    const start = placements.length;
    for (const station of stations) {
      await appendLandscape(
        station.filter((point) => {
          const tier = surface.heights.sample(point).mask & 255;
          return contour.cliffLevel === 0 ? tier > 0 : tier === contour.cliffLevel;
        }),
        1,
      );
    }
    cliffDressing.push({
      id: contour.id,
      stations: stations.length,
      placed: placements.slice(start).map((prop) => ({
        actor: prop.catalogId,
        x: prop.position.x,
        y: prop.position.y,
      })),
    });
  }
  const shoreDressing = [];
  for (const [pool, basin] of structures.pools.entries())
    for (const shore of basin.shore ?? []) {
      const stations = edgeStations(shore, "shore-equipment");
      const start = placements.length;
      for (const station of stations) await appendLandscape(station, 1);
      shoreDressing.push({
        pool,
        id: shore.id,
        purpose: shore.purpose,
        stations: stations.length,
        placed: placements.slice(start).map(({ catalogId, position }) => ({
          actor: catalogId,
          x: position.x,
          y: position.y,
        })),
      });
    }
  const builtPortFloors: {
    role: string;
    landmarks: number;
    landmarkActors: string[];
    props: number;
  }[] = [];
  const portFloors = portDressing(spec, plan).sort((a, b) => b.floor.level - a.floor.level);
  for (const { role, groups, machinery } of portFloors) {
    const start = placements.length;
    if (machinery.length) {
      await appendLandscape(machinery, 1);
      if (placements.length === start)
        throw Error("WORLD_PORT_SCRAP_MACHINERY: " + role + " / " + rejectionReason());
    }
    for (const group of groups) await appendLandscape(group, 1);
    const landmarks = placements.length - start;
    if (groups.length && !landmarks)
      throw Error("WORLD_PORT_LANDMARK: " + role + " / " + rejectionReason());
    builtPortFloors.push({
      role,
      landmarks,
      props: landmarks,
      landmarkActors: placements.slice(start).map((prop) => prop.catalogId),
    });
  }
  const builtPortApproaches = [];
  for (const { id, clusters, roadside } of portApproachProps(spec, plan)) {
    const start = placements.length;
    for (const group of clusters) await appendLandscape(group, 3);
    if (placements.length - start < 3)
      await appendLandscape(roadside, 3 - (placements.length - start));
    builtPortApproaches.push({ id, props: placements.length - start });
  }
  const builtPortFrontages = [];
  for (const frontage of spec.portLandscape?.frontages ?? []) {
    const start = placements.length;
    for (const group of portFrontageGroups(plan, frontage)) await appendLandscape(group, 1);
    const props = placements
      .slice(start)
      .map(({ catalogId, position }) => ({ catalogId, position }));
    if (!props.length) throw Error("WORLD_PORT_FRONTAGE_NO_EQUIPMENT: " + frontage.id);
    builtPortFrontages.push({ id: frontage.id, props });
  }
  const builtPortDistricts = [];
  for (const district of spec.portLandscape?.districts ?? []) {
    const start = placements.length;
    const floor = portDistrictArea(district);
    for (const group of portDistrictGroups(plan, district))
      await appendLandscape(group, 1, { floor });
    const props = placements
      .slice(start)
      .map(({ catalogId, position }) => ({ catalogId, position }));
    if (district.equipment && !props.length)
      throw Error("WORLD_PORT_DISTRICT_NO_EQUIPMENT: " + district.id);
    builtPortDistricts.push({ id: district.id, props });
  }
  const finishRuns = resolvePortFinishing(spec, plan.portFloors ?? []).map((run) => ({
    run,
    points: portFinishingPositions(run),
    props: [] as PlacementObject[],
  }));
  const finishProtected = portFinishProtection(spec, plan.portFloors ?? []);
  for (const { run, points, props } of finishRuns) {
    const start = placements.length;
    for (const [index, point] of points.entries()) {
      if (point.variation !== undefined || finishProtected(point, 1.4)) continue;
      const candidates = portFinishingGroup(run, point, index).filter(
        (p) => !finishProtected(p, 1.4),
      );
      await appendLandscape(candidates, 1);
    }
    props.push(...placements.slice(start));
  }
  for (const [index, { equipment, details }] of portFloors.entries()) {
    const start = placements.length;
    await appendLandscape(equipment, Infinity);
    await appendLandscape(details, Infinity);
    builtPortFloors[index].props += placements.length - start;
  }
  const portTarget = spec.portLandscape?.referenceDoodads;
  return {
    portTarget, portFloors, placements, appendLandscape, builtPortFloors, spec, plan, finishRuns,
    palette, surface, used, scenicTypes, marsaraDetails, finishProtected, workYards, rejectionReason,
    freightBlocks, waysides, roadsideYards, redstoneDrainage, structureActors, jungleExpedition,
    jungleSites, measuredActor, structures, evidence, qualifying, jungleDetails, jungleWaterworks,
    jungleStonework, woodlandPalette, reserved, ruralWoodland, lavaShore, canyonLiquid, talus, canyons,
    campaign, sites, routes, marsaraInput, railSegments, builtPortApproaches, builtPortFrontages,
    builtPortDistricts, cliffDressing, shoreDressing
  };
}

async function placeWorkYardDistricts(stageInput: Awaited<ReturnType<typeof placePortAndShore>>) {
  const {
    portTarget, portFloors, placements, appendLandscape, builtPortFloors, spec, plan, finishRuns,
    palette, surface, used, scenicTypes, marsaraDetails, finishProtected, workYards, rejectionReason,
    freightBlocks, waysides, roadsideYards, redstoneDrainage, structureActors, jungleExpedition,
    jungleSites, measuredActor, structures, evidence, qualifying, jungleDetails, jungleWaterworks,
    jungleStonework, woodlandPalette, reserved, ruralWoodland, lavaShore, canyonLiquid, talus, canyons,
    campaign, sites, routes, marsaraInput, railSegments, builtPortApproaches, builtPortFrontages,
    builtPortDistricts, cliffDressing, shoreDressing
  } = stageInput;
  if (portTarget) {
    const rounds = Math.max(0, ...portFloors.map(({ apron }) => apron.length));
    for (let round = 0; round < rounds && placements.length < portTarget; round++)
      for (const [index, { apron }] of portFloors.entries())
        if (apron[round]) {
          const start = placements.length;
          await appendLandscape(apron[round], portTarget - start);
          builtPortFloors[index].props += placements.length - start;
        }
    for (const stop of portServiceStops(spec, plan)) {
      if (placements.length >= portTarget) break;
      await appendLandscape(stop, Math.min(5, portTarget - placements.length));
    }
    if (spec.portLandscape?.floorWear && placements.length < portTarget)
      for (const group of portDetailGroups(spec, plan)) {
        if (placements.length >= portTarget) break;
        await appendLandscape(group, 1);
      }
    if (placements.length < portTarget && !finishRuns.length) {
      const { actor } = await palette.resolveAsset("Decal", 1);
      const paved = new Set([
        "PortZionTiles",
        "PortZionGrating",
        "PortZionMesh",
        "PortZionConveyorBelt",
      ]);
      for (const row of portDeckMarkings(plan)) {
        const run = row.filter((p) => {
          const ground = surface.heights.sample(p);
          const flags = surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
          return (
            ground.slope <= 0.24 &&
            ground.height > 3.28 &&
            (flags & 5) === 0 &&
            paved.has(dominantMaterial(surface, p.x, p.y) ?? "") &&
            used.every((other) => Math.hypot(other.x - p.x, other.y - p.y) > other.radius + 0.25)
          );
        });
        if (run.length < 3) continue;
        const available = portTarget - placements.length;
        if (available < 3) break;
        for (const p of run.slice(0, available))
          placements.push({
            kind: "Doodad",
            catalogId: actor.id,
            variation: 1,
            position: { x: p.x, y: p.y, z: surface.heights.sample(p).height + 0.015 },
            flags: { HeightAbsolute: "1" },
            rotation: p.rotation,
          });
        scenicTypes.add(actor.id);
        marsaraDetails["port-deck-marking"] =
          (marsaraDetails["port-deck-marking"] ?? 0) + Math.min(available, run.length);
      }
    }
  }
  if (finishRuns.length) {
    const materials = new Set([
      "PortZionTiles",
      "PortZionGrating",
      "PortZionMesh",
      "PortZionConveyorBelt",
    ]);
    const actors = new Map<number, string>();
    const painted: { x: number; y: number }[] = [];
    for (const { run, points, props } of finishRuns) {
      const variation = points[0]?.variation;
      if (variation === undefined) continue;
      let actorId = actors.get(variation);
      if (!actorId) {
        actorId = (await palette.resolveAsset("Decal", variation)).actor.id;
        actors.set(variation, actorId);
      }
      for (const p of points) {
        if (
          p.x < 1 ||
          p.y < 1 ||
          p.x >= spec.width - 1 ||
          p.y >= spec.height - 1 ||
          finishProtected(p, 0.4)
        )
          continue;
        const ground = surface.heights.sample(p);
        const flags = surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
        const labelSpacing = run.style === "stripe" ? 0.85 : 1.4;
        if (
          ground.slope > 0.26 ||
          ground.height < 3.28 ||
          flags & 5 ||
          !materials.has(dominantMaterial(surface, p.x, p.y) ?? "") ||
          used.some((other) => Math.hypot(other.x - p.x, other.y - p.y) < other.radius + 0.18) ||
          painted.some((other) => Math.hypot(other.x - p.x, other.y - p.y) < labelSpacing)
        )
          continue;
        const object: PlacementObject = {
          kind: "Doodad",
          catalogId: actorId,
          variation,
          position: { x: p.x, y: p.y, z: ground.height + 0.015 },
          flags: { HeightAbsolute: "1" },
          rotation: (p.rotation + 2.5 * Math.PI) % (2 * Math.PI),
        };
        placements.push(object);
        props.push(object);
        painted.push(p);
      }
    }
    if (painted.length) scenicTypes.add("Decal");
  }
  const builtPortFinishing = finishRuns.map(({ run, props }) => ({
    id: run.id,
    style: run.style,
    trace: run.trace,
    props: props.map(({ catalogId, position, variation }) => ({ catalogId, position, variation })),
  }));
  const builtWorkYards = [];
  for (const yard of workYards) {
    const first = placements.length;
    for (const prop of yard.props) {
      const before = placements.length;
      await appendLandscape(
        [{ ...prop, role: plan.freightArchitecture ? "tarsonis-yard" : "marsara-work-yard" }],
        1,
        yard,
      );
      if (placements.length === before)
        throw Error(
          "WORLD_WORK_YARD_MEMBER_REJECTED: " +
            yard.role +
            "/" +
            prop.actor +
            " (" +
            rejectionReason() +
            ")",
        );
    }
    builtWorkYards.push({
      role: yard.role,
      center: yard.center,
      street: yard.street,
      ...("base" in yard ? { base: yard.base } : {}),
      members: placements
        .slice(first)
        .map(({ catalogId, position, rotation, variation }) => ({
          catalogId,
          position,
          rotation,
          variation,
        })),
    });
  }
  return {
    freightBlocks, placements, appendLandscape, rejectionReason, surface, used, waysides, roadsideYards,
    redstoneDrainage, spec, structureActors, jungleExpedition, jungleSites, measuredActor, structures,
    scenicTypes, evidence, qualifying, jungleDetails, jungleWaterworks, jungleStonework, woodlandPalette,
    plan, reserved, ruralWoodland, lavaShore, canyonLiquid, talus, canyons, campaign, sites, routes,
    marsaraInput, railSegments, builtPortFloors, builtPortApproaches, builtPortFrontages,
    builtPortDistricts, builtPortFinishing, cliffDressing, shoreDressing, builtWorkYards
  };
}

async function placeFreightAndExpedition(stageInput: Awaited<ReturnType<typeof placeWorkYardDistricts>>) {
  const {
    freightBlocks, placements, appendLandscape, rejectionReason, surface, used, waysides, roadsideYards,
    redstoneDrainage, spec, structureActors, jungleExpedition, jungleSites, measuredActor, structures,
    scenicTypes, evidence, qualifying, jungleDetails, jungleWaterworks, jungleStonework, woodlandPalette,
    plan, reserved, ruralWoodland, lavaShore, canyonLiquid, talus, canyons, campaign, sites, routes,
    marsaraInput, railSegments, builtPortFloors, builtPortApproaches, builtPortFrontages,
    builtPortDistricts, builtPortFinishing, cliffDressing, shoreDressing, builtWorkYards
  } = stageInput;
  const builtFreightBlocks = [];
  for (const block of freightBlocks) {
    const first = placements.length;
    for (const prop of block.props) {
      const before = placements.length;
      await appendLandscape([{ ...prop, role: "tarsonis-street-block" }], 1, block);
      if (placements.length === before)
        throw Error(
          "WORLD_FREIGHT_BLOCK_MEMBER_REJECTED: " +
            block.role +
            "/" +
            prop.actor +
            " (" +
            rejectionReason() +
            ")",
        );
    }
    const edges = block.floor.points.map((point) => ({
      x: 0.72 * point.x + 0.28 * block.center.x,
      y: 0.72 * point.y + 0.28 * block.center.y,
    }));
    await appendLandscape(
      edges.map((point, index) => ({
        ...point,
        role: "tarsonis-street-block",
        actor: ["BraxisAlphaBarrels", "RubbleWallCorner", "Rubble", "Floodlight"][index % 4],
        scale: index % 4 === 3 ? 0.8 : 0.75,
        rotation: block.props[0].rotation,
      })),
      3,
      block,
    );
    const upperSlots = gridAreaRows(block.ledge, 2)
      .flatMap((row) =>
        Array.from({ length: (row.maxX - row.minX) * 2 }, (_, i) =>
          [0.25, 0.75, 1.25, 1.75].map((inset) => ({
            x: row.minX + 0.25 + 0.5 * i,
            y: row.minY + inset,
          })),
        ).flat(),
      )
      .filter((point) => (surface.heights.sample(point).mask & 255) === 2);
    const upperStart = placements.length;
    await appendLandscape(
      [
        { actor: "Garage", scale: 0.76 },
        { actor: "WreckedMule", scale: 0.82 },
        { actor: "RubbleWallCorner", scale: 1.28 },
        { actor: "Crate", scale: 1.3 },
      ].flatMap((entry) =>
        upperSlots.map((point) => ({
          ...entry,
          ...point,
          role: "tarsonis-ledge-ruin",
          rotation: block.props[0].rotation,
        })),
      ),
      1,
      { floor: block.ledge },
    );
    builtFreightBlocks.push({
      role: block.role,
      center: block.center,
      street: block.street,
      upperRuins: placements.length - upperStart,
      members: placements
        .slice(first)
        .map(({ catalogId, position, rotation, variation }) => ({
          catalogId,
          position,
          rotation,
          variation,
        })),
    });
  }
  used.push(...redstoneWaysideAisles(waysides), ...roadsideAisles(roadsideYards, redstoneDrainage));

  const roadsideBudget = () =>
    Math.max(0, (spec.decorTarget ?? Infinity) - structureActors.length - placements.length);
  const addedActors = (first: number) => placements.slice(first).map(({ catalogId }) => catalogId);

  if (jungleExpedition) {
    for (const path of jungleExpedition.passages)
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
        for (let j = 0; j <= steps; j++)
          used.push({
            x: a.x + ((b.x - a.x) * j) / steps,
            y: a.y + ((b.y - a.y) * j) / steps,
            radius: 0.96,
          });
      }
    for (const group of jungleExpedition.groups)
      await appendLandscape(group, Math.min(1, roadsideBudget()));
  }
  const cache = jungleSites.find((site) => site.zone === spec.templeAssault?.terrazineCache);
  if (cache) {
    const tanks = [-7.35, 7.35, -5.9, 5.9, -9.3, 9.3]
      .flatMap((side) =>
        [-3.6, -0.35, 3.2].map((along) => ({
          ...jungleRampPoint({ entrance: cache.center, forward: cache.forward }, along, side),
          actor: "TerrazineTankDoodad",
          scale: 0.88,
          rotation: Math.atan2(cache.forward.y, cache.forward.x) + Math.PI / 2,
          role: "jungle-terrazine",
        })),
      )
      .filter((point) =>
        [-1.6, 1.6].every((inset) =>
          insidePlayableBounds(spec.playableBounds, { x: point.x + inset, y: point.y + inset }),
        ),
      );
    await appendLandscape(tanks, Math.min(2, roadsideBudget()));
  }
  if (jungleSites.some((site) => site.elevated)) {
    const stone = await measuredActor("TempleWall90", 0);
    if (stone) {
      const spanOf = (model: typeof stone) =>
        Math.max(
          model.measured.measurement.dimensions.width,
          model.measured.measurement.dimensions.depth,
        );
      const clearGround = (p: { x: number; y: number }) =>
        !(
          (surface.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0) &
          (TERRAIN_CLIFF_HOLE_BIT | TERRAIN_HIDDEN_BIT)
        ) && riverDepth(p.x, p.y, structures) < 0.1;
      const add = (
        model: typeof stone,
        p: { x: number; y: number; z: number },
        angle: number,
        span: number,
        height: number,
        depth: number,
        key: string,
        reverse = false,
      ) => {
        placements.push(
          fittedPanel(model, p, false, span, spanOf(model), { height, depth, reverse }, angle),
        );
        scenicTypes.add(model.actor.id);
        if (evidence && scenicActor(evidence, model.actor.id)) qualifying.add(model.actor.id);
        jungleDetails[key] = (jungleDetails[key] ?? 0) + 1;
      };
      for (const site of jungleSites.filter((site) => site.elevated)) {
        const heading = Math.atan2(site.forward.y, site.forward.x);
        const earthworks = site.role === "expedition";
        const parapet = earthworks
          ? ((await measuredActor("SpacePlatformBarrier", 0)) ?? stone)
          : stone;
        // The native ramp carries movement. The treads follow its surface and carry no footprint.
        for (const along of [-1.6, -0.8, 0, 0.8, 1.6]) {
          if (
            !roadsideBudget() ||
            ![-0.9, 0, 0.9].every((side) => clearGround(jungleRampPoint(site, along, side)))
          )
            continue;
          const p = jungleRampPoint(site, along);
          const ground = surface.heights.sample(p);
          add(
            stone,
            { ...p, z: ground.height - 0.06 },
            heading + Math.PI / 2,
            2.4,
            0.18,
            0.66,
            "jungle-ramp-treads",
          );
        }
        for (const side of [-1, 1])
          for (const { along, level } of [
            { along: -4.15, level: 1 },
            { along: 4.45, level: 2 },
          ]) {
            if (!roadsideBudget()) continue;
            for (const gap of [3.45, 4.2, 5.05]) {
              const p = jungleRampPoint(site, along, side * gap);
              const ground = surface.heights.sample(p);
              const probes = [-1.12, 0, 1.12].flatMap((delta) =>
                [-0.52, 0.52].map((inset) =>
                  jungleRampPoint(site, along + delta, side * (gap + inset)),
                ),
              );
              if (
                used.some(
                  (other) => Math.hypot(p.x - other.x, p.y - other.y) < other.radius + 1.15,
                ) ||
                probes.some((q) => {
                  if (!clearGround(q)) return true;
                  const terrain = surface.heights.sample(q);
                  return (
                    (terrain.mask & 255) !== level || Math.abs(terrain.height - ground.height) > 0.4
                  );
                })
              )
                continue;
              add(
                parapet,
                { ...p, z: ground.height - 0.08 },
                heading,
                2.35,
                earthworks ? 0.88 : site.role === "sanctuary" ? 1.55 : 1.27,
                1.02,
                "jungle-ramp-walls",
                side < 0,
              );
              used.push({ ...p, radius: 1.15 });
              break;
            }
          }
      }
    }
  }
  await appendLandscape(jungleSiteProps(jungleSites), roadsideBudget());
  return {
    jungleWaterworks, measuredActor, placements, roadsideBudget, surface, used, scenicTypes, evidence,
    qualifying, jungleDetails, appendLandscape, jungleStonework, woodlandPalette, structures, spec, plan,
    reserved, ruralWoodland, addedActors, lavaShore, roadsideYards, redstoneDrainage, waysides,
    canyonLiquid, structureActors, talus, canyons, campaign, sites, routes, marsaraInput, railSegments,
    builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts, builtPortFinishing,
    cliffDressing, shoreDressing, builtWorkYards, builtFreightBlocks
  };
}

async function placeRegionalScenery(stageInput: Awaited<ReturnType<typeof placeFreightAndExpedition>>) {
  const {
    jungleWaterworks, measuredActor, placements, roadsideBudget, surface, used, scenicTypes, evidence,
    qualifying, jungleDetails, appendLandscape, jungleStonework, woodlandPalette, structures, spec, plan,
    reserved, ruralWoodland, addedActors, lavaShore, roadsideYards, redstoneDrainage, waysides,
    canyonLiquid, structureActors, talus, canyons, campaign, sites, routes, marsaraInput, railSegments,
    builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts, builtPortFinishing,
    cliffDressing, shoreDressing, builtWorkYards, builtFreightBlocks
  } = stageInput;
  if (jungleWaterworks?.complexes.length) {
    const wall = await measuredActor("TempleWall90", 0);
    if (!wall) throw Error("WORLD_TEMPLE_WALL_UNAVAILABLE");
    const { width, depth, height } = wall.measured.measurement.dimensions;
    const span = Math.max(width, depth);
    if (span < 0.25 || !Number.isFinite(span)) throw Error("WORLD_TEMPLE_WALL_DIMENSIONS");
    const before = placements.length;
    for (const { walls } of jungleWaterworks.complexes)
      for (const { from, to, height: liningHeight } of walls) {
        const dx = to.x - from.x,
          dy = to.y - from.y;
        const length = Math.hypot(dx, dy);
        const at = (t: number) => ({
          x: from.x + (dx * t) / length,
          y: from.y + (dy * t) / length,
        });
        const sections = wallSections(0, length, 1.08 * span);
        if (sections.length > roadsideBudget()) throw Error("WORLD_TEMPLE_WALL_BUDGET");
        const elev = wallCourseHeight(
          sections.flatMap((part) =>
            [part.from, part.center, part.to].map((t) => surface.heights.sample(at(t)).height),
          ),
          0.34,
        );
        if (elev === undefined) throw Error("WORLD_TEMPLE_WALL_GRADE");
        for (const section of sections) {
          const center = at(section.center);
          placements.push(
            fittedPanel(
              wall,
              { ...center, z: elev },
              false,
              section.span + 0.04,
              span,
              {
                height: liningHeight ?? Math.max(2.4, Math.min(4.0, height)),
                depth: templeWallWidth,
                reverse: false,
              },
              Math.atan2(dy, dx),
            ),
          );
          used.push({ ...center, radius: Math.max(templeWallWidth / 2, section.span / 2) });
        }
      }
    scenicTypes.add(wall.actor.id);
    if (evidence && scenicActor(evidence, wall.actor.id)) qualifying.add(wall.actor.id);
    jungleDetails["temple-wall-sections"] = placements.length - before;
  }
  const roadsideDecor = [], woodlandDecor = []; if (jungleWaterworks) await appendLandscape(jungleWaterworks.props, roadsideBudget());
  if (jungleStonework) await appendLandscape(jungleStonework.props, roadsideBudget());
  if (woodlandPalette?.tree === "BelShirTree")
    await appendLandscape(jungleReservoirProps(structures), roadsideBudget());
  const jungleLayer =
    spec.decorTarget &&
    plan.zones.every((zone) => zone.tileSet === "BelShir" && zone.biome === "natural")
      ? jungleDressing(spec, plan, surface, structures, reserved)
      : undefined;
  if (jungleLayer && spec.decorTarget) {
    await appendLandscape(
      jungleLayer.ruins,
      Math.min(roadsideBudget(), Math.round(spec.decorTarget * 0.023)),
    );
    await appendLandscape(
      jungleLayer.ledges,
      Math.min(roadsideBudget(), Math.round(spec.decorTarget * 0.033)),
    );
    await appendLandscape(
      jungleLayer.shore,
      Math.min(roadsideBudget(), Math.round(spec.decorTarget * 0.045)),
    );
    const budget = Math.min(roadsideBudget(), Math.round(spec.decorTarget * 0.47));
    const before = placements.length;
    await appendLandscape(jungleLayer.fringe, Math.round(budget * 0.63));
    await appendLandscape(jungleLayer.canopy, budget - (placements.length - before));
  }
  if (woodlandPalette)
    for (const [i, belt] of ruralWoodland.entries()) {
      const first = placements.length;
      const limit = belt.junction
        ? belt.cells.length * (belt.westShoulder ? 0.69 : 0.49)
        : belt.length * belt.width * 0.58;
      await appendLandscape(
        ruralWoodlandProps(belt, seedFor(spec.seed, "central belt/" + i), woodlandPalette),
        Math.min(roadsideBudget(), Math.ceil(limit)),
      );
      if (belt.westShoulder)
        await appendLandscape(
          ruralWoodlandUnderstory(belt, seedFor(spec.seed, "western understory"), woodlandPalette),
          Math.min(roadsideBudget(), Math.ceil(belt.cells.length * 0.25)),
        );
      woodlandDecor.push({
        center: belt.center,
        junction: belt.junction,
        side: belt.side,
        westShoulder: belt.westShoulder,
        actors: addedActors(first),
      });
    }
  if (lavaShore)
    for (const island of lavaShore.islands)
      await appendLandscape(redstoneIslandProps([island]), Math.min(2, roadsideBudget()));
  for (const [index, props] of roadsideProps(roadsideYards).entries()) {
    const first = placements.length;
    await appendLandscape(props, roadsideBudget());
    if (!addedActors(first).includes("ChainLinkFenceStraight"))
      await appendLandscape(
        homesteadFenceOptions(roadsideYards[index]),
        Math.min(2, roadsideBudget()),
      );
    roadsideDecor.push(addedActors(first));
  }
  if (redstoneDrainage) {
    for (const exit of drainageMarkerOptions(
      surface,
      spec,
      plan,
      structures,
      redstoneDrainage,
      waysides,
    )) {
      const first = placements.length;
      for (const side of exit) await appendLandscape(side, Math.min(1, roadsideBudget()));
      roadsideDecor.push(addedActors(first));
    }
  }
  const theme = spec.zones[0].tileSet;
  if (
    spec.decorTarget !== undefined &&
    spec.shoreRoads &&
    plan.defense &&
    !spec.stages &&
    Math.max(spec.width, spec.height) <= 120 &&
    ["Agria", "Redstone"].includes(theme)
  ) {
    if (theme === "Agria")
      for (const field of farmMarginDetails(spec, plan, surface))
        for (const candidates of field)
          await appendLandscape(candidates, Math.min(1, roadsideBudget()));
    const fronts = regionalFronts(spec, plan, surface, structures, canyonLiquid);
    const count = spec.decorTarget;
    if (theme === "Agria")
      await appendLandscape(
        agriaRoadWoodland(spec, plan, surface),
        Math.min(Math.round(count * 0.07), roadsideBudget()),
      );
    await appendLandscape(
      fronts.edge,
      Math.min(Math.round(count * (canyonLiquid ? 0.137 : 0.095)), roadsideBudget()),
    );
    await appendLandscape(
      fronts.mass,
      Math.min(Math.round(count * (theme === "Agria" ? 0.29 : 0.075)), roadsideBudget()),
    );
    await appendLandscape(fronts.accents, Math.min(Math.round(count * 0.045), roadsideBudget()));
  }
  const redstoneWaysideDecor = [];
  for (const scene of waysides) {
    const before = placements.length;
    await appendLandscape(
      redstoneWaysideProps(scene),
      Math.max(0, (spec.decorTarget ?? Infinity) - structureActors.length - before),
    );
    redstoneWaysideDecor.push({
      kind: scene.kind,
      center: scene.center,
      placed: placements.length - before,
    });
  }
  if ((talus.length || canyons.length) && spec.decorTarget !== undefined) {
    const remaining = spec.decorTarget - structureActors.length - placements.length;
    if (remaining > 0)
      await appendLandscape(
        [...redstoneCanyonProps(canyons, spec.seed), ...redstoneTalusProps(talus, true)],
        remaining,
      );
  }
  if (
    plan.zones[0].tileSet === "Agria" &&
    Math.max(spec.width, spec.height) <= 120 &&
    spec.decorTarget !== undefined
  )
    for (const station of agriaFarmStations(plan.farmPlots ?? [])) {
      if (structureActors.length + placements.length >= spec.decorTarget) break;
      await appendLandscape(station, 1);
    }
  return {
    campaign, plan, spec, sites, routes, appendLandscape, marsaraInput, structures, placements,
    roadsideBudget, addedActors, used, railSegments, jungleLayer, redstoneWaysideDecor, roadsideDecor,
    woodlandDecor, builtPortFloors, builtPortApproaches, builtPortFrontages, builtPortDistricts,
    builtPortFinishing, cliffDressing, shoreDressing, builtWorkYards, builtFreightBlocks
  };
}
