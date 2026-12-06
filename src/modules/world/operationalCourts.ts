import { areaDistance } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import type { ResolvedArchitecture } from "./missionArchitecture.js";
import type { Structures } from "./structures.js";

type CourtUnit = Point2 & { owner?: number; id: string };

export function resolveOperationalCourts(architecture: ResolvedArchitecture | undefined, structures: Pick<Structures, "contours">) {
  return (architecture?.courts ?? []).map(court => {
    const footprint = structures.contours.find(contour => contour.id === court.footprint)!.area;
    for (const approach of court.approaches) {
      if (areaDistance(footprint, approach.points.at(-1)!) <= 0 ||
          areaDistance(footprint, approach.points[0]) >= 0)
        throw Error(`WORLD_COURT_APPROACH_ENDPOINTS: ${court.id}/${approach.id}`);
    }
    for (const station of court.stations)
      if (areaDistance(footprint, station.area) < 0)
        throw Error(`WORLD_COURT_STATION_OUTSIDE: ${court.id}/${station.id}`);
    return { ...court, area: footprint };
  });
}

export type OperationalCourts = ReturnType<typeof resolveOperationalCourts>;

/** Reuse the scenery exclusion format for a continuous authored service lane. */
export function reserveCourtApproaches(courts: OperationalCourts) {
  return courts.flatMap(court => court.approaches.flatMap(({ points, width }) =>
    points.slice(1).flatMap((to, i) => {
      const from = points[i];
      const steps = Math.ceil(2 * Math.hypot(to.x - from.x, to.y - from.y));
      return Array.from({ length: steps + 1 }, (_, step) => ({
        x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps,
        radius: width / 2, passage: true as const,
      }));
    })));
}

export type CourtFloor = {
  area: OperationalCourts[number]["area"];
  points: Point2[];
  spacing: number;
  minimumCells: number;
};

type DecorFootprint = Point2 & { radius: number };
export type FitCourtDecor = (footprints: readonly DecorFootprint[]) => boolean;

export function protectCourtFloors(floors: CourtFloor[]): FitCourtDecor {
  const remaining = floors.map(floor => ({ ...floor }));
  return footprints => {
    const changes: { floor: CourtFloor; points: Point2[] }[] = [];
    for (const floor of remaining) {
      // Include a half-cell diagonal because model footprints are rasterized onto the movement grid.
      const nearby = footprints.map(prop => ({ ...prop, reach: prop.radius + .45 + floor.spacing / Math.SQRT2 }))
        .filter(prop => areaDistance(floor.area, prop) >= -prop.reach);
      if (!nearby.length) continue;
      const points = floor.points.filter(point => nearby.every(prop =>
        Math.hypot(prop.x - point.x, prop.y - point.y) >= prop.reach));
      if (points.length < floor.minimumCells) return false;
      changes.push({ floor, points });
    }
    for (const { floor, points } of changes) floor.points = points;
    return true;
  };
}

export function courtStationInventory(court: OperationalCourts[number], units: CourtUnit[]) {
  return court.stations.map(({ area, id, catalogIds, owner, minimum }) => {
    const placements = units.filter(unit => unit.owner === owner && catalogIds.includes(unit.id) &&
      Math.hypot(unit.x - area.x, unit.y - area.y) <= area.radius && areaDistance(court.area, unit) >= 0);
    return { id, owner, minimum, placements, passed: placements.length >= minimum };
  });
}
