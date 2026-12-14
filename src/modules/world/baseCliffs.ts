export { campaignBaseSites, automaticBaseRamp } from "./baseRamps.js";
import { campaignBaseSites } from "./baseRamps.js";
export { baseCliffPolicy } from "./baseCliffsInputs.js";

import { areaDistance } from "../../core/geometry.js";
import { CLIFF_CELL_RAMP, CLIFF_CELL_WALL, parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import type { TerrainState } from "../terrain/operations.js";

import type { WorldLayout, WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

export function describeBaseCliffs(spec: WorldSpec, layout: WorldLayout, structures: Structures,
  state: TerrainState, revision: string, units: { kind: string; id: string; x: number; y: number }[]) {
  const policy = spec.architecture?.baseCliffs;
  const sites = campaignBaseSites(spec.architecture);
  const native = parseTerrainXml(state.descriptor.source);
  const nativeSets = native.cliffSets ?? [];
  const columns = Math.floor((state.descriptor.width - 1) / 2);
  const tiles = (native.cliffCells ?? []).filter(cell => cell.flags & (CLIFF_CELL_WALL | CLIFF_CELL_RAMP)).map(cell => ({
    set: nativeSets[cell.cliffSetIndex] ?? null, x: (cell.index % columns) * 2 + 1,
    y: Math.floor(cell.index / columns) * 2 + 1, ramp: Boolean(cell.flags & CLIFF_CELL_RAMP),
  }));
  const contourRows = structures.contours.map(({ id, zone, cliff, cliffLevel, area, material, purpose, terrace }) => ({
    id, zone, material, purpose, use: cliffLevel === undefined ? "surface-only" : "landscape", level: cliffLevel ?? null,
    ...(terrace && { terrace }),
    requestedType: cliff ?? null, nativeTypes: cliffLevel === undefined ? [] : [...new Set(tiles.filter(tile =>
      areaDistance(area, tile) >= -1).map(tile => tile.set))].filter(Boolean), polygon: area.points,
  }));
  const terraces = structures.facility.terraces.map(terrace => {
    const footprint = terrace.footprint ?? terrace.area;
    const servedSites = [terrace.zone, ...(terrace.sharedBaseSites ?? [])].filter(site =>
      sites.get(site)?.every(base => areaDistance(footprint, base.at) >= base.radius));
    return { id: terrace.id, zone: terrace.zone, use: servedSites.length ? "base" : terrace.stairs.length ? "facility" : "scenic",
      servedSites, level: terrace.level, requestedType: terrace.cliff ?? null, footprint, ramps: terrace.stairs.map(({ center, side }) => ({ center, side })),
      nativeTypes: [...new Set(tiles.filter(tile => Math.abs(areaDistance(footprint, tile)) < 3).map(tile => tile.set))].filter(Boolean) };
  });
  const zoneDecisions = layout.zones.map(zone => {
    const requested = policy?.sites[zone.id];
    const halls = sites.get(zone.id) ?? [];
    const plateau = terraces.find(row => row.servedSites.includes(zone.id));
    const townHalls = halls.map(hall => {
      const built = units.filter(unit => unit.kind === "Unit" && unit.id === hall.catalogId &&
        (!plateau || areaDistance(plateau.footprint, unit) >= 0))
        .sort((a, b) => Math.hypot(a.x - hall.at.x, a.y - hall.at.y) - Math.hypot(b.x - hall.at.x, b.y - hall.at.y))[0];
      const measured = built && Math.hypot(built.x - hall.at.x, built.y - hall.at.y) <= (plateau ? 16 : 8) ? built : undefined;
      return { id: hall.catalogId, plannedAt: hall.at, placedAt: measured ? { x: measured.x, y: measured.y } : null,
        level: measured ? state.heights.sample(measured).mask & 255 : null };
    });
    if (policy && halls.length && requested?.mode !== "flat" && !plateau)
      throw Error("WORLD_BASE_CLIFF_NOT_RESERVED: " + zone.id);
    if (policy && plateau && units.length && townHalls.some(hall => hall.level !== plateau.level))
      throw Error("WORLD_BASE_CLIFF_HALL_OFF_TERRACE: " + zone.id);
    return { zone: zone.id, baseCliff: plateau?.id ?? null,
      mode: !halls.length ? "no-base" : plateau ? "raised" : "flat",
      reason: requested?.reason ?? (!halls.length ? "В зоне нет штаба терранов." : plateau ?
        "Штаб и его рабочая площадка используют один доступный ярус." : "Для штаба не задан отдельный уступ."),
      townHalls };
  });
  return { archiveSha256: revision, seed: spec.seed, coordinates: { origin: "south-west", nativeCellSize: 2 },
    zoneDecisions, terraces, contours: contourRows,
    nativeTypes: nativeSets.map(id => ({ id, cliffCells: tiles.filter(tile => tile.set === id && !tile.ramp).length,
      rampCells: tiles.filter(tile => tile.set === id && tile.ramp).length,
      cells: tiles.filter(tile => tile.set === id).map(({ x, y, ramp }) => ({ x: x - 1, y: y - 1,
        kind: ramp ? "ramp" : "wall", levels: [state.heights.mask(x - 1, y - 1) & 255,
          state.heights.mask(x + 1, y - 1) & 255, state.heights.mask(x + 1, y + 1) & 255,
          state.heights.mask(x - 1, y + 1) & 255] })) })) };
}
