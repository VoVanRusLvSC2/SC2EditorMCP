import { z } from "zod";
import { areaDistance } from "../terrain/geometry.js";
import { CLIFF_CELL_RAMP, CLIFF_CELL_WALL, parseTerrainXml } from "../terrain/surface/format/terrain-params.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import type { WorldLayout, WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/);
const gridPoint = z.object({ x: z.number().int().min(4).max(252).multipleOf(2),
  y: z.number().int().min(4).max(252).multipleOf(2) }).strict();
const side = z.enum(["south", "east", "north", "west"]);
const reason = z.string().trim().min(12).max(200);
export const baseCliffPolicy = z.object({
  cliff: id.optional(),
  sites: z.record(id, z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("flat"), reason }).strict(),
    z.object({ mode: z.literal("raised"), cliff: id.optional(), floor: id.optional(),
      min: gridPoint, max: gridPoint, outline: z.array(gridPoint).min(4).max(24).optional(),
      ramps: z.array(z.object({ side, at: z.number().int().min(5).max(251) }).strict()).min(1).max(3).optional(),
      reason: reason.optional() }).strict(),
  ])).default({}),
}).strict();

const isTownHall = (id: string) => /^(CommandCenter|OrbitalCommand|PlanetaryFortress)$/.test(id);
export function campaignBaseSites(architecture: WorldSpec["architecture"]) {
  const sites = new Map<string, { at: Point2; radius: number; catalogId: string }[]>();
  const add = (site: string, at: Point2, radius: number, catalogId: string) => {
    const bases = sites.get(site) ?? [];
    if (!sites.has(site)) sites.set(site, bases);
    bases.push({ at, radius, catalogId });
  };
  for (const group of architecture?.forceGroups ?? []) {
    if (group.owner === 0) continue;
    for (const member of group.members.filter(member => isTownHall(member.catalogId)))
      for (const at of member.plots ?? [group.position]) add(group.site, at, member.radius, member.catalogId);
  }
  for (const force of architecture?.forces ?? [])
    if (isTownHall(force.catalogId)) add(force.site, force.at, 2.5, force.catalogId);
  return sites;
}

export function automaticBaseRamp(min: Point2, max: Point2, roads: WorldLayout["routes"], site: string) {
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 };
  const odd = (v: number) => 2 * Math.floor(v / 2) + 1;
  const mouths = [
    { side: "south" as const, at: odd(center.x), x: odd(center.x), y: min.y - 5 },
    { side: "east" as const, at: odd(center.y), x: max.x + 5, y: odd(center.y) },
    { side: "north" as const, at: odd(center.x), x: odd(center.x), y: max.y + 5 },
    { side: "west" as const, at: odd(center.y), x: min.x - 5, y: odd(center.y) },
  ];
  const approaches = roads.filter(road => road.from === site || road.to === site).flatMap(road => road.points);
  if (!approaches.length) throw Error("WORLD_BASE_CLIFF_NO_APPROACH: " + site);
  const distance = (mouth: Point2) => Math.min(...approaches.map(p => Math.hypot(mouth.x - p.x, mouth.y - p.y)));
  const { side: preferred, at } = mouths.sort((a, b) => distance(a) - distance(b))[0];
  return { side: preferred, at };
}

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
