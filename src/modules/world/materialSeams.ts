import type { TerrainState } from "../terrain/operations.js";
type Bounds = { left: number; right: number; bottom: number; top: number };
type Delta = (x0: number, y0: number, x1: number, y1: number) => number | undefined;

// Compare each 8-cell block boundary against equal-length strips on either side.
// Use the actual 8x8 mask texels per tile. The score is a review signal only:
// a straight quay or deliberately cut court may also be a strong edge.
export function scanMaterialSeams(b: Bounds, delta: Delta) {
  let visited = 0,
    unknown = 0,
    above = 0,
    energy = 0,
    control = 0,
    total = 0;
  const edges: { axis: string; line: number; from: number; length: number; peak: number }[] = [];
  for (const axis of ["x", "y"]) {
    const vertical = axis === "x";
    const lo = vertical ? b.left : b.bottom,
      hi = vertical ? b.right : b.top;
    for (let line = 8 * Math.ceil((lo + 1) / 8); line < hi - 1; line += 8) {
      let count = 0,
        peak = 0;
      const flush = (i: number) => {
        if (count >= 32) edges.push({ axis, line, from: (i - count) / 8, length: count / 8, peak });
        count = 0;
        peak = 0;
      };
      const end = 8 * (vertical ? b.top : b.right);
      for (let i = 8 * (vertical ? b.bottom : b.left); i < end; i++) {
        const at = (u: number) => (vertical ? delta(u - 1, i, u, i) : delta(i, u - 1, i, u));
        const mid = at(8 * line),
          left = at(8 * line - 4),
          right = at(8 * line + 4);
        total++;
        if (
          mid === undefined ||
          left === undefined ||
          right === undefined ||
          ![mid, left, right].every(Number.isFinite)
        ) {
          unknown++;
          flush(i);
          continue;
        }
        const baseline = (left + right) / 2;
        energy += mid;
        control += baseline;
        visited++;
        if (mid - baseline >= 0.27) {
          above++;
          count++;
          peak = Math.max(peak, mid - baseline);
        } else flush(i);
      }
      flush(end);
    }
  }
  edges.sort((a, b) => b.length - a.length || b.peak - a.peak);
  return {
    expected: total,
    visited,
    unknown,
    above,
    meanJump: visited ? energy / visited : null,
    meanControl: visited ? control / visited : null,
    extended: edges.length,
    examples: edges.slice(0, 20),
    status: unknown || !visited ? "unknown" : edges.length ? "review" : "clear",
  };
}

export function materialSeams(state: TerrainState, b: Bounds) {
  const masks = state.masks;
  if (!masks) return { status: "unknown", reason: "texture masks unavailable" };
  return scanMaterialSeams(b, (x, y, u, v) => {
    if (state.descriptor.blockSet(x >> 3, y >> 3) !== state.descriptor.blockSet(u >> 3, v >> 3))
      return undefined;
    let sum = 0;
    for (let i = 0; i < 8; i++) sum += Math.abs(masks.get(x, y, i) - masks.get(u, v, i));
    return sum / 30;
  });
}
