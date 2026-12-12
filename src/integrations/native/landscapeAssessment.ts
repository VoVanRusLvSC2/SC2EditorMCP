import sharp from "sharp";
import { createHash } from "node:crypto";

/** Image-space measurements on the native frame, before minimap fitting or letterboxing. */
export async function assessLandscapeComposition(png: Buffer) {
  const { data, info } = await sharp(png, { limitInputPixels: 64 * 1024 * 1024 })
    .resize({ width: 192, height: 192, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#000" })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const brightness = (at: number) =>
    0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2];
  // Use the entire unpadded frame. Nine sector medians alone hide blown highlights.
  const histogram = new Uint32Array(256);
  const regions = [];
  for (let row = 0; row < 3; row++)
    for (let column = 0; column < 3; column++) {
      const x0 = Math.floor((column * info.width) / 3),
        x1 = Math.floor(((column + 1) * info.width) / 3);
      const y0 = Math.floor((row * info.height) / 3),
        y1 = Math.floor(((row + 1) * info.height) / 3);
      const levels: number[] = [];
      let edges = 0,
        pairs = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const i = (y * info.width + x) * 3,
            l = brightness(i);
          histogram[Math.round(l)]++;
          levels.push(l);
          if (x > x0) {
            edges += Math.abs(l - brightness(i - 3));
            pairs++;
          }
          if (y > y0) {
            edges += Math.abs(l - brightness(i - info.width * 3));
            pairs++;
          }
        }
      if (!levels.length) continue;
      levels.sort((a, b) => a - b);
      const quantile = (q: number) => levels[Math.floor((levels.length - 1) * q)];
      regions.push({
        row,
        column,
        medianLuma: Math.round(quantile(0.5)),
        tonalRange: Math.round(quantile(0.9) - quantile(0.1)),
        edgeContrast: Number((edges / Math.max(1, pairs)).toFixed(2)),
      });
    }
  const ranked = [...regions].sort((a, b) => b.edgeContrast - a.edgeContrast);
  // Long straight material transitions may also be intentional deck edges.
  const alignedEdges = [];
  for (const axis of ["x", "y"] as const) {
    const across = axis === "x" ? info.width : info.height;
    const along = axis === "x" ? info.height : info.width;
    const jumps = Array.from({ length: across }, (_, k) => {
      if (!k) return 0;
      let total = 0;
      for (let j = 0; j < along; j++) {
        const i = (axis === "x" ? j * info.width + k : k * info.width + j) * 3;
        total += Math.abs(brightness(i) - brightness(i - (axis === "x" ? 3 : 3 * info.width)));
      }
      return total / along;
    });
    for (let k = 3; k < across - 3; k++) {
      const local = [k - 3, k - 2, k - 1, k + 1, k + 2, k + 3]
        .map((i) => jumps[i])
        .sort((a, b) => a - b);
      if (
        jumps[k] < 7 ||
        jumps[k] < 1.4 * Math.max(1, local[3]) ||
        jumps[k] <= jumps[k - 1] ||
        jumps[k] < jumps[k + 1]
      )
        continue;
      alignedEdges.push({
        axis,
        positionFraction: Number((k / across).toFixed(3)),
        meanJump: Number(jumps[k].toFixed(2)),
      });
    }
  }
  alignedEdges.sort((a, b) => b.meanJump - a.meanJump);
  let p99Luma = 0;
  let rank = Math.ceil(info.width * info.height * 0.99);
  while (p99Luma < 255 && rank > histogram[p99Luma]) rank -= histogram[p99Luma++];
  const findings: string[] = [];
  if (p99Luma >= 245) findings.push("inspect_near_white_highlights");
  if (alignedEdges.length) findings.push("inspect_straight_material_or_structure_edges");
  if (regions.every((r) => r.tonalRange < 18)) findings.push("low_tonal_separation");
  // Compare the reported hundredths exactly, including values such as 3.57 - 1.57.
  if (
    ranked.length &&
    Math.round(ranked[0].edgeContrast * 100) - Math.round(ranked.at(-1)!.edgeContrast * 100) < 200
  )
    findings.push("little_spatial_detail_variation");
  if (regions.every((r) => r.medianLuma < 20)) findings.push("predominantly_dark");
  return {
    frameSha256: createHash("sha256").update(png).digest("hex"),
    regions,
    p99Luma,
    findings,
    alignedEdges: alignedEdges.slice(0, 4),
    strongestDetail: ranked[0],
    scope:
      "Image-space contrast and distribution of detail. Rows start at the top. Review findings against the intended lighting and focal area.",
  };
}
