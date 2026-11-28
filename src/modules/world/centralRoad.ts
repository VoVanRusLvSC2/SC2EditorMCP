import { segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainOperation } from "../terrain/types.js";

type Road = { points: Point2[]; width: number; central?: boolean; kind?: string };
type Site = {
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  gates: { landing: Point2; center: Point2; top: Point2 }[];
};
const dist = (a: Point2, b: Point2) => Math.hypot(b.x - a.x, b.y - a.y);
const mix = (a: Point2, b: Point2, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const snap = (p: Point2) => ({ x: Math.round(p.x * 4) / 4, y: Math.round(p.y * 4) / 4 });

export function selectCentralRoad(roads: Road[], width: number, height: number) {
  const specified = roads.flatMap((r, i) => (r.central ? [i] : []));
  if (specified.length > 1) throw Error("WORLD_DEFENSE_MULTIPLE_CENTRAL_ROADS");
  if (specified.length) {
    const i = specified[0];
    if (roads[i].kind && roads[i].kind !== "road")
      throw Error("WORLD_DEFENSE_CENTRAL_REQUIRES_ROAD");
    return i;
  }
  const center = { x: width / 2, y: height / 2 },
    radius = Math.min(width, height) * 0.36;
  let best = -1,
    score = 0;
  roads.forEach((road, i) => {
    if (road.kind && road.kind !== "road") return;
    const value = road.points.slice(1).reduce((sum, p, j) => {
      const from = road.points[j],
        weight = Math.max(0, 1 - segmentDistance(center, from, p) / radius);
      return sum + dist(from, p) * weight;
    }, 0);
    if (value > score) {
      score = value;
      best = i;
    }
  });
  return best;
}

// Keep attack lanes and all four cells of a native ramp usable while narrowing the visible wheel track.
export function shapeCentralRoad(
  road: Road,
  bases: Site[],
  width: number,
  height: number,
  obstacles: (Point2 & { radius: number })[],
  seed: number,
  crossing?: { from: Point2; to: Point2 },
) {
  const { points } = road,
    paintWidth = Math.min(road.width, Math.max(2.25, Math.min(3.5, road.width * 0.72)));
  const outside = (p: Point2) =>
    p.x >= 4 &&
    p.x <= width - 4 &&
    p.y >= 4 &&
    p.y <= height - 4 &&
    !bases.some(
      (b) =>
        p.x >= b.bounds.minX - 3 &&
        p.x <= b.bounds.maxX + 3 &&
        p.y >= b.bounds.minY - 3 &&
        p.y <= b.bounds.maxY + 3,
    ) &&
    !bases.some((b) => b.gates.some((g) => dist(g.landing, p) < 3.2)) &&
    !obstacles.some((q) => dist(p, q) < q.radius + road.width / 2 + 1) &&
    (!crossing || segmentDistance(p, crossing.from, crossing.to) >= 4.5);
  const bent: Point2[] = [points[0]];
  let remaining = Math.max(0, 72 - points.length);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      length = dist(a, b);
    if (remaining >= 2 && length >= 9) {
      const offsets = length >= 15 ? [0.33, 0.68] : [0.52];
      const side = valueNoise(i, 31, seed) < 0 ? -1 : 1;
      for (const [j, t] of offsets.entries()) {
        const mid = mix(a, b, t),
          amplitude = Math.min(3.1, length * 0.19) * (j ? -side : side);
        const p = snap({
          x: mid.x - ((b.y - a.y) / length) * amplitude,
          y: mid.y + ((b.x - a.x) / length) * amplitude,
        });
        if (outside(mid) && outside(p)) {
          bent.push(p);
          remaining--;
        }
      }
    }
    bent.push(b);
  }
  const rounded: Point2[] = [bent[0]];
  let extra = Math.max(0, 96 - bent.length);
  for (let i = 1; i < bent.length - 1; i++) {
    const a = bent[i - 1],
      b = bent[i],
      c = bent[i + 1],
      ab = dist(a, b),
      bc = dist(b, c);
    const radius = Math.min(2.4, ab * 0.29, bc * 0.29);
    if (extra > 0 && radius >= 0.65 && outside(b)) {
      const enter = snap(mix(b, a, radius / ab)),
        leave = snap(mix(b, c, radius / bc));
      if (outside(enter) && outside(leave) && segmentDistance(b, enter, leave) > 0.12) {
        rounded.push(enter, leave);
        extra--;
        continue;
      }
    }
    rounded.push(b);
  }
  rounded.push(bent.at(-1)!);
  return {
    ...road,
    central: true,
    paintWidth,
    points: rounded.filter((p, i) => !i || dist(p, rounded[i - 1]) > 0.01),
  };
}

// Round corners without moving the native ramp axes or cutting through protected ground.
export function roundRoadTurns(points: Point2[], fixed: ReadonlySet<Point2>, clear: (p: Point2) => boolean) {
  const rounded = [points[0]];
  let extra = 100 - points.length;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const incoming = dist(a, b), outgoing = dist(b, c);
    const tangent = Math.min(3.2, incoming * .39, outgoing * .39);
    const heading = ((b.x-a.x)*(c.x-b.x) + (b.y-a.y)*(c.y-b.y)) / (incoming * outgoing);
    if (extra >= 3 && tangent >= .85 && heading < .86 && heading > -.96 && !fixed.has(b)) {
      const enter = mix(b, a, tangent / incoming), leave = mix(b, c, tangent / outgoing);
      const curve = [0, 1/3, 2/3, 1].map(t => mix(mix(enter, b, t), mix(b, leave, t), t));
      if (curve.every((p, j) => {
        if (!j) return clear(p);
        const previous = curve[j - 1], steps = Math.ceil(2 * dist(p, previous));
        return Array.from({ length: steps }, (_, k) => mix(previous, p, (k + 1) / steps)).every(clear);
      })) {
        rounded.push(...curve);
        extra -= 3;
        continue;
      }
    }
    rounded.push(b);
  }
  rounded.push(points.at(-1)!);
  return rounded;
}

// Imported defense maps may already have a much wider painted road baked into the surface.
export function reclaimCentralRoad(oldRoad: Road, bases: Site[], seed: number): TerrainOperation[] {
  const protectedAreas = bases.map((b) => ({ type: "rectangle" as const, ...b.bounds }));
  const area = { type: "corridor" as const, points: oldRoad.points, width: oldRoad.width + 8 };
  return [
    {
      op: "texture.blend",
      texture: "MarSaraDirt",
      area,
      strength: 0.96,
      edgeBlend: 2.9,
      protectedAreas,
    },
    ...([
      ["DirtCracked", 0.65, 5.8],
      ["Rocky", 0.46, 7.1],
      ["Sand", 0.37, 8.2],
    ] as const).map(([id, strength, wavelength], i) => ({
      op: "texture.blend" as const,
      texture: "MarSara" + id,
      area,
      strength,
      edgeBlend: 2.9,
      protectedAreas,
      pattern: {
        seed: (seed + 17 * i) & 0x7fffffff,
        wavelength,
        threshold: -0.13,
        transition: 0.49,
      },
    })),
  ];
}
