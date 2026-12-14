import * as z from "zod/v4";

const point = z.object({ x: z.number().int().min(2), y: z.number().int().min(2) }).strict();
const material = z.enum(["Dirt", "DirtCracked", "Tiles", "Rock", "Grating", "Junk", "ConveyorBelt", "Mesh"]);
export const palette = {
  landing: ["SpacePlatformCautionLights", "LandingLights", "SpacePlatformBarrier", "PortZionStorage"],
  salvage: ["PortZionCompactor", "PortZionScrapElevatorLeft", "PortZionBarrel", "PortZionScrapConveyorBelt"],
  intake: ["WaterTank", "PipesCorner45", "PipeGroundBig", "CableLight", "FanVent"],
  freight: ["GarageLarge", "PortZionStorage", "WreckedCargoTruck", "PipesStack", "LandingLights"],
  customs: ["SpacePlatformSignTowerLarge", "SpacePlatformBarrier", "AlarmLight", "PortZionStorage"],
  rockBank: ["RockLarge", "Rock", "PipesLong45", "PortZionTowerDestroyed", "PortZionTires"],
  transfer: ["PortZionGridFloorCompactorDoodad", "PortZionCrane", "PortZionScrapElevatorLeft", "PortZionStorage"],
} as const;
export const portDistrictsSchema = z.array(z.object({
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/),
  outline: z.array(point).min(4).max(22),
  finish: material,
  low: z.literal(true).optional(),
  edge: z.object({ trace: z.array(point).min(2).max(12), material, width: z.number().min(1.3).max(5) }).strict().optional(),
  waterfront: z.object({ basin: z.string().min(1), at: point, reach: z.number().min(1).max(9) }).strict().optional(),
  access: z.object({ route: z.tuple([z.string(), z.string()]), gate: point, work: point }).strict().optional(),
  grade: z.number().min(-.36).max(.45).optional(),
  equipment: z.object({
    type: z.enum(["landing", "salvage", "intake", "freight", "customs", "rockBank", "transfer"]),
    anchors: z.array(point).min(1).max(8),
    bearing: z.number().min(-360).max(360),
    servicePairs: z.literal(true).optional(),
  }).strict().optional(),
}).strict()).min(1).max(16);

export type PortDistrict = z.infer<typeof portDistrictsSchema>[number];
