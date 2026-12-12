import { valueNoise } from "../../core/geometry.js";
import { seedFor, smoothstep, zoneTerrainDistance, type WorldLayout, type WorldSpec } from "./plan.js";
import type { Structures } from "./structures.js";

export interface BoundarySide {
  neighbor: number;
  weight(x: number, y: number): number;
}

/** Paint and relief may cross this boundary. Logical ownership stays on the
 * eight-cell grid for facilities, landmarks and placement accounting. */
export function naturalBoundarySampler(
  spec: WorldSpec,
  layout: WorldLayout,
  crossings: Structures["crossings"],
) {
  if (!spec.blendNaturalBoundaries) return undefined;
  const columns = spec.width / 8;
  const neighbors = layout.zones.map(() => new Set<number>());
  const pair = (a: number, b: number) => {
    if (a === b) return;
    neighbors[a].add(b);
    neighbors[b].add(a);
  };
  for (const [i, owner] of layout.blocks.entries()) {
    if (i % columns) pair(owner, layout.blocks[i - 1]);
    if (i >= columns) pair(owner, layout.blocks[i - columns]);
  }
  const sides: BoundarySide[][] = layout.zones.map(() => []);
  const index = new Map(layout.zones.map((zone, i) => [zone.id, i]));
  for (const route of layout.routes) {
    if (route.kind !== "road" && route.kind !== "passage") continue;
    const a = index.get(route.from)!, b = index.get(route.to)!;
    const left = layout.zones[a], right = layout.zones[b];
    if (left.biome !== "natural" || right.biome !== "natural" || left.tileSet === right.tileSet ||
        left.bank !== right.bank || !neighbors[a].has(b)) continue;
    const seed = seedFor(spec.seed, "terrain/boundary/" + [left.id, right.id].sort().join("/"));
    const toRight = (x: number, y: number) => {
      const width = 11 + 4 * valueNoise(x / 21, y / 21, seed);
      const difference = zoneTerrainDistance(left, x, y) - zoneTerrainDistance(right, x, y);
      return smoothstep(0.5 + difference / (2 * width));
    };
    sides[a].push({ neighbor: b, weight: toRight });
    sides[b].push({ neighbor: a, weight: (x, y) => 1 - toRight(x, y) });
  }
  if (!sides.some((list) => list.length)) return undefined;
  return (owner: number, x: number, y: number) => {
    if (!sides[owner].length || crossings.some((b) =>
      Math.abs((b.alongY ? y : x) - b.start - 4) <= 7 + (b.route.shoreline?.reach ?? 0),
    )) return undefined;
    let selected: BoundarySide | undefined;
    let neighborDistance = Infinity;
    const primaryDistance = zoneTerrainDistance(layout.zones[owner], x, y);
    for (const side of sides[owner]) {
      const distance = zoneTerrainDistance(layout.zones[side.neighbor], x, y);
      // One-cell margin keeps a subcell transition visible even if the cell
      // center is just outside the widest part of the irregular band.
      if (distance < neighborDistance && distance - primaryDistance < 17) {
        selected = side;
        neighborDistance = distance;
      }
    }
    if (selected && [...neighbors[owner]].every((id) => id === selected!.neighbor ||
        zoneTerrainDistance(layout.zones[id], x, y) > neighborDistance)) return selected;
    return undefined;
  };
}
