import * as z from "zod/v4";
import { segmentDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";

const point = z.object({ x: z.number(), y: z.number() }).strict();
export const marsaraSiteRole = z.enum(["grove", "terran", "zerg", "industrial"]);
export const marsaraArtInput = z.object({
  width: z.number().int().min(32).max(256), height: z.number().int().min(32).max(256),
  seed: z.number().int().min(0).max(0x7fffffff),
  routes: z.array(z.object({ points: z.array(point).min(2).max(32), width: z.number().min(3).max(12),
    paved: z.boolean().optional() }).strict()).max(32),
  sites: z.array(z.object({ center: point, radius: z.number().min(3).max(18), role: marsaraSiteRole }).strict()).max(32),
  additionalDecor: z.number().int().min(1).max(1600).optional(),
  relief: z.array(z.object({ center: point, rx: z.number().int().min(4).max(24).multipleOf(2),
    ry: z.number().int().min(4).max(24).multipleOf(2), level: z.union([z.literal(1), z.literal(2)]),
    cliffSet: z.number().int().min(0).max(15).default(0) }).strict()).max(12).default([]),
}).strict();
export type MarsaraArtInput = z.infer<typeof marsaraArtInput>;
type Route = MarsaraArtInput["routes"][number];
type Rect = Extract<TerrainArea, { type: "rectangle" }>;
type Role = z.infer<typeof marsaraSiteRole> | "roadside";

export interface MarsaraProp extends Point2 {
  actor: string;
  rotation: number;
  scale: number;
  role: Role;
}

export function marsaraCliffRows(center: Point2, rx: number, ry: number, phase: number): Rect[] {
  const rows: Rect[] = [];
  for (let offset = -ry; offset < ry; offset += 2) {
    const t = (offset + 1) / ry;
    const taper = Math.sqrt(1 - t * t);
    const rim = Math.max(2, 2 * Math.floor(rx * taper * (.81 + .15 * Math.sin(3.4 * t + phase)) / 2));
    const shift = 2 * Math.round(.78 * Math.sin(2.8 * t + phase));
    const lip = 2 * Math.round(.65 * Math.sin(5.6 * t + phase + 1.8));
    const minX = center.x + Math.max(-rx, shift - rim);
    const maxX = center.x + Math.min(rx, Math.max(shift + rim + lip, minX + 4 - center.x));
    const previous = rows.at(-1);
    if (previous?.minX === minX && previous.maxX === maxX) previous.maxY = center.y + offset + 2;
    else rows.push({ type: "rectangle", minX, maxX, minY: center.y + offset, maxY: center.y + offset + 2 });
  }
  return rows;
}

export function marsaraRoadPaint(routes: (Route & {central?:boolean;paintWidth?:number})[], seed: number): TerrainOperation[] {
  return routes.flatMap(({ points, width: clearance, paintWidth, central, paved }, index) => {
    const width=paintWidth ?? clearance;
    const area = (w: number): TerrainArea => ({ type: "corridor", points, width: w });
    const blend = (id: string, w: number, strength: number, edgeBlend: number, channel: number): TerrainOperation => ({
      op: "texture.blend", texture: "MarSara" + id, area: area(w), strength, edgeBlend,
      pattern: { seed: (seed + index * 7 + channel) & 0x7fffffff, wavelength: 5.6, threshold: -.28, transition: .45 },
    });
    return [
      { op: "texture.blend", texture: "MarSaraDirt", area: area(width + (central ? 1.35 : 4.8)), strength: .97, edgeBlend: central ? .64 : 2.1 },
      blend("DirtCracked", width + (central ? .8 : 2.7), .69, central ? .64 : 2.3, 0),
      blend("DarkSand", width + .55, .68, central ? .58 : 1.35, 1),
      blend(paved ? "Concrete" : "Sand", width - (central ? .35 : .8), paved ? .89 : .57, central ? .46 : .8, 2),
    ];
  });
}

export function marsaraRoadPatina(x: number, y: number, edge: number, seed: number) {
  const shoulder = Math.max(0, 1 + edge / 2.1);
  return Math.round(15 * Math.min(.58, Math.max(0, .12 + .25 * shoulder + .2 * valueNoise(x / 5.6, y / 5.6, seed))));
}

const kit: Record<Role, readonly string[]> = {
  grove: ["MarSaraTree", "MarSaraTree", "MarSaraTree", "MarSaraTreeDead", "MarSaraFoliage", "Rock", "RockSmall"],
  terran: ["PipesStack", "SpacePlatformBarrier", "Crate", "BraxisAlphaBarrels", "NewFolsomSandbags", "Floodlight"],
  zerg: ["ZergSpire", "ZergThornSpire", "ZergSpireDead", "ZergCliffWeb", "RockSmall", "MarSaraTreeDead"],
  industrial: ["MarSaraMineCart", "WaterTank", "PipesLong", "PipesStack", "Crate", "Floodlight"],
  roadside: ["SpacePlatformBarrier", "NewFolsomSandbags", "Crate", "SignsWarning", "MarSaraGroundProps", "Rock"],
};

export function marsaraRouteClearance(p: Point2, routes: Route[]) {
  let distance = Infinity;
  for (const route of routes)
    for (let i = 1; i < route.points.length; i++)
      distance = Math.min(distance, segmentDistance(p, route.points[i - 1], route.points[i]) - route.width / 2);
  return distance;
}

export function marsaraDressing({ width, height, seed, routes, sites }: Pick<MarsaraArtInput, "width" | "height" | "seed" | "routes" | "sites">) {
  const props: MarsaraProp[] = [];
  const noise = (index: number, channel: number) => (1 + valueNoise(index, channel, seed)) / 2;
  const push = (x: number, y: number, actor: string, rotation: number, scale: number, role: Role) => {
    if (Math.min(x, y, width - x, height - y) < 1.2 || marsaraRouteClearance({ x, y }, routes) < 1.1) return;
    props.push({ x, y, actor, rotation, scale, role });
  };
  for (const [index, { center, radius, role }] of sites.entries()) {
    const actors = kit[role];
    const count = role === "grove" ? Math.ceil(2.4 * radius + 9) : Math.ceil(3 * radius + 12);
    const direction = 2 * Math.PI * noise(index, 71);
    for (let i = 0; i < count; i++) {
      const order = index * 96 + i;
      const angle = direction + i * 2.399963 + .6 * noise(order, 1);
      const minimum = role === "grove" ? .12 : role === "terran" ? .51 : .31;
      const distance = radius * (minimum + (1 - minimum) * Math.sqrt(noise(order, 2)));
      const actor = actors[(i + Math.floor(3 * noise(order, 3))) % actors.length];
      const scale = role === "grove" ? .84 + .54 * noise(order, 4) : .64 + .38 * noise(order, 4);
      const rotation = role === "grove" || role === "zerg" ? angle : Math.round(angle * 2 / Math.PI) * Math.PI / 2;
      push(center.x + distance * Math.cos(angle) + radius * .09 * Math.sin(i * 1.9),
        center.y + distance * Math.sin(angle), actor, rotation, scale, role);
    }
  }
  for (const [id, route] of routes.entries()) {
    let until = 7 + noise(id, 8) * 3, side = id % 2 ? -1 : 1, walked = 0;
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const heading = Math.atan2(b.y - a.y, b.x - a.x);
      const dx = Math.cos(heading), dy = Math.sin(heading);
      for (; length + walked >= until; until += 10 + 7 * noise(id, until)) {
        const t = until - walked;
        const offset = side * (route.width / 2 + 2.3);
        for (let j = 0; j < 3; j++) {
          const lead = t + (j - 1) * 1.5;
          const shoulder = offset + side * .52 * j;
          const actor = kit.roadside[(i + j + id) % kit.roadside.length];
          push(a.x + lead * dx - shoulder * dy, a.y + lead * dy + shoulder * dx,
            actor, heading, .73 + j * .07, "roadside");
        }
        side = -side;
      }
      walked += length;
    }
  }
  return props;
}

