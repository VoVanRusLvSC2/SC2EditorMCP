import * as z from "zod/v4";
import { readDocumentInfo } from "../document/codecs/metadata.js";
import { MapInfoDocument } from "../map/mapInfo.js";
import { PlacementDocument } from "../placement/document.js";
import { corridorWithinArea, polylineDistance } from "../terrain/geometry.js";
import { landscapeUnitSchema, landscapeZoneSchema } from "../terrain/landscapeOwnership.js";
import { nativeTopologyIntentSchema } from "../terrain/schemas.js";
import type { Point2 } from "../terrain/types.js";
import type { TerrainWorkspace } from "../terrain/workspace.js";
import { intentSeed } from "./intent.js";
import { shapeCentralRoad } from "./centralRoad.js";

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const protectedObject = z.object({
  id: z.number().int().positive(),
  radius: z.number().positive().max(64),
}).strict();

export const currentRouteSchema = z.object({
  zone: landscapeZoneSchema.shape.id,
  points: z.array(point).min(2).max(32),
  width: z.number().min(3).max(12).default(5),
  texture: z.string().min(1).max(128),
  seed: intentSeed,
  protect: z.array(protectedObject).max(30).default([]),
  expectedRequestHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  outpost: z.object({
    plateau: nativeTopologyIntentSchema.shape.cliffs.unwrap().element,
    ramp: nativeTopologyIntentSchema.shape.ramps.unwrap().element,
    defenders: z.array(landscapeUnitSchema).min(1).max(32),
  }).strict().optional(),
}).strict();

type Route = z.output<typeof currentRouteSchema>;

function routeObstacles(request: Route, document: PlacementDocument) {
  const objects = document.list();
  return request.protect.map(({ id, radius }) => {
    const matches = objects.filter((object) => object.id === id);
    const [rawX, rawY] = matches[0]?.position?.split(",") ?? [];
    const x = Number(rawX?.trim() || NaN), y = Number(rawY?.trim() || NaN);
    if (matches.length !== 1 || !Number.isFinite(x) || !Number.isFinite(y))
      throw Error("WORLD_ROUTE_PROTECTED_OBJECT_UNAVAILABLE: " + id);
    return { id, x, y, radius };
  });
}

