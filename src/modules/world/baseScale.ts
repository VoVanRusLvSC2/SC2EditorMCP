import { areaDistance } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

type Placement = Point2 & { owner?: number };
const tenth = (value: number) => Math.round(value * 10) / 10;

export function measureBaseScale(points: Point2[], center: Point2, units: Placement[]) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const polygon = { type: "polygon" as const, points };
  const area = Math.abs(points.reduce((sum, p, i) => {
    const next = points[(i + 1) % points.length];
    return sum + p.x * next.y - p.y * next.x;
  }, 0)) / 2;
  const distances = units.map(p => Math.hypot(p.x - center.x, p.y - center.y));
  const count = (radius: number) => distances.filter(distance => distance <= radius).length;
  return {
    area: tenth(area), width: tenth(Math.max(...xs) - Math.min(...xs)), height: tenth(Math.max(...ys) - Math.min(...ys)),
    unitsInside: units.filter(p => areaDistance(polygon, p) >= 0).length,
    within6: count(6), within10: count(10), within15: count(15), within20: count(20),
  };
}

export function auditBaseScale(spec: WorldSpec, layout: WorldLayout, structures: Pick<Structures, "contours">,
  units: Placement[]) {
  const result = [];
  let previous: Point2 | undefined;
  for (const stop of spec.architecture?.firstLook?.stops ?? []) {
    if (stop.kind !== "base" && stop.kind !== "assault") continue;
    const center = layout.zones.find(zone => zone.id === stop.site)!.center;
    const distance = stop.kind === "assault" && previous ?
      tenth(Math.hypot(center.x - previous.x, center.y - previous.y)) : undefined;
    if (stop.kind === "assault") previous = center;
    const target = stop.scaleTarget;
    if (!target) continue;
    const contour = structures.contours.find(item => item.id === stop.footprint)!;
    const garrisonCenter = target.garrison.center ?? center;
    if (areaDistance(contour.area, garrisonCenter) < 0 && target.garrison.center)
      throw Error("WORLD_GARRISON_CENTER_OUTSIDE_YARD: " + stop.site);
    const measured = measureBaseScale(contour.points, garrisonCenter, units.filter(unit => unit.owner === target.garrison.owner));
    const range = target.previousAssaultDistance;
    const checks = {
      area: measured.area >= target.minimumArea,
      width: measured.width >= target.minimumWidth,
      height: measured.height >= target.minimumHeight,
      within6: measured.within6 >= target.garrison.within6,
      within10: measured.within10 >= target.garrison.within10,
      within20: measured.within20 >= target.garrison.within20,
      ...(range && { previousAssaultDistance: distance !== undefined && distance >= range[0] && distance <= range[1] }),
    };
    result.push({ site: stop.site, title: stop.title, center, garrisonCenter, target,
      measured: { ...measured, previousAssaultDistance: distance }, checks });
  }
  const failures = result.flatMap(base => Object.entries(base.checks).filter(([, passed]) => !passed)
    .map(([check]) => ({ site: base.site, check, measured: base.measured })));
  if (failures.length) throw Error("WORLD_ARCHITECTURE_BASE_SCALE: " + JSON.stringify(failures));
  return result;
}
