import type { WorldLayout, WorldSpec } from "./plan.js";
import { routeEdgeDistance, seedFor } from "./worldGeometry.js";
type Point = { x: number; y: number };
const rock = (id: string) => id === "RockSmall" || id === "Rock" || id === "RockLarge";

// Preserve counts and quartiles only. Distance to the nearest rock, not
// proximity to other plants, tests whether the rock is a useful anchor.
export function rockAssociation(
  objects: readonly { kind: string; Type?: string; Position?: string }[],
) {
  const rocks: Point[] = [],
    plants: Point[] = [];
  for (const o of objects) {
    if (
      o.kind !== "ObjectDoodad" ||
      !o.Type ||
      !o.Position ||
      !(rock(o.Type) || o.Type === "Brambles")
    )
      continue;
    const [x, y] = o.Position.split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    (rock(o.Type) ? rocks : plants).push({ x, y });
  }
  if (!rocks.length || plants.length < 2) return;
  const distances = plants
    .map((p) => {
      let d = Infinity;
      for (const r of rocks) d = Math.min(d, Math.hypot(p.x - r.x, p.y - r.y));
      return d;
    })
    .sort((a, b) => a - b);
  function q(f: number) {
    const n = f * (distances.length - 1),
      lo = Math.floor(n);
    return (
      Math.round(1000 * (distances[lo] + (n - lo) * (distances[Math.ceil(n)] - distances[lo]))) /
      1000
    );
  }
  return {
    rocks: rocks.length,
    plants: plants.length,
    near: q(0.25),
    median: q(0.5),
    far: q(0.75),
  };
}
type Stats = NonNullable<ReturnType<typeof rockAssociation>>;
export function supportsRockFringe(s: Stats) {
  return (
    s.rocks >= 16 &&
    s.plants >= 4 &&
    s.plants * 4 <= s.rocks &&
    s.near > 0 &&
    s.near <= s.median &&
    s.median <= s.far &&
    s.far <= 3
  );
}

export function fringeProposals(
  spec: WorldSpec,
  layout: WorldLayout,
  existing: readonly { catalogId?: string; position?: Point }[],
) {
  const plans: {
    site: string;
    limit: number;
    props: (Point & { actor: string; rotation: number; scale: number; role: string })[];
  }[] = [];
  if (!spec.architecture?.referenceMode) return plans;
  for (const [index, zone] of layout.zones.entries()) {
    const c = spec.architecture.sites[zone.id]?.composition;
    const stats = c?.rockFringe;
    if (
      !stats ||
      !supportsRockFringe(stats) ||
      c.evidence !== "measured" ||
      c.surroundingsBasis !== "rockPass" ||
      !zone.density ||
      !zone.actors.includes("Brambles")
    )
      continue;
    const owned = (p: Point) =>
      p.x >= 1 &&
      p.y >= 1 &&
      p.x < spec.width - 1 &&
      p.y < spec.height - 1 &&
      layout.blocks[Math.floor(p.y / 8) * (spec.width / 8) + Math.floor(p.x / 8)] === index;
    const anchors: Point[] = [];
    let present = 0;
    for (const item of existing) {
      if (!item.catalogId || !item.position || !owned(item.position)) continue;
      if (rock(item.catalogId)) anchors.push(item.position);
      if (item.catalogId === "Brambles") present++;
    }
    // Existing foliage wins. Never delete or relocate an authored pocket.
    const limit = Math.min(48, Math.round((anchors.length * stats.plants) / stats.rocks) - present);
    if (limit <= 0) continue;
    const props = [];
    for (const [i, p] of anchors.entries()) {
      const n = seedFor(spec.seed, "rock-cover/" + zone.id + "/" + i) >>> 0;
      for (let k = 0; k < 4; k++) {
        const radius = k % 2 ? stats.far : stats.median;
        const rotation = 2 * Math.PI * ((n % 65536) / 65536 + k / 4);
        const point = {
          x: p.x + radius * Math.cos(rotation),
          y: p.y + radius * Math.sin(rotation),
        };
        if (!owned(point) || layout.routes.some((route) => routeEdgeDistance(point, route) < 2))
          continue;
        props.push({
          ...point,
          actor: "Brambles",
          rotation,
          scale: 0.72 + (0.24 * (n >>> 16)) / 65536,
          role: "woodland-scenic-edge",
        });
        break;
      }
    }
    plans.push({ site: zone.id, props, limit });
  }
  return plans;
}
