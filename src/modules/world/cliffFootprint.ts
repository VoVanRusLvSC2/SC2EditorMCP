import { connectedCliffCells, valueNoise } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";

const key = (x: number, y: number) => x + "/" + y;
const normals = [[-2, 0], [2, 0], [0, -2], [0, 2]] as const;

type Edge = { normal: typeof normals[number]; fixed: number; start: number; end: number };
type CliffFootprintLimits = {
  keep?: ReadonlySet<Point2>;
  canGrow?: (point: Point2) => boolean;
  allowsRecess?: (points: readonly Point2[]) => boolean;
  toward?: Point2;
  maxStraightRun?: number;
};

const edgeLength = ({ start, end }: Edge) => end - start + 2;

function longEdges(cells: ReadonlyMap<string, Point2>, minimum = 14) {
  const edges: Edge[] = [];
  for (const normal of normals) {
    const [dx, dy] = normal;
    const lines = new Map<number, number[]>();
    for (const { x, y } of cells.values()) {
      if (cells.has(key(x + dx, y + dy))) continue;
      const fixed = dx ? x : y;
      const along = dx ? y : x;
      const line = lines.get(fixed) ?? [];
      if (!lines.has(fixed)) lines.set(fixed, line);
      line.push(along);
    }
    for (const [fixed, line] of lines) {
      line.sort((a, b) => a - b);
      let start = line[0], end = start;
      for (const along of line.slice(1)) {
        if (along === end + 2) end = along;
        else {
          if (end - start + 2 >= minimum) edges.push({ normal, fixed, start, end });
          start = end = along;
        }
      }
      if (end - start + 2 >= minimum) edges.push({ normal, fixed, start, end });
    }
  }
  return edges.sort((a, b) => (b.end - b.start) - (a.end - a.start));
}

export function cliffFacePenalty(cells: Iterable<Point2>, maxRun: number) {
  // A native brush raises all four corners. Adjacent rows can fill a
  // one-cell gap, so score the union of their painted vertices.
  const vertices = new Map<string, Point2>();
  for (const { x, y } of cells) for (const dx of [-1, 1]) for (const dy of [-1, 1])
    vertices.set(key(x + dx, y + dy), { x: x + dx, y: y + dy });
  return longEdges(vertices, maxRun + 2).reduce((total, edge) => total + (edgeLength(edge) - maxRun) ** 2, 0);
}

function refineEdges(initial: Map<string, Point2>, seed: number, minimum: number, maxRun: number,
  { keep, canGrow, allowsRecess, toward }: CliffFootprintLimits,
) {
  let cells = initial;
  for (let remaining = Math.min(30, Math.ceil(initial.size / 12)); remaining > 0; remaining--) {
    const before = cliffFacePenalty(cells.values(), maxRun);
    if (!before) break;
    const edges = longEdges(cells, maxRun);
    let next: Map<string, Point2> | undefined;
    for (const { normal: [dx, dy], fixed, start, end } of edges) {
      if (toward && dx * toward.x + dy * toward.y < Math.hypot(toward.x, toward.y)) continue;
      const middle = (start + end) / 2;
      const variation = valueNoise(fixed * .53, middle * .41, seed);
      const target = middle + 1.8 * variation;
      const at = (along: number, depth: number) => dx
        ? { x: fixed - dx * depth, y: along }
        : { x: along, y: fixed - dy * depth };
      const id = (point: Point2) => key(point.x, point.y);
      const starts = Array.from({ length: (end - start) / 2 - 1 }, (_, i) => start + 2 + i * 2)
        .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
      for (const along of starts) {
        const widths = along + 4 < end && end - start >= 16 && variation > -.12 ? [3, 2, 1] :
          along + 2 < end ? [2, 1] : [1];
        for (const width of widths) {
          const span = Array.from({ length: width }, (_, i) => along + 2 * i);
          const removed = span.map(position => id(at(position, 0)));
          const recess = cells.size - width >= minimum &&
            removed.every(cell => !keep?.has(cells.get(cell)!));
          // Leave empty cells beside a spur so its lip meets the lower ground
          // without a diagonal-only contact in the native cliff mesh.
          const spur = span.map(position => at(position, -1));
          const grows = canGrow && spur.every(canGrow) &&
            [-1, -2].every(depth => !cells.has(id(at(along - 2, depth))) &&
              !cells.has(id(at(along + 2 * width, depth))));
          for (const cut of variation < 0 ? [false, true] : [true, false]) {
            if (cut ? !recess : !grows) continue;
            const attempt = new Map(cells);
            if (cut) for (const cell of removed) attempt.delete(cell);
            else for (const point of spur) attempt.set(id(point), point);
            if (cliffFacePenalty(attempt.values(), maxRun) >= before || cut &&
                (connectedCliffCells(attempt.values()).length !== 1 ||
                 allowsRecess && !allowsRecess([...attempt.values()]))) continue;
            next = attempt;
            break;
          }
          if (next) break;
        }
        if (next) break;
      }
      if (next) break;
    }
    if (!next) break;
    cells = next;
  }
  return cells;
}

