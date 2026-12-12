import { parseState } from "../terrain/operations.js";
import { compileWorldSurface } from "./surface.js";

type State = Pick<ReturnType<typeof parseState>, "heights" | "visibility">;
type SurfaceInputs = Parameters<typeof compileWorldSurface>;

// Keep every locked input identical, including the seed, roads, grading and
// fixed formations. Only remove landscape features owned by editable sites.
export function editableRelief(
  sites: ReadonlySet<string>,
  [spec, layout, sets, campaign, structures, palettes]: SurfaceInputs,
  compiled?: ReturnType<typeof compileWorldSurface>,
) {
  const features = campaign?.features.filter((f) => !sites.has(f.zone));
  if (!campaign || !features || features.length === campaign.features.length)
    return reliefDelta(spec.width, spec.height);
  const surface =
    compiled ?? compileWorldSurface(spec, layout, sets, campaign, structures, palettes);
  const baseline = compileWorldSurface(
    spec,
    layout,
    sets,
    { ...campaign, features },
    structures,
    palettes,
  );
  return reliefDelta(spec.width, spec.height, {
    surface: parseState(surface.files),
    baseline: parseState(baseline.files),
  });
}

export function reliefDelta(w: number, h: number, pair?: { surface: State; baseline: State }) {
  const bits = new Uint8Array(w * h).fill(1);
  let raised = 0,
    lowered = 0,
    cliff = 0;
  if (pair) {
    const { surface: a, baseline: b } = pair;
    for (const state of [a, b])
      if (state.heights.width !== w + 1 || state.heights.height !== h + 1)
        throw Error("WORLD_TERRAIN_RELIEF_GRID");
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let mesh = ((a.visibility?.raw(x, y) ?? 0) & 1) !== ((b.visibility?.raw(x, y) ?? 0) & 1);
        let delta = 0;
        for (let j = y; j <= y + 1; j++)
          for (let i = x; i <= x + 1; i++) {
            delta += a.heights.z(i, j) - b.heights.z(i, j);
            mesh ||= (a.heights.mask(i, j) & 255) !== (b.heights.mask(i, j) & 255);
          }
        if (!Number.isFinite(delta)) throw Error("WORLD_TERRAIN_RELIEF_HEIGHT");
        if (delta >= 4) raised++;
        if (delta <= -4) lowered++;
        if (mesh) cliff++;
        bits[y * w + x] |= (delta >= 4 ? 2 : delta <= -4 ? 4 : 0) | (mesh ? 8 : 0);
      }
  }
  return {
    w,
    h,
    bits,
    median: 0,
    unknown: w * h,
    span: Math.max(w, h),
    counts: { raised, lowered, cliff },
  };
}
