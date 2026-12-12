import sharp from "sharp";
import type { ViewRequest } from "./sceneReview.js";
// A dark scene can contain shadows. Count only long runs connected to the outside,
// then require a substantial set of rows. An empty frame cannot be repaired by zoom.
export async function inspectFrameBorder(bytes: Buffer, view: ViewRequest) {
  const {
    data,
    info: { width: w, height: h },
  } = await sharp(bytes, { limitInputPixels: 32 * 1024 * 1024 })
    .resize({ width: 480, withoutEnlargement: true })
    .flatten({ background: "#000" })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const black = (x: number, y: number) => {
    const k = 3 * (y * w + x);
    return data[k] <= 2 && data[k + 1] <= 2 && data[k + 2] <= 2;
  };
  const left = [],
    right = [];
  for (let y = 0; y < h; y++) {
    let l = 0,
      r = 0;
    while (l < w && black(l, y)) l++;
    while (r < w && black(w - 1 - r, y)) r++;
    left.push(l / w);
    right.push(r / w);
  }
  function edge(a: number[]) {
    a.sort((x, y) => y - x);
    return a[Math.floor(h * 0.12)] >= 0.018 ? a[Math.floor(h * 0.02)] : 0;
  }
  const west = edge(left),
    east = edge(right),
    cut = Math.max(west, east);
  if (!cut) return;
  const distance = Math.floor(view.camera.distance * (1 - 2 * cut) * 0.91);
  return {
    id: view.id,
    site: view.site,
    west,
    east,
    camera: distance >= 18 && distance < view.camera.distance ? { ...view.camera, distance } : null,
  };
}
