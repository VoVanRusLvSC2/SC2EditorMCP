import sharp from "sharp";
import type { WorldSpec } from "./plan.js";
import type { ViewRequest } from "./sceneReview.js";
import type { inspectNativeFrame } from "./nativeComparison.js";

export type LooseLight = {
  site: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
};
type Frame = Awaited<ReturnType<typeof inspectNativeFrame>>;
type Box = { left: number; top: number; width: number; height: number };
type Hit = {
  window: Box;
  size: [number, number];
  view: string;
  sha256: string;
  interaction: boolean;
  brightFraction: number;
  upper: number;
  surround: number;
};

export function spillWindow(
  light: LooseLight,
  c: ViewRequest["camera"],
  width: number,
  height: number,
) {
  if (c.yaw !== 180 || c.roll !== 0 || c.pitch <= 0 || c.pitch >= 90 || c.fov <= 0 || c.fov >= 180)
    return;
  // Liberty Floodlight, variation 2 at unit scale. Approximate the beam on local ground.
  const dx = light.x + 3 * Math.sin(light.rotation) - c.x;
  const dy = light.y - 3 * Math.cos(light.rotation) - c.y;
  const dz = light.z - c.z,
    theta = (c.pitch * Math.PI) / 180;
  const depth = c.distance + dy * Math.cos(theta) - dz * Math.sin(theta);
  if (depth <= 0) return;
  const scale = height / (2 * Math.tan((c.fov * Math.PI) / 360) * depth);
  const x = Math.round(width / 2 + scale * dx);
  const y = Math.round(height / 2 - scale * (dy * Math.sin(theta) + dz * Math.cos(theta)));
  const r = Math.round(1.7 * scale);
  if (r < 6 || Math.min(x, y, width - x, height - y) < r) return;
  return { left: x - r, top: y - r, width: 2 * r, height: 2 * r };
}

function sampleSpill(pixels: Buffer, imageWidth: number, imageHeight: number, window: Box) {
  const { top, left, width, height } = window;
  const histogram = new Uint32Array(256),
    outside = new Uint32Array(256);
  let bright = 0,
    ring = 0;
  for (let y = Math.max(0, top - height / 2); y < Math.min(imageHeight, top + 1.5 * height); y++)
    for (let x = Math.max(0, left - width / 2); x < Math.min(imageWidth, left + 1.5 * width); x++) {
      const value = pixels[y * imageWidth + x];
      if (x < left || x >= left + width || y < top || y >= top + height) {
        outside[value]++;
        ring++;
        continue;
      }
      histogram[value]++;
      if (value > 145) bright++;
    }
  const count = width * height;
  let upper = 0,
    total = histogram[0],
    surround = 0,
    acc = outside[0];
  while (total < count * 0.85) total += histogram[++upper];
  while (acc < ring * 0.5) acc += outside[++surround];
  const brightFraction = bright / count;
  return { upper, surround, brightFraction, count, ring };
}

// Re-measure the original screen area even when the candidate has no lamp there.
export async function compareSpill(before: Hit, bytes: Buffer) {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== before.size[0] || info.height !== before.size[1])
    throw Error("WORLD_SPILL_SIZE_CHANGED");
  const after = sampleSpill(data, info.width, info.height, before.window);
  const improved =
    after.brightFraction <= before.brightFraction * 0.5 &&
    after.upper <= before.upper - 15 &&
    Math.abs(after.surround - before.surround) <= 20;
  return { before, after, improved };
}

export async function reviewSpill(
  lights: LooseLight[],
  required: ViewRequest[],
  frames: { id: string; frame: Frame }[],
  verified: Set<string>,
) {
  const groups = lights.filter((light) =>
    lights.some((other) => other.site === light.site && other !== light),
  );
  const evidence = groups.map((light) => ({ light, hits: [] as Hit[], eyes: new Set<string>() }));
  // Decode each camera once. Don't retain a full-size raster for every view.
  for (const v of required) {
    if (v.phase !== "initial" || !verified.has(v.id)) continue;
    const frame = frames.find((f) => f.id === v.id)?.frame;
    const c = frame?.camera;
    if (!frame || frame.overview || !c?.target) continue;
    const eye = [c.target.x, c.target.y, c.target.z, c.pitch, c.yaw, c.distance].join("/");
    let pixels: Buffer | undefined;
    for (const { light, hits, eyes } of evidence) {
      if (light.site !== v.site || eyes.has(eye)) continue;
      const window = spillWindow(light, { ...c, ...c.target }, frame.width, frame.height);
      if (!window) continue;
      pixels ??= await sharp(frame.bytes).removeAlpha().greyscale().raw().toBuffer();
      const { upper, surround, brightFraction, count, ring } = sampleSpill(
        pixels,
        frame.width,
        frame.height,
        window,
      );
      if (ring < count || upper < 150 || brightFraction < 0.16 || upper - surround < 55) continue;
      hits.push({
        window,
        size: [frame.width, frame.height],
        view: v.id,
        sha256: frame.sha256,
        interaction: v.purpose === "interaction",
        brightFraction,
        upper,
        surround,
      });
      eyes.add(eye);
    }
  }
  return evidence.flatMap(({ light, hits }) =>
    hits.length >= 2 && hits.some((h) => h.interaction) ? [{ light, hits }] : [],
  );
}

export function spillRepair(spec: WorldSpec, findings: Awaited<ReturnType<typeof reviewSpill>>) {
  const candidate = structuredClone(spec);
  const changes = [];
  for (const { light, hits } of findings) {
    const scene = candidate.architecture?.sites[light.site]?.composition;
    if (!scene?.landmarkFrame || scene.omitSpareLight) continue;
    const at = { x: light.x, y: light.y };
    scene.omitSpareLight = { ...at, sha256: hits.find((h) => h.interaction)!.sha256 };
    changes.push({
      site: light.site,
      at,
      purpose: "Remove one redundant procedural floodlight after two bright views",
    });
  }
  if (!changes.length) throw Error("WORLD_REPAIR_NO_NEW_CHANGE");
  return { candidate, changes };
}
