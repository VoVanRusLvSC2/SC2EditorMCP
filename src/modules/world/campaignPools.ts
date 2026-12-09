import * as z from "zod/v4";
import { areaDistance, valueNoise } from "../terrain/geometry.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";
import { edgePattern, type EdgeDressing } from "./edgeDressing.js";

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const poolShape = z.enum(["reservoir", "terraced", "temple"]);
const shore = z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
  segment: z.number().int().min(0).max(35),
  purpose: z.string().trim().min(1).max(170),
  pattern: edgePattern,
  pavement: z.object({material: edgePattern.shape.actors.element, width: z.number().min(1).max(6)}).strict().optional(),
}).strict();
export const campaignPool = z.union([
  pointSchema.extend({
    radiusX: z.number().min(5).max(26),
    radiusY: z.number().min(5).max(26),
  }),
  z.object({
    outline: z.array(pointSchema).min(4).max(36),
    bankWidth: z.number().min(1.25).max(6).default(3.25),
    shape: poolShape.optional(),
    shore: z.array(shore).min(1).max(12).optional(),
  }).strict().refine(pool => !pool.shore || (pool.shore.every(item => item.segment < pool.outline.length)
    && new Set(pool.shore.map(item => item.id)).size === pool.shore.length),
    "Shore dressing requires unique IDs and existing outline segments"),
]);
type PoolInput = z.infer<typeof campaignPool>;
type Bounds = Extract<TerrainArea, { type: "rectangle" }>;
type Outline = Extract<TerrainArea, { type: "polygon" }>;
export const basinWaterHeight = 3.18;
export type CampaignPool = {
  x: number; y: number; radiusX: number; radiusY: number; seed: number;
  bounds: Bounds;
  outline?: Outline;
  bankWidth?: number;
  channelPoints?: Point2[];
  shape?: z.infer<typeof poolShape>;
  shore?: (EdgeDressing & Pick<z.output<typeof shore>, "id" | "purpose" | "pavement">)[];
};

export function campaignPoolShape(input: PoolInput, seed: number): CampaignPool {
  if ("outline" in input) {
    const points = input.outline;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if (Math.hypot(a.x - b.x, a.y - b.y) < .5) throw Error("WORLD_POOL_OUTLINE_SHORT_EDGE");
      for (let j = i + 2; j < points.length; j++) {
        if (i === 0 && j === points.length - 1) continue;
        const c = points[j], d = points[(j + 1) % points.length];
        const aabb = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <=
          Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) &&
          Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <=
          Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
        const side = (p: Point2, q: Point2, s: Point2) =>
          (q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x);
        if (aabb && side(a,b,c)*side(a,b,d) <= 0 && side(c,d,a)*side(c,d,b) <= 0)
          throw Error("WORLD_POOL_OUTLINE_SELF_INTERSECTION");
      }
    }
    const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
    if (maxX - minX < 5 || maxY - minY < 5) throw Error("WORLD_POOL_OUTLINE_TOO_SMALL");
    if (input.shape === "reservoir" && (points.length !== 4 ||
        points.some(p => ![minX, maxX].includes(p.x) || ![minY, maxY].includes(p.y))))
      throw Error("WORLD_RESERVOIR_REQUIRES_RECTANGULAR_OUTLINE");
    const signedArea = points.reduce((area, p, i) => {
      const next = points[(i + 1) % points.length];
      return area + p.x * next.y - p.y * next.x;
    }, 0);
    return {
      x: (minX + maxX) / 2, y: (minY + maxY) / 2, radiusX: (maxX - minX) / 2, radiusY: (maxY - minY) / 2,
      seed, bounds: { type: "rectangle", minX, minY, maxX, maxY },
      outline: { type: "polygon", points }, bankWidth: input.bankWidth,
      ...(input.shape ? { shape: input.shape } : {}),
      ...(input.shore ? {shore: input.shore.map(({segment, ...item}) => ({
        ...item, edge: [points[segment], points[(segment + 1) % points.length]],
        upperSide: signedArea > 0 ? "right" as const : "left" as const,
      }))} : {}),
    };
  }
  return {
    ...input, seed,
    bounds: {
      type: "rectangle",
      minX: input.x - input.radiusX * 1.15, maxX: input.x + input.radiusX * 1.15,
      minY: input.y - input.radiusY * 1.15, maxY: input.y + input.radiusY * 1.15,
    },
  };
}

export function poolShorePaint(pools: CampaignPool[]): TerrainOperation[] {
  return pools.flatMap(pool => (pool.shore ?? []).flatMap(shore => {
    if (!shore.pavement) return [];
    const [a, b] = shore.edge;
    const length = Math.hypot(b.x-a.x, b.y-a.y);
    const offset = (shore.upperSide === "left" ? 1 : -1) * shore.pattern.inset / length;
    const points = shore.edge.map(p => ({x: p.x - (b.y-a.y) * offset, y: p.y + (b.x-a.x) * offset}));
    return [{op:"texture.blend", texture:shore.pavement.material,
      area:{type:"corridor", points, width:shore.pavement.width}, strength:.94, edgeBlend:.8}];
  }));
}

export function poolOverlaps(pool: CampaignPool, p: Point2, margin: number) {
  if (pool.outline) {
    const { minX, minY, maxX, maxY } = pool.bounds;
    return p.x >= minX - margin && p.x <= maxX + margin && p.y >= minY - margin && p.y <= maxY + margin
      && areaDistance(pool.outline, p) > -margin;
  }
  return Math.hypot((p.x-pool.x)/(pool.radiusX*1.15+margin), (p.y-pool.y)/(pool.radiusY*1.15+margin)) < 1;
}

