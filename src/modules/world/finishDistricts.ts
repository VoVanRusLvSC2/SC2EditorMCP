import { portPaint, portUniformPaint } from "./portLandscape.js";
import { portCellPaint } from "./portCells.js";
import { portFrontagePaint } from "./portFrontages.js";
import { portDistrictPaint } from "./portDistricts.js";
import { portShorePassagePaint } from "./portShorePassages.js";
import {
  placePortSurfaceWorks,
  placeValhallaFloorObjects,
  portSurfaceAprons,
} from "./portSurfaceWorks.js";
import { finishPortArrivalMaterials } from "./portArrivalMaterials.js";
import { placePortGarrisons } from "./portGarrisons.js";
import { workYardPaint } from "./workYards.js";
import { holdPaint } from "./holdBoundary.js";
import { redstoneCausewayPaint } from "./redstoneCauseway.js";
import { applyOperations } from "./terrainAccess.js";
import { poolMaterial, poolShorePaint } from "./campaignPools.js";
import { redstoneWaysidePaint } from "./redstoneWaysides.js";
import { redstoneTalusPaint } from "./redstoneDressing.js";
import { ruralWoodlandPaint } from "./ruralWoodland.js";
import { roadsidePaint } from "./roadside.js";
import { farmBed } from "./agriaPlanting.js";
import { jungleReservoirs, jungleSitePaint } from "./jungleSites.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";
import type { prepareSurface } from "./prepareSurface.js";
import type { shapeRelief } from "./shapeRelief.js";
import type { paintMaterials } from "./paintMaterials.js";

export function finishDistricts(input: ReturnType<typeof prepareSurface> &
  ReturnType<typeof shapeRelief> &
  ReturnType<typeof paintMaterials>) {
  const districtFloorsStage = paintDistrictFloors(input);
  const freightMaterialsStage = finishFreightMaterials(districtFloorsStage);
  const {
    jungleWaterworks, jungleStonework, pocketPaint, spec, plan, jungleSites, jungleExpedition, region,
    structures, defense, ruralWoodland, uniformPortDecks, sets, volcanic, state, woodland, redstoneTalus,
    redstoneWaysides, roadsideYards, redstoneDrainage, redstoneCauseway, pavedBaseDecks, basinWaterAreas,
    textureBanks, masks, blocks, width
  } = freightMaterialsStage;
  const waterworksPaint = jungleWaterworks?.paint ?? [];
  const stoneworkPaint = jungleStonework?.paint ?? [];
  pocketPaint.push(
    ...(spec.templeAssault?.gateRelays
      ? [...stoneworkPaint, ...waterworksPaint]
      : [...waterworksPaint, ...stoneworkPaint]),
    ...jungleSitePaint(plan, jungleSites),
    ...(jungleExpedition?.paint ?? []),
  );
  if (region === "BelShir")
    for (const pool of jungleReservoirs(structures)) {
      const { minX, minY, maxX, maxY } = pool.bounds;
      pocketPaint.push({
        op: "texture.blend",
        area: {
          type: "rectangle",
          minX: minX - 1.45,
          minY: minY - 1.45,
          maxX: maxX + 1.45,
          maxY: maxY + 1.45,
        },
        texture: "BelShirBricksSmall",
        strength: 0.94,
        edgeBlend: 0.92,
      });
    }
  for (const plot of plan.farmPlots ?? []) {
    if (plot.access)
      pocketPaint.push({
        op: "texture.blend",
        area: { type: "corridor", width: 2.4, points: [plot.access.from, plot.access.entrance] },
        texture: "AgriaDirt",
        strength: 0.74,
        edgeBlend: 0.9,
      });
    pocketPaint.push({
      op: "texture.blend",
      area: farmBed(plot),
      texture: "AgriaCrops",
      strength: 0.92,
      edgeBlend: plot.rows ? Math.min(1.55, plot.rows.halfWidth * 0.49) : 2.5,
    });
  }
  if (
    defense ||
    structures.pools.length ||
    pocketPaint.length ||
    ruralWoodland.length ||
    uniformPortDecks.length
  ) {
    const available = new Set(sets[0].textures);
    const bankSurfaces = poolShorePaint(structures.pools);
    for (const op of bankSurfaces)
      if ("texture" in op && !available.has(op.texture))
        throw Error("WORLD_POOL_SHORE_MATERIAL_UNAVAILABLE: " + op.texture);
    const supported = (op: TerrainOperation) => "texture" in op && available.has(op.texture);
    const bed = volcanic
      ? "RedstoneLavaCracks"
      : region === "BelShir"
        ? "BelShirBrush"
        : region === "Tarsonis"
          ? "TarsonisRubble"
          : region === "PortZion"
            ? "PortZionRock"
            : "AgriaRock";
    applyOperations(state, [
      ...(defense?.materials ?? []).filter(supported),
      ...pocketPaint,
      ...(woodland ? ruralWoodlandPaint(ruralWoodland, woodland.floor).filter(supported) : []),
      ...redstoneTalusPaint(redstoneTalus).filter(supported),
      ...redstoneWaysidePaint(redstoneWaysides).filter(supported),
      ...roadsidePaint(roadsideYards, redstoneDrainage).filter(supported),
      ...redstoneCausewayPaint(redstoneCauseway).filter(supported),
      ...poolMaterial(structures.dryCuts ?? [], "TarsonisCracks").filter(supported),
      ...poolMaterial(
        structures.pools.filter((pool) => pool.shape !== "temple"),
        bed,
      ).filter(supported),
      ...poolMaterial(
        structures.pools.filter((pool) => pool.shape === "temple"),
        "BelShirBricksLarge",
      ).filter(supported),
      ...bankSurfaces,
      ...pavedBaseDecks,
      ...uniformPortDecks.filter(supported),
    ]);
  }
  const portSurfaceWorks = placePortSurfaceWorks(spec, state, basinWaterAreas);
  const valhallaFloorObjects = placeValhallaFloorObjects(spec, state, plan.routes);
  const portUnits = spec.portLandscape?.arrivalTilesOnly
    ? placePortGarrisons(spec, plan, state)
    : undefined;
  if (portUnits) finishPortArrivalMaterials(state, plan, portUnits);
  if (
    defense ||
    structures.pools.length ||
    pocketPaint.length ||
    ruralWoodland.length ||
    uniformPortDecks.length ||
    portUnits
  ) {
    // Material strokes modify the final masks. Report totals from those same bytes.
    for (const bank of textureBanks) for (const layer of bank.layers) layer.maskWeight = 0;
    for (let y = 0; y < masks.height; y++)
      for (let x = 0; x < masks.width; x++) {
        const bank = textureBanks[blocks[Math.floor(y / 64) * (width / 8) + Math.floor(x / 64)]];
        for (let i = 0; i < bank.layers.length; i++)
          bank.layers[i].maskWeight += masks.get(x, y, i);
      }
  }
  return { portSurfaceWorks, valhallaFloorObjects, portUnits };
}