/** Build an owned route plan from the saved components of the target map. */
export function planCurrentRoute(terrain: TerrainWorkspace, request: Route) {
  const workspace = terrain.workspace;
  return workspace.withReadSet(async () => {
    const [mapInfo, documentInfo, objects, surface] = await Promise.all([
      workspace.readBinaryDependency(workspace.resolveUserPath("MapInfo")),
      workspace.readBinaryDependency(workspace.resolveUserPath("DocumentInfo")),
      workspace.readRaw("Objects"),
      terrain.state(),
    ]);
    const map = new MapInfoDocument(mapInfo);
    const dependencies = readDocumentInfo(documentInfo).dependencies;
    const descriptor = surface.descriptor;
    if (
      descriptor.width !== map.width + 1 || descriptor.height !== map.height + 1 ||
      descriptor.offset[0] !== 0 || descriptor.offset[1] !== 0 ||
      descriptor.scale[0] !== 1 || descriptor.scale[1] !== 1
    ) throw Error("WORLD_ROUTE_TERRAIN_GRID_MISMATCH");
    if (!descriptor.textures.some(({ id }) => id === request.texture))
      throw Error("WORLD_ROUTE_TEXTURE_NOT_IN_MAP_PALETTE: " + request.texture);

    const { left, bottom, right, top } = map.playableBounds;
    const playable = {
      type: "rectangle" as const, minX: left, minY: bottom, maxX: right, maxY: top,
    };
    if (request.points.some((p, i, points) => i > 0 &&
      Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) < 0.25))
      throw Error("WORLD_ROUTE_ADJACENT_POINTS_TOO_CLOSE");

    const obstacles = routeObstacles(
      request, objects.exists ? new PlacementDocument(objects.text) : PlacementDocument.create(),
    );
    const protectedAreas = obstacles.map(({ x, y, radius }) => ({
      type: "circle" as const, center: { x, y }, radius,
    }));
    const clears = (points: Point2[]) =>
      corridorWithinArea(playable, points, request.width) &&
      obstacles.every((obstacle) =>
        polylineDistance(obstacle, points) > obstacle.radius + request.width / 2,
      );
    const outpost = request.outpost;
    const shapeObstacles = outpost
      ? [...obstacles, { ...outpost.ramp.center, radius: 5 }]
      : obstacles;
    const shaped = shapeCentralRoad(request, [], map.width, map.height, shapeObstacles, request.seed);
    const points = clears(shaped.points) ? shaped.points : request.points;
    if (!clears(points)) throw Error("WORLD_ROUTE_CONFLICT: the swept road crosses a protected area or playable edge");

    const margin = request.width / 2 + 1;
    const area = {
      type: "rectangle" as const,
      minX: Math.max(left, Math.min(...points.map((p) => p.x)) - margin),
      minY: Math.max(bottom, Math.min(...points.map((p) => p.y)) - margin),
      maxX: Math.min(right, Math.max(...points.map((p) => p.x)) + margin),
      maxY: Math.min(top, Math.max(...points.map((p) => p.y)) + margin),
      z: 0,
    };
    if (outpost) {
      const { plateau: { area: plateau, level }, ramp, defenders } = outpost;
      if (level !== ramp.lowerLevel + 1)
        throw Error("WORLD_OUTPOST_RAMP_LEVEL_MISMATCH");
      if (polylineDistance(ramp.center, points) > 0.5)
        throw Error("WORLD_OUTPOST_ROAD_MISSES_RAMP");
      for (const { position: { x, y }, clearance, slot } of defenders) {
        if (x - clearance < plateau.minX || x + clearance > plateau.maxX ||
            y - clearance < plateau.minY || y + clearance > plateau.maxY)
          throw Error("WORLD_OUTPOST_DEFENDER_OUTSIDE_PLATEAU: " + slot);
      }
      const halo = {
        minX: Math.min(plateau.minX - 4, ramp.center.x - 5),
        minY: Math.min(plateau.minY - 4, ramp.center.y - 5),
        maxX: Math.max(plateau.maxX + 4, ramp.center.x + 5),
        maxY: Math.max(plateau.maxY + 4, ramp.center.y + 5),
      };
      if (halo.minX < left || halo.minY < bottom || halo.maxX > right || halo.maxY > top)
        throw Error("WORLD_OUTPOST_OUTSIDE_PLAYABLE_AREA");
      area.minX = Math.min(area.minX, halo.minX);
      area.minY = Math.min(area.minY, halo.minY);
      area.maxX = Math.max(area.maxX, halo.maxX);
      area.maxY = Math.max(area.maxY, halo.maxY);
    }
    const route = { points, width: request.width, texture: request.texture, flatten: false, edgeBlend: 1 };
    const plan = await terrain.ownedLandscape({ zones: [{
      id: request.zone,
      purpose: outpost ? "Route and defended outpost on the current map" : "Route through the current map",
      config: {
        locationType: "custom", area, objectCount: 0, seed: request.seed,
        ...(outpost ? { units: outpost.defenders, exclusionZones: protectedAreas } : {}),
        terrain: {
          style: "city", heightMode: "preserve", textureMode: "preserve",
          protectedAreas, routes: [route],
          ...(outpost ? { topology: { cliffs: [outpost.plateau], ramps: [outpost.ramp] } } : {}),
        },
      },
    }] }, new Map([[request.zone, request.expectedRequestHash ?? null]]));
    return { ...plan, route, ...(outpost ? { outpost } : {}), playableBounds: map.playableBounds, dependencies, protectedObjects: obstacles };
  });
}