export function poolDepth(x: number, y: number, pool: CampaignPool) {
  const { minX, minY, maxX, maxY } = pool.bounds;
  if (x < minX || x > maxX || y < minY || y > maxY) return 0;
  const rho = Math.hypot((x-pool.x)/pool.radiusX, (y-pool.y)/pool.radiusY);
  const depth = pool.outline
    ? areaDistance(pool.outline, { x, y }) / pool.bankWidth!
    : (1 - rho / (1 + .12 * valueNoise(x / 5, y / 5, pool.seed))) * 3;
  const edge = Math.max(0, Math.min(1, depth));
  return 2.6 * edge * edge * (3 - 2 * edge);
}

export function nearPoolShore(pool: CampaignPool, x: number, y: number) {
  const { minX, minY, maxX, maxY } = pool.bounds;
  if (x < minX-6 || x > maxX+6 || y < minY-6 || y > maxY+6) return false;
  if (pool.outline) {
    const edge = areaDistance(pool.outline, { x, y });
    return edge < .4 && edge > -5;
  }
  const radius = Math.hypot((x - pool.x) / pool.radiusX, (y - pool.y) / pool.radiusY);
  return radius > .97 && radius < 1.38;
}

export function poolMaterial(pools: CampaignPool[], texture: string): TerrainOperation[] {
  return pools.map(pool => ({
    op: "texture.blend",
    area: pool.outline ?? {
      type: "polygon",
      points: Array.from({ length: 24 }, (_, index): Point2 => {
        const theta = Math.PI * index / 12;
        const x = pool.x + pool.radiusX * Math.cos(theta), y = pool.y + pool.radiusY * Math.sin(theta);
        const irregular = 1.03 + .12 * valueNoise(x / 5, y / 5, pool.seed);
        return { x: pool.x + (x - pool.x) * irregular, y: pool.y + (y - pool.y) * irregular };
      }),
    },
    texture,
    strength: .81,
    edgeBlend: 2.7,
  }));
}

export function poolWaterAreas(pools: CampaignPool[], width: number, height: number) {
  const areas: Bounds[] = [];
  for (const pool of pools) {
    const a = pool.bounds;
    const bounds = {
      type: "rectangle" as const,
      minX: Math.max(0, Math.floor((a.minX - .5) / 8) * 8),
      minY: Math.max(0, Math.floor((a.minY - .5) / 8) * 8),
      maxX: Math.min(width, Math.ceil((a.maxX + .5) / 8) * 8),
      maxY: Math.min(height, Math.ceil((a.maxY + .5) / 8) * 8),
    };
    if (!pool.outline) {
      areas.push({
        type: "rectangle",
        minX: Math.max(0, Math.floor((pool.x - pool.radiusX * 1.2) / 8) * 8),
        minY: Math.max(0, Math.floor((pool.y - pool.radiusY * 1.2) / 8) * 8),
        maxX: Math.min(width, Math.ceil((pool.x + pool.radiusX * 1.2) / 8) * 8),
        maxY: Math.min(height, Math.ceil((pool.y + pool.radiusY * 1.2) / 8) * 8),
      });
      continue;
    }
    for (let y = bounds.minY; y < bounds.maxY; y += 8) {
      let from: number | undefined;
      for (let x = bounds.minX; x <= bounds.maxX; x += 8) {
        const wet = x < bounds.maxX && poolOverlaps(pool, { x: x+4, y: y+4 }, 5.7);
        if (wet) from ??= x;
        else if (from !== undefined) {
          areas.push({ type: "rectangle", minX: from, minY: y, maxX: x, maxY: y + 8 });
          from = undefined;
        }
      }
    }
  }
  // A channel can join an existing basin. Both share the same liquid; emit each native cell once.
  const columns = width / 8;
  const cells = new Set<number>();
  let overlap = false;
  for (const area of areas) for (let y = area.minY; y < area.maxY; y += 8)
    for (let x = area.minX; x < area.maxX; x += 8) {
      const key = y / 8 * columns + x / 8;
      if (cells.has(key)) overlap = true;
      cells.add(key);
    }
  if (!overlap) return areas;
  const union: Bounds[] = [];
  for (let y = 0; y < height; y += 8) {
    let from: number | undefined;
    for (let x = 0; x <= width; x += 8) {
      if (x < width && cells.has(y / 8 * columns + x / 8)) from ??= x;
      else if (from !== undefined) {
        union.push({ type: "rectangle", minX: from, minY: y, maxX: x, maxY: y + 8 });
        from = undefined;
      }
    }
  }
  return union;
}

export function poolWater(pools: CampaignPool[], tileSet: "Agria" | "Redstone" | "BelShir" | "Tarsonis" | "PortZion", width: number, height: number, stockPort = false): TerrainOperation[] {
  if (!pools.length) return [];
  const id = "WorldBasinLiquid";
  return [
    { op: "water.material", id, parent: tileSet, height: basinWaterHeight,
      ...(tileSet === "BelShir" ? { color: [0, .231373, .239216, .337],
        uvRate: [-.000031, -.001, 0, 0], reflectionDistortion: .184, refractionDistortion: .01 } : {}),
      ...(tileSet === "PortZion" ? { color: [.376471, .729412, 0, .279],
        uvRate: [.00064, -.000768, 0, 0], reflectionDistortion: .015, refractionDistortion: .01,
        ...(stockPort ? { colorFallOff: .004, specularity: 1000, specularScaler: 1.5, uvRotate: .596204,
          meshRoughness: .579, textureRoughness: .561, shadowDistortion: 1, minReflection: .251,
          reflectivityPower: 8, receiveShadows: true } : {}) } : {}) },
    ...poolWaterAreas(pools, width, height).map((area): TerrainOperation =>
      ({ op: "water.create", template: id, area })),
  ];
}