/** Break long grid-aligned sides with tapered recesses while the destination
 * is still a connected footprint of native two-unit cells. */
export function shapeCliffFootprint(points: Point2[], seed: number, limits: CliffFootprintLimits = {}) {
  const { keep, canGrow, allowsRecess, toward, maxStraightRun } = limits;
  let cells = new Map(points.map(point => [key(point.x, point.y), point]));
  const minimum = Math.max(12, Math.ceil(points.length * .86));
  if (maxStraightRun !== undefined)
    return [...refineEdges(cells, seed + 17, minimum, maxStraightRun, limits).values()];
  const budget = Math.min(14, Math.ceil(points.length / 30));
  for (let i = 0; i < budget; i++) {
    let accepted: typeof cells | undefined;
    for (const { normal: [dx, dy], fixed, start, end } of longEdges(cells)) {
      if (toward && dx * toward.x + dy * toward.y < Math.hypot(toward.x, toward.y)) continue;
      const mid = (start + end) / 2;
      const jitter = valueNoise(fixed * .29, mid * .37, seed);
      const target = mid + 2.8 * jitter;
      const broad = end - start >= 18;
      const starts = Array.from({ length: (end - start) / 2 - 3 }, (_, index) => start + 4 + index * 2)
        .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
      const across = (along: number, depth: number) => dx
        ? { x: fixed - dx * depth, y: along }
        : { x: along, y: fixed - dy * depth };
      const inward = (along: number, depth: number) => {
        const { x, y } = across(along, depth);
        return key(x, y);
      };
      for (const at of starts) {
        const recess = broad && jitter > -.25 && at + 6 <= end - 2 ? [at - 2, at, at + 2, at + 4] : [at - 2, at, at + 2];
        const back = [recess[0] - 2, ...recess, recess[recess.length - 1] + 2];
        const removed = recess.map(along => inward(along, 0));
        const pocket = jitter < 0 ? at - 2 : at;
        if (broad && cells.has(inward(pocket, 3)) && cells.has(inward(pocket + 2, 2))) removed.push(inward(pocket, 1));
        if (back.every(along => cells.has(inward(along, 1))) && !removed.some(id => keep?.has(cells.get(id)!))) {
          const next = new Map(cells);
          for (const id of removed) next.delete(id);
          if (next.size >= minimum && connectedCliffCells(next.values()).length === 1 &&
              (!allowsRecess || allowsRecess([...next.values()]))) {
            accepted = next;
            break;
          }
        }
        if (canGrow) {
          const spur = recess.slice(0, 3).map(along => across(along, -1));
          if (!spur.every(canGrow)) continue;
          accepted = new Map(cells);
          for (const p of spur) accepted.set(key(p.x, p.y), p);
          break;
        }
      }
      if (accepted) break;
    }
    if (!accepted) break;
    cells = accepted;
  }
  return [...cells.values()];
}
