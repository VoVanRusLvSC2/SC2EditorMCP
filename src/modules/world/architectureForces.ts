import { areaDistance, polylineDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { facilitySpaceDistance, facilityTerraceBlocks, onFacilityStair, perimeterBlocks } from "./facility.js";
import { insidePlayableBounds, routeEdgeDistance, seedFor, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";
import { resolveOperationalCourts } from "./operationalCourts.js";
import { fitResourceLine } from "./resourceLines.js";

type Force = Point2 & {
  site: string;
  group: string;
  catalogId: string;
  owner: number;
  radius: number;
  stationary: boolean;
  rotation?: number;
};

/** Place the same authored squads for planning and native compilation. */
export function placeArchitectureForces(spec: WorldSpec, layout: WorldLayout, structures: Structures, state: TerrainState) {
  const architecture = layout.architecture;
  const courts = resolveOperationalCourts(architecture, structures);
  const approaches = courts.flatMap(court => court.approaches);
  const inApproach = (at: Point2, radius: number) => approaches.some(approach =>
    polylineDistance(at, approach.points) < approach.width / 2 + radius);
  const units: Force[] = (architecture?.forces ?? []).map(({ at, ...force }) => {
    if (!insidePlayableBounds(spec.playableBounds, at) || (state.visibility?.raw(Math.floor(at.x), Math.floor(at.y)) ?? 0) & 5)
      throw Error("WORLD_ARCHITECTURE_FORCE_ON_BLOCKED_TERRAIN: " + force.catalogId + " " + at.x + "," + at.y);
    if (inApproach(at, .65)) throw Error("WORLD_FORCE_ON_COURT_APPROACH: " + force.catalogId + " " + at.x + "," + at.y);
    return { ...force, ...at, group: force.site, radius: .65, stationary: false };
  });
  if (!architecture?.forceGroups) return units;
  const playable = spec.playableBounds ?? { left: 0, bottom: 0, right: spec.width, top: spec.height };
  const walls = structures.edges.filter(edge => edge.blocking);
  // Fit assigned groups first so flexible groups cannot fill a named pad.
  const groups = [...architecture.forceGroups].sort((a, b) =>
    Number(!!(b.space || b.station)) - Number(!!(a.space || a.station)));
  const resourceSites = new Set(groups.filter(group => group.resourceLine).map(group => group.site));
  const areas = groups.map(group => {
    const space = group.space ? structures.facility.spaces.find(part =>
      part.id === group.space && part.zone === group.site) : undefined;
    if (group.space && !space) throw Error(`WORLD_ARCHITECTURE_UNKNOWN_FORCE_SPACE: ${group.site}/${group.space}`);
    const court = group.station && courts.find(item => item.stations.some(station => station.id === group.station));
    const station = court && court.stations.find(item => item.id === group.station);
    const { x, y, radius } = group.position;
    const seed = seedFor(spec.seed, "forces/" + group.id);
    const candidates: { at: Point2; rank: number }[] = [];
    const slack = resourceSites.has(group.site) && !group.space && !group.station && group.role === "checkpoint" ? 3 : 0;
    for (let py = Math.ceil(y - radius - slack) + .5; py < y + radius + slack; py++)
      for (let px = Math.ceil(x - radius - slack) + .5; px < x + radius + slack; px++) {
        const distance = Math.hypot(px - x, py - y);
        if (distance <= radius + slack) candidates.push({
          at: { x: px, y: py },
          rank: distance + valueNoise(px / 3, py / 3, seed) * 2.2 + (distance > radius ? 5 : 0),
        });
      }
    candidates.sort((a, b) => a.rank - b.rank);
    return { group, space, court, station, candidates, members: [...group.members].sort((a, b) => b.radius - a.radius) };
  });
  // Anchored buildings reserve their exact footprints before the mobile or unanchored groups fit.
  const flexibleOrder = [...areas].sort((a, b) => Number(!!b.group.resourceLine) - Number(!!a.group.resourceLine));
  for (const fixed of [true, false]) for (const { group, space, court, station, candidates, members } of fixed ? areas : flexibleOrder) {
    const allowed = (at: Point2, margin: number, stationary: boolean) => {
      const offsets = [{ x: 0, y: 0 }, { x: margin, y: 0 }, { x: 0, y: margin },
        { x: -margin, y: 0 }, { x: 0, y: -margin }];
      if (inApproach(at, margin) || (court && station &&
          (Math.hypot(at.x - station.area.x, at.y - station.area.y) > station.area.radius - margin ||
            areaDistance(court.area, at) < margin))) return false;
      if (space && (facilitySpaceDistance(space, at) < margin ||
          (stationary && space.aisles?.some(aisle =>
            segmentDistance(at, aisle.from, aisle.to) < margin + aisle.width / 2))))
        return false;
      if (at.x - margin <= playable.left || at.x + margin >= playable.right ||
          at.y - margin <= playable.bottom || at.y + margin >= playable.top ||
          units.some(other => Math.hypot(at.x - other.x, at.y - other.y) < margin + other.radius + .08 +
            (stationary && other.stationary && other.group === group.id ? group.buildingGap ?? 0 : 0)) ||
          walls.some(edge => segmentDistance(at, edge.from, edge.to) < margin + edge.depth / 2 + .25) ||
          structures.perimeter.some(edge => perimeterBlocks(edge, at, margin + .2)) ||
          structures.facility.terraces.some(terrace => facilityTerraceBlocks(terrace, at) ||
            (stationary && terrace.accessProfiles && terrace.stairs.some(stair => onFacilityStair(stair, at, margin)))) ||
          layout.routes.some(route => routeEdgeDistance(at, route) <
            (stationary ? margin + .8 : group.role === "checkpoint" ? -1.05 : margin - .7)))
        return false;
      const plane = state.heights.sample(at);
      if (!Number.isFinite(plane.height) || plane.slope > (stationary ? .25 : .45)) return false;
      return offsets.every(offset => {
        const p = { x: at.x + offset.x, y: at.y + offset.y };
        const flags = state.visibility?.raw(Math.floor(p.x), Math.floor(p.y)) ?? 0;
        return !(flags & 5) && Math.abs(state.heights.sample(p).height - plane.height) < (stationary ? .5 : .8);
      });
};
    if (group.resourceLine) {
      if (fixed) continue;
      const hall = units.find(unit => unit.site === group.site && /^(CommandCenter|OrbitalCommand|PlanetaryFortress)$/.test(unit.catalogId));
      if (!hall) throw Error(`WORLD_RESOURCE_LINE_NO_BASE: ${group.id}`);
      const tier = (at: Point2) => state.heights.sample(at).mask & 255;
      const line = fitResourceLine(group.position, hall, members, (at, front) =>
        allowed(at, at.radius, true) && Math.hypot(at.x - group.position.x, at.y - group.position.y) <= group.position.radius + 3 &&
        insidePlayableBounds(spec.playableBounds, front) && tier(at) === tier(front) &&
        !((state.visibility?.raw(Math.floor(front.x), Math.floor(front.y)) ?? 0) & 5), tier);
      if (!line) throw Error(`WORLD_RESOURCE_LINE_FIT: ${group.id}`);
      units.push(...line.map(slot => ({ ...slot, site: group.site, group: group.id, owner: group.owner, stationary: true })));
      continue;
    }
    for (const member of members.filter(item => Boolean(item.plots) === fixed)) {
      const { radius: margin, catalogId, stationary, plots, facingDegrees } = member;
      for (let index = 0; index < member.count; index++) {
        const plot = plots?.[index];
        const at = plot ? (allowed(plot, margin, stationary) ? plot : undefined) : candidates.find(({ at }) => allowed(at, margin, stationary))?.at;
        if (!at) throw Error(`WORLD_ARCHITECTURE_FORCE_FIT: ${group.id}/${catalogId} ${index + 1}/${member.count}` +
          (plot ? ` at ${plot.x},${plot.y}` : ""));
        units.push({ ...at, site: group.site, group: group.id, owner: group.owner, catalogId, radius: margin, stationary,
          ...(facingDegrees !== undefined && { rotation: facingDegrees * Math.PI / 180 }) });
      }
    }
  }
  return units;
}