const groundDetail = ["MarSaraFoliage", "MarSaraGroundProps", "RockSmall", "MarSaraCrack", "MarSaraCactus",
  "MarSaraTree", "MarSaraTreeDead", "MarSaraFoliage", "Rock", "MarSaraTree"];

export function marsaraDensityCandidates({ width, height, seed, routes, sites }: Pick<MarsaraArtInput, "width" | "height" | "seed" | "routes" | "sites">, remaining: number) {
  const ranked: { prop: MarsaraProp; priority: number }[] = [];
  for (let py = 2.3; py < height - 2.3; py += 1.65) {
    for (let px = 2.3; px < width - 2.3; px += 1.65) {
      const a = valueNoise(px, py, seed), b = valueNoise(py, px, seed + 93);
      const x = px + a * .68, y = py + b * .68;
      if (marsaraRouteClearance({ x, y }, routes) < 1.35) continue;
      let growth = 0, nearest: Role = "grove";
      for (const site of sites) {
        const weight = 1 - Math.hypot(x - site.center.x, y - site.center.y) / (site.radius * 1.2);
        if (weight > growth) { growth = weight; nearest = site.role; }
      }
      const canopy = valueNoise(x / 8, y / 8, seed + 8);
      const choice = (set: readonly string[]) => set[Math.floor((a + 1) / 2 * set.length) % set.length];
      const local = nearest !== "grove" && growth > .26 && b > -.2;
      const actor = choice(local ? kit[nearest] : groundDetail);
      ranked.push({ prop: { x, y, actor, role: local ? nearest : "grove", rotation: Math.PI * (b + 1), scale: .76 + .25 * (1 + a) },
        priority: growth * .5 + canopy * .36 + b * .23 });
    }
  }
  return ranked.sort((a, b) => b.priority - a.priority).slice(0, Math.min(6400, remaining * 12)).map(row => row.prop);
}

