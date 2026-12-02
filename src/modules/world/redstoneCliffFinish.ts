import type { Point2, TerrainArea } from "../terrain/types.js";

type Rect = Extract<TerrainArea, { type: "rectangle" }>;
type Run = { horizontal: boolean; line: number; start: number; end: number; low: number; highNormal: number };
const length = (run: Run) => 2 * (run.end - run.start + 1);

export function finishRedstoneCliffs(width: number, height: number,
  sample: (x: number, y: number) => number, clearance: (point: Point2) => number,
) {
  const columns = width / 2 + 1, rows = height / 2 + 1;
  const levels = Uint8Array.from({ length: columns * rows }, (_, i) =>
    sample(2 * (i % columns), 2 * Math.floor(i / columns)));
  const index = (x: number, y: number) => y * columns + x;
  const at = (x: number, y: number) => levels[index(x, y)];
  const limits = (size: number) => [Math.ceil((size - 1) * .08), Math.floor((size - 1) * .92)];
  function scan() {
    const result: Run[] = [];
    for (const horizontal of [true, false]) {
      const [start, end] = limits(horizontal ? columns : rows);
      const [inside, outside] = limits(horizontal ? rows : columns);
      const read = horizontal ? at : (x: number, y: number) => at(y, x);
      for (let line = inside; line < outside; line++) {
        let from = start, old = -1;
        for (let along = start; along <= end + 1; along++) {
          const a = read(along, line), b = read(along, line + 1);
          const pair = along <= end && Math.abs(a - b) === 1 ? 4 * a + b : -1;
          if (old === pair) continue;
          if (old >= 0) {
            const near = Math.floor(old / 4), far = old % 4;
            result.push({ horizontal, line, start: from, end: along - 1,
              low: Math.min(near, far), highNormal: near > far ? line : line + 1 });
          }
          from = along;
          old = pair;
        }
      }
    }
    return result;
  }
  const penalty = (runs: Run[]) => runs.reduce((sum, run) => sum + Math.max(0, length(run) - 10) ** 2, 0);
  const summary = (runs: Run[]) => ({ longest: Math.max(0, ...runs.map(length)),
    longRuns: runs.filter(run => length(run) >= 14).length });
  const safe = Array.from(levels, (_, i) => clearance({ x: 2 * (i % columns), y: 2 * Math.floor(i / columns) }));
  const before = summary(scan());
  const edits: { area: Rect; level: number }[] = [];
  for (let pass = 0; pass < 32; pass++) {
    const runs = scan();
    const old = penalty(runs);
    let best = old;
    let winner: { cells: Point2[]; area: Rect; level: number } | undefined;
    for (const run of runs.filter(run => length(run) > 10).sort((a, b) => length(b) - length(a))) {
      const lowNormal = 2 * run.line + 1 - run.highNormal;
      for (const normal of [lowNormal, run.highNormal]) {
        const level = normal === lowNormal ? run.low + 1 : run.low;
        const previous = normal === lowNormal ? run.low : run.low + 1;
        for (const count of [3, 2, 1]) {
          for (let along = run.start + 1; along + count - 1 < run.end; along++) {
            const cells = Array.from({ length: count }, (_, i) =>
              run.horizontal ? { x: along + i, y: normal } : { x: normal, y: along + i });
            if (cells.some(({ x, y }) =>
              x < 2 || x > columns - 3 || y < 2 || y > rows - 3 || safe[index(x, y)] < 1)) continue;
            for (const { x, y } of cells) levels[index(x, y)] = level;
            const valid = cells.every(({ x, y }) => [-1, 0].every(dy => [-1, 0].every(dx => {
              const a = at(x + dx, y + dy), b = at(x + dx + 1, y + dy);
              const c = at(x + dx, y + dy + 1), d = at(x + dx + 1, y + dy + 1);
              return Math.max(a, b, c, d) - Math.min(a, b, c, d) <= 1 && !(a === d && b === c && a !== b);
            })));
            const cost = valid ? penalty(scan()) + count * .08 : Infinity;
            for (const { x, y } of cells) levels[index(x, y)] = previous;
            if (cost >= best) continue;
            best = cost;
            const first = cells[0], last = cells.at(-1)!;
            winner = { cells, level, area: { type: "rectangle",
              minX: 2 * first.x, minY: 2 * first.y, maxX: 2 * last.x, maxY: 2 * last.y } };
          }
        }
      }
    }
    if (!winner) break;
    for (const { x, y } of winner.cells) levels[index(x, y)] = winner.level;
    edits.push({ area: winner.area, level: winner.level });
  }
  return { edits, before, after: summary(scan()) };
}
