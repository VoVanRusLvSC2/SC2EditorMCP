import type { Point2 } from "../terrain/types.js";
import { farmBed } from "./agriaPlanting.js";
import { placeArchitectureForces } from "./architectureForces.js";
import {
  architectureStoryLayers,
  architectureTerrainObjects,
  sampleArchitectureCliffs,
  sampleArchitectureSurface,
  sampleArchitectureWater,
} from "./architectureSurface.js";
import { CompiledWorldSurface, geometrySha, plannedTerrain } from "./buildSupport.js";
import { planEquipment } from "./equipmentPlan.js";
import { facilitySides, partitionSpans } from "./facility.js";
import { landscapeBrief } from "./landscapeSemantics.js";
import { placePortGarrisons } from "./portGarrisons.js";
import { compileWorldSurface } from "./surface.js";
import { type ArchitectureBrief, type TacticalStyle } from "./tacticalScheme.js";
import type { WorldPlanSession } from "./planSession.js";
export type SkeletonLayersContext = {
  readonly loadSurfaceInputs: WorldPlanSession["loadSurfaceInputs"];
};

export async function prepareSkeleton(
  ctx: SkeletonLayersContext,
  planId: string,
  style?: TacticalStyle,
  brief?: ArchitectureBrief,
  compiled?: CompiledWorldSurface,
) {
  const skeletonFeaturesStage = await indexSkeletonFeatures(ctx, planId, style, brief, compiled);
  const surveyGeometryStage = collectSurveyGeometry(skeletonFeaturesStage);
  const {
    spec, width, height, grid, heights, visibility, cropPlots, architecture, defense, portUnits, layout,
    terrainState, plannedForces, jungleSites, facilities, xy, features, priorities, architectureLayers,
    structures, reliefSelection, files, objectivePad, regionalMassif, valleyWall, naturalEscarpments,
    regionalDryFloors, volcanicLowlands, volcanicRims, redstoneTalus, redstoneWaysides,
    redstoneCliffFinish, redstoneCanyons, agriaForestCrests, ruralWoodland, roadsideYards,
    redstoneDrainage, redstoneCauseway, redstoneLavaArms, regionalBaseContours, ridges, regionalRanges,
    regionalUplands, regionalOutcrops, regionalHills, hillTerraces
  } = surveyGeometryStage;
  const survey = {
    version: 1,
    name: spec.name.slice(0, 64),
    source: { gridOrigin: "southwest", planId },
    width,
    height,
    heightRows: grid(width + 1, height + 1, (x, y) => heights.z(x, y)),
    cliffLevels: grid(width + 1, height + 1, (x, y) => heights.mask(x, y)),
    cliffMeshCells: grid(width, height, (x, y) => (visibility?.raw(x, y) ?? 0) & 1),
    ...(cropPlots.length
      ? {
          cropPlots: cropPlots.map((plot) => {
            const bed = farmBed(plot);
            return {
              center: [plot.center.x, plot.center.y],
              radius: plot.radius,
              ...(bed.type === "polygon" ? { outline: bed.points.map(({ x, y }) => [x, y]) } : {}),
            };
          }),
        }
      : {}),
    ...(architecture || defense
      ? {
          placements: [
            ...(defense?.bases ?? []).flatMap((base) => [
              { kind: "Unit", id: base.townHall, ...base.center },
              ...base.minerals.map((point) => ({ kind: "Unit", id: "MineralField", ...point })),
              ...base.support.map(({ id, position }) => ({ kind: "Unit", id, ...position })),
              ...(base.garrison ?? []).map(({ id, position }) => ({
                kind: "Unit",
                id,
                ...position,
              })),
            ]),
            ...(architecture
              ? [
                  ...(portUnits ?? placePortGarrisons(spec, layout, terrainState)).map((unit) => ({
                    kind: "Unit",
                    id: unit.catalogId,
                    x: unit.x,
                    y: unit.y,
                    owner: unit.owner,
                  })),
                  ...plannedForces,
                  ...architectureTerrainObjects(terrainState),
                ]
              : []),
          ],
        }
      : {}),
    roads: Object.fromEntries([
      ...layout.routes.map((route, i) => [
        route.from + "-" + route.to + "-" + i,
        route.points.map((p) => [p.x, p.y]),
      ]),
      ...(layout.railways ?? []).map((rail) => [rail.id, rail.knots.map((p) => [p.x, p.y])]),
      ...jungleSites.map((site) => [
        site.zone + "-approach",
        [
          layout.zones.find((zone) => zone.id === site.zone)!.center,
          site.apron,
          site.entrance,
          site.center,
        ].map((p) => [p.x, p.y]),
      ]),
      ...(architecture
        ? facilities.passages.map((passage) => [
            "facility-" + passage.zone + "-" + passage.id,
            passage.points.map(xy),
          ])
        : []),
    ]),
    features: features.slice(0, 12).map((row) => {
      if (!architecture) return row;
      const id = row.title.split(" / ")[0];
      const role = spec.starts.includes(id)
        ? "entry"
        : id === spec.objective
          ? "objective"
          : /gate|checkpoint/i.test(id)
            ? "checkpoint"
            : priorities.has(id)
              ? "base"
              : "terrain";
      const title = row.title.replace(/([a-z])([A-Z])/g, "$1 $2");
      return { ...row, role, title: title.slice(0, 60) };
    }),
    ...architectureLayers,
  };
  const missionArchitecture =
    style === "architecture" && layout.architecture ? layout.architecture : undefined;
  return {
    source: Buffer.from(JSON.stringify(survey) + "\n"),
    equipment:
      missionArchitecture && layout.decorGroups.length
        ? planEquipment(layout, structures)
        : undefined,
    metadata: {
      ...(missionArchitecture && { missionArchitecture }),
      planId,
      ...(reliefSelection ? { reliefSelection } : {}),
      zoneCount: layout.zones.length,
      geometrySha256: geometrySha(files),
      ...(objectivePad ? { regionalObjectivePad: objectivePad } : {}),
      ...(layout.farmPlots ? { farmPlots: layout.farmPlots } : {}),
      ...(layout.shoreRoad ? { shoreRoad: layout.shoreRoad } : {}),
      ...(regionalMassif ? { regionalMassif } : {}),
      ...(valleyWall ? { valleyWall } : {}),
      ...(naturalEscarpments ? { naturalEscarpments } : {}),
      ...(regionalDryFloors.length ? { regionalDryFloors } : {}),
      ...(volcanicLowlands ? { volcanicLowlands } : {}),
      ...(volcanicRims ? { volcanicRims } : {}),
      ...(redstoneTalus.length ? { redstoneTalus } : {}),
      ...(redstoneWaysides.length ? { redstoneWaysides } : {}),
      ...(redstoneCliffFinish ? { redstoneCliffFinish } : {}),
      ...(redstoneCanyons.length ? { redstoneCanyons } : {}),
      ...(agriaForestCrests.length ? { agriaForestCrests } : {}),
      ...(ruralWoodland.length
        ? {
            ruralWoodland,
            ...(spec.zones[0].tileSet === "Agria" ? { agriaCenter: ruralWoodland } : {}),
          }
        : {}),
      ...(roadsideYards.length ? { roadsideYards } : {}),
      ...(layout.ruralMeanders ? { ruralMeanders: layout.ruralMeanders } : {}),
      ...(jungleSites.length ? { jungleSites } : {}),
      ...(layout.agriaMeanders ? { agriaMeanders: layout.agriaMeanders } : {}),
      ...(redstoneDrainage ? { redstoneDrainage } : {}),
      ...(redstoneCauseway ? { redstoneCauseway } : {}),
      ...(redstoneLavaArms
        ? {
            redstoneLavaArms: {
              arms: redstoneLavaArms.arms,
              centralCells: redstoneLavaArms.centralCells,
              islands: redstoneLavaArms.shoreline.islands,
              bankVertices: redstoneLavaArms.shoreline.bankVertices,
              sharpBanks: redstoneLavaArms.sharpBanks,
            },
          }
        : {}),
      ...(regionalBaseContours.length ? { regionalBaseContours } : {}),
      ...(ridges.length ? { regionalRidges: ridges.map(({ rows, ...ridge }) => ridge) } : {}),
      ...(regionalRanges.length
        ? { regionalRanges: regionalRanges.map(({ rows, ...range }) => range) }
        : {}),
      ...(regionalUplands.length
        ? { regionalUplands: regionalUplands.map(({ anchor, cells }) => ({ anchor, cells })) }
        : {}),
      ...(regionalOutcrops.length
        ? { regionalOutcrops: regionalOutcrops.map(({ rows, ...form }) => form) }
        : {}),
      ...(regionalHills?.length ? { regionalHills, hillTerraces } : {}),
      phase: "before-build",
    },
  };
}

