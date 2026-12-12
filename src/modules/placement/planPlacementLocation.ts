import type { BrowseSearchResult } from "../browse/types.js";
import { PlacementDocument } from "./document.js";
import { planPositions, seededRandom, placementAreaBounds, scatterClusters } from "./planner.js";
import type {
  ExclusionZone,
  LocationType,
  PlacementArea,
  PlacementBounds,
  PlacementMutation,
  Position3,
} from "./types.js";
import { textHash, uniqueStrings, areaMeasure, LOCATION_TERMS } from "./placementSupport.js";
import type { PlacementWorkspace } from "./workspace.js";
export type PlanPlacementLocationRequest = {
  locationType: LocationType;
  candidateIds?: string[];
  queries?: string[];
  area: PlacementArea;
  objectCount?: number;
  objectBudget?: number;
  density?: number;
  seed?: number;
  minimumDistance?: number;
  clusterCount?: number;
  clusterRadius?: number;
  clusterSeparation?: number;
  scaleRange?: { min: number; max: number };
  rotationRange?: { min: number; max: number };
  exclusionZones?: ExclusionZone[];
  reservedCorridors?: Array<{ points: Array<{ x: number; y: number }>; width: number }>;
  candidateOverrides?: string[];
  excludedObjects?: string[];
  dependency?: string;
  objectFile?: string;
  componentListFile?: string;
  bounds?: PlacementBounds;
  landmarkCount?: number;
  includeUnits?: boolean;
};

