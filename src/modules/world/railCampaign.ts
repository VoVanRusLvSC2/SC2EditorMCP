import * as z from "zod/v4";
import { areaDistance, polylineDistance, valueNoise } from "../../core/geometry.js";
import type { Point2, TerrainArea } from "../terrain/types.js";

type Polygon = Extract<TerrainArea, { type: "polygon" }>;
type Site = Point2 & { id: string; use: "base" | "enemy" | "street" | "intercept" | "wild" };
const size = (min: number) => z.number().int().multipleOf(8).min(min).max(256);
export const railCampaignBrief = z
  .object({
    generator: z.literal("rail-interception"),
    name: z.string().trim().min(1).max(160),
    seed: z.number().int().min(0).max(0x7fffffff),
    width: size(208).default(208),
    height: size(152).default(152),
    drainage: z.enum(["dry", "flooded"]).default("dry"),
    decorTarget: z.number().int().min(1600).max(3200).default(1760),
  })
  .strict();

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const rounded = (x: number, y: number) => ({ x: Math.round(x), y: Math.round(y) });

// Visibility graph around the reserved large forms. A street can bend around
// several obstacles and still enter a garrison from its intended side.
function streetBetween(a: Point2, b: Point2, obstacles: Polygon[], width: number, height: number) {
  const corners = obstacles
    .flatMap((area) => {
      const xs = area.points.map((p) => p.x),
        ys = area.points.map((p) => p.y);
      return [Math.min(...xs) - 6, Math.max(...xs) + 6].flatMap((x) =>
        [Math.min(...ys) - 6, Math.max(...ys) + 6].map((y) => rounded(x, y)),
      );
    })
    .filter((p) => p.x >= 6 && p.y >= 6 && p.x < width - 6 && p.y < height - 6);
  const nodes = [a, b, ...corners];
  const cost = nodes.map(() => Infinity),
    parent = nodes.map(() => -1),
    open = new Set(nodes.keys());
  cost[0] = 0;
  while (open.size) {
    const i = [...open].reduce((best, n) => (cost[n] < cost[best] ? n : best));
    if (!Number.isFinite(cost[i]) || i === 1) break;
    open.delete(i);
    for (const j of open) {
      const length = dist(nodes[i], nodes[j]),
        steps = Math.ceil(length / 1.5);
      if (cost[i] + length >= cost[j]) continue;
      const clear = range(steps + 1).every((k) => {
        const t = steps ? k / steps : 0;
        const p = {
          x: nodes[i].x * (1 - t) + nodes[j].x * t,
          y: nodes[i].y * (1 - t) + nodes[j].y * t,
        };
        return obstacles.every((area) => areaDistance(area, p) < -4);
      });
      if (clear) {
        cost[j] = cost[i] + length;
        parent[j] = i;
      }
    }
  }
  if (parent[1] < 0) throw Error("WORLD_DISTRICT_STREET_UNREACHABLE");
  const points = [];
  for (let i = parent[1]; i !== 0; i = parent[i]) points.unshift(nodes[i]);
  return points;
}

