import type { Point2 } from "../terrain/types.js";
import { segmentDistance } from "../terrain/geometry.js";

type Faction = "expedition" | "garrison";
export type JungleUnit = Point2 & { catalogId: string; owner: number; radius: number };
export type JungleInterior = { center: Point2; halfLength: number; halfWidth: number };

export function jungleInteriorRoute(halfDepth: number, interior: JungleInterior) {
  return [{ x: 4 - halfDepth, y: 1 }, { x: -7.5, y: 1 }, { x: -3.8, y: -2.4 },
    { x: interior.center.x - .8, y: -2.4 }, interior.center];
}

const production = {
  expedition: [
    ["Barracks", 2.25], ["Factory", 2.35], ["EngineeringBay", 2.1], ["Armory", 2.1],
    ["SupplyDepot", 1.45], ["SupplyDepot", 1.45], ["Bunker", 1.55],
  ],
  outpost: [["Gateway", 2.2], ["Forge", 1.95], ["CyberneticsCore", 2.1]],
  garrison: [
    ["Gateway", 2.2], ["Stargate", 2.25], ["Gateway", 2.2], ["Stargate", 2.25],
    ["RoboticsFacility", 2.25], ["Gateway", 2.2], ["Stargate", 2.25], ["Gateway", 2.2],
    ["Forge", 1.95], ["CyberneticsCore", 2.1], ["TwilightCouncil", 1.9], ["Stargate", 2.25],
    ["RoboticsBay", 1.85], ["TemplarArchive", 1.85],
  ],
} as const;

