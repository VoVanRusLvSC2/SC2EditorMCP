import { segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";

export const zergBaseProfiles = {
  stronghold: { halfWidth: 15, halfHeight: 13, minerals: 8, gates: 2, townHall: "Lair" },
  brood: { halfWidth: 12, halfHeight: 11, minerals: 6, gates: 2, townHall: "Lair" },
  satellite: { halfWidth: 10, halfHeight: 9, minerals: 5, gates: 1, townHall: "Hatchery" },
  relay: { halfWidth: 11, halfHeight: 10, minerals: 6, gates: 2, townHall: "Hatchery" },
} as const;

export type ZergBaseRole = keyof typeof zergBaseProfiles;

export function baseGateCount(faction: "terran" | "zerg", role?: ZergBaseRole) {
  return faction === "terran" ? 2 : role ? zergBaseProfiles[role].gates : 1;
}

type Deck = Extract<TerrainArea, { type: "rectangle" }>;
type Gate = { top: Point2; landing: Point2; center: Point2 };
type Footprint = Point2 & { radius: number };
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

function gateFrame(gate: Gate) {
  const x = Math.sign(gate.landing.x - gate.top.x);
  const y = Math.sign(gate.landing.y - gate.top.y);
  return { x, y };
}

function localPoint(center: Point2, axis: Point2, forward: number, lateral: number) {
  return { x: center.x + axis.x * forward - axis.y * lateral,
    y: center.y + axis.y * forward + axis.x * lateral };
}

export function regionalSupportTargets(
  center: Point2, gates: Gate[], minerals: Point2[], role?: ZergBaseRole,
) {
  const axis = gateFrame(gates[0]);
  const distanceFromMinerals = (p: Point2) => minerals.length
    ? Math.min(...minerals.map(m => distance(p, m))) : 0;
  const freeSide = (sign: number) => {
    const side = localPoint(center, axis, -1, sign * 7);
    return distanceFromMinerals(side) +
      .65 * Math.min(...gates.map(gate => segmentDistance(side, gate.top, center)));
  };
  const flank = freeSide(1) >= freeSide(-1) ? 1 : -1;
  const offsets: Record<string, [number, number]> = {
    Barracks: [1, 7],
    SupplyDepot: [4.5, 6.25],
    EngineeringBay: [-3.75, 7],
    VespeneGeyser: [-6, -3],
    SpawningPool: [-1.5, 7],
    EvolutionChamber: [-3.5, -7],
    RoachWarren: [-1.5, 7],
    SporeCrawler: [-4.5, 6.5],
    HydraliskDen: [-2, 7.5],
    Roach: [2.5, 6.5],
  };
  return (id: string): Point2[] => {
    if (id === "Bunker" || id === "SpineCrawler") {
      return gates.map((gate, i) => {
        const direction = gateFrame(gate);
        const shoulder = [-1, 1].map(side => localPoint(gate.top, direction, -2.15, side * 4.65));
        const score = (p: Point2) => distanceFromMinerals(p);
        if (role === "relay" && i % 2 === 1) shoulder.reverse();
        return score(shoulder[1]) > score(shoulder[0]) + .35 ? shoulder[1] : shoulder[0];
      });
    }
    const [forward, lateral] = offsets[id] ?? [0, 0];
    return [localPoint(center, axis, forward, lateral * flank)];
  };
}

const garrisonRosters = {
  stronghold: { screen: 4, reserves: ["Hydralisk", "Hydralisk", "Roach", "Roach"] },
  brood: { screen: 3, reserves: ["Roach", "Roach", "Hydralisk"] },
  satellite: { screen: 3, reserves: ["Roach"] },
  relay: { screen: 4, reserves: ["Hydralisk"] },
} as const;

export function regionalGarrisonTargets(
  center: Point2, gates: Gate[], role: ZergBaseRole = "satellite",
) {
  const { screen, reserves } = garrisonRosters[role];
  const advance = Array.from({ length: screen }, (_, index) => {
    const gate = gates[index % gates.length];
    const rank = Math.floor(index / gates.length);
    const side = (index + rank) % 2 === 0 ? -1 : 1;
    return { id: "Zergling", radius: .5,
      target: localPoint(gate.top, gateFrame(gate), -1.8 - 1.7 * rank, side * 4.8) };
  });
  const rear = reserves.map((id, index) => {
    const gate = gates[(index + 1) % gates.length];
    const side = index % 2 === 0 ? 1 : -1;
    return { id, radius: id === "Roach" ? .72 : .6,
      target: localPoint(center, gateFrame(gate), -2.1 - Math.floor(index / 2) * 2, side * 6.25) };
  });
  return [...advance, ...rear];
}

export function regionalDeckRows(
  role: ZergBaseRole, bounds: Deck, center: Point2, gates: Gate[],
  minerals: Point2[], footprints: Footprint[], production: Point2 | undefined, seed: number,
): Deck[] {
  const axis = role === "relay" && gates.length === 2
    ? { x: gates[1].top.x - gates[0].top.x, y: gates[1].top.y - gates[0].top.y }
    : gateFrame(gates[0]);
  const length = Math.hypot(axis.x, axis.y);
  const front = { x: axis.x / length, y: axis.y / length };
  const halfX = (bounds.maxX - bounds.minX) / 2;
  const halfY = (bounds.maxY - bounds.minY) / 2;
  const productionSide = production
    ? Math.sign((production.y - center.y) * front.x - (production.x - center.x) * front.y) || 1 : 1;
  const rows: Deck[] = [];
  for (let y = bounds.minY; y < bounds.maxY; y += 2) {
    let minX = Infinity, maxX = -Infinity;
    for (let x = bounds.minX; x < bounds.maxX; x += 2) {
      const p = { x: x + 1, y: y + 1 };
      const px = (p.x - center.x) / halfX, py = (p.y - center.y) / halfY;
      const u = px * front.x + py * front.y;
      const v = (py * front.x - px * front.y) * productionSide;
      const roughness = .08 * valueNoise(p.x / 4, p.y / 4, seed);
      const width = Math.abs(v), depth = Math.abs(u);
      const shape = role === "stronghold" ? Math.max(width, depth) + .38 * Math.min(width, depth) :
        role === "brood" ? Math.hypot(u * .98, (v - .17 * Math.cos(u * 2.7)) / .86) :
        role === "relay" ? Math.max(.87 * depth, 1.38 * width) + .32 * Math.min(depth, width) :
        Math.hypot((u - .11) / .94, v / (.76 + .13 * u));
      const entrance = gates.some(gate => {
        const direction = gateFrame(gate);
        const dx = p.x - gate.center.x, dy = p.y - gate.center.y;
        const along = dx * direction.x + dy * direction.y;
        return (along >= -7 && Math.abs(dy * direction.x - dx * direction.y) <= 4.1) ||
          segmentDistance(p, gate.top, center) <= 3.25;
      });
      if (shape > 1 + roughness && !entrance && distance(p, center) > 5.4 &&
          minerals.every(mineral => distance(p, mineral) > 2.75) &&
          footprints.every(unit => distance(p, unit) > unit.radius + 1.5)) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x + 2);
    }
    if (!Number.isFinite(minX)) continue;
    const previous = rows.at(-1);
    if (previous?.maxY === y && previous.minX === minX && previous.maxX === maxX) previous.maxY += 2;
    else rows.push({ type: "rectangle", minX, minY: y, maxX, maxY: y + 2 });
  }
  return rows;
}

