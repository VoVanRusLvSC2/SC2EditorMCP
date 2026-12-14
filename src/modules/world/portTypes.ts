import type * as z from "zod/v4";
import type {portFloor} from "./portLandscapeInputs.js";
import type {Point2} from "../terrain/types.js";

export type PortFloor = z.infer<typeof portFloor>;
export interface PortProp extends Point2 { actor:string; scale:number; rotation:number; role:string }
