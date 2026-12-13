import { areaDistance, segmentDistance } from "../../core/geometry.js";
import type { TerrainState } from "../terrain/operations.js";
import type { Point2 } from "../terrain/types.js";
import { TERRAIN_CLIFF_HOLE_BIT, TERRAIN_HIDDEN_BIT } from "../../core/formats/terrainVisibility.js";
import { insidePlayableBounds, routeEdgeDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { PortFloor } from "./portLandscape.js";
import { placePortOutpost } from "./portOutposts.js";

type Site = PortFloor["role"] | "lowerFort";
export type PortUnit = Point2 & { catalogId: string; owner: number; radius: number; site: Site | "patrol"; post?: string };
const camp: Partial<Record<Site, { owner: number; buildings: string[]; guards: string[]; minerals?: number }>> = {
  arrival: { owner: 1, buildings: ["CommandCenter", "Barracks", "Factory", "SupplyDepot", "SupplyDepot"],
    guards: ["SCV", "SCV", "SCV", "SCV", "Marine", "Marine", "Marine", "Marine", "Medic"], minerals: 7 },
  customs: { owner: 2, buildings: ["MercenaryFortress", "MissileTurret", "GhostAcademy", "Bunker"],
    guards: ["SiegeTankSieged", "Marauder", "Marine", "Marine", "Medic"] },
  lowerFort: { owner: 2, buildings: ["Factory", "Barracks", "MissileTurret", "SupplyDepot"],
    guards: ["Goliath", "Marine", "Marine", "Marine", "Medic"] },
  exchange: { owner: 3, buildings: ["PlanetaryFortress", "MercCompound", "Factory", "Bunker"],
    guards: ["Diamondback", "Diamondback", "HammerSecurity", "HammerSecurity", "Medic", "SCV"], minerals: 5 },
  mining: { owner: 2, buildings: ["CommandCenter", "Bunker", "MissileTurret"],
    guards: ["SCV", "SCV", "SCV", "Marine", "Marine", "Medic"], minerals: 5 },
  breaking: { owner: 2, buildings: ["Factory", "SupplyDepot"],
    guards: ["Goliath", "Marine", "Marine", "SCV"] },
  pumping: { owner: 2, buildings: ["Bunker", "MissileTurret"],
    guards: ["Firebat", "Marine", "Marine"] },
};
const reinforcements: Partial<Record<Site, readonly string[]>> = {
  arrival: ["SCV", "SCV", "SCV", "SCV", "Marine", "Marine", "Marine", "Marine", "Medic", "Marauder"],
  exchange: ["SCV", "SCV", "HammerSecurity", "HammerSecurity", "HammerSecurity", "Diamondback", "Marine", "Medic"],
  lowerFort: ["Goliath", "Goliath", "Marine", "Marine", "Marine", "Marauder", "Medic"],
  customs: ["Marauder", "Marauder", "Marine", "Marine", "Marine", "SiegeTankSieged", "Medic", "Medic"],
  mining: ["SCV", "SCV", "Marine", "Marine"],
  breaking: ["Goliath", "Marine", "Marine"],
  pumping: ["Firebat", "Marine", "Marine"],
};

// Conservative horizontal reservations for stock Terran buildings and resources.
const halfWidth: Readonly<Record<string, number>> = {
  CommandCenter: 2.65, PlanetaryFortress: 2.7, MercenaryFortress: 3.25, MercCompound: 2.25,
  Barracks: 1.65, Factory: 2.0, GhostAcademy: 1.8, Bunker: 1.45, SupplyDepot: 1.2, MissileTurret: 1.05,
  SiegeTankSieged: 1.2, Goliath: .9, Diamondback: 1, MineralField: 1.05, VespeneGeyser: 1.7,
  SiegeTank: 1.2, SiegeBreaker: 1.22, SiegeBreakerSieged: 1.22, SpartanCompany: 1.05, Vulture: .85,
  ScrapSalvage1x1: .6, ScrapSalvage2x2: 1.05,
};

export function placePortGarrisons(spec: WorldSpec, layout: WorldLayout, terrain: TerrainState): PortUnit[] {
  const garrisons = spec.portLandscape?.garrisons;
  if (!garrisons) return [];
  const placed: PortUnit[] = [];
  for (const floor of layout.portFloors ?? []) {
    const site = floor.role === "customs" && !floor.zone ? "lowerFort" : floor.role;
    if (garrisons.outposts?.some(outpost => outpost.site === site)) continue;
    const outpost = garrisons.profile === "compound" && (site === "mining" || site === "breaking" || site === "pumping");
    const additions = garrisons.reinforced ? reinforcements[site] ?? [] : [];
    if (outpost && !additions.length) continue;
    const group = camp[site];
    if (!group && site !== "scrap") continue;
    const shape = { type: "polygon" as const, points: floor.outline };
    const center = layout.zones.find(zone => zone.id === floor.zone)?.center ?? floor.props[0];
    const machinery = floor.machinery;
    const candidates: Point2[] = [];
    const xs = floor.outline.map(p => p.x), ys = floor.outline.map(p => p.y);
    for (let y = Math.floor(Math.min(...ys)) + .5; y < Math.max(...ys); y++) {
      for (let x = Math.floor(Math.min(...xs)) + .5; x < Math.max(...xs); x++) {
        const p = { x, y };
        if (areaDistance(shape, p) > .6 && insidePlayableBounds(spec.playableBounds, p) &&
            terrain.heights.sample(p).mask % 256 === floor.level &&
            layout.routes.every(route => routeEdgeDistance(p, route) > .6))
          candidates.push(p);
      }
    }

    const workPaths: [Point2, Point2][] = [];
    const place = (catalogId: string, owner: number, anchor: Point2, reserveWorkers = false) => {
      const size = halfWidth[catalogId] ?? .48;
      const radius = size * Math.SQRT2;
      let choice: Point2 | undefined;
      let best = Infinity;
      for (const p of candidates) {
        const distance = Math.hypot(p.x - anchor.x, p.y - anchor.y);
        if (distance >= best || machinery && Math.hypot(p.x - machinery.x, p.y - machinery.y) < 3.35 + radius ||
            reserveWorkers && workPaths.some(([from, to]) => segmentDistance(p, from, to) < radius + .9) ||
            placed.some(unit => Math.hypot(unit.x - p.x, unit.y - p.y) < unit.radius + radius + .18)) continue;
        const z = terrain.heights.sample(p).height;
        const footprint = [-size, 0, size].flatMap(dy => [-size, 0, size].map(dx => ({ x: p.x + dx, y: p.y + dy })));
        if (footprint.some(q => {
          if (areaDistance(shape, q) < .1 || !insidePlayableBounds(spec.playableBounds, q) ||
              layout.routes.some(route => routeEdgeDistance(q, route) < .35)) return true;
          const sample = terrain.heights.sample(q);
          const flags = terrain.visibility?.raw(Math.floor(q.x), Math.floor(q.y)) ?? 0;
          return (sample.mask & 255) !== floor.level || sample.height < 3.28 || Math.abs(sample.height - z) > .65 ||
            (flags & (TERRAIN_HIDDEN_BIT | TERRAIN_CLIFF_HOLE_BIT)) !== 0;
        })) continue;
        choice = p;
        best = distance;
      }
      if (!choice) throw Error(`WORLD_PORT_GARRISON_NO_FIT: ${site}/${catalogId}`);
      placed.push({ ...choice, catalogId, owner, radius, site });
      return choice;
    };

    if (!group) {
      for (const anchor of floor.props) {
        const pile = place("ScrapSalvage2x2", 0, anchor);
        place("ScrapSalvage1x1", 0, { x: pile.x + 2.1, y: pile.y + 1.4 });
      }
      continue;
    }
    if (outpost) {
      for (const [i, catalogId] of additions.entries())
        place(catalogId, group.owner, floor.props[(i + 1) % floor.props.length]);
      continue;
    }

    const headquarters = place(group.buildings[0], group.owner, floor.props[0]);
    if (group.minerals) {
      const angle = Math.atan2(headquarters.y - center.y, headquarters.x - center.x);
      for (let i = 0; i < group.minerals; i++) {
        const a = angle + (i - (group.minerals - 1) / 2) * .32;
        const deposit = place("MineralField", 0, { x: headquarters.x + 7.6 * Math.cos(a),
          y: headquarters.y + 7.6 * Math.sin(a) });
        workPaths.push([headquarters, deposit]);
      }
      const gas = place("VespeneGeyser", 0, { x: headquarters.x + 7.4 * Math.cos(angle + 1.5),
        y: headquarters.y + 7.4 * Math.sin(angle + 1.5) });
      workPaths.push([headquarters, gas]);
    }
    for (const [i, catalogId] of group.buildings.slice(1).entries())
      place(catalogId, group.owner, floor.props[(i + 1) % floor.props.length]);
    for (const [i, catalogId] of group.guards.entries()) {
      const anchor = catalogId === "SCV" ? headquarters : floor.props[(i + 2) % floor.props.length];
      place(catalogId, group.owner, anchor);
    }
    for (const [i, catalogId] of additions.entries())
      place(catalogId, group.owner, floor.props[(i + 3) % floor.props.length], true);
  }
  for (const outpost of garrisons.outposts ?? [])
    placed.push(...placePortOutpost(spec, layout, terrain, outpost, placed));
  for (const patrol of garrisons.patrols ?? [])
    placePortPatrol(spec, layout, terrain, placed, patrol);
  return placed;
}

export type PortPatrol = NonNullable<NonNullable<NonNullable<WorldSpec["portLandscape"]>["garrisons"]>["patrols"]>[number];

export function placePortPatrol(spec: WorldSpec, layout: WorldLayout, terrain: TerrainState, placed: PortUnit[],
  patrol: PortPatrol, blocked?: (point: Point2, radius: number) => boolean) {
  const { id, at, units, side, level } = patrol;
  const owner = side === "player" ? 1 : side === "fort" ? 2 : 3;
  const machinery = (layout.portFloors ?? []).flatMap(floor => floor.machinery ? [floor.machinery] : []);
  const workPaths = placed.flatMap(deposit => {
    if (deposit.owner !== 0 || !["MineralField", "VespeneGeyser"].includes(deposit.catalogId)) return [];
    const base = placed.find(unit => unit.site === deposit.site &&
      ["CommandCenter", "PlanetaryFortress"].includes(unit.catalogId));
    return base ? [{ base, deposit }] : [];
  });
  const candidates: Point2[] = [];
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    if (dx * dx + dy * dy > 40) continue;
    const p = { x: at.x + dx + .5, y: at.y + dy + .5 };
    if (p.x > 1 && p.y > 1 && p.x < spec.width - 1 && p.y < spec.height - 1 &&
        insidePlayableBounds(spec.playableBounds, p)) candidates.push(p);
  }
  candidates.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
  for (const catalogId of units) {
    const size = halfWidth[catalogId] ?? .48, radius = size * Math.SQRT2;
    const point = candidates.find(p => {
      if (blocked?.(p, radius) ||
          machinery.some(machine => Math.hypot(machine.x - p.x, machine.y - p.y) < 6.4 + radius) ||
          placed.some(unit => Math.hypot(unit.x - p.x, unit.y - p.y) < unit.radius + radius + .3) ||
          workPaths.some(({ base, deposit }) => segmentDistance(p, base, deposit) < radius + 1)) return false;
      const z = terrain.heights.sample(p).height;
      return [-size, 0, size].every(dy => [-size, 0, size].every(dx => {
        const q = { x: p.x + dx, y: p.y + dy };
        if (!insidePlayableBounds(spec.playableBounds, q) ||
            layout.routes.some(route => routeEdgeDistance(q, route) < .75)) return false;
        const flags = terrain.visibility?.raw(Math.floor(q.x), Math.floor(q.y)) ?? 0;
        const sample = terrain.heights.sample(q);
        return (flags & (TERRAIN_HIDDEN_BIT | TERRAIN_CLIFF_HOLE_BIT)) === 0 &&
          (sample.mask & 255) === level && sample.height > 3.35 && Math.abs(sample.height - z) < .58;
      }));
    });
    if (!point) throw Error(`WORLD_PORT_PATROL_NO_FIT: ${id}/${catalogId}`);
    placed.push({ ...point, catalogId, owner, radius, site: "patrol", post: id });
  }
}
