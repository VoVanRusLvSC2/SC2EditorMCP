import type { Survey } from "./tacticalScheme.js";

type Grid = Pick<
  Survey,
  "width" | "height" | "heightRows" | "cliffLevels" | "cliffMeshCells" | "waterCells"
>;
const layers = ["extent", "raised", "lowered", "cliff", "water", "land"] as const;
type Layer = (typeof layers)[number];
const round = (v: number) => Math.round(v * 1e8) / 1e8;

function profile(grid: Grid) {
  const { width: w, height: h, heightRows: z, cliffLevels: c } = grid;
  if (
    ![w, h].every((n) => Number.isSafeInteger(n) && n >= 1 && n <= 256) ||
    [z, c].some((rows) => rows.length !== h + 1 || rows.some((row) => row.length !== w + 1)) ||
    [grid.cliffMeshCells, grid.waterCells].some(
      (rows) => rows && (rows.length !== h || rows.some((row) => row.length !== w)),
    )
  )
    throw Error("WORLD_TACTICAL_GRID_DIMENSIONS");
  const heights = new Float64Array(w * h),
    bits = new Uint8Array(w * h);
  let unknown = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        wet = grid.waterCells?.[y][x];
      const corners = [c[y][x], c[y][x + 1], c[y + 1][x], c[y + 1][x + 1]];
      const cliff = grid.cliffMeshCells[y][x] || corners.some((n) => n !== corners[0]);
      heights[i] = (z[y][x] + z[y][x + 1] + z[y + 1][x] + z[y + 1][x + 1]) / 4;
      if (!Number.isFinite(heights[i])) throw Error("WORLD_GEOGRAPHY_HEIGHT");
      if (wet === undefined || wet === 2) unknown++;
      bits[i] = 1 | (cliff ? 8 : 0) | (wet === 1 ? 16 : wet === 0 ? 32 : 0);
    }
  const sorted = heights.slice().sort(),
    n = sorted.length;
  const median = (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2;
  for (let i = 0; i < n; i++)
    bits[i] |= heights[i] >= median + 1 ? 2 : heights[i] <= median - 1 ? 4 : 0;
  return { w, h, bits, median, unknown, span: Math.max(w, h) };
}

// Exact cell intersections after isotropic scaling and centring. Both outlines
// share integer coordinates with the same denominator, even on odd-sized grids.
function spans(a: number, b: number, A: number, B: number) {
  const originA = (A - a) * B,
    originB = (B - b) * A;
  const stops = new Set<number>();
  for (let i = 0; i <= a; i++) stops.add(originA + i * 2 * B);
  for (let j = 0; j <= b; j++) stops.add(originB + j * 2 * A);
  const cuts = [...stops].sort((x, y) => x - y);
  return cuts.slice(1).map((end, i) => {
    const start = cuts[i];
    return {
      a: Math.floor((start - originA) / (2 * B)),
      b: Math.floor((start - originB) / (2 * A)),
      size: end - start,
    };
  });
}

export function compareGeography(reference: Grid, candidate: Grid) {
  const a = profile(reference),
    b = profile(candidate);
  return compareProfiles(a, b);
}

