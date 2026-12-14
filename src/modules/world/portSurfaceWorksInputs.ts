import * as z from "zod/v4";

export const profile = {
  PortZionGridFloorTO1: 1,
  PortZionGridFloorTO2: 2,
  PortZionGridFloorTO3: 3,
  PortZionGridFloorCircleTO1: 1,
  PortZionGridFloorCircleTO2: 2,
} as const;
export const valhallaFloors = {
  ValhallaGlassFloor1: 1,
  ValhallaGlassFloor2: 2,
  ValhallaGridFloor1: 1,
  ValhallaGridFloor2: 2,
  ValhallaGrid45Floor1: 1,
  ValhallaGrid45Floor3: 3,
} as const;
const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
export const portSurfaceWorksSchema = z.array(z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  object: z.enum(Object.keys(profile) as (keyof typeof profile)[]),
  center: point,
  towards: point,
  finish: z.enum(["Tiles", "Grating", "Mesh"]),
}).strict()).min(1).max(12);

export type PortSurfaceWork = z.infer<typeof portSurfaceWorksSchema>[number];

export const valhallaFloorObjectsSchema = z.array(z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  object: z.enum(Object.keys(valhallaFloors) as (keyof typeof valhallaFloors)[]),
  center: point,
}).strict()).min(1).max(16);