export function fitJungleEconomy(faction: Faction, halfWidth: number, halfDepth: number,
  deckDistance: (point: Point2) => number, interior?: JungleInterior,
) {
  const terran = faction === "expedition";
  const major = halfWidth >= 16 && halfDepth >= 16;
  const owner = terran ? 1 : 2;
  const units: JungleUnit[] = [];
  const hall = { x: .5, y: 2.5 };
  const put = (catalogId: string, player: number, radius: number, point: Point2) =>
    units.push({ ...point, catalogId, radius, owner: player });
  const clear = (p: Point2, radius: number) => {
    const samples = [{ x: p.x - radius, y: p.y }, { x: p.x + radius, y: p.y },
      { x: p.x, y: p.y - radius }, { x: p.x, y: p.y + radius }];
    // Keep the footprint inside the flat mesh past the bevel at the cliff lip.
    return samples.every(point => deckDistance(point) >= .9) &&
      units.every(unit => Math.hypot(unit.x - p.x, unit.y - p.y) >= unit.radius + radius + .22);
  };

  put(terran ? "CommandCenter" : "Nexus", owner, 3, hall);
  const mineralCount = terran || major ? 8 : 6;
  const mineralSide = halfWidth - 3.1;
  for (let i = 0; i < mineralCount; i++) {
    const along = (i - (mineralCount - 1) / 2) * 2;
    const point = { x: along, y: Math.round((mineralSide - .38 * (along / 3) ** 2) * 2) / 2 };
    if (!clear(point, .72)) throw Error("WORLD_JUNGLE_BASE_MINERAL_CLEARANCE");
    put("MineralField", 0, .72, point);
  }
  const gasSites = [{ x: halfDepth - 4, y: halfWidth - 5 }, { x: 5 - halfDepth, y: halfWidth - 7 }];
  for (const [i, target] of gasSites.entries()) {
    const inward = i === 0 ? -1 : 1;
    const point = [[0, 0], [1, 1], [2, 1.5], [3, 2.5], [4, 3.5], [5, 4.5]]
      .map(([along, side]) => ({ x: target.x + along * inward, y: target.y - side }))
      .find(p => clear(p, 1.7));
    if (!point) throw Error("WORLD_JUNGLE_BASE_GAS_CLEARANCE");
    const extractor = terran ? (i === 0 ? "Refinery" : undefined) : major ? "Assimilator" : undefined;
    put(extractor ?? "VespeneGeyser", extractor ? owner : 0, 1.7, point);
  }

  const candidates: Point2[] = [];
  const spacing = interior ? .5 : 1.5;
  for (let y = -halfWidth; y <= halfWidth + 2; y += spacing)
    for (let x = -halfDepth; x <= halfDepth; x += spacing) candidates.push({ x, y });
  const gallery = interior ? jungleInteriorRoute(halfDepth, interior) : [];
  const galleryEnds = gallery.slice(1);
  const accessOpen = (p: Point2, radius: number) =>
    (p.x - radius > -3.4 || Math.abs(p.y - 1) >= radius + 2.4) &&
    (p.y + radius < (interior ? 4.7 : 3.4) || p.y - radius > mineralSide + .65 ||
      Math.abs(p.x) > (interior ? 6.8 : 7.7) + radius) &&
    (!interior || Math.abs(p.x - interior.center.x) >= interior.halfLength + radius ||
      Math.abs(p.y - interior.center.y) >= interior.halfWidth + radius) &&
    galleryEnds.every((end, i) => segmentDistance(p, gallery[i], end) >= radius + .9);
  function place(catalogId: string, radius: number, target: Point2) {
    let winner: Point2 | undefined, best = Infinity;
    for (const point of candidates) {
      const distance = Math.hypot(point.x - target.x, point.y - target.y);
      if (distance >= best || !accessOpen(point, radius) || !clear(point, radius)) continue;
      winner = point;
      best = distance;
    }
    if (!winner) throw Error("WORLD_JUNGLE_BASE_PRODUCTION_CLEARANCE: " + catalogId);
    put(catalogId, owner, radius, winner);
  }
  const workshop = (terran ? production.expedition : major ? production.garrison : production.outpost)
    .map((item, i) => ({ item, i }));
  if (interior) workshop.sort((a, b) => b.item[1] - a.item[1] || a.i - b.i);
  for (const { item: [catalogId, radius], i } of workshop) {
    if (interior && i >= 10) {
      const rear = i < 12;
      place(catalogId, radius, { x: (rear ? 1 : -1) * (halfDepth - 5.9), y: (i % 2 ? 1 : -1) * 7 });
      continue;
    }
    const column = i % 3, row = Math.floor(i / 3);
    const span = Math.max(1, Math.ceil(workshop.length / 3) - 1);
    place(catalogId, radius, { x: -halfDepth + 6.5 + row * ((2 * halfDepth - 12) / span),
      y: -halfWidth + 3.3 + column * 3.9 });
  }
  const defense = terran ? "MissileTurret" : "PhotonCannon";
  const defenses = terran ? 2 : major ? 9 : 5;
  const pylons = terran ? 0 : major ? 9 : 4;
  // Break the defensive line into gate flanks and remote supports around the yard.
  const posts = [
    { x: -halfDepth + 5.2, y: -5.1 }, { x: -halfDepth + 5.2, y: 5.8 },
    { x: halfDepth - 4, y: halfWidth - 1.5 }, { x: halfDepth - 3.3, y: -halfWidth + 3 },
    { x: 2, y: -halfWidth + 1.7 }, { x: 5, y: halfWidth + .5 },
    { x: -4.5, y: -halfWidth + 1.7 }, { x: -5, y: halfWidth - .1 },
    { x: halfDepth - 2, y: 2.8 },
  ];
  for (const point of posts.slice(0, defenses)) place(defense, terran ? 1.12 : 1.08, point);
  for (const point of posts.slice(0, pylons)) place("Pylon", 1.06, { x: point.x + 2.1, y: point.y * .83 });

  const workers = terran ? 5 : major ? 9 : 5;
  for (let i = 0; i < workers; i++) {
    const point = { x: Math.round((i - (workers - 1) / 2) * 2) / 2, y: 6.6 + (i % 2) * .9 };
    if (!clear(point, .4)) continue;
    put(terran ? "SCV" : "Probe", owner, .4, point);
  }
  return units;
}
