import * as z from "zod/v4";
import { segmentDistance } from "../terrain/geometry.js";
import type { Point2, TerrainArea, TerrainOperation } from "../terrain/types.js";

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const fortifiedAccessSchema = z
  .object({
    crossing: z
      .object({ from: point, to: point })
      .strict()
      .refine(
        ({ from, to }) =>
          (from.x === to.x || from.y === to.y) &&
          Math.hypot(from.x - to.x, from.y - to.y) >= 8 &&
          Math.hypot(from.x - to.x, from.y - to.y) <= 24,
        "Crossing needs two aligned banks 8–24 cells apart",
      ),
    rock: point.extend({ radius: z.number().min(2).max(16) }),
    rescue: point,
    terranBase: z.string().min(1).max(64).optional(),
  })
  .strict();
export type FortifiedAccess = z.infer<typeof fortifiedAccessSchema>;
type Gate = { center: Point2; landing: Point2; top: Point2 };
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (p: Point2) => ({ x: Math.round(p.x * 4) / 4, y: Math.round(p.y * 4) / 4 });

function projectIndex(points: Point2[], point: Point2) {
  let score = Infinity,
    index = 0;
  for (let i = 1; i < points.length; i++) {
    const d = segmentDistance(point, points[i - 1], points[i]);
    if (d < score) {
      score = d;
      index = i - 1;
    }
  }
  return index;
}

export function routeViaCrossing(points: Point2[], access: FortifiedAccess, width: number) {
  let { from, to } = access.crossing;
  let first = projectIndex(points, from),
    last = projectIndex(points, to);
  if (
    first > last ||
    (first === last && distance(points[first], from) > distance(points[first], to))
  ) {
    [from, to] = [to, from];
    [first, last] = [last, first];
  }
  const { rock } = access;
  const clearance = rock.radius + width / 2 + 0.45;
  if (segmentDistance(rock, from, to) < clearance) throw Error("WORLD_ACCESS_ROCK_ON_CROSSING");
  const bypass = (leg: Point2[]) => {
    const angle = (p: Point2) => Math.atan2(p.y - rock.y, p.x - rock.x);
    const at = (a: number) =>
      round({
        x: rock.x + (clearance + 0.65) * Math.cos(a),
        y: rock.y + (clearance + 0.65) * Math.sin(a),
      });
    const legPoints = leg.map((p, i) => {
      if (distance(p, rock) >= clearance) return p;
      if (i === 0 || i === leg.length - 1) throw Error("WORLD_ACCESS_ROCK_AT_ROAD_END");
      const toward = distance(p, rock) > 0.05 ? p : leg[i - 1];
      return at(angle(toward));
    });
    return legPoints.flatMap((p, i) => {
      if (!i || segmentDistance(rock, legPoints[i - 1], p) >= clearance) return [p];
      const before = angle(legPoints[i - 1]),
        after = angle(p);
      const sweep = Math.atan2(Math.sin(after - before), Math.cos(after - before));
      const count = Math.ceil(Math.abs(sweep) / (Math.PI / 10));
      return [
        ...Array.from({ length: count + 1 }, (_, j) =>
          at(before + (sweep * j) / Math.max(1, count)),
        ),
        p,
      ];
    });
  };
  return [
    ...bypass([...points.slice(0, first + 1), from]),
    ...bypass([to, ...points.slice(last + 1)]),
  ].filter((p, i, arr) => !i || distance(p, arr[i - 1]) > 0.05);
}

export const rescueRoster = ["Marine", "Marine", "Medic"] as const;

export function accessComposition(access: FortifiedAccess, south: Gate, east: Gate) {
  const { from, to } = access.crossing;
  const crossingAngle = from.x === to.x ? Math.PI / 2 : 0;
  const crossingAxis = { x: Math.cos(crossingAngle), y: Math.sin(crossingAngle) };
  const midpoint = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const prop = (catalogId: string, x: number, y: number, rotation: number, scale = 1) => ({
    catalogId,
    position: { x, y },
    rotation,
    scale,
  });
  const props = [
    prop("PipesStack", south.landing.x + 4.25, south.landing.y - 1, 1.57, 0.82),
    prop("BraxisAlphaBarrels", south.landing.x + 4.6, south.landing.y - 2.8, 0.3, 0.85),
    prop("SignsWarning", south.landing.x - 3.4, south.landing.y - 1.4, 1.57, 0.85),
    prop("Floodlight", south.top.x + 4.2, south.top.y + 0.5, 4.7, 0.76),
    prop("NewFolsomSandbags", east.top.x - 1.25, east.top.y - 3.2, 0, 1.06),
    prop("NewFolsomSandbags", east.top.x - 1.1, east.top.y + 3.25, 0, 1.04),
    prop("SpacePlatformBarrier", east.landing.x + 1.15, east.landing.y - 3.25, 0, 0.9),
    prop("SpacePlatformBarrier", east.landing.x + 0.85, east.landing.y + 3.25, 0, 0.9),
    prop("Floodlight", east.top.x - 0.5, east.top.y + 4.35, 0, 0.85),
    prop("Crate", access.rescue.x + 1.9, access.rescue.y + 1.4, 0.6, 0.76),
    prop("Floodlight", access.rescue.x + 2.9, access.rescue.y + 1.4, -2.4, 0.85),
    ...[-1, 1].flatMap((side) =>
      [-2.2, 2.2].map((along) =>
        prop(
          "SpacePlatformBarrier",
          midpoint.x + crossingAxis.x * along - crossingAxis.y * side * 2.75,
          midpoint.y + crossingAxis.y * along + crossingAxis.x * side * 2.75,
          crossingAngle,
          1,
        ),
      ),
    ),
  ];
  const circle = (center: Point2, radius: number) => ({ type: "circle" as const, center, radius });
  const lane = (points: Point2[], width: number) => ({ type: "corridor" as const, points, width });
  const blend = (
    texture: string,
    area: TerrainArea,
    strength: number,
    edgeBlend: number,
  ): TerrainOperation => ({
    op: "texture.blend",
    texture: "MarSara" + texture,
    area,
    strength,
    edgeBlend,
  });
  const materials = [
    blend("Rocky", circle(south.landing, 5.6), 0.64, 1.8),
    blend("DirtCracked", circle(south.landing, 5.1), 0.83, 1.5),
    blend("DarkSand", lane([south.landing, south.top], 3.1), 0.54, 0.65),
    blend("DirtCracked", lane([east.landing, east.top], 6.0), 0.78, 1.3),
    blend("Concrete", lane([east.landing, east.top], 4.35), 0.93, 0.62),
    blend("Concrete", lane([from, to], 4.65), 0.95, 0.65),
    blend("DirtCracked", circle(access.rescue, 3.25), 0.82, 1.25),
  ];
  const rescue = rescueRoster.map((catalogId, i) => ({
    catalogId,
    position: { x: access.rescue.x + (i - 1) * 1.05, y: access.rescue.y + (i === 1 ? 0.6 : 0) },
  }));
  return {
    crossing: access.crossing,
    rock: access.rock,
    materials,
    props,
    rescue,
    rescuePoint: access.rescue,
    rescueApproach: [east.landing, { x: access.rescue.x, y: east.landing.y }, access.rescue],
  };
}
