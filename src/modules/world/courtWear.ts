import type { WorldSpec } from "./plan.js";
import { areaDistance, gridAreaRows } from "../terrain/geometry.js";

// Dress only repeated yard finishes. Align wear with the actual entrance,
// never with the map grid. Keep the requested floor dominant under every mark.
export function courtWear(spec: WorldSpec, id: string) {
  const contours = spec.siteContours;
  const site = spec.architecture?.sites[id];
  const role = site?.composition?.role;
  const contract = spec.architecture?.courts?.find((c) => c.site === id);
  const floor = contours?.find((c) => c.id === contract?.footprint && c.zone === id);
  const palette = spec.zones.find((z) => z.id === id)?.materials;
  if (
    !contours ||
    !floor ||
    !contract ||
    !palette?.continuousGround ||
    !role ||
    !site?.actionArea ||
    !["city", "loading", "laboratory", "base"].includes(role) ||
    floor.grade ||
    floor.cliffLevel !== undefined ||
    (floor.strength ?? 0.96) < 0.9 ||
    spec.architecture!.courts!.filter((c) =>
      contours.some((f) => f.id === c.footprint && f.material === floor.material),
    ).length < 2
  )
    return [];
  const area = { type: "polygon" as const, points: floor.points };
  const marks: typeof contours = [];
  for (const [gate, approach] of contract.approaches.entries()) {
    const [a, b] = approach.points.slice(-2);
    if (!a || !b) continue;
    const length = Math.hypot(a.x - b.x, a.y - b.y);
    if (length < 4) continue;
    const dx = (a.x - b.x) / length,
      dy = (a.y - b.y) / length;
    const at = (d: number, lateral: number) => ({
      x: b.x + dx * d - dy * lateral,
      y: b.y + dy * d + dx * lateral,
    });
    // Find the contiguous interior from the action point outwards. A concave
    // court may have several intersections with the same approach line.
    const loading = role === "loading",
      lab = role === "laboratory";
    const lanes = loading ? [-1.6, 1.6] : lab ? [-2.25, 2.25] : [0];
    const half = loading ? 0.84 : lab ? 0.85 : Math.min(2.2, approach.width * 0.4);
    const texture = lab ? palette.trim : palette.road;
    if (!texture || texture === floor.material) continue;
    const start = Math.max(2, site.actionArea.radius * (lab ? 1.3 : loading ? 0.55 : 0.95));
    let end = start;
    for (let d = start; d <= length; d += 0.25) {
      if (areaDistance(area, at(d, 0)) < half + Math.max(...lanes) + 0.5) break;
      end = d;
    }
    if (end - start < 3) continue;
    for (const [lane, off] of lanes.entries()) {
      const name = "Wear" + spec.zones.findIndex((z) => z.id === id) + "G" + gate + "L" + lane;
      if (contours.length + marks.length >= 80 || contours.some((c) => c.id === name)) continue;
      const points = [
        at(start, off - half),
        at(end - 0.35, off - half),
        at(end, off + half),
        at(start + 0.45, off + half),
      ].map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
      if (
        points.some((p, i) => {
          const q = points[(i + 1) % 4],
            r = points[(i + 2) % 4];
          if ((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) <= 0) return true;
          for (let t = 0; t <= 32; t++)
            if (
              areaDistance(area, {
                x: p.x + ((q.x - p.x) * t) / 32,
                y: p.y + ((q.y - p.y) * t) / 32,
              }) < 0.25
            )
              return true;
          return false;
        }) ||
        !gridAreaRows({ type: "polygon", points }, 2).length
      )
        continue;
      marks.push({
        id: name,
        zone: id,
        purpose: "Surface wear along " + approach.id,
        points,
        material: texture,
        edgeBlend: half * 0.72,
        strength: lab ? 0.26 : loading ? 0.4 : 0.36,
      });
    }
  }
  return marks;
}