async function indexSkeletonFeatures(
  ctx: SkeletonLayersContext,
  planId: string,
  style?: TacticalStyle,
  brief?: ArchitectureBrief,
  compiled?: CompiledWorldSurface,) {
  const { spec, layout, sets, campaign, structures, zonePalettes } =
    await ctx.loadSurfaceInputs(planId);
  const {
    files,
    defense,
    ridges,
    regionalMassif,
    regionalRanges,
    regionalUplands,
    regionalOutcrops,
    valleyWall,
    regionalHills,
    hillTerraces,
    naturalEscarpments,
    regionalDryFloors,
    volcanicLowlands,
    volcanicRims,
    objectivePad,
    redstoneTalus,
    redstoneWaysides,
    redstoneCliffFinish,
    redstoneCanyons,
    agriaForestCrests,
    ruralWoodland,
    roadsideYards,
    redstoneDrainage,
    redstoneCauseway,
    redstoneLavaArms,
    regionalBaseContours,
    reliefSelection,
    jungleSites,
    portUnits,
  } = compiled ?? compileWorldSurface(spec, layout, sets, campaign, structures, zonePalettes);
  const terrainState = plannedTerrain(spec, structures, files);
  const { heights, visibility } = terrainState;
  const { width, height } = spec;
  const architecture = style === "architecture";
  const plannedForces = architecture
    ? placeArchitectureForces(spec, layout, structures, terrainState).map(
        ({ catalogId, owner, x, y, rotation }) => ({
          kind: "Unit" as const,
          id: catalogId,
          owner,
          x,
          y,
          rotation,
        }),
      )
    : [];
  const grid = <T>(w: number, h: number, sample: (x: number, y: number) => T) =>
    Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => sample(x, y)));
  const relays = new Map(layout.campaignRelays?.map((relay) => [relay.id, relay]));
  const portFloors = layout.portFloors ?? [];
  const priorities = new Set([
    ...spec.starts,
    spec.objective,
    ...relays.keys(),
    ...jungleSites.map((site) => site.zone),
    ...portFloors.map((floor) => floor.zone),
  ]);
  const baseIds = new Set(defense?.bases.map((base) => base.id));
  const rank = (id: string) => (priorities.has(id) ? 0 : baseIds.has(id) ? 1 : 2);
  const zones = [...layout.zones].sort((a, b) => rank(a.id) - rank(b.id));
  const features = zones.map((zone) => {
    const portFloor = portFloors.find((floor) => floor.zone === zone.id);
    if (portFloor)
      return {
        title: zone.id,
        xy: [zone.center.x, zone.center.y],
        outline: portFloor.outline.map((p) => [p.x, p.y]),
      };
    const jungleSite = jungleSites.find((site) => site.zone === zone.id);
    if (jungleSite) {
      const { minX, minY, maxX, maxY } = jungleSite.bounds;
      return {
        title: (zone.id + " / " + jungleSite.role).slice(0, 60),
        xy: [jungleSite.center.x, jungleSite.center.y],
        outline: [
          [minX, minY],
          [maxX, minY],
          [maxX, maxY],
          [minX, maxY],
        ],
      };
    }
    const deck = defense?.bases.find((b) => b.id === zone.id);
    const relay = relays.get(zone.id);
    if (deck) {
      const rows = deck.strokes.filter((s) => s.parameters.level === 2).map((s) => s.area);
      const outline = [
        ...rows.flatMap((r) => [
          [r.minX, r.minY],
          [r.minX, r.maxY],
        ]),
        ...rows
          .slice()
          .reverse()
          .flatMap((r) => [
            [r.maxX, r.maxY],
            [r.maxX, r.minY],
          ]),
      ];
      const title = relay?.captureGarrison
        ? zone.id + " / capture relay"
        : deck.garrison
          ? zone.id + " / " + deck.garrison.length + " defenders"
          : deck.zergBase
            ? zone.id + " / " + deck.townHall
            : zone.id;
      return { title: title.slice(0, 60), xy: [zone.center.x, zone.center.y], outline };
    }
    if (objectivePad && zone.id === spec.objective) {
      const { center, radius } = objectivePad;
      const outline = Array.from({ length: 16 }, (_, i) => [
        center.x + radius * Math.cos((i * Math.PI) / 8),
        center.y + radius * Math.sin((i * Math.PI) / 8),
      ]);
      return {
        title: (zone.id + " / service yard").slice(0, 60),
        xy: [zone.center.x, zone.center.y],
        outline,
      };
    }
    const terrace =
      (architecture
        ? structures.facility.grounds.find((ground) => ground.zone === zone.id)?.area
        : undefined) ?? structures.facility.terraces.find((deck) => deck.zone === zone.id)?.area;
    const title = relay
      ? zone.id +
        (relay.holdSeconds
          ? " / hold " + relay.holdSeconds + "s"
          : relay.defenders?.length
            ? " / guarded relay"
            : relay.reinforcements?.length
              ? " / aid post"
              : " / relay")
      : zone.id;
    return {
      title: title.slice(0, 60),
      xy: [zone.center.x, zone.center.y],
      ...(terrace
        ? {
            outline: [
              [terrace.minX, terrace.minY],
              [terrace.maxX, terrace.minY],
              [terrace.maxX, terrace.maxY],
              [terrace.minX, terrace.maxY],
            ],
          }
        : {}),
    };
  });
  return {
    spec, structures, portFloors, features, defense, jungleSites, architecture, layout, brief,
    terrainState, width, height, grid, heights, visibility, portUnits, plannedForces, priorities,
    reliefSelection, files, objectivePad, regionalMassif, valleyWall, naturalEscarpments,
    regionalDryFloors, volcanicLowlands, volcanicRims, redstoneTalus, redstoneWaysides,
    redstoneCliffFinish, redstoneCanyons, agriaForestCrests, ruralWoodland, roadsideYards,
    redstoneDrainage, redstoneCauseway, redstoneLavaArms, regionalBaseContours, ridges, regionalRanges,
    regionalUplands, regionalOutcrops, regionalHills, hillTerraces
  };
}

