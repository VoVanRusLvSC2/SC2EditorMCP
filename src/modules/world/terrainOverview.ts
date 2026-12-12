import sharp from "sharp";
import { readArchiveEntry } from "../../archive/archiveAdapter.js";
import { HeightMap, TerrainDescriptor } from "../terrain/document.js";
import type { inspectNativeFrame } from "./nativeComparison.js";

type Frame = Awaited<ReturnType<typeof inspectNativeFrame>>;
type Ground = Pick<HeightMap, "width" | "height" | "z">;

// The only supported pose is the editor's north-up, near-vertical camera.
// Check actual heights (including the last row/column), not a flat proxy.
export async function inspectTerrainExtent(ground: Ground, frame: Frame) {
  const c = frame.camera,
    t = c?.target;
  if (
    frame.overview ||
    !c ||
    !t ||
    c.pitch < 88 ||
    c.pitch > 90 ||
    c.yaw !== 180 ||
    c.roll !== 0 ||
    c.fov < 1 ||
    c.fov > 100 ||
    c.distance <= 0
  )
    throw Error("WORLD_TERRAIN_OVERVIEW_POSE");
  const { width, height } = frame;
  const theta = (c.pitch * Math.PI) / 180,
    cos = Math.cos(theta),
    sin = Math.sin(theta);
  const focal = (height * 0.5) / Math.tan((c.fov * Math.PI) / 360);
  const w = ground.width - 1,
    h = ground.height - 1;
  const { data, info } = await sharp(frame.bytes)
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height || info.channels !== 1)
    throw Error("WORLD_TERRAIN_OVERVIEW_SIZE");
  const sides = ["west", "east", "south", "north"].map((side) => ({
    side,
    samples: 0,
    matched: 0,
  }));
  let vertices = 0,
    margin = Infinity,
    minScale = Infinity;
  for (let y = 0; y <= h; y++)
    for (let x = 0; x <= w; x++) {
      const z = ground.z(x, y) - t.z,
        dy = y - t.y,
        depth = c.distance + dy * cos - z * sin;
      const scale = focal / depth;
      const u = width / 2 + (x - t.x) * scale,
        v = height / 2 - (dy * sin + z * cos) * scale;
      const border = Math.min(u, v, width - u, height - v);
      if (!(depth > 0 && border >= 8 && scale >= 2)) throw Error("WORLD_TERRAIN_OVERVIEW_CLIPPED");
      margin = Math.min(margin, border);
      minScale = Math.min(minScale, scale);
      vertices++;
      if (x > 0 && x < w && y > 0 && y < h) continue;
      if ((x === 0 || x === w) && (y === 0 || y === h)) continue;
      const side = x === 0 ? 0 : x === w ? 1 : y === 0 ? 2 : 3;
      const dx = side === 0 ? 1 : side === 1 ? -1 : 0,
        dyPixel = side === 2 ? -1 : side === 3 ? 1 : 0;
      const pixel = (n: number) =>
        data[Math.floor(v + dyPixel * n) * width + Math.floor(u + dx * n)];
      // Require a visible transition from background to terrain at each side.
      // A black frame, full-bleed crop or mismatched field of view must fail.
      const pad = Math.min(Math.floor(border) - 1, Math.max(5, Math.round(scale * 1.35)));
      sides[side].samples++;
      if (pixel(-pad) <= 4 && pixel(pad) > 10) sides[side].matched++;
    }
  if (sides.some((s) => s.samples < 7 || s.matched / s.samples < 0.9))
    throw Error("WORLD_TERRAIN_OVERVIEW_BOUNDARY");
  return {
    vertices,
    columns: w,
    rows: h,
    minPixelsPerUnit: minScale,
    minimumMargin: margin,
    sides,
    scope:
      "Projected terrain vertices and four raster borders only. Object filters, occlusion and art approval are unverified.",
  };
}

async function archivedGround(archive: string) {
  const xml = await readArchiveEntry(archive, "t3Terrain.xml");
  const terrain = new TerrainDescriptor(xml.toString("utf8"));
  if (
    terrain.offset[0] !== 0 ||
    terrain.offset[1] !== 0 ||
    terrain.scale[0] !== 1 ||
    terrain.scale[1] !== 1
  )
    throw Error("WORLD_TERRAIN_OVERVIEW_TRANSFORM");
  return new HeightMap(await readArchiveEntry(archive, "t3HeightMap"), terrain);
}
export async function compareTerrainExtent(a: string, b: string, left: Frame, right: Frame) {
  if (
    !left.camera?.target ||
    !right.camera?.target ||
    left.width !== right.width ||
    left.height !== right.height ||
    left.camera.target.x !== right.camera.target.x ||
    left.camera.target.y !== right.camera.target.y ||
    left.camera.target.z !== right.camera.target.z
  )
    throw Error("WORLD_TERRAIN_OVERVIEW_MISMATCH");
  const reference = await inspectTerrainExtent(await archivedGround(a), left);
  const candidate = await inspectTerrainExtent(await archivedGround(b), right);
  if (reference.columns !== candidate.columns || reference.rows !== candidate.rows)
    throw Error("WORLD_TERRAIN_OVERVIEW_MISMATCH");
  return { reference, candidate };
}
