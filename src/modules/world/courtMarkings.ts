import type { WorldSpec } from "./plan.js";
import { areaDistance } from "../../core/geometry.js";

export class CourtMarkingConflict extends Error {
  constructor(
    public readonly site: string,
    reason: "NO_SUPPORT" | "BUDGET" | "CAP",
    stats?: Record<string, number>,
  ) {
    super(
      "WORLD_COURT_MARKING_" + reason + ": " + site + (stats ? " " + JSON.stringify(stats) : ""),
    );
  }
}

// Only discard paint requested in the current repair. A failed user-authored
// marking remains an error. Recompute the plan hash before attempting a build.
export function dropCourtTrial(candidate: WorldSpec, original: WorldSpec, site: string) {
  const zone = candidate.zones.find((z) => z.id === site);
  const source = original.zones.find((z) => z.id === site);
  if (!zone?.courtMarkings || !source || source.courtMarkings) return false;
  delete zone.courtMarkings;
  return true;
}

type Point = { x: number; y: number };
// Paint a paired laboratory safety aisle or a staggered freight bay from the
// last approach tangent. Stop each stripe at the first obstruction. Never
// float a disconnected remainder across an island or a station.
export function courtMarkings(
  spec: WorldSpec,
  id: string,
  supported: (p: Point, material: string) => boolean,
) {
  const architecture = spec.architecture;
  const site = architecture?.sites[id];
  const role = site?.composition?.role;
  const zone = spec.zones.find((z) => z.id === id);
  const preset = typeof zone?.courtMarkings === "string" ? zone.courtMarkings : undefined;
  // Only an explicit paved-yard brief can classify an opaque native slot name.
  const explicit =
    !!preset &&
    zone?.biome === "engineered" &&
    ["base", "laboratory", "loading", "city"].includes(role ?? "");
  const court = architecture?.courts?.find((c) => c.site === id);
  const floor = spec.siteContours?.find((f) => f.zone === id && f.id === court?.footprint);
  if (
    !court ||
    !floor ||
    floor.grade ||
    floor.cliffLevel !== undefined ||
    !site?.actionArea ||
    (preset
      ? !explicit
      : !/Concrete|Pavement|Tiles|Grating|Mesh/i.test(floor.material) ||
        (role !== "laboratory" && role !== "loading"))
  )
    return [];
  const area = { type: "polygon" as const, points: floor.points };
  const lab = preset ? preset === "safety" : role === "laboratory";
  for (const gate of court.approaches) {
    const [a, b] = gate.points.slice(-2);
    if (!a || !b || Math.hypot(b.x - site.actionArea.x, b.y - site.actionArea.y) > 0.5) continue;
    const length = Math.hypot(a.x - b.x, a.y - b.y);
    if (length < 6) continue;
    const dx = (a.x - b.x) / length,
      dy = (a.y - b.y) / length;
    const point = (d: number, s: number) => ({
      x: b.x + d * dx - s * dy,
      y: b.y + d * dy + s * dx,
    });
    const rotation = (Math.atan2(dy, dx) + 2.5 * Math.PI) % (2 * Math.PI);
    const halfWidth = Math.min(3, Math.max(1.7, gate.width / 2));
    // Keep the entire interaction disc clear, including the first stripe.
    const start = Math.max(1.5, site.actionArea.radius + 0.5);
    let best: (Point & { rotation: number; variation: number })[] = [];
    for (const width of [halfWidth, halfWidth + 0.6, halfWidth - 0.6]) {
      if (width < 1.6) continue;
      let pair: typeof best = [];
      for (let d = start; d <= Math.min(length - 1, start + 10); d += 1.2) {
        const points = [point(d, -width), point(d, width)];
        if (points.some((at) => areaDistance(area, at) < 1 || !supported(at, floor.material))) {
          pair = [];
          continue;
        }
        pair.push(...points.map((at) => ({ ...at, rotation, variation: 1 })));
        if (pair.length > best.length) best = pair.slice();
        if (pair.length === 12) break;
      }
      if (best.length === 12) break;
    }
    if (best.length < 6) continue;
    if (preset === "landing") {
      // Bracket the destination on the cross axis. Each pair is atomic and
      // remains outside the interaction disc, even on a diagonal approach.
      const offset = site.actionArea.radius + 1;
      for (const depth of [-1.6, 0, 1.6]) {
        const pair = [point(depth, -offset), point(depth, offset)];
        if (
          pair.every(
            (p) =>
              areaDistance(area, p) >= 1.25 &&
              supported(p, floor.material) &&
              best.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 1.2),
          )
        )
          best.push(...pair.map((p) => ({ ...p, rotation, variation: 1 })));
      }
    } else if (!lab) {
      for (const [index, side] of [-1, 1].entries()) {
        const base = best[index ? 5 : 0];
        const at = { x: base.x - 2 * side * dy, y: base.y + 2 * side * dx };
        if (areaDistance(area, at) >= 1.6 && supported(at, floor.material))
          best.push({ ...at, rotation, variation: 21 });
      }
    }
    return best;
  }
  return [];
}