type Site = {
  faction: "terran" | "zerg";
  center: Point2;
  gates: { top: Point2; landing: Point2 }[];
  support: { id: string; position: Point2 }[];
};

export function regionalBaseProps(tileSet: "Agria" | "Redstone", sites: Site[]) {
  const agria = tileSet === "Agria";
  const props: { catalogId: string; position: Point2; scale: number; rotation: number }[] = [];
  for (const site of sites) {
    for (const { top, landing } of site.gates) {
      const angle = Math.atan2(landing.y - top.y, landing.x - top.x);
      const along = { x: Math.cos(angle), y: Math.sin(angle) };
      const at = ({ x, y }: Point2, forward: number, lateral: number): Point2 =>
        ({ x: x + along.x * forward - along.y * lateral, y: y + along.y * forward + along.x * lateral });
      for (const side of [-1, 1]) {
        if (site.faction === "terran") {
          props.push(
            { catalogId: "Floodlight", position: at(top, -2.1, 5.1 * side), scale: .98, rotation: angle },
            { catalogId: agria ? "NewFolsomSandbags" : "SpacePlatformBarrier",
              position: at(top, -3.75, 5.3 * side), scale: .92, rotation: angle + Math.PI / 2 },
            { catalogId: agria ? "LandingLights" : "SpacePlatformCautionLights",
              position: at(landing, .6, 4.55 * side), scale: .87, rotation: angle },
          );
        } else {
          props.push({
            catalogId: agria ? "ColonistHutBurntOut" : "CharBlisterEgg",
            position: at(top, -3.6, 6.75 * side), scale: .81, rotation: angle + side * .16,
          });
        }
      }
    }
    for (const building of site.support.filter(b => b.id === "Barracks" || b.id === "EngineeringBay")) {
      const { x, y } = building.position;
      const angle = Math.atan2(y - site.center.y, x - site.center.x);
      props.push({
        catalogId: building.id === "Barracks" ? "WaterTankTall" : "PipesStack",
        position: { x: x + 4.6 * Math.cos(angle), y: y + 4.6 * Math.sin(angle) },
        scale: .83,
        rotation: angle,
      });
    }
  }
  return props;
}