function paintDistrictFloors({
  plan,
  paintedRoutes,
  sets,
  structures,
  spec,
  state,
  urbanLots,
  width,
  height,
  freightSoil,
  interchangeDecks,
  signalTerraces,
  workYards,
  region,
  freightBlocks,
  defense,
  jungleWaterworks,
  jungleStonework,
  jungleSites,
  jungleExpedition,
  ruralWoodland,
  volcanic,
  woodland,
  redstoneTalus,
  redstoneWaysides,
  roadsideYards,
  redstoneDrainage,
  redstoneCauseway,
  basinWaterAreas,
  textureBanks,
  masks,
  blocks,
}: ReturnType<typeof prepareSurface> &
  ReturnType<typeof shapeRelief> &
  ReturnType<typeof paintMaterials>) {
  const pocketPaint = plan.zones.flatMap(
    (zone) =>
      zone.composition?.pockets.flatMap(
        ({ center, radius, material, paint, deck }): TerrainOperation[] =>
          !deck && paint && material
            ? [
                {
                  op: "texture.blend",
                  area: { type: "circle", center, radius },
                  texture: material,
                  strength: 0.92,
                  edgeBlend: Math.min(2, radius / 3),
                },
              ]
            : [],
      ) ?? [],
  );
  const finishedPassages = plan.routes.filter(
    (route) => route.kind === "passage" && route.pavement,
  );
  for (const route of [...paintedRoutes, ...finishedPassages]) {
    const finish = route.pavement;
    if (!finish) continue;
    const bank = plan.zones.find((zone) => zone.id === route.from)!.bank;
    if (![finish.floor, finish.trim].every((id) => sets[bank].textures.includes(id)))
      throw Error("WORLD_PAVED_ROUTE_MATERIAL: " + route.from + "/" + route.to);
    const corridor = { type: "corridor" as const, points: route.points };
    pocketPaint.push(
      {
        op: "texture.blend",
        area: { ...corridor, width: route.width + 2 * finish.shoulder },
        texture: finish.trim,
        strength: 0.8,
        edgeBlend: 1.15,
      },
      {
        op: "texture.blend",
        area: { ...corridor, width: route.width + finish.shoulder },
        texture: finish.floor,
        strength: 0.95,
        edgeBlend: 0.8,
      },
    );
  }
  for (const contour of structures.contours)
    pocketPaint.push({
      op: "texture.blend",
      area: contour.area,
      texture: contour.material,
      strength: contour.strength ?? 0.96,
      edgeBlend: contour.edgeBlend,
    });
  for (const deck of structures.workDecks) {
    const texture = sets[deck.bank].textures;
    if (!texture.includes(deck.material) || !texture.includes(deck.trim))
      throw Error("WORLD_WORK_DECK_MATERIAL: " + deck.zone);
    pocketPaint.push(
      { op: "texture.blend", area: deck.area, texture: deck.trim, strength: 0.88, edgeBlend: 1.1 },
      {
        op: "texture.blend",
        area: deck.floor,
        texture: deck.material,
        strength: 0.93,
        edgeBlend: 0.8,
      },
    );
  }
  pocketPaint.push(...holdPaint(spec, plan));
  if (plan.portCells) pocketPaint.push(...portCellPaint(spec, plan.portCells, plan.routes));
  pocketPaint.push(...portPaint(spec, plan, state));
  if (spec.portLandscape?.districts)
    pocketPaint.push(...portDistrictPaint(spec.portLandscape.districts));
  if (spec.portLandscape?.frontages)
    pocketPaint.push(...portFrontagePaint(plan, spec.portLandscape.frontages));
  pocketPaint.push(...portShorePassagePaint(plan));
  pocketPaint.push(...portSurfaceAprons(spec, state));
  const uniformPortDecks = portUniformPaint(plan);
  for (const lot of urbanLots) {
    const { x, y } = lot.center,
      dx = 5.8 * Math.cos(lot.heading),
      dy = 5.8 * Math.sin(lot.heading);
    const points = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([along, across]) => ({
      x: Math.max(0, Math.min(width, x + along * dx - 0.74 * across * dy)),
      y: Math.max(0, Math.min(height, y + along * dy + 0.74 * across * dx)),
    }));
    pocketPaint.push({
      op: "texture.blend",
      area: { type: "polygon", points },
      texture: "TarsonisDetail",
      strength: freightSoil ? 0.53 : 0.86,
      edgeBlend: 2.4,
    });
  }
  for (const points of spec.cityRidges ?? []) {
    pocketPaint.push({
      op: "texture.blend",
      area: { type: "polygon", points },
      texture: "TarsonisRubble",
      strength: 0.72,
      edgeBlend: 3,
    });
    pocketPaint.push({
      op: "texture.blend",
      area: { type: "corridor", points: [...points, points[0]], width: 3.2 },
      texture: "TarsonisDirtRough",
      strength: 0.61,
      edgeBlend: 2.4,
    });
  }
  for (const scene of structures.railScenes) {
    if (scene.architecture) continue;
    const { floor, kind } = scene;
    pocketPaint.push({
      op: "texture.blend",
      area: floor,
      texture: kind === "cut" ? "TarsonisDirtRough" : "TarsonisCracks",
      strength: 0.96,
      edgeBlend: 2.6,
    });
    const core = {
      ...floor,
      points: floor.points.map((p) => ({
        x: scene.center.x + 0.63 * (p.x - scene.center.x),
        y: scene.center.y + 0.63 * (p.y - scene.center.y),
      })),
    };
    pocketPaint.push({
      op: "texture.blend",
      area: core,
      texture:
        kind === "cut"
          ? "TarsonisRubble"
          : kind === "freight"
            ? "TarsonisPlating"
            : "TarsonisConcrete",
      strength: 0.93,
      edgeBlend: 1.6,
    });
  }
  return {
    interchangeDecks, pocketPaint, structures, freightSoil, urbanLots, width, height, signalTerraces,
    workYards, region, freightBlocks, defense, jungleWaterworks, jungleStonework, spec, plan,
    jungleSites, jungleExpedition, ruralWoodland, uniformPortDecks, sets, volcanic, state, woodland,
    redstoneTalus, redstoneWaysides, roadsideYards, redstoneDrainage, redstoneCauseway, basinWaterAreas,
    textureBanks, masks, blocks
  };
}

