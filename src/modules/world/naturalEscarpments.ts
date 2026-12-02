import { cliffRowsFromCells, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";

type Rect = Extract<TerrainArea, { type: "rectangle" }>;
type Run = { horizontal: boolean; line: number; from: number; to: number; highSide: -1 | 1 };
type Cut = { kind: "notch" | "spur"; area: Rect; level: 1 | 2 };

function straightRuns(columns: number, rows: number, at: (x: number, y: number) => number) {
  const runs: Run[] = [];
  for (const horizontal of [true, false]) {
    const across = horizontal ? rows : columns;
    const along = horizontal ? columns : rows;
    const level = horizontal ? at : (x: number, y: number) => at(y, x);
    for (let line = 1; line < across - 2; line++) {
      let start = 1, direction = 0;
      for (let distance = 1; distance < along; distance++) {
        const a = level(distance, line), b = level(distance, line + 1);
        const next = a + b === 3 && Math.min(a, b) === 1 ? b - a : 0;
        if (next === direction) continue;
        if (direction)
          runs.push({ horizontal, line, from: start, to: distance - 1, highSide: direction < 0 ? -1 : 1 });
        start = distance;
        direction = next;
      }
      if (direction)
        runs.push({ horizontal, line, from: start, to: along - 1, highSide: direction < 0 ? -1 : 1 });
    }
  }
  return runs;
}

const length = ({ from, to }: Run) => 2 * (to - from + 1);
const pointAt = (run: Run, along: number, normal: number) =>
  run.horizontal ? { x: along, y: normal } : { x: normal, y: along };
const rectangle = (a: Point2, b: Point2): Rect => ({
  type: "rectangle", minX: 2 * Math.min(a.x, b.x), minY: 2 * Math.min(a.y, b.y),
  maxX: 2 * Math.max(a.x, b.x), maxY: 2 * Math.max(a.y, b.y),
});

export function planNaturalEscarpments(width: number, height: number,
  levelAt: (x: number, y: number) => number, clearance: (point: Point2) => number, seed: number,
  shortRims = false,
) {
  const columns = width / 2 + 1, rows = height / 2 + 1;
  const levels = new Uint8Array(columns * rows);
  const space = new Float32Array(columns * rows);
  const index = (x: number, y: number) => y * columns + x;
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    levels[index(x, y)] = levelAt(x * 2, y * 2);
    space[index(x, y)] = clearance({ x: x * 2, y: y * 2 });
  }
  const at = (x: number, y: number) => levels[index(x, y)];
  const scan = () => straightRuns(columns, rows, at);
  const summary = (runs: Run[]) => ({
    longest: Math.max(0, ...runs.map(length)),
    longRuns: runs.filter(run => length(run) >= 14).length,
  });
  const fits = (area: Rect, predicate: (x: number, y: number) => boolean, margin = 0) => {
    for (let y = area.minY - margin; y <= area.maxY + margin; y += 2)
      for (let x = area.minX - margin; x <= area.maxX + margin; x += 2) {
        if (x < 2 || y < 2 || x > width - 2 || y > height - 2 ||
            space[index(x / 2, y / 2)] < 1.65 || !predicate(x / 2, y / 2)) return false;
      }
    return true;
  };

  function candidate(run: Run, start: number, span: number, notch: boolean, deep: boolean): Cut | undefined {
    const { line, highSide } = run;
    const high = line + (highSide === 1 ? 1 : 0);
    const highStrip = (along: number, normal: number) => {
      const p = pointAt(run, along, normal);
      return p.x > 0 && p.y > 0 && p.x < columns - 1 && p.y < rows - 1 && at(p.x, p.y) === 2;
    };
    const lowStrip = (along: number, normal: number) => {
      const p = pointAt(run, along, normal);
      return p.x > 0 && p.y > 0 && p.x < columns - 1 && p.y < rows - 1 && at(p.x, p.y) === 1;
    };
    // Keep a continuous shoulder behind the notch and a continuous lip
    // across the back of a spur. Avoid making islands and cut-off end cells.
    for (let distance = start - 1; distance <= start + span + 1; distance++) {
      if (!highStrip(distance, high + highSide) || !highStrip(distance, high) ||
          !lowStrip(distance, high - highSide)) return;
      if (!deep) continue;
      if (notch ? !highStrip(distance, high + 2 * highSide) || !highStrip(distance, high + 3 * highSide) :
          !lowStrip(distance, high - 2 * highSide) || !lowStrip(distance, high - 3 * highSide)) return;
    }
    const inner = shortRims || notch ? high : high - highSide;
    const outer = shortRims ? high - highSide : deep ? (notch ? high + highSide : high - 2 * highSide) : inner;
    const area = rectangle(pointAt(run, start, inner), pointAt(run, start + span, outer));
    const level = notch ? 1 : 2;
    // Don't cut a ledge under a third-tier crown, or join a zero-level cut.
    if (!fits(area, (x, y) => at(x, y) === 1 || at(x, y) === 2, shortRims ? 2 : 0)) return;
    const painted = (x: number, y: number) =>
      x * 2 >= area.minX && x * 2 <= area.maxX && y * 2 >= area.minY && y * 2 <= area.maxY;
    const next = (x: number, y: number) => painted(x, y) ? level : at(x, y);
    // A checkerboard corner would have two separate high corners in one
    // cliff mesh. Its join is not needed for these contour edits.
    for (let y = area.minY / 2 - 1; y <= area.maxY / 2; y++)
      for (let x = area.minX / 2 - 1; x <= area.maxX / 2; x++) {
        const a = next(x, y), b = next(x + 1, y), c = next(x, y + 1), d = next(x + 1, y + 1);
        if (a === d && b === c && a !== b) return;
      }
    return { kind: notch ? "notch" : "spur", level, area };
  }

  const edits: Cut[] = [];
  const before = summary(scan());
  const budget = shortRims ? 8 : Math.min(36, Math.ceil(width * height / 730));
  const rimPenalty = (runs: Run[]) => runs.reduce((sum, run) => sum + Math.max(0, length(run) - 10) ** 2, 0);
  while (edits.length < budget) {
    let chosen: Cut | undefined;
    const current = scan();
    const runs = current.filter(run => length(run) >= 14).sort((a, b) => length(b) - length(a));
    const penalty = rimPenalty(current);
    for (const run of runs) {
      const { from, to, line } = run;
      const midpoint = (from + to) / 2;
      const shift = valueNoise(line * .57, midpoint * .84, seed);
      const target = midpoint + shift * Math.min(2.5, (to - from) / 5);
      const preferNotch = valueNoise(line * 1.41, midpoint * .61, seed + 1) > -.18;
      const spans = to - from >= 10 ? [3, 2, 1] : Math.abs(shift) > .37 ? [2, 1] : [1, 2];
      for (const span of spans) {
        const starts = Array.from({ length: Math.max(0, to - from - span - 2) }, (_, i) => from + 2 + i)
          .sort((a, b) => Math.abs(a + span / 2 - target) - Math.abs(b + span / 2 - target));
        for (const start of starts) {
          for (const [notch, deep] of [
            [preferNotch, !shortRims], [!preferNotch, !shortRims],
            ...(shortRims ? [] : [[preferNotch, false], [!preferNotch, false]]),
          ]) {
            const edit = candidate(run, start, span, notch, deep);
            if (!edit) continue;
            const { area, level } = edit;
            const projected = straightRuns(columns, rows, (x, y) =>
              x * 2 >= area.minX && x * 2 <= area.maxX && y * 2 >= area.minY && y * 2 <= area.maxY
                ? level : at(x, y));
            if (rimPenalty(projected) >= penalty) continue;
            chosen = edit;
            break;
          }
          if (chosen) break;
        }
        if (chosen) break;
      }
      if (chosen) break;
    }
    if (!chosen) break;
    const { area, level } = chosen;
    for (let y = area.minY; y <= area.maxY; y += 2)
      for (let x = area.minX; x <= area.maxX; x += 2)
        levels[index(x / 2, y / 2)] = level;
    edits.push(chosen);
  }

  const after = summary(scan());
  if (shortRims) return { edits, before, after, summits: [] };
  const crownCandidates: { center: Point2; rows: Rect[]; cells: number; score: number }[] = [];
  const ridgeCells = new Map<number, Point2>();
  const cellId = (x: number, y: number) => y * width + x;
  for (let y = 5; y < height - 4; y += 2)
    for (let x = 5; x < width - 4; x += 2) {
      const area = { type: "rectangle" as const, minX: x - 1, minY: y - 1, maxX: x + 1, maxY: y + 1 };
      if (fits(area, (a, b) => at(a, b) === 2, 2))
        ridgeCells.set(cellId(x, y), { x, y });
    }
  for (const center of ridgeCells.values()) {
    if (center.x % 4 !== 1 || center.y % 4 !== 1) continue;
    const variance = valueNoise(center.x / 7, center.y / 7, seed + 2);
    // Follow a diagonal or elongated spine when a centered round cap
    // would have to touch a lower cliff. Flood only from the anchor.
    for (let direction = 0; direction < Math.PI; direction += Math.PI / 4) {
      const angle = direction + variance * .31;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const visited = new Set([cellId(center.x, center.y)]);
      const queue = [center];
      for (const p of queue) {
        for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) {
          const x = p.x + dx, y = p.y + dy, id = cellId(x, y);
          const cell = ridgeCells.get(id);
          if (!cell || visited.has(id)) continue;
          const u = x - center.x, v = y - center.y;
          const radius = Math.hypot((u * cos + v * sin) / 11, (v * cos - u * sin) / 6.3);
          if (radius > 1 + .23 * valueNoise(x / 4.8, y / 4.8, seed + 3)) continue;
          visited.add(id);
          queue.push(cell);
        }
      }
      if (queue.length < 12) continue;
      const score = queue.length + 9 * variance;
      crownCandidates.push({ center, rows: cliffRowsFromCells(queue), cells: queue.length, score });
    }
  }
  const summits: typeof crownCandidates = [];
  const summitBudget = Math.min(4, Math.floor(width * height / 7200));
  for (const summit of crownCandidates.sort((a, b) => b.score - a.score)) {
    if (summits.length >= summitBudget) break;
    if (summits.some(other => Math.hypot(summit.center.x - other.center.x, summit.center.y - other.center.y) < 26))
      continue;
    summits.push(summit);
  }
  return { edits, before, after, summits };
}