export function railCampaignSpec(
  input: z.input<typeof railCampaignBrief>,
  adjust?: { id: string; offset: Point2 },
  basinScale = 1,
) {
  const { name, seed, width, height, decorTarget, drainage } = railCampaignBrief.parse(input);
  const noise = (key: number, detail = 0) => valueNoise(key + 0.37, detail + 0.71, seed);
  const sites: Site[] = [];
  function site(id: string, use: Site["use"], u: number, v: number) {
    const n = sites.length + 1;
    const point = { id, use, ...rounded(width * u + 3 * noise(n), height * v + 3 * noise(n, 1)) };
    if (adjust?.id === id) {
      point.x += adjust.offset.x;
      point.y += adjust.offset.y;
    }
    sites.push(point);
    return point;
  }
  const depot = site("DispatchDepot", "base", 0.23, 0.56),
    citadel = site("CustomsFort", "enemy", 0.77, 0.64);
  const barracks = site("ArmoredDepot", "enemy", 0.59, 0.31);
  const halt = site("WestHalt", "intercept", 0.15, 0.36),
    market = site("ExchangeSquare", "street", 0.46, 0.57);
  const cut = site("SignalCut", "intercept", 0.54, 0.79),
    quay = site("TransferBend", "intercept", 0.78, 0.31);
  const kiln = site("KilnStreet", "street", 0.35, 0.32),
    tower = site("WaterTower", "street", 0.32, 0.81);
  const gate = site("EastCustoms", "street", 0.91, 0.46),
    garden = site("OvergrownYard", "wild", 0.08, 0.77);
  const wharf = site("FreightApron", "street", 0.88, 0.18);

  function outline(
    u: number,
    v: number,
    rx: number,
    ry: number,
    tilt: number,
    key: number,
  ): Polygon {
    const points = range(16).map((i) => {
      const t = (2 * Math.PI * i) / 16,
        r = 1 + 0.18 * noise(key, i) + 0.1 * Math.cos(3 * t + 0.47 * key);
      const x = width * rx * r * Math.cos(t),
        y = height * ry * r * Math.sin(t);
      return rounded(
        Math.max(4, Math.min(width - 4, width * u + x)),
        Math.max(4, Math.min(height - 4, height * v + y + tilt * x)),
      );
    });
    return { type: "polygon", points };
  }
  const water = [
    outline(0.25, 0.13, 0.145 * basinScale, 0.045 * basinScale, 0.23, 40),
    outline(0.81, 0.11, 0.13 * basinScale, 0.048 * basinScale, -0.22, 41),
    outline(0.7, 0.877, 0.11 * basinScale, 0.05 * basinScale, 0.15, 42),
  ];
  const ridges = [
    outline(0.155, 0.59, 0.109, 0.114, 0.45, 50),
    outline(0.86, 0.66, 0.097, 0.115, -0.52, 51),
    outline(0.43, 0.715, 0.082, 0.072, -0.65, 52),
    outline(0.425, 0.3, 0.08, 0.058, 0.6, 53),
    outline(0.94, 0.88, 0.063, 0.08, 0.15, 54),
    outline(0.075, 0.17, 0.052, 0.09, 0.38, 55),
  ];

  const bases = [depot, citadel, barracks];

  // Each line gets an actual interception site and its own edge portals.
  // Search lateral alternatives together, with separation, bend and grade clearance costs.
  const railways = routeRailways(width, height, noise, bases, water, ridges, barracks, cut, halt, quay);
  const links = [
    [depot, halt],
    [depot, tower],
    [halt, kiln],
    [kiln, market],
    [tower, cut],
    [garden, tower],
    [market, cut],
    [market, citadel],
    [market, quay],
    [kiln, barracks],
    [barracks, quay],
    [quay, gate],
    [gate, citadel],
    [wharf, quay],
  ];
  const connections = links.map(([a, b]) => {
    // Plateaus shared with their own bases may have a road cut into their shoulder.
    const obstacles = [
      ...water,
      ...ridges.filter((area) => [a, b].every((p) => areaDistance(area, p) < -6)),
    ];
    return {
      from: a.id,
      to: b.id,
      kind: "road",
      width: a === market ? 5 : 4,
      waypoints: streetBetween(a, b, obstacles, width, height),
    };
  });
  // Change the drainage direction and side of approach as a unit. Relative
  // district topology survives reflection, while the seed also shapes every bank.
  const transform = (p: Point2) => ({
    x: seed & 2 ? width - p.x : p.x,
    y: seed & 1 ? p.y : height - p.y,
  });
  const actor = [
    "KorhalBuildingWrecked",
    "PortZionTowerDestroyed",
    "BarracksWrecked",
    "GarageLarge",
  ];
  const zones = sites.map((s, i) => {
    const faction = s.use === "base" || s.use === "enemy" ? "terran" : undefined;
    const landmark =
      s.use === "street" &&
      [
        [6, 5],
        [-6, 5],
        [6, -5],
        [-6, -5],
        [9, 0],
        [-9, 0],
      ]
        .map(([dx, dy]) => ({ x: s.x + dx, y: s.y + dy }))
        .find(
          (p) =>
            railways.every((rail) => polylineDistance(p, rail.points) > 7) &&
            water.every((area) => areaDistance(area, p) < -3),
        );
    const urban = s.use === "street" || faction === "terran";
    return {
      id: s.id,
      tileSet: "Tarsonis",
      biome: urban ? "engineered" : "natural",
      anchor: { x: (transform(s).x - 10) / (width - 20), y: (transform(s).y - 10) / (height - 20) },
      relief: urban ? 0.66 : 1.02,
      density: s.use === "intercept" ? 0.48 : 0.93,
      ...(faction ? { artRole: faction, commander: s.use === "base" ? "player" : "opponent" } : {}),
      materials: {
        ground: urban
          ? i % 2
            ? "TarsonisPlating"
            : "TarsonisConcrete"
          : i % 2
            ? "TarsonisGrass"
            : "TarsonisDirtRough",
        road: "TarsonisCracks",
        scatter: urban
          ? ["TarsonisDetail", "TarsonisRubble", "TarsonisConcrete"]
          : ["TarsonisDirt", "TarsonisGrass", "TarsonisDetail"],
      },
      ...(landmark
        ? {
            landmark: {
              actor: actor[i % actor.length],
              offset: {
                x: transform(landmark).x - transform(s).x,
                y: transform(landmark).y - transform(s).y,
              },
            },
          }
        : {}),
    };
  });
  return {
    version: 1,
    mode: "mission",
    landscape: "campaign",
    name,
    seed,
    width,
    height,
    decorTarget,
    districtDrainage: drainage,
    playableBounds: { left: 4, bottom: 4, right: width - 4, top: height - 4 },
    cityRidges: ridges.map((r) => r.points.map(transform)),
    pools: water.map((a) => ({ outline: a.points.map(transform), bankWidth: 2.6 })),
    fortifiedBases: true,
    railTraffic: true,
    railInterchanges: true,
    railways: railways.map((r) => ({ ...r, points: r.points.map(transform) })),
    zones,
    connections: connections.map((r) => ({ ...r, waypoints: r.waypoints.map(transform) })),
    starts: [depot.id],
    objective: citadel.id,
    decorBudget: { min: 38, max: 65 },
  };
}

