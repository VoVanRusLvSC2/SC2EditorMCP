import type { Point2 } from "../terrain/types.js";
import type {GroundLayout as WorldLayout,WorldSpec} from "./layoutContracts.js";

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