interface PlanPlacementLocationServices {
  resolvePlaceable: PlacementWorkspace["resolvePlaceable"];
  browse: PlacementWorkspace["browse"];
  remember: PlacementWorkspace["remember"];
}
export async function planPlacementLocation(
  services: PlanPlacementLocationServices,
  args: PlanPlacementLocationRequest,
  foundation?: PlacementDocument,
) {
  if (args.includeUnits)
    throw new Error(
      "createLocation includeUnits is not enabled in this evidence tier; add units explicitly with placement.addUnit",
    );
  const queries = [
    ...(args.queries ?? []),
    ...LOCATION_TERMS[args.locationType],
    ...(args.candidateOverrides ?? []),
  ];
  if (!queries.length && !args.candidateIds?.length)
    throw new Error("custom location requires queries or candidateOverrides");
  const excluded = new Set((args.excludedObjects ?? []).map((value) => value.toLowerCase()));
  const candidateMap = new Map<string, BrowseSearchResult>();
  const searches: Array<{ query: string; total: number; accepted: number }> = [];
  if (args.candidateIds?.length) {
    if (args.queries?.length || args.candidateOverrides?.length)
      throw Error(
        "LOCATION_CANDIDATE_SELECTION_CONFLICT: use exact candidateIds or query selection",
      );
    for (const id of uniqueStrings(args.candidateIds)) {
      const resolved = await services.resolvePlaceable("Doodad", { id, catalogType: "Actor" });
      if (excluded.has(id.toLowerCase())) continue;
      const candidate = (
        await services.browse.search({
          ids: [id],
          catalogType: "Actor",
          dependency: resolved.dependency,
          limit: 40,
        })
      ).results.find((c) => c.key === resolved.key);
      if (!candidate) throw Error("LOCATION_EXACT_CANDIDATE_NOT_INDEXED: " + id);
      candidateMap.set(candidate.key, candidate);
      searches.push({ query: id, total: 1, accepted: 1 });
    }
  }
  for (const query of args.candidateIds?.length ? [] : uniqueStrings(queries)) {
    const result = await services.browse.search({
      query,
      objectKind: "Doodad",
      dependency: args.dependency,
      placeable: true,
      limit: 40,
    });
    let accepted = 0;
    for (const candidate of result.results) {
      if (excluded.has(candidate.id.toLowerCase())) continue;
      if (!["MAP_LOCAL", "AVAILABLE_THROUGH_DEPENDENCY"].includes(candidate.availability)) continue;
      candidateMap.set(candidate.key, candidate);
      accepted++;
    }
    searches.push({ query, total: result.total, accepted });
  }
  const candidates = [...candidateMap.values()].sort(
    (a, b) => b.score - a.score || a.id.localeCompare(b.id),
  );
  if (!candidates.length)
    throw new Error(
      `No dependency-ready placeable Doodads found for ${args.locationType}; searches=${JSON.stringify(searches)}`,
    );
  const objectCount =
    args.objectCount ??
    args.objectBudget ??
    Math.max(1, Math.floor(areaMeasure(args.area) * Math.max(0.001, args.density ?? 0.02)));
  if (!Number.isInteger(objectCount) || objectCount < 1 || objectCount > 5_000)
    throw new Error("createLocation object count must be 1..5000");
  const seed = args.seed ?? 1;
  const random = seededRandom(seed);
  const settlement = ["city", "village", "industrial", "militaryBase"].includes(args.locationType);
  const areaBounds = placementAreaBounds(args.area);
  const centerX = (areaBounds.minX + areaBounds.maxX) / 2;
  const centerY = (areaBounds.minY + areaBounds.maxY) / 2;
  const corridorHalfWidth =
    Math.min(areaBounds.maxX - areaBounds.minX, areaBounds.maxY - areaBounds.minY) * 0.04;
  const reservedPaths: ExclusionZone[] = settlement
    ? [
        {
          type: "rectangle",
          minX: areaBounds.minX,
          maxX: areaBounds.maxX,
          minY: centerY - corridorHalfWidth,
          maxY: centerY + corridorHalfWidth,
        },
        {
          type: "rectangle",
          minX: centerX - corridorHalfWidth,
          maxX: centerX + corridorHalfWidth,
          minY: areaBounds.minY,
          maxY: areaBounds.maxY,
        },
      ]
    : [];
  const exclusionZones = [...(args.exclusionZones ?? []), ...reservedPaths];
  const outsideCorridors = (p: Position3) =>
    (args.reservedCorridors ?? []).every((route) =>
      route.points.slice(1).every((b, i) => {
        const a = route.points[i],
          dx = b.x - a.x,
          dy = b.y - a.y,
          n = dx * dx + dy * dy,
          t = n ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / n)) : 0;
        return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) >= route.width / 2;
      }),
    );
  const clusters = scatterClusters(
    args.area,
    seed,
    args.clusterCount,
    args.clusterRadius,
    exclusionZones,
    outsideCorridors,
    args.clusterSeparation,
  );
  const positions = planPositions(
    args.area.type === "circle"
      ? args.area.center
      : { x: areaBounds.minX, y: areaBounds.minY, z: args.area.z },
    objectCount,
    {
      type: "scatter",
      area: args.area,
      minimumDistance: args.minimumDistance ?? 0,
      seed,
      exclusionZones,
    },
    {
      existingPoints: foundation?.list().flatMap((o) => {
        if (!o.position || !["ObjectDoodad", "ObjectUnit"].includes(o.kind)) return [];
        const [x, y, z] = o.position.split(",").map(Number);
        return [{ x, y, z }];
      }),
      acceptPoint: (p) => outsideCorridors(p) && clusters.accepts(p),
    },
  );
  const scaleMin = args.scaleRange?.min ?? 1;
  const scaleMax = args.scaleRange?.max ?? scaleMin;
  const rotationMin = args.rotationRange?.min ?? 0;
  const rotationMax = args.rotationRange?.max ?? Math.PI * 2;
  if (scaleMin <= 0 || scaleMax < scaleMin) throw new Error("Invalid scaleRange");
  const landmarkCount = Math.max(0, Math.min(args.landmarkCount ?? 0, objectCount));
  const operations: PlacementMutation[] = positions.map((position, index) => {
    const candidate = candidates[Math.floor(random() * candidates.length)]!;
    const scaleValue = scaleMin + random() * (scaleMax - scaleMin);
    const landmarkScale = index < landmarkCount ? scaleValue * 1.25 : scaleValue;
    return {
      op: "add",
      object: {
        kind: "Doodad",
        catalogId: candidate.id,
        sourceKey: candidate.key,
        position,
        rotation: rotationMin + random() * (rotationMax - rotationMin),
        scale: { x: landmarkScale, y: landmarkScale, z: landmarkScale },
      },
    };
  });
  const plan = services.remember({
    request: {
      type: "createLocation",
      ...args,
      ...(foundation ? { foundationHash: textHash(foundation.source) } : {}),
      candidateKeys: candidates.map((entry) => entry.key),
    },
    objectFile: args.objectFile ?? "Objects",
    componentListFile: args.componentListFile ?? "ComponentList.SC2Components",
    operations,
    candidates,
    seed,
    minimumDistance: args.minimumDistance ?? 0,
    evidence: ["PROVEN_BY_REAL_MAP", "OBSERVED_CATALOG_XML"],
    warnings: [
      "This is an object-based location layout. Terrain textures, cliffs, pathing and ground-height sampling are not modified.",
      "Paths and runtime collision are not claimed unless supplied as exclusion zones.",
    ],
    ...(args.bounds ? { bounds: args.bounds } : {}),
  });
  return {
    plan: await plan,
    searches,
    composition: {
      mode: settlement ? "settlement-quadrants-with-reserved-crossroads" : "object-based-location",
      locationType: args.locationType,
      objects: operations.length,
      candidates: candidates.length,
      ...(clusters.centers.length
        ? {
            clustering: {
              count: clusters.centers.length,
              radius: clusters.radius,
              centers: clusters.centers,
              ...(args.clusterSeparation === undefined
                ? {}
                : { minimumCenterDistance: args.clusterSeparation }),
            },
          }
        : {}),
      landmarks: landmarkCount,
      reservedPaths,
      exclusionZones,
      pathingProof: "UNAVAILABLE: corridors constrain object centers, not model footprints",
    },
  };
}
