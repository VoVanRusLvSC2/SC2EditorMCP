import type { BrowseSearchResult } from "../browse/types.js";
import { PlacementDocument } from "./document.js";
import { planPositions, seededRandom, placementAreaBounds, scatterClusters } from "./planner.js";
import { scatterDoodadsSchema, type ScatterDoodadsArgs } from "./decorationSchemas.js";
import type { PlacementMutation } from "./types.js";
import { textHash } from "./placementSupport.js";
import type { PlacementPlanningServices } from "./planningContracts.js";
import type { Workspace } from "../../core/workspace.js";
import type { terrainSurface } from "../terrain/terrainState.js";

interface PlanScatterServices extends PlacementPlanningServices {
  terrain?: { surface(directory?: string): Promise<ReturnType<typeof terrainSurface>> };
  workspace: Workspace;
}
export async function planScatter(services: PlanScatterServices, input: ScatterDoodadsArgs) {
  const args = scatterDoodadsSchema.parse(input);
  if (!services.terrain) throw new Error("Terrain context is unavailable");
  const surface = await services.terrain.surface(args.terrainDirectory);
  if (args.avoidWater && !surface.waterCoverageKnown)
    throw new Error("TERRAIN_WATER_COVERAGE_UNAVAILABLE");
  if (args.textures && !surface.texturesKnown)
    throw new Error("TERRAIN_TEXTURE_COVERAGE_UNAVAILABLE");
  const b = placementAreaBounds(args.area);
  if (
    b.minX < surface.bounds.minX ||
    b.minY < surface.bounds.minY ||
    b.maxX > surface.bounds.maxX ||
    b.maxY > surface.bounds.maxY
  )
    throw new Error("DECORATION_AREA_OUT_OF_TERRAIN_BOUNDS");
  const choices: Array<{
    resolved: Awaited<ReturnType<PlacementPlanningServices["resolvePlaceable"]>>;
    weight: number;
  }> = [];
  const candidates: BrowseSearchResult[] = [];
  for (const object of args.objects) {
    const resolved = await services.resolvePlaceable("Doodad", object);
    choices.push({ resolved, weight: object.weight });
    if (!candidates.some((c) => c.key === resolved.key)) {
      const compact = await services.browse.search({
        ids: [resolved.id],
        catalogType: resolved.catalogType,
        dependency: resolved.dependency,
        limit: 1,
      });
      if (compact.results[0]) candidates.push(compact.results[0]);
    }
  }
  const raw = await services.workspace.readRaw(args.objectFile);
  const document = raw.text
    ? new PlacementDocument(raw.text, args.objectFile)
    : PlacementDocument.create(args.objectFile);
  if (document.validate().some((i) => i.severity === "error"))
    throw new Error("INVALID_EXISTING_OBJECTS");
  const replacementKinds = new Map(document.list().map((object) => [object.id, object.kind]));
  const removedIds = new Set<number>();
  for (const id of args.replaceObjectIds) {
    if (replacementKinds.get(id) !== "ObjectDoodad" || removedIds.has(id))
      throw new Error("REPLACEMENT_REQUIRES_DOODAD: " + id);
    removedIds.add(id);
  }
  document.removeMany(args.replaceObjectIds);
  const existingPoints = args.avoidExisting
    ? document
        .list()
        .filter((o) => ["ObjectDoodad", "ObjectUnit"].includes(o.kind) && o.position)
        .map((o) => {
          const [x, y, z] = o.position!.split(",").map(Number);
          return { x, y, z };
        })
    : [];
  let attempts = 0;
  const clusters = scatterClusters(
    args.area,
    args.seed,
    args.clusterCount,
    args.clusterRadius,
    args.exclusionZones,
    undefined,
    args.clusterSeparation,
  );
  const rejected = {
    holes: 0,
    protected: 0,
    water: 0,
    height: 0,
    slope: 0,
    texture: 0,
  };
  const positions = planPositions(
    { x: b.minX, y: b.minY, z: 0 },
    args.count,
    {
      type: "scatter",
      area: args.area,
      minimumDistance: args.minimumDistance,
      seed: args.seed,
      exclusionZones: args.exclusionZones,
    },
    {
      existingPoints,
      maxAttempts: args.maxAttempts,
      acceptPoint: (p) => {
        attempts++;
        if (!clusters.accepts(p)) return false;
        const point = args.textures ? surface.sample(p) : surface.sampleGround(p);
        if (point.mask === 0 || point.hidden) {
          rejected.holes++;
          return false;
        }
        if (args.avoidProtected && point.protected) {
          rejected.protected++;
          return false;
        }
        if (args.avoidWater && point.water?.length) {
          rejected.water++;
          return false;
        }
        if (
          (args.minHeight !== undefined && point.height < args.minHeight) ||
          (args.maxHeight !== undefined && point.height > args.maxHeight)
        ) {
          rejected.height++;
          return false;
        }
        if (
          point.slope > args.maxSlope ||
          (args.minSlope !== undefined && point.slope < args.minSlope)
        ) {
          rejected.slope++;
          return false;
        }
        if (
          args.textures &&
          !args.textures.some((t) =>
            point.textures?.some((v) => v.id === t.id && v.weight >= t.minWeight),
          )
        ) {
          rejected.texture++;
          return false;
        }
        p.z = point.height + args.heightOffset;
        return true;
      },
    },
  );
  const random = seededRandom(args.seed ^ 0x51c2),
    totalWeight = choices.reduce((n, c) => n + c.weight, 0);
  const additions: PlacementMutation[] = positions.map((position) => {
    const roll = random() * totalWeight;
    let sum = 0;
    let choice = choices[choices.length - 1]!;
    for (const candidate of choices) {
      sum += candidate.weight;
      if (roll < sum) {
        choice = candidate;
        break;
      }
    }
    const scale = args.scaleRange.min + random() * (args.scaleRange.max - args.scaleRange.min);
    return {
      op: "add",
      object: {
        kind: "Doodad",
        catalogId: choice.resolved.id,
        sourceKey: choice.resolved.key,
        position,
        rotation:
          args.rotationRange.min + random() * (args.rotationRange.max - args.rotationRange.min),
        scale: { x: scale, y: scale, z: scale },
        flags: { HeightAbsolute: "1" },
      },
    };
  });
  const operations: PlacementMutation[] = [
    ...args.replaceObjectIds.map((objectId) => ({ op: "remove" as const, objectId })),
    ...additions,
  ];
  const plan = await services.remember({
    request: {
      type: "scatterDoodads",
      ...args,
      candidates: choices.map((c) => c.resolved.key),
      terrainHashes: surface.sourceSha256,
      terrainDiskHashes: surface.diskSha256,
    },
    objectFile: args.objectFile,
    componentListFile: args.componentListFile,
    operations,
    candidates,
    seed: args.seed,
    minimumDistance: args.minimumDistance,
    bounds: surface.bounds,
    evidence: ["OBSERVED_CATALOG_XML", "INFERRED"],
    warnings: [
      "Ground height, slope, palette and rectangular water are diagnostics; native pathing/model footprints and runtime collisions remain unverified.",
      "Doodads use the observed HeightAbsolute=1 flag and sampled world Z.",
    ],
  });
  if (!plan.applied && plan.sourceSha256[raw.file] !== textHash(raw.text))
    throw new Error("OBJECTS_CHANGED_DURING_PLANNING");
  Object.assign(plan.sourceSha256, surface.sourceSha256);
  Object.assign(plan.diskSha256, surface.diskSha256);
  return {
    plan,
    summary: {
      objects: positions.length,
      surfaceCandidatesChecked: attempts,
      rejected,
      seed: args.seed,
      minimumDistance: args.minimumDistance,
      avoidExisting: args.avoidExisting,
      waterCoverage: surface.waterCoverageKnown
        ? "decoded rectangular entries"
        : "unavailable; filter explicitly disabled",
      collision: "UNAVAILABLE",
    },
  };
}
