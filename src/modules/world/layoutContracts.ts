import type * as z from "zod/v4";
import type { worldSpec } from "./planInputs.js";
import type { measureRoute } from "./worldGeometry.js";
import type { Point2 } from "../terrain/types.js";

type RequestedWorld = z.output<typeof worldSpec>;
export type WorldSpec = RequestedWorld & {
  dependencies: NonNullable<RequestedWorld["dependencies"]>;
};
export type GroundLayout = {
  routes: (WorldSpec["connections"][number] &
    ReturnType<typeof measureRoute> & { bankBoundary: boolean })[];
  zones: (WorldSpec["zones"][number] & {
    center: Point2;
    bank: number;
    terrainSeed: number;
    decorSeed: number;
  })[];
  blocks: number[];
};
