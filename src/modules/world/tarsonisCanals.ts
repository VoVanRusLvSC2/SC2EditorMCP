import { areaDistance, segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2 } from "../terrain/types.js";
import { campaignPoolShape, type CampaignPool } from "./campaignPools.js";

/** Route a narrow navigable-water cut through the dry space left outside transport corridors. */
export function fitTarsonisCanal(
  basin: CampaignPool, limit: { minX: number; maxX: number; maxY: number },
  free: (point: Point2) => boolean, seed: number,
): CampaignPool | undefined {
  const pitch = 2;
  for (const halfWidth of [3.1, 2.75, 2.52]) {
    const gridKey = ({ x, y }: Point2) => x + "/" + y;
    const passable = new Map<string, Point2>();
    const radial = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [.72, .72], [-.72, .72], [.72, -.72], [-.72, -.72]];
    const drySpace = ({ x, y }: Point2) => radial.every(([dx, dy]) =>
      free({ x: x + dx * (halfWidth + .24), y: y + dy * (halfWidth + .24) }));
    for (let y = 6; y <= limit.maxY; y += pitch) for (let x = limit.minX; x <= limit.maxX; x += pitch) {
      const point = { x, y };
      if (drySpace(point)) passable.set(gridKey(point), point);
    }
    const distanceToBasin = (p: Point2) => Math.hypot(p.x - basin.x, p.y - basin.y);
    const start = [...passable.values()].filter(point => areaDistance(basin.outline ?? basin.bounds, point) > 1)
      .sort((a, b) => distanceToBasin(a) - distanceToBasin(b))[0];
    if (!start) continue;

    const seen = new Map<string, { before?: Point2; distance: number }>([[gridKey(start), { distance: 0 }]]);
    const queue = [start];
    for (const point of queue) {
      const here = seen.get(gridKey(point))!;
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const key = gridKey({ x: point.x + dx * pitch, y: point.y + dy * pitch });
        const next = passable.get(key);
        if (!next || seen.has(key) || !drySpace({ x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 })) continue;
        seen.set(key, { before: point, distance: here.distance + Math.hypot(dx, dy) * pitch });
        queue.push(next);
      }
    }
    const getPath = (end: Point2) => {
      const points = [];
      for (let node: Point2 | undefined = end; node; node = seen.get(gridKey(node))!.before) points.push(node);
      return points.reverse();
    };
    const paths = queue.filter(p => seen.get(gridKey(p))!.distance >= 7)
      .sort((a, b) => distanceToBasin(b) - distanceToBasin(a)).slice(0, 60).map(getPath);
    const candidates: { points: Point2[]; score: number }[] = [];
    const propose = (points: Point2[]) => {
      const end = points.at(-1)!;
      const span = Math.hypot(points[0].x - end.x, points[0].y - end.y);
      let length = 0;
      for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i-1].x, points[i].y - points[i-1].y);
      if (span < 14 || length < 20) return;
      candidates.push({ points, score: span + .32 * length - .085 * (points[0].y + end.y) +
        valueNoise(end.x / 16, end.y / 14, seed) });
    };
    for (const [i, a] of paths.entries()) {
      propose(a);
      for (const b of paths.slice(i + 1)) {
        let common = 0;
        while (common + 1 < a.length && common + 1 < b.length && a[common + 1] === b[common + 1]) common++;
        if (areaDistance(basin.outline ?? basin.bounds, a[common]) < .8) continue;
        propose([...a.slice(common + 1).reverse(), ...b.slice(common)]);
      }
    }
    for (const { points: path } of candidates.sort((a, b) => b.score - a.score).slice(0, 48)) {
      const end = path.at(-1)!;
      const points = [path[0]];
      for (let i = 1; i < path.length - 1; i++) {
        const a = points.at(-1)!, b = path[i], c = path[i + 1];
        if (segmentDistance(b, a, c) > .65) points.push(b);
      }
      points.push(end);
      const left = [], right = [];
      for (const [i, p] of points.entries()) {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const width = halfWidth + .29 * valueNoise(p.x / 6, p.y / 5, seed);
        const dx = (b.x - a.x) * width / length, dy = (b.y - a.y) * width / length;
        left.push({ x: p.x - dy, y: p.y + dx });
        right.push({ x: p.x + dy, y: p.y - dx });
      }
      const outline = [...left, ...right.reverse()];
      if (outline.length > 36) continue;
      let canal;
      try {
        canal = campaignPoolShape({ outline, bankWidth: 1.68 }, seed);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("WORLD_POOL_OUTLINE_")) continue;
        throw error;
      }
      const { minX, maxX, minY, maxY } = canal.bounds;
      let fits = outline.every(free);
      for (let y = minY; fits && y <= maxY; y += 1)
        for (let x = minX; fits && x <= maxX; x += 1) {
          const point = { x, y };
          if (areaDistance(canal.outline!, point) >= -.35 && !free(point)) fits = false;
        }
      if (fits) return { ...canal, channelPoints: points };
    }
  }
  return undefined;
}
