import { areaDistance } from "../../core/geometry.js";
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
  access?: Point2[];
  stepAllowed?: (a:Point2,b:Point2)=>boolean;
};

// Only count contiguous space shared by all authored entrance endpoints.
// Sparse half-tile indices also support clipped and concave court footprints.
export function connectedCourtFloor(points:Point2[],spacing:number,access:Point2[],
  stepAllowed?:(a:Point2,b:Point2)=>boolean) {
  const keys=new Map<number,Point2>();
  const stride=65536;
  for(const p of points)keys.set(Math.round(p.y/spacing-.5)*stride+Math.round(p.x/spacing-.5),p);
  let largest=0,usable=0,components=0;
  for(const [seed,start] of keys){
    components++;
    let count=0;
    const queue:[number,Point2][]=[[seed,start]];
    keys.delete(seed);
    const reached=new Set<number>();
    while(queue.length){
      const [index,at]=queue.pop()!;
      count++;
      for(const [j,end] of access.entries())
        if(!reached.has(j)&&Math.hypot(end.x-at.x,end.y-at.y)<=1)reached.add(j);
      for(const n of [index-1,index+1,index-stride,index+stride]){
        const next=keys.get(n);
        if(!next||(stepAllowed&&!stepAllowed(at,next)))continue;
        keys.delete(n);
        queue.push([n,next]);
      }
    }
    largest=Math.max(largest,count);
    if(reached.size===access.length)usable=Math.max(usable,count);
  }
  return {components,largest,usable,isolated:points.length-usable};
}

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
      if(floor.access && connectedCourtFloor(points,floor.spacing,floor.access,floor.stepAllowed).usable<floor.minimumCells)return false;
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