// Editable relief uses the same overlap integrator as the saved archive survey.
// Bits 1, 2, 4 and 8 encode extent, raised, lowered and changed cliff cells.
export function compareProfiles(a: ReturnType<typeof profile>, b: ReturnType<typeof profile>) {
  const liquidKnown = !a.unknown && !b.unknown;
  const area = (2 * a.span * b.span) ** 2;
  const alignments = Array.from({ length: 8 }, (_, op) => {
    const turn = op % 4,
      mirror = op >= 4;
    const w = turn % 2 ? b.h : b.w,
      h = turn % 2 ? b.w : b.h;
    const xs = spans(a.w, w, a.span, b.span),
      ys = spans(a.h, h, a.span, b.span);
    const union = new Float64Array(6),
      both = new Float64Array(6);
    for (const y of ys)
      for (const x of xs) {
        const first = x.a < 0 || x.a >= a.w || y.a < 0 || y.a >= a.h ? 0 : a.bits[y.a * a.w + x.a];
        const second = oriented(b, x.b, y.b, op);
        const weight = x.size * y.size;
        for (let k = 0; k < (liquidKnown ? 6 : 4); k++) {
          if ((first | second) & (1 << k)) union[k] += weight;
          if (first & second & (1 << k)) both[k] += weight;
        }
      }
    const masks = {} as Record<Layer, number | null>;
    let overlap = 0,
      total = 0;
    for (const [i, name] of layers.entries()) {
      masks[name] = union[i] ? round(1 - both[i] / union[i]) : null;
      // Use one common pose. Do not let an all-land background drown out relief.
      if (i > 0 && i < 5) {
        overlap += both[i];
        total += union[i];
      }
    }
    const features = total ? round(1 - overlap / total) : null;
    return {
      op,
      mirror,
      turnDegrees: 90 * turn,
      masks,
      features,
      summedMismatchArea: round((total - overlap) / area),
      extentDifference: masks.extent!,
    };
  });
  const selected = [...alignments].sort(
    (x, y) =>
      x.extentDifference - y.extentDifference ||
      (x.features ?? 0) - (y.features ?? 0) ||
      x.op - y.op,
  )[0];
  const describe = (p: typeof a) => ({
    width: p.w,
    height: p.h,
    medianHeight: p.median,
    unknownWater: p.unknown,
  });
  return {
    reference: describe(a),
    candidate: describe(b),
    liquidKnown,
    selected,
    alignments,
    scope:
      "Survey cell areas, centred and scaled by longest side. Mirror X then rotate CCW. Minimise extent difference then pooled relief, cliff and water Jaccard distance. Heights relative to each median by at least one unit. Null means absent or unverified. No art or release decision.",
  };
}

function oriented(b: ReturnType<typeof profile>, x: number, y: number, op: number) {
  const turn = op % 4;
  const w = turn % 2 ? b.h : b.w,
    h = turn % 2 ? b.w : b.h;
  if (x < 0 || y < 0 || x >= w || y >= h) return 0;
  // Undo counter-clockwise rotation before the X mirror.
  const u = turn === 0 ? x : turn === 1 ? y : turn === 2 ? b.w - 1 - x : b.w - 1 - y;
  const v = turn === 0 ? y : turn === 1 ? b.h - 1 - x : turn === 2 ? b.h - 1 - y : x;
  return b.bits[v * b.w + (op >= 4 ? b.w - 1 - u : u)];
}

// Render only the selected alignment. Distances use exact areas above,
// independent of display resolution or the survey's vertex density.
export function geographyOverlays(reference: Grid, candidate: Grid, op: number) {
  if (!Number.isInteger(op) || op < 0 || op >= 8) throw Error("WORLD_GEOGRAPHY_ORIENTATION");
  const profiles = [profile(reference), profile(candidate)];
  const size = 512;
  const colors = [0x182636, 0xffb665, 0x52cfdb, 0xf6f5e9];
  const panels = layers.slice(1, profiles.some((p) => p.unknown) ? 4 : 5).map((layer, i) => ({
    layer,
    bit: 1 << (i + 1),
    data: Buffer.alloc(size * size * 3),
    size,
  }));
  const samples = profiles.map((p, i) => {
    const pose = i ? op : 0;
    const cols = pose % 2 ? p.h : p.w,
      rows = pose % 2 ? p.w : p.h;
    const axis = (n: number) =>
      Int32Array.from({ length: size }, (_, k) =>
        Math.floor(((k + 0.5) / size - 0.5) * p.span + n / 2),
      );
    return { p, pose, x: axis(cols), y: axis(rows) };
  });
  const [a, b] = samples;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const first = oriented(a.p, a.x[i], a.y[j], a.pose);
      const second = oriented(b.p, b.x[i], b.y[j], b.pose);
      const offset = ((size - 1 - j) * size + i) * 3;
      for (const panel of panels) {
        const code = Number(!!(first & panel.bit)) + 2 * Number(!!(second & panel.bit));
        const rgb = first | second ? colors[code] : 0x0b121a;
        panel.data[offset] = rgb >>> 16;
        panel.data[offset + 1] = (rgb >>> 8) & 255;
        panel.data[offset + 2] = rgb & 255;
      }
    }
  return panels;
}