function collectSurveyGeometry(stageInput: Awaited<ReturnType<typeof indexSkeletonFeatures>>) {
  const {
    spec, structures, portFloors, features, defense, jungleSites, architecture, layout, brief,
    terrainState, width, height, grid, heights, visibility, portUnits, plannedForces, priorities,
    reliefSelection, files, objectivePad, regionalMassif, valleyWall, naturalEscarpments,
    regionalDryFloors, volcanicLowlands, volcanicRims, redstoneTalus, redstoneWaysides,
    redstoneCliffFinish, redstoneCanyons, agriaForestCrests, ruralWoodland, roadsideYards,
    redstoneDrainage, redstoneCauseway, redstoneLavaArms, regionalBaseContours, ridges, regionalRanges,
    regionalUplands, regionalOutcrops, regionalHills, hillTerraces
  } = stageInput;
  const liquid = spec.portLandscape
    ? "Runoff basin"
    : spec.zones[0].tileSet === "Redstone"
      ? "Lava"
      : "Wetland";
  const shorelines = structures.pools.flatMap((pool, index) =>
    pool.outline
      ? [
          {
            title: liquid + " " + (index + 1),
            xy: [pool.x, pool.y],
            outline: pool.outline.points.map((p) => [p.x, p.y]),
          },
        ]
      : [],
  );
  if (spec.portLandscape) {
    const scrap = portFloors.filter((floor) => floor.role === "scrap");
    features.splice(
      portFloors.filter((floor) => floor.zone).length,
      0,
      ...scrap.map((floor, index) => ({
        title: "Scrap yard " + (index + 1),
        xy: [floor.props[0].x, floor.props[0].y],
        outline: floor.outline.map((p) => [p.x, p.y]),
      })),
      ...shorelines.slice(0, 2),
    );
  } else features.splice(spec.starts.length + (spec.objective ? 1 : 0), 0, ...shorelines);
  for (const b of defense?.bases ?? [])
    for (const [i, g] of b.gates.entries())
      features.push({
        title: b.id.slice(0, 45) + " / ramp " + (i + 1),
        xy: [g.center.x, g.center.y],
      });
  for (const site of jungleSites.filter((site) => site.elevated))
    features.splice(2, 0, {
      title: (site.zone + " / ramp").slice(0, 60),
      xy: [site.entrance.x, site.entrance.y],
    });
  for (const terrace of architecture ? [] : structures.facility.terraces) {
    for (const [i, stair] of terrace.stairs.entries()) {
      features.push({
        title: terrace.id.slice(0, 48) + " / ramp " + (i + 1),
        xy: [stair.center.x, stair.center.y],
      });
    }
  }
  const cropPlots = [
    ...(layout.farmPlots ?? []),
    ...layout.zones.flatMap(
      (zone) => zone.composition?.pockets.filter((p) => p.material === "AgriaCrops") ?? [],
    ),
  ];
  const xy = ({ x, y }: Point2) => [x, y];
  const facilities = structures.facility;
  const campaignArchitecture = layout.architecture;
  const { directions, firstLook, designedScenes, designedActorRoute } = architectureStoryLayers(
    spec,
    layout,
    structures,
  );
  const architectureLayers = architecture
    ? {
        playable: spec.playableBounds,
        brief: brief ?? landscapeBrief(spec),
        ...(directions?.length && { directions }),
        ...(firstLook && { firstLook }),
        ...(designedScenes && { designedScenes }),
        ...(designedActorRoute && { designedActorRoute }),
        ...sampleArchitectureSurface(terrainState),
        ...sampleArchitectureWater(terrainState),
        ...sampleArchitectureCliffs(terrainState),
        zones: layout.zones.map((zone) => {
          const feature = features.find((row) => row.title.split(" / ")[0] === zone.id);
          const title =
            campaignArchitecture?.sites.find((site) => site.id === zone.id)?.title ??
            zone.id.replace(/([a-z])([A-Z])/g, "$1 $2");
          return {
            id: zone.id,
            title: title.slice(0, 64),
            xy: xy(zone.center),
            ...(feature && "outline" in feature ? { outline: feature.outline } : {}),
          };
        }),
        roadWidths: Object.fromEntries([
          ...layout.routes.map((route, i) => [route.from + "-" + route.to + "-" + i, route.width]),
          ...facilities.passages.map((passage) => [
            "facility-" + passage.zone + "-" + passage.id,
            passage.width,
          ]),
        ]),
        walls: [
          ...structures.perimeter.flatMap((edge) =>
            edge.spans.map(({ from, to }) =>
              edge.vertical
                ? [
                    [edge.fixed, from],
                    [edge.fixed, to],
                  ]
                : [
                    [from, edge.fixed],
                    [to, edge.fixed],
                  ],
            ),
          ),
          ...facilities.spaces.flatMap((space) =>
            space.partitions.flatMap((part) => {
              const vertical = part.from.x === part.to.x;
              return partitionSpans(part).map(([from, to]) =>
                vertical
                  ? [
                      [part.from.x, from],
                      [part.from.x, to],
                    ]
                  : [
                      [from, part.from.y],
                      [to, part.from.y],
                    ],
              );
            }),
          ),
        ],
        interiors: facilities.spaces.flatMap((space) =>
          space.purpose
            ? [
                {
                  id: space.id,
                  zone: space.zone,
                  title: space.title ?? space.id,
                  purpose: space.purpose,
                  at: xy(space.center),
                  floor: space.floor,
                  size: [space.width, space.height],
                  aisles: (space.aisles ?? []).map((aisle) => ({
                    from: xy(aisle.from),
                    to: xy(aisle.to),
                    width: aisle.width,
                  })),
                },
              ]
            : [],
        ),
        platforms: [
          ...structures.workDecks.map((deck) => deck.area.points.map(xy)),
          ...structures.contours
            .filter((contour) => contour.cliffLevel === undefined)
            .map((contour) => contour.points.map(xy)),
          ...facilities.spaces.map((space) => {
            const {
              center: { x, y },
              width,
              height,
            } = space;
            if (space.shape === "ellipse")
              return Array.from({ length: 24 }, (_, i) => {
                const phase = (i * Math.PI) / 12;
                return [x + (width / 2) * Math.cos(phase), y + (height / 2) * Math.sin(phase)];
              });
            return [
              [x - width / 2, y - height / 2],
              [x + width / 2, y - height / 2],
              [x + width / 2, y + height / 2],
              [x - width / 2, y + height / 2],
            ];
          }),
          ...facilities.terraces.map(({ area: { minX, minY, maxX, maxY } }) => [
            [minX, minY],
            [maxX, minY],
            [maxX, maxY],
            [minX, maxY],
          ]),
        ],
        ramps: [
          ...portFloors.flatMap((floor) => floor.ramps),
          ...facilities.terraces.flatMap((terrace) => terrace.stairs),
        ].flatMap((ramp) => {
          const { x, y } = ramp.center,
            normal = facilitySides[ramp.direction];
          const trace = [
            { x: x - normal.x * 2.5, y: y - normal.y * 2.5 },
            { x: x + normal.x * 2.5, y: y + normal.y * 2.5 },
          ];
          return trace.every((p) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height)
            ? [trace.map(xy)]
            : [];
        }),
      }
    : {};
  return {
    spec, width, height, grid, heights, visibility, cropPlots, architecture, defense, portUnits, layout,
    terrainState, plannedForces, jungleSites, facilities, xy, features, priorities, architectureLayers,
    structures, reliefSelection, files, objectivePad, regionalMassif, valleyWall, naturalEscarpments,
    regionalDryFloors, volcanicLowlands, volcanicRims, redstoneTalus, redstoneWaysides,
    redstoneCliffFinish, redstoneCanyons, agriaForestCrests, ruralWoodland, roadsideYards,
    redstoneDrainage, redstoneCauseway, redstoneLavaArms, regionalBaseContours, ridges, regionalRanges,
    regionalUplands, regionalOutcrops, regionalHills, hillTerraces
  };
}