export function planMarsaraArt(input: MarsaraArtInput) {
  const { width, height, seed, routes, sites, relief } = input;
  const within = ({ x, y }: Point2) => x >= 0 && y >= 0 && x <= width && y <= height;
  if (routes.some(r => r.points.some((p, i) => !within(p) ||
    (i > 0 && p.x === r.points[i - 1].x && p.y === r.points[i - 1].y))) || sites.some(s => !within(s.center)))
    throw Error("WORLD_MARSARA_ART_INVALID_GEOMETRY");
  const cliffs = relief.flatMap(({ center, rx, ry, level, cliffSet }, i) => {
    const origin = { x: 2 * Math.round(center.x / 2), y: 2 * Math.round(center.y / 2) };
    const corners = [{ x: origin.x - rx, y: origin.y - ry }, { x: origin.x + rx, y: origin.y + ry }];
    if (!corners.every(within)) throw Error("WORLD_MARSARA_ART_CLIFF_BOUNDS");
    return marsaraCliffRows(origin, rx, ry, Math.PI * valueNoise(i, 17, seed)).flatMap(area => {
      for (let y = area.minY; y <= area.maxY; y += 2)
        for (let x = area.minX; x <= area.maxX; x += 2)
          if (marsaraRouteClearance({ x, y }, routes) < 2.8) return [];
      return [{ op: "cliff.paint" as const, area, parameters: { level, cliffSet, variation: i % 3 } }];
    });
  });
  return { cliffs, materials: marsaraRoadPaint(routes, seed), props: marsaraDressing(input),
    ...(input.additionalDecor ? { additionalProps: marsaraDensityCandidates(input, input.additionalDecor) } : {}) };
}
