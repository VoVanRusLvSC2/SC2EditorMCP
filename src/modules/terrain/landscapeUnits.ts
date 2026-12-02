import type * as z from "zod/v4";
import { checkGroupClearance } from "../placement/groupClearance.js";
import type { MeasuredSurface } from "../placement/measuredGroups.js";
import type { ExclusionZone, LocationRoute } from "../placement/types.js";
import type { TerrainArea } from "./types.js";
import type { landscapeUnitSchema } from "./landscapeOwnership.js";

export type LandscapeUnit = z.output<typeof landscapeUnitSchema>;

export function verifyLandscapeUnit(
  unit: LandscapeUnit,
  surface: MeasuredSurface,
  area: TerrainArea,
  routes: LocationRoute[],
  exclusions: ExclusionZone[],
  maxSlope = 0.5,
) {
  const { position, clearance } = unit;
  const { x, y } = position;
  const corners = [-clearance, clearance].flatMap((dy) =>
    [-clearance, clearance].map((dx) => ({ x: x + dx, y: y + dy })),
  );
  const reservation = checkGroupClearance({ position, corners }, area, routes, exclusions);
  if (!surface.waterCoverageKnown) throw Error("LANDSCAPE_WATER_COVERAGE_UNAVAILABLE");
  for (const point of [position, ...corners]) {
    const sample = surface.sampleGround(point);
    if (!Number.isFinite(sample.height) || !sample.mask || sample.hidden ||
        sample.protected || sample.water?.length || sample.slope > maxSlope)
      throw Error("LANDSCAPE_UNIT_UNSUITABLE_GROUND: " + unit.slot);
  }
  return reservation;
}