function routeRailways(
  width: number, height: number, noise: (key:number,detail?:number)=>number,
  bases: Site[], water: Polygon[], ridges: Polygon[],
  barracks: Site, cut: Site, halt: Site, quay: Site,
) {
  const railways: {
    id: string;
    points: Point2[];
    interception: { zone: string; approach: string };
  }[] = [];
  const lines = [
    { id: "HighCut", gate: cut, start: 0.89, end: 0.79, drift: 0.14 },
    { id: "CustomsFreight", gate: halt, start: 0.39, end: 0.52, drift: 0.16 },
    { id: "QuaysideSpur", gate: quay, start: 0.075, end: 0.26, drift: 0.11 },
  ];
  for (const line of [2, 0, 1]) {
    const profile = lines[line];
    const stations = 20,
      prior = railways.map((rail) => rail.points);
    type Option = { p: Point2; cost: number; prev?: Option; slope: number };
    let frontier: Option[] = [];
    for (let i = 0; i < stations; i++) {
      const t = i / (stations - 1);
      const x0 = line === 0 ? Math.round(width * 0.16) : 3;
      const x = Math.round(x0 + t * (width - 3 - x0));
      const target =
        height *
          (profile.start * (1 - t) +
            profile.end * t +
            profile.drift * Math.sin(t * Math.PI * 2 + line * 0.7) +
            0.105 * Math.sin(t * Math.PI * 4 + noise(60, line))) +
        noise(61, i + line) * 3;
      const ys = range(Math.floor((height - 6) / 2)).map((k) => 3 + 2 * k);
      const next: Option[] = [];
      for (const y of line === 0 && !i ? [height - 3] : ys) {
        const p = { x, y };
        const safe = (q: Point2) =>
          !(line === 2 && Math.abs(q.x - barracks.x) < 20 && q.y >= barracks.y - 16) &&
          bases.every((s) => Math.abs(q.x - s.x) > 19 || Math.abs(q.y - s.y) > 17) &&
          water.every((area) => areaDistance(area, q) < -4.5) &&
          prior.every((path) => polylineDistance(q, path) > 10);
        if (!safe(p)) continue;
        const chase = Math.exp(-((x - profile.gate.x) ** 2) / 220);
        const edgeCost =
          !i || i === stations - 1
            ? 0.65 * (y - height * (i ? profile.end : profile.start)) ** 2
            : 0;
        const switchback = height * (0.735 + 0.022 * noise(74, line));
        const deflection =
          line === 1 ? 2.4 * Math.exp(-((x - width * 0.49) ** 2) / 180) * (y - switchback) ** 2
            + 1.65 * Math.exp(-((x - width * 0.69) ** 2) / 115) * (y - height * .38) ** 2 : 0;
        const terrainCost = ridges.reduce(
          (sum, ridge) => sum + Math.max(0, areaDistance(ridge, p) + 4) ** 2 * 0.7,
          0,
        );
        const targetCost =
          deflection +
          terrainCost +
          edgeCost +
          0.18 * (y - target) ** 2 +
          chase * 1.6 * (y - profile.gate.y) ** 2;
        if (!i) {
          next.push({ p, cost: targetCost, slope: 0 });
          continue;
        }
        let best: Option | undefined;
        for (const prev of frontier) {
          const slope = (y - prev.p.y) / (x - prev.p.x);
          if (Math.abs(slope) > 1.65) continue;
          const cost = prev.cost + targetCost + 9 * slope * slope + 20 * (slope - prev.slope) ** 2;
          if (
            (!best || cost < best.cost) &&
            [0.25, 0.5, 0.75].every((f) =>
              safe({
                x: prev.p.x + f * (x - prev.p.x),
                y: prev.p.y + f * (y - prev.p.y),
              }),
            )
          )
            best = { p, prev, cost, slope };
        }
        if (best) next.push(best);
      }
      if (!next.length) throw Error("WORLD_DISTRICT_RAIL_UNREACHABLE: " + profile.id + "/" + i);
      frontier = next;
    }
    const points: Point2[] = [];
    for (
      let option: Option | undefined = frontier.reduce((a, b) => (a.cost < b.cost ? a : b));
      option;
      option = option.prev
    )
      points.unshift(option.p);
    railways.push({
      id: profile.id,
      points,
      interception: { zone: profile.gate.id, approach: ["high-cut", "depot", "quayside"][line] },
    });
  }
  railways.sort(
    (a, b) => lines.findIndex((p) => p.id === a.id) - lines.findIndex((p) => p.id === b.id),
  );
  return railways;
}
