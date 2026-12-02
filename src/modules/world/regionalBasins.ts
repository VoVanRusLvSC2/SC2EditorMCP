import { valueNoise } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";

const slices = 16;

function nativeBankFits(shore: Point2[], roomAt: (point: Point2) => number) {
  for (let i = 0; i < shore.length; i++) {
    const a = shore[i], b = shore[(i + 1) % shore.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < .5) return false;
    const steps = Math.ceil(length);
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      if (roomAt({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }) < 3.5) return false;
    }
  }
  // The two shorelines have the same longitudinal stations. Check the land
  // between them as well, including the spaces between consecutive stations.
  for (let i = 0; i < slices; i++) {
    const a = shore[i], b = shore[(shore.length - i) % shore.length];
    const c = shore[i + 1], d = shore[shore.length - i - 1];
    const along = Math.ceil(Math.max(Math.hypot(c.x - a.x, c.y - a.y), Math.hypot(d.x - b.x, d.y - b.y)));
    for (let k = 0; k <= along; k++) {
      const f = k / along;
      const start = { x: a.x + (c.x - a.x) * f, y: a.y + (c.y - a.y) * f };
      const end = { x: b.x + (d.x - b.x) * f, y: b.y + (d.y - b.y) * f };
      const across = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y));
      for (let j = 1; j < across; j++) {
        const t = j / across;
        if (roomAt({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }) < 3.5) return false;
      }
    }
  }
  return true;
}

/** Fit connected valley and wetland silhouettes to a reserved compact basin. */
export function fitRegionalBasin(
  theme: "Agria" | "Redstone", origin: Point2, roomAt: (point: Point2) => number,
  long: number, short: number, phase: number, seed: number, index: number,
) {
  const volcanic = theme === "Redstone";
  const primary = index % 2 === 0;
  const centers = [{ x: 0, y: 0 }];
  for (const radius of [3, 6, 9]) for (let i = 0; i < 8; i++) {
    const angle = phase + i * Math.PI / 4;
    centers.push({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
  }
  let best: { outline: Point2[]; bankWidth: number } | undefined;
  let bestScore = -Infinity;
  for (let heading = 0; heading < 12; heading++) {
    const angle = phase + heading * Math.PI / 12;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    for (const bend of [-1, 1]) for (const stretch of volcanic ? [1.95, 1.68, 1.42, 1.22] : [1.72, 1.49, 1.28, 1.12]) {
      const span = stretch * (primary || !volcanic ? 1 : .9);
      const asymmetry = valueNoise(heading, bend, seed) * .12;
      const curve = Array.from({ length: slices * 2 }, (_, i) => {
        const theta = i * Math.PI / slices;
        const t = Math.cos(theta), s = Math.sin(theta);
        const rim = valueNoise(t * 4, s * 2.4, seed + index);
        const bay = Math.exp(-((t + .23) ** 2) / .17);
        const narrows = Math.exp(-((t - .16) ** 2) / .10);
        const centerline = volcanic
          ? bend * (.62 * Math.sin((t + .27) * Math.PI) + .29 * t)
          : bend * ((primary ? 1.08 : .57) * (t * t - .36) + .33 * t);
        const width = volcanic
          ? (primary ? 1.16 : .99) + .31 * t - .52 * narrows + (s * bend > 0 ? .30 * bay : 0)
          : (primary ? .96 : 1.15) + .13 * t - (s * bend > 0 ? .39 * bay : .08 * bay);
        const normal = short * (centerline + s * (width + .10 * rim + asymmetry));
        const axial = long * span * t;
        return { x: dx * axial - dy * normal, y: dy * axial + dx * normal };
      });
      for (const offset of centers) {
        const score = 14 * span - .35 * Math.hypot(offset.x, offset.y) +
          .65 * valueNoise(heading, bend, seed + index);
        if (score <= bestScore) continue;
        const center = { x: origin.x + offset.x, y: origin.y + offset.y };
        if (roomAt(center) < 4) continue;
        const outline = curve.map(point => ({ x: center.x + point.x, y: center.y + point.y }));
        if (!nativeBankFits(outline, roomAt)) continue;
        best = { outline, bankWidth: volcanic ? 2.15 : 2.55 };
        bestScore = score;
      }
    }
  }
  return best;
}
