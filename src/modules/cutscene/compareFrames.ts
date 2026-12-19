import type { CutsceneWorkspace } from "./workspace.js";

interface Region {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface FrameComparison {
  first: string;
  second: string;
  firstRegion?: Region;
  secondRegion?: Region;
  downsample?: boolean;
  threshold: number;
  maxChangedFraction?: number;
}

export async function compareFrames(workspace: CutsceneWorkspace, options: FrameComparison) {
  const { first, second, threshold, maxChangedFraction } = options;
  const { default: sharp } = await import("sharp");
  const read = async (file: string, area?: Region) => {
    const src = await workspace.workspace.binary.read(file);
    if (!src.bytes.length || src.bytes.length > 32 * 1024 * 1024)
      throw Error("CUTSCENE_FRAME_SIZE");
    const buf = sharp(src.bytes, { limitInputPixels: 4096 * 2160 });
    const meta = await buf.metadata();
    if ((meta.format !== "png" && meta.format !== "jpeg") || (meta.pages ?? 1) !== 1)
      throw Error("CUTSCENE_FRAME_FORMAT: single PNG or JPEG required");
    const region = area ?? { left: 0, top: 0, width: meta.width, height: meta.height };
    const { left, top, width, height } = region;
    if (
      ![left, top, width, height].every(Number.isSafeInteger) ||
      left < 0 ||
      top < 0 ||
      width < 1 ||
      height < 1 ||
      left + width > meta.width ||
      top + height > meta.height
    )
      throw Error("CUTSCENE_FRAME_REGION: " + file);
    const image = area ? buf.extract(region) : buf;
    return { image, region, format: meta.format };
  };
  const a = await read(first, options.firstRegion);
  const b = await read(second, options.secondRegion);
  const aw = a.region.width,
    ah = a.region.height,
    bw = b.region.width,
    bh = b.region.height;
  const resized = aw !== bw || ah !== bh;
  if (resized && !options.downsample) throw Error("CUTSCENE_FRAME_DIMENSIONS");
  if (aw * bh !== ah * bw)
    throw Error("CUTSCENE_FRAME_ASPECT: match the two camera gates before resizing");
  const width = Math.min(aw, bw),
    height = Math.min(ah, bh);
  async function pixels(frame: typeof a) {
    const src =
      frame.region.width === width
        ? frame.image
        : frame.image.resize(width, height, { fit: "fill", kernel: "lanczos3" });
    const raw = await src
      .toColourspace("srgb")
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (raw.info.width !== width || raw.info.height !== height || raw.info.channels !== 3)
      throw Error("CUTSCENE_FRAME_DECODE");
    return raw.data;
  }
  const left = await pixels(a);
  const right = await pixels(b);
  let firstSum = 0,
    secondSum = 0,
    abs = 0,
    square = 0,
    changedPixels = 0,
    maximum = 0;
  const channelChanges = [0, 0, 0];
  for (let i = 0; i < left.length; i += 3) {
    let peak = 0;
    for (let c = 0; c < 3; c++) {
      const delta = right[i + c] - left[i + c],
        v = Math.abs(delta);
      channelChanges[c] += delta;
      firstSum += left[i + c];
      secondSum += right[i + c];
      peak = Math.max(peak, v);
      abs += v;
      square += v * v;
    }
    maximum = Math.max(maximum, peak);
    if (peak > threshold) changedPixels++;
  }
  const count = width * height;
  const changedFraction = changedPixels / count;
  return {
    first,
    second,
    width,
    height,
    threshold,
    changedPixels,
    changedFraction,
    maximum,
    meanAbsoluteError: abs / left.length,
    meanRgbDelta: (secondSum - firstSum) / left.length,
    rmse: Math.sqrt(square / left.length),
    channelDelta: channelChanges.map((v) => v / count),
    regions: [a.region, b.region],
    formats: [a.format, b.format],
    resampled: resized,
    ...(maxChangedFraction === undefined
      ? {}
      : { maxChangedFraction, passed: changedFraction <= maxChangedFraction }),
    engineValidated: false,
  };
}