function finishFreightMaterials(stageInput: ReturnType<typeof paintDistrictFloors>) {
  const {
    interchangeDecks, pocketPaint, structures, freightSoil, urbanLots, width, height, signalTerraces,
    workYards, region, freightBlocks, defense, jungleWaterworks, jungleStonework, spec, plan,
    jungleSites, jungleExpedition, ruralWoodland, uniformPortDecks, sets, volcanic, state, woodland,
    redstoneTalus, redstoneWaysides, roadsideYards, redstoneDrainage, redstoneCauseway, basinWaterAreas,
    textureBanks, masks, blocks
  } = stageInput;
  for (const area of interchangeDecks)
    pocketPaint.push({
      op: "texture.blend",
      area,
      texture: "TarsonisConcrete",
      strength: 0.88,
      edgeBlend: 1.4,
    });
  for (const lot of structures.tarsonisQuarters) {
    pocketPaint.push({
      op: "texture.blend",
      area: lot.area,
      texture: "TarsonisConcrete",
      strength: 0.84,
      edgeBlend: 1.65,
    });
    pocketPaint.push({
      op: "texture.blend",
      area: {
        type: "corridor",
        width: 3.4,
        points: [
          lot.center,
          {
            x: lot.center.x + 3.1 * Math.cos(lot.facing),
            y: lot.center.y + 3.1 * Math.sin(lot.facing),
          },
        ],
      },
      texture: lot.outpost === undefined ? "TarsonisRubble" : "TarsonisPlating",
      strength: 0.74,
      edgeBlend: 0.95,
    });
  }
  for (const bank of structures.tarsonisBanks)
    pocketPaint.push({
      op: "texture.blend",
      area: bank.area,
      texture: "TarsonisPlating",
      strength: 0.88,
      edgeBlend: 0.8,
    });
  if (freightSoil) {
    for (const lot of urbanLots) {
      const { x, y } = lot.center,
        c = Math.cos(lot.heading),
        s = Math.sin(lot.heading);
      const points = [
        [-7, -4],
        [4, -4],
        [7, -2],
        [7, 4],
        [-5, 4],
        [-7, 2],
      ].map(([u, v]) => ({
        x: Math.max(0, Math.min(width, x + c * u - s * v)),
        y: Math.max(0, Math.min(height, y + s * u + c * v)),
      }));
      pocketPaint.push({
        op: "texture.blend",
        area: { type: "polygon", points },
        texture: "TarsonisConcrete",
        strength: 0.29,
        edgeBlend: 2.6,
      });
    }
  }
  for (const site of signalTerraces)
    for (const area of site.decks)
      pocketPaint.push({
        op: "texture.blend",
        area,
        texture: "TarsonisConcrete",
        strength: 0.91,
        edgeBlend: 1.6,
      });
  for (const yard of workYards) pocketPaint.push(...workYardPaint(yard, region));
  for (const block of freightBlocks) {
    const midpoint = ([a, b]: Point2[]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const front = midpoint(block.floor.points);
    pocketPaint.push(
      {
        op: "texture.blend",
        area: block.verge,
        texture: "TarsonisCracks",
        strength: 0.88,
        edgeBlend: 0.72,
      },
      {
        op: "texture.blend",
        area: block.floor,
        texture: "TarsonisConcrete",
        strength: 0.98,
        edgeBlend: 0.85,
      },
      {
        op: "texture.blend",
        area: block.ledge,
        texture: "TarsonisRubble",
        strength: 0.82,
        edgeBlend: 1.2,
      },
      {
        op: "texture.blend",
        texture: "TarsonisPlating",
        strength: 0.78,
        edgeBlend: 0.65,
        area: {
          type: "corridor",
          width: 3.2,
          points: [midpoint(block.verge.points), midpoint([front, block.center])],
        },
      },
    );
  }
  // Finish the whole occupied deck, including the space between buildings and minerals.
  // Clip to the actual cliff outline so the yard does not spill onto the lower rubble.
  const pavedBaseDecks: TerrainOperation[] = [];
  if (freightSoil)
    for (const base of defense?.bases ?? []) {
      if (base.faction !== "terran") continue;
      const rows = base.strokes
        .filter((stroke) => stroke.parameters.level === 2)
        .map((stroke) => stroke.area);
      if (!rows.length) continue;
      const right = rows.flatMap(({ maxX: x, minY, maxY }) => [
        { x, y: minY },
        { x, y: maxY },
      ]);
      const left = rows
        .flatMap(({ minX: x, minY, maxY }) => [
          { x, y: minY },
          { x, y: maxY },
        ])
        .reverse();
      for (const gate of base.gates)
        pavedBaseDecks.push({
          op: "texture.blend",
          texture: "TarsonisConcrete",
          area: { type: "corridor", points: [gate.center, gate.top], width: 4.25 },
          strength: 0.8,
          edgeBlend: 0.8,
        });
      pavedBaseDecks.push({
        op: "texture.blend",
        texture: "TarsonisConcrete",
        area: { type: "polygon", points: [...right, ...left] },
        strength: 0.94,
        edgeBlend: 1.65,
      });
    }
  return {
    jungleWaterworks, jungleStonework, pocketPaint, spec, plan, jungleSites, jungleExpedition, region,
    structures, defense, ruralWoodland, uniformPortDecks, sets, volcanic, state, woodland, redstoneTalus,
    redstoneWaysides, roadsideYards, redstoneDrainage, redstoneCauseway, pavedBaseDecks, basinWaterAreas,
    textureBanks, masks, blocks, width
  };
}
