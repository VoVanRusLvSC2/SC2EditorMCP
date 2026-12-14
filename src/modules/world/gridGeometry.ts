import type { Survey } from "./tacticalSchemeInputs.js";

export const round = (n: number) => Number(n.toFixed(2));
type Point = [number, number];
type Bounds = [number, number, number, number];
type CliffTile = NonNullable<Survey["cliffTiles"]>[number];
export function clipSegment([ax, ay]: Point, [bx, by]: Point, [left, bottom, right, top]: Bounds): [Point, Point] | undefined {
  let low = 0, high = 1;
  for (const [from, to, min, max] of [[ax, bx, left, right], [ay, by, bottom, top]]) {
    if (from === to) {
      if (from < min || from > max) return;
      continue;
    }
    const a = (min - from) / (to - from), b = (max - from) / (to - from);
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
    if (low > high) return;
  }
  return [[ax + low * (bx - ax), ay + low * (by - ay)], [ax + high * (bx - ax), ay + high * (by - ay)]];
}

export function isTierEdge(levels: number[][], x: number, y: number) {
  const level = levels[y][x];
  return level !== levels[y][x + 1] || level !== levels[y + 1][x] || level !== levels[y + 1][x + 1];
}

export function cliffInventory(tiles: CliffTile[], heights: number[][]) {
  const grouped = new Map<string | null, { set: string | null; walls: number; rampTiles: number; heightDelta: [number, number] | null }>();
  for (const tile of tiles) {
    const { x, y, set, flags } = tile;
    const group = grouped.get(set) ?? { set, walls: 0, rampTiles: 0, heightDelta: null };
    if (flags & 2) group.rampTiles++;
    else {
      group.walls++;
      const z = heights.slice(y, y + 3).flatMap(row => row.slice(x, x + 3));
      const delta = round(Math.max(...z) - Math.min(...z));
      group.heightDelta = group.heightDelta ?
        [Math.min(delta, group.heightDelta[0]), Math.max(delta, group.heightDelta[1])] : [delta, delta];
    }
    grouped.set(set, group);
  }
  return [...grouped.values()].sort((a, b) => (a.set ?? "").localeCompare(b.set ?? ""));
}
